"""
Does a loss model trained on one mangrove belt work on another?

  transfer matrix   train on belt A (its training years), test on belt B's held-out year
  leave one out     train on every other belt pooled, test on the left-out belt

Tests use each belt's held-out year (2018->19) with stable pixels subsampled and
weighted back, so ROC-AUC and "loss caught in the riskiest 10%" stay unbiased.
Reads the samples historical.model saves per belt; writes outputs/real/national.json.

    python -m historical.run --national
"""

import json
from datetime import datetime, timezone

import numpy as np
from sklearn.metrics import roc_auc_score

import regions
from .model import OUT_DIR, SAMPLES_DIR, make_xgb


def _eval(y, s, w) -> dict:
    if y.sum() == 0:
        return None
    order = np.argsort(-s, kind="stable")
    share = np.cumsum(w[order]) / w.sum()
    return {"roc_auc": round(float(roc_auc_score(y, s, sample_weight=w)), 3),
            "loss_caught_top10pct": round(float(y[order][share <= 0.10].sum() / y.sum()), 3)}


def main():
    belts = [b for b in regions.BELTS if (SAMPLES_DIR / f"{b['key']}.npz").exists()]
    if len(belts) < 2:
        raise SystemExit("Need at least two modelled belts — run python -m historical.run first")
    data = {}
    for b in belts:
        with np.load(SAMPLES_DIR / f"{b['key']}.npz") as z:
            data[b["key"]] = {k: z[k] for k in z.files}
    keys = [b["key"] for b in belts]

    def fit(train_keys):
        m = make_xgb()
        m.fit(np.vstack([data[k]["X_train"] for k in train_keys]),
              np.concatenate([data[k]["y_train"] for k in train_keys]))
        return m

    def test_on(model, k):
        d = data[k]
        return _eval(d["y_test"], model.predict_proba(d["X_test"])[:, 1], d["w_test"])

    matrix = []
    for a in keys:
        m = fit([a])
        matrix.append([test_on(m, b) for b in keys])
        print(f"  trained on {a:18s} " + " ".join(f"{(r or {}).get('roc_auc', float('nan')):5.2f}" for r in matrix[-1]),
              flush=True)

    leave_one_out = {}
    for k in keys:
        leave_one_out[k] = test_on(fit([o for o in keys if o != k]), k)
        own = matrix[keys.index(k)][keys.index(k)]
        print(f"  {k:18s} own {own['roc_auc'] if own else '–'}  others pooled "
              f"{leave_one_out[k]['roc_auc'] if leave_one_out[k] else '–'}", flush=True)

    out = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "belts": [{"key": b["key"], "name": b["name"]} for b in belts],
        "matrix": matrix,                  # matrix[i][j]: trained on belts[i], tested on belts[j]
        "leave_one_out": leave_one_out,
        "note": "Held-out year 2018->19 in every belt; stable test pixels subsampled and weighted back.",
    }
    (OUT_DIR / "national.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(f"Wrote {OUT_DIR / 'national.json'}")


if __name__ == "__main__":
    main()
