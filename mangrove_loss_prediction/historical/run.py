"""
Real-data pipeline across India's mangrove belts (regions.py).

    python -m historical.run --download [--belts konkan,sundarbans | --tiles slug,...]
        fetch GMW history + context layers from Earth Engine (resumes; EE_PROJECT or --project)
    python -m historical.run [--belts ...]
        train / evaluate one model per belt and write outputs/real/<belt>/... (cached data only)
    python -m historical.run --national
        cross-belt transfer experiments -> outputs/real/national.json

Belts whose tiles are not all downloaded are skipped when modelling.
"""

import argparse
import os
import time
from pathlib import Path

import regions


def _selected_tiles(args) -> list:
    if args.tiles:
        return [regions.tile(s) for s in args.tiles.split(",")]
    belts = [b["key"] for b in regions.BELTS] if args.belts in (None, "all") else args.belts.split(",")
    return [t for b in belts for t in regions.belt_tiles(b)]


def download(tiles: list, project: str):
    import ee
    import ee_auth
    from .features import download_layers
    from .gmw import download_gmw
    from .store import TileStore

    ee_auth.initialize(project)
    for i, t in enumerate(tiles, 1):
        t0 = time.time()
        print(f"[{i}/{len(tiles)}] {t['name']} ({t['slug']})", flush=True)
        store = TileStore(t)
        for attempt in range(3):                  # transient EE / network errors: retry the tile
            try:
                download_gmw(ee, t, store, log=lambda m: print(m, flush=True))
                download_layers(ee, t, store, log=lambda m: print(m, flush=True))
                break
            except Exception as exc:
                print(f"    attempt {attempt + 1} failed: {type(exc).__name__}: {exc}", flush=True)
                if attempt == 2:
                    raise
                time.sleep(30)
        print(f"    done in {time.time() - t0:.0f}s", flush=True)


def _project(args) -> str:
    if args.project:
        return args.project
    env = Path(__file__).resolve().parents[2] / "backend" / ".env"
    if not os.getenv("EE_PROJECT") and env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            if line.startswith("EE_PROJECT="):
                return line.split("=", 1)[1].strip()
    if os.getenv("EE_PROJECT"):
        return os.environ["EE_PROJECT"]
    raise SystemExit("Pass --project or set EE_PROJECT")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--download", action="store_true")
    ap.add_argument("--national", action="store_true")
    ap.add_argument("--belts", default=None, help="comma-separated belt keys, or 'all'")
    ap.add_argument("--tiles", default=None, help="comma-separated tile slugs")
    ap.add_argument("--project", default=None)
    args = ap.parse_args()

    if args.download:
        download(_selected_tiles(args), _project(args))
        return
    if args.national:
        from .national import main as national_main
        national_main()
        return
    from .model import run_belts
    belts = None if args.belts in (None, "all") else args.belts.split(",")
    run_belts(belts)


if __name__ == "__main__":
    main()
