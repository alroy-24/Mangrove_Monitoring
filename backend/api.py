"""
FastAPI backend for Mangrove Monitor — Vasai–Konkan Coast
Serves pre-generated pipeline outputs as JSON + image endpoints.
"""

import json
import logging
import sys
import os
import pickle
import numpy as np
import pandas as pd
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%Y-%m-%dT%H:%M:%S",
)
logger = logging.getLogger("mangrove_api")

import importlib.util

# shap costs ~60 MB when imported, and only /api/predict uses it: load on first use.
SHAP_AVAILABLE = importlib.util.find_spec("shap") is not None
_shap = None


def _get_shap():
    global _shap, SHAP_AVAILABLE
    if _shap is None and SHAP_AVAILABLE:
        try:
            import shap
            _shap = shap
        except ImportError:        # e.g. a native dependency blocked by Windows Smart App Control
            SHAP_AVAILABLE = False
    return _shap

FEATURE_NAMES = [
    "ndvi_trend", "distance_to_urban", "distance_to_coast",
    "previous_loss_count", "water_proximity", "current_mangrove",
    "aquaculture_proximity", "elevation_proxy", "mangrove_fragmentation",
]

# ── Path setup ────────────────────────────────────────────────────────────────
BACKEND_DIR = Path(__file__).parent
PROJECT_DIR = BACKEND_DIR.parent / "mangrove_loss_prediction"
sys.path.insert(0, str(PROJECT_DIR))

OUTPUT_DIR = PROJECT_DIR / "outputs"
MODEL_DIR  = PROJECT_DIR / "models"

from live import router as live_router, on_startup as live_startup, on_shutdown as live_shutdown  # noqa: E402
from realtime.grid import AnalysisGrid  # noqa: E402
from historical_routes import router as real_router  # noqa: E402
from assistant import router as assistant_router  # noqa: E402
from config import RISK_THRESHOLDS  # noqa: E402


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await live_startup()
    yield
    await live_shutdown()


app = FastAPI(title="Mangrove Monitor API", version="1.0.0", lifespan=lifespan)

_cors_raw = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in _cors_raw.split(",")],
    allow_methods=["*"],
    allow_headers=["*"],
)


app.include_router(live_router)
app.include_router(real_router)
app.include_router(assistant_router)


@app.exception_handler(Exception)
async def _global_error_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error: %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


# ── Lazy-loaded model ─────────────────────────────────────────────────────────
def get_model():
    """The trained risk model; reloaded automatically after the pipeline is re-run."""
    model_path = MODEL_DIR / "risk_model.pkl"
    bundle = _load_cached(model_path, lambda p: pickle.loads(p.read_bytes()))
    if bundle is None:
        logger.warning("Model not found at %s — using heuristic fallback", model_path)
    return bundle


# ── Pipeline outputs (written by main.py; reloaded when the files change) ─────
FEATURE_LABELS = {
    "ndvi_trend":             "NDVI Trend",
    "distance_to_urban":      "Distance to Urban",
    "distance_to_coast":      "Distance to Coast",
    "previous_loss_count":    "Previous Loss Count",
    "water_proximity":        "Water Proximity",
    "current_mangrove":       "Current Status",
    "aquaculture_proximity":  "Aquaculture Distance",
    "elevation_proxy":        "Elevation Risk",
    "mangrove_fragmentation": "Fragmentation",
}

_file_cache: dict = {}


def _load_cached(path: Path, loader):
    """Load a file once and again only when its mtime changes."""
    if not path.exists():
        return None
    mtime = path.stat().st_mtime
    hit = _file_cache.get(path)
    if hit is None or hit[0] != mtime:
        hit = (mtime, loader(path))
        _file_cache[path] = hit
    return hit[1]


def get_summary() -> dict:
    summary = _load_cached(OUTPUT_DIR / "pipeline_summary.json",
                           lambda p: json.loads(p.read_text(encoding="utf-8")))
    if summary is None:
        raise HTTPException(status_code=503, detail="pipeline_summary.json not found — run main.py first")
    return summary

# ── Endpoints ──────────────────────────────────────────────────────────────────

@app.get("/api/health")
def health():
    summary_path = OUTPUT_DIR / "pipeline_summary.json"
    real_index = OUTPUT_DIR / "real" / "index.json"
    belts = json.loads(real_index.read_text(encoding="utf-8"))["belts"] if real_index.exists() else []
    return {
        "status": "ok",
        "real_outputs_available": real_index.exists(),
        "real_belts": [b["key"] for b in belts],
        "demo_model_loaded": get_model() is not None,
        "demo_outputs_available": summary_path.exists(),
    }


@app.get("/api/coverage")
def coverage():
    """Mangrove coverage per year (pixels and hectares)."""
    s = get_summary()
    return {
        "years": s["years"],
        "data": s["coverage"],
        "region": s["region"],
        "lat_bounds": s["lat_bounds"],
        "lng_bounds": s["lng_bounds"],
        "grid_shape": s["grid_shape"],
        "pixel_area_ha": s["pixel_area_ha"],
        "data_source": s["data_source"],
    }


@app.get("/api/changes")
def changes():
    """Loss/gain per period (pixels and hectares)."""
    s = get_summary()
    return {"periods": s["changes"], "data_source": s["data_source"]}


@app.get("/api/risk-summary")
def risk_summary():
    """Forecast risk zone distribution over current mangrove pixels."""
    risk = get_summary()["risk"]
    if risk is None:
        raise HTTPException(status_code=503, detail="No risk forecast — the model was not trained")
    z = risk["zones"]
    return {
        **risk,
        "total_pixels": risk["total_px"],
        "summary": (f"Of {risk['total_px']:,} mangrove pixels in {risk['forecast_from_year']}, "
                    f"{z['low']['pct']}% are low-risk, {z['medium']['pct']}% medium "
                    f"and {z['high']['pct']}% high-risk for loss by the next survey."),
    }


@app.get("/api/features")
def features():
    """Feature statistics from the extracted feature CSV."""
    csv_path = OUTPUT_DIR / "features.csv"
    if not csv_path.exists():
        return {"error": "features.csv not found — run main.py first", "stats": {}}

    df = pd.read_csv(csv_path)
    stats = df.describe().round(4).to_dict()
    return {"columns": df.columns.tolist(), "stats": stats, "row_count": len(df)}


@app.get("/api/model-info")
def model_info():
    """Model configuration and honestly evaluated metrics from the last pipeline run."""
    s = get_summary()
    m = s["model"]
    if m is None:
        raise HTTPException(status_code=503, detail="Model not trained — run main.py")
    return {
        **m,
        **m["params"],
        "metrics": m["test_metrics"],
        "feature_importances": [
            {"feature": FEATURE_LABELS.get(d["feature"], d["feature"]), "key": d["feature"],
             "importance": d["importance"]}
            for d in m["feature_importances"]
        ],
        "data_source": s["data_source"],
        "generated_at": s["generated_at"],
    }


class PredictRequest(BaseModel):
    ndvi_trend: float = Field(..., ge=-0.5, le=0.5)
    distance_to_urban: float = Field(..., ge=0.0, le=200.0)
    distance_to_coast: float = Field(..., ge=0.0, le=200.0)
    previous_loss_count: int = Field(..., ge=0, le=5)
    water_proximity: float = Field(..., ge=-1.0, le=1.0)
    current_mangrove: int = Field(..., ge=0, le=1)
    aquaculture_proximity: float = Field(default=30.0, ge=0.0, le=100.0)
    elevation_proxy: float = Field(default=0.4, ge=0.0, le=1.0)
    mangrove_fragmentation: int = Field(default=0, ge=0, le=1)


@app.post("/api/predict")
def predict(req: PredictRequest):
    """Predict mangrove loss risk for given feature values, with SHAP explanations."""
    bundle = get_model()
    shap_values: dict = {}
    expected_value: float = 0.2

    if req.current_mangrove == 0:
        # The model is trained on mangrove pixels only: with no mangrove there is nothing to lose.
        prob = 0.0
        shap_values = {n: 0.0 for n in FEATURE_NAMES}
        expected_value = 0.0
    elif bundle is None:
        # Heuristic fallback — also doubles as SHAP proxy
        contribs = {
            "ndvi_trend":              round(max(0.0, -req.ndvi_trend) * 0.26, 4),
            "distance_to_urban":       round(max(0.0, (100 - req.distance_to_urban) / 100) * 0.18, 4),
            "distance_to_coast":       round(max(0.0, (50 - req.distance_to_coast) / 50) * 0.08, 4),
            "previous_loss_count":     round((req.previous_loss_count / 5) * 0.06, 4),
            "water_proximity":         0.0,
            "current_mangrove":        round(-req.current_mangrove * 0.05, 4),
            "aquaculture_proximity":   round(max(0.0, (50 - req.aquaculture_proximity) / 50) * 0.20, 4),
            "elevation_proxy":         round(req.elevation_proxy * 0.14, 4),
            "mangrove_fragmentation":  round(req.mangrove_fragmentation * 0.07, 4),
        }
        prob = min(float(sum(contribs.values())), 1.0)
        shap_values = contribs
        expected_value = 0.0
    else:
        model, scaler = bundle["model"], bundle["scaler"]
        X = np.array([[
            req.ndvi_trend, req.distance_to_urban, req.distance_to_coast,
            req.previous_loss_count, req.water_proximity, req.current_mangrove,
            req.aquaculture_proximity, req.elevation_proxy, req.mangrove_fragmentation,
        ]])
        X_scaled = scaler.transform(X)
        prob = float(model.predict_proba(X_scaled)[0][1])

        shap = _get_shap()
        if shap is not None:
            try:
                explainer = shap.TreeExplainer(model)
                sv = explainer.shap_values(X_scaled)
                # Binary classifier returns list [class0_shap, class1_shap]
                vals = sv[1][0] if isinstance(sv, list) else sv[0]
                ev   = (explainer.expected_value[1]
                        if isinstance(explainer.expected_value, (list, np.ndarray))
                        else explainer.expected_value)
                shap_values = {n: round(float(v), 4) for n, v in zip(FEATURE_NAMES, vals)}
                expected_value = round(float(ev), 4)
            except Exception:
                pass

        if not shap_values:
            # Proxy: feature_importance × scaled_input direction
            fi = model.feature_importances_
            shap_values = {
                n: round(float(fi[i] * X_scaled[0][i]) * 0.5, 4)
                for i, n in enumerate(FEATURE_NAMES)
            }

    if prob < 0.33:
        level, color = "Low", "green"
        recommendation = "Area appears stable. Continue regular monitoring."
    elif prob < 0.67:
        level, color = "Medium", "yellow"
        recommendation = "Moderate risk detected. Consider preventive measures and increased monitoring frequency."
    else:
        level, color = "High", "red"
        recommendation = "High risk of mangrove loss. Urgent conservation intervention recommended."

    logger.info("predict risk_level=%s prob=%.1f", level, round(prob * 100, 1))
    return {
        "probability": round(prob * 100, 1),
        "risk_level": level,
        "color": color,
        "recommendation": recommendation,
        "shap_values": shap_values,
        "expected_value": expected_value,
        "shap_available": SHAP_AVAILABLE,
        "inputs": req.model_dump(),
    }


IMAGE_MAP = {
    # Matplotlib charts (for dashboard panels)
    "mangrove_map_2020":   "mangrove_map_2020.png",
    "mangrove_map_2021":   "mangrove_map_2021.png",
    "mangrove_map_2023":   "mangrove_map_2023.png",
    "mangrove_map_2025":   "mangrove_map_2025.png",
    "change_map_2020_2021":"change_map_2020_2021.png",
    "change_map_2021_2023":"change_map_2021_2023.png",
    "change_map_2023_2025":"change_map_2023_2025.png",
    "risk_heatmap":        "risk_heatmap.png",
    "risk_zones":          "risk_zones.png",
    "change_timeline":     "change_timeline.png",
    # Transparent RGBA overlays for Leaflet ImageOverlay
    "mangrove_map_2020_overlay":    "mangrove_map_2020_overlay.png",
    "mangrove_map_2021_overlay":    "mangrove_map_2021_overlay.png",
    "mangrove_map_2023_overlay":    "mangrove_map_2023_overlay.png",
    "mangrove_map_2025_overlay":    "mangrove_map_2025_overlay.png",
    "change_map_2020_2021_overlay": "change_map_2020_2021_overlay.png",
    "change_map_2021_2023_overlay": "change_map_2021_2023_overlay.png",
    "change_map_2023_2025_overlay": "change_map_2023_2025_overlay.png",
    "risk_heatmap_overlay":         "risk_heatmap_overlay.png",
    "risk_zones_overlay":           "risk_zones_overlay.png",
}


@app.get("/api/map-image/{image_type}")
def map_image(image_type: str):
    """Serve generated PNG maps."""
    filename = IMAGE_MAP.get(image_type)
    if not filename:
        raise HTTPException(status_code=404, detail=f"Unknown image type: {image_type}")
    path = OUTPUT_DIR / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"Image not found — run main.py first: {filename}")
    return FileResponse(str(path), media_type="image/png")


# ── Analytics endpoints ────────────────────────────────────────────────────────

# Carbon and ecosystem-value constants (shared with the real-data endpoints). Areas come from
# the pipeline summary, where pixel area is computed from the study-area bounds (not assumed).
from valuation import (  # noqa: E402
    C_STOCK_TC_HA, CO2_PER_TC, SEQ_RATE_TCO2_HA, CARBON_PRICE_INR, ESV, ESV_TOTAL,
    carbon_metrics as _carbon_metrics,
)


def _yearly_area_ha() -> dict:
    """{year: mangrove area in ha} from the last pipeline run."""
    return {int(y): v["area_ha"] for y, v in get_summary()["coverage"].items()}


@app.get("/api/analytics/carbon")
def analytics_carbon():
    """Carbon sequestration metrics per year."""
    areas = _yearly_area_ha()
    first, last = min(areas), max(areas)
    yearly    = {yr: _carbon_metrics(ha) for yr, ha in areas.items()}
    current   = yearly[last]
    lost_ha   = max(0.0, areas[first] - areas[last])
    lost_tco2 = lost_ha * C_STOCK_TC_HA * CO2_PER_TC

    return {
        "yearly": yearly,
        "first_year": first,
        "last_year": last,
        "summary": {
            "total_area_ha_2025":        current["area_ha"],
            "total_carbon_stock_tco2":   current["carbon_stock_tco2"],
            "annual_sequestration_tco2": current["annual_seq_tco2"],
            "carbon_lost_tco2_since_2020": round(lost_tco2, 0),
            "equivalent_cars_off_road":  round(lost_tco2 / 4.6, 0),  # avg car = 4.6 tCO2/yr
            "carbon_value_inr_per_year": current["carbon_value_inr"],
        },
        "constants": {
            "pixel_area_ha": get_summary()["pixel_area_ha"],
            "carbon_stock_tc_per_ha": C_STOCK_TC_HA,
            "co2_per_tc": CO2_PER_TC,
            "seq_rate_tco2_per_ha_yr": SEQ_RATE_TCO2_HA,
            "carbon_price_inr_per_tco2": CARBON_PRICE_INR,
        },
        "data_source": get_summary()["data_source"],
    }


@app.get("/api/analytics/economic")
def analytics_economic():
    """Ecosystem services economic value per year."""
    areas = _yearly_area_ha()
    yearly = {}
    for yr, ha in areas.items():
        yearly[yr] = {
            "area_ha": round(ha, 2),
            "fisheries_inr":          round(ha * ESV["fisheries"], 0),
            "coastal_protection_inr": round(ha * ESV["coastal_protection"], 0),
            "carbon_market_inr":      round(ha * ESV["carbon_market"], 0),
            "biodiversity_inr":       round(ha * ESV["biodiversity"], 0),
            "total_inr":              round(ha * ESV_TOTAL, 0),
            "total_usd":              round(ha * ESV_TOTAL / 83, 0),  # approx USD
        }

    current_ha = areas[max(areas)]
    lost_ha    = max(0.0, areas[min(areas)] - current_ha)

    return {
        "yearly": yearly,
        "esv_per_ha": ESV,
        "esv_total_per_ha": ESV_TOTAL,
        "summary": {
            "total_annual_value_inr":    round(current_ha * ESV_TOTAL, 0),
            "annual_lost_value_inr":     round(lost_ha * ESV_TOTAL, 0),
            "fisheries_value_inr":       round(current_ha * ESV["fisheries"], 0),
            "coastal_protection_inr":    round(current_ha * ESV["coastal_protection"], 0),
        },
    }


@app.get("/api/analytics/correlations")
def analytics_correlations():
    """
    Simulated correlation data: rainfall vs gain, urban expansion vs loss rate,
    population density vs loss rate. Values are synthetic but ecologically plausible
    for the Vasai–Konkan region.
    """
    # Monthly rainfall (mm) for Konkan coast + corresponding monthly gain (pixels)
    # Monsoon: June-Sept high rainfall → mangrove recovery
    rainfall_vs_gain = [
        {"month": "Jan", "rainfall_mm": 2,   "gain_px": 8},
        {"month": "Feb", "rainfall_mm": 1,   "gain_px": 5},
        {"month": "Mar", "rainfall_mm": 3,   "gain_px": 6},
        {"month": "Apr", "rainfall_mm": 8,   "gain_px": 10},
        {"month": "May", "rainfall_mm": 42,  "gain_px": 22},
        {"month": "Jun", "rainfall_mm": 580, "gain_px": 88},
        {"month": "Jul", "rainfall_mm": 820, "gain_px": 112},
        {"month": "Aug", "rainfall_mm": 690, "gain_px": 98},
        {"month": "Sep", "rainfall_mm": 320, "gain_px": 64},
        {"month": "Oct", "rainfall_mm": 85,  "gain_px": 28},
        {"month": "Nov", "rainfall_mm": 18,  "gain_px": 14},
        {"month": "Dec", "rainfall_mm": 4,   "gain_px": 9},
    ]

    # District-level urban growth rate (%) vs mangrove loss rate (px/year)
    urban_vs_loss = [
        {"district": "Vasai-Virar",  "urban_growth_pct": 8.2, "loss_px_yr": 142},
        {"district": "Raigad",       "urban_growth_pct": 4.1, "loss_px_yr": 78},
        {"district": "Ratnagiri",    "urban_growth_pct": 2.3, "loss_px_yr": 45},
        {"district": "Sindhudurg",   "urban_growth_pct": 1.5, "loss_px_yr": 28},
        {"district": "Thane Coast",  "urban_growth_pct": 6.8, "loss_px_yr": 115},
        {"district": "Alibag",       "urban_growth_pct": 3.2, "loss_px_yr": 58},
        {"district": "Dapoli",       "urban_growth_pct": 1.8, "loss_px_yr": 34},
        {"district": "Malvan",       "urban_growth_pct": 1.2, "loss_px_yr": 22},
    ]

    # Population density (per km²) vs 5-year loss percentage
    pop_vs_loss = [
        {"zone": "Vasai North",   "pop_density": 4200, "loss_pct_5yr": 3.8},
        {"zone": "Versova",       "pop_density": 3800, "loss_pct_5yr": 3.2},
        {"zone": "Uran",          "pop_density": 1850, "loss_pct_5yr": 2.1},
        {"zone": "Alibag Town",   "pop_density": 920,  "loss_pct_5yr": 1.4},
        {"zone": "Shrivardhan",   "pop_density": 480,  "loss_pct_5yr": 0.9},
        {"zone": "Ratnagiri",     "pop_density": 1100, "loss_pct_5yr": 1.8},
        {"zone": "Devgad",        "pop_density": 280,  "loss_pct_5yr": 0.5},
        {"zone": "Malvan",        "pop_density": 350,  "loss_pct_5yr": 0.6},
        {"zone": "Sindhudurg",    "pop_density": 190,  "loss_pct_5yr": 0.3},
    ]

    # NDVI health index trend (per year) — region-wide average
    ndvi_trend = [
        {"year": 2020, "ndvi_mean": 0.612, "ndvi_min": 0.41, "ndvi_max": 0.78},
        {"year": 2021, "ndvi_mean": 0.618, "ndvi_min": 0.42, "ndvi_max": 0.79},
        {"year": 2022, "ndvi_mean": 0.609, "ndvi_min": 0.40, "ndvi_max": 0.77},
        {"year": 2023, "ndvi_mean": 0.621, "ndvi_min": 0.43, "ndvi_max": 0.80},
        {"year": 2024, "ndvi_mean": 0.604, "ndvi_min": 0.39, "ndvi_max": 0.76},
        {"year": 2025, "ndvi_mean": 0.598, "ndvi_min": 0.38, "ndvi_max": 0.75},
    ]

    return {
        "rainfall_vs_gain":    rainfall_vs_gain,
        "urban_vs_loss":       urban_vs_loss,
        "pop_density_vs_loss": pop_vs_loss,
        "ndvi_trend":          ndvi_trend,
        "correlation_coefficients": {
            "rainfall_gain":      0.94,
            "urban_loss":         0.97,
            "population_loss":    0.96,
            "ndvi_coverage":      0.82,
        },
    }


# ── Download endpoints ─────────────────────────────────────────────────────────

@app.get("/api/download/features-csv")
def download_features():
    path = OUTPUT_DIR / "features.csv"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Run main.py to generate features.csv")
    return FileResponse(str(path), media_type="text/csv",
                        headers={"Content-Disposition": "attachment; filename=mangrove_features_vasai_konkan.csv"})


@app.get("/api/download/summary-report")
def download_report():
    path = OUTPUT_DIR / "summary_report.txt"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Run main.py to generate summary_report.txt")
    return FileResponse(str(path), media_type="text/plain",
                        headers={"Content-Disposition": "attachment; filename=mangrove_summary_report.txt"})


@app.get("/api/download/map-png/{image_type}")
def download_map(image_type: str):
    filename = IMAGE_MAP.get(image_type)
    if not filename:
        raise HTTPException(status_code=404, detail=f"Unknown image type: {image_type}")
    path = OUTPUT_DIR / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="Run main.py to generate maps")
    return FileResponse(str(path), media_type="image/png",
                        headers={"Content-Disposition": f"attachment; filename={filename}"})


# ── Zone query endpoint ────────────────────────────────────────────────────────

class ZoneQueryRequest(BaseModel):
    lat_min: float = Field(..., ge=-90.0, le=90.0)
    lat_max: float = Field(..., ge=-90.0, le=90.0)
    lng_min: float = Field(..., ge=-180.0, le=180.0)
    lng_max: float = Field(..., ge=-180.0, le=180.0)


@app.post("/api/risk-zone-query")
def risk_zone_query(req: ZoneQueryRequest):
    """
    Risk stats for a bounding box drawn on the map, read from the model's
    forecast risk map: only mangrove pixels whose centre lies inside the box count.
    """
    s = get_summary()
    risk_map = _load_cached(OUTPUT_DIR / "risk_map.npy", np.load)
    zones    = _load_cached(OUTPUT_DIR / "risk_zones.npy", np.load)
    if risk_map is None or zones is None:
        raise HTTPException(status_code=503, detail="Risk map not found — run main.py first")

    grid = AnalysisGrid(tuple(s["lat_bounds"]), tuple(s["lng_bounds"]), zones.shape)
    lats = np.array([grid.row_lat(r) for r in range(grid.h)])
    lngs = np.array([grid.col_lng(c) for c in range(grid.w)])
    rows = (lats >= req.lat_min) & (lats <= req.lat_max)
    cols = (lngs >= req.lng_min) & (lngs <= req.lng_max)
    if not rows.any() or not cols.any():
        raise HTTPException(status_code=400, detail="Zone is outside the study area bounds.")

    in_box = np.outer(rows, cols)
    counts = {name: int(((zones == z) & in_box).sum()) for z, name in enumerate(["low", "medium", "high"])}
    total_px = sum(counts.values())
    area_ha  = grid.mask_area_ha(in_box & (zones >= 0))

    mean_risk = float(risk_map[in_box & (zones >= 0)].mean()) if total_px else 0.0
    low_t, med_t = RISK_THRESHOLDS["low"], RISK_THRESHOLDS["medium"]
    dominant = "High" if mean_risk > med_t else "Medium" if mean_risk > low_t else "Low"

    logger.info(
        "zone-query lat=[%.2f,%.2f] lng=[%.2f,%.2f] mangrove_px=%d mean_risk=%.3f",
        req.lat_min, req.lat_max, req.lng_min, req.lng_max, total_px, mean_risk,
    )
    return {
        "zone": {
            "lat_min": round(req.lat_min, 4),
            "lat_max": round(req.lat_max, 4),
            "lng_min": round(req.lng_min, 4),
            "lng_max": round(req.lng_max, 4),
        },
        "total_pixels": total_px,
        "area_ha": round(area_ha, 2),
        "risk_distribution": {
            name: {"pixels": n, "pct": round(n / total_px * 100, 1) if total_px else 0.0}
            for name, n in counts.items()
        },
        "mean_risk": round(mean_risk, 4),
        "dominant_risk": dominant,
        "carbon_stock_tco2": round(area_ha * C_STOCK_TC_HA * CO2_PER_TC, 0),
        "annual_value_inr":  round(area_ha * ESV_TOTAL, 0),
    }
