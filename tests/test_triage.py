"""
Automatic alert triage without Earth Engine: the classification rules, the date windows,
reading Earth Engine rows, and which alerts the service checks (and in what order).
"""

import asyncio
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "mangrove_loss_prediction"))
sys.path.insert(0, str(ROOT / "backend"))

from live import triage  # noqa: E402
from live.store import AlertStore  # noqa: E402
from live.triage import TriageService, classify, summarise, windows  # noqa: E402


def m(before=None, now=None, n_before=5, n_now=5, vh_before=None, vh_now=None, n_vh=3):
    return {"ndvi_before": before, "n_before": n_before if before is not None else 0,
            "ndvi_now": now, "n_now": n_now if now is not None else 0,
            "vh_before": vh_before, "vh_now": vh_now, "n_vh_before": n_vh, "n_vh_now": n_vh}


def test_classify_categories():
    # alert #4041 in the desk check: NDVI ~0.7 -> 0.2
    assert classify(m(0.69, 0.24)) == "canopy_drop"
    assert classify(m(0.60, 0.58)) == "no_change"
    assert classify(m(0.40, 0.62)) == "no_change"           # greener now (monsoon flush)
    assert classify(m(0.06, 0.05)) == "no_canopy_before"     # mudflat inside the 2020 map
    assert classify(m(0.69, 0.39)) == "unclear"              # partial drop, still fairly green
    assert classify(m(0.60, 0.45)) == "unclear"              # fell more than "stable" allows
    assert classify(m()) == "unclear"                        # no clear view before


def test_classify_needs_enough_clear_views():
    assert classify(m(0.69, 0.24, n_now=1)) == "unclear"     # one cloudy-edge view is not enough
    assert classify(m(0.69, 0.24, n_before=1)) == "unclear"


def test_radar_only_when_no_clear_optical_view_now():
    assert classify(m(0.6, vh_before=-13.0, vh_now=-19.0)) == "radar_low"
    assert classify(m(0.6, vh_before=-13.0, vh_now=-19.0, n_vh=1)) == "radar_low"   # one pass can raise priority
    assert classify(m(0.6, vh_before=-13.0, vh_now=-15.0)) == "unclear"
    assert classify(m(0.6, vh_before=-13.0, vh_now=-12.0)) == "radar_ok"            # back to its level before
    assert classify(m(0.6, vh_before=-13.0, vh_now=-14.0)) == "radar_ok"
    assert classify(m(0.6, vh_before=-13.0, vh_now=-12.0, n_vh=1)) == "unclear"     # ...but not lower it
    # a clear optical view wins over radar
    assert classify(m(0.6, 0.6, vh_before=-13.0, vh_now=-19.0)) == "no_change"


def test_kachchh_has_a_lower_canopy_floor():
    sparse = m(0.21, 0.20)
    assert classify(sparse) == "no_canopy_before"
    assert classify(sparse, "kachchh") == "unclear"
    assert classify(m(0.21, 0.30), "kachchh") == "no_change"
    assert classify(m(0.10, 0.10), "kachchh") == "no_canopy_before"


def test_windows():
    w = windows(date(2026, 8, 11), date(2026, 11, 19))
    assert w["before"] == (date(2026, 1, 1), date(2026, 6, 1))                 # that year's dry season
    assert w["now"] == (date(2026, 10, 20), date(2026, 11, 20))
    assert w["radar_before"] == (date(2026, 7, 6), date(2026, 8, 11))
    early = windows(date(2027, 3, 1), date(2027, 3, 20))
    assert early["before"] == (date(2026, 11, 1), date(2027, 3, 1))           # 120 days before
    assert early["now"][0] == date(2027, 3, 1)                                 # nothing from before detection


def test_summarise_picks_one_orbit_and_one_value_per_day():
    raw = {
        "before": [["2026-02-01", 0.6], ["2026-02-01", 0.8], ["2026-03-01", 0.5]],
        "now": [["2026-11-10", 0.2]],
        "radar_before": [["2026-07-01", -13.0, "DESCENDING"], ["2026-07-02", -10.0, "ASCENDING"],
                         ["2026-07-13", -13.4, "DESCENDING"]],
        "radar_now": [["2026-11-01", -19.0, "DESCENDING"], ["2026-11-02", -9.0, "ASCENDING"]],
    }
    s = summarise(raw)
    assert s["n_before"] == 2 and s["ndvi_before"] == 0.6      # days 0.7 and 0.5 -> median 0.6
    assert s["orbit"] == "DESCENDING" and s["n_vh_before"] == 2 and s["vh_now"] == -19.0
    assert summarise(raw, "ASCENDING")["orbit"] == "ASCENDING"  # the tracker's orbit when it has data
    assert summarise({})["orbit"] is None


def _alert(store, status, region="mumbai_thane_creeks", source="earth_engine"):
    a = store.create_alert(source=source, region=region, status="pending", detected_by="Sentinel-1",
                           lat=19.0, lng=72.9, lat_min=18.99, lat_max=19.01, lng_min=72.89, lng_max=72.91,
                           area_ha=0.7, n_pixels=8, mean_drop=0.3, observations=2, confidence=0.6,
                           first_detected="2026-08-11", last_seen="2026-08-23")
    return store.update_alert(a["id"], status=status)


def test_due_order_and_refresh(tmp_path):
    store = AlertStore(tmp_path / "a.db")
    old = _alert(store, "confirmed")
    new = _alert(store, "confirmed")
    rev = _alert(store, "false_alarm")
    _alert(store, "pending")
    _alert(store, "expired")
    _alert(store, "confirmed", region=None, source="simulation")
    svc = TriageService(tmp_path / "triage.json", "proj", store)
    assert [a["id"] for a in svc.due(date(2026, 11, 19))] == [new["id"], old["id"], rev["id"]]

    svc._results = {old["id"]: {"checked": "2026-11-10"}, rev["id"]: {"checked": "2026-10-01"},
                    new["id"]: {"checked": "2026-11-18"}}
    # open alerts are re-measured after a week; reviewed ones keep their result
    assert [a["id"] for a in svc.due(date(2026, 11, 19))] == [old["id"]]
    assert svc.due(date(2026, 11, 16)) == []


def test_run_once_saves_publishes_and_stops_on_repeated_errors(tmp_path, monkeypatch):
    store = AlertStore(tmp_path / "a.db")
    ids = [_alert(store, "confirmed")["id"] for _ in range(5)]
    events = []
    svc = TriageService(tmp_path / "triage.json", "proj", store, publish=lambda e, d: events.append(e),
                        annotate=lambda a: {**a, "annotated": True})

    measured = m(0.69, 0.24)

    def fake_assess(alert, today=None):
        return {"category": "canopy_drop", "checked": "2026-11-19", "region": alert["region"], **measured,
                "raw": {"before": []}}
    monkeypatch.setattr(svc, "assess", fake_assess)
    asyncio.run(svc.run_once(date(2026, 11, 19)))
    assert events.count("alert") == 5 and events[-1] == "triage"
    assert svc.get(ids[0]) == {"category": "canopy_drop", "checked": "2026-11-19", "region": "mumbai_thane_creeks",
                               **measured}

    reloaded = TriageService(tmp_path / "triage.json", "proj", store)    # saved to disk, raw rows kept there
    assert reloaded.get(ids[0])["category"] == "canopy_drop" and reloaded._results[ids[0]]["raw"] == {"before": []}
    assert reloaded.due(date(2026, 11, 19)) == []

    # Earth Engine down: give up after a few failures instead of trying every alert
    broken = TriageService(tmp_path / "t2.json", "proj", store)
    calls = []

    def failing(alert, today=None):
        calls.append(alert["id"])
        raise RuntimeError("EE unreachable")
    monkeypatch.setattr(broken, "assess", failing)
    asyncio.run(broken.run_once(date(2026, 11, 19)))
    assert len(calls) == triage.MAX_CONSECUTIVE_ERRORS
    assert broken.status()["last_error"] == "RuntimeError" and not broken.status()["running"]


def test_categories_follow_the_current_rules_on_load(tmp_path, monkeypatch):
    import json
    store = AlertStore(tmp_path / "a.db")
    a = _alert(store, "confirmed")
    path = tmp_path / "triage.json"
    path.write_text(json.dumps({str(a["id"]): {"category": "unclear", "checked": "2026-11-19", **m(0.6, 0.6)}}))
    svc = TriageService(path, "proj", store)
    assert svc.get(a["id"])["category"] == "no_change" and svc.get(a["id"])["region"] == "mumbai_thane_creeks"
    assert json.loads(path.read_text())[str(a["id"])]["category"] == "no_change"     # saved back
    monkeypatch.setitem(triage.THRESHOLDS, "default", {"canopy": 0.7, "bare": 0.75, "green": 0.8})
    assert TriageService(path, "proj", store).get(a["id"])["category"] == "no_canopy_before"


def test_unavailable_without_earth_engine(tmp_path):
    svc = TriageService(tmp_path / "triage.json", None, AlertStore(tmp_path / "a.db"))
    assert not svc.available and svc.get(1) is None and svc.status()["checked"] == 0
