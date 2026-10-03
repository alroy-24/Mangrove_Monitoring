"""
Evidence for checking a real-data alert without a field visit: before / after
image chips and a 12-month signal time series over the alert, from Earth Engine.

  optical  Sentinel-2 true colour, cloud-masked with Cloud Score+, median of the
           clear pixels in a window before first detection / after confirmation
  radar    Sentinel-1 VH (same orbit direction as the tracker), mean over a window;
           bright = vegetation, dark = cleared land or water
  series   mean NDVI (S2) and VH (S1) over the alert footprint, per acquisition

Chips are ~1.6 km squares at 10 m with the alert footprint outlined; cloud-masked
parts stay transparent. PNGs and the series are cached in backend/data/evidence/
(the imagery never changes). `assess` turns the series into plain-language hints
for the reviewer; they are heuristics, not a verdict.
"""

import io
import json
import logging
import threading
from datetime import date, timedelta
from pathlib import Path

logger = logging.getLogger("mangrove_api.evidence")

S2 = "COPERNICUS/S2_SR_HARMONIZED"
CS_PLUS = "GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED"
S1 = "COPERNICUS/S1_GRD"
CHIP_M = 1600           # chip width / height
CHIP_PX = 160           # 10 m pixels
BEFORE_DAYS = 120       # optical: monsoon clouds need a long window
AFTER_DAYS = 90
RADAR_DAYS = 36         # three 12-day revisits
SERIES_DAYS = 365

_lock = threading.Lock()   # one Earth Engine evidence job at a time


class EvidenceError(Exception):
    pass


def _chip_grid(lat: float, lng: float):
    import math
    dlat = CHIP_M / 111_320 / CHIP_PX
    dlng = CHIP_M / (111_320 * math.cos(math.radians(lat))) / CHIP_PX
    return {"lat_max": lat + dlat * CHIP_PX / 2, "lng_min": lng - dlng * CHIP_PX / 2, "dlat": dlat, "dlng": dlng}


def _png(ee, image, g) -> bytes:
    return ee.data.computePixels({
        "expression": image,
        "fileFormat": "PNG",
        "grid": {
            "dimensions": {"width": CHIP_PX, "height": CHIP_PX},
            "affineTransform": {"scaleX": g["dlng"], "shearX": 0, "translateX": g["lng_min"],
                                "shearY": 0, "scaleY": -g["dlat"], "translateY": g["lat_max"]},
            "crsCode": "EPSG:4326",
        },
    })


def _outline(png: bytes, alert: dict, g):
    """Draw the alert footprint on the chip; returns (png, share of the chip with a clear view)."""
    from PIL import Image, ImageDraw
    im = Image.open(io.BytesIO(png)).convert("RGBA")
    clear = sum(1 for a in im.getchannel("A").getdata() if a > 0) / (im.width * im.height)
    x0 = (alert["lng_min"] - g["lng_min"]) / g["dlng"]
    x1 = (alert["lng_max"] - g["lng_min"]) / g["dlng"]
    y0 = (g["lat_max"] - alert["lat_max"]) / g["dlat"]
    y1 = (g["lat_max"] - alert["lat_min"]) / g["dlat"]
    pad = 2
    ImageDraw.Draw(im).rectangle([x0 - pad, y0 - pad, x1 + pad, y1 + pad], outline=(250, 204, 21, 255), width=2)
    out = io.BytesIO()
    im.save(out, format="PNG", optimize=True)
    return out.getvalue(), round(clear, 3)


class EvidenceService:
    def __init__(self, cache_dir: Path, ee_project: str, s1_orbit_fn=None):
        self.dir = cache_dir
        self.ee_project = ee_project
        self._s1_orbit_fn = s1_orbit_fn     # (alert) -> "ASCENDING" | "DESCENDING" | None (tracker's choice there)
        self._ready = False

    @property
    def available(self) -> bool:
        return bool(self.ee_project)

    def _ee(self):
        import ee
        import ee_auth
        if not self._ready:
            ee_auth.initialize(self.ee_project)
            self._ready = True
        return ee

    def path(self, alert_id: int, name: str) -> Path:
        return self.dir / f"alert_{alert_id}" / name

    def get(self, alert: dict) -> dict:
        """Build (or load) the evidence for one alert. Blocking: call from a worker thread."""
        if not self.available:
            raise EvidenceError("Earth Engine is not configured (EE_PROJECT)")
        if alert["source"] != "earth_engine":
            raise EvidenceError("Imagery exists only for real-data alerts")
        meta_path = self.path(alert["id"], "evidence.json")
        if meta_path.exists():
            return json.loads(meta_path.read_text(encoding="utf-8"))
        with _lock:
            if meta_path.exists():
                return json.loads(meta_path.read_text(encoding="utf-8"))
            meta = self._build(alert)
            meta_path.parent.mkdir(parents=True, exist_ok=True)
            meta_path.write_text(json.dumps(meta, indent=1), encoding="utf-8")
            return meta

    def _build(self, a: dict) -> dict:
        ee = self._ee()
        g = _chip_grid(a["lat"], a["lng"])
        first = date.fromisoformat(a["first_detected"])
        after_start = date.fromisoformat(a["confirmed_at"] or a["last_seen"])
        today = date.today()
        rect = ee.Geometry.Rectangle([g["lng_min"], g["lat_max"] - g["dlat"] * CHIP_PX,
                                      g["lng_min"] + g["dlng"] * CHIP_PX, g["lat_max"]], "EPSG:4326", False)
        foot = ee.Geometry.Rectangle([a["lng_min"], a["lat_min"], a["lng_max"], a["lat_max"]], "EPSG:4326", False)
        orbit = (self._s1_orbit_fn(a) if self._s1_orbit_fn else None) or "DESCENDING"

        def s2(since: date, until: date):
            cs = ee.ImageCollection(CS_PLUS).filterBounds(rect).filterDate(since.isoformat(), until.isoformat())
            return (ee.ImageCollection(S2).filterBounds(rect).filterDate(since.isoformat(), until.isoformat())
                    .linkCollection(cs, ["cs"]).map(lambda im: im.updateMask(im.select("cs").gte(0.6))))

        def s1(since: date, until: date):
            return (ee.ImageCollection(S1).filterBounds(rect).filterDate(since.isoformat(), until.isoformat())
                    .filter(ee.Filter.eq("instrumentMode", "IW"))
                    .filter(ee.Filter.listContains("transmitterReceiverPolarisation", "VH"))
                    .filter(ee.Filter.eq("orbitProperties_pass", orbit)).select("VH"))

        windows = {
            "optical_before": (first - timedelta(days=BEFORE_DAYS), first),
            "optical_after": (after_start, min(today, after_start + timedelta(days=AFTER_DAYS))),
            "radar_before": (first - timedelta(days=RADAR_DAYS), first),
            "radar_after": (after_start, min(today, after_start + timedelta(days=RADAR_DAYS))),
        }
        chips = {}
        for name, (since, until) in windows.items():
            until = max(until, since + timedelta(days=1))
            if name.startswith("optical"):
                col = s2(since, until)
                n = col.size().getInfo()
                image = col.median().visualize(bands=["B4", "B3", "B2"], min=0, max=2500, gamma=1.3) if n else None
            else:
                col = s1(since, until)
                n = col.size().getInfo()
                image = col.mean().visualize(min=-25, max=-8, palette=["000000", "ffffff"]) if n else None
            entry = {"since": since.isoformat(), "until": until.isoformat(), "images": n, "file": None}
            if image is not None:
                try:
                    png, entry["clear_share"] = _outline(_png(ee, image, g), a, g)
                    path = self.path(a["id"], f"{name}.png")
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(png)
                    entry["file"] = path.name
                except Exception as exc:          # e.g. every pixel masked by cloud
                    logger.warning("Evidence chip %s for alert %s failed: %s", name, a["id"], exc)
            chips[name] = entry

        series_since = first - timedelta(days=SERIES_DAYS - 60)
        series_until = min(today, first + timedelta(days=60)) + timedelta(days=1)
        series = self._series(ee, s2(series_since, series_until), s1(series_since, series_until), foot)
        return {"alert_id": a["id"], "chip_m": CHIP_M, "orbit": orbit, "chips": chips, "series": series,
                "first_detected": a["first_detected"], "after_from": after_start.isoformat()}

    @staticmethod
    def _series(ee, s2col, s1col, foot) -> list:
        def ndvi(im):
            v = im.normalizedDifference(["B8", "B4"]).reduceRegion(ee.Reducer.mean(), foot, 10).get("nd")
            return ee.Feature(None, {"t": im.date().format("YYYY-MM-dd"), "v": v, "s": "Sentinel-2"})

        def vh(im):
            v = im.reduceRegion(ee.Reducer.mean(), foot, 10).get("VH")
            return ee.Feature(None, {"t": im.date().format("YYYY-MM-dd"), "v": v, "s": "Sentinel-1"})

        feats = ee.FeatureCollection(s2col.map(ndvi)).merge(ee.FeatureCollection(s1col.map(vh)))
        rows = feats.filter(ee.Filter.notNull(["v"])).reduceColumns(
            ee.Reducer.toList(3), ["t", "v", "s"]).get("list").getInfo()
        out = {}
        for t, v, s in rows:                       # one value per day and sensor (mosaicked tiles repeat)
            out[(t, s)] = v
        return [{"date": t, "sensor": s, "value": round(float(v), 4)} for (t, s), v in sorted(out.items())]


def _median(xs):
    xs = sorted(xs)
    n = len(xs)
    return None if not n else (xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2)


def _hint(level: str, code: str, text: str, **params) -> dict:
    """`code` + `params` let the frontend show the hint in the reader's language; `text` is the English."""
    return {"level": level, "code": code, "params": params, "text": text}


def assess(meta: dict) -> list:
    """Plain-language hints from the signal series around an alert (heuristics for the reviewer)."""
    first = date.fromisoformat(meta["first_detected"])
    pre_from = first - timedelta(days=BEFORE_DAYS)
    rows = [(date.fromisoformat(r["date"]), r["sensor"], r["value"]) for r in meta["series"]]
    ndvi_pre = [v for d, s, v in rows if s == "Sentinel-2" and pre_from <= d < first]
    vh_pre = [v for d, s, v in rows if s == "Sentinel-1" and pre_from <= d < first]
    vh_post = [v for d, s, v in rows if s == "Sentinel-1" and d >= first]
    hints = []

    nd = _median(ndvi_pre)
    if nd is not None:
        p = {"ndvi": round(nd, 2), "n": len(ndvi_pre)}
        if nd < 0.2:
            hints.append(_hint("warning", "veg_low",
                f"Little vegetation before detection (median NDVI {nd:.2f} over {len(ndvi_pre)} clear views): "
                "the area may have been cleared before this year, or the 2020 mangrove map is off here.", **p))
        elif nd >= 0.4:
            hints.append(_hint("info", "veg_ok",
                f"Healthy vegetation before detection (median NDVI {nd:.2f} over {len(ndvi_pre)} clear views).", **p))

    base = _median(vh_pre)
    if base is not None and vh_post:
        low = min(vh_post[:2])
        latest = sum(vh_post[-2:]) / len(vh_post[-2:])
        p = {"low": round(low, 1), "latest": round(latest, 1), "base": round(base, 1)}
        if low < -22:
            hints.append(_hint("warning", "water_like",
                f"Radar backscatter fell to {low:.1f} dB, typical of open water: flooding or waterlogging "
                "can look like clearing during the monsoon.", **p))
        if len(vh_post) >= 3 and latest >= base - 1.5:
            hints.append(_hint("warning", "recovered",
                f"Radar signal has recovered (latest {latest:.1f} dB vs {base:.1f} dB before): "
                "a temporary change such as flooding is more likely than clearing.", **p))
        elif latest < base - 3:
            hints.append(_hint("alert", "still_low",
                f"Radar signal still low on the latest passes ({latest:.1f} dB vs {base:.1f} dB before): "
                "consistent with clearing or lasting inundation. Worth a field check.", **p))
    c = meta["chips"].get("optical_after") or {}
    if c.get("images") and c.get("clear_share") is not None and c["clear_share"] < 0.3:
        hints.append(_hint("info", "cloudy_after",
            f"The optical view after detection is mostly cloud ({c['clear_share']:.0%} clear); "
            "rely on radar until the monsoon clears.", clear=round(c["clear_share"] * 100)))
    return hints
