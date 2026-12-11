"""
/api/live — near-real-time tracking endpoints.

The dashboard subscribes to /api/live/stream (Server-Sent Events) and receives
`status`, `scene`, `alert` and `reset` events as satellite passes are processed.
"""

import asyncio
import json
import os
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field

import config
import regions
from . import evidence as evidence_mod
from .evidence import EvidenceError, EvidenceService, assess
from .monitor import EARTH_ENGINE, LiveMonitor
from .store import ALERT_STATUSES, AlertStore
from .telegram import TelegramBot
from .triage import TriageService
from .zones import ZoneService

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = BACKEND_DIR.parent / "mangrove_loss_prediction"
DB_PATH     = BACKEND_DIR / "data" / "live_alerts.db"
STATE_DIR   = BACKEND_DIR / "data" / "live_state"          # one <region>.pkl per tracked region
EVIDENCE_DIR = BACKEND_DIR / "data" / "evidence"
TRIAGE_PATH  = BACKEND_DIR / "data" / "triage.json"       # automatic alert triage results

# Streams are closed after this long; EventSource reconnects and the client
# resyncs. Bounds how long a shutdown can wait on open connections
# (run.bat also passes --timeout-graceful-shutdown).
STREAM_LIFETIME_S = 300
PING_INTERVAL_S   = 10

# LIVE_VIEW_ONLY=1: another copy tracks real data (the scheduled GitHub Actions run, DEPLOY.md §6),
# so this one shows its alerts and zones without tracking, linking Telegram chats or running the
# triage. Two copies tracking with the same bot would send every alert twice.
VIEW_ONLY = os.getenv("LIVE_VIEW_ONLY", "").strip().lower() in ("1", "true", "yes", "on")
VIEW_ONLY_DETAIL = ("Real-data tracking runs in the cloud (GitHub Actions); this copy is view-only "
                    "(LIVE_VIEW_ONLY=1 in backend/.env).")

router = APIRouter(prefix="/api/live", tags=["live"])

_monitor: Optional[LiveMonitor] = None


_zones: Optional[ZoneService] = None
_evidence: Optional[EvidenceService] = None
_triage: Optional[TriageService] = None
_telegram_task: Optional[asyncio.Task] = None
_triage_task: Optional[asyncio.Task] = None


def _legacy_tile() -> Optional[str]:
    """Region of real-data rows saved before multi-region tracking (the single LIVE_REGION)."""
    for t in regions.TILES:
        if regions.live_region(t["slug"]) == config.LIVE_REGION:
            return t["slug"]
    return None


def annotate(alert: dict) -> dict:
    """Real alerts: the risk the model gave these pixels, their coastal-regulation status and
    the automatic triage (None until checked)."""
    if alert["source"] != EARTH_ENGINE:
        return alert
    try:
        from historical_routes import risk_in_box
        risk = risk_in_box(alert["lat_min"], alert["lat_max"], alert["lng_min"], alert["lng_max"])
    except Exception:            # real-model outputs missing: alerts still work without them
        risk = None
    # The tracker only watches GMW 2020 mangrove pixels, so every real alert lies in mapped
    # mangrove: CRZ-IA under the CRZ Notification 2019.
    triage = _triage.get(alert["id"]) if _triage is not None else None
    return {**alert, "model_risk": risk, "in_mapped_mangrove": True, "triage": triage}


def get_monitor() -> LiveMonitor:
    global _monitor, _zones, _evidence, _triage
    if _monitor is None:
        _monitor = LiveMonitor(
            AlertStore(DB_PATH, legacy_region=_legacy_tile()), PROJECT_DIR, STATE_DIR,
            ee_project=os.getenv("EE_PROJECT") or None,
            default_mode=os.getenv("LIVE_SOURCE", "simulation"),
        )
        _monitor.annotate = annotate
        _zones = ZoneService(_monitor.store, TelegramBot(os.getenv("TELEGRAM_BOT_TOKEN")), _monitor._publish)
        orbit_fn = lambda a: _monitor.s1_orbit_for(a.get("region"))  # noqa: E731
        _evidence = EvidenceService(EVIDENCE_DIR, _monitor.ee_project, orbit_fn)
        _triage = TriageService(TRIAGE_PATH, _monitor.ee_project, _monitor.store, orbit_fn=orbit_fn,
                                ee_lock=evidence_mod._lock, publish=_monitor._publish, annotate=annotate)
        _monitor.on_confirmed = _alert_confirmed
    return _monitor


def _alert_confirmed(alert: dict):
    """New confirmation: watch-zone messages, then triage it soon."""
    try:
        _zones.alert_confirmed(alert)
    finally:
        if alert.get("source") == EARTH_ENGINE:
            _triage.wake()


def get_zones() -> ZoneService:
    get_monitor()
    return _zones


async def on_startup():
    """Restore saved real-data tracking (resuming it if it was running), start Telegram linking
    and the automatic triage of confirmed alerts (needs Earth Engine)."""
    global _telegram_task, _triage_task
    mon = get_monitor()
    if not VIEW_ONLY:
        mon.resume_saved()
    if _zones.bot.configured:
        _telegram_task = asyncio.create_task(_zones.poll_forever(poll=not VIEW_ONLY))
    if _triage.available and not VIEW_ONLY:
        _triage_task = asyncio.create_task(_triage.run_forever())


async def on_shutdown():
    for task in (_telegram_task, _triage_task):
        if task:
            task.cancel()


class StartRequest(BaseModel):
    seconds_per_pass: float = Field(default=3.0, ge=0.5, le=30.0)


class ResetRequest(BaseModel):
    mode: Optional[Literal["simulation", "earth_engine"]] = None


class ReviewRequest(BaseModel):
    verdict: Literal["verified", "false_alarm"]
    note: Optional[str] = Field(default=None, max_length=500)


class ZoneRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    language: Literal["en", "mr", "hi"] = "en"      # Telegram message language
    lat_min: float = Field(..., ge=-90, le=90)
    lat_max: float = Field(..., ge=-90, le=90)
    lng_min: float = Field(..., ge=-180, le=180)
    lng_max: float = Field(..., ge=-180, le=180)


# ── Watch zones + Telegram ───────────────────────────────────────────────────

@router.get("/telegram")
def telegram_status():
    return get_zones().telegram_status()


@router.get("/zones")
def list_zones():
    return {"zones": get_zones().list()}


@router.post("/zones")
async def create_zone(req: ZoneRequest):  # async: publishes to loop-owned queues
    if req.lat_min >= req.lat_max or req.lng_min >= req.lng_max:
        raise HTTPException(status_code=400, detail="Zone bounds are empty")
    return get_zones().create(req.name.strip(), req.lat_min, req.lat_max, req.lng_min, req.lng_max, req.language)


class ZoneLanguage(BaseModel):
    language: Literal["en", "mr", "hi"]


@router.post("/zones/{zone_id}/language")
async def zone_language(zone_id: int, req: ZoneLanguage):  # async: publishes to loop-owned queues
    try:
        return get_zones().set_language(zone_id, req.language)
    except KeyError:
        raise HTTPException(status_code=404, detail="Zone not found")


@router.delete("/zones/{zone_id}")
async def delete_zone(zone_id: int):
    if not get_zones().delete(zone_id):
        raise HTTPException(status_code=404, detail="Zone not found")
    return {"deleted": zone_id}


@router.post("/zones/{zone_id}/test")
async def test_zone(zone_id: int):  # async: sending needs the running loop
    try:
        get_zones().send_test(zone_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="Zone not found")
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    return {"sent": True}


@router.get("/status")
def live_status():
    return {**get_monitor().status(), "view_only": VIEW_ONLY}


@router.post("/start")
async def live_start(req: StartRequest):  # async: start() schedules a task on the running loop
    mon = get_monitor()
    if VIEW_ONLY and mon.mode == EARTH_ENGINE:
        raise HTTPException(status_code=409, detail=VIEW_ONLY_DETAIL)
    if mon.finished:
        raise HTTPException(status_code=409, detail="Simulation finished — reset to run again.")
    mon.start(req.seconds_per_pass)
    return mon.status()


@router.post("/pause")
async def live_pause():
    mon = get_monitor()
    mon.pause()
    return mon.status()


@router.post("/reset")
async def live_reset(req: Optional[ResetRequest] = None):
    mon = get_monitor()
    if VIEW_ONLY and mon.mode == EARTH_ENGINE and (req is None or req.mode in (None, EARTH_ENGINE)):
        raise HTTPException(status_code=409, detail=VIEW_ONLY_DETAIL)   # would wipe the real alerts
    try:
        await mon.reset(req.mode if req else None)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return mon.status()


@router.get("/alerts")
def live_alerts(status: Optional[str] = Query(default=None), limit: int = Query(default=200, ge=1, le=5000),
                region: Optional[str] = Query(default=None), active: bool = Query(default=False)):
    if status and status not in ALERT_STATUSES:
        raise HTTPException(status_code=400, detail=f"status must be one of {ALERT_STATUSES}")
    mon = get_monitor()
    return {"alerts": [annotate(a) for a in mon.store.list_alerts(mon.mode, status, limit, region=region,
                                                                    active=active)]}


@router.get("/alerts/{alert_id}")
def live_alert(alert_id: int):
    alert = get_monitor().store.get_alert(alert_id)
    if alert is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    return annotate(alert)


@router.get("/alerts/{alert_id}/evidence")
async def live_evidence(alert_id: int):
    """Before/after satellite chips + signal time series (built on first request, then cached)."""
    alert = get_monitor().store.get_alert(alert_id)
    if alert is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    try:
        meta = await asyncio.to_thread(_evidence.get, alert)
    except EvidenceError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Earth Engine request failed: {type(exc).__name__}")
    chips = {name: {**c, "url": f"/api/live/alerts/{alert_id}/evidence/{name}.png" if c["file"] else None}
             for name, c in meta["chips"].items()}
    return {**meta, "chips": chips, "hints": assess(meta)}


@router.get("/alerts/{alert_id}/evidence/{name}.png")
def live_evidence_chip(alert_id: int, name: str):
    if name not in ("optical_before", "optical_after", "radar_before", "radar_after"):
        raise HTTPException(status_code=404, detail="Unknown image")
    get_monitor()
    path = _evidence.path(alert_id, f"{name}.png")
    if not path.exists():
        raise HTTPException(status_code=404, detail="Image not available")
    return FileResponse(str(path), media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})


@router.get("/triage")
def live_triage():
    """Progress of the automatic alert triage (categories come with each alert)."""
    get_monitor()
    return _triage.status()


@router.get("/risk-check")
def live_risk_check(region: Optional[str] = Query(default=None)):
    """
    Do real-data alerts fall where the loss-risk model expected loss? Compares the forecast
    risk at alert footprints with the watched mangrove of the same region (the model saw no
    2026 data). With several regions, each alert is judged against its own region's mix.
    """
    from historical_routes import tile_risk_distribution
    mon = get_monitor()
    slugs = [region] if region else mon.region_slugs
    backgrounds = {s: b for s in slugs if (b := tile_risk_distribution(s)) is not None}
    if not backgrounds:
        raise HTTPException(status_code=503, detail="No risk forecast for the live-tracking regions")
    elevated = {s: b["share"]["medium"] + b["share"]["high"] for s, b in backgrounds.items()}
    total_px = sum(b["mangrove_px"] for b in backgrounds.values())
    background = {  # all watched mangrove of these regions together
        "mean_risk": round(sum(b["mean_risk"] * b["mangrove_px"] for b in backgrounds.values()) / total_px, 4),
        "share": {z: round(sum(b["share"][z] * b["mangrove_px"] for b in backgrounds.values()) / total_px, 4)
                  for z in ("low", "medium", "high")},
        "mangrove_px": total_px,
    }
    alerts = [annotate(a) for a in mon.store.list_alerts(EARTH_ENGINE, limit=100_000)
              if a.get("region") in backgrounds]
    groups = {"confirmed_or_verified": ("confirmed", "verified"), "pending": ("pending",),
              "expired": ("expired",), "false_alarm": ("false_alarm",)}
    out = {}
    for name, statuses in groups.items():
        rs = [(a["region"], a["model_risk"]) for a in alerts if a["status"] in statuses and a.get("model_risk")
              and a["model_risk"].get("mangrove_px")]
        if not rs:
            out[name] = {"n": 0}
            continue
        share = sum(r["zone"] in ("medium", "high") for _, r in rs) / len(rs)
        expected = sum(elevated[reg] for reg, _ in rs) / len(rs)    # same alerts placed at random in their regions
        out[name] = {
            "n": len(rs),
            "mean_risk": round(sum(r["mean_risk"] for _, r in rs) / len(rs), 4),
            "share_medium_or_high": round(share, 3),
            "expected_share": round(expected, 3),
            "lift": round(share / expected, 2) if expected else None,
        }
    return {"tiles": list(backgrounds), "tile": slugs[0] if len(slugs) == 1 else None,
            "background": background, "groups": out,
            "note": "Forecast made from the 2020 map; alerts are from 2026 Sentinel passes."}


@router.get("/scenes")
def live_scenes(limit: int = Query(default=50, ge=1, le=500), region: Optional[str] = Query(default=None)):
    mon = get_monitor()
    return {"scenes": mon.store.list_scenes(mon.mode, limit, region=region)}


@router.post("/alerts/{alert_id}/review")
async def live_review(alert_id: int, req: ReviewRequest):  # async: publishes to loop-owned queues
    try:
        return get_monitor().review(alert_id, req.verdict, req.note)
    except KeyError:
        raise HTTPException(status_code=404, detail="Alert not found")
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


def _sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


@router.get("/stream")
async def live_stream(request: Request):
    mon = get_monitor()
    queue = mon.subscribe()
    loop = asyncio.get_running_loop()
    deadline = loop.time() + STREAM_LIFETIME_S

    async def events():
        try:
            yield "retry: 2000\n\n"
            yield _sse("status", mon.status())
            while loop.time() < deadline:
                if await request.is_disconnected():
                    break
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=PING_INTERVAL_S)
                    yield _sse(msg["event"], msg["data"])
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
        finally:
            mon.unsubscribe(queue)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
