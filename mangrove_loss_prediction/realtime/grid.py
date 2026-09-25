"""
Pixel <-> geographic coordinate helpers for the analysis grid.

Pixel area is derived from the actual bounding box, not assumed: over the
Vasai–Konkan box (4° lat × 1.2° lng on a 256×256 grid) one pixel is roughly
1.7 km × 0.5 km ≈ 85 ha.
"""

import math
import numpy as np

M_PER_DEG_LAT = 111_320.0


class AnalysisGrid:
    """Row 0 is the northern edge (lat_max); column 0 is the western edge (lng_min)."""

    def __init__(self, lat_bounds: tuple, lng_bounds: tuple, shape: tuple = (256, 256)):
        self.lat_min, self.lat_max = lat_bounds
        self.lng_min, self.lng_max = lng_bounds
        self.h, self.w = shape
        self.dlat = (self.lat_max - self.lat_min) / self.h
        self.dlng = (self.lng_max - self.lng_min) / self.w

    @classmethod
    def from_resolution(cls, lat_bounds: tuple, lng_bounds: tuple, resolution_m: float) -> "AnalysisGrid":
        mid_lat = math.radians(sum(lat_bounds) / 2)
        h = math.ceil((lat_bounds[1] - lat_bounds[0]) * M_PER_DEG_LAT / resolution_m)
        w = math.ceil((lng_bounds[1] - lng_bounds[0]) * M_PER_DEG_LAT * math.cos(mid_lat) / resolution_m)
        return cls(lat_bounds, lng_bounds, (h, w))

    @property
    def shape(self) -> tuple:
        return (self.h, self.w)

    def row_lat(self, row: float) -> float:
        return self.lat_max - (row + 0.5) * self.dlat

    def col_lng(self, col: float) -> float:
        return self.lng_min + (col + 0.5) * self.dlng

    def pixel_area_ha(self, row: float) -> float:
        lat = self.row_lat(row)
        height_m = self.dlat * M_PER_DEG_LAT
        width_m  = self.dlng * M_PER_DEG_LAT * math.cos(math.radians(lat))
        return height_m * width_m / 10_000.0

    def mask_area_ha(self, mask: np.ndarray) -> float:
        per_row = mask.astype(bool).sum(axis=1)
        return float(sum(n * self.pixel_area_ha(r) for r, n in enumerate(per_row) if n))

    def describe_pixels(self, flat_idx: np.ndarray) -> dict:
        """Centroid, bounding box and area of a set of flat pixel indices."""
        rows, cols = np.divmod(flat_idx, self.w)
        area = float(sum(self.pixel_area_ha(r) for r in rows))
        return {
            "lat": round(self.row_lat(rows.mean()), 5),
            "lng": round(self.col_lng(cols.mean()), 5),
            "lat_min": round(self.lat_max - (rows.max() + 1) * self.dlat, 5),
            "lat_max": round(self.lat_max - rows.min() * self.dlat, 5),
            "lng_min": round(self.lng_min + cols.min() * self.dlng, 5),
            "lng_max": round(self.lng_min + (cols.max() + 1) * self.dlng, 5),
            "area_ha": round(area, 2),
            "n_pixels": int(len(flat_idx)),
        }
