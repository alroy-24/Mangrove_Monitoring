"""
Simulated satellite passes for demonstrating the near-real-time pipeline
without a Google Earth Engine account.

What is modelled:
  - Sentinel-2 (optical, NDVI) every 5 days, Sentinel-1 (radar, VH) every 6 days
  - Monsoon cloud cover: Jun–Sep optical passes are mostly unusable (>70% cloud),
    so detection during the monsoon relies on radar
  - Clearing events placed preferentially in the Vasai–Thane urban zone and on
    exposed mangrove edges, matching the pipeline's loss pattern
  - Unmasked cloud shadows on optical passes: short-lived false drops that the
    detector must reject

Every injected clearing is kept as ground truth, so detection precision and
latency can be measured.
"""

from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
from scipy.ndimage import gaussian_filter, binary_erosion

from utils.gmw_loader import RealisticMangroveGenerator

SENTINEL_2 = "Sentinel-2"
SENTINEL_1 = "Sentinel-1"
MAX_USABLE_CLOUD_PCT = 70.0


@dataclass
class Scene:
    sensor: str
    acquired: date
    veg: np.ndarray           # NaN where not observed (cloud)
    cloud_pct: float
    usable: bool
    source: str = "simulation"


@dataclass
class Clearing:
    id: int
    started: date
    pixels: np.ndarray        # flat indices


class SimulatedSceneSource:
    name = "simulation"
    continuous = False          # finite schedule; the Earth Engine source keeps polling
    S2_REVISIT_DAYS = 5
    S1_REVISIT_DAYS = 6

    def __init__(self, mangrove_mask: np.ndarray, start: date = date(2025, 4, 1),
                 end: date = date(2025, 12, 31), clearing_prob: float = 0.3,
                 shadow_prob: float = 0.35, seed: int = 7):
        self.mask   = mangrove_mask.astype(bool)
        self.h, self.w = self.mask.shape
        self.rng    = np.random.RandomState(seed)
        self.clearing_prob = clearing_prob
        self.shadow_prob   = shadow_prob

        self.schedule = self._build_schedule(start, end)
        self._i = 0

        self.ndvi_base = RealisticMangroveGenerator.generate_consistent_ndvi(
            self.mask.astype(np.uint8), year=2025)
        self.vh_base = (0.25 + 0.45 * self.mask
                        + gaussian_filter(self.rng.randn(self.h, self.w) * 0.05, 1.0))
        self.damage = np.zeros((self.h, self.w))
        self.clearings: list = []
        self._site_p = self._clearing_site_weights()

    # ── Schedule ──────────────────────────────────────────────────────────────

    def _build_schedule(self, start: date, end: date) -> list:
        passes = []
        for sensor, step, offset in ((SENTINEL_2, self.S2_REVISIT_DAYS, 0),
                                     (SENTINEL_1, self.S1_REVISIT_DAYS, 2)):
            d = start + timedelta(days=offset)
            while d <= end:
                passes.append((d, sensor))
                d += timedelta(days=step)
        return sorted(passes)

    @property
    def total(self) -> int:
        return len(self.schedule)

    @property
    def processed(self) -> int:
        return self._i

    def refresh(self):
        """The whole schedule is known up front."""

    def next_pass(self, sensor: str):
        for d, s in self.schedule[self._i:]:
            if s == sensor:
                return d
        return None

    # ── Scene generation ─────────────────────────────────────────────────────

    def next_scene(self):
        if self._i >= len(self.schedule):
            return None
        acquired, sensor = self.schedule[self._i]
        self._i += 1

        if self.rng.rand() < self.clearing_prob:
            self._inject_clearing(acquired)

        if sensor == SENTINEL_2:
            return self._optical(acquired)
        return self._radar(acquired)

    def _optical(self, acquired: date) -> Scene:
        d = self.damage
        ndvi = self.ndvi_base * (1 - d) + 0.12 * d + self.rng.randn(self.h, self.w) * 0.03

        if self.rng.rand() < self.shadow_prob:
            ndvi[self._random_disk(radius=1)] -= 0.3

        cloud_frac = self._cloud_fraction(acquired.month)
        if cloud_frac > 0:
            field = gaussian_filter(self.rng.rand(self.h, self.w), sigma=8)
            cloud = field > np.quantile(field, 1 - cloud_frac)
            ndvi[cloud] = np.nan
        cloud_pct = round(cloud_frac * 100, 1)
        return Scene(SENTINEL_2, acquired, ndvi, cloud_pct, cloud_pct < MAX_USABLE_CLOUD_PCT)

    def _radar(self, acquired: date) -> Scene:
        vh = self.vh_base * (1 - 0.6 * self.damage) + self.rng.randn(self.h, self.w) * 0.03
        return Scene(SENTINEL_1, acquired, vh, 0.0, True)

    def _cloud_fraction(self, month: int) -> float:
        if 6 <= month <= 9:
            return self.rng.uniform(0.65, 0.98)
        if month in (5, 10):
            return self.rng.uniform(0.2, 0.6)
        return self.rng.uniform(0.0, 0.3)

    # ── Disturbances ─────────────────────────────────────────────────────────

    def _clearing_site_weights(self) -> np.ndarray:
        edge = self.mask & ~binary_erosion(self.mask, iterations=1)
        w = self.mask * (1.0 + 2.0 * edge)
        w[: int(self.h * 0.33)] *= 4.0            # Vasai–Thane urban pressure
        return (w / w.sum()).ravel()

    def _inject_clearing(self, started: date):
        centre = self.rng.choice(self.h * self.w, p=self._site_p)
        disk = self._disk(centre, radius=self.rng.choice([0, 1, 1, 2])) & self.mask
        pixels = np.flatnonzero(disk)
        self.damage.flat[pixels] = np.maximum(self.damage.flat[pixels],
                                              self.rng.uniform(0.7, 1.0))
        self.clearings.append(Clearing(len(self.clearings) + 1, started, pixels))

    def _random_disk(self, radius: int) -> np.ndarray:
        centre = self.rng.choice(np.flatnonzero(self.mask))
        return self._disk(centre, radius)

    def _disk(self, centre: int, radius: int) -> np.ndarray:
        r0, c0 = divmod(int(centre), self.w)
        rr, cc = np.ogrid[: self.h, : self.w]
        return (rr - r0) ** 2 + (cc - c0) ** 2 <= radius ** 2
