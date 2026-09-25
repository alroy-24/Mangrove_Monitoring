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
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .monitor import LiveMonitor
from .persistence import StateFile
from .store import ALERT_STATUSES, AlertStore
from .telegram import TelegramBot
from .zones import ZoneService

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = BACKEND_DIR.parent / "mangrove_loss_prediction"
DB_PATH     = BACKEND_DIR / "data" / "live_alerts.db"
STATE_PATH  = BACKEND_DIR / "data" / "live_state" / "earth_engine.pkl"

# Streams are closed after this long; EventSource reconnects and the client
# resyncs. Bounds how long a shutdown can wait on open connections
# (run.bat also passes --timeout-graceful-shutdown).
STREAM_LIFETIME_S = 300
PING_INTERVAL_S   = 10

router = APIRouter(prefix="/api/live", tags=["live"])

_monitor: Optional[LiveMonitor] = None


_zones: Optional[ZoneService] = None
_telegram_task: Optional[asyncio.Task] = None


def get_monitor() -> LiveMonitor:
    global _monitor, _zones
    if _monitor is None:
        _monitor = LiveMonitor(
            AlertStore(DB_PATH), PROJECT_DIR, StateFile(STATE_PATH),
            ee_project=os.getenv("EE_PROJECT") or None,
            default_mode=os.getenv("LIVE_SOURCE", "simulation"),
        )
        _zones = ZoneService(_monitor.store, TelegramBot(os.getenv("TELEGRAM_BOT_TOKEN")), _monitor._publish)
        _monitor.on_confirmed = _zones.alert_confirmed
    return _monitor


def get_zones() -> ZoneService:
    get_monitor()
    return _zones


async def on_startup():
    """Restore saved real-data tracking (resuming it if it was running) and start Telegram linking."""
    global _telegram_task
    get_monitor().resume_saved()
    if _zones.bot.configured:
        _telegram_task = asyncio.create_task(_zones.poll_forever())


async def on_shutdown():
    if _telegram_task:
        _telegram_task.cancel()


class StartRequest(BaseModel):
    seconds_per_pass: float = Field(default=3.0, ge=0.5, le=30.0)


class ResetRequest(BaseModel):
    mode: Optional[Literal["simulation", "earth_engine"]] = None


class ReviewRequest(BaseModel):
    verdict: Literal["verified", "false_alarm"]
    note: Optional[str] = Field(default=None, max_length=500)


class ZoneRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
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
    return get_zones().create(req.name.strip(), req.lat_min, req.lat_max, req.lng_min, req.lng_max)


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
    return get_monitor().status()


@router.post("/start")
async def live_start(req: StartRequest):  # async: start() schedules a task on the running loop
    mon = get_monitor()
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
    try:
        await mon.reset(req.mode if req else None)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return mon.status()


@router.get("/alerts")
def live_alerts(status: Optional[str] = Query(default=None), limit: int = Query(default=200, ge=1, le=1000)):
    if status and status not in ALERT_STATUSES:
        raise HTTPException(status_code=400, detail=f"status must be one of {ALERT_STATUSES}")
    mon = get_monitor()
    return {"alerts": mon.store.list_alerts(mon.mode, status, limit)}


@router.get("/scenes")
def live_scenes(limit: int = Query(default=50, ge=1, le=500)):
    mon = get_monitor()
    return {"scenes": mon.store.list_scenes(mon.mode, limit)}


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
