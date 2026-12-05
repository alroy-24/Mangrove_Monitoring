"""
Real satellite passes from Google Earth Engine.

  Sentinel-2  COPERNICUS/S2_SR_HARMONIZED, cloud-masked with Cloud Score+
              (cs >= 0.6 is clear) -> NDVI
  Sentinel-1  COPERNICUS/S1_GRD, IW mode, VH, one orbit direction only
              (ascending and descending views differ, so mixing them would
              corrupt the baseline) -> speckle-filtered, scaled to 0..1

Each acquisition day becomes one Scene on the AnalysisGrid, downloaded in
tiles with ee.data.computePixels. Produces the same Scene objects as the
simulator, so LossDetector and the rest of the pipeline are unchanged.

Authentication: run `earthengine authenticate` once; pass the Google Cloud
project registered for Earth Engine.
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np

from .grid import AnalysisGrid
from .simulator import Scene, SENTINEL_1, SENTINEL_2

S2_COLLECTION = "COPERNICUS/S2_SR_HARMONIZED"
CS_PLUS       = "GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED"
S1_COLLECTION = "COPERNICUS/S1_GRD"
# Global Mangrove Watch v3 (2020) from the awesome-gee-community-catalog;
# falls back to the official Giri et al. (2000) Landsat mangrove map.
GMW_2020  = "projects/sat-io/open-datasets/GMW/extent/gmw_v3_2020_vec"
GIRI_2000 = "LANDSAT/MANGROVE_FORESTS"

CLEAR_THRESHOLD      = 0.6
MIN_OBSERVED_FRACTION = 0.3    # a pass must see >=30% of the mangrove pixels
# Cloud Score+ is published a day or two after the Sentinel-2 image. Without it every pixel is
# masked and the pass would be recorded as 100% cloud (and never retried), so a new optical
# pass waits for its Cloud Score+ layer, for at most this many days after acquisition.
CS_PLUS_MAX_WAIT_DAYS = 5
NODATA = -9999.0
TILE   = 1024


def initialize(project: str):
    """User credentials on a laptop, a service-account key on a server (see ee_auth.py)."""
    import ee_auth
    ee_auth.initialize(project)


class EarthEngineSceneSource:
    name = "earth_engine"
    continuous = True

    def __init__(self, grid: AnalysisGrid, start: date):
        import ee
        self.ee = ee
        self.grid = grid
        self.start = start
        self.processed = 0
        self.last_checked = None
        self._queue: list = []           # pending (date, sensor), oldest first
        self._seen: set = set()
        self._acquired: dict = {SENTINEL_2: [], SENTINEL_1: []}
        self._mangrove_obs = None        # mangrove mask, for observed-fraction checks
        self.s1_orbit = self._pick_s1_orbit()

    @property
    def region(self):
        g = self.grid
        return self.ee.Geometry.Rectangle([g.lng_min, g.lat_min, g.lng_max, g.lat_max], "EPSG:4326", False)

    # ── Pickling (saved state) ───────────────────────────────────────────────
    # The ee module handle can't be pickled; everything else is plain data.

    def __getstate__(self):
        state = self.__dict__.copy()
        del state["ee"]
        return state

    def __setstate__(self, state):
        import ee
        self.__dict__.update(state)
        self.ee = ee

    # ── Discovery ────────────────────────────────────────────────────────────

    def _s2(self, since, until):
        return self.ee.ImageCollection(S2_COLLECTION).filterBounds(self.region).filterDate(since, until)

    def _s1(self, since, until, orbit=None):
        ee = self.ee
        col = (ee.ImageCollection(S1_COLLECTION).filterBounds(self.region).filterDate(since, until)
               .filter(ee.Filter.eq("instrumentMode", "IW"))
               .filter(ee.Filter.listContains("transmitterReceiverPolarisation", "VH")))
        if orbit:
            col = col.filter(ee.Filter.eq("orbitProperties_pass", orbit))
        return col

    def _pick_s1_orbit(self) -> str:
        """Use whichever orbit direction images this region most often."""
        until = date.today()
        since = until - timedelta(days=365)
        passes = self._s1(since.isoformat(), until.isoformat()).aggregate_array("orbitProperties_pass").getInfo()
        if not passes:
            return "DESCENDING"
        return max(set(passes), key=passes.count)

    @staticmethod
    def _to_dates(millis: list) -> list:
        return sorted({datetime.fromtimestamp(t / 1000, tz=timezone.utc).date() for t in millis})

    @staticmethod
    def ready_optical_dates(s2_dates, cs_dates, seen, today: date,
                            max_wait_days: int = CS_PLUS_MAX_WAIT_DAYS) -> list:
        """
        New Sentinel-2 days that can be processed now: those with their Cloud Score+ layer, or
        older than `max_wait_days` (then processed as they are). A day still waiting holds back
        every later optical day too, so optical passes reach the baseline in date order.
        """
        ready = []
        for d in sorted(s2_dates):
            if (d, SENTINEL_2) in seen:
                continue
            if d not in cs_dates and (today - d).days <= max_wait_days:
                break
            ready.append(d)
        return ready

    def _cs_plus_dates(self, since, until) -> set:
        col = self.ee.ImageCollection(CS_PLUS).filterBounds(self.region).filterDate(since, until)
        return set(self._to_dates(col.aggregate_array("system:time_start").getInfo()))

    def refresh(self):
        """Queue any acquisition days not seen yet (optical ones once Cloud Score+ is out)."""
        since = self.start.isoformat()
        until = (date.today() + timedelta(days=1)).isoformat()
        s2_dates = self._to_dates(self._s2(since, until).aggregate_array("system:time_start").getInfo())
        found = {
            SENTINEL_2: self.ready_optical_dates(s2_dates, self._cs_plus_dates(since, until),
                                                 self._seen, date.today()),
            SENTINEL_1: self._to_dates(self._s1(since, until, self.s1_orbit)
                                       .aggregate_array("system:time_start").getInfo()),
        }
        for sensor, dates in found.items():
            for d in dates:
                if (d, sensor) not in self._seen:
                    self._seen.add((d, sensor))
                    self._queue.append((d, sensor))
        self._queue.sort()
        self.last_checked = datetime.now(timezone.utc)

    @property
    def total(self) -> int:
        return self.processed + len(self._queue)

    def next_pass(self, sensor: str):
        """Estimated from the typical gap between recent acquisitions."""
        dates = self._acquired[sensor][-6:]
        if len(dates) < 2:
            return None
        gap = int(np.median(np.diff(dates).astype("timedelta64[D]").astype(int)))
        return dates[-1] + timedelta(days=max(gap, 1))

    # ── Scenes ───────────────────────────────────────────────────────────────

    def peek(self):
        """Date of the next queued pass, or None when caught up."""
        return self._queue[0][0] if self._queue else None

    def next_scene(self):
        if not self._queue:
            return None
        d, sensor = self._queue[0]
        day, next_day = d.isoformat(), (d + timedelta(days=1)).isoformat()
        image = self._optical(day, next_day) if sensor == SENTINEL_2 else self._radar(day, next_day)
        veg = self.download(image)
        self._queue.pop(0)          # only once downloaded: a failed pass is retried

        observed = ~np.isnan(veg)
        if self._mangrove_obs is not None and self._mangrove_obs.any():
            observed_frac = observed[self._mangrove_obs].mean()
        else:
            observed_frac = observed.mean()
        self.processed += 1
        self._acquired[sensor].append(d)
        # For optical passes, unobserved is almost always cloud; for radar it
        # means the region was at the edge of the swath.
        return Scene(sensor, d, veg, round(float(1 - observed_frac) * 100, 1),
                     bool(observed_frac >= MIN_OBSERVED_FRACTION), source=self.name)

    def _optical(self, day: str, next_day: str):
        ee = self.ee
        cs = ee.ImageCollection(CS_PLUS).filterBounds(self.region).filterDate(day, next_day)
        clear = (self._s2(day, next_day).linkCollection(cs, ["cs"])
                 .map(lambda img: img.updateMask(img.select("cs").gte(CLEAR_THRESHOLD))))
        return clear.mosaic().normalizedDifference(["B8", "B4"])

    def _radar(self, day: str, next_day: str):
        vh = self._s1(day, next_day, self.s1_orbit).select("VH").mosaic()
        # VH in dB: dense mangrove ~ -14, cleared land ~ -20, water ~ -25.
        return vh.focalMean(30, "circle", "meters").add(25).divide(15).clamp(0, 1)

    # ── Mangrove mask ────────────────────────────────────────────────────────

    def mangrove_mask(self, cache_path: Path) -> np.ndarray:
        if cache_path.exists():
            mask = np.load(cache_path)
            if mask.shape == self.grid.shape:
                self._mangrove_obs = mask.astype(bool)
                return mask
        ee = self.ee
        try:
            gmw = ee.FeatureCollection(GMW_2020).filterBounds(self.region)
            gmw.size().getInfo()                       # raises if the asset is unavailable
            image = ee.Image(0).byte().paint(gmw, 1)
        except ee.EEException:
            image = ee.ImageCollection(GIRI_2000).mosaic().select(0).gt(0).unmask(0)
        mask = (self.download(image) > 0.5).astype(np.uint8)
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        np.save(cache_path, mask)
        self._mangrove_obs = mask.astype(bool)
        return mask

    def use_mask(self, mask: np.ndarray):
        """Watch a mask built elsewhere (the real-data pipeline's GMW 2020 layer)."""
        self._mangrove_obs = mask.astype(bool)

    # ── Download ─────────────────────────────────────────────────────────────

    def download(self, image) -> np.ndarray:
        """Sample `image` on the analysis grid; masked pixels become NaN.
        Once the mangrove mask is known, blocks without mangrove are skipped (left NaN)."""
        return download_grid(self.ee, image, self.grid, need=self._mangrove_obs)


def download_grid(ee, image, g: AnalysisGrid, need: np.ndarray = None) -> np.ndarray:
    """Sample an Earth Engine image on `g` in tiles; masked pixels become NaN.
    `need` (bool, grid shape): only fetch tiles containing at least one True pixel."""
    expr = image.rename("v").toFloat().unmask(NODATA)
    out = np.full(g.shape, np.nan, dtype=np.float32)

    def fetch(r0, c0):
        th, tw = min(TILE, g.h - r0), min(TILE, g.w - c0)
        arr = ee.data.computePixels({
            "expression": expr,
            "fileFormat": "NUMPY_NDARRAY",
            "grid": {
                "dimensions": {"width": tw, "height": th},
                "affineTransform": {
                    "scaleX": g.dlng, "shearX": 0, "translateX": g.lng_min + c0 * g.dlng,
                    "shearY": 0, "scaleY": -g.dlat, "translateY": g.lat_max - r0 * g.dlat,
                },
                "crsCode": "EPSG:4326",
            },
        })["v"]
        out[r0:r0 + th, c0:c0 + tw] = np.where(arr == NODATA, np.nan, arr)

    tiles = [(r, c) for r in range(0, g.h, TILE) for c in range(0, g.w, TILE)
             if need is None or need[r:r + TILE, c:c + TILE].any()]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda rc: fetch(*rc), tiles))
    return out
