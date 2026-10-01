"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Map as MapIcon, Play, Pause, Square } from "lucide-react";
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
      <div>
        <div className="flex items-center gap-2 text-accent text-sm font-medium mb-1">
          <MapIcon className="w-4 h-4" /> Interactive Map
        </div>
        <h1 className="text-2xl font-bold text-foreground">India&apos;s Mangrove Belts at 30 m</h1>
        <p className="text-muted text-sm mt-1 max-w-3xl">
          Global Mangrove Watch history ({years[0] ?? 1996}–{gmwLast}), updated with the loss Sentinel-2 has seen up
          to {years[years.length - 1] ?? 2026}, and a {fc ? `${fc.from_year}→${fc.to_year}` : ""} loss-risk forecast for every
          mangrove pixel in
          {index ? ` ${index.totals?.n_tiles} regions across ${index.belts.length} belts` : " the mapped belts"}.
          Click any pixel to see its history and <em>why</em> it is at risk, or draw a zone for a report.
        </p>
      </div>

      {error && <div className="card text-sm text-muted">Real-data outputs not available: {error}. Run <code>python -m historical.run</code>.</div>}

      {index && (
        <div className="space-y-3">
          <BeltSelect belts={index.belts} value={belt} onChange={(b) => { setBelt(b); setTileFocus(null); }} allowAll />
          <div className="flex flex-wrap gap-3 items-center">
            <div className="flex items-center gap-1 bg-white border border-border rounded-xl p-1" role="radiogroup" aria-label="Map layer">
              {LAYERS.map((l) => (
                <button key={l.key} role="radio" aria-checked={layer === l.key}
                        onClick={() => { setLayer(l.key); setPlaying(false); }}
                        className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                          layer === l.key ? "bg-accent text-white" : "text-muted hover:text-foreground"}`}>
                  {layerLabel(l)}
                </button>
              ))}
            </div>

            {layer === "extent" && (
              <div className="flex flex-wrap items-center gap-1 bg-white border border-border rounded-xl p-1">
                <button onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause time-lapse" : "Play time-lapse"}
                        className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-sm font-medium ${
                          playing ? "bg-accent text-white" : "text-muted hover:text-foreground"}`}>
                  {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>
                {years.map((y) => (
                  <button key={y} onClick={() => { setYear(y); setPlaying(false); }}
                          title={index?.year_sources?.[String(y)]}
                          className={`px-2 py-1.5 rounded-lg text-xs font-semibold ${
                            shownYear === y ? "bg-gray-100 text-foreground" : y > gmwLast ? "text-danger/80 hover:text-foreground" : "text-muted hover:text-foreground"}`}>
                    {y}{provisional(y) ? "*" : ""}
                  </button>
                ))}
              </div>
            )}

            {layer === "change" && (
              <select className="btn-outline py-2" value={shownPeriod} onChange={(e) => setPeriod(e.target.value)}
                      aria-label="Change period">
                {periods.map(([a, b]) => (
                  <option key={`${a}_${b}`} value={`${a}_${b}`}>{a} → {b}</option>
                ))}
              </select>
            )}

            <button
              onClick={() => { setDrawMode((v) => !v); }}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl border text-sm font-medium transition-colors ${
                drawMode ? "bg-blue-600 text-white border-blue-600" : "bg-white border-border text-muted hover:text-foreground"}`}
            >
              <Square className="w-4 h-4" /> {drawMode ? "Cancel drawing" : "Draw zone"}
            </button>
          </div>
        </div>
      )}

      {drawMode && (
        <div className="flex items-center gap-2 text-sm text-blue-700 bg-blue-50 border border-blue-200 rounded-xl px-4 py-2.5">
          <Square className="w-4 h-4 flex-shrink-0" />
          Click one corner of the zone, then the opposite corner. The report covers every mapped region the zone touches.
        </div>
      )}

      <div className="rounded-xl overflow-hidden border border-border shadow-card">
        <RealMap tiles={layer === "observed" ? observedTiles : tiles} overlay={index ? overlay : null} focus={focus} drawMode={drawMode} onZoneSelect={onZone} height={560} />
      </div>

      {zoneOpen && (
        <ZoneReport report={report} loading={zoneLoading} error={zoneError}
                    onClose={() => { setZoneOpen(false); setReport(null); }} />
      )}

      <div className="card flex flex-wrap items-center gap-x-8 gap-y-3">
        <div>
          <p className="label mb-2">
            {layerLabel(LAYERS.find((l) => l.key === layer)!)}{layer === "extent" ? ` · ${shownYear}` : ""}
            {layer === "extent" && shownYear > gmwLast && (provisional(shownYear) ? " (provisional, one dry season)" : " (Sentinel-2-updated)")}
          </p>
          <div className="flex flex-wrap items-center gap-4 text-sm text-muted">
            {LEGENDS[layer].map((l) => (
              <span key={l.label} className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm inline-block" style={{ background: l.color }} /> {l.label}
              </span>
            ))}
          </div>
        </div>
        {current && (
          <div className="text-xs text-muted ml-auto">
            {current.name}, {current.state}: {fmtHa(current.area_ha[String(index!.last_year)])} of mangrove in {index!.last_year},
            {" "}{current.tiles.length} region{current.tiles.length === 1 ? "" : "s"}
          </div>
        )}
      </div>

      <p className="text-xs text-muted">
        Sources: Global Mangrove Watch v3 (Bunting et al. 2022) via Earth Engine to {gmwLast}; after that the {gmwLast} map
        minus loss seen by Sentinel-2 (dry-season NDVI, Cloud Score+), which tracks loss only, not new mangrove (* = provisional).
        Risk model trained on GMW change 2007–2019 and run on the latest map (see Model). Pixels are 30 m; outlines show
        the mapped regions. Country borders from LSIB (approximate).
      </p>
    </div>
  );
}
