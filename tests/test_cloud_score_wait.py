"""
Optical passes wait for their Cloud Score+ layer. Without it gee_source masks every pixel,
so the pass used to be recorded as 100% cloud and never retried (seen 2026-11-18: Mumbai's
clear 17 Nov pass was dropped that way).
"""

import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "mangrove_loss_prediction"))

from realtime.gee_source import CS_PLUS_MAX_WAIT_DAYS, EarthEngineSceneSource  # noqa: E402
from realtime.simulator import SENTINEL_1, SENTINEL_2  # noqa: E402

ready = EarthEngineSceneSource.ready_optical_dates
TODAY = date(2026, 11, 18)
D = lambda n: TODAY - timedelta(days=n)  # noqa: E731  (n days ago)


def test_waits_for_cloud_score_plus():
    s2 = [D(6), D(4), D(1)]
    assert ready(s2, {D(6), D(4)}, set(), TODAY) == [D(6), D(4)]


def test_later_optical_days_wait_behind_an_earlier_one():
    # D(3) has no Cloud Score+ yet: D(1) must not overtake it, even though its layer is out
    assert ready([D(5), D(3), D(1)], {D(5), D(1)}, set(), TODAY) == [D(5)]


def test_gives_up_waiting_after_max_days():
    old = D(CS_PLUS_MAX_WAIT_DAYS + 1)
    assert ready([old, D(1)], set(), set(), TODAY) == [old]


def test_seen_days_are_skipped_and_do_not_block():
    seen = {(D(2), SENTINEL_2), (D(2), SENTINEL_1)}
    assert ready([D(4), D(2), D(1)], {D(4), D(1)}, seen, TODAY) == [D(4), D(1)]


def test_nothing_new():
    assert ready([], set(), set(), TODAY) == []
