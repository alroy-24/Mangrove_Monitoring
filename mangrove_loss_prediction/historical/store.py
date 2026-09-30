"""
Cached rasters for one tile, one compressed file per layer:

    data/gmw_real/<slug>/<layer>.npz        (array under key "a")

One file per layer means an interrupted download resumes where it stopped,
and training reads only the two or three layers a feature year needs, which
keeps memory low on large tiles.

Layers: gmw_<year> (uint8 mask), built_<epoch>, water_<year>, elevation_m
(float32), and india (uint8) on tiles that touch a land border.
"""

from collections import OrderedDict
from collections.abc import Mapping
from pathlib import Path

import numpy as np

CACHE_DIR = Path(__file__).resolve().parent.parent / "data" / "gmw_real"


class TileStore:
    def __init__(self, tile: dict):
        self.tile = tile
        self.dir = CACHE_DIR / tile["slug"]
        _migrate_legacy(tile, self)

    def path(self, name: str) -> Path:
        return self.dir / f"{name}.npz"

    def has(self, name: str) -> bool:
        return self.path(name).exists()

    def get(self, name: str) -> np.ndarray:
        with np.load(self.path(name)) as z:
            return z["a"]

    def put(self, name: str, arr: np.ndarray):
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self.dir / f"{name}.tmp.npz"
        np.savez_compressed(tmp, a=arr)
        tmp.replace(self.path(name))

    def missing(self, names) -> list:
        return [n for n in names if not self.has(n)]


class LazyLayers(Mapping):
    """Read-only {layer: array} that loads from disk on access and keeps the last few."""

    def __init__(self, store: TileStore, names: list, keep: int = 4):
        self._store, self._names, self._keep = store, list(names), keep
        self._cache: OrderedDict = OrderedDict()

    def __getitem__(self, name):
        if name not in self._names:
            raise KeyError(name)
        if name in self._cache:
            self._cache.move_to_end(name)
            return self._cache[name]
        arr = self._store.get(name)
        self._cache[name] = arr
        if len(self._cache) > self._keep:
            self._cache.popitem(last=False)
        return arr

    def __iter__(self):
        return iter(self._names)

    def __len__(self):
        return len(self._names)


def _migrate_legacy(tile: dict, store: TileStore):
    """Split the combined caches written before tiles existed (Mumbai–Thane only)."""
    old_maps = CACHE_DIR / f"{tile['slug']}_{tile['resolution_m']}m.npz"
    old_layers = CACHE_DIR / f"{tile['slug']}_{tile['resolution_m']}m_layers.npz"
    if store.dir.exists() or not old_maps.exists():
        return
    with np.load(old_maps) as z:
        for k in z.files:                       # y1996 ... y2020
            store.put(f"gmw_{int(k[1:])}", z[k].astype(np.uint8))
    if old_layers.exists():
        with np.load(old_layers) as z:
            for k in z.files:
                store.put(k, z[k])
