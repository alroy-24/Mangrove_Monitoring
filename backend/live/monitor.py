"""
LiveMonitor: feeds satellite passes through the LossDetector, persists
scenes/alerts, and fans events out to Server-Sent-Event subscribers.

Two data sources, switchable at reset:
  simulation    synthetic passes over the Konkan pilot grid (always available)
  earth_engine  real Sentinel-1/2 passes from Google Earth Engine over every
                region in config.LIVE_REGIONS (needs EE_PROJECT and
                `earthengine authenticate`)

Each real-data region has its own session (grid, source, detector) and its own
saved state. A new region first backfills recent history to build its
baseline; passes from all regions are processed oldest first, then every
region is polled for new passes every config.LIVE_POLL_HOURS. A region whose
Earth Engine request fails is skipped until the next poll; the others go on.
"""

import asyncio
import logging
from datetime import date, timedelta
from pathlib import Path

import numpy as np

import config
import regions
from realtime import AnalysisGrid, LossDetector, SimulatedSceneSource
from realtime.simulator import SENTINEL_1, SENTINEL_2
from utils.gmw_loader import RealisticMangroveGenerator

from .persistence import StateFile
from .store import ALERT_STATUSES, AlertStore, _now

logger = logging.getLogger("mangrove_api.live")

SIMULATION   = "simulation"
EARTH_ENGINE = "earth_engine"
SENSORS = (SENTINEL_2, SENTINEL_1)
REVIEWED = ("verified", "false_alarm")
SAVE_EVERY_PASSES = 10    # per region during the backfill; also saved whenever tracking catches up or stops
LEGACY_STATE = "earth_engine.pkl"   # single-region saved state from before multi-region tracking


def _confidence(mean_drop: float, observations: int) -> float:
    strength = min(1.0, mean_drop / 0.35)
    if observations < 2:
        return round(0.2 + 0.4 * strength, 2)
    return round(min(0.99, 0.55 + 0.35 * strength + 0.05 * (observations - 2)), 2)


def _region_info(slug: str) -> dict:
    t = regions.tile(slug)
    belt = regions.BELT_BY_KEY[t["belt"]]
    return {"slug": slug, "name": t["name"], "belt": t["belt"], "belt_name": belt["name"],
            "state": belt["state"], "resolution_m": t["resolution_m"]}


def _tile_bounds(slug: str) -> dict:
    t = regions.tile(slug)
    return {"lat_min": t["lat_bounds"][0], "lat_max": t["lat_bounds"][1],
            "lng_min": t["lng_bounds"][0], "lng_max": t["lng_bounds"][1]}


class Session:
    """One run of one data source over one region: grid, source, detector and track bookkeeping."""

    def __init__(self, mode: str, grid: AnalysisGrid, source, mask: np.ndarray, region: dict,
                 slug: str = None, **detector_kwargs):
        self.mode = mode
        self.slug = slug                 # regions.py tile (real data only)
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


def _pipeline_mask(tile: dict, grid: AnalysisGrid):
    """GMW 2020 from the real-data pipeline's cache (India side only on border tiles), if downloaded."""
    try:
        from historical.store import TileStore
        store = TileStore(tile)
        if not store.has("gmw_2020") or (tile["border"] and not store.has("india")):
            return None
        mask = store.get("gmw_2020").astype(bool)
        if tile["border"]:
            mask &= store.get("india").astype(bool)
    except Exception:
        logger.exception("Reading the cached mangrove map for %s failed", tile["slug"])
        return None
    return mask.astype(np.uint8) if mask.shape == grid.shape else None


def _earth_engine_session(project_dir: Path, ee_project: str, slug: str) -> Session:
    from realtime import gee_source

    t = regions.tile(slug)
    gee_source.initialize(ee_project)
    grid = AnalysisGrid.from_resolution(t["lat_bounds"], t["lng_bounds"], t["resolution_m"])
    source = gee_source.EarthEngineSceneSource(grid, start=date.today() - timedelta(days=config.LIVE_BACKFILL_DAYS))
    mask = _pipeline_mask(t, grid)
    if mask is not None:
        source.use_mask(mask)
    else:
        mask = source.mangrove_mask(project_dir / "data" / "live_cache" / f"{slug}_{t['resolution_m']}m_mask.npy")
    source.refresh()
    # min_pixels=7 at 30 m ≈ 0.6 ha (tuned on real passes; see realtime/detector.py)
    return Session(EARTH_ENGINE, grid, source, mask, _region_info(slug), slug=slug, min_pixels=7)


class LiveMonitor:
    def __init__(self, store: AlertStore, project_dir: Path, state_dir: Path,
                 ee_project: str = None, default_mode: str = SIMULATION, region_slugs: list = None):
        self.store = store
        self.project_dir = project_dir
        self.ee_project = ee_project
        self.state_dir = state_dir
        self.region_slugs = []
        for slug in (region_slugs if region_slugs is not None else config.LIVE_REGIONS):
            try:
                regions.tile(slug)
                if slug not in self.region_slugs:
                    self.region_slugs.append(slug)
            except KeyError as exc:
                logger.error("Ignoring live region: %s", exc)

        self.mode = default_mode if default_mode in self.available_modes else SIMULATION
        self.seconds_per_pass = 3.0
        self.running = False
        self.caught_up = False
        self.last_error = None
        self._task = None
        self._wake = asyncio.Event()
        self._subscribers: set = set()
        self._ee_ready = False
        self._resume_on_start = False
        self.stop_when_caught_up = False   # one-shot runs (live/run_once.py): stop instead of waiting for the next poll
        self.on_confirmed = None     # callback(alert) — watch-zone notifications
        self.annotate = lambda alert: alert   # adds model risk / CRZ context before an alert leaves the monitor

        # Real-data regions: one session and one saved state each
        self._ee_sessions: dict = {}     # slug -> Session
        self._saved_at: dict = {}        # slug -> ISO time of the last save
        self._dirty: set = set()         # slugs changed since their last save
        self._region_errors: dict = {}   # slug -> last error (cleared by the next good pass)
        self._blocked: set = set()       # slugs skipped until the next poll after an error
        self._preparing_region = None

        # Simulation is a throwaway demo: its rows never outlive the process.
        self.store.clear(SIMULATION)

        # Real-data tracking resumes from saved state, region by region.
        if self.ee_project:
            self._restore_saved()

        self.session = _simulation_session(project_dir) if self.mode == SIMULATION else None

    @property
    def available_modes(self) -> list:
        return [SIMULATION] + ([EARTH_ENGINE] if self.ee_project else [])

    @property
    def sessions(self) -> list:
        """Sessions of the current mode: the simulation, or every prepared real-data region."""
        if self.mode == SIMULATION:
            return [self.session] if self.session else []
        return [self._ee_sessions[s] for s in self.region_slugs if s in self._ee_sessions]

    # ── Saved state ──────────────────────────────────────────────────────────

    def _state_file(self, slug: str) -> StateFile:
        return StateFile(self.state_dir / f"{slug}.pkl")

    def _restore_saved(self):
        legacy = StateFile(self.state_dir / LEGACY_STATE)
        legacy_snap = legacy.load() if legacy.path.exists() else None
        legacy_slug = None
        if legacy_snap:
            legacy_slug = next((t["slug"] for t in regions.TILES
                                if regions.live_region(t["slug"]) == legacy_snap["region_config"]), None)

        for slug in self.region_slugs:
            snap = legacy_snap if slug == legacy_slug else self._state_file(slug).load(regions.live_region(slug))
            if not snap:
                self.store.clear(EARTH_ENGINE, region=slug)
                self._state_file(slug).delete()
                continue
            self.store.truncate_after(EARTH_ENGINE, snap["ids"], region=slug)
            session = snap["session"]
            session.slug = slug                               # sessions saved before multi-region lack these
            session.region = {**_region_info(slug), "mangrove_area_ha": session.region.get("mangrove_area_ha")}
            self._ee_sessions[slug] = session
            self._saved_at[slug] = snap["saved_at"]
            self._resume_on_start |= bool(snap["was_running"])
            if slug == legacy_slug:
                # Move it to the per-region file now (compact detector format), then drop the old file
                self._saved_at[slug] = self._state_file(slug).save(
                    session, regions.live_region(slug), self.store.max_ids(EARTH_ENGINE, region=slug),
                    snap["was_running"])
                legacy.delete()
                logger.info("Moved saved live state of %s to the per-region format", slug)
            logger.info("Restored live state of %s saved at %s", slug, snap["saved_at"])

    async def _save(self, slug: str):
        """Snapshot one region's session (off the event loop)."""
        ids = self.store.max_ids(EARTH_ENGINE, region=slug)
        self._saved_at[slug] = await asyncio.to_thread(
            self._state_file(slug).save, self._ee_sessions[slug], regions.live_region(slug), ids, self.running)
        self._dirty.discard(slug)

    async def _save_dirty(self):
        for slug in [s for s in self.region_slugs if s in self._dirty]:
            await self._save(slug)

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
        if self.mode == EARTH_ENGINE and self._resume_on_start and self._ee_sessions:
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
        Same mode (the Reset button): wipe that mode's alerts and saved state
        (every real-data region). Different mode (switching data source): stop
        cleanly and switch; saved real-data state is kept, so switching back resumes it.
        """
        target = mode or self.mode
        if target not in self.available_modes:
            raise ValueError(f"Mode {target!r} is not available")

        if target == self.mode:
            await self._stop(graceful=False)     # abandons any in-flight download
            self.store.clear(target)
            if target == EARTH_ENGINE:
                for slug in self.region_slugs:
                    self._state_file(slug).delete()
                self._ee_sessions, self._saved_at = {}, {}
                self._dirty, self._region_errors, self._blocked = set(), {}, set()
        else:
            await self._stop(graceful=True)      # let the pass in progress finish and save
            self.store.clear(SIMULATION)

        self.mode = target
        self.session = _simulation_session(self.project_dir) if target == SIMULATION else None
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

    async def _idle(self, seconds: float):
        """Sleep that pause() can cut short."""
        self._wake.clear()
        try:
            await asyncio.wait_for(self._wake.wait(), timeout=seconds)
        except asyncio.TimeoutError:
            pass

    # ── Real-data regions ────────────────────────────────────────────────────

    async def _prepare_regions(self):
        """Create sessions for regions that have none yet (first run, a newly added region, or a failed start)."""
        if not self._ee_ready:
            from realtime import gee_source
            await asyncio.to_thread(gee_source.initialize, self.ee_project)
            self._ee_ready = True
        for slug in self.region_slugs:
            if slug in self._ee_sessions or not self.running:
                continue
            self._preparing_region = slug
            self._publish("status", self.status())
            try:
                session = await asyncio.to_thread(_earth_engine_session, self.project_dir, self.ee_project, slug)
            except Exception as exc:
                logger.exception("Starting live region %s failed", slug)
                self._region_errors[slug] = f"{type(exc).__name__}: {exc}"
                continue
            finally:
                self._preparing_region = None
            self._region_errors.pop(slug, None)
            self._ee_sessions[slug] = session
            self._dirty.add(slug)
            logger.info("Live region %s ready: %d passes to process", slug, session.source.total)

    async def _refresh_all(self):
        """Queue new passes in every region; a region that fails waits for the next poll."""
        for session in self.sessions:
            try:
                await asyncio.to_thread(session.source.refresh)
            except Exception as exc:
                logger.exception("Checking for new passes in %s failed", session.slug)
                self._region_errors[session.slug] = f"{type(exc).__name__}: {exc}"
                self._blocked.add(session.slug)

    def _next_session(self):
        """The session whose next queued pass is the oldest (real data), or the simulation."""
        if self.mode == SIMULATION:
            return self.session
        waiting = [(s.source.peek(), i, s) for i, s in enumerate(self.sessions)
                   if s.slug not in self._blocked and s.source.peek() is not None]
        return min(waiting)[2] if waiting else None

    # ── Run loop ─────────────────────────────────────────────────────────────

    async def _run(self):
        real = self.mode == EARTH_ENGINE
        cancelled = False
        try:
            if real:
                self._blocked = set()
                await self._prepare_regions()
                # pick up passes that arrived while stopped, instead of idling a full poll interval first
                await self._refresh_all()

            while self.running:
                session = self._next_session()
                if session is None:
                    if not real:
                        self.running = False
                        break
                    self.caught_up = True
                    await self._save_dirty()
                    self._publish("status", self.status())
                    if self.stop_when_caught_up:
                        self.running = False
                        break
                    await self._idle(config.LIVE_POLL_HOURS * 3600)
                    if self.running:
                        self._blocked = set()
                        await self._prepare_regions()     # retries regions that failed to start
                        await self._refresh_all()
                    continue

                try:
                    scene = await asyncio.to_thread(session.source.next_scene)
                except Exception as exc:
                    if not real:
                        raise
                    # The pass stays queued: retried at the next poll, while other regions carry on
                    logger.exception("Downloading a pass for %s failed", session.slug)
                    self._region_errors[session.slug] = f"{type(exc).__name__}: {exc}"
                    self._blocked.add(session.slug)
                    self._publish("status", self.status())
                    continue
                if scene is None:
                    if not real:                           # simulation finished
                        self.running = False
                        break
                    continue

                self.caught_up = False
                events = await asyncio.to_thread(session.detect, scene)
                self._record(session, scene, events)
                if real:
                    self._region_errors.pop(session.slug, None)
                    self._dirty.add(session.slug)
                    if session.source.processed % SAVE_EVERY_PASSES == 0:
                        await self._save(session.slug)
                else:
                    await self._idle(self.seconds_per_pass)
        except asyncio.CancelledError:
            cancelled = True                            # reset: the sessions are being discarded
            raise
        except Exception as exc:
            logger.exception("Live monitor failed")
            self.last_error = f"{type(exc).__name__}: {exc}"
            self.running = False
        finally:
            self._preparing_region = None
            if real and self._dirty and not cancelled:
                try:
                    await self._save_dirty()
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
                    source=session.mode, region=session.slug, status="pending", detected_by=scene.sensor,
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
            source=session.mode, region=session.slug, sensor=scene.sensor, acquired=acquired,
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

    def s1_orbit_for(self, region: str = None):
        """Radar orbit direction the tracker uses in a region (for matching evidence imagery)."""
        session = self._ee_sessions.get(region) if region else None
        return getattr(getattr(session, "source", None), "s1_orbit", None)

    # ── Status ───────────────────────────────────────────────────────────────

    @property
    def finished(self) -> bool:
        s = self.session if self.mode == SIMULATION else None
        return bool(s and not s.source.continuous and s.source.processed >= s.source.total)

    @property
    def preparing(self) -> bool:
        """True while the first real-data region is being set up (nothing to show yet)."""
        return self._preparing_region is not None and not self.sessions

    def _bounds(self) -> dict:
        if self.mode == SIMULATION:
            if self.session:
                g = self.session.grid
                return {"lat_min": g.lat_min, "lat_max": g.lat_max, "lng_min": g.lng_min, "lng_max": g.lng_max}
            lat, lng = config.LATITUDE_BOUNDS, config.LONGITUDE_BOUNDS
            return {"lat_min": lat[0], "lat_max": lat[1], "lng_min": lng[0], "lng_max": lng[1]}
        boxes = [_tile_bounds(s) for s in self.region_slugs]
        return {"lat_min": min(b["lat_min"] for b in boxes), "lat_max": max(b["lat_max"] for b in boxes),
                "lng_min": min(b["lng_min"] for b in boxes), "lng_max": max(b["lng_max"] for b in boxes)}

    def _region_rows(self) -> list:
        counts = self.store.counts_by_region(EARTH_ENGINE)
        rows = []
        for slug in self.region_slugs:
            s = self._ee_sessions.get(slug)
            src = s.source if s else None
            tracking = ("preparing" if slug == self._preparing_region
                     else "error" if slug in self._region_errors and (s is None or slug in self._blocked)
                     else "waiting" if s is None
                     else "backfill" if src.peek() is not None and not self.caught_up
                     else "up_to_date")
            rows.append({
                **_region_info(slug),
                "mangrove_area_ha": s.region.get("mangrove_area_ha") if s else None,
                "bounds": _tile_bounds(slug),
                "status": tracking,             # tracking progress ("state" is the Indian state)
                "error": self._region_errors.get(slug),
                "passes_processed": src.processed if src else 0,
                "passes_total": src.total if src else 0,
                "data_date": s.data_date.isoformat() if s and s.data_date else None,
                "next_pass": {sn: (lambda d: d.isoformat() if d else None)(src.next_pass(sn) if src else None)
                              for sn in SENSORS},
                "baseline_ready": {sn: bool(s and s.detector.baseline_ready(sn)) for sn in SENSORS},
                "s1_orbit": getattr(src, "s1_orbit", None),
                "saved_at": self._saved_at.get(slug),
                "counts": counts.get(slug, {st: 0 for st in ALERT_STATUSES}),
            })
        return rows

    def status(self) -> dict:
        sessions = self.sessions
        real = self.mode == EARTH_ENGINE
        srcs = [s.source for s in sessions]
        checked = [c for c in (getattr(src, "last_checked", None) for src in srcs) if c]
        data_dates = [s.data_date for s in sessions if s.data_date]
        next_pass = {}
        for sn in SENSORS:
            ds = [d for d in (src.next_pass(sn) for src in srcs) if d]
            next_pass[sn] = min(ds).isoformat() if ds else None
        if real:
            known = [s.region["mangrove_area_ha"] for s in sessions if s.region.get("mangrove_area_ha") is not None]
            region = (sessions[0].region if len(self.region_slugs) == 1 and sessions else
                      {"name": f"{len(self.region_slugs)} regions" if len(self.region_slugs) != 1
                       else _region_info(self.region_slugs[0])["name"],
                       "resolution_m": 30, "mangrove_area_ha": round(sum(known), 1) if known else None})
        else:
            region = sessions[0].region if sessions else {"name": config.STUDY_AREA, "resolution_m": None,
                                                          "mangrove_area_ha": None}
        saved = [v for v in self._saved_at.values() if v]
        return {
            "mode": self.mode,
            "available_modes": self.available_modes,
            "region": region,
            "regions": self._region_rows() if real else [],
            "preparing_region": _region_info(self._preparing_region)["name"] if self._preparing_region else None,
            "running": self.running,
            "preparing": self.preparing,
            "caught_up": self.caught_up,
            "finished": self.finished,
            "last_error": self.last_error,
            "saved_at": max(saved) if real and saved else None,
            "last_checked": max(checked).isoformat(timespec="seconds") if checked else None,
            "poll_hours": config.LIVE_POLL_HOURS,
            "data_date": max(data_dates).isoformat() if data_dates else None,
            "passes_processed": sum(src.processed for src in srcs),
            "passes_total": sum(src.total for src in srcs),
            "seconds_per_pass": self.seconds_per_pass,
            "next_pass": next_pass,
            "baseline_ready": {sn: bool(sessions) and all(s.detector.baseline_ready(sn) for s in sessions)
                               for sn in SENSORS},
            "counts": self.store.status_counts(self.mode),
            "evaluation": self._evaluation(),
            "bounds": self._bounds(),
        }

    def _evaluation(self):
        """Score confirmed alerts against the simulator's ground-truth clearings."""
        s = self.session if self.mode == SIMULATION else None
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
