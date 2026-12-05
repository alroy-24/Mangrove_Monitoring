"""
Automatic triage of confirmed real-data alerts, so reviewers start with the alerts
most likely to be real loss and leave the likely false alarms for last.

It automates the desk check of 2026-11-18 (docs/live_alert_desk_check_2026-11-18.csv),
which found that about half the confirmed alerts sat on pixels with no green canopy
before 2026. One Earth Engine request per alert measures, over the alert footprint:

  ndvi_before  median Sentinel-2 NDVI (Cloud Score+ masked) in the dry season before
               detection: Jan-May of that year, or the 120 days before for alerts found Jan-May
  ndvi_now     the same since max(detection, 30 days ago)
  vh_before    median Sentinel-1 VH in the 36 days before detection
  vh_now       the same since max(detection, 36 days ago); the orbit direction with data
               in both windows (the tracker's, when known)

`classify` then puts the alert in one category, in review order:

  canopy_drop       green before; NDVI now at least 0.3 lower and below 0.3     -> check first
  radar_low         no clear optical view now; radar still >= 3 dB below before -> check
  unclear           partial or mixed change, or too few clear views             -> look at the imagery
  radar_ok          no clear optical view now; radar back within 1.5 dB of before
                    (2+ passes in each window)                                  -> likely temporary
  no_change         as green now as before                                      -> likely false alarm
  no_canopy_before  NDVI before < 0.25 (0.15 in Kachchh's sparse scrub): mudflat, water
                    or an older clearing inside the 2020 mangrove map           -> likely false alarm

Raising an alert's priority takes less evidence than lowering it (one radar pass can make
it radar_low; radar_ok needs two in each window). These are heuristics for ordering the
review, not verdicts: the field review decides.

The measurements are kept in backend/data/triage.json and re-classified on load, so the
categories follow these rules if they change. Open (confirmed) alerts are measured again
after a week, because "now" moves on; reviewed alerts keep their last result.
"""

import asyncio
import json
import logging
import os
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Optional

logger = logging.getLogger("mangrove_api.triage")

S2 = "COPERNICUS/S2_SR_HARMONIZED"
CS_PLUS = "GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED"
S1 = "COPERNICUS/S1_GRD"
CS_CLEAR = 0.6                 # Cloud Score+ "clear", as in the tracker
BEFORE_FALLBACK_DAYS = 120     # alerts first seen Jan-May: no dry season of that year before them
NOW_DAYS = 30
RADAR_DAYS = 36                # three 12-day Sentinel-1 revisits
MIN_VIEWS = 2                  # clear optical views needed to judge a window

# NDVI floors by belt. Kachchh's mangrove is sparse Avicennia scrub, much less green than
# the closed canopies elsewhere, so a healthy stand there can sit below the default floor.
THRESHOLDS = {
    "default": {"canopy": 0.25, "bare": 0.30, "green": 0.40},
    "kachchh": {"canopy": 0.15, "bare": 0.20, "green": 0.30},
}
DROP = 0.30                    # NDVI fall that counts as canopy loss
STABLE = 0.10                  # NDVI fall still counted as "no change"
RADAR_DROP_DB = 3.0
RADAR_BACK_DB = 1.5            # as the evidence panel's "recovered" hint
MIN_RADAR_OK = 2               # radar passes per window needed to call radar "back to normal"

CATEGORIES = ("canopy_drop", "radar_low", "unclear", "radar_ok", "no_change", "no_canopy_before")
TRIAGED_STATUSES = ("confirmed", "verified", "false_alarm")
REFRESH_DAYS = 7               # re-measure open alerts this often
CHECK_EVERY_S = 6 * 3600       # also woken when an alert is confirmed
START_DELAY_S = 90             # let the tracker prepare its regions first
MAX_CONSECUTIVE_ERRORS = 3     # Earth Engine unreachable: stop and retry on the next wake


# ── Pure parts (tested offline) ──────────────────────────────────────────────

def windows(first: date, today: date) -> dict:
    """[since, until) date windows for one alert."""
    if first.month >= 6:
        before = (date(first.year, 1, 1), date(first.year, 6, 1))
    else:
        before = (first - timedelta(days=BEFORE_FALLBACK_DAYS), first)
    until = today + timedelta(days=1)
    return {
        "before": before,
        "now": (max(first, today - timedelta(days=NOW_DAYS)), until),
        "radar_before": (first - timedelta(days=RADAR_DAYS), first),
        "radar_now": (max(first, today - timedelta(days=RADAR_DAYS)), until),
    }


def _median(xs: list) -> Optional[float]:
    xs = sorted(xs)
    n = len(xs)
    if not n:
        return None
    return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2


def _per_day(rows: list) -> list:
    """One value per acquisition day (tiles of the same pass repeat): their mean."""
    days: dict = {}
    for t, v, *_ in rows:
        if v is not None:
            days.setdefault(t, []).append(float(v))
    return [sum(vs) / len(vs) for _, vs in sorted(days.items())]


def summarise(raw: dict, tracker_orbit: Optional[str] = None) -> dict:
    """Earth Engine rows -> medians and counts per window."""
    before, now = _per_day(raw.get("before") or []), _per_day(raw.get("now") or [])
    by_orbit: dict = {}
    for key in ("radar_before", "radar_now"):
        for t, v, o in raw.get(key) or []:
            by_orbit.setdefault(o, {"radar_before": [], "radar_now": []})[key].append((t, v))
    usable = [o for o, w in by_orbit.items() if w["radar_before"] and w["radar_now"]]
    if tracker_orbit in usable:
        orbit = tracker_orbit
    else:
        orbit = max(usable, key=lambda o: len(by_orbit[o]["radar_before"]) + len(by_orbit[o]["radar_now"]),
                    default=None)
    vb = _per_day(by_orbit[orbit]["radar_before"]) if orbit else []
    vn = _per_day(by_orbit[orbit]["radar_now"]) if orbit else []

    def r(x, nd):
        return None if x is None else round(x, nd)
    return {
        "ndvi_before": r(_median(before), 3), "n_before": len(before),
        "ndvi_now": r(_median(now), 3), "n_now": len(now),
        "vh_before": r(_median(vb), 2), "n_vh_before": len(vb),
        "vh_now": r(_median(vn), 2), "n_vh_now": len(vn),
        "orbit": orbit,
    }


def classify(m: dict, belt: Optional[str] = None) -> str:
    th = THRESHOLDS.get(belt, THRESHOLDS["default"])
    before = m["ndvi_before"] if m.get("n_before", 0) >= MIN_VIEWS else None
    now = m["ndvi_now"] if m.get("n_now", 0) >= MIN_VIEWS else None
    if before is None:
        return "unclear"                       # no clear dry-season view to compare with
    if before < th["canopy"]:
        return "no_canopy_before"
    if now is not None:
        if now <= before - DROP and now < th["bare"]:
            return "canopy_drop"
        if now >= th["green"] and now >= before - STABLE:
            return "no_change"
        return "unclear"
    vb, vn = m.get("vh_before"), m.get("vh_now")
    if vb is None or vn is None:
        return "unclear"
    if vn <= vb - RADAR_DROP_DB:
        return "radar_low"
    if vn >= vb - RADAR_BACK_DB and min(m.get("n_vh_before", 0), m.get("n_vh_now", 0)) >= MIN_RADAR_OK:
        return "radar_ok"
    return "unclear"


# ── Earth Engine ─────────────────────────────────────────────────────────────

def measure(ee, alert: dict, today: date) -> dict:
    """All four windows in one request: rows of (day, value[, orbit])."""
    w = windows(date.fromisoformat(alert["first_detected"][:10]), today)
    foot = ee.Geometry.Rectangle([alert["lng_min"], alert["lat_min"], alert["lng_max"], alert["lat_max"]],
                                 "EPSG:4326", False)

    def s2(since: date, until: date):
        a, b = since.isoformat(), until.isoformat()
        cs = ee.ImageCollection(CS_PLUS).filterBounds(foot).filterDate(a, b)
        col = ee.ImageCollection(S2).filterBounds(foot).filterDate(a, b).linkCollection(cs, ["cs"])

        def one(im):   # images with no Cloud Score+ yet come out fully masked -> null -> dropped
            nd = im.updateMask(im.select("cs").gte(CS_CLEAR)).normalizedDifference(["B8", "B4"])
            return ee.Feature(None, {"t": im.date().format("YYYY-MM-dd"),
                                     "v": nd.reduceRegion(ee.Reducer.mean(), foot, 10).get("nd")})
        return (ee.FeatureCollection(col.map(one)).filter(ee.Filter.notNull(["v"]))
                .reduceColumns(ee.Reducer.toList(2), ["t", "v"]).get("list"))

    def s1(since: date, until: date):
        col = (ee.ImageCollection(S1).filterBounds(foot).filterDate(since.isoformat(), until.isoformat())
               .filter(ee.Filter.eq("instrumentMode", "IW"))
               .filter(ee.Filter.listContains("transmitterReceiverPolarisation", "VH")).select("VH"))

        def one(im):
            return ee.Feature(None, {"t": im.date().format("YYYY-MM-dd"), "o": im.get("orbitProperties_pass"),
                                     "v": im.reduceRegion(ee.Reducer.mean(), foot, 10).get("VH")})
        return (ee.FeatureCollection(col.map(one)).filter(ee.Filter.notNull(["v"]))
                .reduceColumns(ee.Reducer.toList(3), ["t", "v", "o"]).get("list"))

    raw = ee.Dictionary({
        "before": s2(*w["before"]), "now": s2(*w["now"]),
        "radar_before": s1(*w["radar_before"]), "radar_now": s1(*w["radar_now"]),
    }).getInfo()
    return {"raw": raw, "windows": {k: [a.isoformat(), (b - timedelta(days=1)).isoformat()] for k, (a, b) in w.items()}}


# ── Service ──────────────────────────────────────────────────────────────────

def _belt(region: Optional[str]) -> Optional[str]:
    if not region:
        return None
    try:
        import regions
        return regions.tile(region)["belt"]
    except Exception:
        return None


class TriageService:
    def __init__(self, path: Path, ee_project: Optional[str], store, *,
                 orbit_fn: Optional[Callable] = None, ee_lock=None, publish: Optional[Callable] = None,
                 annotate: Optional[Callable] = None):
        self.path = path
        self.ee_project = ee_project
        self.store = store
        self._orbit_fn = orbit_fn          # (alert) -> tracker's radar orbit there, or None
        self._ee_lock = ee_lock            # shared with the evidence builder: one EE job at a time
        self._publish = publish or (lambda event, data: None)
        self._annotate = annotate or (lambda a: a)
        self._results: dict = self._load()
        self._reclassify()
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._wake: Optional[asyncio.Event] = None
        self._ee_ready = False
        self.progress = {"running": False, "done": 0, "todo": 0, "failed": 0, "last_error": None, "last_run": None}

    @property
    def available(self) -> bool:
        return bool(self.ee_project)

    def get(self, alert_id: int) -> Optional[dict]:
        r = self._results.get(alert_id)
        if r is None:
            return None
        return {k: v for k, v in r.items() if k != "raw"}

    def status(self) -> dict:
        return {"available": self.available, "checked": len(self._results), **self.progress}

    # persistence
    def _load(self) -> dict:
        try:
            return {int(k): v for k, v in json.loads(self.path.read_text(encoding="utf-8")).items()}
        except FileNotFoundError:
            return {}
        except Exception:
            logger.exception("Could not read %s; starting the triage again", self.path)
            return {}

    def _reclassify(self):
        """Categories from the stored measurements under the current rules."""
        changed = False
        for alert_id, r in self._results.items():
            if "region" not in r:
                r["region"] = (self.store.get_alert(alert_id) or {}).get("region")
                changed = True
            if "ndvi_before" not in r:
                continue
            category = classify(r, _belt(r["region"]))
            if r.get("category") != category:
                r["category"] = category
                changed = True
        if changed:
            self._save()

    def _save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps({str(k): v for k, v in sorted(self._results.items())}, indent=0),
                       encoding="utf-8")
        os.replace(tmp, self.path)

    # what to do
    def due(self, today: date) -> list:
        """Real confirmed/reviewed alerts never checked, then open ones checked over a week ago."""
        out = []
        for a in self.store.list_alerts("earth_engine", limit=100_000):
            if a["status"] not in TRIAGED_STATUSES:
                continue
            r = self._results.get(a["id"])
            if r is None:
                out.append((0, a))
            elif a["status"] == "confirmed" and date.fromisoformat(r["checked"]) <= today - timedelta(days=REFRESH_DAYS):
                out.append((1, a))
        out.sort(key=lambda x: (x[0], x[1]["status"] != "confirmed", -x[1]["id"]))
        return [a for _, a in out]

    def assess(self, alert: dict, today: Optional[date] = None) -> dict:
        """Measure and classify one alert (blocking: run in a worker thread)."""
        today = today or date.today()
        ee = self._ee()
        if self._ee_lock is not None:
            with self._ee_lock:
                got = measure(ee, alert, today)
        else:
            got = measure(ee, alert, today)
        tracker_orbit = self._orbit_fn(alert) if self._orbit_fn else None
        m = summarise(got["raw"], tracker_orbit)
        return {"category": classify(m, _belt(alert.get("region"))), "checked": today.isoformat(),
                "region": alert.get("region"), **m, "windows": got["windows"], "raw": got["raw"]}

    def _ee(self):
        import ee
        import ee_auth
        if not self._ee_ready:
            ee_auth.initialize(self.ee_project)
            self._ee_ready = True
        return ee

    # running
    def wake(self):
        """Check now (e.g. an alert was just confirmed). Safe from any thread."""
        if self._loop is not None and self._wake is not None:
            self._loop.call_soon_threadsafe(self._wake.set)

    async def run_forever(self):
        self._loop = asyncio.get_running_loop()
        self._wake = asyncio.Event()
        await asyncio.sleep(START_DELAY_S)
        while True:
            try:
                await self.run_once()
            except Exception:
                logger.exception("Alert triage run failed")
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=CHECK_EVERY_S)
            except asyncio.TimeoutError:
                pass
            self._wake.clear()

    async def run_once(self, today: Optional[date] = None):
        todo = self.due(today or date.today())
        if not todo:
            return
        self.progress.update(running=True, done=0, todo=len(todo), failed=0, last_error=None)
        self._publish("triage", self.status())
        errors = 0
        for a in todo:
            try:
                result = await asyncio.to_thread(self.assess, a, today)
            except Exception as exc:
                logger.warning("Triage of alert %s failed: %s", a["id"], exc)
                self.progress["failed"] += 1
                self.progress["last_error"] = type(exc).__name__
                errors += 1
                if errors >= MAX_CONSECUTIVE_ERRORS:
                    break
                continue
            errors = 0
            self._results[a["id"]] = result
            self._save()
            self.progress["done"] += 1
            current = self.store.get_alert(a["id"])
            if current is not None:
                self._publish("alert", self._annotate(current))
            if self.progress["done"] % 10 == 0:
                self._publish("triage", self.status())
        self.progress.update(running=False, last_run=datetime.now(timezone.utc).isoformat(timespec="seconds"))
        self._publish("triage", self.status())
