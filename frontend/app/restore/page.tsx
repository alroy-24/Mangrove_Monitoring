"use client";

import { useMemo, useState } from "react";
import { Sprout, Download } from "lucide-react";
import BeltSelect from "@/components/belt-select";
import RealMap from "@/components/real-map";
import { real } from "@/lib/api";
import type { RestorationSite } from "@/lib/api";
import { ALL, beltTiles, unionBounds, useBelt } from "@/lib/belts";
import type { LatLngBounds } from "@/lib/belts";
import { useApi, fmtHa } from "@/lib/use-api";

function siteFocus(s: RestorationSite): LatLngBounds {
  const pad = 0.01;
  return [[s.lat_min - pad, s.lng_min - pad], [s.lat_max + pad, s.lng_max + pad]];
}

function sitesCsv(sites: RestorationSite[]): string {
  const cols = ["rank", "belt", "tile_name", "lat", "lng", "area_ha", "mean_score", "high_share",
                "years_mangrove", "last_mangrove", "dist_to_mangrove_m"] as const;
  const esc = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`;
  return [cols.join(","), ...sites.map((s) => cols.map((c) => esc(s[c])).join(","))].join("\n");
}

export default function RestorePage() {
  const { data: index, error } = useApi(real.index);
  const [belt, setBelt] = useBelt();
  const { data: sitesData } = useApi(() => real.sites(belt === ALL ? undefined : belt, 60), [belt]);
  const [selected, setSelected] = useState<RestorationSite | null>(null);

  const tiles = useMemo(() => (index ? beltTiles(index.belts, ALL) : []), [index]);
  const beltFocus = useMemo(() => (index ? unionBounds(beltTiles(index.belts, belt)) : null), [index, belt]);
  const sites = useMemo(() => sitesData?.sites ?? [], [sitesData]);
  const chosen = index?.belts.filter((b) => belt === ALL || b.key === belt) ?? [];
  const total = chosen.reduce((a, b) => a + b.restoration_ha, 0);

  function download() {
    const blob = new Blob([sitesCsv(sites)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `mangrove_restoration_sites_${belt}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2 text-purple-700 text-sm font-medium mb-1">
          <Sprout className="w-4 h-4" /> Restoration
        </div>
        <h1 className="text-2xl font-bold text-foreground">Where Mangrove Could Come Back</h1>
        <p className="text-muted text-sm mt-1 max-w-3xl">
          Candidates are 30 m pixels that held mangrove in at least one Global Mangrove Watch map since 1996 but not
          in 2020, and are not now built-up or permanent open water. Having held mangrove before shows that tides and
          elevation suit it. They are scored on how long they held mangrove, how close living mangrove is (a source of
          propagules), and how built-up the surroundings are.
        </p>
      </div>

      {error && <p className="text-muted text-sm">Real-data outputs not available — run python -m historical.run.</p>}
      {index && <BeltSelect belts={index.belts} value={belt} onChange={(b) => { setBelt(b); setSelected(null); }} allowAll />}

      {index && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <Tile label="Candidate area" value={fmtHa(total)} sub={belt === ALL ? "all mapped belts" : chosen[0]?.name} />
          <Tile label="Ranked sites shown" value={String(sites.length)} sub="≥ 0.5 ha, best first" />
          <Tile label="Largest site" value={sites.length ? fmtHa(Math.max(...sites.map((s) => s.area_ha))) : "–"} />
          <Tile label="High suitability" value={fmtHa(chosen.reduce((a, b) => a + (b.restoration_high_ha ?? 0), 0))}
                sub="score ≥ 0.65" />
        </div>
      )}

      <div className="grid lg:grid-cols-5 gap-6">
        <div className="card p-3 lg:col-span-3">
          <RealMap tiles={tiles} overlay="restoration" focus={selected ? siteFocus(selected) : beltFocus}
                   sites={sites} selectedSite={selected?.rank ?? null} height={560} />
          <div className="flex flex-wrap gap-4 text-xs text-muted mt-3 px-2">
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm inline-block" style={{ background: "#6D28D9" }} /> High suitability (score ≥ 0.65)</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm inline-block" style={{ background: "rgba(139,92,246,0.6)" }} /> Medium (0.45–0.65)</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full inline-block border-2 border-white" style={{ background: "#6D28D9" }} /> Ranked site</span>
          </div>
        </div>

        <div className="card p-0 lg:col-span-2 flex flex-col max-h-[640px]">
          <div className="px-5 pt-5 pb-3 border-b border-border flex items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold text-foreground">Ranked sites</h2>
              <p className="text-xs text-muted">Area × mean score · click to zoom</p>
            </div>
            <button className="btn-outline py-1.5 text-xs flex items-center gap-1.5" onClick={download} disabled={!sites.length}>
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
          </div>
          <div className="overflow-y-auto divide-y divide-border">
            {sites.map((s, i) => (
              <button
                key={`${s.tile}-${s.rank}`}
                onClick={() => setSelected(s)}
                className={`w-full text-left px-5 py-3 hover:bg-gray-50 ${selected === s ? "bg-purple-50" : ""}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-foreground">#{i + 1} · {s.tile_name}</span>
                  <span className="text-xs font-semibold text-purple-700 tabular-nums">{fmtHa(s.area_ha)}</span>
                </div>
                <p className="text-xs text-muted mt-0.5">
                  score {s.mean_score.toFixed(2)} · mangrove in {s.years_mangrove.toFixed(0)} of 10 earlier maps ·
                  last {s.last_mangrove} · {Math.round(s.dist_to_mangrove_m)} m from mangrove
                </p>
              </button>
            ))}
            {!sites.length && <p className="text-sm text-muted p-5">No sites for this selection.</p>}
          </div>
        </div>
      </div>

      <div className="card bg-purple-50 border-purple-100 text-sm text-purple-900 leading-relaxed">
        <strong>Before planting:</strong> a candidate is a desk estimate. Check land ownership and current use
        (aquaculture ponds and salt pans often sit on former mangrove), tidal flow and sediment on site. Restoring
        hydrology usually works better than planting alone. Built-up land and pixels that are now open water most of
        the year are already excluded.
      </div>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card">
      <p className="label mb-1">{label}</p>
      <p className="text-2xl font-bold text-foreground">{value}</p>
      {sub && <p className="text-xs text-muted mt-1">{sub}</p>}
    </div>
  );
}
