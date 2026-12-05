"""
/api/assistant — ask questions about the mangrove data in plain language (English,
Marathi or Hindi). Claude answers by calling read-only tools over this backend's own
data: belt summaries, pixel and zone reports, live alerts, restoration sites and the
Sentinel-2 forward test. It cannot change anything (no reviews, no zones).

Off unless ANTHROPIC_API_KEY (or ANTHROPIC_AUTH_TOKEN) is set, or ASSISTANT_ENABLED=1 when
credentials come from an `ant auth login` profile. Every question costs API credits, so
requests are rate-limited per process (ASSISTANT_MAX_PER_HOUR, default 30).
"""

import asyncio
import json
import logging
import os
import time
from collections import deque
from typing import List, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

logger = logging.getLogger("mangrove_api.assistant")

router = APIRouter(prefix="/api/assistant", tags=["assistant"])

MODEL = "claude-opus-5"
MAX_TOOL_ROUNDS = 8
MAX_PER_HOUR = int(os.getenv("ASSISTANT_MAX_PER_HOUR", "30"))
_recent: deque = deque()

SYSTEM = """You are the data assistant of Mangrove Monitor, a system that tracks mangrove loss along India's coast.
Answer questions from conservation staff, students and the public using ONLY the tools below; every number you
state must come from a tool result in this conversation. If the data does not cover something (a place outside the
mapped regions, mangrove gains after 2020, causes on the ground), say so plainly.

What the data is:
- Global Mangrove Watch v3 maps (1996, 2007-2010, 2015-2020) at 30 m for 34 regions ("tiles") in 8 belts: Konkan coast
  (Maharashtra), Gulf of Kachchh (Gujarat), Sundarbans (West Bengal), Godavari-Krishna deltas (Andhra Pradesh),
  Bhitarkanika-Mahanadi (Odisha), Andaman Islands, South-west coast (Goa, Karnataka, Kerala), Tamil Nadu coast. 2021-2026: the GMW 2020 map minus loss seen by Sentinel-2
  (2026 provisional, one dry season); gains after 2020 are NOT mapped, so post-2020 areas can only fall.
- One loss-risk model per belt (XGBoost on 10 features), trained on GMW change and scored on a held-out year; the
  current forecast (2026->27) is the chance a 2026 mangrove pixel is lost within a year (low < 1%, medium 1-5%,
  high >= 5%). Drivers are TreeSHAP effects, reported as
  odds factors (x2 = doubles the odds of loss).
- Restoration candidates: former mangrove that is not now built-up or permanent water.
- Live alerts: Sentinel-1/2 passes over one region (Mumbai-Thane creeks by default); pending -> confirmed -> field-verified
  or false alarm. Alerts need a field check before any action.
- Sentinel-2 forward test: loss observed after 2020 compared with the 2020 forecast (every belt).

Style: short, concrete answers with units (ha, % per year) and the region names. Reply in the language the user wrote
in (English, Marathi or Hindi). Coordinates: decimal degrees, latitude first. Do not invent coordinates for places you
are unsure of: use list_regions to find which mapped region covers a place."""


def _enabled() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY") or os.getenv("ANTHROPIC_AUTH_TOKEN")
                or os.getenv("ASSISTANT_ENABLED") == "1")


# ── Tools (read-only) ────────────────────────────────────────────────────────

def _obj(props: dict, required: list) -> dict:
    return {"type": "object", "properties": props, "required": required, "additionalProperties": False}


_NUM = {"type": "number"}
TOOLS = [
    {"name": "list_regions", "strict": True,
     "description": "All mapped belts with their regions (tiles), bounding boxes, mangrove area per GMW year, "
                    "mean yearly gross loss, model ROC-AUC, forecast and restoration totals. Start here.",
     "input_schema": _obj({}, [])},
    {"name": "belt_details", "strict": True,
     "description": "Model evaluation, forecast (with backtest range), drivers of high risk, what replaced lost mangrove, "
                    "restoration totals and per-region numbers for one belt.",
     "input_schema": _obj({"belt": {"type": "string", "description": "belt key from list_regions, e.g. konkan"}}, ["belt"])},
    {"name": "pixel_report", "strict": True,
     "description": "One 30 m pixel: map years it was mangrove (GMW to 2020, Sentinel-2-updated to 2026), current loss forecast with its drivers, restoration class.",
     "input_schema": _obj({"lat": _NUM, "lng": _NUM}, ["lat", "lng"])},
    {"name": "zone_report", "strict": True,
     "description": "Mangrove inside a lat/lng box: area, risk classes, expected loss, drivers, mangrove area per GMW "
                    "year, restoration candidates, carbon and value. Keep boxes to one area of interest.",
     "input_schema": _obj({"lat_min": _NUM, "lat_max": _NUM, "lng_min": _NUM, "lng_max": _NUM},
                          ["lat_min", "lat_max", "lng_min", "lng_max"])},
    {"name": "restoration_sites", "strict": True,
     "description": "Ranked restoration candidate sites (largest and most suitable first).",
     "input_schema": _obj({"belt": {"type": "string", "description": "belt key, or 'all'"},
                           "limit": {"type": "integer", "description": "1-20"}}, ["belt", "limit"])},
    {"name": "live_alerts", "strict": True,
     "description": "Live-tracking alerts from Sentinel-1/2 for the tracked region, newest first, with model risk "
                    "at each alert, plus how alerts compare with the risk forecast.",
     "input_schema": _obj({"status": {"type": "string",
                                      "enum": ["any", "pending", "confirmed", "verified", "false_alarm", "expired"]}},
                          ["status"])},
    {"name": "sentinel_check", "strict": True,
     "description": "Loss seen by Sentinel-2 after 2020 in one belt, and how well the 2020 forecast predicted it.",
     "input_schema": _obj({"belt": {"type": "string"}}, ["belt"])},
]


def _belt_details(belt: str) -> dict:
    from historical_routes import belt_summary
    s = belt_summary(belt)
    keep = ("name", "state", "gmw_area_ha", "gmw_change", "lost_to", "restoration", "validation", "forecast", "test_period")
    out = {k: s[k] for k in keep}
    out["results"] = {k: (v and {m: v[m] for m in ("roc_auc", "loss_caught_top10pct", "base_rate", "lost_ha")})
                      for k, v in s["results"].items()}
    out["calibration"] = {k: s["calibration"][k] for k in ("expected_ha", "observed_ha", "brier")}
    out["backtests"] = [{k: b[k] for k in ("period", "expected_ha", "observed_ha")} for b in s["backtests"]]
    out["high_risk_drivers"] = s["high_risk_drivers"][:5]
    out["regions"] = [{"slug": t["slug"], "name": t["name"], "lat_bounds": t["lat_bounds"], "lng_bounds": t["lng_bounds"],
                       "area_2020_ha": t["gmw_area_ha"]["2020"],
                       "area_latest_ha": t["gmw_area_ha"][max(t["gmw_area_ha"], key=int)], "expected_loss_ha": t["forecast"]["expected_loss_ha"],
                       "high_risk_ha": t["forecast"]["zones"]["high"]["area_ha"],
                       "held_out_auc": t["test"]["roc_auc"] if t["test"] else None,
                       "top_drivers": [d["feature"] for d in t["high_risk_drivers"][:3]],
                       "restoration_ha": t["restoration"]["candidate_ha"], "lost_to": t["lost_to"]}
                      for t in s["tiles"]]
    return out


def _live_alerts(status: str) -> dict:
    from live.routes import annotate, get_monitor, live_risk_check
    mon = get_monitor()
    alerts = mon.store.list_alerts(mon.mode, None if status == "any" else status, 40)
    fields = ("id", "status", "lat", "lng", "area_ha", "confidence", "first_detected", "confirmed_at",
              "detected_by", "confirmed_by", "review_note")
    out = {"data_source": mon.mode, "region": mon.status()["region"]["name"],
           "alerts": [{**{k: a[k] for k in fields}, "model_risk": annotate(a).get("model_risk")} for a in alerts]}
    try:
        out["risk_check"] = live_risk_check()
    except HTTPException:
        pass
    return out


def run_tool(name: str, args: dict):
    from historical_routes import Box, index, real_pixel, real_sentinel, real_sites, zone_stats
    if name == "list_regions":
        return index()
    if name == "belt_details":
        return _belt_details(args["belt"])
    if name == "pixel_report":
        return real_pixel(float(args["lat"]), float(args["lng"]))
    if name == "zone_report":
        b = Box(**{k: float(args[k]) for k in ("lat_min", "lat_max", "lng_min", "lng_max")})
        if b.lat_min >= b.lat_max or b.lng_min >= b.lng_max:
            return {"error": "empty box: min must be below max"}
        return zone_stats(b, explain=(b.lat_max - b.lat_min) * (b.lng_max - b.lng_min) < 1.0) or \
            {"error": "the box does not overlap any mapped region"}
    if name == "restoration_sites":
        belt = args["belt"]
        return real_sites(belt=None if belt == "all" else belt, limit=max(1, min(20, int(args["limit"]))))
    if name == "live_alerts":
        return _live_alerts(args["status"])
    if name == "sentinel_check":
        return real_sentinel(args["belt"])
    return {"error": f"unknown tool {name}"}


def _tool_result(block) -> dict:
    try:
        content = json.dumps(run_tool(block.name, block.input), default=str)
        return {"type": "tool_result", "tool_use_id": block.id, "content": content[:60_000]}
    except HTTPException as exc:
        return {"type": "tool_result", "tool_use_id": block.id, "content": str(exc.detail), "is_error": True}
    except Exception as exc:                        # a tool bug must not end the conversation
        logger.exception("Assistant tool %s failed", block.name)
        return {"type": "tool_result", "tool_use_id": block.id, "content": f"tool failed: {type(exc).__name__}",
                "is_error": True}


# ── Conversation ─────────────────────────────────────────────────────────────

class Turn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=4000)


class ChatRequest(BaseModel):
    messages: List[Turn] = Field(..., min_length=1, max_length=20)


def _ask(turns: List[Turn]) -> dict:
    import anthropic
    client = anthropic.Anthropic()
    messages = [{"role": t.role, "content": t.content} for t in turns]
    calls = []
    for _ in range(MAX_TOOL_ROUNDS + 1):
        response = client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",                     # a policy decline re-runs on Anthropic's recommended model
            thinking={"type": "adaptive"},
            output_config={"effort": "medium"},
            cache_control={"type": "ephemeral"},     # system prompt + tools are identical on every call
            system=SYSTEM,
            tools=TOOLS,
            messages=messages,
        )
        if response.stop_reason == "refusal":
            return {"answer": "Sorry, I can't help with that request.", "tool_calls": calls, "model": response.model}
        tool_uses = [b for b in response.content if b.type == "tool_use"]
        if response.stop_reason != "tool_use" or not tool_uses:
            text = "".join(b.text for b in response.content if b.type == "text").strip()
            if response.stop_reason == "max_tokens":
                text += "\n\n(The answer was cut off; ask a narrower question.)"
            return {"answer": text or "(no answer)", "tool_calls": calls, "model": response.model}
        messages.append({"role": "assistant", "content": response.content})
        results = []
        for b in tool_uses:
            calls.append({"name": b.name, "input": b.input})
            results.append(_tool_result(b))
        messages.append({"role": "user", "content": results})    # all results in one message
    return {"answer": "I needed too many lookups for that question; please ask something narrower.",
            "tool_calls": calls, "model": MODEL}


@router.get("/status")
def assistant_status():
    return {"enabled": _enabled(), "model": MODEL if _enabled() else None, "max_per_hour": MAX_PER_HOUR}


@router.post("/chat")
async def assistant_chat(req: ChatRequest):
    if not _enabled():
        raise HTTPException(status_code=503, detail="The assistant is off: set ANTHROPIC_API_KEY in backend/.env")
    if req.messages[-1].role != "user":
        raise HTTPException(status_code=400, detail="The last message must be the user's question")
    now = time.time()
    while _recent and now - _recent[0] > 3600:
        _recent.popleft()
    if len(_recent) >= MAX_PER_HOUR:
        raise HTTPException(status_code=429, detail="Question limit reached for this hour; try again later")
    _recent.append(now)

    import anthropic
    try:
        return await asyncio.to_thread(_ask, req.messages)
    except anthropic.AuthenticationError:
        raise HTTPException(status_code=503, detail="The Anthropic API key was rejected")
    except anthropic.RateLimitError:
        raise HTTPException(status_code=429, detail="The Anthropic API is rate-limiting; try again shortly")
    except anthropic.APIStatusError as exc:
        raise HTTPException(status_code=502, detail=f"Anthropic API error {exc.status_code}")
    except anthropic.APIConnectionError:
        raise HTTPException(status_code=502, detail="Could not reach the Anthropic API")
