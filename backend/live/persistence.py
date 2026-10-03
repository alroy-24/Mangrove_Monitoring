"""
Saved state for real-data tracking, so a backend restart resumes where it
left off instead of wiping alerts and re-downloading the backfill. One file
per tracked region (live_state/<slug>.pkl).

The whole Session (detector baselines + tracks, source queue, track→alert map)
is pickled, with the SQLite high-water marks at that moment. Writes go to a
temp file then os.replace, so a crash mid-save never leaves a corrupt file.
The file is written and read only by this backend (local, trusted).
"""

import logging
import os
import pickle
from datetime import datetime, timezone
from pathlib import Path

logger = logging.getLogger("mangrove_api.live")

STATE_VERSION = 1


class StateFile:
    def __init__(self, path: Path):
        self.path = path

    def save(self, session, region_config: dict, ids: dict, was_running: bool) -> str:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        saved_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        snapshot = {
            "version": STATE_VERSION,
            "region_config": region_config,
            "session": session,
            "ids": ids,
            "was_running": was_running,
            "saved_at": saved_at,
        }
        tmp = self.path.with_suffix(".tmp")
        with open(tmp, "wb") as f:
            pickle.dump(snapshot, f, protocol=pickle.HIGHEST_PROTOCOL)
        os.replace(tmp, self.path)
        return saved_at

    def load(self, region_config: dict = None):
        """Snapshot dict, or None if missing, unreadable or for a different region
        (region_config=None skips the region check)."""
        if not self.path.exists():
            return None
        try:
            with open(self.path, "rb") as f:
                snapshot = pickle.load(f)
        except Exception:
            logger.exception("Saved live state unreadable; starting fresh")
            return None
        if snapshot.get("version") != STATE_VERSION or (
                region_config is not None and snapshot.get("region_config") != region_config):
            logger.info("Saved live state is for a different region/version; starting fresh")
            return None
        return snapshot

    def delete(self):
        self.path.unlink(missing_ok=True)
