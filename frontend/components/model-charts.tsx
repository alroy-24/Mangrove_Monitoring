"use client";

import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ScatterChart, Scatter,
  ReferenceLine, LabelList, ZAxis,
} from "recharts";
import type { Backtest, BeltSummary, CalibrationBin, FeatureImportance, National } from "@/lib/api";
import { fmtHa } from "@/lib/use-api";

const AXIS = { fontSize: 11, fill: "#64748B" };
const TIP = { border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 };

/** How much each validation scheme says the model scores: random k-fold flatters spatial data. */
export function ValidationBars({ v }: { v: BeltSummary["validation"] }) {
  const rows = [
    { name: "Random 5-fold", auc: v.random_kfold_auc, note: "pixels mixed at random" },
    { name: `Spatial blocks (${v.block_km} km)`, auc: v.spatial_block_kfold_auc, note: "whole blocks held out" },
    { name: "Held-out year", auc: v.temporal_holdout_auc ?? 0, note: "the honest test: a future year" },
  ];
  return (
    <div className="space-y-3" role="table" aria-label="ROC-AUC by validation scheme">
      {rows.map((r) => (
        <div key={r.name} role="row" className="grid grid-cols-[10rem_1fr_3rem] items-center gap-3 text-sm">
          <span role="cell" className="text-foreground">{r.name}<span className="block text-xs text-muted">{r.note}</span></span>
          <span role="cell" className="relative h-3 bg-gray-100 rounded-sm" aria-hidden>
            <span className="absolute left-0 top-0 bottom-0 rounded-sm bg-teal"
                  style={{ width: `${Math.max(0, (r.auc - 0.5) / 0.5) * 100}%` }} />
          </span>
          <span role="cell" className="text-right tabular-nums font-semibold">{r.auc.toFixed(3)}</span>
        </div>
      ))}
      <p className="text-xs text-muted">Bars start at 0.5 (chance). ROC-AUC on the training years for the two k-fold schemes.</p>
    </div>
  );
}

/** Reliability: mean forecast vs observed loss rate per probability bin, log axes, y = x is perfect. */
export function CalibrationChart({ bins }: { bins: CalibrationBin[] }) {
  const data = bins.filter((b) => b.predicted > 0 && b.observed > 0).map((b) => ({
    x: b.predicted * 100, y: b.observed * 100, share: b.share * 100,
    label: `${(b.lo * 100).toFixed(2)}–${(b.hi * 100).toFixed(0)}%`,
  }));
  return (
    <ResponsiveContainer width="100%" height={260}>
      <ScatterChart margin={{ top: 10, right: 16, left: 0, bottom: 16 }}>
        <CartesianGrid stroke="#EEF2F6" />
        <XAxis type="number" dataKey="x" scale="log" domain={[0.01, 100]} ticks={[0.01, 0.1, 1, 10, 100]} tick={AXIS}
               tickFormatter={(v) => `${v}%`} label={{ value: "forecast loss rate", position: "insideBottom", offset: -8, fontSize: 11, fill: "#64748B" }} />
        <YAxis type="number" dataKey="y" scale="log" domain={[0.01, 100]} ticks={[0.01, 0.1, 1, 10, 100]} tick={AXIS} width={44}
               tickFormatter={(v) => `${v}%`} />
        <ZAxis type="number" dataKey="share" range={[60, 400]} />
        <ReferenceLine segment={[{ x: 0.01, y: 0.01 }, { x: 100, y: 100 }]} stroke="#94A3B8" />
        <Tooltip contentStyle={TIP} formatter={(v, name) => [`${Number(v).toFixed(2)}%`, name === "x" ? "Forecast" : name === "y" ? "Observed" : "Share of mangrove"]} />
        <Scatter data={data} fill="#0D9488" stroke="#FFFFFF" strokeWidth={2} isAnimationActive={false} />
      </ScatterChart>
    </ResponsiveContainer>
  );
}

/** Leave-one-period-out: loss the model expected for a year it never saw vs what GMW recorded. */
export function BacktestChart({ backtests }: { backtests: Backtest[] }) {
  const data = backtests.map((b) => ({ period: b.period.replace("-", "→"), Expected: b.expected_ha, Observed: b.observed_ha }));
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
        <CartesianGrid stroke="#EEF2F6" vertical={false} />
        <XAxis dataKey="period" tick={AXIS} axisLine={{ stroke: "#E2E8F0" }} tickLine={false} />
        <YAxis tick={AXIS} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => Number(v).toLocaleString("en-IN")} />
        <Tooltip contentStyle={TIP} formatter={(v, name) => [fmtHa(Number(v)), name]} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="Expected" fill="#2a78d6" radius={[4, 4, 0, 0]} isAnimationActive={false} />
        <Bar dataKey="Observed" fill="#eb6834" radius={[4, 4, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Feature importance as mean |TreeSHAP| (one series, one colour). */
export function ImportanceBars({ items }: { items: FeatureImportance[] }) {
  const data = items.map((d) => ({ feature: d.feature, value: +(d.mean_abs_shap ?? d.importance).toFixed(3) }));
  return (
    <ResponsiveContainer width="100%" height={Math.max(220, data.length * 30)}>
      <BarChart layout="vertical" data={data} margin={{ top: 0, right: 40, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#EEF2F6" horizontal={false} />
        <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} />
        <YAxis type="category" dataKey="feature" tick={{ fontSize: 12, fill: "#1E293B" }} axisLine={false} tickLine={false} width={170} />
        <Tooltip contentStyle={TIP} formatter={(v) => [Number(v).toFixed(3), "mean |SHAP| (log-odds)"]} />
        <Bar dataKey="value" fill="#0D9488" radius={[0, 4, 4, 0]} barSize={14} isAnimationActive={false}>
          <LabelList dataKey="value" position="right" style={{ fontSize: 11, fill: "#64748B" }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Cross-belt transfer as a table shaded by ROC-AUC (one sequential hue). */
export function TransferMatrix({ n }: { n: National }) {
  const shade = (auc: number | undefined) => {
    if (auc == null) return "#F8FAFC";
    const t = Math.max(0, Math.min(1, (auc - 0.5) / 0.45));
    // blue ramp 100 -> 500
    const stops = ["#cde2fb", "#9ec5f4", "#6da7ec", "#3987e5", "#256abf"];
    return stops[Math.min(stops.length - 1, Math.floor(t * stops.length))];
  };
  const ink = (auc: number | undefined) => (auc != null && (auc - 0.5) / 0.45 > 0.6 ? "#FFFFFF" : "#1E293B");
  return (
    <div className="overflow-x-auto">
      <table className="text-sm border-separate" style={{ borderSpacing: 2 }}>
        <thead>
          <tr>
            <th className="text-left text-xs text-muted font-semibold pr-3">Trained on ↓ · tested on →</th>
            {n.belts.map((b) => <th key={b.key} className="text-xs text-muted font-semibold px-2 pb-1 max-w-[7rem]">{b.name}</th>)}
          </tr>
        </thead>
        <tbody>
          {n.matrix.map((row, i) => (
            <tr key={n.belts[i].key}>
              <td className="text-xs text-foreground font-medium pr-3 py-1">{n.belts[i].name}</td>
              {row.map((c, j) => (
                <td key={j} className={`text-center tabular-nums px-2 py-1.5 rounded ${i === j ? "font-bold" : ""}`}
                    style={{ background: shade(c?.roc_auc), color: ink(c?.roc_auc) }}
                    title={c ? `${Math.round(c.loss_caught_top10pct * 100)}% of loss in the riskiest 10%` : "no losses to score"}>
                  {c ? c.roc_auc.toFixed(2) : "–"}
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <td className="text-xs text-foreground font-medium pr-3 py-1 pt-3">All other belts pooled</td>
            {n.belts.map((b) => {
              const c = n.leave_one_out[b.key];
              return (
                <td key={b.key} className="text-center tabular-nums px-2 py-1.5 rounded pt-3"
                    style={{ background: shade(c?.roc_auc), color: ink(c?.roc_auc) }}>
                  {c ? c.roc_auc.toFixed(2) : "–"}
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
