"""
One catch-up run of real-data tracking, for a scheduler instead of an always-on server.
.github/workflows/live-tracker.yml runs it every 6 h on GitHub Actions (DEPLOY.md §6).

    cd backend && python track_once.py [--allow-fresh] [--triage-minutes N]

1. Checks that every tracked region has readable saved state (backend/data/live_state). If one
   doesn't, the run stops before touching anything: starting that region afresh deletes its
   alerts and re-runs the 120-day backfill, which re-sends old confirmations to Telegram.
   --allow-fresh starts such regions anyway (e.g. after adding one to LIVE_REGIONS).
2. Binds Telegram chats that pressed Start on a watch-zone link since the last run.
3. Processes the satellite passes that arrived since the last run, oldest first, sends the
   watch-zone messages for new confirmations and saves each region's state.
4. Runs the automatic check of confirmed alerts (triage) for up to --triage-minutes, then waits
   until every Telegram message has gone out.

Exit code 0: done, including when some regions' Earth Engine requests failed (their passes stay
queued for the next run and are reported as warnings). 1: refused to start, or nothing could be
tracked. After a good restore it writes backend/data/.restored, so the workflow knows the state
is consistent and worth uploading even if a later step fails.
Logs name regions, alert ids and counts only: on a public repository the workflow logs are public.
"""

import argparse
import asyncio
import logging
import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BACKEND_DIR / "data"
RESTORED_MARK = DATA_DIR / ".restored"

logger = logging.getLogger("mangrove_api.run_once")


def _note(kind: str, msg: str):
    """A GitHub Actions annotation (shown on the run's summary page), or a plain line elsewhere."""
    if os.getenv("GITHUB_ACTIONS") == "true":
        print(f"::{kind}::{msg}", flush=True)
    else:
        print(f"{kind.upper()}: {msg}", flush=True)


def unusable_regions(state_dir: Path, slugs: list) -> list:
    """Regions whose saved state is missing, unreadable or for a different region definition."""
    import regions
    from live.persistence import StateFile
    return [s for s in slugs if StateFile(state_dir / f"{s}.pkl").load(regions.live_region(s)) is None]


async def link_chats(zones) -> int:
    """Bind chats that pressed Start since the last run. Reads every pending update (Telegram keeps
    them for 24 h); the last, empty read confirms them, so the next run doesn't see them again."""
    await asyncio.to_thread(zones.bot.connect)
    linked = 0
    while True:
        before = zones.bot._offset
        for token, chat_id, title in await asyncio.to_thread(zones.bot.poll_starts, 0):
            linked += zones._link(token, chat_id, title)
        if zones.bot._offset == before:
            return linked


async def track(mon) -> None:
    """Process every queued pass in every region, then stop (state is saved on the way out)."""
    mon.stop_when_caught_up = True
    mon.start()
    while mon._task is not None and not mon._task.done():
        await mon._task


def _counts(mon) -> dict:
    """Per region: passes processed, alerts that reached confirmation, date of the newest pass."""
    return {r["slug"]: (r["passes_processed"],
                        sum(r["counts"].get(k, 0) for k in ("confirmed", "verified", "false_alarm")),
                        r["data_date"])
            for r in mon.status()["regions"]}


async def run(mon, zones, triage, *, allow_fresh: bool = False, triage_minutes: float = 30) -> int:
    from live.monitor import EARTH_ENGINE

    if mon.mode != EARTH_ENGINE:
        _note("error", "Real-data tracking is not configured: set EE_PROJECT and LIVE_SOURCE=earth_engine")
        return 1
    fresh = [s for s in mon.region_slugs if s not in mon._ee_sessions]
    if fresh and not allow_fresh:
        _note("error", f"No saved state for {', '.join(fresh)}; refusing to start them afresh (--allow-fresh)")
        return 1
    RESTORED_MARK.parent.mkdir(parents=True, exist_ok=True)
    RESTORED_MARK.write_text("ok\n")
    if fresh:
        _note("warning", f"Starting {', '.join(fresh)} afresh: 120-day backfill, old confirmations will be sent")

    if zones.bot.configured:
        try:
            linked = await link_chats(zones)
            if linked:
                logger.info("Linked %d watch zone(s) to Telegram chats", linked)
        except Exception as exc:          # TelegramError text never contains the token
            _note("warning", f"Telegram linking failed: {exc}")
    else:
        _note("warning", "TELEGRAM_BOT_TOKEN is not set: no watch-zone messages will be sent")

    before = _counts(mon)
    await track(mon)
    after = _counts(mon)

    for slug, (passes, closed, data_date) in after.items():
        p0, c0, _ = before.get(slug, (0, 0, None))
        logger.info("%-22s %3d new passes, %d new confirmations (data to %s)",
                    slug, passes - p0, closed - c0, data_date)
    for slug, err in mon._region_errors.items():
        _note("warning", f"{slug}: {err} (its passes stay queued for the next run)")

    if triage is not None and triage.available:
        try:
            await asyncio.wait_for(triage.run_once(), timeout=triage_minutes * 60)
        except asyncio.TimeoutError:
            logger.info("Triage time budget used up; the rest is checked in the next run")
        except Exception as exc:
            _note("warning", f"Alert triage failed: {type(exc).__name__}: {exc}")

    # Watch-zone messages go out from worker threads: wait for all of them before exiting
    await asyncio.get_running_loop().shutdown_default_executor()
    failed = [z["id"] for z in zones.store.list_zones() if z.get("last_error")]
    if failed:
        _note("warning", f"Telegram delivery failed for watch zone(s) {failed}; see the zone list on the Live page")

    if mon.last_error:
        _note("error", f"Tracking failed: {mon.last_error}")
        return 1
    if mon.region_slugs and set(mon._region_errors) >= set(mon.region_slugs):
        _note("error", "Every region failed; check the Earth Engine key and quota")
        return 1
    return 0


def main(argv=None) -> int:
    """Run from backend/track_once.py, which sets up the import path, backend/.env and logging first."""
    ap = argparse.ArgumentParser(description="One catch-up run of real-data tracking (see live/run_once.py).")
    ap.add_argument("--allow-fresh", action="store_true",
                    help="start regions without saved state from scratch (re-sends old confirmations)")
    ap.add_argument("--triage-minutes", type=float, default=30, help="time budget for the alert triage")
    args = ap.parse_args(argv)

    import config
    from live import routes

    RESTORED_MARK.unlink(missing_ok=True)
    if not (DATA_DIR / "live_alerts.db").exists() and not args.allow_fresh:
        _note("error", f"{DATA_DIR / 'live_alerts.db'} is missing; refusing to start afresh (--allow-fresh)")
        return 1
    # Checked before the monitor is built: building it deletes the alerts of regions without state
    bad = unusable_regions(routes.STATE_DIR, list(config.LIVE_REGIONS))
    if bad and not args.allow_fresh:
        _note("error", f"No usable saved state for {', '.join(bad)}; refusing to start them afresh (--allow-fresh)")
        return 1

    async def go():
        mon = routes.get_monitor()
        return await run(mon, routes._zones, routes._triage,
                         allow_fresh=args.allow_fresh, triage_minutes=args.triage_minutes)

    return asyncio.run(go())
