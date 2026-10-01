"""
Fast checks of the real-data pipeline and API helpers. No Earth Engine, no downloaded
data needed:  python -m pytest tests
"""

import sys
from itertools import combinations
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "mangrove_loss_prediction"))
sys.path.insert(0, str(ROOT / "backend"))

import config  # noqa: E402
import regions  # noqa: E402
from historical import model, outputs  # noqa: E402
from realtime.grid import AnalysisGrid  # noqa: E402


# ── Regions ──────────────────────────────────────────────────────────────────

def test_tiles_do_not_overlap_so_areas_add_up():
    for a, b in combinations(regions.TILES, 2):
        lat = a["lat_bounds"][0] < b["lat_bounds"][1] and b["lat_bounds"][0] < a["lat_bounds"][1]
        lng = a["lng_bounds"][0] < b["lng_bounds"][1] and b["lng_bounds"][0] < a["lng_bounds"][1]
        assert not (lat and lng), f"{a['slug']} overlaps {b['slug']}"


def test_tiles_are_small_enough_for_a_laptop():
    for t in regions.TILES:
        g = AnalysisGrid.from_resolution(t["lat_bounds"], t["lng_bounds"], t["resolution_m"])
        assert g.h * g.w <= 7_000_000, t["slug"]
        assert t["belt"] in regions.BELT_BY_KEY


def test_default_live_region_is_unchanged():
    # The saved tracker state is only restored when this dict is identical.
    assert regions.live_region(regions.DEFAULT_TILE) == {
        "name": "Mumbai–Thane creeks", "lat_bounds": (18.85, 19.50),
        "lng_bounds": (72.75, 73.10), "resolution_m": 30}
    assert config.LIVE_REGION == regions.live_region(regions.DEFAULT_TILE)


# ── Model helpers ────────────────────────────────────────────────────────────

def test_prior_correction_matches_logit_shift():
    p, r = np.array([0.1, 0.5, 0.9]), 0.05
    corrected = model.correct_prior(p, r)
    logit = lambda x: np.log(x / (1 - x))  # noqa: E731
    np.testing.assert_allclose(logit(corrected), logit(p) + np.log(r))


def test_weighted_score_equals_unsampled_score():
    rng = np.random.default_rng(0)
    y = (rng.random(20_000) < 0.03).astype(np.int8)
    s = y * 0.3 + rng.random(len(y))
    full = model.score(y, s, 0.09)
    keep = (y == 1) | (rng.random(len(y)) < 0.2)
    w = np.where(y[keep] == 1, 1.0, 1 / 0.2).astype(np.float32)
    sub = model.score(y[keep], s[keep], 0.09, w)
    assert abs(full["roc_auc"] - sub["roc_auc"]) < 0.02
    assert abs(full["loss_caught_top10pct"] - sub["loss_caught_top10pct"]) < 0.05


def test_classify_thresholds():
    risk = np.array([[0.0, 0.009, 0.01, 0.05, 0.2]])
    mangrove = np.array([[False, True, True, True, True]])
    assert model.classify(risk, mangrove).tolist() == [[-1, 0, 1, 2, 2]]


# ── Outputs ──────────────────────────────────────────────────────────────────

def test_max_pool_keeps_the_highest_class():
    a = np.zeros((10, 10), np.int8)
    a[9, 9] = 3
    lo = outputs._max_pool(a, 8)
    assert lo.shape == (2, 2) and lo[1, 1] == 3 and lo[0, 0] == 0


def test_history_bits_roundtrip(tmp_path):
    maps = {y: np.zeros((4, 4), np.uint8) for y in outputs.GMW_YEARS}
    maps[1996][1, 2] = 1
    maps[2020][1, 2] = 1
    maps[2010][3, 3] = 1
    outputs.save_history_bits(tmp_path, maps)
    idx, bits = np.load(tmp_path / "hist_idx.npy"), np.load(tmp_path / "hist_bits.npy")
    got = {int(i): [y for k, y in enumerate(outputs.GMW_YEARS) if b >> k & 1] for i, b in zip(idx, bits)}
    assert got == {6: [1996, 2020], 15: [2010]}


# ── API helpers ──────────────────────────────────────────────────────────────

def test_tile_box_lookup_finds_pixels_inside_only():
    import historical_routes as hr
    row = {"slug": "t", "lat_bounds": [10.0, 11.0], "lng_bounds": [80.0, 81.0], "grid_shape": [100, 100],
           "pixel_area_ha": 1.0, "name": "t"}
    tile = hr.Tile("b", row)
    idx = np.array([0, 5 * 100 + 5, 5 * 100 + 50, 60 * 100 + 5], np.int32)     # sorted flat indices
    hr._arr_cache.clear()
    tile.a = lambda name: idx                                                   # stand-in for the .npy file
    box = tile.box(lat_min=10.9, lat_max=11.0, lng_min=80.0, lng_max=80.1)       # top-left 10×10 pixels
    assert tile.in_box("px_idx", box).tolist() == [0, 1]


@pytest.mark.parametrize("lang,needle", [("en", "Mangrove loss confirmed"), ("mr", "कांदळवन"), ("hi", "मैंग्रोव")])
def test_telegram_messages_in_each_language(lang, needle):
    from live import messages
    zone = {"name": "Creek <A>", "language": lang}
    alert = {"id": 7, "source": "earth_engine", "lat": 19.2, "lng": 73.0, "area_ha": 0.81, "confidence": 0.9,
             "first_detected": "2026-07-08", "detected_by": "Sentinel-1", "confirmed_at": "2026-07-20",
             "confirmed_by": "Sentinel-1", "in_mapped_mangrove": True,
             "model_risk": {"mangrove_px": 11, "mean_risk": 0.03, "zone": "medium"}}
    text = messages.alert_message(zone, alert)
    assert needle in text
    assert "Creek &lt;A&gt;" in text          # zone names are HTML-escaped for Telegram
    assert "IA" in text and "3.0%" in text     # CRZ-IA note and the model risk line


def test_zone_language_migration(tmp_path):
    import sqlite3
    from live.store import AlertStore
    db = tmp_path / "old.db"
    con = sqlite3.connect(db)          # a watch_zones table from before the language column
    con.execute("CREATE TABLE watch_zones (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, "
                "lat_min REAL NOT NULL, lat_max REAL NOT NULL, lng_min REAL NOT NULL, lng_max REAL NOT NULL, "
                "link_token TEXT NOT NULL UNIQUE, telegram_chat_id INTEGER, telegram_chat_title TEXT, "
                "notified_count INTEGER NOT NULL DEFAULT 0, last_notified TEXT, last_error TEXT, created_at TEXT NOT NULL)")
    con.execute("INSERT INTO watch_zones (name, lat_min, lat_max, lng_min, lng_max, link_token, created_at) "
                "VALUES ('z', 1, 2, 3, 4, 'tok', 'now')")
    con.commit()
    con.close()
    store = AlertStore(db)
    assert store.list_zones()[0]["language"] == "en"


# ── Drift ────────────────────────────────────────────────────────────────────

def test_psi_is_zero_for_same_distribution_and_large_for_a_shift():
    from historical import drift
    rng = np.random.default_rng(0)
    ref = rng.normal(size=50_000)
    w = np.ones_like(ref)
    assert drift.psi(ref, w, rng.normal(size=50_000)) < 0.01
    assert drift.band(drift.psi(ref, w, rng.normal(0.4, 1, 50_000))) == "moderate"
    assert drift.band(drift.psi(ref, w, rng.normal(1.5, 1, 50_000))) == "large"


def test_psi_undoes_sampling_weights():
    """Stable pixels are subsampled for training; weighting them back must recover the population."""
    from historical import drift
    rng = np.random.default_rng(1)
    pop = np.concatenate([rng.normal(0, 1, 90_000), rng.normal(3, 1, 10_000)])   # 90% stable, 10% lost
    keep = np.concatenate([rng.random(90_000) < 0.1, np.ones(10_000, bool)])      # keep 10% of stable
    w = np.where(np.arange(len(pop)) < 90_000, 10.0, 1.0)[keep]
    assert drift.psi(pop[keep], w, pop) < 0.01
    assert drift.psi(pop[keep], np.ones(keep.sum()), pop) > 0.25


def test_psi_handles_ties_without_empty_bins():
    from historical import drift
    ref = np.r_[np.zeros(8_000), np.linspace(0, 1, 2_000)]      # mostly zeros, like loss density
    assert len(drift.bin_edges(ref, np.ones_like(ref))) < 9
    assert np.isfinite(drift.psi(ref, np.ones_like(ref), ref[::-1]))


# ── Maps after 2020 (GMW 2020 minus Sentinel-2 loss) ─────────────────────────

def _s2_fixture():
    """Four GMW-2020 mangrove pixels: lost 2022 (confirmed), bare in 2026 only (provisional), bare
    in 2024 only (one-year dip, never confirmed), never bare."""
    from historical import recent
    gmw = {2020: np.array([[1, 1, 1, 1, 0]], np.uint8)}
    years = range(2020, 2027)
    low = {y: np.zeros(4, bool) for y in years}
    for y in (2022, 2023, 2024, 2025, 2026):
        low[y][0] = True
    low[2026][1] = True
    low[2024][2] = True
    fl = np.zeros(4, np.int16)
    for y in range(2021, 2026):
        fl[(fl == 0) & low[y] & low[y + 1]] = y
    return recent, gmw, {"idx": np.arange(4, dtype=np.int32), "low": low, "first_lost": fl}


def test_recent_maps_track_confirmed_loss_and_flag_2026_as_provisional():
    recent, gmw, s = _s2_fixture()
    assert s["first_lost"].tolist() == [2022, 0, 0, 0]
    m = recent.state_maps(gmw, s)
    assert sorted(m) == list(range(2021, 2027))
    assert m[2021][0].tolist() == [1, 1, 1, 1, 0]
    assert m[2022][0].tolist() == [0, 1, 1, 1, 0]
    assert m[2025][0].tolist() == [0, 1, 1, 1, 0]          # the 2024 dip never confirmed
    assert m[2026][0].tolist() == [0, 0, 1, 1, 0]          # provisional 2026 loss included
    assert recent.year_source(2020) == recent.SOURCE_GMW and "provisional" in recent.year_source(2026)


def test_known_maps_use_only_what_was_known_that_year():
    """A forecast made in 2022 must not see that pixel 0's 2022 loss was confirmed by the 2023 image."""
    recent, gmw, s = _s2_fixture()
    m22 = recent.known_maps(gmw, s, 2022)
    assert sorted(m22) == [2020, 2021, 2022]
    assert m22[2021][0].tolist() == [1, 1, 1, 1, 0]
    assert m22[2022][0].tolist() == [0, 1, 1, 1, 0]        # bare in 2022 itself: visible in 2022
    m24 = recent.known_maps(gmw, s, 2024)
    assert m24[2024][0].tolist() == [0, 1, 0, 1, 0]        # 2024's own bare pixels count as gone in 2024
    m21 = recent.known_maps(gmw, s, 2021)
    assert m21[2021][0].tolist() == [1, 1, 1, 1, 0]


def test_history_bits_hold_more_than_16_years(tmp_path):
    years = list(range(2000, 2020))
    maps = {y: np.zeros((1, 2), np.uint8) for y in years}
    maps[2019][0, 1] = 1
    outputs.save_history_bits(tmp_path, maps)
    bits = np.load(tmp_path / "hist_bits.npy")
    assert [y for k, y in enumerate(years) if int(bits[0]) >> k & 1] == [2019]
