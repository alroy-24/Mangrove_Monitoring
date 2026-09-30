"""
LiveMonitor: feeds satellite passes through the LossDetector, persists
scenes/alerts, and fans events out to Server-Sent-Event subscribers.

Two data sources, switchable at reset:
  simulation    synthetic passes over the Konkan pilot grid (always available)
  earth_engine  real Sentinel-1/2 passes from Google Earth Engine over
                config.LIVE_REGION (needs EE_PROJECT and `earthengine authenticate`)

The Earth Engine source first backfills recent history to build the baseline,
then polls for new passes every config.LIVE_POLL_HOURS.
"""

import asyncio
import logging
from datetime import date, timedelta
from pathlib import Path

import numpy as np

import config
from realtime import AnalysisGrid, LossDetector, SimulatedSceneSource
from realtime.simulator import SENTINEL_1, SENTINEL_2
from utils.gmw_loader import RealisticMangroveGenerator

from .persistence import StateFile
from .store import AlertStore, _now

logger = logging.getLogger("mangrove_api.live")

SIMULATION   = "simulation"
EARTH_ENGINE = "earth_engine"
SENSORS = (SENTINEL_2, SENTINEL_1)
REVIEWED = ("verified", "false_alarm")
SAVE_EVERY_PASSES = 10    # during the backfill; also saved whenever tracking catches up or stops


def _confidence(mean_drop: float, observations: int) -> float:
    strength = min(1.0, mean_drop / 0.35)
    if observations < 2:
        return round(0.2 + 0.4 * strength, 2)
    return round(min(0.99, 0.55 + 0.35 * strength + 0.05 * (observations - 2)), 2)


class Session:
    """One run of one data source: grid, source, detector and track bookkeeping."""

    def __init__(self, mode: str, grid: AnalysisGrid, source, mask: np.ndarray, region: dict, **detector_kwargs):
        self.mode = mode
        self.grid = grid
        self.source = source
        self.detector = LossDetector(mask, **detector_kwargs)
        self.region = {**region, "mangrove_area_ha": round(grid.mask_area_ha(mask), 1)}
        self.track_alert: dict = {}      # detector track id -> alert id
        self.alert_pixels: dict = {}     # alert id -> flat pixel indices
        self.data_date = None

    def detect(self, scene) -> list:
        return self.detector.process(scene.sensor, scene.veg) if scene.usable else []


def _simulation_session(project_dir: Path) -> Session:
    grid = AnalysisGrid(config.LATITUDE_BOUNDS, config.LONGITUDE_BOUNDS)
    cached = project_dir / "data" / "gmw_cache" / "gmw_2025.npy"
    mask = np.load(cached) if cached.exists() else None
    if mask is None or mask.shape != grid.shape:
        mask = RealisticMangroveGenerator.generate(grid.shape, year=2025)
    region = {"name": config.STUDY_AREA, "resolution_m": None}
    return Session(SIMULATION, grid, SimulatedSceneSource(mask), mask, region)


def _earth_engine_session(project_dir: Path, ee_project: str) -> Session:
    from realtime import gee_source

    r = config.LIVE_REGION
    gee_source.initialize(ee_project)
    grid = AnalysisGrid.from_resolution(r["lat_bounds"], r["lng_bounds"], r["resolution_m"])
    source = gee_source.EarthEngineSceneSource(grid, start=date.today() - timedelta(days=config.LIVE_BACKFILL_DAYS))
    slug = "".join(ch if ch.isalnum() else "_" for ch in r["name"].lower())
    mask = source.mangrove_mask(project_dir / "data" / "live_cache" / f"{slug}_{r['resolution_m']}m_mask.npy")
    source.refresh()
    region = {"name": r["name"], "resolution_m": r["resolution_m"]}
    # min_pixels=7 at 30 m ≈ 0.6 ha (tuned on real passes; see realtime/detector.py)
    return Session(EARTH_ENGINE, grid, source, mask, region, min_pixels=7)


class LiveMonitor:
    def __init__(self, store: AlertStore, project_dir: Path, state_file: StateFile,
                 ee_project: str = None, default_mode: str = SIMULATION):
        self.store = store
        self.project_dir = project_dir
        self.ee_project = ee_project
        self._state = state_file

        self.mode = default_mode if default_mode in self.available_modes else SIMULATION
        self.seconds_per_pass = 3.0
        self.running = False
        self.preparing = False
        self.caught_up = False
        self.last_error = None
        self.saved_at = None
        self._task = None
        self._wake = asyncio.Event()
        self._subscribers: set = set()
        self._ee_ready = False
        self._dirty = False          # real-data session changed since the last save
        self._resume_on_start = False
        self.on_confirmed = None     # callback(alert) — watch-zone notifications
        self.annotate = lambda alert: alert   # adds model risk / CRZ context before an alert leaves the monitor

        # Simulation is a throwaway demo: its rows never outlive the process.
        self.store.clear(SIMULATION)

        # Real-data tracking resumes from its saved state, if any.
        self._ee_session = None
        snap = self._state.load(config.LIVE_REGION) if self.ee_project else None
        if snap:
            self.store.truncate_after(EARTH_ENGINE, snap["ids"])
            self._ee_session = snap["session"]
            self.saved_at = snap["saved_at"]
            self._resume_on_start = snap["was_running"]
            logger.info("Restored live state saved at %s", self.saved_at)
        else:
            self.store.clear(EARTH_ENGINE)
            self._state.delete()

        self.session = _simulation_session(project_dir) if self.mode == SIMULATION else self._ee_session

    @property
    def available_modes(self) -> list:
        return [SIMULATION] + ([EARTH_ENGINE] if self.ee_project else [])

    # ── Pub/sub ──────────────────────────────────────────────────────────────

    def subscribe(self) -> asyncio.Queue:
        q = asyncio.Queue(maxsize=500)
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue):
        self._subscribers.discard(q)

    def _publish(self, event: str, data):
        for q in list(self._subscribers):
            try:
                q.put_nowait({"event": event, "data": data})
            except asyncio.QueueFull:
                # Slow client: drop it; EventSource reconnects and resyncs
                self._subscribers.discard(q)

    # ── Control ──────────────────────────────────────────────────────────────

    def start(self, seconds_per_pass: float = None):
        if seconds_per_pass is not None:
            self.seconds_per_pass = seconds_per_pass
        if self.finished:
            return
        self.running = True
        self.last_error = None
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run())
        self._publish("status", self.status())

    def resume_saved(self):
        """Called at startup: continue real-data tracking if it was running when saved."""
        if self.mode == EARTH_ENGINE and self._resume_on_start and self.session:
            self._resume_on_start = False
            logger.info("Resuming real-data tracking from saved state")
            self.start()

    def pause(self):
        """Stops after the pass in progress; the run loop publishes the final status."""
        self.running = False
        self._wake.set()
        self._publish("status", self.status())

    async def reset(self, mode: str = None):
        """
        Same mode (the Reset button): wipe that mode's alerts and saved state.
        Different mode (switching data source): stop cleanly and switch; saved
        real-data state is kept, so switching back resumes it.
        """
        target = mode or self.mode
        if target not in self.available_modes:
            raise ValueError(f"Mode {target!r} is not available")

        if target == self.mode:
            await self._stop(graceful=False)     # abandons any in-flight download
            self.store.clear(target)
            if target == EARTH_ENGINE:
                self._state.delete()
                self._ee_session = None
                self.saved_at = None
                self._dirty = False
        else:
            await self._stop(graceful=True)      # let the pass in progress finish and save
            self.store.clear(SIMULATION)

        self.mode = target
        self.session = _simulation_session(self.project_dir) if target == SIMULATION else self._ee_session
        self.caught_up = False
        self.last_error = None
        self._publish("reset", self.status())

    async def _stop(self, graceful: bool):
        self.running = False
        self._wake.set()
        if self._task:
            if not graceful:
                self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    async def _save(self):
        """Snapshot the real-data session (off the event loop: the file is ~150 MB)."""
        ids = self.store.max_ids(EARTH_ENGINE)
        self.saved_at = await asyncio.to_thread(
            self._state.save, self._ee_session, config.LIVE_REGION, ids, self.running)
        self._dirty = False

    async def _idle(self, seconds: float):
        """Sleep that pause() can cut short."""
        self._wake.clear()
        try:
            await asyncio.wait_for(self._wake.wait(), timeout=seconds)
        except asyncio.TimeoutError:
            pass

    async def _run(self):
        real = self.mode == EARTH_ENGINE
        cancelled = False
        try:
            if real and not (self._ee_ready and self.session):
                self.preparing = True
                self._publish("status", self.status())
                if self.session is None:
                    self.session = await asyncio.to_thread(_earth_engine_session, self.project_dir, self.ee_project)
                    self._ee_session = self.session
                else:                                   # restored from saved state
                    from realtime import gee_source
                    await asyncio.to_thread(gee_source.initialize, self.ee_project)
                self._ee_ready = True
                self.preparing = False

            if self.session.source.continuous:
                # pick up passes that arrived while stopped, instead of idling a full poll interval first
                await asyncio.to_thread(self.session.source.refresh)

            while self.running:
                session = self.session
                scene = await asyncio.to_thread(session.source.next_scene)
                if scene is None:
                    if not session.source.continuous:
                        self.running = False
                        break
                    self.caught_up = True
                    if real and self._dirty:
                        await self._save()
                    self._publish("status", self.status())
                    await self._idle(config.LIVE_POLL_HOURS * 3600)
                    if self.running:
                        await asyncio.to_thread(session.source.refresh)
                    continue

                self.caught_up = False
                events = await asyncio.to_thread(session.detect, scene)
                self._record(session, scene, events)
                if real:
                    self._dirty = True
                    if session.source.processed % SAVE_EVERY_PASSES == 0:
                        await self._save()
                else:
                    await self._idle(self.seconds_per_pass)
        except asyncio.CancelledError:
            cancelled = True                            # reset: the session is being discarded
            raise
        except Exception as exc:
            logger.exception("Live monitor failed")
            self.last_error = f"{type(exc).__name__}: {exc}"
            self.running = False
        finally:
            self.preparing = False
            if real and self._dirty and not cancelled:
                try:
                    await self._save()
                except Exception:
                    logger.exception("Saving live state failed")
            if self.running:
                # start() arrived while the last pass was finishing: keep going
                self._task = asyncio.create_task(self._run())
            else:
                self._publish("status", self.status())

    # ── Processing ───────────────────────────────────────────────────────────

    def _record(self, session: Session, scene, events: list):
        session.data_date = scene.acquired
        acquired = scene.acquired.isoformat()

        new_alerts = confirmed = 0
        for ev in events:
            geo = session.grid.describe_pixels(ev.pixels)
            conf = _confidence(ev.mean_drop, ev.observations)
            common = dict(mean_drop=ev.mean_drop, observations=ev.observations,
                          confidence=conf, last_seen=acquired, **geo)

            if ev.kind == "new":
                alert = self.store.create_alert(
                    source=session.mode, status="pending", detected_by=scene.sensor,
                    first_detected=acquired, **common)
                session.track_alert[ev.track_id] = alert["id"]
                new_alerts += 1
            else:
                alert_id = session.track_alert.pop(ev.track_id, None)   # confirmed/expired end the track
                if alert_id is None:
                    continue
                current = self.store.get_alert(alert_id)
                if current is None or current["status"] in REVIEWED:
                    continue                    # a person's field verdict always wins
                if ev.kind == "confirmed":
                    alert = self.store.update_alert(alert_id, status="confirmed", confirmed_by=scene.sensor,
                                                    confirmed_at=acquired, **common)
                    confirmed += 1
                    # a pass replayed after a restore can re-confirm: notify only once
                    if self.on_confirmed and current["status"] != "confirmed":
                        try:
                            self.on_confirmed(self._annotated(alert))
                        except Exception:
                            logger.exception("Watch-zone notification failed")
                else:
                    alert = self.store.update_alert(alert_id, status="expired", last_seen=acquired)

            session.alert_pixels[alert["id"]] = ev.pixels
            self._publish("alert", self._annotated(alert))

        scene_row = self.store.add_scene(
            source=session.mode, sensor=scene.sensor, acquired=acquired,
            cloud_pct=scene.cloud_pct, usable=int(scene.usable),
            new_alerts=new_alerts, confirmed=confirmed)
        self._publish("scene", {"scene": scene_row, "status": self.status()})

    # ── Field review ─────────────────────────────────────────────────────────

    def review(self, alert_id: int, verdict: str, note: str = None):
        alert = self.store.get_alert(alert_id)
        if alert is None:
            raise KeyError(alert_id)
        if alert["status"] not in ("pending", "confirmed"):
            raise ValueError(f"Alert is already {alert['status']}")
        alert = self._annotated(self.store.update_alert(alert_id, status=verdict, reviewed_at=_now(), review_note=note))
        self._publish("alert", alert)
        self._publish("status", self.status())
        return alert

    def _annotated(self, alert: dict) -> dict:
        try:
            return self.annotate(alert)
        except Exception:
            logger.exception("Annotating alert %s failed", alert.get("id"))
            return alert

    @property
    def s1_orbit(self):
        """Radar orbit direction the real-data tracker uses (for matching evidence imagery)."""
        return getattr(getattr(self._ee_session, "source", None), "s1_orbit", None)

    # ── Status ───────────────────────────────────────────────────────────────

    @property
    def finished(self) -> bool:
        s = self.session
        return bool(s and not s.source.continuous and s.source.processed >= s.source.total)

    def _bounds(self) -> dict:
        if self.session:
            g = self.session.grid
            lat, lng = (g.lat_min, g.lat_max), (g.lng_min, g.lng_max)
        elif self.mode == EARTH_ENGINE:
            lat, lng = config.LIVE_REGION["lat_bounds"], config.LIVE_REGION["lng_bounds"]
        else:
            lat, lng = config.LATITUDE_BOUNDS, config.LONGITUDE_BOUNDS
        return {"lat_min": lat[0], "lat_max": lat[1], "lng_min": lng[0], "lng_max": lng[1]}

    def status(self) -> dict:
        s = self.session
        src = s.source if s else None
        last_checked = getattr(src, "last_checked", None)
        next_pass = {sn: src.next_pass(sn) if src else None for sn in SENSORS}
        return {
            "mode": self.mode,
            "available_modes": self.available_modes,
            "region": s.region if s else {"name": config.LIVE_REGION["name"], "resolution_m":
                                          config.LIVE_REGION["resolution_m"], "mangrove_area_ha": None},
            "running": self.running,
            "preparing": self.preparing,
            "caught_up": self.caught_up,
            "finished": self.finished,
            "last_error": self.last_error,
            "saved_at": self.saved_at if self.mode == EARTH_ENGINE else None,
            "last_checked": last_checked.isoformat(timespec="seconds") if last_checked else None,
            "poll_hours": config.LIVE_POLL_HOURS,
            "data_date": s.data_date.isoformat() if s and s.data_date else None,
            "passes_processed": src.processed if src else 0,
            "passes_total": src.total if src else 0,
            "seconds_per_pass": self.seconds_per_pass,
            "next_pass": {sn: d.isoformat() if d else None for sn, d in next_pass.items()},
            "baseline_ready": {sn: bool(s and s.detector.baseline_ready(sn)) for sn in SENSORS},
            "counts": self.store.status_counts(self.mode),
            "evaluation": self._evaluation(),
            "bounds": self._bounds(),
        }

    def _evaluation(self):
        """Score confirmed alerts against the simulator's ground-truth clearings."""
        s = self.session
        clearings = getattr(s.source, "clearings", None) if s else None
        if clearings is None:
            return None
        confirmed = [a for a in self.store.list_alerts(s.mode, limit=10_000) if a["confirmed_at"]]
        true_pos, latencies, detected = 0, [], set()
        for a in confirmed:
            px = s.alert_pixels.get(a["id"])
            if px is None:
                continue
            hits = [c for c in clearings if np.intersect1d(c.pixels, px).size]
            if hits:
                true_pos += 1
                detected.update(c.id for c in hits)
                first = min(c.started for c in hits)
                latencies.append((date.fromisoformat(a["confirmed_at"]) - first).days)
        return {
            "clearings_so_far": len(clearings),
            "clearings_detected": len(detected),
            "confirmed_alerts": len(confirmed),
            "precision": round(true_pos / len(confirmed), 3) if confirmed else None,
            "mean_latency_days": round(float(np.mean(latencies)), 1) if latencies else None,
        }
