"use client";

import { useEffect, useRef } from "react";
import {
  MapContainer, TileLayer, LayersControl, CircleMarker, Rectangle, Popup, Tooltip, useMap, useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import MapPopup, { PopupAutoFit } from "@/components/map-popup";
import type { LiveAlert, WatchZone, ZoneBounds } from "@/lib/api";
import { STATUS_META, fmtArea, fmtDate } from "./live-alert-style";

const CENTER: [number, number] = [17.5, 73.3];

function InvalidateSize() {
  const map = useMap();
  useEffect(() => {
    setTimeout(() => map.invalidateSize(), 100);
  }, [map]);
  return null;
}

function FitRegion({ bounds }: { bounds: ZoneBounds | null }) {
  const map = useMap();
  const key = bounds ? `${bounds.lat_min},${bounds.lat_max},${bounds.lng_min},${bounds.lng_max}` : "";
  useEffect(() => {
    if (bounds) map.fitBounds([[bounds.lat_min, bounds.lng_min], [bounds.lat_max, bounds.lng_max]], { padding: [20, 20] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map]);
  return null;
}

function FlyToSelected({ alert }: { alert: LiveAlert | null }) {
  const map = useMap();
  useEffect(() => {
    if (alert) map.flyTo([alert.lat, alert.lng], Math.max(map.getZoom(), 10), { duration: 0.8 });
  }, [alert, map]);
  return null;
}

// Click once for one corner, move, click again for the opposite corner
function DrawZone({ onDrawn }: { onDrawn: (b: ZoneBounds) => void }) {
  const map = useMap();
  const start = useRef<L.LatLng | null>(null);
  const rect = useRef<L.Rectangle | null>(null);

  useEffect(() => {
    map.getContainer().style.cursor = "crosshair";
    return () => {
      map.getContainer().style.cursor = "";
      if (rect.current) map.removeLayer(rect.current);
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
      if (rect.current) { map.removeLayer(rect.current); rect.current = null; }
      onDrawn({ lat_min: b.getSouth(), lat_max: b.getNorth(), lng_min: b.getWest(), lng_max: b.getEast() });
    },
    mousemove(e) {
      if (start.current && rect.current) rect.current.setBounds(L.latLngBounds(start.current, e.latlng));
    },
  });
  return null;
}

export interface LiveMapProps {
  alerts: LiveAlert[];
  bounds: ZoneBounds | null;
  regionBoxes?: (ZoneBounds & { name: string })[];   // tracked regions (outlined instead of `bounds`)
  zones: WatchZone[];
  drawMode: boolean;
  onZoneDrawn: (b: ZoneBounds) => void;
  selectedId: number | null;
  onSelect: (id: number) => void;
  /** Opens the alert's review panel (evidence + note); verdicts are only recorded there. */
  onOpenReview: (id: number) => void;
}

export default function LiveMapInner({
  alerts, bounds, regionBoxes, zones, drawMode, onZoneDrawn, selectedId, onSelect, onOpenReview,
}: LiveMapProps) {
  const selected = alerts.find(a => a.id === selectedId) ?? null;

  return (
    <MapContainer center={CENTER} zoom={8} style={{ width: "100%", height: "520px" }} scrollWheelZoom preferCanvas>
      <InvalidateSize />
      <PopupAutoFit />
      <FitRegion bounds={bounds} />
      <FlyToSelected alert={selected} />
      {drawMode && <DrawZone onDrawn={onZoneDrawn} />}
      {zones.map(z => (
        <Rectangle
          key={`zone-${z.id}`}
          bounds={[[z.lat_min, z.lng_min], [z.lat_max, z.lng_max]]}
          pathOptions={{ color: "#2563EB", weight: 2, dashArray: "4 4", fillOpacity: 0.04 }}
          interactive={!drawMode}
        >
          <Tooltip sticky>{z.name}{z.linked ? " · Telegram linked" : " · not linked"}</Tooltip>
        </Rectangle>
      ))}
      {/* Key-free basemaps (CARTO now requires an API key). Satellite helps check alerts by eye. */}
      <LayersControl position="topright">
        <LayersControl.BaseLayer checked name="Street">
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            maxZoom={19}
          />
        </LayersControl.BaseLayer>
        <LayersControl.BaseLayer name="Satellite">
          <TileLayer
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            attribution="Tiles &copy; Esri &mdash; Esri, i-cubed, USDA, USGS, AEX, GeoEye"
            maxZoom={18}
          />
        </LayersControl.BaseLayer>
      </LayersControl>
      {(regionBoxes ?? (bounds ? [{ ...bounds, name: "" }] : [])).map(b => (
        <Rectangle
          key={`region-${b.lat_min},${b.lng_min}`}
          bounds={[[b.lat_min, b.lng_min], [b.lat_max, b.lng_max]]}
          pathOptions={{ color: "#16A34A", weight: 1.5, dashArray: "6 4", fillOpacity: 0.02 }}
          interactive={!!b.name && !drawMode}
        >
          {b.name && <Tooltip sticky>{b.name}</Tooltip>}
        </Rectangle>
      ))}
      {alerts.filter(a => a.status !== "expired").map(a => {
        const meta = STATUS_META[a.status];
        const isSel = a.id === selectedId;
        return (
          <CircleMarker
            key={`${a.id}-${a.status}`}
            center={[a.lat, a.lng]}
            radius={Math.min(16, 6 + Math.sqrt(a.n_pixels) * 3) + (isSel ? 3 : 0)}
            pathOptions={{
              color: isSel ? "#1E293B" : meta.color,
              weight: isSel ? 3 : 1.5,
              fillColor: meta.color,
              fillOpacity: a.status === "false_alarm" ? 0.25 : 0.6,
            }}
            eventHandlers={{ click: () => onSelect(a.id) }}
          >
            <Popup minWidth={250} maxWidth={280} autoPanPaddingTopLeft={[16, 28]} autoPanPaddingBottomRight={[16, 16]}>
              <MapPopup
                title={`Alert #${a.id}`}
                subtitle={`${a.lat.toFixed(4)}°N, ${a.lng.toFixed(4)}°E`}
                badge={{ label: meta.label, className: meta.badge }}
                footer={
                  (a.status === "pending" || a.status === "confirmed") ? (
                    <button
                      type="button"
                      onClick={() => onOpenReview(a.id)}
                      className="w-full bg-teal-dark hover:bg-teal text-white px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"
                    >
                      Review alert
                    </button>
                  ) : undefined
                }
              >
                <div className="grid grid-cols-2 gap-2 bg-slate-50 border border-border rounded-lg p-2.5">
                  <div>
                    <span className="text-muted block text-[11px]">Detected</span>
                    <span className="font-semibold text-foreground">{fmtDate(a.first_detected)}</span>
                  </div>
                  <div>
                    <span className="text-muted block text-[11px]">Area &amp; Conf.</span>
                    <span className="font-semibold text-foreground tabular-nums">
                      ~{fmtArea(a.area_ha)} ha · {Math.round(a.confidence * 100)}%
                    </span>
                  </div>
                </div>
                <div className="text-muted">
                  Sensor: <span className="font-medium text-foreground">{a.detected_by}</span>
                  {a.confirmed_at && ` → ${a.confirmed_by} (${fmtDate(a.confirmed_at)})`}
                </div>
              </MapPopup>
            </Popup>
          </CircleMarker>
        );
      })}
    </MapContainer>
  );
}
