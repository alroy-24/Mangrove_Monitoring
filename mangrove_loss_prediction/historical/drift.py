"""
Is the 2020 forecast still fit to use in 2026? Three drift checks per belt.

GMW v3 ends in 2020, so the model's inputs cannot be rebuilt for 2026. What can be
measured:

  1. input drift      Population Stability Index (PSI) of every feature: the training years
                      (2007-2017, all mangrove pixel-years, sampling weights undone) vs the
                      held-out year 2018 and the 2020 forecast inputs. PSI < 0.1 stable,
                      0.1-0.25 moderate shift, > 0.25 large shift (the usual credit-scoring bands).
  2. skill by year    the 2020 forecast scored against loss Sentinel-2 first saw in each year
                      2021-2025 (and still saw the year after), next to the edge-distance rule:
                      how fast the forecast ages.
  3. landscape        share of GMW 2020 mangrove that is still green (dry-season NDVI >= 0.3) in
                      each Sentinel-2 year 2020-2026, independent of the model.

    python -m historical.drift [--belts all]      # after historical.run and historical.sentinel
"""

import argparse
import json
from datetime import datetime, timezone

import numpy as np

import regions
from .features import FEATURE_LABELS, FEATURES
from .model import OUT_DIR, SAMPLES_DIR
from .sentinel import BASE_YEAR, GREEN_NDVI, S2_YEARS, _auc, observed_loss
from .store import TileStore

N_BINS = 10
PSI_BANDS = [(0.1, "stable"), (0.25, "moderate"), (float("inf"), "large")]
EPS = 1e-4


def _weighted_quantiles(v, w, qs):
    order = np.argsort(v, kind="stable")
    cw = np.cumsum(w[order])
    return np.interp(np.asarray(qs) * cw[-1], cw, v[order])


def bin_edges(ref, w_ref, n=N_BINS) -> np.ndarray:
    """Interior edges at the reference deciles; ties (e.g. many zeros) merge bins instead of leaving empty ones."""
    return np.unique(_weighted_quantiles(ref, w_ref, np.linspace(0, 1, n + 1)[1:-1]))


def psi(ref, w_ref, cur, w_cur=None, edges=None) -> float:
    """Population Stability Index of `cur` against `ref` on the reference's decile bins."""
    w_cur = np.ones(len(cur)) if w_cur is None else w_cur
    edges = bin_edges(ref, w_ref) if edges is None else edges
    e = np.bincount(np.searchsorted(edges, ref, side="right"), w_ref, len(edges) + 1)
    a = np.bincount(np.searchsorted(edges, cur, side="right"), w_cur, len(edges) + 1)
    e = np.maximum(e / e.sum(), EPS)
    a = np.maximum(a / a.sum(), EPS)
    return float(np.sum((a - e) * np.log(a / e)))


def band(v: float) -> str:
    return next(name for limit, name in PSI_BANDS if v < limit)


def input_drift(belt_key: str, X_now: np.ndarray) -> list:
    s = np.load(SAMPLES_DIR / f"{belt_key}.npz")
    neg_rate = float(s["neg_rate"])
    X_tr = s["X_train"]
    w_tr = np.where(s["y_train"] == 1, 1.0, 1.0 / neg_rate)
    X_te, w_te = s["X_test"], s["w_test"]
    rows = []
    for j, f in enumerate(FEATURES):
        edges = bin_edges(X_tr[:, j], w_tr)
        p18 = psi(X_tr[:, j], w_tr, X_te[:, j], w_te, edges)
        p20 = psi(X_tr[:, j], w_tr, X_now[:, j], None, edges)
        rows.append({
            "key": f, "feature": FEATURE_LABELS[f],
            "train_median": round(float(_weighted_quantiles(X_tr[:, j], w_tr, [0.5])[0]), 3),
            "median_2020": round(float(np.median(X_now[:, j])), 3),
            "psi_2018": round(p18, 3), "psi_2020": round(p20, 3), "status_2020": band(p20),
        })
    return sorted(rows, key=lambda r: -r["psi_2020"])


def drift_belt(belt_key: str, log=print) -> dict:
    tiles = [t for t in regions.belt_tiles(belt_key)
             if TileStore(t).has(f"s2ndvi_{S2_YEARS[-1]}") and (OUT_DIR / "tiles" / t["slug"] / "px_idx.npy").exists()]
    if not tiles or not (SAMPLES_DIR / f"{belt_key}.npz").exists():
        log(f"{belt_key}: needs historical.run and historical.sentinel first, skipped")
        return None
    obs = [observed_loss(t) for t in tiles]
    edge_col = FEATURES.index("dist_edge_m")

    features = input_drift(belt_key, np.concatenate([o["X"] for o in obs]))

    by_year = []
    for y in range(BASE_YEAR + 1, S2_YEARS[-1]):
        ys, rs, es = [], [], []
        for o in obs:
            fl = o["first_lost"]
            # still standing at the start of year y, clear views in y and y+1 (needed to call it lost)
            elig = o["ok"] & ((fl == 0) | (fl >= y)) & o["seen"][y] & o["seen"][y + 1]
            ys.append(fl[elig] == y); rs.append(o["risk"][elig]); es.append(-o["X"][elig, edge_col])
        yy, rr, ee = np.concatenate(ys), np.concatenate(rs), np.concatenate(es)
        by_year.append({"year": y, "years_after_forecast": y - BASE_YEAR, "n_pixels": int(len(yy)),
                        "n_lost": int(yy.sum()), "forecast_auc": _auc(yy, rr), "edge_rule_auc": _auc(yy, ee)})

    landscape = []
    for y in S2_YEARS:
        seen = np.concatenate([o["seen"][y] for o in obs])
        green = np.concatenate([o["ndvi"][y] >= GREEN_NDVI for o in obs])
        landscape.append({"year": y, "share_green": round(float(green[seen].mean()), 4) if seen.any() else None,
                          "share_with_clear_view": round(float(seen.mean()), 4)})

    n_large = sum(r["status_2020"] == "large" for r in features)
    n_mod = sum(r["status_2020"] == "moderate" for r in features)
    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "belt": belt_key,
        "tiles": [t["slug"] for t in tiles],
        "method": ("PSI on the training years' weighted deciles (< 0.1 stable, 0.1–0.25 moderate, > 0.25 large); "
                   "skill by year = 2020 forecast AUC on Sentinel-2 loss first seen that year and still seen the next; "
                   f"green = dry-season NDVI ≥ {GREEN_NDVI} on GMW 2020 mangrove."),
        "input_drift": {"features": features, "n_large": n_large, "n_moderate": n_mod,
                        "max_psi_2020": features[0]["psi_2020"], "max_feature": features[0]["feature"]},
        "skill_by_year": by_year,
        "landscape": landscape,
    }
    (OUT_DIR / "belts" / belt_key / "drift.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")

    log(f"  input drift 2020: {n_large} large, {n_mod} moderate; max PSI {features[0]['psi_2020']} "
        f"({features[0]['feature']})")
    log("  forecast AUC by year: " + ", ".join(f"{r['year']} {r['forecast_auc']} (edge {r['edge_rule_auc']})"
                                                for r in by_year))
    log("  green share: " + ", ".join(f"{r['year']} {r['share_green']:.3f}" for r in landscape if r["share_green"]))
    return summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--belts", default="all")
    args = ap.parse_args()
    belts = [b["key"] for b in regions.BELTS] if args.belts == "all" else args.belts.split(",")
    for b in belts:
        print(f"\n=== {b}")
        drift_belt(b)


if __name__ == "__main__":
    main()
