"use client";

import { useEffect, useRef, useState } from "react";
import {
  MapContainer, TileLayer, LayersControl, ImageOverlay, Rectangle, CircleMarker, Popup, Tooltip,
  useMap, useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import MapPopup, { PopupAutoFit } from "@/components/map-popup";
import { real } from "@/lib/api";
import type { IndexTile, OverlayFile, OverlayName, PixelInfo, RestorationSite, ZoneBounds } from "@/lib/api";
import type { LatLngBounds } from "@/lib/belts";
import { tileBounds } from "@/lib/belts";

const INDIA: LatLngBounds = [[8, 67.5], [24.5, 93.5]];
const DETAIL_ZOOM = 11;    // from here on show the 30 m overlays; below it the 240 m pooled ones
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
  const zoneBadge =
    info?.inside && info.zone
      ? {
          label: `${info.zone} risk`,
          className:
            info.zone === "high"
              ? "bg-danger-light text-danger"
              : info.zone === "medium"
              ? "bg-warning-light text-warning"
              : "bg-mint text-canopy",
        }
      : undefined;

  return (
    <Popup
      position={pos}
      eventHandlers={{ remove: () => setPos(null) }}
      minWidth={250}
      maxWidth={280}
      autoPanPaddingTopLeft={[16, 28]}
      autoPanPaddingBottomRight={[16, 16]}
    >
      <MapPopup
        title={info?.inside ? info.tile_name ?? "30 m Pixel" : "30 m Pixel"}
        subtitle={`${pos.lat.toFixed(5)}°N, ${pos.lng.toFixed(5)}°E`}
        badge={zoneBadge}
      >
        {!info && <p className="text-muted">Loading pixel data…</p>}
        {info && !info.inside && <p className="text-muted">Outside the mapped mangrove regions.</p>}
        {info && info.inside && (
          <>
            <p className="text-muted">{yearsText(info.mangrove_years)}</p>
            {info.mangrove && info.risk != null && info.zone && (
              <>
                <div className="bg-slate-50 border border-border rounded-lg px-2.5 py-2 flex items-center justify-between">
                  <span className="text-muted">Loss chance ({info.forecast})</span>
                  <span className="font-bold tabular-nums" style={{ color: ZONE_COLOR[info.zone] }}>
                    {(info.risk * 100).toFixed(1)}% / yr
                  </span>
                </div>
                <div>
                  <p className="font-semibold text-canopy mb-1">Top drivers</p>
                  <ul className="space-y-1">
                    {info.drivers!.slice(0, 4).map((d) => (
                      <li key={d.key} className="flex items-center justify-between gap-2">
                        <span className="text-foreground truncate">
                          <span className={d.contrib > 0 ? "text-danger" : "text-accent"}>
                            {d.contrib > 0 ? "▲" : "▼"}
                          </span>{" "}
                          {d.feature}
                        </span>
                        <span
                          className={`font-semibold tabular-nums flex-shrink-0 ${
                            d.contrib > 0 ? "text-danger" : "text-accent"
                          }`}
                        >
                          ×{d.odds_factor.toFixed(2)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-slate-400 mt-1.5">×N = change in loss odds</p>
                </div>
              </>
            )}
            {!info.mangrove && info.mangrove_years.length > 0 && (
              <p className="text-muted">
                Not mangrove in {info.forecast.slice(0, 4)} (last seen {Math.max(...info.mangrove_years)}).
              </p>
            )}
            {info.restoration && (
              <p className="font-medium text-purple-700 bg-purple-50 border border-purple-200 rounded-md px-2 py-1">
                Restoration candidate · {info.restoration} suitability
              </p>
            )}
          </>
        )}
      </MapPopup>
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
      <PopupAutoFit />
      <ZoomWatch onZoom={setZoom} />
      <FitTo bounds={focus} />
      <LayersControl position="topright">
        <LayersControl.BaseLayer checked name="Satellite">
          <TileLayer
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            attribution="Tiles &copy; Esri &mdash; Esri, i-cubed, USDA, USGS, AEX, GeoEye" maxZoom={18} opacity={0.82}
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
        <ImageOverlay
          key={`${t.slug}-${file}`}
          url={real.overlayUrl(t.slug, file)}
          bounds={tileBounds(t)}
          opacity={zoom >= 15 ? 0.62 : 0.9}
        />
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
