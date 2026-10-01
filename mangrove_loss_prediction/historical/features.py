"""
Per-pixel features for "will this mangrove pixel be lost next year?", all on
a tile's 30 m grid and all known at year t (nothing from the future).

From the mangrove maps up to t (GMW v3 to 2020, then GMW 2020 updated with Sentinel-2 loss, recent.py):
  dist_recent_loss_m   distance to the nearest pixel lost in the previous map interval
  recent_loss_density  share of mangrove within ~300 m lost in the previous interval
  dist_edge_m          distance to the nearest non-mangrove pixel (edge exposure)
  mangrove_density     share of the ~300 m neighbourhood that is mangrove
  mangrove_persistence share of the earlier maps that had this pixel as mangrove (stability, 0-1;
                       a share, not a count, so it means the same whatever the number of earlier maps)

From Earth Engine layers:
  dist_built_m         distance to built-up land in the latest GHSL epoch <= t
                       (JRC/GHSL/P2023A/GHS_BUILT_S, 100 m, >= 20% built)
  built_density        built-up share within ~1 km, same epoch
  dist_water_m         distance to water that was present in >= 75% of the 10 years before t
  water_occurrence     share of the 10 years before t the pixel was water
                       (JRC GSW YearlyHistory, so no post-t flooding leaks in)
  elevation_m          NASADEM elevation
"""

import numpy as np
from scipy.ndimage import distance_transform_edt, uniform_filter

from .gmw import region_grid
from .store import LazyLayers, TileStore

GHSL_EPOCHS   = [1995, 2000, 2005, 2010, 2015, 2020]
GHSL_BUILT    = "JRC/GHSL/P2023A/GHS_BUILT_S"
GSW_YEARLY    = "JRC/GSW1_4/YearlyHistory"     # 1984-2021, waterClass 0 nodata / 1 land / 2-3 water
WATER_YEARS   = 10
# Years t that features are ever built for (training, test, the 2020 forecast, the Sentinel-2-refreshed
# backtests 2021-2024 and the current forecast 2026). JRC yearly water ends in 2021, so the later years'
# water history covers the observed years of their 10-year window.
FEATURE_YEARS = [2007, 2008, 2009, 2015, 2016, 2017, 2018, 2020, 2021, 2022, 2023, 2024, 2026]
DEM           = "NASA/NASADEM_HGT/001"
BUILT_SHARE   = 0.20          # a 100 m GHSL cell counts as built-up at >= 20% built surface
PERMANENT_WATER = 0.75        # water in >= 75% of the observed years

FEATURES = [
    "dist_recent_loss_m", "recent_loss_density", "dist_edge_m", "mangrove_density",
    "mangrove_persistence", "dist_built_m", "built_density", "dist_water_m",
    "water_occurrence", "elevation_m",
]

FEATURE_LABELS = {
    "dist_recent_loss_m":  "Distance to recent loss",
    "recent_loss_density": "Recent loss nearby",
    "dist_edge_m":         "Distance to mangrove edge",
    "mangrove_density":    "Mangrove density (300 m)",
    "mangrove_persistence": "Mangrove in earlier maps (share)",
    "dist_built_m":        "Distance to built-up",
    "built_density":       "Built-up density (1 km)",
    "dist_water_m":        "Distance to permanent water",
    "water_occurrence":    "Water occurrence",
    "elevation_m":         "Elevation",
}


LAYER_NAMES = ([f"built_{e}" for e in GHSL_EPOCHS] + [f"water_{t}" for t in FEATURE_YEARS] + ["elevation_m"])


def download_layers(ee, tile: dict, store: TileStore, log=print):
    """Fetch any static / multi-epoch context layers not cached yet (one file each, so this resumes)."""
    from realtime.gee_source import download_grid
    grid = region_grid(tile)

    built = ee.ImageCollection(GHSL_BUILT)
    for epoch in GHSL_EPOCHS:
        if store.has(f"built_{epoch}"):
            continue
        img = built.filter(ee.Filter.calendarRange(epoch, epoch, "year")).first().select("built_surface")
        # built_surface is m² per 100 m cell (10,000 m²)
        store.put(f"built_{epoch}", np.nan_to_num(download_grid(ee, img.divide(10_000), grid)).astype(np.float32))
        log(f"    GHSL built-up {epoch}")
    yearly = ee.ImageCollection(GSW_YEARLY)
    for t in FEATURE_YEARS:
        if store.has(f"water_{t}"):
            continue
        cls = yearly.filter(ee.Filter.calendarRange(t - WATER_YEARS, t - 1, "year")).select("waterClass")
        seen  = cls.map(lambda im: im.gt(0)).sum()
        water = cls.map(lambda im: im.gte(2)).sum()
        occ = water.divide(seen.max(1))
        store.put(f"water_{t}", np.nan_to_num(download_grid(ee, occ, grid)).astype(np.float32))
        log(f"    JRC water {t - WATER_YEARS}-{t - 1}")
    if not store.has("elevation_m"):
        store.put("elevation_m", np.nan_to_num(
            download_grid(ee, ee.Image(DEM).select("elevation"), grid)).astype(np.float32))
        log("    NASADEM elevation")


def load_layers(tile: dict) -> LazyLayers:
    """Context layers for a tile, read from disk on access (must be downloaded)."""
    store = TileStore(tile)
    missing = store.missing(LAYER_NAMES)
    if missing:
        raise RuntimeError(f"{tile['slug']}: {len(missing)} context layers not downloaded — "
                           f"run python -m historical.run --download")
    return LazyLayers(store, LAYER_NAMES)


MAX_DIST_M = 10_000.0   # "farther than 10 km" (or none in the tile) all read the same; keeps float16 finite


def _dist_m(target: np.ndarray, res_m: float) -> np.ndarray:
    """Distance (m) from every pixel to the nearest True pixel of `target`, capped at MAX_DIST_M."""
    if not target.any():
        return np.full(target.shape, MAX_DIST_M, dtype=np.float32)
    return np.minimum(distance_transform_edt(~target) * res_m, MAX_DIST_M).astype(np.float32)


def features_at(year: int, maps: dict, layers: dict, res_m: float) -> dict:
    """Feature rasters as known in `year` (uses GMW maps <= year only)."""
    past = sorted(y for y in maps if y <= year)
    now  = maps[year].astype(bool)

    if len(past) >= 2:
        prev = maps[past[-2]].astype(bool)
        recent_loss = prev & ~now
    else:
        prev = now
        recent_loss = np.zeros_like(now)

    win300 = max(3, int(round(300 / res_m)) | 1)
    win1k  = max(3, int(round(1000 / res_m)) | 1)
    prev_density = uniform_filter(prev.astype(np.float32), win300)
    loss_density = uniform_filter(recent_loss.astype(np.float32), win300)

    epoch = max(e for e in GHSL_EPOCHS if e <= max(year, GHSL_EPOCHS[0]))
    built = layers[f"built_{epoch}"]
    water = layers[f"water_{year}"]

    return {
        "dist_recent_loss_m":  _dist_m(recent_loss, res_m),
        "recent_loss_density": np.where(prev_density > 0, loss_density / np.maximum(prev_density, 1e-6), 0)
                                 .astype(np.float32),
        "dist_edge_m":         _dist_m(~now, res_m),
        "mangrove_density":    uniform_filter(now.astype(np.float32), win300),
        "mangrove_persistence": (sum(maps[y].astype(np.float32) for y in past[:-1]) / (len(past) - 1)
                                 if len(past) > 1 else np.zeros(now.shape, np.float32)),
        "dist_built_m":        _dist_m(built >= BUILT_SHARE, res_m),
        "built_density":       uniform_filter(built, win1k),
        "dist_water_m":        _dist_m(water >= PERMANENT_WATER, res_m),
        "water_occurrence":    water,
        "elevation_m":         layers["elevation_m"],
    }
