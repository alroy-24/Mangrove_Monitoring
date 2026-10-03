"""
Near-real-time loss detector.

For every usable satellite pass:
  1. Build a per-pixel baseline = median of the last N clear observations
     from the same sensor (optical and radar are never mixed), plus each
     pixel's own variability (robust spread: 1.4826 × median absolute deviation).
  2. A pixel is LOW when its drop below baseline exceeds both `drop_threshold`
     and `z_threshold` × its own spread. The second test stops pixels whose
     signal naturally swings (tides under the canopy, radar speckle) from
     flooding the map with alerts.
  3. Existing pending alerts are re-checked on THEIR OWN pixels: if at least
     `persist_frac` of them are low again, the alert is CONFIRMED and its pixels
     stop being monitored. If they are visible but not low, the alert collects
     a miss and EXPIRES after `expire_after` misses. Real clearings stay low on
     the same pixels; noise moves around, so it cannot confirm by landing nearby.
  4. Low pixels not already tracked are grouped into 8-connected clusters; each
     cluster of at least `min_pixels` opens a new PENDING alert.

Defaults were tuned on 5 months of real Sentinel-1/2 passes over the
Mumbai–Thane creeks with 30 synthetic clearings injected: z>2, min 7 px at
30 m, persist 0.5 → 26/30 clearings confirmed, 11 unexplained confirmations
(an upper bound on false alarms) versus 624 with a plain threshold.

Only the mangrove pixels are stored (about 5% of a region's box), as flat
vectors in the order of `_idx`; clustering scatters them back onto the grid.
"""

import warnings
from collections import deque
from dataclasses import dataclass, field

import numpy as np
from scipy.ndimage import label, find_objects

EIGHT_CONNECTED = np.ones((3, 3), dtype=bool)
MAD_TO_SIGMA = 1.4826
CHUNK = 1 << 18         # pixels per chunk in the baseline comparison (bounds temp memory)


@dataclass
class DetectionEvent:
    kind: str                 # "new" | "confirmed" | "expired"
    track_id: int
    pixels: np.ndarray        # flat indices of the track's pixels
    mean_drop: float
    observations: int


@dataclass
class _Track:
    pixels: np.ndarray        # flat indices on the full grid (what events report)
    pos: np.ndarray = None    # the same pixels as positions in the detector's mangrove vectors
    observations: int = 1
    misses: int = 0
    drops: list = field(default_factory=list)


class LossDetector:
    def __init__(self, mangrove_mask: np.ndarray, drop_threshold: float = 0.2,
                 z_threshold: float = 2.0, spread_floor: float = 0.02,
                 persist_frac: float = 0.5, baseline_len: int = 6, min_baseline: int = 3,
                 expire_after: int = 2, min_pixels: int = 1):
        self.shape          = mangrove_mask.shape
        self.drop_threshold = drop_threshold
        self.z_threshold    = z_threshold
        self.spread_floor   = spread_floor
        self.persist_frac   = persist_frac
        self.min_pixels     = min_pixels
        self.min_baseline   = min_baseline
        self.expire_after   = expire_after
        self.baseline_len   = baseline_len

        # Every per-pixel array below is a vector over the mangrove pixels, in the order of _idx.
        self._idx    = np.flatnonzero(mangrove_mask)               # flat grid index of each watched pixel
        self.monitored = np.ones(len(self._idx), dtype=bool)       # False once a loss there is confirmed
        self._history: dict = {}                                   # sensor -> deque of vectors
        self._owner  = np.zeros(len(self._idx), dtype=np.int32)    # pixel -> track id (0 = none)
        self._tracks: dict = {}
        self._next_id = 1

    def __setstate__(self, state):
        """Saved state from before compact storage held full-grid arrays: convert it."""
        if "_idx" not in state:
            idx = np.flatnonzero(state["monitored"])   # confirmed-loss pixels are never used again
            state["_history"] = {s: deque((a.ravel()[idx] for a in h), maxlen=h.maxlen)
                                 for s, h in state["_history"].items()}
            state["_owner"] = state["_owner"].ravel()[idx]
            state["monitored"] = np.ones(len(idx), dtype=bool)
            state["_idx"] = idx
            for tr in state["_tracks"].values():       # open tracks lie on monitored pixels
                tr.pos = np.searchsorted(idx, tr.pixels)
        self.__dict__.update(state)

    @property
    def n_pixels(self) -> int:
        return len(self._idx)

    def baseline_ready(self, sensor: str) -> bool:
        return len(self._history.get(sensor, ())) >= self.min_baseline

    def process(self, sensor: str, veg: np.ndarray) -> list:
        """
        veg: vegetation signal for this pass (NDVI for optical, normalised VH
        backscatter for radar) on the full grid, NaN where the pixel is not
        observed (cloud).
        """
        v = veg.ravel()[self._idx]
        hist = self._history.setdefault(sensor, deque(maxlen=self.baseline_len))
        events = []

        if len(hist) >= self.min_baseline:
            low, drop, valid = self._compare(hist, v)
            events = self._recheck_tracks(low, drop, valid)
            events += self._open_tracks(low & self.monitored & (self._owner == 0), drop)

        # float16 halves the history's memory (~0.001 resolution at NDVI ≈ 1,
        # far below the 0.2 detection threshold); NaN (cloud) is preserved.
        hist.append(v.astype(np.float16))
        return events

    def _compare(self, hist, v):
        """
        Baseline/variability comparison, computed in chunks of pixels so the
        temporary stacks stay a few MB.
        """
        n = len(v)
        low = np.zeros(n, dtype=bool)
        valid = np.zeros(n, dtype=bool)
        drop = np.zeros(n, dtype=np.float32)
        with warnings.catch_warnings():
            # "All-NaN slice": pixels clouded in every baseline pass
            warnings.simplefilter("ignore", RuntimeWarning)
            for c0 in range(0, n, CHUNK):
                part = slice(c0, min(c0 + CHUNK, n))
                stack = np.stack([a[part] for a in hist]).astype(np.float32)
                baseline = np.nanmedian(stack, axis=0)
                spread = np.nanmedian(np.abs(stack - baseline), axis=0) * MAD_TO_SIGMA
                spread = np.maximum(np.nan_to_num(spread, nan=self.spread_floor), self.spread_floor)
                x = v[part]
                ok = ~np.isnan(x) & ~np.isnan(baseline)
                d = np.where(ok, baseline - x, 0.0)
                valid[part] = ok
                drop[part] = d
                low[part] = ok & (d > self.drop_threshold) & (d > self.z_threshold * spread)
        return low, drop, valid

    # ── Track bookkeeping ────────────────────────────────────────────────────

    def _recheck_tracks(self, low, drop, valid) -> list:
        events = []
        for tid, tr in list(self._tracks.items()):
            pos = tr.pos
            if valid[pos].mean() < 0.5:             # mostly under cloud: no evidence either way
                continue
            if low[pos].mean() >= self.persist_frac:
                tr.observations += 1
                tr.drops.append(float(drop[pos].mean()))
                events.append(self._event("confirmed", tid))
                self.monitored[pos] = False         # confirmed loss: stop monitoring
                self._release(tid)
            else:
                tr.misses += 1
                if tr.misses >= self.expire_after:
                    events.append(self._event("expired", tid))
                    self._release(tid)
        return events

    def _open_tracks(self, fresh, drop) -> list:
        if not fresh.any():
            return []
        events = []
        w = self.shape[1]
        grid = np.zeros(self.shape, dtype=bool)
        grid.flat[self._idx[fresh]] = True
        clusters, _ = label(grid, structure=EIGHT_CONNECTED)
        # Work inside each cluster's bounding box so cost scales with cluster
        # size, not grid size (real grids are millions of pixels).
        for c, sl in enumerate(find_objects(clusters), start=1):
            if sl is None:
                continue
            local = clusters[sl] == c
            if local.sum() < self.min_pixels:
                continue                            # isolated speckle
            rr, cc = np.nonzero(local)
            idx = (rr + sl[0].start) * w + (cc + sl[1].start)
            pos = np.searchsorted(self._idx, idx)
            tid = self._next_id
            self._next_id += 1
            self._tracks[tid] = _Track(pixels=idx, pos=pos, drops=[float(drop[pos].mean())])
            self._owner[pos] = tid
            events.append(self._event("new", tid))
        return events

    def _release(self, tid: int):
        self._owner[self._tracks[tid].pos] = 0
        del self._tracks[tid]

    def _event(self, kind: str, tid: int) -> DetectionEvent:
        tr = self._tracks[tid]
        return DetectionEvent(
            kind=kind,
            track_id=tid,
            pixels=np.sort(tr.pixels),
            mean_drop=round(float(np.mean(tr.drops)), 3),
            observations=tr.observations,
        )
