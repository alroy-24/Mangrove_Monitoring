"""
Configuration settings for Mangrove Loss Prediction project
"""

import os

# Study Area
STUDY_AREA = "Vasai–Konkan Coast, Maharashtra"
LATITUDE_BOUNDS = (15.5, 19.5)
LONGITUDE_BOUNDS = (72.7, 73.9)

# Temporal Configuration
START_YEAR = 2020
END_YEAR = 2025
YEARS = [2020, 2021, 2023, 2025]

# Satellite Data
SATELLITE = "Sentinel-2"
BAND_CONFIG = {
    "red": 3,
    "green": 2,
    "blue": 1,
    "nir": 4,
    "swir": 11
}

# NDVI Thresholds
NDVI_THRESHOLD_MANGROVE = 0.5  # Classify as mangrove if NDVI > threshold
NDVI_THRESHOLD_VEGETATION = 0.4

# Classification Settings
RF_N_ESTIMATORS = 100
RF_MAX_DEPTH = 20
RANDOM_STATE = 42

# XGBoost settings
XGB_N_ESTIMATORS     = 300
XGB_MAX_DEPTH        = 6
XGB_LEARNING_RATE    = 0.05
XGB_SUBSAMPLE        = 0.8
XGB_COLSAMPLE_BYTREE = 0.8

# Training enhancements
USE_SMOTE         = True  # SMOTE class balancing (requires imbalanced-learn)
SPATIAL_CV_BLOCKS = 4     # N for N×N spatial block cross-validation grid

# Feature Engineering
DISTANCE_BUFFER_URBAN = 5000  # meters
DISTANCE_BUFFER_COAST = 10000  # meters

# Risk Classification
RISK_THRESHOLDS = {
    "low": 0.33,
    "medium": 0.67,
    "high": 1.0
}

# File Paths
DATA_DIR = "./data"
OUTPUT_DIR = "./outputs"
MODELS_DIR = "./models"

# Live tracking with real Sentinel data (Google Earth Engine)
# Processed at 30 m over a focused hotspot: the full Konkan box above at 30 m
# would be ~60M pixels per pass. Add further regions the same way.
LIVE_REGION = {
    "name":         "Mumbai–Thane creeks",
    "lat_bounds":   (18.85, 19.50),
    "lng_bounds":   (72.75, 73.10),
    "resolution_m": 30,
}
# Any tile from regions.py can be tracked instead: LIVE_REGION=<slug> in backend/.env
# (e.g. sundarbans_east). Changing it starts real-data tracking afresh for that tile.
if os.getenv("LIVE_REGION"):
    from regions import live_region
    LIVE_REGION = live_region(os.environ["LIVE_REGION"])

# Regions tracked together, one per belt: the tile with the highest 2026→27 forecast loss in
# its belt. Override with LIVE_REGIONS=<slug>,<slug>,... (LIVE_REGION=<slug> tracks just one).
# Each region keeps its own saved state, so adding one leaves the others' alerts untouched.
LIVE_REGIONS = ["mumbai_thane_creeks", "kori_creek_north", "sundarbans_central",
                "krishna_mouth", "bhitarkanika", "north_andaman",
                "goa_estuaries", "muthupet"]          # southern belts added 2026-11-18
if os.getenv("LIVE_REGIONS"):
    LIVE_REGIONS = [s.strip() for s in os.environ["LIVE_REGIONS"].split(",") if s.strip()]
elif os.getenv("LIVE_REGION"):
    LIVE_REGIONS = [os.environ["LIVE_REGION"].strip()]
LIVE_BACKFILL_DAYS = 120   # history processed on first start (builds the baseline)
LIVE_POLL_HOURS    = 6     # how often to check Earth Engine for new passes

# Global Mangrove Watch (GMW v3.0) settings
GMW_CACHE_DIR = "./data/gmw_cache"   # cached clipped arrays go here
USE_GMW_DATA  = True                  # set False to skip network attempt entirely
