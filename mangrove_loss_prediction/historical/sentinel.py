"""
What happened after 2020? An independent check of the 2020 forecast with Sentinel-2.

GMW v3 stops in 2020, so the risk model's forecast (2020 -> 2021) could only be
scored on the past. Here each dry season (1 Jan - 30 Apr, few clouds on the
Indian coasts) gets a Sentinel-2 median NDVI composite at 30 m, cloud-masked
with Cloud Score+, for 2020-2026. On GMW 2020 mangrove that was green in the
2020 composite (NDVI >= 0.3, so map and imagery agree), a pixel counts as LOST
in year Y when its NDVI is below 0.2 (bare ground, water, built) in Y and again
in Y+1, so a single flooded or cloud-contaminated season does not count.

The forecast never saw any of this imagery, and the labels come from a
different sensor and method than the GMW maps it was trained on, so this is a
genuine forward test:

  one-year     lost in 2021 (and still in 2022)   vs the 2020->2021 forecast
  cumulative   lost by 2025 (and still in 2026)   vs the same forecast

    python -m historical.sentinel --download [--belts konkan]   # composites from Earth Engine
    python -m historical.sentinel [--belts konkan]              # score + observed-loss overlays
"""

import argparse
import json
from datetime import datetime, timezone

import numpy as np
from sklearn.metrics import roc_auc_score

import regions
from . import outputs
from .gmw import region_grid
from .model import OUT_DIR
from .store import TileStore

S2_YEARS = list(range(2020, 2027))
BASE_YEAR = 2020
GREEN_NDVI = 0.3        # vegetated in the 2020 dry season
BARE_NDVI = 0.2         # below this: no canopy
CLEAR = 0.6             # Cloud Score+ threshold
LOSS_RGBA = {y: c for y, c in zip(range(2021, 2026), [       # year first seen lost, light -> dark red
    [252, 165, 165, 255], [248, 113, 113, 255], [239, 68, 68, 255], [220, 38, 38, 255], [153, 27, 27, 255]])}


def download_s2(ee, tile: dict, store: TileStore, log=print):
    from realtime.gee_source import download_grid
    grid = region_grid(tile)
    rect = ee.Geometry.Rectangle([grid.lng_min, grid.lat_min, grid.lng_max, grid.lat_max], "EPSG:4326", False)
    for y in S2_YEARS:
        name = f"s2ndvi_{y}"
        if store.has(name):
            continue
        since, until = f"{y}-01-01", f"{y}-05-01"
        cs = ee.ImageCollection("GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED").filterBounds(rect).filterDate(since, until)
        col = (ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED").filterBounds(rect).filterDate(since, until)
               .linkCollection(cs, ["cs"])
               .map(lambda im: im.updateMask(im.select("cs").gte(CLEAR)).normalizedDifference(["B8", "B4"])))
        store.put(name, download_grid(ee, col.median(), grid).astype(np.float32))
        log(f"    Sentinel-2 dry-season NDVI {y}")


def _auc(y, s):
    return round(float(roc_auc_score(y, s)), 3) if 0 < y.sum() < len(y) else None


def _top10(y, s):
    if not y.sum():
        return None
    order = np.argsort(-s, kind="stable")
    return round(float(y[order[: len(s) // 10]].sum() / y.sum()), 3)


def observed_loss(tile: dict) -> dict:
    """Per GMW-2020 mangrove pixel of the tile's forecast: Sentinel-2 NDVI by year, which pixels were green
    in 2020 (ok), which years had a clear view (seen), and the first year each was seen lost (0 = never)."""
    store = TileStore(tile)
    out = OUT_DIR / "tiles" / tile["slug"]
    idx = np.load(out / "px_idx.npy")
    ndvi = {y: store.get(f"s2ndvi_{y}").ravel()[idx] for y in S2_YEARS}

    ok = ndvi[BASE_YEAR] >= GREEN_NDVI                         # green in 2020: map and imagery agree
    low = {y: ndvi[y] < BARE_NDVI for y in S2_YEARS}
    seen = {y: ~np.isnan(ndvi[y]) for y in S2_YEARS}

    first_lost = np.zeros(len(idx), np.int16)
    for y in range(BASE_YEAR + 1, S2_YEARS[-1]):
        new = (first_lost == 0) & low[y] & low[y + 1]
        first_lost[new] = y
    first_lost[~ok] = 0
    return {"idx": idx, "ndvi": ndvi, "ok": ok, "seen": seen, "first_lost": first_lost,
            "risk": np.load(out / "px_risk.npy").astype(np.float32), "X": np.load(out / "px_X.npy").astype(np.float32)}


def score_tile(tile: dict) -> dict:
    """Observed loss after 2020 on one tile, the forecast's skill at predicting it, and the overlay."""
    grid = region_grid(tile)
    out = OUT_DIR / "tiles" / tile["slug"]
    o = observed_loss(tile)
    idx, ok, seen, first_lost, risk, X = o["idx"], o["ok"], o["seen"], o["first_lost"], o["risk"], o["X"]

    px_ha = grid.pixel_area_ha(grid.h / 2)
    by_year = {str(y): round(float(((first_lost == y) & ok).sum() * px_ha), 1) for y in range(BASE_YEAR + 1, S2_YEARS[-1])}

    # Overlay: observed loss since 2020, coloured by the first year it was seen
    codes = np.zeros(grid.shape, np.int16)
    codes.ravel()[idx] = first_lost
    outputs.save_classes(out, "s2loss", codes, LOSS_RGBA)

    usable = ok & seen[2021] & seen[2022]
    one = (first_lost == 2021)[usable]
    cum_ok = ok & seen[2025] & seen[2026]
    cum = ((first_lost > 0) & (first_lost <= 2025))[cum_ok]
    col = {"dist_edge_m": 2, "dist_recent_loss_m": 0}
    return {
        "slug": tile["slug"], "name": tile["name"],
        "green_2020_px": int(ok.sum()), "gmw_2020_px": int(len(idx)),
        "observed_loss_ha_by_year": by_year,
        "observed_loss_ha_total": round(sum(by_year.values()), 1),
        "raw": {  # kept for the belt-level pooled scores
            "one": (one, risk[usable], -X[usable, col["dist_edge_m"]], -X[usable, col["dist_recent_loss_m"]]),
            "cum": (cum, risk[cum_ok], -X[cum_ok, col["dist_edge_m"]], -X[cum_ok, col["dist_recent_loss_m"]]),
        },
    }


def score_belt(belt_key: str, log=print) -> dict:
    tiles = [t for t in regions.belt_tiles(belt_key)
             if TileStore(t).has(f"s2ndvi_{S2_YEARS[-1]}") and (OUT_DIR / "tiles" / t["slug"] / "px_idx.npy").exists()]
    if not tiles:
        log(f"{belt_key}: no Sentinel-2 composites / forecasts, skipped")
        return None
    rows = [score_tile(t) for t in tiles]
    result = {}
    for horizon, label in (("one", "Lost in 2021, still lost in 2022"), ("cum", "Lost by 2025, still lost in 2026")):
        y = np.concatenate([r["raw"][horizon][0] for r in rows])
        s = np.concatenate([r["raw"][horizon][1] for r in rows])
        e = np.concatenate([r["raw"][horizon][2] for r in rows])
        n = np.concatenate([r["raw"][horizon][3] for r in rows])
        result[horizon] = {
            "label": label, "n_pixels": int(len(y)), "n_lost": int(y.sum()),
            "base_rate": round(float(y.mean()), 4) if len(y) else None,
            "forecast": {"roc_auc": _auc(y, s), "loss_caught_top10pct": _top10(y, s)},
            "baseline_near_edge": {"roc_auc": _auc(y, e), "loss_caught_top10pct": _top10(y, e)},
            "baseline_near_recent_loss": {"roc_auc": _auc(y, n), "loss_caught_top10pct": _top10(y, n)},
        }
        log(f"  {label}: {int(y.sum()):,} of {len(y):,} px; forecast AUC {result[horizon]['forecast']['roc_auc']}, "
            f"top10% {result[horizon]['forecast']['loss_caught_top10pct']}; edge baseline "
            f"{result[horizon]['baseline_near_edge']['roc_auc']}")
    for r in rows:
        del r["raw"]
    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "belt": belt_key,
        "method": (f"Sentinel-2 dry-season (Jan–Apr) median NDVI, Cloud Score+ ≥ {CLEAR}; GMW 2020 mangrove with "
                   f"NDVI ≥ {GREEN_NDVI} in 2020; lost in year Y if NDVI < {BARE_NDVI} in Y and Y+1."),
        "years": S2_YEARS,
        "validation": result,
        "observed_loss_ha_by_year": {str(y): round(sum(r["observed_loss_ha_by_year"][str(y)] for r in rows), 1)
                                     for y in range(BASE_YEAR + 1, S2_YEARS[-1])},
        "tiles": rows,
    }
    (OUT_DIR / "belts" / belt_key / "sentinel_validation.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    return summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--download", action="store_true")
    ap.add_argument("--belts", default="konkan")
    ap.add_argument("--tiles", default=None, help="download only these tile slugs (e.g. one per belt)")
    ap.add_argument("--project", default=None)
    args = ap.parse_args()
    belts = [b["key"] for b in regions.BELTS] if args.belts == "all" else args.belts.split(",")
    if args.download:
        import ee
        import ee_auth
        from .run import _project
        ee_auth.initialize(_project(args))
        tiles = ([regions.tile(s) for s in args.tiles.split(",")] if args.tiles
                 else [t for b in belts for t in regions.belt_tiles(b)])
        for t in tiles:
            print(f"{t['name']}", flush=True)
            download_s2(ee, t, TileStore(t), log=lambda m: print(m, flush=True))
        return
    from .model import write_index
    for b in belts:
        print(f"\n=== {b}")
        score_belt(b)
    write_index()


if __name__ == "__main__":
    main()
