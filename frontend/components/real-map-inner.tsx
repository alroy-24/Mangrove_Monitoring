"use client";

import { useEffect, useRef, useState } from "react";
import {
  MapContainer, TileLayer, LayersControl, ImageOverlay, Rectangle, CircleMarker, Popup, Tooltip,
  useMap, useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import { real } from "@/lib/api";
import type { IndexTile, OverlayFile, OverlayName, PixelInfo, RestorationSite, ZoneBounds } from "@/lib/api";
import type { LatLngBounds } from "@/lib/belts";
import { tileBounds } from "@/lib/belts";

const INDIA: LatLngBounds = [[8, 67.5], [24.5, 93.5]];
const DETAIL_ZOOM = 12;    // from here on show the 30 m overlays; below it the 240 m pooled ones
const ZONE_COLOR: Record<string, string> = { low: "#16A34A", medium: "#D97706", high: "#DC2626" };

function InvalidateSize() {
  const map = useMap();
  useEffect(() => { setTimeout(() => map.invalidateSize(), 100); }, [map]);
  return null;
}

function ZoomWatch({ onZoom }: { onZoom: (z: number) => void }) {
  const map = useMap();
  useEffect(() => { onZoom(map.getZoom()); }, [map, onZoom]);
  useMapEvents({ zoomend: (e) => onZoom(e.target.getZoom()) });
  return null;
}

function FitTo({ bounds }: { bounds: LatLngBounds | null }) {
  const map = useMap();
  const key = JSON.stringify(bounds);
  useEffect(() => {
    map.flyToBounds(bounds ?? INDIA, { duration: 0.8, padding: [16, 16] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map]);
  return null;
}

/** "1996, 2007–2010, 2015–2026": runs of consecutive map years collapsed. */
function yearsText(years: number[]): string {
  if (!years.length) return "never mapped as mangrove";
  const runs: number[][] = [];
  for (const y of years) {
    const run = runs[runs.length - 1];
    if (run && y === run[run.length - 1] + 1) run.push(y);
    else runs.push([y]);
  }
  return `mangrove in ${runs.map((r) => (r.length > 1 ? `${r[0]}–${r[r.length - 1]}` : `${r[0]}`)).join(", ")}`;
}

function PixelPopup() {
  const [pos, setPos] = useState<L.LatLng | null>(null);
  const [info, setInfo] = useState<PixelInfo | null>(null);
  useMapEvents({
    click: (e) => {
      setPos(e.latlng);
      setInfo(null);
      real.pixel(e.latlng.lat, e.latlng.lng).then(setInfo).catch(() => setInfo({ inside: false }));
    },
  });
  if (!pos) return null;
  return (
    <Popup position={pos} eventHandlers={{ remove: () => setPos(null) }} maxWidth={320}>
      <div style={{ fontSize: 12.5, lineHeight: 1.45, minWidth: 230 }}>
        <p style={{ color: "#64748B" }}>{pos.lat.toFixed(5)}°N, {pos.lng.toFixed(5)}°E</p>
        {!info && <p>Loading…</p>}
        {info && !info.inside && <p>Outside the mapped mangrove regions.</p>}
        {info && info.inside && (
          <>
            <p style={{ fontWeight: 600, marginTop: 2 }}>{info.tile_name}</p>
            <p style={{ color: "#64748B" }}>30 m pixel · {yearsText(info.mangrove_years)}</p>
            {info.mangrove && info.risk != null && info.zone && (
              <>
                <p style={{ marginTop: 6 }}>
                  <b style={{ color: ZONE_COLOR[info.zone] }}>{(info.risk * 100).toFixed(1)}%</b> chance of loss{" "}
                  {info.forecast} · <b style={{ color: ZONE_COLOR[info.zone] }}>{info.zone} risk</b>
                </p>
                <p style={{ fontWeight: 600, marginTop: 6 }}>Why (strongest effects)</p>
                <ul style={{ margin: 0, paddingLeft: 0, listStyle: "none" }}>
                  {info.drivers!.slice(0, 4).map((d) => (
                    <li key={d.key} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span>{d.contrib > 0 ? "▲" : "▼"} {d.feature}</span>
                      <span style={{ color: d.contrib > 0 ? "#DC2626" : "#16A34A", fontVariantNumeric: "tabular-nums" }}>
                        ×{d.odds_factor.toFixed(2)}
                      </span>
                    </li>
                  ))}
                </ul>
                <p style={{ color: "#94A3B8", fontSize: 11, marginTop: 4 }}>×N = how many times the odds of loss change</p>
              </>
            )}
            {!info.mangrove && info.mangrove_years.length > 0 && (
              <p style={{ marginTop: 6 }}>
                Not mangrove in {info.forecast.slice(0, 4)} (last mapped as mangrove in {Math.max(...info.mangrove_years)}).
              </p>
            )}
            {info.restoration && (
              <p style={{ marginTop: 6, color: "#6D28D9" }}>Restoration candidate · {info.restoration} suitability</p>
            )}
          </>
        )}
      </div>
    </Popup>
  );
}

function DrawRect({ onComplete }: { onComplete: (b: ZoneBounds) => void }) {
  const map = useMap();
  const start = useRef<L.LatLng | null>(null);
  const rect = useRef<L.Rectangle | null>(null);

  useEffect(() => {
    map.getContainer().style.cursor = "crosshair";
    return () => {
      map.getContainer().style.cursor = "";
      if (rect.current) { map.removeLayer(rect.current); rect.current = null; }
    };
  }, [map]);

  useMapEvents({
    click(e) {
      if (!start.current) {
        start.current = e.latlng;
        rect.current = L.rectangle(L.latLngBounds(e.latlng, e.latlng),
          { color: "#2563EB", weight: 2, dashArray: "6 3", fillOpacity: 0.08 }).addTo(map);
        return;
      }
      const b = L.latLngBounds(start.current, e.latlng);
      start.current = null;
      rect.current?.setBounds(b);
      rect.current?.setStyle({ dashArray: undefined, fillOpacity: 0.12 });
      onComplete({ lat_min: b.getSouth(), lat_max: b.getNorth(), lng_min: b.getWest(), lng_max: b.getEast() });
    },
    mousemove(e) {
      if (start.current && rect.current) rect.current.setBounds(L.latLngBounds(start.current, e.latlng));
    },
  });
  return null;
}

export type RealMapProps = {
  tiles: IndexTile[];
  overlay: OverlayName | null;
  focus: LatLngBounds | null;
  drawMode?: boolean;
  onZoneSelect?: (b: ZoneBounds) => void;
  sites?: RestorationSite[];
  selectedSite?: number | null;
  height?: number;
};

export default function RealMapInner({
  tiles, overlay, focus, drawMode = false, onZoneSelect, sites = [], selectedSite = null, height = 520,
}: RealMapProps) {
  const [zoom, setZoom] = useState(8);
  const file: OverlayFile | null = overlay ? (zoom >= DETAIL_ZOOM ? overlay : `${overlay}_lo`) : null;
  return (
    <MapContainer bounds={focus ?? INDIA} style={{ width: "100%", height }} scrollWheelZoom preferCanvas>
      <InvalidateSize />
      <ZoomWatch onZoom={setZoom} />
      <FitTo bounds={focus} />
      <LayersControl position="topright">
        <LayersControl.BaseLayer checked name="Satellite">
          <TileLayer
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            attribution="Tiles &copy; Esri &mdash; Esri, i-cubed, USDA, USGS, AEX, GeoEye" maxZoom={18}
          />
        </LayersControl.BaseLayer>
        <LayersControl.BaseLayer name="Street">
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' maxZoom={19}
          />
        </LayersControl.BaseLayer>
        <LayersControl.BaseLayer name="Light">
          <TileLayer
            url="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}"
            attribution="Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ" maxZoom={16}
          />
        </LayersControl.BaseLayer>
      </LayersControl>

      {tiles.map((t) => (
        <Rectangle key={`outline-${t.slug}`} bounds={tileBounds(t)} interactive={false}
                   pathOptions={{ color: "#F8FAFC", weight: 1, opacity: 0.7, fill: false }} />
      ))}
      {file && tiles.map((t) => (
        <ImageOverlay key={`${t.slug}-${file}`} url={real.overlayUrl(t.slug, file)} bounds={tileBounds(t)} />
      ))}
      {sites.map((s) => (
        <CircleMarker
          key={`site-${s.tile}-${s.rank}`} center={[s.lat, s.lng]}
          radius={selectedSite === s.rank ? 10 : Math.min(9, 4 + Math.sqrt(s.area_ha))}
          pathOptions={{ color: "#FFFFFF", weight: 2, fillColor: "#6D28D9", fillOpacity: 0.9 }}
        >
          <Tooltip>{s.tile_name} · site #{s.rank} · {s.area_ha.toFixed(1)} ha</Tooltip>
        </CircleMarker>
      ))}

      {drawMode && onZoneSelect ? <DrawRect onComplete={onZoneSelect} /> : <PixelPopup />}
    </MapContainer>
  );
}
