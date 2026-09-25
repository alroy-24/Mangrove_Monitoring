"""
Near-real-time mangrove loss tracking.

A scene source yields satellite passes (Sentinel-1 / Sentinel-2) as vegetation
arrays; the LossDetector compares each pass against a rolling per-sensor
baseline and emits alert events. The simulated source stands in for Google
Earth Engine until a GEE account is connected — both produce the same Scene.
"""

from .grid import AnalysisGrid
from .detector import LossDetector, DetectionEvent
from .simulator import Scene, SimulatedSceneSource

__all__ = [
    "AnalysisGrid", "LossDetector", "DetectionEvent",
    "Scene", "SimulatedSceneSource",
]
