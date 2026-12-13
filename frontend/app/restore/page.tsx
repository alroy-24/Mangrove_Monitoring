"use client";

import { useMemo, useState } from "react";
import { Award, Download, Info, MapPin, Maximize2, Sprout } from "lucide-react";
import BeltSelect from "@/components/belt-select";
import RealMap from "@/components/real-map";
import StatCard from "@/components/stat-card";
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
      <div className="rounded-2xl bg-canopy text-white p-6 border border-canopy-light">
        <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wider mb-1">
          <Sprout className="w-3.5 h-3.5" /> Restoration · 30 m
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
          Where Mangrove Could Come Back
        </h1>
        <p className="text-emerald-100/90 text-sm mt-1 max-w-2xl">
          Former mangrove areas not currently built-up or open water, scored by mangrove history and distance to living canopy.
        </p>
      </div>

      {error && <p className="text-muted text-sm">Real-data outputs not available — run python -m historical.run.</p>}
      {index && <BeltSelect belts={index.belts} value={belt} onChange={(b) => { setBelt(b); setSelected(null); }} allowAll />}

      {index && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            label="Candidate area"
            value={fmtHa(total)}
            sub={belt === ALL ? "All mapped belts" : chosen[0]?.name}
            icon={<Sprout className="w-4 h-4" />}
            color="green"
            highlight
          />
          <StatCard
            label="Ranked sites"
            value={String(sites.length)}
            sub="≥ 0.5 ha, highest score first"
            icon={<MapPin className="w-4 h-4" />}
            color="teal"
          />
          <StatCard
            label="Largest site"
            value={sites.length ? fmtHa(Math.max(...sites.map((s) => s.area_ha))) : "–"}
            sub="Single contiguous patch"
            icon={<Maximize2 className="w-4 h-4" />}
            color="default"
          />
          <StatCard
            label="High suitability"
            value={fmtHa(chosen.reduce((a, b) => a + (b.restoration_high_ha ?? 0), 0))}
            sub="Suitability score ≥ 0.65"
            icon={<Award className="w-4 h-4" />}
            color="teal"
          />
        </div>
      )}

      <div className="grid lg:grid-cols-5 gap-6 items-stretch">
        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden lg:col-span-3 flex flex-col">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display font-semibold text-base text-canopy">Restoration map</h2>
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: "#6D28D9" }} /> High (≥ 0.65)
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: "rgba(139,92,246,0.6)" }} /> Medium
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full inline-block border border-white" style={{ background: "#6D28D9" }} /> Ranked site
              </span>
            </div>
          </div>
          <div className="p-3 flex-1">
            <div className="relative isolate z-0 rounded-lg overflow-hidden border border-border map-overlay-boost">
              <RealMap
                tiles={tiles}
                overlay="restoration"
                focus={selected ? siteFocus(selected) : beltFocus}
                sites={sites}
                selectedSite={selected?.rank ?? null}
                height={540}
              />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden lg:col-span-2 flex flex-col lg:h-[620px]">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display font-semibold text-base text-canopy">Ranked sites</h2>
                <span className="text-[11px] font-semibold bg-white border border-mint-border text-canopy px-2 py-0.5 rounded-md tabular-nums">
                  {sites.length}
                </span>
              </div>
              <p className="text-xs text-muted mt-0.5">Click any site to zoom on the map</p>
            </div>
            <button
              type="button"
              onClick={download}
              disabled={!sites.length}
              className="bg-teal-dark hover:bg-teal text-white px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
          </div>

          <div className="overflow-y-auto flex-1">
            {sites.map((s, i) => {
              const isSelected = selected?.tile === s.tile && selected?.rank === s.rank;
              return (
                <button
                  key={`${s.tile}-${s.rank}`}
                  type="button"
                  onClick={() => setSelected(s)}
                  className={`relative w-full text-left px-4 py-3 border-b border-border last:border-b-0 transition-colors ${
                    isSelected ? "bg-mint/60" : "hover:bg-slate-50"
                  }`}
                >
                  {isSelected && (
                    <span className="absolute left-0 top-0 bottom-0 w-1 bg-teal-dark" aria-hidden="true" />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-canopy">#{i + 1} · {s.tile_name}</span>
                    <span className="text-xs font-semibold bg-purple-50 text-purple-700 border border-purple-200 px-2 py-0.5 rounded-md tabular-nums flex-shrink-0">
                      {fmtHa(s.area_ha)}
                    </span>
                  </div>
                  <p className="text-xs text-muted mt-1 tabular-nums">
                    Score {s.mean_score.toFixed(2)} · {s.years_mangrove.toFixed(0)}/10 maps · last {s.last_mangrove} · {Math.round(s.dist_to_mangrove_m)} m away
                  </p>
                </button>
              );
            })}
            {!sites.length && <p className="text-sm text-muted p-6 text-center">No sites for this selection.</p>}
          </div>
        </div>
      </div>

      <div className="bg-mint/40 border border-mint-border rounded-xl p-4 flex items-start gap-3 text-xs text-muted leading-relaxed">
        <Info className="w-4 h-4 text-teal-dark flex-shrink-0 mt-0.5" />
        <p>
          <strong className="font-semibold text-canopy">Before planting:</strong> Candidates are desk estimates—verify land ownership,
          current use (aquaculture ponds or salt pans often sit on former mangrove), and tidal flow on site. Built-up land and permanent open water are excluded.
        </p>
      </div>
    </div>
  );
}
