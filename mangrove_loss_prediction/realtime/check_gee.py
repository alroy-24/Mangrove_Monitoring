"""
Earth Engine connectivity check for live tracking.

    cd mangrove_loss_prediction
    python -m realtime.check_gee --project <your-cloud-project-id>

Verifies authentication, dataset access, the mangrove mask and one real
download per sensor, then prints value ranges so thresholds can be sanity-checked.
"""

import argparse
import time
from datetime import date, timedelta
from pathlib import Path

import numpy as np

import config
from realtime import AnalysisGrid
from realtime import gee_source
from realtime.simulator import SENTINEL_1, SENTINEL_2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True, help="Google Cloud project registered for Earth Engine")
    ap.add_argument("--days", type=int, default=60, help="history to search for passes")
    args = ap.parse_args()

    r = config.LIVE_REGION
    t = time.time()
    gee_source.initialize(args.project)
    print(f"[ok] Earth Engine initialised with project {args.project!r}")

    grid = AnalysisGrid.from_resolution(r["lat_bounds"], r["lng_bounds"], r["resolution_m"])
    print(f"[..] Region {r['name']}: grid {grid.h}×{grid.w} at {r['resolution_m']} m")

    src = gee_source.EarthEngineSceneSource(grid, start=date.today() - timedelta(days=args.days))
    print(f"[ok] Sentinel-1 orbit direction used: {src.s1_orbit}")

    mask = src.mangrove_mask(Path("data/live_cache/check_mask.npy"))
    print(f"[ok] Mangrove mask: {int(mask.sum()):,} px = {grid.mask_area_ha(mask):,.0f} ha")

    src.refresh()
    by_sensor = {s: [d for d, sn in src._queue if sn == s] for s in (SENTINEL_2, SENTINEL_1)}
    for s, dates in by_sensor.items():
        print(f"[ok] {s}: {len(dates)} passes in the last {args.days} days, latest {dates[-1] if dates else '—'}")

    # Download the most recent pass of each sensor
    for sensor in (SENTINEL_2, SENTINEL_1):
        if not by_sensor[sensor]:
            continue
        src._queue = [(by_sensor[sensor][-1], sensor)]
        t0 = time.time()
        scene = src.next_scene()
        on_mg = scene.veg[mask.astype(bool)]
        on_mg = on_mg[~np.isnan(on_mg)]
        stats = (f"mangrove median {np.median(on_mg):.3f}, p10 {np.percentile(on_mg, 10):.3f}, "
                 f"p90 {np.percentile(on_mg, 90):.3f}") if on_mg.size else "no clear mangrove pixels"
        print(f"[ok] {sensor} {scene.acquired}: {time.time() - t0:.1f}s, "
              f"{scene.cloud_pct}% of mangroves unobserved, usable={scene.usable}; {stats}")

    Path("data/live_cache/check_mask.npy").unlink(missing_ok=True)
    print(f"Done in {time.time() - t:.0f}s")


if __name__ == "__main__":
    main()
