"""
Does deep learning with spatial context beat the per-pixel model?

A small U-Net sees 64×64-pixel windows (~2 km at 30 m) of the same 10 features the
XGBoost model uses, plus the last three GMW maps before year t as channels (so it
can learn temporal patterns, the role a ConvLSTM would play over a longer series).
It predicts, for every mangrove pixel in the window, whether the pixel is lost by
t+1 and still gone at the next map: the XGBoost label exactly. Three networks are
trained with different seeds; each is scored, and their mean probability is the result.

Same split as historical.model: trained on 2007→08 … 2017→18, scored on the
held-out 2018→19 over every mangrove pixel of the belt, so the ROC-AUC is directly
comparable with the belt's XGBoost row. CPU only (~15 minutes for Konkan).

    python -m historical.cnn --belts konkan,kachchh   (or all)
"""

import argparse
import json
import time
from datetime import datetime, timezone

import numpy as np

import regions
from .features import FEATURES, features_at, load_layers
from .gmw import GMW_YEARS, load_gmw
from .model import OUT_DIR, SEED, TEST_PERIOD, TRAIN_PERIODS, score

PATCH = 64
PATCHES_PER_PERIOD = 70         # per tile and training period; half centred on lost pixels
EPOCHS = 12
BATCH = 32
POS_WEIGHT = 8.0
N_SEEDS = 3
N_CHANNELS = len(FEATURES) + 3


def _channels(year: int, maps: dict, layers, res_m: float) -> np.ndarray:
    """Normalised feature stack [C, H, W] (float16) for year t."""
    f = features_at(year, maps, layers, res_m)
    ch = []
    for name in FEATURES:
        v = f[name]
        if name.endswith("_m") and name != "elevation_m":
            v = np.log1p(v) / np.log1p(10_000.0)
        elif name == "years_mangrove":
            v = v / 10.0
        elif name == "elevation_m":
            v = np.clip(v, -10, 60) / 60.0
        ch.append(v.astype(np.float16))
    past = [y for y in GMW_YEARS if y <= year][-3:]
    past = [past[0]] * (3 - len(past)) + past
    ch += [maps[y].astype(np.float16) for y in reversed(past)]      # t, previous map, the one before
    return np.stack(ch)


def _labels(t0, t1, t2, maps) -> np.ndarray:
    """1 lost (persistent), 0 kept, -1 ignored (not mangrove at t, or back by the next map)."""
    now = maps[t0] == 1
    lost = now & (maps[t1] == 0)
    y = np.full(now.shape, -1, np.int8)
    y[now] = 0
    y[lost & (maps[t2] == 0)] = 1
    y[lost & (maps[t2] == 1)] = -1
    return y


def _patches(X, y, rng, n):
    h, w = y.shape
    half = PATCH // 2
    lost = np.argwhere(y[half:h - half, half:w - half] == 1) + half
    mang = np.argwhere(y[half:h - half, half:w - half] >= 0) + half
    if not len(mang):
        return [], []
    centres = []
    if len(lost):
        centres += [lost[i] for i in rng.integers(0, len(lost), n // 2)]
    centres += [mang[i] for i in rng.integers(0, len(mang), n - len(centres))]
    xs, ys = [], []
    for r, c in centres:
        xs.append(X[:, r - half:r + half, c - half:c + half])
        ys.append(y[r - half:r + half, c - half:c + half])
    return xs, ys


def make_net():
    import torch.nn as nn

    def block(i, o):
        return nn.Sequential(nn.Conv2d(i, o, 3, padding=1), nn.BatchNorm2d(o), nn.ReLU(inplace=True),
                             nn.Conv2d(o, o, 3, padding=1), nn.BatchNorm2d(o), nn.ReLU(inplace=True))

    class UNet(nn.Module):
        def __init__(self):
            super().__init__()
            self.e1, self.e2, self.e3 = block(N_CHANNELS, 24), block(24, 48), block(48, 96)
            self.pool = nn.MaxPool2d(2)
            self.up2, self.d2 = nn.ConvTranspose2d(96, 48, 2, stride=2), block(96, 48)
            self.up1, self.d1 = nn.ConvTranspose2d(48, 24, 2, stride=2), block(48, 24)
            self.out = nn.Conv2d(24, 1, 1)

        def forward(self, x):
            import torch
            a = self.e1(x)
            b = self.e2(self.pool(a))
            c = self.e3(self.pool(b))
            b = self.d2(torch.cat([self.up2(c), b], 1))
            a = self.d1(torch.cat([self.up1(b), a], 1))
            return self.out(a)[:, 0]

    return UNet()


def _train(X_tr, y_tr, rng, log, label: str):
    import torch
    net = make_net()
    opt = torch.optim.Adam(net.parameters(), lr=1e-3, weight_decay=1e-4)
    loss_fn = torch.nn.BCEWithLogitsLoss(reduction="none", pos_weight=torch.tensor(POS_WEIGHT))
    n = len(X_tr)
    for epoch in range(EPOCHS):
        net.train()
        order = torch.randperm(n)
        total = 0.0
        for i in range(0, n, BATCH):
            idx = order[i:i + BATCH]
            xb, yb = X_tr[idx].float(), y_tr[idx]
            k = int(rng.integers(0, 4))                         # random rotation + flip
            xb, yb = torch.rot90(xb, k, (2, 3)), torch.rot90(yb, k, (1, 2))
            if rng.random() < 0.5:
                xb, yb = torch.flip(xb, (3,)), torch.flip(yb, (2,))
            valid = (yb >= 0).float()
            loss = (loss_fn(net(xb), yb.clamp(min=0)) * valid).sum() / valid.sum().clamp(min=1)
            opt.zero_grad()
            loss.backward()
            opt.step()
            total += loss.item() * len(idx)
        if epoch == EPOCHS - 1 or epoch % 4 == 0:
            log(f"  {label} epoch {epoch + 1}/{EPOCHS}: loss {total / n:.4f}")
    net.eval()
    return net


def _predict_tile(net, X: np.ndarray, chunk: int = 512, pad: int = 32) -> np.ndarray:
    """Fully convolutional inference in overlapping chunks (edges of each chunk discarded)."""
    import torch
    C, h, w = X.shape
    out = np.zeros((h, w), np.float32)
    with torch.no_grad():
        for r in range(0, h, chunk):
            for c in range(0, w, chunk):
                r0, c0 = max(0, r - pad), max(0, c - pad)
                r1, c1 = min(h, r + chunk + pad), min(w, c + chunk + pad)
                # U-Net pools twice: pad the window to a multiple of 4
                ph, pw = (-(r1 - r0)) % 4, (-(c1 - c0)) % 4
                win = np.pad(X[:, r0:r1, c0:c1].astype(np.float32), ((0, 0), (0, ph), (0, pw)), mode="edge")
                p = torch.sigmoid(net(torch.from_numpy(win)[None]))[0].numpy()
                rr, cc = min(chunk, h - r), min(chunk, w - c)
                out[r:r + rr, c:c + cc] = p[r - r0:r - r0 + rr, c - c0:c - c0 + cc]
    return out


def run(belt_key: str, log=print) -> dict:
    import torch
    torch.manual_seed(SEED)
    torch.set_num_threads(max(1, torch.get_num_threads() - 1))
    rng = np.random.default_rng(SEED)
    tiles = regions.belt_tiles(belt_key)
    t_start = time.time()

    # 1. Training patches from every tile and training period
    xs, ys = [], []
    for t in tiles:
        maps, layers = load_gmw(t), load_layers(t)
        for t0, t1, t2 in TRAIN_PERIODS:
            X = _channels(t0, maps, layers, t["resolution_m"])
            px, py = _patches(X, _labels(t0, t1, t2, maps), rng, PATCHES_PER_PERIOD)
            xs += px; ys += py
            del X
        log(f"  patches from {t['name']}: {len(xs)} so far")
    X_tr = torch.from_numpy(np.stack(xs))                     # float16: converted per batch
    y_tr = torch.from_numpy(np.stack(ys).astype(np.float32))
    del xs, ys

    # 2. Train N_SEEDS networks (different initialisation and batch order)
    nets = []
    for k in range(N_SEEDS):
        torch.manual_seed(SEED + k)
        nets.append(_train(X_tr, y_tr, np.random.default_rng(SEED + k), log, f"seed {k + 1}/{N_SEEDS}"))
    n = len(X_tr)

    # 3. Score on the held-out year over every mangrove pixel of the belt: each seed, and their mean
    ys_te, ps_te, per_tile = [], [[] for _ in nets], {}
    for t in tiles:
        maps, layers = load_gmw(t), load_layers(t)
        t0, t1, t2 = TEST_PERIOD
        y = _labels(t0, t1, t2, maps)
        X = _channels(t0, maps, layers, t["resolution_m"])
        m = y >= 0
        ys_te.append(y[m].astype(np.int8))
        tile_ps = []
        for j, net in enumerate(nets):
            p = _predict_tile(net, X)[m]
            ps_te[j].append(p)
            tile_ps.append(p)
        del X
        mean_p = np.mean(tile_ps, axis=0)
        per_tile[t["slug"]] = score(y[m].astype(np.int8), mean_p, 0.09) if y[m].sum() >= 10 else None
    y_all = np.concatenate(ys_te)
    seed_ps = [np.concatenate(ps) for ps in ps_te]
    seeds = [score(y_all, p, 0.09) for p in seed_ps]
    result = score(y_all, np.mean(seed_ps, axis=0), 0.09)
    aucs = [r["roc_auc"] for r in seeds]

    summary_path = OUT_DIR / "belts" / belt_key / "summary.json"
    xgb = json.loads(summary_path.read_text(encoding="utf-8"))["results"].get("XGBoost") if summary_path.exists() else None
    out = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "belt": belt_key,
        "model": f"U-Net, {N_CHANNELS} channels (10 features + last 3 GMW maps), {PATCH}×{PATCH} px windows",
        "train_patches": int(n), "epochs": EPOCHS, "seeds": N_SEEDS,
        "seed_roc_auc": aucs, "seed_roc_auc_mean": round(float(np.mean(aucs)), 3),
        "seed_roc_auc_sd": round(float(np.std(aucs)), 3),
        "note": "result = mean of the seeds' probabilities",
        "test_period": f"{TEST_PERIOD[0]}-{TEST_PERIOD[1]}",
        "result": result, "per_tile": per_tile,
        "xgboost_same_test": xgb,
        "runtime_s": round(time.time() - t_start),
    }
    (OUT_DIR / "belts" / belt_key / "cnn.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    merge_into_summary(belt_key)
    log(f"  U-Net held-out AUC {result['roc_auc']} (seeds {aucs}; XGBoost {xgb['roc_auc'] if xgb else '–'}), "
        f"top10% {result['loss_caught_top10pct']} ({out['runtime_s']}s)")
    return out


CNN_ROW = "U-Net (spatial CNN)"


def merge_into_summary(belt_key: str):
    """Add the CNN's held-out score to the belt summary's model table (idempotent)."""
    cnn_path = OUT_DIR / "belts" / belt_key / "cnn.json"
    summary_path = OUT_DIR / "belts" / belt_key / "summary.json"
    if not (cnn_path.exists() and summary_path.exists()):
        return
    s = json.loads(summary_path.read_text(encoding="utf-8"))
    s["results"][CNN_ROW] = json.loads(cnn_path.read_text(encoding="utf-8"))["result"]
    summary_path.write_text(json.dumps(s, indent=1), encoding="utf-8")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--belts", default="konkan", help="comma-separated belt keys, or 'all'")
    args = ap.parse_args()
    keys = [b["key"] for b in regions.BELTS] if args.belts == "all" else args.belts.split(",")
    for key in keys:
        print(f"=== {key}", flush=True)
        run(key, log=lambda m: print(m, flush=True))
