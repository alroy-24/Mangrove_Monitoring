"use client";

import Link from "next/link";
import { Satellite } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LabelList } from "recharts";
import { real } from "@/lib/api";
import { useApi, fmtHa } from "@/lib/use-api";

const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 100)}%`);
const auc = (x: number | null) => (x == null ? "–" : x.toFixed(2));

/**
 * The 2020 forecast scored against loss seen afterwards by Sentinel-2 (a different sensor and
 * method from the GMW maps the model learned from). `compact` shows only the yearly loss chart.
 */
export default function SentinelCard({ belt, compact = false }: { belt: string; compact?: boolean }) {
  const { data: v } = useApi(() => real.sentinel(belt), [belt]);
  if (!v) return null;
  const years = Object.entries(v.observed_loss_ha_by_year).map(([year, ha]) => ({ year, ha }));
  const total = years.reduce((a, r) => a + r.ha, 0);

  const chart = (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={years} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#EEF2F6" vertical={false} />
        <XAxis dataKey="year" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={{ stroke: "#E2E8F0" }} tickLine={false} />
        <YAxis tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} width={44} />
        <Tooltip contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }}
                 formatter={(val) => [fmtHa(Number(val)), "First seen lost"]} />
        <Bar dataKey="ha" fill="#DC2626" radius={[4, 4, 0, 0]} isAnimationActive={false}>
          <LabelList dataKey="ha" position="top" formatter={(val) => fmtHa(Number(val))} style={{ fontSize: 10, fill: "#64748B" }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );

  if (compact) {
    return (
      <div className="card">
        <h2 className="section-title mb-1 flex items-center gap-2"><Satellite className="w-5 h-5 text-danger" /> Loss seen since 2020 (Sentinel-2)</h2>
        <p className="text-xs text-muted mb-3">
          {fmtHa(total)} of 2020 mangrove turned non-vegetated for two dry seasons running, by the year first seen.
          GMW stops in 2020; this extends the record to {v.years[v.years.length - 1]}.{" "}
          <Link href="/map?layer=observed" className="text-accent hover:underline">See it on the map →</Link>
        </p>
        {chart}
      </div>
    );
  }

  const rows = [["one", v.validation.one], ["cum", v.validation.cum]] as const;
  return (
    <div className="card border-danger/20">
      <h2 className="section-title mb-1 flex items-center gap-2">
        <Satellite className="w-5 h-5 text-danger" /> Forward test: what happened after 2020
      </h2>
      <p className="text-xs text-muted mb-4 max-w-3xl leading-relaxed">
        The 2020→21 forecast scored against loss that Sentinel-2 saw afterwards: a sensor and method the model never
        learned from. {v.method} Regions: {v.tiles.map((t) => t.name).join(", ")}.
      </p>
      <div className="grid lg:grid-cols-5 gap-6">
        <div className="lg:col-span-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-muted text-left">
                <th className="pb-2 font-semibold">Observed loss</th>
                <th className="pb-2 font-semibold text-right">Lost px</th>
                <th className="pb-2 font-semibold text-right">Forecast AUC</th>
                <th className="pb-2 font-semibold text-right">Top 10%</th>
                <th className="pb-2 font-semibold text-right">Edge rule AUC</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([k, h]) => (
                <tr key={k} className="border-b border-border last:border-0">
                  <td className="py-2 text-foreground">{h.label}</td>
                  <td className="py-2 text-right tabular-nums">{h.n_lost.toLocaleString("en-IN")}</td>
                  <td className="py-2 text-right tabular-nums font-semibold">{auc(h.forecast.roc_auc)}</td>
                  <td className="py-2 text-right tabular-nums">{pct(h.forecast.loss_caught_top10pct)}</td>
                  <td className="py-2 text-right tabular-nums text-muted">{auc(h.baseline_near_edge.roc_auc)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted mt-3 leading-relaxed">
            &ldquo;Top 10%&rdquo;: share of the observed loss inside the 10% of 2020 mangrove the forecast rated riskiest.
            The edge rule (closer to the mangrove edge = riskier) is the simplest competitor.
          </p>
        </div>
        <div className="lg:col-span-2">
          <p className="label mb-1">Area first seen lost, by year</p>
          {chart}
        </div>
      </div>
    </div>
  );
}
