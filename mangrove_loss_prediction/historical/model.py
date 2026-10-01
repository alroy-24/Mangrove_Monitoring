"""
Real mangrove-loss risk model, one per belt (regions.py), from Global Mangrove
Watch v3 history at 30 m.

Question: a pixel is mangrove in GMW year t. Will it be lost by t+1 and still
be gone at the map after that (so one-year flicker doesn't count)?

  train  2007->08, 08->09, 09->10, 15->16, 16->17, 17->18   (one-year steps only)
  test   2018->19  (persistence checked against 2020)
  final  refit on all of the above; forecast 2020->21 (kept to validate against Sentinel-2), the
         same model on inputs refreshed with Sentinel-2 in 2021-2024 (backtests), and the current
         forecast 2026->27 from GMW 2020 updated with Sentinel-2 loss (recent.py)

Evaluation, all on the belt's tiles pooled:
  - models vs single-rule baselines on the held-out year
  - unseen area: leave one tile out, train on the rest, test on its held-out year
  - validation schemes: random k-fold vs spatial-block k-fold vs the held-out year,
    to show how much random CV flatters a spatial model
  - calibration of the forecast probabilities on the held-out year
  - leave-one-period-out backtests of total loss, which give the forecast a range

Training keeps every loss pixel and a random share of stable ones (neg_rate,
<= 10%, lower on big belts); probabilities are corrected back to the true base
rate and every metric weights sampled pixels by 1 / neg_rate.

    python -m historical.run [--belts konkan,...]
"""

import json
import os
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.model_selection import GroupKFold, KFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

import regions
from . import outputs, recent
from .features import FEATURE_LABELS, FEATURES, features_at, load_layers
from .gmw import GMW_YEARS, change_table, load_gmw, region_grid
from .store import CACHE_DIR, TileStore

# (year t, year t+1, map used to check the loss persisted)
TRAIN_PERIODS = [(2007, 2008, 2009), (2008, 2009, 2010), (2009, 2010, 2015),
                 (2015, 2016, 2017), (2016, 2017, 2018), (2017, 2018, 2019)]
TEST_PERIOD   = (2018, 2019, 2020)
LABELLED      = TRAIN_PERIODS + [TEST_PERIOD]
FORECAST_FROM = 2020                       # last GMW map: the forecast validated against Sentinel-2
REFRESH_YEARS = [2021, 2022, 2023, 2024]   # forecasts re-made on Sentinel-2-refreshed inputs (backtests)
CURRENT_FROM  = 2026                       # the forecast the site shows

# Risk classes on the (prior-corrected) annual loss probability
RISK_CLASSES = {"low": 0.0, "medium": 0.01, "high": 0.05}
CALIBRATION_BINS = [0, 0.0025, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 1.0]

MAX_NEG_RATE = 0.10
NEG_CAP      = 400_000     # stable pixel-years kept for training per belt
TEST_NEG_CAP = 250_000     # stable test pixels kept for the cross-belt experiments
BLOCK_DEG    = 0.05        # spatial-CV block, ~5 km
SEED         = 42
N_JOBS       = max(1, (os.cpu_count() or 2) - 1)

OUT_DIR     = Path(__file__).resolve().parent.parent / "outputs" / "real"
SAMPLES_DIR = CACHE_DIR / "_samples"

# Distances are heavy-tailed; the linear model sees log(1 + d).
_LOG_COLS = [i for i, f in enumerate(FEATURES) if f.startswith("dist_")]


# ── Samples ──────────────────────────────────────────────────────────────────

@dataclass
class Samples:
    X: np.ndarray          # float32 [n, F]
    y: np.ndarray          # int8, 1 = lost
    w: np.ndarray          # float32, 1 for kept-in-full pixels, 1/neg_rate for sampled stable ones
    tile: np.ndarray       # int16 tile index within the belt
    period: np.ndarray     # int8 index into LABELLED
    block: np.ndarray      # int64 spatial block id

    def __len__(self):
        return len(self.y)

    def take(self, sel) -> "Samples":
        return Samples(self.X[sel], self.y[sel], self.w[sel], self.tile[sel], self.period[sel], self.block[sel])

    @staticmethod
    def concat(parts: list) -> "Samples":
        return Samples(*(np.concatenate([getattr(p, f) for p in parts])
                         for f in ("X", "y", "w", "tile", "period", "block")))


def _blocks(idx: np.ndarray, grid) -> np.ndarray:
    rows, cols = np.divmod(idx, grid.w)
    lat = grid.lat_max - (rows + 0.5) * grid.dlat
    lng = grid.lng_min + (cols + 0.5) * grid.dlng
    return (np.floor(lat / BLOCK_DEG).astype(np.int64) * 100_000 + np.floor(lng / BLOCK_DEG).astype(np.int64))


def _stack(f: dict, idx: np.ndarray) -> np.ndarray:
    return np.stack([f[name].ravel()[idx] for name in FEATURES], axis=1).astype(np.float32)


def correct_prior(p, neg_rate):
    """Undo negative subsampling: p_true = p·r / (p·r + 1 − p)."""
    return p * neg_rate / (p * neg_rate + 1 - p)


def classify(risk, mangrove):
    """0/1/2 = low/medium/high on mangrove pixels, -1 elsewhere."""
    zones = np.full(risk.shape, -1, np.int8)
    zones[mangrove] = 0
    zones[mangrove & (risk >= RISK_CLASSES["medium"])] = 1
    zones[mangrove & (risk >= RISK_CLASSES["high"])] = 2
    return zones


# ── Models ───────────────────────────────────────────────────────────────────

def _logit(X):
    X = X.copy()
    X[:, _LOG_COLS] = np.log1p(X[:, _LOG_COLS])
    return X


def make_xgb(n_estimators=400):
    from xgboost import XGBClassifier
    return XGBClassifier(
        n_estimators=n_estimators, max_depth=6, learning_rate=0.05, subsample=0.8,
        colsample_bytree=0.8, tree_method="hist", eval_metric="aucpr",
        random_state=SEED, verbosity=0, n_jobs=N_JOBS)


def make_models(n_train: int):
    return {
        "Logistic regression": make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000)),
        "Random forest": RandomForestClassifier(
            n_estimators=200, max_depth=14, min_samples_leaf=20, n_jobs=N_JOBS, random_state=SEED,
            max_samples=min(200_000, n_train) if n_train > 200_000 else None),
        "XGBoost": make_xgb(),
    }


def fit_predict(name, model, X_tr, y_tr, X):
    if name == "Logistic regression":
        model.fit(_logit(X_tr), y_tr)
        return model.predict_proba(_logit(X))[:, 1]
    model.fit(X_tr, y_tr)
    return model.predict_proba(X)[:, 1]


def xgb_predict(X_tr, y_tr, X, n_estimators=400):
    return fit_predict("XGBoost", make_xgb(n_estimators), X_tr, y_tr, X)


# ── Metrics ──────────────────────────────────────────────────────────────────

def score(y, s, px_ha, w=None) -> dict:
    """Ranking metrics + how much loss is caught by checking the riskiest 5% / 10% of mangrove (weighted)."""
    w = np.ones(len(y), np.float32) if w is None else w
    if y.sum() == 0 or y.sum() == len(y):
        return None
    order = np.argsort(-s, kind="stable")
    share = np.cumsum(w[order]) / w.sum()
    yo = y[order]
    out = {
        "roc_auc":       round(float(roc_auc_score(y, s, sample_weight=w)), 3),
        "avg_precision": round(float(average_precision_score(y, s, sample_weight=w)), 3),
    }
    for k in (5, 10):
        out[f"loss_caught_top{k}pct"] = round(float(yo[share <= k / 100].sum() / y.sum()), 3)
    out["base_rate"] = round(float((w * y).sum() / w.sum()), 4)
    out["n_pixels"]  = int(round(float(w.sum())))
    out["n_lost"]    = int(y.sum())
    out["lost_ha"]   = round(float(y.sum() * px_ha), 1)
    return out


def calibration(y, p, w, px_ha) -> dict:
    bins = []
    edges = CALIBRATION_BINS
    which = np.clip(np.searchsorted(edges, p, side="right") - 1, 0, len(edges) - 2)
    for b in range(len(edges) - 1):
        m = which == b
        wt = float(w[m].sum())
        if wt == 0:
            continue
        bins.append({"lo": edges[b], "hi": edges[b + 1],
                     "predicted": round(float((w[m] * p[m]).sum() / wt), 5),
                     "observed": round(float((w[m] * y[m]).sum() / wt), 5),
                     "share": round(wt / float(w.sum()), 4)})
    return {
        "bins": bins,
        "brier": round(float((w * (p - y) ** 2).sum() / w.sum()), 5),
        "expected_ha": round(float((w * p).sum() * px_ha), 1),
        "observed_ha": round(float(y.sum() * px_ha), 1),
    }


def _weighted_edges(v, w, n=10):
    order = np.argsort(v, kind="stable")
    cw = np.cumsum(w[order]) / w.sum()
    q = [v[order][min(len(v) - 1, np.searchsorted(cw, k / n))] for k in range(1, n)]
    return np.unique(np.concatenate([[v.min()], q, [v.max()]]))


def driver_curves(s: "Samples") -> dict:
    """Observed yearly loss rate across deciles of each feature (sampling-weighted)."""
    out = {}
    for j, name in enumerate(FEATURES):
        v = s.X[:, j]
        edges = _weighted_edges(v, s.w)
        if len(edges) < 2:
            continue
        which = np.clip(np.searchsorted(edges, v, side="right") - 1, 0, len(edges) - 2)
        rows = []
        for b in range(len(edges) - 1):
            m = which == b
            wt = float(s.w[m].sum())
            if wt == 0:
                continue
            rows.append({"lo": round(float(edges[b]), 3), "hi": round(float(edges[b + 1]), 3),
                         "rate": round(float((s.w[m] * s.y[m]).sum() / wt), 5),
                         "share": round(wt / float(s.w.sum()), 4)})
        out[name] = rows
    return out


# ── Per-tile data ────────────────────────────────────────────────────────────

def _tile_ready(t) -> bool:
    from .features import LAYER_NAMES
    names = [f"gmw_{y}" for y in GMW_YEARS] + LAYER_NAMES + (["india"] if t["border"] else [])
    return not TileStore(t).missing(names)


def _tile_data(ti: int, t: dict, neg_rate: float, rng, out_dir: Path) -> dict:
    """Samples for every labelled period, 2020 forecast features, and the model-free tile outputs."""
    grid, res = region_grid(t), t["resolution_m"]
    px_ha = grid.pixel_area_ha(grid.h / 2)
    maps, layers = load_gmw(t), load_layers(t)

    train_parts, test = [], None
    for pi, (t0, t1, t2) in enumerate(LABELLED):
        now  = maps[t0] == 1
        lost = now & (maps[t1] == 0)
        keep = now & ~(lost & (maps[t2] == 1))
        lab  = lost & (maps[t2] == 0)
        idx  = np.flatnonzero(keep.ravel())
        y    = lab.ravel()[idx].astype(np.int8)
        sel  = (y == 1) | (rng.random(len(idx)) < neg_rate)
        is_test = (t0, t1, t2) == TEST_PERIOD
        use  = np.ones(len(idx), bool) if is_test else sel

        f = features_at(t0, maps, layers, res)
        X = _stack(f, idx[use])
        del f
        s = Samples(X, y[use], np.where(y[use] == 1, 1.0, 1.0 / neg_rate).astype(np.float32),
                    np.full(use.sum(), ti, np.int16), np.full(use.sum(), pi, np.int8), _blocks(idx[use], grid))
        if is_test:
            s.w = np.ones(len(s), np.float32)           # the test year is kept in full
            test = s
            test_train_sel = sel
        else:
            train_parts.append(s)

    now = maps[FORECAST_FROM] == 1
    idx_now = np.flatnonzero(now.ravel()).astype(np.int32)
    f = features_at(FORECAST_FROM, maps, layers, res)
    X_now = _stack(f, idx_now)
    del f

    # After 2020: GMW 2020 minus Sentinel-2-observed loss (loss only; gains are not mapped)
    s2 = recent.s2_loss(t, maps[FORECAST_FROM]) if recent.available(t) else None
    if s2 is not None:
        del s2["ndvi"]
    maps_all = {**maps, **recent.state_maps(maps, s2)} if s2 is not None else maps

    out_dir.mkdir(parents=True, exist_ok=True)
    outputs.save_history_overlays(out_dir, maps_all)
    outputs.save_history_bits(out_dir, maps_all)
    static = {
        "gmw_area_ha": {str(y): round(grid.mask_area_ha(m), 1) for y, m in sorted(maps_all.items())},
        "gmw_change": [{"period": r["period"], "loss_ha": round(r["loss_ha"], 1),
                        "gain_ha": round(r["gain_ha"], 1) if _is_gmw(r["period"]) else None,
                        "persistent_share": (round(r["persistent_loss_px"] / r["loss_px"], 3)
                                             if _is_gmw(r["period"]) and r.get("persistent_loss_px") is not None
                                             and r["loss_px"] else None),
                        "source": recent.year_source(int(r["period"][5:]))}
                       for r in change_table(maps_all, grid)],
        "lost_to": outputs.lost_to(maps, layers, grid),
        "restoration": outputs.restoration(out_dir, maps, layers, grid, res),
    }
    return {"tile": t, "grid": grid, "px_ha": px_ha, "train": train_parts, "test": test,
            "test_train_sel": test_train_sel, "idx_now": idx_now, "X_now": X_now, "static": static, "s2": s2}


def _is_gmw(period: str) -> bool:
    """A change period between two GMW maps (both years <= 2020)."""
    return int(period[5:]) <= FORECAST_FROM


def _refreshed_inputs(t: dict, year: int, s2: dict):
    """Mangrove pixels and features as known in `year` (> 2020): GMW plus Sentinel-2 loss known by then."""
    maps = recent.known_maps(load_gmw(t), s2, year)
    idx = np.flatnonzero(maps[year].ravel() == 1).astype(np.int32)
    f = features_at(year, maps, load_layers(t), t["resolution_m"])
    X = _stack(f, idx)
    del f, maps
    return idx, X


def _prob(booster, X: np.ndarray, neg_rate: float) -> np.ndarray:
    """Prior-corrected loss probability (same as summing _explain, without the SHAP cost)."""
    import xgboost as xgb
    margin = booster.predict(xgb.DMatrix(X), output_margin=True) + np.log(neg_rate)
    return (1 / (1 + np.exp(-margin))).astype(np.float32)


# ── Belt ─────────────────────────────────────────────────────────────────────

def _neg_rate(tiles: list) -> float:
    """Keep at most NEG_CAP stable pixel-years for training."""
    total = 0
    for t in tiles:
        maps = load_gmw(t)
        total += sum(int((maps[p[0]] == 1).sum()) for p in LABELLED)
    return min(MAX_NEG_RATE, NEG_CAP / max(1, total))


def _explain(booster, X: np.ndarray, neg_rate: float) -> np.ndarray:
    """TreeSHAP contributions in log-odds ([n, F+1], last column = bias incl. the prior correction)."""
    import xgboost as xgb
    c = booster.predict(xgb.DMatrix(X), pred_contribs=True)
    c[:, -1] += np.log(neg_rate)
    return c


def run_belt(belt_key: str, log=print) -> dict:
    belt = regions.BELT_BY_KEY[belt_key]
    tiles = [t for t in regions.belt_tiles(belt_key) if _tile_ready(t)]
    missing = [t["slug"] for t in regions.belt_tiles(belt_key) if not _tile_ready(t)]
    if not tiles:
        log(f"{belt['name']}: no tiles downloaded yet, skipped")
        return None
    t_start = time.time()
    rng = np.random.default_rng(SEED)
    neg_rate = _neg_rate(tiles)
    log(f"\n=== {belt['name']} ({len(tiles)} tiles{', missing ' + ','.join(missing) if missing else ''}) "
        f"neg_rate {neg_rate:.4f}")

    tile_root = OUT_DIR / "tiles"
    data = []
    for ti, t in enumerate(tiles):
        t0 = time.time()
        d = _tile_data(ti, t, neg_rate, rng, tile_root / t["slug"])
        data.append(d)
        log(f"  {t['name']}: {int(d['test'].y.sum()):,} lost / {len(d['test']):,} mangrove px in "
            f"{TEST_PERIOD[0]}->{TEST_PERIOD[1]} ({time.time() - t0:.0f}s)")

    px_ha = float(np.mean([d["px_ha"] for d in data]))
    train = Samples.concat([p for d in data for p in d["train"]])
    test  = Samples.concat([d["test"] for d in data])
    test_sub = Samples.concat([d["test"].take(d["test_train_sel"]) for d in data])
    test_sub.w = np.where(test_sub.y == 1, 1.0, 1.0 / neg_rate).astype(np.float32)
    labelled = Samples.concat([train, test_sub])
    log(f"  train {len(train):,} samples ({int(train.y.sum()):,} lost); test {len(test):,} px "
        f"({int(test.y.sum()):,} lost, base rate {test.y.mean():.2%})")

    # 1. Models vs baselines on the held-out year
    col = {f: i for i, f in enumerate(FEATURES)}
    results = {
        "Baseline: near recent loss": score(test.y, -test.X[:, col["dist_recent_loss_m"]], px_ha),
        "Baseline: near mangrove edge": score(test.y, -test.X[:, col["dist_edge_m"]], px_ha),
    }
    p_test = None
    for name, model in make_models(len(train)).items():
        s = fit_predict(name, model, train.X, train.y, test.X)
        results[name] = score(test.y, s, px_ha)
        if name == "XGBoost":
            p_test = s
    p_test_true = correct_prior(p_test, neg_rate)

    per_tile_test = {}
    for ti, d in enumerate(data):
        m = test.tile == ti
        per_tile_test[d["tile"]["slug"]] = score(test.y[m], p_test[m], d["px_ha"]) if test.y[m].sum() >= 10 else None

    # 2. Unseen area: leave one tile out
    unseen = None
    if len(tiles) >= 2:
        pooled = np.zeros(len(test), np.float32)
        for ti in range(len(tiles)):
            tr, te = train.tile != ti, test.tile == ti
            if train.y[tr].sum() == 0 or te.sum() == 0:
                continue
            pooled[te] = xgb_predict(train.X[tr], train.y[tr], test.X[te])
        unseen = score(test.y, pooled, px_ha)
        results["XGBoost, unseen tile (leave one out)"] = unseen

    # 3. Validation schemes on the training years: random vs spatial-block k-fold
    validation = {"temporal_holdout_auc": results["XGBoost"]["roc_auc"] if results["XGBoost"] else None}
    for scheme, splitter, groups in [("random_kfold", KFold(5, shuffle=True, random_state=SEED), None),
                                     ("spatial_block_kfold", GroupKFold(5), train.block)]:
        oof = np.zeros(len(train), np.float32)
        for tr, te in splitter.split(train.X, train.y, groups):
            oof[te] = xgb_predict(train.X[tr], train.y[tr], train.X[te], n_estimators=200)
        validation[f"{scheme}_auc"] = round(float(roc_auc_score(train.y, oof, sample_weight=train.w)), 3)
    validation["block_km"] = round(BLOCK_DEG * 111, 1)

    # 4. Calibration of the forecast probabilities on the held-out year
    calib = calibration(test.y, p_test_true, np.ones(len(test), np.float32), px_ha)

    # 5. Leave-one-period-out backtests of total loss
    backtests = []
    for pi, (t0, t1, _) in enumerate(LABELLED):
        tr, te = labelled.period != pi, labelled.period == pi
        p = correct_prior(xgb_predict(labelled.X[tr], labelled.y[tr], labelled.X[te], n_estimators=200), neg_rate)
        w, y = labelled.w[te], labelled.y[te]
        exp_ha = float((w * p).sum() * px_ha)
        obs_ha = float(y.sum() * px_ha)
        backtests.append({"period": f"{t0}-{t1}", "expected_ha": round(exp_ha, 1), "observed_ha": round(obs_ha, 1),
                          "ratio": round(obs_ha / exp_ha, 3) if exp_ha > 0 else None,
                          "roc_auc": round(float(roc_auc_score(y, p, sample_weight=w)), 3) if 0 < y.sum() < len(y) else None})
    ratios = [b["ratio"] for b in backtests if b["ratio"] is not None]

    # 6. Final model on every labelled period; forecast + explanations per tile
    final = make_xgb()
    final.fit(labelled.X, labelled.y)
    booster = final.get_booster()
    belt_dir = OUT_DIR / "belts" / belt_key
    belt_dir.mkdir(parents=True, exist_ok=True)
    booster.save_model(str(belt_dir / "model.json"))
    gain = final.feature_importances_ / final.feature_importances_.sum()

    shap_abs = np.zeros(len(FEATURES)); shap_n = 0
    hi_contrib = np.zeros(len(FEATURES)); hi_n = 0
    exp_total = exp_2020 = 0.0
    zone_px = np.zeros(3, np.int64)
    tile_rows = []
    current_from = CURRENT_FROM if all(d["s2"] is not None for d in data) else FORECAST_FROM
    for ti, d in enumerate(data):
        t, grid, out = d["tile"], d["grid"], tile_root / d["tile"]["slug"]
        p20 = _prob(booster, d["X_now"], neg_rate)
        exp_2020 += float(p20.sum() * d["px_ha"])
        np.save(out / "px_idx_2020.npy", d["idx_now"])
        np.save(out / "px_X_2020.npy", d["X_now"].astype(np.float16))
        np.save(out / "px_risk_2020.npy", p20.astype(np.float16))
        if current_from > FORECAST_FROM:
            for y in REFRESH_YEARS:
                idx_y, X_y = _refreshed_inputs(t, y, d["s2"])
                np.save(out / f"px_idx_{y}.npy", idx_y)
                np.save(out / f"px_risk_{y}.npy", _prob(booster, X_y, neg_rate).astype(np.float16))
                del X_y
            idx_now, X_now = _refreshed_inputs(t, current_from, d["s2"])
        else:
            idx_now, X_now = d["idx_now"], d["X_now"]
        d["X_now"] = None

        contrib = _explain(booster, X_now, neg_rate)
        p_now = 1 / (1 + np.exp(-contrib.sum(axis=1)))
        risk = np.zeros(grid.shape, np.float32)
        risk.ravel()[idx_now] = p_now
        zones = _zones_from(risk, idx_now, grid.shape)
        outputs.save_risk(out, risk, zones >= 0, zones, RISK_CLASSES)
        outputs.save_geotiff(out / "risk.tif", np.where(zones >= 0, risk, -1).astype(np.float32), grid, -1)
        np.save(out / "px_idx.npy", idx_now)
        np.save(out / "px_X.npy", X_now.astype(np.float16))
        np.save(out / "px_risk.npy", p_now.astype(np.float16))
        for old in ("risk.npy", "zones.npy", "restoration.npy", "explain_idx.npy", "explain_X.npy"):
            (out / old).unlink(missing_ok=True)

        z = zones.ravel()[idx_now]
        shap_abs += np.abs(contrib[:, :-1]).sum(axis=0); shap_n += len(contrib)
        risky = z >= 1
        tile_drivers = []
        if risky.any():
            mean_c = contrib[risky, :-1].mean(axis=0)
            hi_contrib += contrib[risky, :-1].sum(axis=0); hi_n += int(risky.sum())
            tile_drivers = [{"key": FEATURES[j], "feature": FEATURE_LABELS[FEATURES[j]],
                             "mean_contrib": round(float(mean_c[j]), 3)}
                            for j in np.argsort(-mean_c)[:5] if mean_c[j] > 0]
        exp_ha = float(p_now.sum() * d["px_ha"])
        exp_total += exp_ha
        Xn = X_now
        one_year = [(c, float(d["static"]["gmw_area_ha"][c["period"][:4]])) for c in d["static"]["gmw_change"]
                    if int(c["period"][5:]) - int(c["period"][:4]) == 1 and _is_gmw(c["period"])]
        context = {   # mangrove-pixel averages in the current forecast year, for cross-tile comparisons
            "loss_rate_pct_yr": round(float(np.mean([c["loss_ha"] / a * 100 for c, a in one_year if a > 0])), 3)
                                if one_year else None,
            "edge_share": round(float((Xn[:, col["dist_edge_m"]] <= 45).mean()), 4),
            "near_built_share": round(float((Xn[:, col["dist_built_m"]] <= 1000).mean()), 4),
            "built_density": round(float(Xn[:, col["built_density"]].mean()), 5),
            "water_occurrence": round(float(Xn[:, col["water_occurrence"]].mean()), 4),
            "elevation_m": round(float(np.median(Xn[:, col["elevation_m"]])), 1),
            "mangrove_density": round(float(Xn[:, col["mangrove_density"]].mean()), 4),
        } if len(Xn) else None
        counts = np.bincount(z, minlength=3)
        zone_px += counts
        tile_rows.append({
            "slug": t["slug"], "name": t["name"],
            "lat_bounds": list(t["lat_bounds"]), "lng_bounds": list(t["lng_bounds"]),
            "resolution_m": t["resolution_m"], "grid_shape": list(grid.shape),
            "pixel_area_ha": round(d["px_ha"], 5), "border": t["border"],
            **d["static"],
            "test": per_tile_test[t["slug"]],
            "forecast": {
                "mangrove_px": int(len(idx_now)),
                "expected_loss_ha": round(exp_ha, 1),
                "zones": {name: {"count": int(counts[k]), "pct": round(float(counts[k]) / max(1, len(z)) * 100, 2),
                                 "area_ha": round(float(counts[k]) * d["px_ha"], 1)}
                          for k, name in enumerate(["low", "medium", "high"])},
            },
            "high_risk_drivers": tile_drivers,
            "context": context,
        })
        del contrib, X_now

    shap_mean = shap_abs / max(1, shap_n)
    hi_mean = hi_contrib / max(1, hi_n)
    importances = sorted(({"feature": FEATURE_LABELS[f], "key": f, "importance": round(float(g), 4),
                           "mean_abs_shap": round(float(s), 4)}
                          for f, g, s in zip(FEATURES, gain, shap_mean)), key=lambda d: -d["mean_abs_shap"])

    years = sorted(set.intersection(*(set(r["gmw_area_ha"]) for r in tile_rows)), key=int)
    area = {y: round(sum(r["gmw_area_ha"][y] for r in tile_rows), 1) for y in years}
    periods = [c["period"] for c in tile_rows[0]["gmw_change"] if c["period"][:4] in years and c["period"][5:] in years]
    change = []
    for per in periods:
        rows = [next(c for c in r["gmw_change"] if c["period"] == per) for r in tile_rows]
        change.append({"period": per, "loss_ha": round(sum(c["loss_ha"] for c in rows), 1),
                       "gain_ha": round(sum(c["gain_ha"] for c in rows), 1) if _is_gmw(per) else None,
                       "source": rows[0]["source"]})
    n_now = int(zone_px.sum())
    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "belt": belt_key, "name": belt["name"], "state": belt["state"], "coast": belt["coast"],
        "tiles_missing": missing,
        "resolution_m": tiles[0]["resolution_m"],
        "data_source": ("Global Mangrove Watch v3 (1996, 2007–2010, 2015–2020) via Earth Engine; 2021–2026: GMW 2020 "
                        "minus loss seen by Sentinel-2 (dry-season NDVI), 2026 provisional; gains after 2020 not mapped"),
        "year_sources": {y: recent.year_source(int(y)) for y in years},
        "label": "mangrove in year t, gone at t+1 and still gone at the next map",
        "train_periods": [f"{t0}-{t1}" for t0, t1, _ in TRAIN_PERIODS],
        "test_period": f"{TEST_PERIOD[0]}-{TEST_PERIOD[1]}",
        "negative_sampling_rate": round(neg_rate, 5),
        "n_train": int(len(train)), "n_train_lost": int(train.y.sum()),
        "gmw_area_ha": area,
        "gmw_change": change,
        "lost_to": {k: round(sum(r["lost_to"][k] for r in tile_rows), 1) for k in tile_rows[0]["lost_to"]},
        "restoration": {k: round(sum(r["restoration"][k] for r in tile_rows), 1)
                        for k in ("candidate_ha", "high_ha", "medium_ha", "n_sites")},
        "results": results,
        "final_model": "XGBoost",
        "feature_importances": importances,
        "high_risk_drivers": sorted(({"key": f, "feature": FEATURE_LABELS[f], "mean_contrib": round(float(c), 3)}
                                     for f, c in zip(FEATURES, hi_mean)), key=lambda d: -d["mean_contrib"]),
        "validation": validation,
        "calibration": calib,
        "backtests": backtests,
        "driver_curves": driver_curves(labelled),
        "explain": {"features": FEATURES, "labels": FEATURE_LABELS, "prior_logit_shift": round(float(np.log(neg_rate)), 5)},
        "forecast_2020": {"from_year": FORECAST_FROM, "to_year": FORECAST_FROM + 1,
                          "expected_loss_ha": round(exp_2020, 1)},
        "forecast": {
            "from_year": current_from, "to_year": current_from + 1,
            "mangrove_px": n_now,
            "expected_loss_ha": round(exp_total, 1),
            "range_ha": [round(exp_total * min(ratios), 1), round(exp_total * max(ratios), 1)] if ratios else None,
            "thresholds": RISK_CLASSES,
            "zones": {name: {"count": int(zone_px[k]), "pct": round(float(zone_px[k]) / max(1, n_now) * 100, 2),
                             "area_ha": round(float(zone_px[k]) * px_ha, 1)}
                      for k, name in enumerate(["low", "medium", "high"])},
        },
        "tiles": tile_rows,
        "runtime_s": round(time.time() - t_start),
    }
    (belt_dir / "summary.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    from .cnn import merge_into_summary          # keep the U-Net comparison row if it has been run
    merge_into_summary(belt_key)

    # Samples for the cross-belt experiments (historical/national.py)
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    keep = (test.y == 1) | (rng.random(len(test)) < min(1.0, TEST_NEG_CAP / max(1, len(test))))
    te_rate = min(1.0, TEST_NEG_CAP / max(1, len(test)))
    np.savez_compressed(SAMPLES_DIR / f"{belt_key}.npz", X_train=labelled.X[labelled.period != len(LABELLED) - 1],
                        y_train=labelled.y[labelled.period != len(LABELLED) - 1], neg_rate=neg_rate,
                        X_test=test.X[keep], y_test=test.y[keep],
                        w_test=np.where(test.y[keep] == 1, 1.0, 1.0 / te_rate).astype(np.float32), px_ha=px_ha)

    _print_results(results, validation, calib, backtests, summary, log)
    return summary


def _zones_from(risk: np.ndarray, idx_now: np.ndarray, shape) -> np.ndarray:
    mangrove = np.zeros(shape, bool)
    mangrove.ravel()[idx_now] = True
    return classify(risk, mangrove)


def _print_results(results, validation, calib, backtests, s, log):
    log(f"  {'model':38s} {'AUC':>6} {'AP':>6} {'top10%':>7}")
    for name, r in results.items():
        if r:
            log(f"  {name:38s} {r['roc_auc']:6.3f} {r['avg_precision']:6.3f} {r['loss_caught_top10pct']:7.1%}")
    log(f"  validation AUC: random {validation['random_kfold_auc']}, spatial {validation['spatial_block_kfold_auc']}, "
        f"held-out year {validation['temporal_holdout_auc']}")
    log(f"  calibration: expected {calib['expected_ha']} ha vs observed {calib['observed_ha']} ha, Brier {calib['brier']}")
    log("  backtests (obs/exp): " + ", ".join(f"{b['period']} {b['ratio']}" for b in backtests))
    f = s["forecast"]
    log(f"  forecast {f['from_year']}->{f['to_year']}: {f['expected_loss_ha']} ha (range {f['range_ha']}), "
        f"high-risk {f['zones']['high']['area_ha']} ha; restoration candidates {s['restoration']['candidate_ha']} ha "
        f"({s['runtime_s']}s)")


# ── Index of all belts ───────────────────────────────────────────────────────

def write_index():
    """outputs/real/index.json: every modelled belt and tile, for the API."""
    belts = []
    for b in regions.BELTS:
        p = OUT_DIR / "belts" / b["key"] / "summary.json"
        if not p.exists():
            continue
        s = json.loads(p.read_text(encoding="utf-8"))
        one_year = [c["loss_ha"] for c in s["gmw_change"]
                    if int(c["period"][5:]) - int(c["period"][:4]) == 1 and _is_gmw(c["period"])]
        s2_years = [c["loss_ha"] for c in s["gmw_change"]
                    if c.get("source") == recent.SOURCE_S2 and int(c["period"][:4]) >= FORECAST_FROM]
        best = s["results"].get("XGBoost") or {}
        belts.append({
            "key": b["key"], "name": b["name"], "state": b["state"], "coast": b["coast"],
            "area_ha": s["gmw_area_ha"],
            "mean_yearly_loss_ha": round(float(np.mean(one_year)), 1) if one_year else None,
            "mean_yearly_loss_s2_ha": round(float(np.mean(s2_years)), 1) if s2_years else None,
            "roc_auc": best.get("roc_auc"),
            "loss_caught_top10pct": best.get("loss_caught_top10pct"),
            "unseen_tile_auc": (s["results"].get("XGBoost, unseen tile (leave one out)") or {}).get("roc_auc"),
            "expected_loss_ha": s["forecast"]["expected_loss_ha"],
            "range_ha": s["forecast"]["range_ha"],
            "high_risk_ha": s["forecast"]["zones"]["high"]["area_ha"],
            "restoration_ha": s["restoration"]["candidate_ha"],
            "restoration_high_ha": s["restoration"]["high_ha"],
            "top_driver": s["high_risk_drivers"][0]["feature"] if s["high_risk_drivers"] else None,
            "sentinel_validation": (OUT_DIR / "belts" / b["key"] / "sentinel_validation.json").exists(),
            "tiles": [{"slug": t["slug"], "name": t["name"], "lat_bounds": t["lat_bounds"], "lng_bounds": t["lng_bounds"],
                       "grid_shape": t["grid_shape"], "area_2020_ha": t["gmw_area_ha"][str(GMW_YEARS[-1])],
                       "area_last_ha": t["gmw_area_ha"][max(t["gmw_area_ha"], key=int)]}
                      for t in s["tiles"]],
            "generated_at": s["generated_at"],
        })
    years = sorted(set.intersection(*(set(b["area_ha"]) for b in belts)), key=int) if belts else [str(y) for y in GMW_YEARS]
    first = json.loads((OUT_DIR / "belts" / belts[0]["key"] / "summary.json").read_text(encoding="utf-8")) if belts else {}
    index = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "years": [int(y) for y in years],
        "year_sources": {y: recent.year_source(int(y)) for y in years},
        "gmw_last_year": FORECAST_FROM,
        "forecast": {"from_year": first.get("forecast", {}).get("from_year", FORECAST_FROM),
                     "to_year": first.get("forecast", {}).get("to_year", FORECAST_FROM + 1)},
        "belts": belts,
        "totals": {
            "area_ha": {y: round(sum(b["area_ha"][y] for b in belts), 1) for y in years},
            "expected_loss_ha": round(sum(b["expected_loss_ha"] for b in belts), 1),
            "high_risk_ha": round(sum(b["high_risk_ha"] for b in belts), 1),
            "restoration_ha": round(sum(b["restoration_ha"] for b in belts), 1),
            "n_tiles": sum(len(b["tiles"]) for b in belts),
        } if belts else None,
        "last_year": int(years[-1]),
    }
    (OUT_DIR / "index.json").write_text(json.dumps(index, indent=1), encoding="utf-8")
    return index


def run_belts(belt_keys=None):
    keys = belt_keys or [b["key"] for b in regions.BELTS]
    for k in keys:
        run_belt(k)
    write_index()


if __name__ == "__main__":
    run_belts()
