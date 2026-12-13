"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ScatterChart, Scatter, ZAxis, Legend,
} from "recharts";
import { Check, ChevronDown } from "lucide-react";
import { fmtFeature } from "@/components/driver-bars";
import { real } from "@/lib/api";
import type { TileStat } from "@/lib/api";
import { COAST_COLOR } from "@/lib/belts";
import { useApi } from "@/lib/use-api";

const CURVES = ["dist_edge_m", "recent_loss_density", "mangrove_density", "mangrove_persistence",
                "dist_built_m", "built_density", "water_occurrence", "elevation_m"];

const X_OPTIONS: { key: keyof TileStat; label: string; fmt: (v: number) => string }[] = [
  { key: "edge_share", label: "Mangrove on an edge", fmt: (v) => `${(v * 100).toFixed(0)}%` },
  { key: "near_built_share", label: "Mangrove within 1 km of built-up land", fmt: (v) => `${(v * 100).toFixed(0)}%` },
  { key: "built_density", label: "Built-up share within 1 km (mean)", fmt: (v) => `${(v * 100).toFixed(1)}%` },
  { key: "water_occurrence", label: "Water occurrence (mean)", fmt: (v) => `${(v * 100).toFixed(0)}%` },
  { key: "mangrove_density", label: "Mangrove density within 300 m (mean)", fmt: (v) => `${(v * 100).toFixed(0)}%` },
  { key: "elevation_m", label: "Median elevation", fmt: (v) => `${v.toFixed(0)} m` },
];

function pearson(x: number[], y: number[]) {
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}
function ranks(v: number[]) {
  const order = v.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array(v.length).fill(0);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) r[order[k][1]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
}

export default function DriversTab({ belt }: { belt: string }) {
  const { data: s } = useApi(() => real.belt(belt), [belt]);
  const { data: stats } = useApi(real.tileStats);
  const [xKey, setXKey] = useState<keyof TileStat>("edge_share");
  const [xOpen, setXOpen] = useState(false);
  const xRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (xRef.current && !xRef.current.contains(e.target as Node)) setXOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const xOpt = X_OPTIONS.find((o) => o.key === xKey)!;

  const curves = useMemo(() => {
    if (!s) return [];
    return CURVES.filter((k) => s.driver_curves[k]?.length).map((k) => ({
      key: k, label: s.explain.labels[k],
      bins: s.driver_curves[k].map((b) => ({ bin: `${fmtFeature(k, b.lo)}–${fmtFeature(k, b.hi)}`, rate: +(b.rate * 100).toFixed(3) })),
    }));
  }, [s]);
  const yMax = Math.max(0.1, ...curves.flatMap((c) => c.bins.map((b) => b.rate)));

  const points = (stats?.tiles ?? []).filter((t) => t.loss_rate_pct_yr != null);
  const xs = points.map((t) => Number(t[xKey])), ys = points.map((t) => t.loss_rate_pct_yr as number);
  const r = points.length > 2 ? pearson(xs, ys) : null;
  const rho = points.length > 2 ? pearson(ranks(xs), ranks(ys)) : null;
  const coasts = Array.from(new Set(points.map((p) => p.coast)));

  return (
    <div className="space-y-6">
      {s && (
        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-semibold text-base text-canopy">
                Observed yearly loss rate by feature, {s.name}
              </h3>
              <p className="text-xs text-muted mt-0.5">
                Loss rate across feature deciles (2007–2019, shared vertical scale).
              </p>
            </div>
            <span className="text-xs font-medium bg-white border border-mint-border text-canopy px-2.5 py-0.5 rounded-md">
              {curves.length} features
            </span>
          </div>

          <div className="p-5 grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {curves.map((c) => (
              <div key={c.key} className="rounded-xl bg-slate-50/70 border border-border p-3.5">
                <p className="text-xs font-semibold text-canopy mb-2 truncate" title={c.label}>{c.label}</p>
                <ResponsiveContainer width="100%" height={145}>
                  <BarChart data={c.bins} margin={{ top: 4, right: 4, left: -18, bottom: 0 }} barCategoryGap={2}>
                    <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="bin" tick={false} axisLine={{ stroke: "#CBD5E1" }} />
                    <YAxis domain={[0, yMax]} tick={{ fontSize: 10, fill: "#64748B" }} axisLine={false} tickLine={false}
                           tickFormatter={(v) => `${Number(v).toFixed(1)}%`} />
                    <Tooltip contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }}
                             formatter={(v) => [`${v}% lost / yr`, "Loss rate"]} />
                    <Bar dataKey="rate" fill="#DC2626" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
                <p className="text-[11px] text-muted flex justify-between mt-1 tabular-nums">
                  <span>{c.bins[0]?.bin.split("–")[0]}</span><span>{c.bins[c.bins.length - 1]?.bin.split("–")[1]}</span>
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {points.length > 0 && (
        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-semibold text-base text-canopy">
                Across all {points.length} regions
              </h3>
              <p className="text-xs text-muted mt-0.5">
                Mean yearly gross loss (%) vs regional characteristic in 2020.
              </p>
            </div>

            <div className="relative" ref={xRef}>
              <button
                type="button"
                onClick={() => setXOpen((o) => !o)}
                aria-haspopup="listbox"
                aria-expanded={xOpen}
                aria-label="Characteristic on the horizontal axis"
                className="flex items-center gap-2 bg-white hover:bg-mint/60 border border-mint-border text-canopy text-xs sm:text-sm font-medium rounded-lg px-3.5 py-1.5 transition-colors"
              >
                <span className="truncate max-w-[220px]">{xOpt.label}</span>
                <ChevronDown className={`w-4 h-4 text-canopy/70 flex-shrink-0 transition-transform ${xOpen ? "rotate-180" : ""}`} />
              </button>
              {xOpen && (
                <ul
                  role="listbox"
                  className="absolute right-0 mt-1.5 w-72 max-h-64 overflow-y-auto bg-white border border-border rounded-xl shadow-card-hover py-1 z-40"
                >
                  {X_OPTIONS.map((o) => {
                    const active = o.key === xKey;
                    return (
                      <li key={String(o.key)}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => { setXKey(o.key); setXOpen(false); }}
                          className={`w-full flex items-center justify-between gap-2 px-3.5 py-2 text-xs sm:text-sm text-left transition-colors ${
                            active ? "bg-mint text-canopy font-semibold" : "text-foreground hover:bg-slate-50"
                          }`}
                        >
                          <span className="truncate">{o.label}</span>
                          {active && <Check className="w-3.5 h-3.5 text-teal-dark flex-shrink-0" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          <div className="p-5 grid lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2">
              <ResponsiveContainer width="100%" height={300}>
                <ScatterChart margin={{ top: 10, right: 16, left: 0, bottom: 24 }}>
                  <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" />
                  <XAxis type="number" dataKey="x" tick={{ fontSize: 11, fill: "#64748B" }} tickFormatter={(v) => xOpt.fmt(Number(v))}
                         label={{ value: xOpt.label, position: "insideBottom", offset: -14, fontSize: 11, fill: "#64748B" }} />
                  <YAxis type="number" dataKey="y" tick={{ fontSize: 11, fill: "#64748B" }} width={44} tickFormatter={(v) => `${v}%`} />
                  <ZAxis range={[90, 90]} />
                  <Tooltip contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }}
                           content={({ payload }) => {
                             const p = payload?.[0]?.payload as (TileStat & { x: number; y: number }) | undefined;
                             if (!p) return null;
                             return (
                               <div className="bg-white border border-border rounded-lg px-3 py-2 text-xs shadow-card-hover">
                                 <p className="font-semibold text-canopy">{p.name}</p>
                                 <p className="text-muted">{p.belt_name}</p>
                                 <p className="mt-1">{xOpt.label}: <b>{xOpt.fmt(p.x)}</b></p>
                                 <p>Loss: <b className="text-danger">{p.y.toFixed(2)}% / yr</b></p>
                               </div>
                             );
                           }} />
                  <Legend verticalAlign="top" align="right" wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />
                  {coasts.map((c) => (
                    <Scatter key={c} name={`${c} coast`.replace("Islands coast", "Islands")}
                             data={points.filter((p) => p.coast === c).map((p) => ({ ...p, x: Number(p[xKey]), y: p.loss_rate_pct_yr }))}
                             fill={COAST_COLOR[c] ?? "#64748B"} stroke="#FFFFFF" strokeWidth={2} isAnimationActive={false} />
                  ))}
                </ScatterChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-mint/50 border border-mint-border p-3.5 text-center">
                  <p className="label text-[10px]">Pearson r</p>
                  <p className="font-display text-2xl font-bold text-canopy tabular-nums mt-1">{r?.toFixed(2) ?? "–"}</p>
                </div>
                <div className="rounded-xl bg-mint/50 border border-mint-border p-3.5 text-center">
                  <p className="label text-[10px]">Spearman ρ</p>
                  <p className="font-display text-2xl font-bold text-canopy tabular-nums mt-1">{rho?.toFixed(2) ?? "–"}</p>
                </div>
              </div>
              <p className="text-xs text-muted leading-relaxed bg-slate-50 border border-border rounded-lg p-3">
                n = {points.length} regions, so only |r| above ~0.4 is distinguishable from no relationship (p &lt; 0.05).
                Read regional correlations as descriptive; the per-pixel deciles and SHAP drivers control for other features.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
