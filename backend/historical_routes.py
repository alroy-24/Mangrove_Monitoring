"""
/api/real/* — the real-data pipeline across India's mangrove belts (GMW v3 to 2020, then GMW 2020
updated with Sentinel-2 loss to 2026; 30 m).
Serves what `python -m historical.run` writes to outputs/real/:

    index.json                  belts, tiles and national totals
    national.json               cross-belt transfer experiments
    belts/<belt>/summary.json   evaluation, forecast, drivers, restoration, per-tile stats
    belts/<belt>/model.json     the belt's XGBoost model (explanations and /predict)
    tiles/<slug>/...            map overlays + per-pixel arrays (historical/outputs.py)

Explanations are TreeSHAP contributions in log-odds, computed on request from the
stored features, with the negative-sampling correction added to the bias.
"""

import json
import re
from collections import OrderedDict
from pathlib import Path
from typing import Dict, Optional

import numpy as np
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from realtime.grid import AnalysisGrid
from valuation import CONSTANTS, CO2_PER_TC, C_STOCK_TC_HA, ESV_TOTAL, carbon_metrics, economic_metrics

REAL_DIR = Path(__file__).resolve().parent.parent / "mangrove_loss_prediction" / "outputs" / "real"

router = APIRouter(prefix="/api/real", tags=["real-data"])

ZONE_NAMES = ["low", "medium", "high"]
MAX_EXPLAIN = 20_000          # pixels explained per zone query (random sample above this)
ARRAY_CACHE_BYTES = 120 * 2**20


# ── Loading (reloads when the pipeline rewrites a file) ──────────────────────

_json_cache: dict = {}
_arr_cache: "OrderedDict[Path, tuple]" = OrderedDict()
_boosters: dict = {}


def _json(path: Path, missing: str):
    if not path.exists():
        raise HTTPException(status_code=503, detail=missing)
    mtime = path.stat().st_mtime
    hit = _json_cache.get(path)
    if hit is None or hit[0] != mtime:
        hit = (mtime, json.loads(path.read_text(encoding="utf-8")))
        _json_cache[path] = hit
    return hit[1]


def _arr(path: Path) -> np.ndarray:
    """Small per-pixel arrays, kept in a byte-capped LRU (read fully: no file locks on Windows)."""
    mtime = path.stat().st_mtime
    hit = _arr_cache.get(path)
    if hit is not None and hit[0] == mtime:
        _arr_cache.move_to_end(path)
        return hit[1]
    arr = np.load(path)
    _arr_cache[path] = (mtime, arr)
    while sum(a.nbytes for _, a in _arr_cache.values()) > ARRAY_CACHE_BYTES and len(_arr_cache) > 1:
        _arr_cache.popitem(last=False)
    return arr


def _rows(path: Path, positions: np.ndarray) -> np.ndarray:
    """Rows of a large array via a short-lived memory map (released right after)."""
    mm = np.load(path, mmap_mode="r")
    try:
        return np.asarray(mm[positions], dtype=np.float32)
    finally:
        del mm


def index() -> dict:
    return _json(REAL_DIR / "index.json", "Real-data outputs not found — run python -m historical.run")


def belt_summary(belt: str) -> dict:
    if not re.fullmatch(r"[a-z_]+", belt):
        raise HTTPException(status_code=404, detail="Unknown belt")
    return _json(REAL_DIR / "belts" / belt / "summary.json", f"Belt {belt!r} has not been modelled")


def _booster(belt: str):
    import xgboost as xgb
    path = REAL_DIR / "belts" / belt / "model.json"
    mtime = path.stat().st_mtime
    hit = _boosters.get(belt)
    if hit is None or hit[0] != mtime:
        b = xgb.Booster()
        b.load_model(str(path))
        hit = (mtime, b)
        _boosters[belt] = hit
    return hit[1]


def _contribs(belt: str, X: np.ndarray) -> np.ndarray:
    import xgboost as xgb
    c = _booster(belt).predict(xgb.DMatrix(X.astype(np.float32)), pred_contribs=True)
    c[:, -1] += belt_summary(belt)["explain"]["prior_logit_shift"]
    return c


# ── Tiles ────────────────────────────────────────────────────────────────────

class Tile:
    def __init__(self, belt: str, row: dict):
        self.belt, self.row, self.slug = belt, row, row["slug"]
        self.grid = AnalysisGrid(tuple(row["lat_bounds"]), tuple(row["lng_bounds"]), tuple(row["grid_shape"]))
        self.dir = REAL_DIR / "tiles" / self.slug
        self.px_ha = row.get("pixel_area_ha") or self.grid.pixel_area_ha(self.grid.h / 2)

    def a(self, name: str) -> np.ndarray:
        return _arr(self.dir / f"{name}.npy")

    def flat(self, lat: float, lng: float) -> Optional[int]:
        g = self.grid
        r, c = int((g.lat_max - lat) / g.dlat), int((lng - g.lng_min) / g.dlng)
        return r * g.w + c if 0 <= r < g.h and 0 <= c < g.w else None

    def box(self, lat_min, lat_max, lng_min, lng_max):
        g = self.grid
        r0 = int(np.clip(np.floor((g.lat_max - lat_max) / g.dlat), 0, g.h))
        r1 = int(np.clip(np.ceil((g.lat_max - lat_min) / g.dlat), 0, g.h))
        c0 = int(np.clip(np.floor((lng_min - g.lng_min) / g.dlng), 0, g.w))
        c1 = int(np.clip(np.ceil((lng_max - g.lng_min) / g.dlng), 0, g.w))
        return r0, r1, c0, c1

    def in_box(self, name: str, box) -> np.ndarray:
        """Positions in a sorted flat-index array whose pixel lies in the row/col box."""
        r0, r1, c0, c1 = box
        idx = self.a(name)
        w = self.grid.w
        s, e = np.searchsorted(idx, r0 * w), np.searchsorted(idx, r1 * w)
        cols = idx[s:e] % w
        return s + np.flatnonzero((cols >= c0) & (cols < c1))


def _tiles() -> list:
    return [Tile(b["key"], row) for b in index()["belts"] for row in belt_summary(b["key"])["tiles"]]


def _tile(slug: str) -> Tile:
    for t in _tiles():
        if t.slug == slug:
            return t
    raise HTTPException(status_code=404, detail="Unknown tile")


def tile_at(lat: float, lng: float) -> Optional[Tile]:
    for t in _tiles():
        (a, b), (c, d) = t.row["lat_bounds"], t.row["lng_bounds"]
        if a <= lat < b and c <= lng < d:
            return t
    return None


def _zone_name(p: float, thresholds: dict) -> str:
    return "high" if p >= thresholds["high"] else "medium" if p >= thresholds["medium"] else "low"


def _drivers(belt: str, contrib: np.ndarray, X: Optional[np.ndarray] = None) -> list:
    """Per-feature contributions (mean over rows), largest effect first."""
    s = belt_summary(belt)["explain"]
    mean_c = contrib[:, :-1].mean(axis=0)
    out = []
    for j in np.argsort(-np.abs(mean_c)):
        key = s["features"][j]
        d = {"key": key, "feature": s["labels"][key], "contrib": round(float(mean_c[j]), 3),
             "odds_factor": round(float(np.exp(mean_c[j])), 2)}
        if X is not None:
            d["value"] = round(float(X[:, j].mean()), 3)
        out.append(d)
    return out


# ── Endpoints ────────────────────────────────────────────────────────────────

@router.get("/index")
def real_index():
    return index()


@router.get("/belts/{belt}")
def real_belt(belt: str):
    return belt_summary(belt)


@router.get("/belts/{belt}/sentinel")
def real_sentinel(belt: str):
    """Forward test of the 2020 forecast against Sentinel-2-observed loss 2021-2026."""
    belt_summary(belt)                                   # 404/503 for unknown belts
    return _json(REAL_DIR / "belts" / belt / "sentinel_validation.json",
                 "No Sentinel-2 validation for this belt — python -m historical.sentinel")


@router.get("/belts/{belt}/drift")
def real_drift(belt: str):
    """Is the forecast still fit? Input drift, skill by year, greenness, and refreshed-input backtests."""
    belt_summary(belt)
    return _json(REAL_DIR / "belts" / belt / "drift.json", "No drift check for this belt — python -m historical.drift")


@router.get("/national")
def real_national():
    return _json(REAL_DIR / "national.json", "Cross-belt experiments not run — python -m historical.run --national")


_OVERLAY_RE = re.compile(r"(risk|restoration|s2loss|gmw_\d{4}|change_\d{4}_\d{4})(_lo)?")   # _lo: 240 m pooled


@router.get("/tiles/{slug}/overlay/{name}.png")
def real_overlay(slug: str, name: str):
    if not _OVERLAY_RE.fullmatch(name):
        raise HTTPException(status_code=404, detail="Unknown overlay")
    path = _tile(slug).dir / f"{name}.png"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Overlay not generated")
    return FileResponse(str(path), media_type="image/png", headers={"Cache-Control": "public, max-age=600"})


@router.get("/tiles/{slug}/risk.tif")
def real_geotiff(slug: str):
    path = _tile(slug).dir / "risk.tif"
    if not path.exists():
        raise HTTPException(status_code=404, detail="GeoTIFF not generated")
    return FileResponse(str(path), media_type="image/tiff",
                        headers={"Content-Disposition": f"attachment; filename=mangrove_loss_risk_{slug}.tif"})


@router.get("/sites")
def real_sites(belt: Optional[str] = None, limit: int = Query(default=60, ge=1, le=500)):
    """Restoration candidate sites, best first (across one belt or all)."""
    sites = []
    for t in _tiles():
        if belt and t.belt != belt:
            continue
        path = t.dir / "sites.json"
        if path.exists():
            for s in _json(path, ""):
                sites.append({**s, "tile": t.slug, "tile_name": t.row["name"], "belt": t.belt})
    sites.sort(key=lambda s: -s["area_ha"] * s["mean_score"])
    return {"sites": sites[:limit]}


@router.get("/pixel")
def real_pixel(lat: float, lng: float):
    """Everything known about one 30 m pixel: forecast, why, GMW history, restoration class."""
    t = tile_at(lat, lng)
    if t is None:
        return {"inside": False}
    flat = t.flat(lat, lng)
    s = belt_summary(t.belt)
    years = index()["years"]
    out = {"inside": True, "tile": t.slug, "tile_name": t.row["name"], "belt": t.belt, "belt_name": s["name"],
           "forecast": f"{s['forecast']['from_year']}→{s['forecast']['to_year']}"}

    hidx = t.a("hist_idx")
    pos = int(np.searchsorted(hidx, flat))
    bits = int(t.a("hist_bits")[pos]) if pos < len(hidx) and hidx[pos] == flat else 0
    out["mangrove_years"] = [y for k, y in enumerate(years) if bits >> k & 1]

    idx = t.a("px_idx")
    pos = int(np.searchsorted(idx, flat))
    out["mangrove"] = bool(pos < len(idx) and idx[pos] == flat)
    if out["mangrove"]:
        p = float(t.a("px_risk")[pos])
        X = _rows(t.dir / "px_X.npy", np.array([pos]))
        out["risk"] = round(p, 4)
        out["zone"] = _zone_name(p, s["forecast"]["thresholds"])
        out["drivers"] = _drivers(t.belt, _contribs(t.belt, X), X)

    ridx = t.a("rest_idx")
    pos = int(np.searchsorted(ridx, flat))
    cls = int(t.a("rest_cls")[pos]) if pos < len(ridx) and ridx[pos] == flat else 0
    out["restoration"] = [None, "medium", "high"][cls]
    return out


class Box(BaseModel):
    lat_min: float = Field(..., ge=-90.0, le=90.0)
    lat_max: float = Field(..., ge=-90.0, le=90.0)
    lng_min: float = Field(..., ge=-180.0, le=180.0)
    lng_max: float = Field(..., ge=-180.0, le=180.0)


def zone_stats(b: Box, explain: bool = True) -> Optional[dict]:
    """Risk, drivers, GMW history and restoration for mangrove pixels inside a box (any number of tiles)."""
    years = index()["years"]
    tiles = [t for t in _tiles()
             if t.row["lat_bounds"][0] < b.lat_max and t.row["lat_bounds"][1] > b.lat_min
             and t.row["lng_bounds"][0] < b.lng_max and t.row["lng_bounds"][1] > b.lng_min]
    if not tiles:
        return None
    counts = np.zeros(3, np.int64)
    area = expected = risk_sum = 0.0
    history = np.zeros(len(years))
    restore = {"medium": 0.0, "high": 0.0}
    contrib_sum, contrib_n, driver_belts = None, 0, set()
    thresholds = forecast = None
    rng = np.random.default_rng(0)
    for t in tiles:
        s = belt_summary(t.belt)
        thresholds = s["forecast"]["thresholds"]
        forecast = f"{s['forecast']['from_year']}→{s['forecast']['to_year']}"
        box = t.box(b.lat_min, b.lat_max, b.lng_min, b.lng_max)
        pos = t.in_box("px_idx", box)
        risk = t.a("px_risk")[pos].astype(np.float32)
        z = (risk >= thresholds["medium"]).astype(int) + (risk >= thresholds["high"]).astype(int)
        counts += np.bincount(z, minlength=3)
        area += len(pos) * t.px_ha
        expected += float(risk.sum()) * t.px_ha
        risk_sum += float(risk.sum())

        hpos = t.in_box("hist_idx", box)
        bits = t.a("hist_bits")[hpos]
        history += np.array([((bits >> k) & 1).sum() for k in range(len(years))]) * t.px_ha
        rpos = t.in_box("rest_idx", box)
        cls = t.a("rest_cls")[rpos]
        restore["medium"] += float((cls == 1).sum()) * t.px_ha
        restore["high"] += float((cls == 2).sum()) * t.px_ha

        if explain and len(pos):
            pick = pos[z >= 1] if (z >= 1).any() else pos       # explain the risky pixels, else all
            if len(pick) > MAX_EXPLAIN:
                pick = np.sort(rng.choice(pick, MAX_EXPLAIN, replace=False))
            c = _contribs(t.belt, _rows(t.dir / "px_X.npy", pick))
            if contrib_sum is None:
                contrib_sum = np.zeros(c.shape[1])
            contrib_sum += c.sum(axis=0)
            contrib_n += len(c)
            driver_belts.add(t.belt)

    total = int(counts.sum())
    mean_risk = risk_sum / total if total else 0.0
    dominant = ("High" if mean_risk >= thresholds["high"] else "Medium" if mean_risk >= thresholds["medium"] else "Low")
    drivers = None
    if contrib_n:
        belt = sorted(driver_belts)[0]
        drivers = _drivers(belt, (contrib_sum / contrib_n)[None, :])
    return {
        "zone": b.model_dump(),
        "tiles": [{"slug": t.slug, "name": t.row["name"], "belt": t.belt} for t in tiles],
        "total_pixels": total,
        "area_ha": round(area, 2),
        "risk_distribution": {n: {"pixels": int(counts[k]), "pct": round(float(counts[k]) / total * 100, 1) if total else 0.0}
                              for k, n in enumerate(ZONE_NAMES)},
        "mean_risk": round(mean_risk, 4),
        "expected_loss_ha": round(expected, 2),
        "dominant_risk": dominant,
        "drivers": drivers,
        "history_ha": {str(y): round(float(v), 1) for y, v in zip(years, history)},
        "restoration_ha": {k: round(v, 1) for k, v in restore.items()},
        "carbon_stock_tco2": round(area * C_STOCK_TC_HA * CO2_PER_TC, 0),
        "annual_value_inr": round(area * ESV_TOTAL, 0),
        "source": "real",
        "forecast": forecast,
        "year_sources": index().get("year_sources"),
    }


@router.post("/zone-query")
def real_zone_query(b: Box):
    if b.lat_min >= b.lat_max or b.lng_min >= b.lng_max:
        raise HTTPException(status_code=400, detail="Zone bounds are empty")
    out = zone_stats(b)
    if out is None:
        raise HTTPException(status_code=400, detail="Zone is outside every mapped region.")
    return out


class PredictRequest(BaseModel):
    belt: str
    features: Dict[str, float]


@router.post("/predict")
def real_predict(req: PredictRequest):
    """The belt's loss model on hand-set feature values, with per-feature contributions."""
    s = belt_summary(req.belt)
    names = s["explain"]["features"]
    missing = [n for n in names if n not in req.features]
    if missing:
        raise HTTPException(status_code=422, detail=f"Missing features: {', '.join(missing)}")
    X = np.array([[req.features[n] for n in names]], np.float32)
    c = _contribs(req.belt, X)
    p = float(1 / (1 + np.exp(-c.sum())))
    base = float(1 / (1 + np.exp(-c[0, -1])))
    zone = _zone_name(p, s["forecast"]["thresholds"])
    return {
        "belt": req.belt, "probability": round(p, 5), "zone": zone,
        "base_probability": round(base, 5),
        "drivers": _drivers(req.belt, c, X),
        "thresholds": s["forecast"]["thresholds"],
    }


@router.get("/belts/{belt}/examples")
def real_examples(belt: str):
    """Real pixels to start the Predict page from: the riskiest, a medium-risk and a typical one."""
    s = belt_summary(belt)
    tiles = [Tile(belt, row) for row in s["tiles"]]
    risks = [t.a("px_risk").astype(np.float32) for t in tiles]
    allr = np.concatenate(risks)
    if not len(allr):
        return {"examples": []}
    starts = np.cumsum([0] + [len(r) for r in risks])
    targets = {"Riskiest pixel": int(np.argmax(allr)),
               "Medium risk": int(np.argmin(np.abs(allr - 2 * s["forecast"]["thresholds"]["medium"]))),
               "Typical pixel": int(np.argmin(np.abs(allr - np.median(allr))))}
    out = []
    for label, g in targets.items():
        k = int(np.searchsorted(starts, g, side="right") - 1)
        t, pos = tiles[k], g - int(starts[k])
        flat = int(t.a("px_idx")[pos])
        r, c = divmod(flat, t.grid.w)
        X = _rows(t.dir / "px_X.npy", np.array([pos]))[0]
        out.append({"label": label, "tile_name": t.row["name"], "lat": round(t.grid.row_lat(r), 5),
                    "lng": round(t.grid.col_lng(c), 5), "risk": round(float(t.a("px_risk")[pos]), 4),
                    "features": {k: round(float(v), 3) for k, v in zip(s["explain"]["features"], X)}})
    return {"examples": out}


@router.get("/analytics")
def real_analytics(belt: str = "all"):
    """Area, carbon and ecosystem value per GMW year, for one belt or all of them."""
    idx = index()
    if belt == "all":
        area = idx["totals"]["area_ha"]
        name = "All mapped belts"
    else:
        area = belt_summary(belt)["gmw_area_ha"]
        name = belt_summary(belt)["name"]
    years = sorted(int(y) for y in area)
    first, last = years[0], years[-1]
    lost_ha = max(0.0, area[str(first)] - area[str(last)])
    return {
        "name": name, "years": years,
        "carbon": {y: carbon_metrics(area[str(y)]) for y in years},
        "economic": {y: economic_metrics(area[str(y)]) for y in years},
        "net_change_ha": round(area[str(last)] - area[str(first)], 1),
        "carbon_lost_tco2": round(lost_ha * C_STOCK_TC_HA * CO2_PER_TC, 0),
        "year_sources": idx.get("year_sources"),
        "gmw_last_year": idx.get("gmw_last_year", last),
        "constants": CONSTANTS,
    }


@router.get("/tile-stats")
def real_tile_stats():
    """Per-tile loss rate and context, for cross-tile driver comparisons."""
    rows = []
    for b in index()["belts"]:
        for t in belt_summary(b["key"])["tiles"]:
            if t.get("context"):
                rows.append({"slug": t["slug"], "name": t["name"], "belt": b["key"], "belt_name": b["name"],
                             "coast": b["coast"],
                             "area_ha": t["gmw_area_ha"][str(index()["last_year"])], **t["context"]})
    return {"tiles": rows}


# ── Used by the live tracker ─────────────────────────────────────────────────

def risk_in_box(lat_min, lat_max, lng_min, lng_max) -> Optional[dict]:
    """Forecast risk of the mangrove pixels inside a small box (a live alert's footprint)."""
    t = tile_at((lat_min + lat_max) / 2, (lng_min + lng_max) / 2)
    if t is None:
        return None
    pos = t.in_box("px_idx", t.box(lat_min, lat_max, lng_min, lng_max))
    if not len(pos):
        return {"tile": t.slug, "mangrove_px": 0}
    risk = t.a("px_risk")[pos].astype(np.float32)
    th = belt_summary(t.belt)["forecast"]["thresholds"]
    return {"tile": t.slug, "mangrove_px": int(len(pos)), "mean_risk": round(float(risk.mean()), 4),
            "max_risk": round(float(risk.max()), 4), "zone": _zone_name(float(risk.mean()), th)}


def tile_risk_distribution(slug: str) -> Optional[dict]:
    """Background: share of a tile's mangrove in each risk class, and its mean risk."""
    try:
        t = _tile(slug)
    except HTTPException:
        return None
    risk = t.a("px_risk").astype(np.float32)
    th = belt_summary(t.belt)["forecast"]["thresholds"]
    z = (risk >= th["medium"]).astype(int) + (risk >= th["high"]).astype(int)
    n = max(1, len(risk))
    return {"mean_risk": round(float(risk.mean()), 4), "mangrove_px": int(len(risk)),
            "share": {name: round(float((z == k).sum()) / n, 4) for k, name in enumerate(ZONE_NAMES)}}
