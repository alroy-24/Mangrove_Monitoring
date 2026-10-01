"""
Mangrove maps after 2020: GMW v3 2020 updated with the loss Sentinel-2 has seen since.

GMW v3 stops in 2020. Each dry season (Jan-Apr) 2020-2026 has a Sentinel-2 median NDVI
composite (sentinel.py). On GMW 2020 mangrove that was green in 2020 (NDVI >= 0.3):

  confirmed loss in year Y    NDVI < 0.2 in Y and again in Y+1 (first such Y), so 2021-2025
  provisional loss in 2026    NDVI < 0.2 in 2026, not confirmed yet (needs the 2027 season)

The map for year Y is GMW 2020 minus every loss first seen in or before Y. Only loss is
tracked: NDVI cannot tell new mangrove from other new vegetation, so gains after 2020 are
not mapped, and pixels GMW calls mangrove but that were not green in 2020 never change.

Forecasts made in year Y may only use what was known in Y: losses confirmed by Y's images
(first seen <= Y-1) plus pixels bare in Y itself (provisional). `known_maps` builds exactly
that, so the 2021-2024 backtests and the 2026 forecast see the same kind of inputs.
"""

import numpy as np

from .store import TileStore

S2_MAP_YEARS = list(range(2021, 2027))
PROVISIONAL_YEAR = 2026
SOURCE_GMW = "GMW v3"
SOURCE_S2 = "GMW 2020 − Sentinel-2 loss"
SOURCE_S2_PROVISIONAL = "GMW 2020 − Sentinel-2 loss (provisional)"


def available(tile: dict) -> bool:
    from .sentinel import S2_YEARS
    store = TileStore(tile)
    return all(store.has(f"s2ndvi_{y}") for y in S2_YEARS)


def year_source(y: int) -> str:
    return SOURCE_GMW if y <= 2020 else SOURCE_S2_PROVISIONAL if y == PROVISIONAL_YEAR else SOURCE_S2


def s2_loss(tile: dict, gmw2020: np.ndarray) -> dict:
    """Per GMW-2020 mangrove pixel (flat index `idx`, sorted): NDVI by year, green in 2020 (ok),
    clear view by year (seen), bare by year (low), first confirmed loss year (0 = none)."""
    from .sentinel import BARE_NDVI, BASE_YEAR, GREEN_NDVI, S2_YEARS
    store = TileStore(tile)
    idx = np.flatnonzero(gmw2020.ravel() == 1).astype(np.int32)
    ndvi = {y: store.get(f"s2ndvi_{y}").ravel()[idx] for y in S2_YEARS}
    ok = ndvi[BASE_YEAR] >= GREEN_NDVI
    low = {y: (ndvi[y] < BARE_NDVI) & ok for y in S2_YEARS}
    seen = {y: ~np.isnan(ndvi[y]) for y in S2_YEARS}
    first_lost = np.zeros(len(idx), np.int16)
    for y in range(BASE_YEAR + 1, S2_YEARS[-1]):
        first_lost[(first_lost == 0) & low[y] & low[y + 1]] = y
    return {"idx": idx, "ndvi": ndvi, "ok": ok, "seen": seen, "low": low, "first_lost": first_lost}


def _minus(gmw2020: np.ndarray, idx: np.ndarray, gone: np.ndarray) -> np.ndarray:
    m = (gmw2020 == 1).astype(np.uint8)
    m.ravel()[idx[gone]] = 0
    return m


def known_maps(gmw: dict, s: dict, year: int) -> dict:
    """GMW maps up to 2020 plus the post-2020 maps as they were known in `year`."""
    maps = {y: m for y, m in gmw.items() if y <= 2020}
    fl = s["first_lost"]
    confirmed_before = (fl > 0) & (fl <= year - 1)
    for k in range(2021, year):
        maps[k] = _minus(gmw[2020], s["idx"], (fl > 0) & (fl <= k))
    if year >= 2021:
        maps[year] = _minus(gmw[2020], s["idx"], confirmed_before | s["low"][year])
    return maps


def state_maps(gmw: dict, s: dict) -> dict:
    """Best current knowledge of every post-2020 year: confirmed loss, plus provisional loss in 2026."""
    fl = s["first_lost"]
    out = {y: _minus(gmw[2020], s["idx"], (fl > 0) & (fl <= y)) for y in S2_MAP_YEARS if y < PROVISIONAL_YEAR}
    out[PROVISIONAL_YEAR] = known_maps(gmw, s, PROVISIONAL_YEAR)[PROVISIONAL_YEAR]
    return out
