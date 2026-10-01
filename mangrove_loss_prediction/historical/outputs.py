"""
Per-tile outputs of the real-data pipeline, written to outputs/real/tiles/<slug>/.
Pixel arrays hold only the pixels that matter (flat index into the tile grid +
value), so they stay small and the API can memory-map them:

    gmw_<year>.png, change_<y1>_<y2>.png   transparent map overlays of the map history (GMW v3 to 2020,
                                           then GMW 2020 updated with Sentinel-2 loss, recent.py)
    hist_idx.npy, hist_bits.npy            pixels mangrove in any map year; bit k = k-th map year (index.json "years")
    px_idx.npy, px_X.npy, px_risk.npy      current forecast (2026 mangrove pixels): features (float16) and risk
    px_*_2020.npy                          the 2020 forecast, kept for the Sentinel-2 forward test and drift check
    px_idx_<y>.npy, px_risk_<y>.npy        forecasts refreshed with Sentinel-2 in 2021-2024 (backtests)
    risk.png, risk.tif                     forecast overlay and GeoTIFF (for GIS)
    rest_idx.npy, rest_cls.npy, restoration.png, sites.json   restoration candidates (1 medium, 2 high)

Restoration candidates are pixels that were mangrove in at least one earlier
GMW map but not in 2020, and are not now built-up or open water: the site
has held mangrove before, so hydrology and elevation suited it. They are
scored by how long they held mangrove, closeness to today's mangrove
(propagule supply) and how built-up the surroundings are. Land tenure,
aquaculture ponds and current use need a field check.
"""

import json

import numpy as np
from scipy.ndimage import label as label_components, uniform_filter

from .features import BUILT_SHARE, PERMANENT_WATER, _dist_m
from .gmw import GMW_YEARS

RISK_RGBA = {0: [22, 163, 74, 110], 1: [217, 119, 6, 220], 2: [220, 38, 38, 255]}
RESTORE_RGBA = {1: [139, 92, 246, 150], 2: [109, 40, 217, 235]}      # medium / high suitability

RESTORE_MEDIUM, RESTORE_HIGH = 0.45, 0.65
RESTORE_MAX_DIST_M = 1000        # candidates must be within 1 km of today's mangrove
RESTORE_MAX_ELEV_M = 20          # loose filter against inland uplands (NASADEM is a surface model)
MIN_SITE_HA = 0.5
N_SITES = 40


LO_FACTOR = 8     # <name>_lo.png: 240 m blocks for zoomed-out views, where 30 m creeks vanish


def _png(rgba: np.ndarray, path):
    from PIL import Image
    Image.fromarray(rgba, mode="RGBA").save(path, optimize=True)


def _max_pool(classes: np.ndarray, k: int = LO_FACTOR) -> np.ndarray:
    """Block maximum, so the highest class in a block (e.g. any high-risk pixel) stays visible."""
    h, w = classes.shape
    H, W = -(-h // k), -(-w // k)
    padded = np.full((H * k, W * k), classes.min(), classes.dtype)
    padded[:h, :w] = classes
    return padded.reshape(H, k, W, k).max(axis=(1, 3))


def save_classes(out, name: str, classes: np.ndarray, palette: dict):
    """Paint class codes (palette: {code: rgba}, other codes transparent) at 30 m and as a pooled _lo version."""
    for arr, suffix in ((classes, ""), (_max_pool(classes), "_lo")):
        rgba = np.zeros((*arr.shape, 4), np.uint8)
        for code, colour in palette.items():
            rgba[arr == code] = colour
        _png(rgba, out / f"{name}{suffix}.png")


EXTENT_RGBA = {1: [22, 163, 74, 200]}
CHANGE_RGBA = {1: [134, 239, 172, 90], 2: [22, 163, 74, 235], 3: [220, 38, 38, 255]}   # stable, gain, loss


def save_history_overlays(out, maps: dict):
    """Mangrove extent for every map year, and change between consecutive years and first -> last year."""
    for y, m in maps.items():
        save_classes(out, f"gmw_{y}", m.astype(np.int8), EXTENT_RGBA)
    years = sorted(maps)
    for y1, y2 in list(zip(years, years[1:])) + [(years[0], years[-1])]:
        a, b = maps[y1] == 1, maps[y2] == 1
        codes = np.zeros(a.shape, np.int8)
        codes[a & b] = 1
        codes[b & ~a] = 2
        codes[a & ~b] = 3              # loss wins when pooled
        save_classes(out, f"change_{y1}_{y2}", codes, CHANGE_RGBA)


def save_history_bits(out, maps: dict):
    """Per-pixel map history for every pixel that was ever mangrove (bit k = k-th year of sorted(maps))."""
    years = sorted(maps)
    ever = np.zeros(maps[years[0]].shape, bool)
    for y in years:
        ever |= maps[y] == 1
    idx = np.flatnonzero(ever.ravel()).astype(np.int32)
    bits = np.zeros(len(idx), np.uint32)
    for k, y in enumerate(years):
        bits |= (maps[y].ravel()[idx].astype(np.uint32) & 1) << k
    np.save(out / "hist_idx.npy", idx)
    np.save(out / "hist_bits.npy", bits)


def save_zones(out, name: str, zones: np.ndarray, palette: dict):
    save_classes(out, name, zones, palette)


def save_risk(out, risk: np.ndarray, mangrove: np.ndarray, zones: np.ndarray, thresholds: dict):
    """
    Risk overlay: 30 m classes, and a _lo version classed on each block's MEAN risk over its
    mangrove pixels (max-pooling would paint a whole block red for one risky pixel).
    """
    k = LO_FACTOR
    h, w = risk.shape
    H, W = -(-h // k), -(-w // k)
    r = np.zeros((H * k, W * k), np.float32)
    m = np.zeros((H * k, W * k), np.float32)
    r[:h, :w] = np.where(mangrove, risk, 0)
    m[:h, :w] = mangrove
    total = r.reshape(H, k, W, k).sum(axis=(1, 3))
    count = m.reshape(H, k, W, k).sum(axis=(1, 3))
    mean = np.divide(total, count, out=np.zeros_like(total), where=count > 0)
    lo = np.full((H, W), -1, np.int8)
    lo[count > 0] = 0
    lo[(count > 0) & (mean >= thresholds["medium"])] = 1
    lo[(count > 0) & (mean >= thresholds["high"])] = 2
    for arr, suffix in ((zones, ""), (lo, "_lo")):
        rgba = np.zeros((*arr.shape, 4), np.uint8)
        for code, colour in RISK_RGBA.items():
            rgba[arr == code] = colour
        _png(rgba, out / f"risk{suffix}.png")


def save_geotiff(path, arr: np.ndarray, grid, nodata: float):
    """
    Float32 GeoTIFF (EPSG:4326, deflate) for GIS users, written with Pillow +
    the three GeoTIFF tags: rasterio's GDAL DLLs are blocked by Windows Smart
    App Control on the development laptop.
    """
    from PIL import Image, TiffImagePlugin
    ifd = TiffImagePlugin.ImageFileDirectory_v2()
    ifd[33550] = (grid.dlng, grid.dlat, 0.0)                                    # ModelPixelScale
    ifd[33922] = (0.0, 0.0, 0.0, grid.lng_min, grid.lat_max, 0.0)               # ModelTiepoint
    ifd[34735] = (1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326)   # geographic, pixel-is-area, WGS 84
    ifd[42113] = str(nodata)                                                    # GDAL_NODATA
    for tag, kind in ((33550, 12), (33922, 12), (34735, 3), (42113, 2)):
        ifd.tagtype[tag] = kind
    Image.fromarray(arr.astype(np.float32), mode="F").save(path, tiffinfo=ifd, compression="tiff_adobe_deflate")


def lost_to(maps: dict, layers, grid) -> dict:
    """What replaced mangrove that existed in any earlier map but not in 2020 (by 2020 land cover)."""
    now = maps[GMW_YEARS[-1]] == 1
    ever = np.zeros_like(now)
    for y in GMW_YEARS[:-1]:
        ever |= maps[y] == 1
    gone = ever & ~now
    built = layers["built_2020"] >= BUILT_SHARE
    water = layers["water_2020"] >= PERMANENT_WATER
    return {
        "total_ha": round(grid.mask_area_ha(gone), 1),
        "built_ha": round(grid.mask_area_ha(gone & built), 1),
        "water_ha": round(grid.mask_area_ha(gone & water & ~built), 1),
        "other_ha": round(grid.mask_area_ha(gone & ~water & ~built), 1),
    }


def restoration(out, maps: dict, layers, grid, res_m: float) -> dict:
    """Score restoration candidates, save the class map + overlay + ranked sites; returns the summary."""
    now = maps[GMW_YEARS[-1]] == 1
    past = [maps[y] for y in GMW_YEARS[:-1]]
    history = np.sum(past, axis=0, dtype=np.float32) / len(past)      # share of earlier maps as mangrove
    built = layers["built_2020"]
    cand = ((history > 0) & ~now & (built < BUILT_SHARE)
            & (layers["water_2020"] < PERMANENT_WATER) & (layers["elevation_m"] <= RESTORE_MAX_ELEV_M))
    d_mg = _dist_m(now, res_m)
    cand &= d_mg <= RESTORE_MAX_DIST_M

    win1k = max(3, int(round(1000 / res_m)) | 1)
    built_near = uniform_filter(built, win1k)
    score = (0.4 * history + 0.4 * np.exp(-d_mg / 250.0)
             + 0.2 * (1 - np.clip(built_near / 0.3, 0, 1))).astype(np.float32)
    score[~cand] = 0

    cls = np.zeros(now.shape, np.int8)
    cls[score >= RESTORE_MEDIUM] = 1
    cls[score >= RESTORE_HIGH] = 2
    rest_idx = np.flatnonzero(cls.ravel()).astype(np.int32)
    np.save(out / "rest_idx.npy", rest_idx)
    np.save(out / "rest_cls.npy", cls.ravel()[rest_idx])
    save_zones(out, "restoration", cls, RESTORE_RGBA)

    comp, n = label_components(cls > 0, structure=np.ones((3, 3), bool))
    sites = []
    if n:
        flat = comp.ravel()
        order = np.argsort(flat, kind="stable")
        bounds = np.searchsorted(flat[order], np.arange(1, n + 2))
        px_ha = grid.pixel_area_ha(grid.h / 2)
        for k in range(n):
            px = order[bounds[k]:bounds[k + 1]]
            area = len(px) * px_ha
            if area < MIN_SITE_HA:
                continue
            rows, cols = np.divmod(px, grid.w)
            sc = score.ravel()[px]
            sites.append({
                "lat": round(grid.row_lat(rows.mean()), 5), "lng": round(grid.col_lng(cols.mean()), 5),
                "lat_min": round(grid.lat_max - (rows.max() + 1) * grid.dlat, 5),
                "lat_max": round(grid.lat_max - rows.min() * grid.dlat, 5),
                "lng_min": round(grid.lng_min + cols.min() * grid.dlng, 5),
                "lng_max": round(grid.lng_min + (cols.max() + 1) * grid.dlng, 5),
                "area_ha": round(area, 2),
                "mean_score": round(float(sc.mean()), 3),
                "high_share": round(float((cls.ravel()[px] == 2).mean()), 3),
                "years_mangrove": round(float(history.ravel()[px].mean() * len(past)), 1),
                "last_mangrove": int(max((y for y in GMW_YEARS[:-1] if maps[y].ravel()[px].any()), default=0)),
                "dist_to_mangrove_m": round(float(d_mg.ravel()[px].mean()), 0),
            })
        sites.sort(key=lambda s: -s["area_ha"] * s["mean_score"])
    for i, s in enumerate(sites[:N_SITES], 1):
        s["rank"] = i
    (out / "sites.json").write_text(json.dumps(sites[:N_SITES], indent=1), encoding="utf-8")

    return {
        "candidate_ha": round(grid.mask_area_ha(cls > 0), 1),
        "high_ha": round(grid.mask_area_ha(cls == 2), 1),
        "medium_ha": round(grid.mask_area_ha(cls == 1), 1),
        "n_sites": len(sites),
        "thresholds": {"medium": RESTORE_MEDIUM, "high": RESTORE_HIGH},
    }
