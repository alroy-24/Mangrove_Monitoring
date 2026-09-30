"""
STAGE 3: Risk Prediction Model
Train ML model to predict future mangrove loss.

Labels are *observed* loss: a pixel that is mangrove in survey year t is
positive if it is no longer mangrove in the next survey year. Its features
use only data up to t, so the model never sees the answer in its inputs.

Evaluation is a temporal hold-out: train on the earlier periods, test on the
most recent one (e.g. train 2020->2021 and 2021->2023, test 2023->2025),
plus spatial block CV inside the training periods. The final model is then
refit on every period and applied to the latest year to forecast the next.

  - XGBoost (default) with scale_pos_weight; falls back to Random Forest
  - SMOTE class balancing (imbalanced-learn), applied to training data only
"""

import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import (
    accuracy_score, average_precision_score, precision_recall_fscore_support, roc_auc_score,
)
import pickle
from pathlib import Path
import config


# ── Spatial block cross-validation ────────────────────────────────────────────

class SpatialBlockCV:
    """
    Partitions the raster into n_blocks×n_blocks tiles and holds out a random
    group of tiles per fold.  Prevents spatial autocorrelation leakage that
    inflates standard random k-fold scores.
    """

    def __init__(self, shape: tuple, n_blocks: int = 4, random_state: int = 42):
        self.h, self.w = shape
        self.n_blocks  = n_blocks
        self.rng       = np.random.RandomState(random_state)

    def split(self, rows: np.ndarray, cols: np.ndarray):
        """Yield (train_indices, test_indices) for samples at the given pixels."""
        br = (rows / self.h * self.n_blocks).clip(0, self.n_blocks - 1).astype(int)
        bc = (cols / self.w * self.n_blocks).clip(0, self.n_blocks - 1).astype(int)
        block_id    = br * self.n_blocks + bc
        n_blocks_sq = self.n_blocks ** 2
        order       = self.rng.permutation(n_blocks_sq)
        fold_size   = max(1, n_blocks_sq // self.n_blocks)

        for fold in range(self.n_blocks):
            test_b = order[fold * fold_size : (fold + 1) * fold_size]
            mask   = np.isin(block_id, test_b)
            yield np.where(~mask)[0], np.where(mask)[0]


# ── Risk predictor ─────────────────────────────────────────────────────────────

class RiskPredictor:
    """Train and predict mangrove loss risk."""

    def __init__(self, model_type: str = "xgb"):
        self.model_type    = model_type
        self.scaler        = StandardScaler()
        self.is_trained    = False
        self.feature_names = None
        self.evaluation    = None
        self._init_model()

    # ── Model initialisation ──────────────────────────────────────────────

    def _init_model(self):
        if self.model_type == "xgb":
            try:
                from xgboost import XGBClassifier
                self.model = XGBClassifier(
                    n_estimators     = config.XGB_N_ESTIMATORS,
                    max_depth        = config.XGB_MAX_DEPTH,
                    learning_rate    = config.XGB_LEARNING_RATE,
                    subsample        = config.XGB_SUBSAMPLE,
                    colsample_bytree = config.XGB_COLSAMPLE_BYTREE,
                    eval_metric      = "logloss",
                    random_state     = config.RANDOM_STATE,
                    verbosity        = 0,
                )
                return
            except ImportError:
                print("  XGBoost not installed — pip install xgboost")
                print("  Falling back to Random Forest")
                self.model_type = "rf"

        if self.model_type == "rf":
            self.model = RandomForestClassifier(
                n_estimators = config.RF_N_ESTIMATORS,
                max_depth    = config.RF_MAX_DEPTH,
                class_weight = "balanced",
                random_state = config.RANDOM_STATE,
                n_jobs       = -1,
            )
        else:  # lr
            self.model = LogisticRegression(
                max_iter     = 1000,
                class_weight = "balanced",
                random_state = config.RANDOM_STATE,
            )

    # ── Labels: observed loss after year t ────────────────────────────────

    @staticmethod
    def build_period_samples(engineer, detector, year, next_year):
        """
        Samples for one period: every pixel that is mangrove in `year`, with
        features as known in `year` and label 1 if it is gone by `next_year`.
        """
        maps  = detector.classification_maps
        m_now = maps[year] == 1
        lost  = m_now & (maps[next_year] == 0)

        feats, _ = engineer.extract_features(
            detector.ndvi_maps, detector.ndwi_maps, reference_year=year, verbose=False,
        )
        idx = np.flatnonzero(m_now.ravel())
        rows, cols = np.divmod(idx, m_now.shape[1])
        return {
            "period": f"{year}-{next_year}",
            "X":      feats.values[idx],
            "y":      lost.ravel()[idx].astype(int),
            "rows":   rows,
            "cols":   cols,
        }

    # ── Training utilities ────────────────────────────────────────────────

    @staticmethod
    def _apply_smote(X, y, verbose=True):
        """Balance classes with SMOTE if imbalanced-learn is available."""
        if not config.USE_SMOTE:
            return X, y
        pos = int(y.sum())
        if pos < 6:
            if verbose:
                print("  SMOTE skipped: fewer than 6 positive samples")
            return X, y
        try:
            from imblearn.over_sampling import SMOTE
            k  = min(5, pos - 1)
            sm = SMOTE(random_state=config.RANDOM_STATE, k_neighbors=k)
            X_r, y_r = sm.fit_resample(X, y)
            if verbose:
                print(f"  SMOTE: {int(y_r.sum())} pos / {len(y_r)} total "
                      f"(was {pos} / {len(y)})")
            return X_r, y_r
        except ImportError:
            if verbose:
                print("  imbalanced-learn not installed — pip install imbalanced-learn")
            return X, y

    def fit(self, X, y, verbose=True):
        """Fit scaler + model on (X, y); SMOTE only ever sees this data."""
        self._init_model()
        self.scaler = StandardScaler()
        X_sc = self.scaler.fit_transform(X)
        X_sc, y_bal = self._apply_smote(X_sc, y, verbose=verbose)

        # XGBoost scale_pos_weight (applied after SMOTE so ratio is current)
        if self.model_type == "xgb":
            neg, pos = int((y_bal == 0).sum()), int((y_bal == 1).sum())
            if pos > 0:
                self.model.set_params(scale_pos_weight=min(neg / pos, 20))

        self.model.fit(X_sc, y_bal)
        self.is_trained = True

    @staticmethod
    def score(y_true, proba, threshold=0.5):
        """Metrics that stay meaningful when positives are rare."""
        y_pred = (proba >= threshold).astype(int)
        prec, rec, f1, _ = precision_recall_fscore_support(
            y_true, y_pred, average="binary", zero_division=0)
        both = len(np.unique(y_true)) == 2
        return {
            "roc_auc":       round(float(roc_auc_score(y_true, proba)), 3) if both else None,
            "avg_precision": round(float(average_precision_score(y_true, proba)), 3) if both else None,
            "base_rate":     round(float(np.mean(y_true)), 4),
            "precision":     round(float(prec), 3),
            "recall":        round(float(rec), 3),
            "f1_score":      round(float(f1), 3),
            "accuracy":      round(float(accuracy_score(y_true, y_pred)), 3),
            "n_samples":     int(len(y_true)),
            "n_positive":    int(np.sum(y_true)),
        }

    def _spatial_cv(self, X, y, rows, cols, shape):
        """Spatial block CV AUC on the training periods (lightweight RF per fold)."""
        cv     = SpatialBlockCV(shape=shape, n_blocks=config.SPATIAL_CV_BLOCKS,
                                random_state=config.RANDOM_STATE)
        scores = []
        for fold_i, (tr_idx, te_idx) in enumerate(cv.split(rows, cols)):
            y_tr, y_te = y[tr_idx], y[te_idx]
            if y_tr.sum() < 2 or y_te.sum() < 1 or y_te.sum() == len(y_te):
                continue
            sc = StandardScaler()
            _m = RandomForestClassifier(
                n_estimators=50, max_depth=8,
                class_weight="balanced", random_state=42, n_jobs=-1,
            )
            _m.fit(sc.fit_transform(X[tr_idx]), y_tr)
            auc = roc_auc_score(y_te, _m.predict_proba(sc.transform(X[te_idx]))[:, 1])
            scores.append(float(auc))
            print(f"  Fold {fold_i + 1}: AUC = {auc:.3f}")

        if scores:
            print(f"  Spatial CV mean AUC = {np.mean(scores):.3f} "
                  f"± {np.std(scores):.3f}")
        return scores

    # ── Main training ─────────────────────────────────────────────────────

    def train_temporal(self, periods, shape, feature_names):
        """
        Temporal hold-out: fit on all periods but the last, report metrics on
        the last, then refit on every period for the forecast model.
        Returns an evaluation dict (also kept on self.evaluation).
        """
        self.feature_names = list(feature_names)
        train_p, test_p = periods[:-1], periods[-1]
        X_tr = np.vstack([p["X"] for p in train_p])
        y_tr = np.concatenate([p["y"] for p in train_p])
        rows = np.concatenate([p["rows"] for p in train_p])
        cols = np.concatenate([p["cols"] for p in train_p])

        print(f"\nSpatial block CV on training periods "
              f"({config.SPATIAL_CV_BLOCKS}×{config.SPATIAL_CV_BLOCKS} blocks)...")
        cv_scores = self._spatial_cv(X_tr, y_tr, rows, cols, shape)

        print(f"\nTemporal hold-out: train {', '.join(p['period'] for p in train_p)} "
              f"({len(y_tr)} px, {int(y_tr.sum())} lost) → test {test_p['period']} "
              f"({len(test_p['y'])} px, {int(test_p['y'].sum())} lost)")
        self.fit(X_tr, y_tr)
        test_metrics = self.score(test_p["y"], self._proba(test_p["X"]))
        for k, v in test_metrics.items():
            print(f"  {k:14s} {v}")

        # Final model: every labelled period
        X_all = np.vstack([p["X"] for p in periods])
        y_all = np.concatenate([p["y"] for p in periods])
        print(f"\nRefitting {self.model_type.upper()} on all periods "
              f"({len(y_all)} px, {int(y_all.sum())} lost)...")
        self.fit(X_all, y_all, verbose=False)

        importances = None
        if hasattr(self.model, "feature_importances_"):
            importances = self.model.feature_importances_
        elif hasattr(self.model, "coef_"):
            importances = np.abs(self.model.coef_[0])
        imp = []
        if importances is not None:
            total = float(np.sum(importances)) or 1.0
            imp = sorted(
                ({"feature": n, "importance": round(float(v) / total, 4)}
                 for n, v in zip(self.feature_names, importances)),
                key=lambda d: -d["importance"],
            )
            print("\nTop risk factors:")
            for d in imp:
                print(f"  {d['feature']:24s} {d['importance']:.3f}")

        self.evaluation = {
            "design":            "temporal hold-out",
            "train_periods":     [p["period"] for p in train_p],
            "test_period":       test_p["period"],
            "n_train":           int(len(y_tr)),
            "n_train_positive":  int(y_tr.sum()),
            "test_metrics":      test_metrics,
            "spatial_cv_auc": {
                "folds": [round(a, 3) for a in cv_scores],
                "mean":  round(float(np.mean(cv_scores)), 3) if cv_scores else None,
                "std":   round(float(np.std(cv_scores)), 3) if cv_scores else None,
            },
            "final_fit_periods":   [p["period"] for p in periods],
            "feature_importances": imp,
        }
        return self.evaluation

    # ── Prediction ────────────────────────────────────────────────────────

    def _proba(self, X):
        X_scaled = self.scaler.transform(X)
        if hasattr(self.model, "predict_proba"):
            return self.model.predict_proba(X_scaled)[:, 1]
        return self.model.predict(X_scaled).astype(float)

    def predict_risk(self, features_df, shape=None):
        """
        Predict loss risk probability for each pixel. Pixels that are not
        mangrove have nothing to lose and get 0.
        """
        if not self.is_trained:
            print("Model not trained yet")
            return None, None

        risk_proba = self._proba(features_df.values)
        risk_proba[features_df["current_mangrove"].values < 0.5] = 0.0

        risk_map = risk_proba.reshape(shape) if shape else None
        return risk_proba, risk_map

    def classify_risk_zones(self, risk_map, mangrove_map=None):
        """
        Classify pixels into low / medium / high risk zones (0/1/2).
        With `mangrove_map`, non-mangrove pixels are -1 and left out of the counts.
        """
        zones = np.zeros_like(risk_map, dtype=int)
        low_t, med_t = config.RISK_THRESHOLDS["low"], config.RISK_THRESHOLDS["medium"]
        zones[(risk_map > low_t) & (risk_map <= med_t)] = 1
        zones[risk_map > med_t]                          = 2
        if mangrove_map is not None:
            zones[mangrove_map == 0] = -1

        zone_counts = {
            "low":    int(np.sum(zones == 0)),
            "medium": int(np.sum(zones == 1)),
            "high":   int(np.sum(zones == 2)),
        }
        return zones, zone_counts

    # ── Persistence ───────────────────────────────────────────────────────

    def save_model(self, model_path=None):
        if model_path is None:
            model_path = f"{config.MODELS_DIR}/risk_model.pkl"
        Path(config.MODELS_DIR).mkdir(exist_ok=True)
        with open(model_path, "wb") as f:
            pickle.dump({
                "model":         self.model,
                "scaler":        self.scaler,
                "feature_names": self.feature_names,
                "model_type":    self.model_type,
                "evaluation":    self.evaluation,
            }, f)
        print(f"✓ Model saved: {model_path}")

    @staticmethod
    def load_model(model_path):
        with open(model_path, "rb") as f:
            d = pickle.load(f)
        p = RiskPredictor(model_type=d["model_type"])
        p.model         = d["model"]
        p.scaler        = d["scaler"]
        p.feature_names = d["feature_names"]
        p.evaluation    = d.get("evaluation")
        p.is_trained    = True
        print(f"✓ Model loaded: {model_path}")
        return p


def run_stage3(engineer, detector):
    """Execute Stage 3 with outputs from previous stages."""
    print("\n" + "=" * 50)
    print("STAGE 3: RISK PREDICTION MODEL")
    print("=" * 50)

    years     = sorted(detector.classification_maps.keys())
    predictor = RiskPredictor(model_type="xgb")
    if len(years) < 3:
        print("Need at least 3 survey years (2 labelled periods) for a temporal hold-out")
        return predictor

    periods = [RiskPredictor.build_period_samples(engineer, detector, y1, y2)
               for y1, y2 in zip(years, years[1:])]
    predictor.train_temporal(periods, detector.classification_maps[years[0]].shape,
                             engineer.features_df.columns)

    ref_map = detector.classification_maps[years[-1]]
    _, risk_map = predictor.predict_risk(engineer.features_df, shape=ref_map.shape)
    _, zone_counts = predictor.classify_risk_zones(risk_map, ref_map)

    print(f"\nForecast risk for mangrove pixels in {years[-1]}:")
    for z, c in zone_counts.items():
        print(f"  {z.capitalize()} Risk: {c} pixels")

    predictor.save_model()
    return predictor


if __name__ == "__main__":
    print("Run main.py to execute full pipeline")
