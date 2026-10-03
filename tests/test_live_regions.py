"""
Multi-region live tracking without Earth Engine: fake real-data sources replay
simulated passes, so ordering, per-region saved state, the old single-region
state file and error isolation can be checked offline.
"""

import asyncio
import sys
from collections import deque
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "mangrove_loss_prediction"))
sys.path.insert(0, str(ROOT / "backend"))

import regions  # noqa: E402
from realtime import AnalysisGrid, LossDetector, SimulatedSceneSource  # noqa: E402
from utils.gmw_loader import RealisticMangroveGenerator  # noqa: E402
from live import monitor as live_monitor  # noqa: E402
from live.monitor import EARTH_ENGINE, LEGACY_STATE, LiveMonitor, Session  # noqa: E402
from live.persistence import StateFile  # noqa: E402
from live.store import AlertStore  # noqa: E402

SLUGS = ["mumbai_thane_creeks", "bhitarkanika"]
SHAPE = (64, 64)


class FakeSource:
    """Replays simulated passes like EarthEngineSceneSource (continuous, queue, peek)."""
    name = "earth_engine"
    continuous = True

    def __init__(self, mask, day_offset: int, fail_first: bool = False):
        sim = SimulatedSceneSource(mask, start=date(2026, 4, 1) + timedelta(days=day_offset),
                                    end=date(2026, 12, 31), seed=3 + day_offset)
        self._queue = []
        while len(self._queue) < 30 and (s := sim.next_scene()) is not None:
            self._queue.append(s)
        self.processed = 0
        self.last_checked = None
        self.s1_orbit = "DESCENDING"
        self.fail_next = fail_first

    @property
    def total(self):
        return self.processed + len(self._queue)

    def refresh(self):
        pass

    def next_pass(self, sensor):
        return None

    def peek(self):
        return self._queue[0].acquired if self._queue else None

    def next_scene(self):
        if not self._queue:
            return None
        if self.fail_next:
            self.fail_next = False
            raise ConnectionError("simulated Earth Engine failure")
        self.processed += 1
        return self._queue.pop(0)


def _mask():
    return RealisticMangroveGenerator.generate(SHAPE, year=2025)


def _fake_session_factory(fail_slug=None):
    def make(project_dir, ee_project, slug):
        offset = SLUGS.index(slug) * 2                     # interleaved acquisition dates
        mask = _mask()
        grid = AnalysisGrid((10.0, 10.5), (80.0, 80.5), SHAPE)
        source = FakeSource(mask, offset, fail_first=(slug == fail_slug))
        return Session(EARTH_ENGINE, grid, source, mask, live_monitor._region_info(slug), slug=slug, min_pixels=1)
    return make


async def _run_until_caught_up(mon, timeout=60):
    mon.start()
    loop = asyncio.get_running_loop()
    end = loop.time() + timeout
    while not mon.caught_up:
        assert loop.time() < end, "monitor did not catch up"
        await asyncio.sleep(0.05)
    mon.pause()
    await mon._task


def _monitor(tmp_path, monkeypatch, fail_slug=None):
    monkeypatch.setattr(live_monitor, "_earth_engine_session", _fake_session_factory(fail_slug))
    store = AlertStore(tmp_path / "alerts.db")
    mon = LiveMonitor(store, tmp_path, tmp_path / "state", ee_project="test",
                      default_mode=EARTH_ENGINE, region_slugs=SLUGS)
    mon._ee_ready = True
    return mon, store


def test_regions_are_processed_oldest_pass_first_and_tagged(tmp_path, monkeypatch):
    async def main():
        mon, store = _monitor(tmp_path, monkeypatch)
        await _run_until_caught_up(mon)
        scenes = store._query("SELECT region, acquired FROM scenes WHERE source = 'earth_engine' ORDER BY id")
        assert {s["region"] for s in scenes} == set(SLUGS)
        dates = [s["acquired"] for s in scenes]
        assert dates == sorted(dates)                               # passes from both regions in date order
        alerts = store.list_alerts(EARTH_ENGINE, limit=10_000)
        assert alerts and all(a["region"] in SLUGS for a in alerts)
        st = mon.status()
        assert [r["slug"] for r in st["regions"]] == SLUGS
        assert st["passes_processed"] == sum(r["passes_processed"] for r in st["regions"]) == 60
        assert sum(sum(r["counts"].values()) for r in st["regions"]) == sum(st["counts"].values())
        for slug in SLUGS:
            assert (tmp_path / "state" / f"{slug}.pkl").exists()
    asyncio.run(main())


def test_saved_regions_restore_independently(tmp_path, monkeypatch):
    async def main():
        mon, store = _monitor(tmp_path, monkeypatch)
        await _run_until_caught_up(mon)
        before = {s.slug: (s.source.processed, len(s.detector._tracks)) for s in mon.sessions}
        n_alerts = len(store.list_alerts(EARTH_ENGINE, limit=10_000))

        mon2 = LiveMonitor(store, tmp_path, tmp_path / "state", ee_project="test",
                           default_mode=EARTH_ENGINE, region_slugs=SLUGS)
        assert {s.slug: (s.source.processed, len(s.detector._tracks)) for s in mon2.sessions} == before
        assert len(store.list_alerts(EARTH_ENGINE, limit=10_000)) == n_alerts
    asyncio.run(main())


def test_one_failing_region_does_not_stop_the_others(tmp_path, monkeypatch):
    async def main():
        mon, store = _monitor(tmp_path, monkeypatch, fail_slug="bhitarkanika")
        await _run_until_caught_up(mon)
        rows = {r["slug"]: r for r in mon.status()["regions"]}
        assert rows["mumbai_thane_creeks"]["passes_processed"] == 30          # carried on to the end
        assert rows["bhitarkanika"]["error"] and rows["bhitarkanika"]["status"] == "error"
        assert rows["bhitarkanika"]["passes_total"] == 30                      # failed pass still queued
        assert mon.last_error is None
        # next poll: the failed region retries and catches up
        mon.caught_up = False
        await _run_until_caught_up(mon)
        rows = {r["slug"]: r for r in mon.status()["regions"]}
        assert rows["bhitarkanika"]["passes_processed"] == 30 and rows["bhitarkanika"]["error"] is None
    asyncio.run(main())


def test_single_region_state_from_before_is_moved_to_its_region(tmp_path, monkeypatch):
    slug = "mumbai_thane_creeks"
    session = _fake_session_factory()(tmp_path, "test", slug)
    del session.slug                                       # sessions saved before multi-region had no slug
    session.region = {"name": "Mumbai–Thane creeks", "resolution_m": 30, "mangrove_area_ha": 123.0}
    legacy = StateFile(tmp_path / "state" / LEGACY_STATE)
    legacy.save(session, regions.live_region(slug), {"alert": 0, "scene": 0}, True)

    store = AlertStore(tmp_path / "alerts.db")
    mon = LiveMonitor(store, tmp_path, tmp_path / "state", ee_project="test",
                      default_mode=EARTH_ENGINE, region_slugs=SLUGS)
    assert not legacy.path.exists()
    assert (tmp_path / "state" / f"{slug}.pkl").exists()
    assert [s.slug for s in mon.sessions] == [slug]
    assert mon.sessions[0].region["mangrove_area_ha"] == 123.0
    assert mon._resume_on_start


def test_detector_converts_full_grid_state():
    """State saved before compact storage (full-grid arrays) continues with identical events."""
    rng = np.random.default_rng(1)
    mask = np.zeros((40, 40), dtype=np.uint8)
    mask[5:35, 5:35] = 1
    passes = []
    for i in range(14):
        v = 0.8 + rng.normal(0, 0.02, mask.shape)
        if i >= 8:
            v[10:16, 10:16] -= 0.5                         # a clearing
        passes.append(v.astype(np.float32))

    ref = LossDetector(mask)
    for v in passes[:9]:
        ref.process("Sentinel-2", v)
    # Rebuild the state the way the old full-grid detector stored it
    full = {k: v for k, v in ref.__dict__.items()}
    idx = full.pop("_idx")
    mon = np.zeros(mask.size, dtype=bool)
    mon[idx[ref.monitored]] = True
    owner = np.zeros(mask.size, dtype=np.int32)
    owner[idx] = ref._owner
    hist = {}
    for s, h in ref._history.items():
        arrs = []
        for a in h:
            g = np.full(mask.size, np.nan, dtype=np.float16)
            g[idx] = a
            arrs.append(g.reshape(mask.shape))
        hist[s] = deque(arrs, maxlen=h.maxlen)
    import copy
    tracks = copy.deepcopy(ref._tracks)
    for tr in tracks.values():
        tr.pos = None
    full.update(monitored=mon.reshape(mask.shape), _owner=owner.reshape(mask.shape), _history=hist, _tracks=tracks)

    old = LossDetector.__new__(LossDetector)
    old.__setstate__(full)
    for v in passes[9:]:
        a = [(e.kind, e.track_id, e.pixels.tolist()) for e in ref.process("Sentinel-2", v)]
        b = [(e.kind, e.track_id, e.pixels.tolist()) for e in old.process("Sentinel-2", v)]
        assert a == b
    assert any(k == "confirmed" for k, *_ in a) or ref.monitored.sum() < len(idx)
