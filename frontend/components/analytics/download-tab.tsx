"use client";

import Link from "next/link";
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
      <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
        <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
          <div>
            <h3 className="font-display font-semibold text-base text-canopy flex items-center gap-2">
              <MapIcon className="w-4 h-4 text-teal-dark" /> Risk forecast GeoTIFFs
            </h3>
            <p className="text-xs text-muted mt-0.5">
              Float32, EPSG:4326, 30 m yearly loss probability (opens in QGIS / ArcGIS).
            </p>
          </div>
          {index && (
            <span className="text-xs font-medium bg-white border border-mint-border text-canopy px-2.5 py-0.5 rounded-md tabular-nums">
              {index.belts.length} {index.belts.length === 1 ? "belt" : "belts"}
            </span>
          )}
        </div>
        <div className="p-5 space-y-4">
          {index?.belts.map((b) => (
            <div key={b.key} className="pb-4 border-b border-border last:border-b-0 last:pb-0">
              <p className="text-sm font-semibold text-canopy mb-2.5">
                {b.name} <span className="font-normal text-muted">· {b.state}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                {b.tiles.map((t) => (
                  <a
                    key={t.slug}
                    href={real.geotiffUrl(t.slug)}
                    className="px-3 py-1.5 rounded-lg bg-mint/60 hover:bg-mint border border-mint-border text-xs font-medium text-canopy flex items-center gap-1.5 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5 text-teal-dark" /> {t.name}
                  </a>
                ))}
                <button
                  type="button"
                  onClick={() => exportBelt(b.key)}
                  className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-border text-xs font-medium text-foreground flex items-center gap-1.5 transition-colors"
                >
                  <FileJson className="w-3.5 h-3.5 text-muted" /> Belt summary (JSON)
                </button>
              </div>
            </div>
          ))}
          {!index && <p className="text-sm text-muted">Real-data outputs not available.</p>}
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border">
            <h3 className="font-display font-semibold text-base text-canopy flex items-center gap-2">
              <Radar className="w-4 h-4 text-danger" /> Live alerts
            </h3>
            <p className="text-xs text-muted mt-0.5">Active alerts and field reviews (expired excluded).</p>
          </div>
          <div className="p-5 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => exportAlerts("csv")}
              className="px-3.5 py-2 rounded-lg bg-teal-dark hover:bg-teal text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
            <button
              type="button"
              onClick={() => exportAlerts("geojson")}
              className="px-3.5 py-2 rounded-lg bg-mint/60 hover:bg-mint border border-mint-border text-canopy text-xs font-medium flex items-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-teal-dark" /> GeoJSON (footprints)
            </button>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border">
            <h3 className="font-display font-semibold text-base text-canopy flex items-center gap-2">
              <FileJson className="w-4 h-4 text-teal-dark" /> National results
            </h3>
            <p className="text-xs text-muted mt-0.5">Index of belts, regions, and cross-belt transfer metrics.</p>
          </div>
          <div className="p-5 flex flex-wrap gap-2">
            <a href={`${BASE}/api/real/index`} target="_blank" rel="noreferrer" className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-border text-xs font-medium text-foreground flex items-center gap-1.5">
              <FileJson className="w-3.5 h-3.5 text-teal-dark" /> index.json
            </a>
            <a href={`${BASE}/api/real/national`} target="_blank" rel="noreferrer" className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-border text-xs font-medium text-foreground flex items-center gap-1.5">
              <FileJson className="w-3.5 h-3.5 text-teal-dark" /> national.json
            </a>
            <Link href="/restore" className="px-3 py-1.5 rounded-lg bg-mint/60 hover:bg-mint border border-mint-border text-xs font-medium text-canopy flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 text-teal-dark" /> Restoration sites (CSV on Restore)
            </Link>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
        <div className="px-5 py-3.5 bg-mint/40 border-b border-border">
          <h3 className="font-display font-semibold text-base text-canopy flex items-center gap-2">
            <FileText className="w-4 h-4 text-muted" /> Original demo pipeline
          </h3>
          <p className="text-xs text-muted mt-0.5">Outputs of the first version (synthetic Vasai–Konkan maps), kept for reference.</p>
        </div>
        <div className="p-5 flex flex-wrap gap-2">
          <a href={`${BASE}/api/download/features-csv`} className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-border text-xs font-medium text-foreground flex items-center gap-1.5">
            <Download className="w-3.5 h-3.5 text-muted" /> features.csv
          </a>
          <a href={`${BASE}/api/download/summary-report`} className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-border text-xs font-medium text-foreground flex items-center gap-1.5">
            <Download className="w-3.5 h-3.5 text-muted" /> summary_report.txt
          </a>
        </div>
      </div>
    </div>
  );
}
