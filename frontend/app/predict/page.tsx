"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, Info, MapPin, RotateCcw, SlidersHorizontal } from "lucide-react";
import BeltSelect from "@/components/belt-select";
import DriverBars, { fmtFeature } from "@/components/driver-bars";
import { real } from "@/lib/api";
import type { BeltSummary, PredictResult } from "@/lib/api";
import { resolveBelt, useBelt } from "@/lib/belts";
import { useApi, fmtProb } from "@/lib/use-api";

// What each feature measures (all known at the forecast year, nothing from the future)
const NOTES: Record<string, string> = {
  dist_recent_loss_m: "Distance to nearest pixel lost between the two previous maps.",
  recent_loss_density: "Share of mangrove within ~300 m lost in the previous period.",
  dist_edge_m: "Distance to non-mangrove (30 m = right on the edge).",
  mangrove_density: "Share of the ~300 m neighbourhood that is mangrove.",
  mangrove_persistence: "Share of earlier maps showing this pixel as mangrove (1 = all).",
  dist_built_m: "Distance to built-up land (cells ≥ 20% built).",
  built_density: "Built-up land share within ~1 km.",
  dist_water_m: "Distance to permanent water (≥ 75% of previous 10 yrs).",
  water_occurrence: "Share of the previous 10 yrs this pixel was water.",
  elevation_m: "NASADEM elevation (canopy raises the surface height).",
};

function sliderSpec(s: BeltSummary, key: string) {
  const bins = s.driver_curves[key] ?? [];
  const lo = bins.length ? bins[0].lo : 0;
  let hi = bins.length ? bins[bins.length - 1].hi : 1;
  if (key.endsWith("_m") && key !== "elevation_m") hi = Math.min(hi, 10000);
  const step = key.endsWith("_m") ? (key === "elevation_m" ? 0.5 : 10) : 0.01;
  return { lo: Math.min(lo, 0), hi: Math.max(hi, lo + step), step };
}

export default function PredictPage() {
  const { data: index } = useApi(real.index);
  const [belt, setBelt] = useBelt();
  const beltKey = resolveBelt(index?.belts, belt);
  const { data: s } = useApi(() => real.belt(beltKey), [beltKey]);
  const { data: ex } = useApi(() => real.examples(beltKey), [beltKey]);
  const [values, setValues] = useState<Record<string, number> | null>(null);
  const [baseValues, setBaseValues] = useState<Record<string, number> | null>(null);
  const [baseLabel, setBaseLabel] = useState<string | null>(null);
  const [origin, setOrigin] = useState<string | null>(null);
  const [result, setResult] = useState<PredictResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Start from the belt's typical real pixel
  useEffect(() => {
    const typical = ex?.examples.find((e) => e.label === "Typical pixel") ?? ex?.examples[0];
    if (typical) {
      setValues(typical.features);
      setBaseValues(typical.features);
      setBaseLabel(`${typical.label} · ${typical.tile_name}`);
      setOrigin(`${typical.label} · ${typical.tile_name}`);
    }
  }, [ex]);

  // Predict as the values change (debounced)
  useEffect(() => {
    if (!values || !s) return;
    const id = setTimeout(() => {
      real.predict(beltKey, values).then((r) => { setResult(r); setError(null); })
        .catch((e: Error) => setError(e.message));
    }, 200);
    return () => clearTimeout(id);
  }, [values, s, beltKey]);

  const features = useMemo(() => s?.explain.features ?? [], [s]);

  const zoneStyle = result?.zone === "high"
    ? { border: "border-t-danger", bg: "bg-red-50/50", text: "text-danger", badge: "bg-danger-light text-danger" }
    : result?.zone === "medium"
    ? { border: "border-t-warning", bg: "bg-amber-50/50", text: "text-warning", badge: "bg-warning-light text-warning" }
    : { border: "border-t-accent", bg: "bg-mint/60", text: "text-canopy", badge: "bg-mint text-canopy border border-mint-border" };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-canopy text-white p-6 border border-canopy-light">
        <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wider mb-1">
          <Activity className="w-3.5 h-3.5" /> Interactive Simulator
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
          Try the Loss Model
        </h1>
        <p className="text-emerald-100/90 text-sm mt-1 max-w-2xl">
          Start from a real 30 m pixel preset and adjust any slider to see how yearly loss risk and its top TreeSHAP drivers change.
        </p>
      </div>

      {index && (
        <div className="bg-white rounded-xl border border-border shadow-card p-3.5 flex flex-wrap items-center justify-between gap-3">
          <BeltSelect belts={index.belts} value={beltKey} onChange={setBelt} />

          {ex && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-muted mr-1">Presets:</span>
              {ex.examples.map((e) => {
                const active = origin === `${e.label} · ${e.tile_name}`;
                return (
                  <button
                    key={e.label}
                    type="button"
                    onClick={() => {
                      setValues(e.features);
                      setBaseValues(e.features);
                      setBaseLabel(`${e.label} · ${e.tile_name}`);
                      setOrigin(`${e.label} · ${e.tile_name}`);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                      active
                        ? "bg-teal-dark text-white"
                        : "bg-mint/50 hover:bg-mint border border-mint-border text-canopy"
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>{e.label}</span>
                    <span className={`tabular-nums ${active ? "text-white/85" : "text-muted"}`}>
                      ({fmtProb(e.risk)})
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="grid lg:grid-cols-5 gap-6 items-start">
        <div className="lg:col-span-3 bg-white rounded-xl border border-border shadow-card overflow-hidden">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-teal-dark" />
              <h2 className="font-display font-semibold text-base text-canopy">Pixel features</h2>
            </div>
            <div className="flex items-center gap-2">
              {origin && (
                <span className="text-xs font-medium bg-white border border-mint-border text-canopy px-2.5 py-0.5 rounded-md">
                  {origin}
                </span>
              )}
              {origin === "Edited" && baseValues && (
                <button
                  type="button"
                  onClick={() => { setValues(baseValues); setOrigin(baseLabel); }}
                  className="text-xs font-medium text-teal-dark hover:text-canopy flex items-center gap-1 px-2 py-1 rounded-md hover:bg-white transition-colors"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              )}
            </div>
          </div>

          <div className="p-4 sm:p-5 grid sm:grid-cols-2 gap-3">
            {s && values && features.map((key) => {
              const { lo, hi, step } = sliderSpec(s, key);
              const clamped = Math.min(hi, Math.max(lo, values[key]));
              const pct = ((clamped - lo) / (hi - lo)) * 100;
              return (
                <div
                  key={key}
                  className="rounded-lg bg-slate-50/70 border border-border px-3.5 py-3 space-y-2.5 hover:border-mint-border transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`f-${key}`}
                      className="text-xs font-medium text-foreground flex items-center gap-1.5 min-w-0 cursor-help"
                      title={NOTES[key]}
                    >
                      <span className="truncate">{s.explain.labels[key]}</span>
                      <span className="p-0.5 rounded-full bg-mint text-teal-dark flex-shrink-0" title={NOTES[key]}>
                        <Info className="w-3 h-3" />
                      </span>
                    </label>
                    <span className="text-xs font-semibold bg-mint border border-mint-border text-canopy px-2 py-0.5 rounded tabular-nums flex-shrink-0">
                      {fmtFeature(key, values[key])}
                    </span>
                  </div>

                  <input
                    id={`f-${key}`}
                    type="range"
                    min={lo}
                    max={hi}
                    step={step}
                    value={clamped}
                    onChange={(e) => {
                      setValues({ ...values, [key]: parseFloat(e.target.value) });
                      setOrigin("Edited");
                    }}
                    style={{
                      background: `linear-gradient(to right, #0F766E ${pct}%, #E2E8F0 ${pct}%)`,
                    }}
                    className="w-full h-1.5 rounded-full appearance-none cursor-pointer accent-teal-dark block"
                  />
                </div>
              );
            })}
            {!values && (
              <div className="sm:col-span-2 h-64 bg-slate-50 rounded-lg animate-pulse" />
            )}
          </div>
        </div>

        <div className="lg:col-span-2 space-y-4 lg:sticky lg:top-20">
          {error && <div className="card border-danger bg-danger-light text-danger text-sm">{error}</div>}

          {result && (
            <>
              <div className={`rounded-xl border border-border border-t-4 ${zoneStyle.border} ${zoneStyle.bg} shadow-card p-5 text-center space-y-2`}>
                <div className="flex items-center justify-between">
                  <span className="label">Loss chance (1 yr)</span>
                  <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full capitalize ${zoneStyle.badge}`}>
                    {result.zone} risk
                  </span>
                </div>
                <p className={`font-display text-4xl sm:text-5xl font-bold tracking-tight tabular-nums py-1 ${zoneStyle.text}`}>
                  {fmtProb(result.probability)}
                </p>
                <p className="text-xs text-muted tabular-nums">
                  Baseline: <b className="text-foreground">{fmtProb(result.base_probability)}</b> · thresholds{" "}
                  {result.thresholds.medium * 100}% / {result.thresholds.high * 100}%
                </p>
              </div>

              <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
                <div className="px-5 py-3 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
                  <h2 className="font-display font-semibold text-sm text-canopy">Top drivers (TreeSHAP)</h2>
                  <span className="text-[11px] text-muted">Top 6</span>
                </div>
                <div className="p-4">
                  <DriverBars drivers={result.drivers} limit={6} />
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="bg-mint/40 border border-mint-border rounded-xl p-4 flex items-start gap-3 text-xs text-muted leading-relaxed">
        <Info className="w-4 h-4 text-teal-dark flex-shrink-0 mt-0.5" />
        <p>
          <strong className="font-semibold text-canopy">How to read it:</strong> Each bar multiplies the odds of loss compared to an average pixel.
          Moving one slider far from real-world combinations (e.g., an interior pixel with zero mangrove nearby) extrapolates beyond training data.
        </p>
      </div>
    </div>
  );
}
