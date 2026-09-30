"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, MapPin } from "lucide-react";
import BeltSelect from "@/components/belt-select";
import DriverBars, { fmtFeature } from "@/components/driver-bars";
import { real } from "@/lib/api";
import type { BeltSummary, PredictResult } from "@/lib/api";
import { resolveBelt, useBelt } from "@/lib/belts";
import { useApi, fmtProb } from "@/lib/use-api";

// What each feature measures (all known at the forecast year, nothing from the future)
const NOTES: Record<string, string> = {
  dist_recent_loss_m: "Distance to the nearest pixel lost between the two previous maps.",
  recent_loss_density: "Share of mangrove within ~300 m that was lost between the two previous maps.",
  dist_edge_m: "Distance to the nearest non-mangrove pixel. 30 m means the pixel is on the edge.",
  mangrove_density: "Share of the ~300 m neighbourhood that is mangrove.",
  years_mangrove: "How many earlier GMW maps (of up to 10) show this pixel as mangrove.",
  dist_built_m: "Distance to built-up land (GHSL, cells ≥ 20% built).",
  built_density: "Built-up share within ~1 km.",
  dist_water_m: "Distance to water present in at least 75% of the previous 10 years.",
  water_occurrence: "Share of the previous 10 years this pixel was water (JRC).",
  elevation_m: "NASADEM elevation (a surface model: canopy raises it).",
};

function sliderSpec(s: BeltSummary, key: string) {
  const bins = s.driver_curves[key] ?? [];
  const lo = bins.length ? bins[0].lo : 0;
  let hi = bins.length ? bins[bins.length - 1].hi : 1;
  if (key.endsWith("_m") && key !== "elevation_m") hi = Math.min(hi, 10000);
  const step = key.endsWith("_m") ? (key === "elevation_m" ? 0.5 : 10) : key === "years_mangrove" ? 1 : 0.01;
  return { lo: Math.min(lo, 0), hi: Math.max(hi, lo + step), step };
}

export default function PredictPage() {
  const { data: index } = useApi(real.index);
  const [belt, setBelt] = useBelt();
  const beltKey = resolveBelt(index?.belts, belt);
  const { data: s } = useApi(() => real.belt(beltKey), [beltKey]);
  const { data: ex } = useApi(() => real.examples(beltKey), [beltKey]);
  const [values, setValues] = useState<Record<string, number> | null>(null);
  const [origin, setOrigin] = useState<string | null>(null);
  const [result, setResult] = useState<PredictResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Start from the belt's typical real pixel
  useEffect(() => {
    const typical = ex?.examples.find((e) => e.label === "Typical pixel") ?? ex?.examples[0];
    if (typical) { setValues(typical.features); setOrigin(`${typical.label} · ${typical.tile_name}`); }
  }, [ex]);

  // Predict as the values change (debounced)
  useEffect(() => {
    if (!values || !s) return;
    const id = setTimeout(() => {
      real.predict(beltKey, values).then((r) => { setResult(r); setError(null); })
        .catch((e: Error) => setError(e.message));
    }, 250);
    return () => clearTimeout(id);
  }, [values, s, beltKey]);

  const features = useMemo(() => s?.explain.features ?? [], [s]);
  const zoneTone = result?.zone === "high" ? "border-danger bg-danger-light text-danger"
    : result?.zone === "medium" ? "border-warning bg-warning-light text-warning" : "border-accent bg-accent-light text-accent";

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2 text-teal text-sm font-medium mb-1">
          <Activity className="w-4 h-4" /> Risk Prediction
        </div>
        <h1 className="text-2xl font-bold text-foreground">Try the Loss Model</h1>
        <p className="text-muted text-sm mt-1 max-w-3xl">
          Start from a real 30 m pixel, then change any feature to see how the belt&apos;s model responds. The result is
          the chance the pixel is lost within a year, with a TreeSHAP breakdown of why.
        </p>
      </div>

      {index && <BeltSelect belts={index.belts} value={beltKey} onChange={setBelt} />}

      {ex && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted">Start from a real pixel:</span>
          {ex.examples.map((e) => (
            <button key={e.label} className="btn-outline py-1.5 text-xs flex items-center gap-1.5"
                    onClick={() => { setValues(e.features); setOrigin(`${e.label} · ${e.tile_name}`); }}>
              <MapPin className="w-3.5 h-3.5" /> {e.label} ({fmtProb(e.risk)})
            </button>
          ))}
        </div>
      )}

      <div className="grid lg:grid-cols-5 gap-6">
        <div className="lg:col-span-3 card space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="section-title">Pixel features</h2>
            {origin && <span className="text-xs text-muted">{origin}</span>}
          </div>
          {s && values && features.map((key) => {
            const { lo, hi, step } = sliderSpec(s, key);
            return (
              <div key={key}>
                <div className="flex justify-between items-center mb-1">
                  <label htmlFor={`f-${key}`} className="text-sm font-medium text-foreground">{s.explain.labels[key]}</label>
                  <span className="text-sm font-semibold text-accent tabular-nums">{fmtFeature(key, values[key])}</span>
                </div>
                <input
                  id={`f-${key}`} type="range" min={lo} max={hi} step={step} value={Math.min(hi, Math.max(lo, values[key]))}
                  onChange={(e) => { setValues({ ...values, [key]: parseFloat(e.target.value) }); setOrigin("Edited"); }}
                  className="w-full h-2 bg-gray-200 rounded-full appearance-none cursor-pointer accent-accent"
                />
                <p className="text-xs text-muted mt-1 leading-relaxed">{NOTES[key]}</p>
              </div>
            );
          })}
          {!values && <div className="h-64 bg-gray-50 rounded-lg animate-pulse" />}
        </div>

        <div className="lg:col-span-2 space-y-4">
          {error && <div className="card border-danger bg-danger-light text-danger text-sm">{error}</div>}
          {result && (
            <>
              <div className={`card border-2 text-center ${zoneTone}`}>
                <p className="label mb-2">Chance of loss within a year</p>
                <p className="text-5xl font-bold mb-1">{fmtProb(result.probability)}</p>
                <span className="text-sm font-semibold capitalize">{result.zone} risk</span>
                <p className="text-xs text-muted mt-2">
                  Baseline for an average pixel: {fmtProb(result.base_probability)} · classes at{" "}
                  {result.thresholds.medium * 100}% and {result.thresholds.high * 100}%
                </p>
              </div>
              <div className="card">
                <p className="section-title mb-3">Why</p>
                <DriverBars drivers={result.drivers} />
              </div>
            </>
          )}
        </div>
      </div>

      <div className="card bg-slate-50 border-slate-200 text-xs text-muted leading-relaxed">
        <strong className="text-foreground">How to read it:</strong> each bar is a feature&apos;s TreeSHAP contribution in
        log-odds, shown as how many times it multiplies the odds of loss compared with the average pixel. The effects
        add up (in log-odds) to the prediction. Moving one slider far from real combinations (for example, an interior
        pixel with no mangrove around it) asks the model about situations it never saw, so treat those answers loosely.
      </div>
    </div>
  );
}
