"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Map as MapIcon, Play, Pause, ChevronDown, Check, Crosshair, Info, X } from "lucide-react";
import RealMap from "@/components/real-map";
import BeltSelect from "@/components/belt-select";
import ZoneReport from "@/components/zone-report";
import { real } from "@/lib/api";
import type { OverlayName, ZoneBounds, ZoneReport as Report } from "@/lib/api";
import { ALL, beltTiles, unionBounds, useBelt } from "@/lib/belts";
import { useApi, fmtHa } from "@/lib/use-api";

type Layer = "risk" | "extent" | "change" | "observed" | "restoration";

const LAYERS: { key: Layer; label: string }[] = [
  { key: "risk", label: "Loss risk" },
  { key: "extent", label: "Mangrove extent" },
  { key: "change", label: "Change" },
  { key: "observed", label: "Loss since 2020" },
  { key: "restoration", label: "Restoration" },
];

const LEGENDS: Record<Layer, { color: string; label: string }[]> = {
  risk: [
    { color: "rgba(22,163,74,0.45)", label: "Low < 1% / yr" },
    { color: "#D97706", label: "Medium 1–5%" },
    { color: "#DC2626", label: "High ≥ 5%" },
  ],
  extent: [{ color: "rgba(22,163,74,0.8)", label: "Mangrove (GMW v3 to 2020; then GMW 2020 minus Sentinel-2 loss)" }],
  change: [
    { color: "#DC2626", label: "Lost" },
    { color: "#16A34A", label: "Gained" },
    { color: "rgba(134,239,172,0.5)", label: "Unchanged mangrove" },
  ],
  observed: [
    { color: "#FCA5A5", label: "2021" }, { color: "#F87171", label: "2022" }, { color: "#EF4444", label: "2023" },
    { color: "#DC2626", label: "2024" }, { color: "#991B1B", label: "2025 (year first seen lost, Sentinel-2)" },
  ],
  restoration: [
    { color: "#6D28D9", label: "High suitability" },
    { color: "rgba(139,92,246,0.6)", label: "Medium suitability" },
  ],
};

export default function MapPage() {
  const { data: index, error } = useApi(real.index);
  const [belt, setBelt] = useBelt();
  const [layer, setLayer] = useState<Layer>("risk");
  const [year, setYear] = useState<number | null>(null);
  const [period, setPeriod] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [drawMode, setDrawMode] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [zoneLoading, setZoneLoading] = useState(false);
  const [zoneError, setZoneError] = useState<string | null>(null);
  const [zoneOpen, setZoneOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const periodRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (periodRef.current && !periodRef.current.contains(e.target as Node)) setPeriodOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const years = useMemo(() => index?.years ?? [], [index]);
  const periods = useMemo(() => {
    const ps = years.slice(1).map((y, i) => [years[i], y]);
    return years.length ? [[years[0], years[years.length - 1]], ...ps] : [];
  }, [years]);
  const shownYear = year ?? years[years.length - 1] ?? 2020;
  const shownPeriod = period ?? (periods.length ? `${periods[0][0]}_${periods[0][1]}` : "");
  const gmwLast = index?.gmw_last_year ?? 2020;
  const provisional = (y: number) => index?.year_sources?.[String(y)]?.includes("provisional") ?? false;
  const fc = index?.forecast;
  const layerLabel = (l: { key: Layer; label: string }) =>
    l.key === "risk" && fc ? `Loss risk ${fc.from_year}→${String(fc.to_year).slice(2)}`
    : l.key === "observed" ? `Loss since ${gmwLast}` : l.label;

  const tiles = useMemo(() => (index ? beltTiles(index.belts, ALL) : []), [index]);
  // Sentinel-2 observed loss exists only for belts that have been scored with historical.sentinel
  const observedTiles = useMemo(
    () => (index ? beltTiles(index.belts.filter((b) => b.sentinel_validation), ALL) : []), [index]);
  // Deep links: /map?tile=<slug>&layer=<risk|extent|change|restoration> focuses one region
  const [tileFocus, setTileFocus] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const l = q.get("layer");
    if (l && LAYERS.some((x) => x.key === l)) setLayer(l as Layer);
    setTileFocus(q.get("tile"));
  }, []);
  const focus = useMemo(() => {
    if (!index) return null;
    const t = tileFocus ? tiles.find((x) => x.slug === tileFocus) : null;
    return t ? unionBounds([t]) : unionBounds(beltTiles(index.belts, belt));
  }, [index, belt, tiles, tileFocus]);

  // Time-lapse over the GMW years
  useEffect(() => {
    if (!playing || !years.length) return;
    const id = setInterval(() => setYear((y) => years[(years.indexOf(y ?? years[years.length - 1]) + 1) % years.length]), 1200);
    return () => clearInterval(id);
  }, [playing, years]);

  const overlay: OverlayName = layer === "risk" ? "risk"
    : layer === "restoration" ? "restoration"
    : layer === "observed" ? "s2loss"
    : layer === "extent" ? `gmw_${shownYear}` : (`change_${shownPeriod}` as OverlayName);

  const onZone = useCallback(async (b: ZoneBounds) => {
    setDrawMode(false);
    setZoneOpen(true);
    setZoneLoading(true);
    setZoneError(null);
    setReport(null);
    try {
      setReport(await real.zoneQuery(b));
    } catch (e) {
      setZoneError((e as Error).message);
    } finally {
      setZoneLoading(false);
    }
  }, []);

  const current = index?.belts.find((b) => b.key === belt);

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-canopy text-white p-6 border border-canopy-light">
        <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wider mb-1">
          <MapIcon className="w-3.5 h-3.5" /> Interactive Map · 30 m
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
          India&apos;s Mangrove Belts
        </h1>
        <p className="text-emerald-100/90 text-sm mt-1 max-w-2xl">
          Explore mangrove extent ({years[0] ?? 1996}–{years[years.length - 1] ?? 2026}), {fc ? `${fc.from_year}–${fc.to_year} ` : ""}loss risk, and restoration sites. Click any pixel for details or draw a zone.
        </p>
      </div>

      {error && <div className="card text-sm text-muted">Real-data outputs not available: {error}. Run <code>python -m historical.run</code>.</div>}

      {index && (
        <div className="bg-white rounded-xl border border-border shadow-card p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <BeltSelect belts={index.belts} value={belt} onChange={(b) => { setBelt(b); setTileFocus(null); }} allowAll />

              <div className="flex flex-wrap items-center gap-1 bg-slate-50 border border-border rounded-lg p-1" role="radiogroup" aria-label="Map layer">
                {LAYERS.map((l) => (
                  <button
                    key={l.key}
                    role="radio"
                    aria-checked={layer === l.key}
                    onClick={() => { setLayer(l.key); setPlaying(false); }}
                    className={`px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium transition-colors ${
                      layer === l.key
                        ? "bg-teal-dark text-white"
                        : "text-muted hover:text-canopy hover:bg-white"
                    }`}
                  >
                    {layerLabel(l)}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {layer === "change" && (
                <div className="relative" ref={periodRef}>
                  <button
                    type="button"
                    onClick={() => setPeriodOpen((o) => !o)}
                    aria-haspopup="listbox"
                    aria-expanded={periodOpen}
                    aria-label="Change period"
                    className="flex items-center gap-2 bg-mint/60 hover:bg-mint border border-mint-border text-canopy text-sm font-medium rounded-lg px-3.5 py-2 transition-colors"
                  >
                    <span className="tabular-nums">{shownPeriod.replace("_", " → ")}</span>
                    <ChevronDown className={`w-4 h-4 text-canopy/70 transition-transform ${periodOpen ? "rotate-180" : ""}`} />
                  </button>
                  {periodOpen && (
                    <ul
                      role="listbox"
                      className="absolute right-0 mt-1.5 w-44 max-h-64 overflow-y-auto bg-white border border-border rounded-xl shadow-card-hover py-1 z-40"
                    >
                      {periods.map(([a, b]) => {
                        const val = `${a}_${b}`;
                        const active = shownPeriod === val;
                        return (
                          <li key={val}>
                            <button
                              type="button"
                              role="option"
                              aria-selected={active}
                              onClick={() => { setPeriod(val); setPeriodOpen(false); }}
                              className={`w-full flex items-center justify-between px-3.5 py-2 text-sm text-left tabular-nums transition-colors ${
                                active ? "bg-mint text-canopy font-semibold" : "text-foreground hover:bg-slate-50"
                              }`}
                            >
                              <span>{a} → {b}</span>
                              {active && <Check className="w-3.5 h-3.5 text-teal-dark" />}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => { setDrawMode((v) => !v); }}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                  drawMode
                    ? "bg-amber-50 border border-amber-300 text-warning hover:bg-amber-100"
                    : "bg-teal-dark hover:bg-teal text-white"
                }`}
              >
                {drawMode ? <X className="w-4 h-4" /> : <Crosshair className="w-4 h-4" />}
                {drawMode ? "Cancel drawing" : "Draw zone"}
              </button>
            </div>
          </div>

          {layer === "extent" && (
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-border">
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                aria-label={playing ? "Pause time-lapse" : "Play time-lapse"}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  playing ? "bg-teal-dark text-white" : "bg-mint text-canopy border border-mint-border hover:bg-mint-border/40"
                }`}
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {playing ? "Pause" : "Play"}
              </button>
              <div className="flex flex-wrap items-center gap-1">
                {years.map((y) => (
                  <button
                    key={y}
                    type="button"
                    onClick={() => { setYear(y); setPlaying(false); }}
                    title={index?.year_sources?.[String(y)]}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-semibold tabular-nums transition-colors ${
                      shownYear === y
                        ? "bg-teal-dark text-white"
                        : y > gmwLast
                        ? "text-danger/80 hover:bg-red-50"
                        : "text-muted hover:text-canopy hover:bg-slate-50"
                    }`}
                  >
                    {y}{provisional(y) ? "*" : ""}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {drawMode && (
        <div className="flex items-center gap-2.5 text-sm text-slate-700 bg-amber-50 border border-amber-200 border-l-4 border-l-warning rounded-xl px-4 py-3">
          <Info className="w-4 h-4 flex-shrink-0 text-warning" />
          <span>
            <strong className="font-semibold text-foreground">Drawing mode:</strong>{" "}
            Click one corner on the map, then click the opposite corner to generate a zone report.
          </span>
        </div>
      )}

      <div className="grid lg:grid-cols-4 gap-5 items-stretch">
        <div className="lg:col-span-3 bg-white rounded-xl border border-border shadow-card p-2.5 flex flex-col">
          <div className="relative isolate z-0 rounded-lg overflow-hidden border border-border/80 map-overlay-boost flex-1">
            <RealMap tiles={layer === "observed" ? observedTiles : tiles} overlay={index ? overlay : null} focus={focus} drawMode={drawMode} onZoneSelect={onZone} height={540} />
          </div>
        </div>

        <aside className="bg-white rounded-xl border border-border shadow-card overflow-hidden flex flex-col justify-between">
          <div>
            <div className="px-4 py-3 bg-mint/40 border-b border-border">
              <p className="font-display font-semibold text-sm text-canopy">
                {layerLabel(LAYERS.find((l) => l.key === layer)!)}
                {layer === "extent" ? ` · ${shownYear}` : ""}
              </p>
              {layer === "extent" && shownYear > gmwLast && (
                <p className="text-[11px] text-muted mt-0.5">
                  {provisional(shownYear) ? "Provisional (one dry season)" : "Sentinel-2-updated"}
                </p>
              )}
            </div>

            <div className="p-4 space-y-2.5">
              <p className="label">Legend</p>
              <div className="space-y-2 text-xs text-foreground">
                {LEGENDS[layer].map((l) => (
                  <div key={l.label} className="flex items-start gap-2">
                    <span className="w-3 h-3 rounded-sm flex-shrink-0 mt-0.5 border border-black/10" style={{ background: l.color }} />
                    <span className="leading-snug text-muted">{l.label}</span>
                  </div>
                ))}
              </div>
            </div>

            {index && (
              <div className="px-4 pb-4 space-y-2 border-t border-border pt-3">
                <div className="flex items-center justify-between">
                  <p className="label">Zoom to region</p>
                  {tileFocus && (
                    <button
                      type="button"
                      onClick={() => setTileFocus(null)}
                      className="text-[11px] font-medium text-teal-dark hover:underline"
                    >
                      Reset
                    </button>
                  )}
                </div>
                <div className="max-h-52 overflow-y-auto space-y-1 pr-1">
                  {beltTiles(index.belts, belt).map((t) => {
                    const active = tileFocus === t.slug;
                    return (
                      <button
                        key={t.slug}
                        type="button"
                        onClick={() => setTileFocus(active ? null : t.slug)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors flex items-center justify-between gap-2 ${
                          active
                            ? "bg-mint text-canopy font-semibold border border-mint-border"
                            : "text-foreground hover:bg-slate-50"
                        }`}
                      >
                        <span className="truncate">{t.name}</span>
                        <span className="text-[11px] text-muted tabular-nums flex-shrink-0">
                          {fmtHa(t.area_last_ha ?? t.area_2020_ha)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {current && (
            <div className="px-4 py-3 bg-slate-50 border-t border-border text-xs text-muted">
              <span className="font-semibold text-canopy">{current.name}</span> ({current.state}):{" "}
              <span className="tabular-nums">{fmtHa(current.area_ha[String(index!.last_year)])}</span> in {index!.last_year}
            </div>
          )}
        </aside>
      </div>

      {zoneOpen && (
        <ZoneReport report={report} loading={zoneLoading} error={zoneError}
                    onClose={() => { setZoneOpen(false); setReport(null); }} />
      )}

      <div className="flex items-start gap-2 bg-slate-50/80 border border-border rounded-lg px-4 py-2.5 text-[11px] text-muted leading-relaxed">
        <Info className="w-3.5 h-3.5 text-slate-400 flex-shrink-0 mt-0.5" />
        <p>
          <span className="font-semibold text-slate-600">Sources:</span> Global Mangrove Watch v3 (Bunting et al. 2022) via Earth Engine to {gmwLast}; after that the {gmwLast} map
          minus loss seen by Sentinel-2 (dry-season NDVI, Cloud Score+), which tracks loss only, not new mangrove (* = provisional).
          Risk model trained on GMW change 2007–2019 and run on the latest map. Pixels are 30 m; outlines show mapped regions; country borders from LSIB (approximate).
        </p>
      </div>
    </div>
  );
}
