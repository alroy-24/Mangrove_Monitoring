"""
SQLite persistence for satellite passes and loss alerts.

Alert lifecycle:
    pending ──(seen again on a later pass)──► confirmed ──(field review)──► verified | false_alarm
       │
       └──(visible but not re-detected)──► expired
"""

import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path

ALERT_STATUSES = ("pending", "confirmed", "verified", "false_alarm", "expired")

_SCHEMA = """
CREATE TABLE IF NOT EXISTS scenes (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    source       TEXT NOT NULL,
    region       TEXT,
    sensor       TEXT NOT NULL,
    acquired     TEXT NOT NULL,
    cloud_pct    REAL NOT NULL,
    usable       INTEGER NOT NULL,
    new_alerts   INTEGER NOT NULL DEFAULT 0,
    confirmed    INTEGER NOT NULL DEFAULT 0,
    processed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS alerts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    source         TEXT NOT NULL,
    region         TEXT,
    status         TEXT NOT NULL,
    detected_by    TEXT NOT NULL,
    confirmed_by   TEXT,
    lat            REAL NOT NULL,
    lng            REAL NOT NULL,
    lat_min        REAL NOT NULL,
    lat_max        REAL NOT NULL,
    lng_min        REAL NOT NULL,
    lng_max        REAL NOT NULL,
    area_ha        REAL NOT NULL,
    n_pixels       INTEGER NOT NULL,
    mean_drop      REAL NOT NULL,
    observations   INTEGER NOT NULL,
    confidence     REAL NOT NULL,
    first_detected TEXT NOT NULL,
    last_seen      TEXT NOT NULL,
    confirmed_at   TEXT,
    reviewed_at    TEXT,
    review_note    TEXT,
    created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);
CREATE TABLE IF NOT EXISTS watch_zones (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    name                TEXT NOT NULL,
    lat_min             REAL NOT NULL,
    lat_max             REAL NOT NULL,
    lng_min             REAL NOT NULL,
    lng_max             REAL NOT NULL,
    link_token          TEXT NOT NULL UNIQUE,
    telegram_chat_id    INTEGER,
    telegram_chat_title TEXT,
    notified_count      INTEGER NOT NULL DEFAULT 0,
    language            TEXT NOT NULL DEFAULT 'en',
    last_notified       TEXT,
    last_error          TEXT,
    created_at          TEXT NOT NULL
);
"""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class AlertStore:
    def __init__(self, db_path: Path, legacy_region: str = None):
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(_SCHEMA)
            # Migrations for databases created by earlier versions
            cols = {r[1] for r in self._conn.execute("PRAGMA table_info(watch_zones)")}
            if "language" not in cols:
                self._conn.execute("ALTER TABLE watch_zones ADD COLUMN language TEXT NOT NULL DEFAULT 'en'")
                self._conn.commit()
            for table in ("alerts", "scenes"):
                # Real-data rows from before multi-region tracking all came from one region
                if "region" not in {r[1] for r in self._conn.execute(f"PRAGMA table_info({table})")}:
                    self._conn.execute(f"ALTER TABLE {table} ADD COLUMN region TEXT")
                    self._conn.execute(f"UPDATE {table} SET region = ? WHERE source = 'earth_engine'",
                                       (legacy_region,))
                    self._conn.commit()

    # ── Scenes ───────────────────────────────────────────────────────────────

    def add_scene(self, **fields) -> dict:
        fields["processed_at"] = _now()
        return self._insert("scenes", fields)

    def list_scenes(self, source: str, limit: int = 50, region: str = None) -> list:
        where, params = _where(source, region)
        return self._query(f"SELECT * FROM scenes {where} ORDER BY acquired DESC, id DESC LIMIT ?",
                           (*params, limit))

    # ── Alerts ───────────────────────────────────────────────────────────────

    def create_alert(self, **fields) -> dict:
        fields["created_at"] = _now()
        return self._insert("alerts", fields)

    def update_alert(self, alert_id: int, **fields) -> dict:
        cols = ", ".join(f"{k} = ?" for k in fields)
        with self._lock:
            self._conn.execute(f"UPDATE alerts SET {cols} WHERE id = ?", (*fields.values(), alert_id))
            self._conn.commit()
        return self.get_alert(alert_id)

    def get_alert(self, alert_id: int):
        rows = self._query("SELECT * FROM alerts WHERE id = ?", (alert_id,))
        return rows[0] if rows else None

    def list_alerts(self, source: str, status: str = None, limit: int = 200, region: str = None,
                    active: bool = False) -> list:
        """active: leave out expired alerts (most rows once tracking has run a while)."""
        where, params = _where(source, region)
        if status:
            where, params = where + " AND status = ?", (*params, status)
        if active:
            where += " AND status != 'expired'"
        return self._query(f"SELECT * FROM alerts {where} ORDER BY last_seen DESC, id DESC LIMIT ?",
                           (*params, limit))

    def status_counts(self, source: str, region: str = None) -> dict:
        where, params = _where(source, region)
        rows = self._query(f"SELECT status, COUNT(*) AS n FROM alerts {where} GROUP BY status", params)
        counts = {s: 0 for s in ALERT_STATUSES}
        counts.update({r["status"]: r["n"] for r in rows})
        return counts

    def counts_by_region(self, source: str) -> dict:
        """{region: {status: n}} in one query (for the per-region status table)."""
        out: dict = {}
        for r in self._query("SELECT region, status, COUNT(*) AS n FROM alerts WHERE source = ? "
                             "GROUP BY region, status", (source,)):
            out.setdefault(r["region"], {s: 0 for s in ALERT_STATUSES})[r["status"]] = r["n"]
        return out

    # ── Watch zones (kept across resets and restarts) ────────────────────────

    def create_zone(self, **fields) -> dict:
        fields["created_at"] = _now()
        return self._insert("watch_zones", fields)

    def list_zones(self) -> list:
        return self._query("SELECT * FROM watch_zones ORDER BY id")

    def get_zone(self, zone_id: int):
        rows = self._query("SELECT * FROM watch_zones WHERE id = ?", (zone_id,))
        return rows[0] if rows else None

    def zone_by_token(self, token: str):
        rows = self._query("SELECT * FROM watch_zones WHERE link_token = ?", (token,))
        return rows[0] if rows else None

    def update_zone(self, zone_id: int, **fields) -> dict:
        cols = ", ".join(f"{k} = ?" for k in fields)
        with self._lock:
            self._conn.execute(f"UPDATE watch_zones SET {cols} WHERE id = ?", (*fields.values(), zone_id))
            self._conn.commit()
        return self.get_zone(zone_id)

    def record_zone_notification(self, zone_id: int, error: str = None):
        with self._lock:
            if error:
                self._conn.execute("UPDATE watch_zones SET last_error = ? WHERE id = ?", (error, zone_id))
            else:
                self._conn.execute("UPDATE watch_zones SET notified_count = notified_count + 1, "
                                   "last_notified = ?, last_error = NULL WHERE id = ?", (_now(), zone_id))
            self._conn.commit()

    def delete_zone(self, zone_id: int) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM watch_zones WHERE id = ?", (zone_id,))
            self._conn.commit()
        return cur.rowcount > 0

    def zones_overlapping(self, lat_min, lat_max, lng_min, lng_max) -> list:
        return self._query(
            "SELECT * FROM watch_zones WHERE lat_min <= ? AND lat_max >= ? AND lng_min <= ? AND lng_max >= ?",
            (lat_max, lat_min, lng_max, lng_min))

    def max_ids(self, source: str, region: str = None) -> dict:
        where, params = _where(source, region)
        a = self._query(f"SELECT COALESCE(MAX(id), 0) AS m FROM alerts {where}", params)[0]["m"]
        s = self._query(f"SELECT COALESCE(MAX(id), 0) AS m FROM scenes {where}", params)[0]["m"]
        return {"alert": a, "scene": s}

    def truncate_after(self, source: str, ids: dict, region: str = None):
        """Drop rows newer than a saved snapshot; their passes are re-processed on resume.
        Ids are global, so with a region only that region's newer rows go."""
        where, params = _where(source, region)
        with self._lock:
            self._conn.execute(f"DELETE FROM alerts {where} AND id > ?", (*params, ids["alert"]))
            self._conn.execute(f"DELETE FROM scenes {where} AND id > ?", (*params, ids["scene"]))
            self._conn.commit()

    def clear(self, source: str = None, region: str = None):
        """Delete one source's rows (optionally one region's), or everything when source is None."""
        where, params = _where(source, region) if source else ("", ())
        with self._lock:
            self._conn.execute(f"DELETE FROM alerts {where}", params)
            self._conn.execute(f"DELETE FROM scenes {where}", params)
            self._conn.commit()

    # ── Helpers ──────────────────────────────────────────────────────────────

    def _insert(self, table: str, fields: dict) -> dict:
        cols = ", ".join(fields)
        marks = ", ".join("?" for _ in fields)
        with self._lock:
            cur = self._conn.execute(f"INSERT INTO {table} ({cols}) VALUES ({marks})", tuple(fields.values()))
            self._conn.commit()
            row_id = cur.lastrowid
        return self._query(f"SELECT * FROM {table} WHERE id = ?", (row_id,))[0]

    def _query(self, sql: str, params: tuple = ()) -> list:
        with self._lock:
            return [dict(r) for r in self._conn.execute(sql, params).fetchall()]


def _where(source: str, region: str = None):
    if region:
        return "WHERE source = ? AND region = ?", (source, region)
    return "WHERE source = ?", (source,)
