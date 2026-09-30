"""
Global Mangrove Watch v3 annual extent maps, sampled from Earth Engine on each
tile's 30 m grid (see regions.py).

GMW v3 years: 1996, 2007-2010, 2015-2020. Each year is a vector layer in the
awesome-gee-community-catalog; it is rasterised server-side and downloaded
with computePixels, one cached file per year (historical/store.py).

On tiles that touch a land border the neighbouring country's side is masked
out: LSIB polygons are painted, and pixels outside every (simplified) polygon,
such as coastal mangrove, take the country of the nearest polygon.

    python -m historical.gmw --project <ee-project> [--tiles slug,...]   # download + change stats
"""

import argparse

import numpy as np
from scipy.ndimage import distance_transform_edt

import ee_auth
import regions
from realtime.grid import AnalysisGrid
from .store import TileStore

GMW_YEARS = [1996, 2007, 2008, 2009, 2010, 2015, 2016, 2017, 2018, 2019, 2020]
GMW_ASSET = "projects/sat-io/open-datasets/GMW/extent/gmw_v3_{}_vec"
LSIB      = "USDOS/LSIB_SIMPLE/2017"


def region_grid(tile: dict) -> AnalysisGrid:
    return AnalysisGrid.from_resolution(tile["lat_bounds"], tile["lng_bounds"], tile["resolution_m"])


def _rect(ee, g: AnalysisGrid):
    return ee.Geometry.Rectangle([g.lng_min, g.lat_min, g.lng_max, g.lat_max], "EPSG:4326", False)


def download_gmw(ee, tile: dict, store: TileStore, log=print):
    """Fetch any GMW years (and the border mask) not cached yet."""
    from realtime.gee_source import download_grid
    grid = region_grid(tile)
    rect = _rect(ee, grid)
    for year in GMW_YEARS:
        if store.has(f"gmw_{year}"):
            continue
        fc = ee.FeatureCollection(GMW_ASSET.format(year)).filterBounds(rect)
        img = ee.Image(0).byte().paint(fc, 1)
        mask = (download_grid(ee, img, grid) > 0.5).astype(np.uint8)
        store.put(f"gmw_{year}", mask)
        log(f"    GMW {year}: {grid.mask_area_ha(mask):,.0f} ha")
    if tile["border"] and not store.has("india"):
        lsib = ee.FeatureCollection(LSIB).filterBounds(rect)
        img = (ee.Image(0).byte()
               .paint(lsib.filter(ee.Filter.eq("country_na", "India")), 1)
               .paint(lsib.filter(ee.Filter.inList("country_na", tile["border"])), 2))
        lab = np.nan_to_num(download_grid(ee, img, grid)).astype(np.uint8)
        if (lab == 0).any():                     # sea / simplified coastline: nearest country
            _, (ri, ci) = distance_transform_edt(lab == 0, return_indices=True)
            lab = lab[ri, ci]
        store.put("india", (lab == 1).astype(np.uint8))
        log(f"    border mask: {(lab != 1).mean():.0%} of the tile is outside India")


def load_gmw(tile: dict) -> dict:
    """{year: uint8 mask (1 = mangrove, India side only)} for every GMW year (must be downloaded)."""
    store = TileStore(tile)
    missing = store.missing([f"gmw_{y}" for y in GMW_YEARS] + (["india"] if tile["border"] else []))
    if missing:
        raise RuntimeError(f"{tile['slug']}: {len(missing)} GMW layers not downloaded — "
                           f"run python -m historical.run --download")
    india = store.get("india").astype(bool) if tile["border"] else None
    maps = {}
    for y in GMW_YEARS:
        m = store.get(f"gmw_{y}")
        maps[y] = (m & india).astype(np.uint8) if india is not None else m
    return maps


def change_table(maps: dict, grid: AnalysisGrid) -> list:
    """Gross loss / gain between consecutive GMW years, plus how much loss persists."""
    years = sorted(maps)
    rows = []
    for i, (y1, y2) in enumerate(zip(years, years[1:])):
        loss = (maps[y1] == 1) & (maps[y2] == 0)
        gain = (maps[y1] == 0) & (maps[y2] == 1)
        row = {
            "period": f"{y1}-{y2}",
            "mangrove_ha": grid.mask_area_ha(maps[y1]),
            "loss_ha": grid.mask_area_ha(loss),
            "gain_ha": grid.mask_area_ha(gain),
            "loss_px": int(loss.sum()),
        }
        if i + 2 < len(years):                       # loss still absent at the next map
            y3 = years[i + 2]
            row["persistent_loss_px"] = int((loss & (maps[y3] == 0)).sum())
        rows.append(row)
    return rows


if __name__ == "__main__":
    import ee

    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True)
    ap.add_argument("--tiles", default=regions.DEFAULT_TILE, help="comma-separated slugs, or 'all'")
    args = ap.parse_args()
    ee_auth.initialize(args.project)

    slugs = list(regions.BY_SLUG) if args.tiles == "all" else args.tiles.split(",")
    for slug in slugs:
        t = regions.tile(slug)
        download_gmw(ee, t, TileStore(t))
        maps, grid = load_gmw(t), region_grid(t)
        print(f"\n{t['name']}: {grid.shape[0]}×{grid.shape[1]} px at {t['resolution_m']} m\n")
        print(f"{'period':>10} {'mangrove ha':>12} {'loss ha':>9} {'gain ha':>9} {'loss px':>8} {'persists':>9}")
        for r in change_table(maps, grid):
            pers = r.get("persistent_loss_px")
            pers_s = f"{pers / r['loss_px']:.0%}" if pers is not None and r["loss_px"] else "–"
            print(f"{r['period']:>10} {r['mangrove_ha']:>12,.0f} {r['loss_ha']:>9,.0f} "
                  f"{r['gain_ha']:>9,.0f} {r['loss_px']:>8,} {pers_s:>9}")
