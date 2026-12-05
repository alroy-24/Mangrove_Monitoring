"use client";

import { Download, FileJson, Map as MapIcon, Radar, FileText } from "lucide-react";
import { BASE, live, real } from "@/lib/api";
import type { LiveAlert } from "@/lib/api";
import { useApi } from "@/lib/use-api";

function save(name: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

const ALERT_COLS = ["id", "status", "source", "region", "lat", "lng", "area_ha", "confidence", "detected_by", "first_detected",
                    "confirmed_by", "confirmed_at", "reviewed_at", "review_note"] as const;

// Automatic triage (backend/live/triage.py): category + what it measured
const TRIAGE_COLS = ["triage", "triage_checked", "ndvi_before", "ndvi_now", "vh_before", "vh_now"] as const;

function triageProps(a: LiveAlert): Record<(typeof TRIAGE_COLS)[number], string | number | null> {
  const tr = a.triage;
  return { triage: tr?.category ?? null, triage_checked: tr?.checked ?? null, ndvi_before: tr?.ndvi_before ?? null,
           ndvi_now: tr?.ndvi_now ?? null, vh_before: tr?.vh_before ?? null, vh_now: tr?.vh_now ?? null };
}

function alertsCsv(alerts: LiveAlert[]) {
  const esc = (v: unknown) => (v == null ? "" : `"${String(v).replace(/"/g, '""')}"`);
  return [[...ALERT_COLS, ...TRIAGE_COLS].join(","), ...alerts.map((a) => {
    const tr = triageProps(a);
    return [...ALERT_COLS.map((c) => esc(a[c])), ...TRIAGE_COLS.map((c) => esc(tr[c]))].join(",");
  })].join("\n");
}

function alertsGeoJson(alerts: LiveAlert[]) {
  return JSON.stringify({
    type: "FeatureCollection",
    features: alerts.map((a) => ({
      type: "Feature",
      properties: { ...Object.fromEntries(ALERT_COLS.map((c) => [c, a[c]])), ...triageProps(a) },
      geometry: {
        type: "Polygon",
        coordinates: [[[a.lng_min, a.lat_min], [a.lng_max, a.lat_min], [a.lng_max, a.lat_max], [a.lng_min, a.lat_max], [a.lng_min, a.lat_min]]],
      },
    })),
  }, null, 1);
}

export default function DownloadTab() {
  const { data: index } = useApi(real.index);

  async function exportAlerts(kind: "csv" | "geojson") {
    const { alerts } = await live.alerts(5000);
    const real_ = alerts.filter((a) => a.status !== "expired");
    if (kind === "csv") save("mangrove_live_alerts.csv", alertsCsv(real_), "text/csv");
    else save("mangrove_live_alerts.geojson", alertsGeoJson(real_), "application/geo+json");
  }

  async function exportBelt(belt: string) {
    save(`mangrove_${belt}_summary.json`, JSON.stringify(await real.belt(belt), null, 1), "application/json");
  }

  return (
    <div className="space-y-6">
      <div className="card">
        <h3 className="section-title mb-1 flex items-center gap-2"><MapIcon className="w-5 h-5 text-accent" /> Risk forecast GeoTIFFs</h3>
        <p className="text-xs text-muted mb-4">
          Float32, EPSG:4326, 30 m: yearly loss probability for every 2020 mangrove pixel, −1 elsewhere. Opens in QGIS/ArcGIS.
        </p>
        {index?.belts.map((b) => (
          <div key={b.key} className="mb-4 last:mb-0">
            <p className="text-sm font-semibold text-foreground mb-2">{b.name} <span className="font-normal text-muted">· {b.state}</span></p>
            <div className="flex flex-wrap gap-2">
              {b.tiles.map((t) => (
                <a key={t.slug} href={real.geotiffUrl(t.slug)} className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5" /> {t.name}
                </a>
              ))}
              <button onClick={() => exportBelt(b.key)} className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
                <FileJson className="w-3.5 h-3.5" /> Belt summary (JSON)
              </button>
            </div>
          </div>
        ))}
        {!index && <p className="text-sm text-muted">Real-data outputs not available.</p>}
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <div className="card">
          <h3 className="section-title mb-1 flex items-center gap-2"><Radar className="w-5 h-5 text-danger" /> Live alerts</h3>
          <p className="text-xs text-muted mb-4">Current data source&apos;s alerts (expired ones left out), with field reviews.</p>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => exportAlerts("csv")} className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <button onClick={() => exportAlerts("geojson")} className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5" /> GeoJSON (footprints)
            </button>
          </div>
        </div>
        <div className="card">
          <h3 className="section-title mb-1 flex items-center gap-2"><FileJson className="w-5 h-5 text-teal" /> National results</h3>
          <p className="text-xs text-muted mb-4">Index of belts and regions, and the cross-belt transfer experiment.</p>
          <div className="flex flex-wrap gap-2">
            <a href={`${BASE}/api/real/index`} target="_blank" rel="noreferrer" className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
              <FileJson className="w-3.5 h-3.5" /> index.json
            </a>
            <a href={`${BASE}/api/real/national`} target="_blank" rel="noreferrer" className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
              <FileJson className="w-3.5 h-3.5" /> national.json
            </a>
            <a href="/restore" className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5" /> Restoration sites (CSV on Restore page)
            </a>
          </div>
        </div>
      </div>

      <div className="card">
        <h3 className="section-title mb-1 flex items-center gap-2"><FileText className="w-5 h-5 text-muted" /> Original demo pipeline</h3>
        <p className="text-xs text-muted mb-4">Outputs of the first version (synthetic Vasai–Konkan maps), kept for reference.</p>
        <div className="flex flex-wrap gap-2">
          <a href={`${BASE}/api/download/features-csv`} className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
            <Download className="w-3.5 h-3.5" /> features.csv
          </a>
          <a href={`${BASE}/api/download/summary-report`} className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
            <Download className="w-3.5 h-3.5" /> summary_report.txt
          </a>
        </div>
      </div>
    </div>
  );
}
