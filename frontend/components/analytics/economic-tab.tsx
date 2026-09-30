"use client";

import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LabelList } from "recharts";
import { real } from "@/lib/api";
import { useApi, fmtInr, fmtInt } from "@/lib/use-api";

const SERVICES = [
  { key: "fisheries_inr", rate: "fisheries", label: "Fisheries nursery" },
  { key: "coastal_protection_inr", rate: "coastal_protection", label: "Coastal protection" },
  { key: "biodiversity_inr", rate: "biodiversity", label: "Biodiversity" },
  { key: "carbon_market_inr", rate: "carbon_market", label: "Carbon market" },
] as const;

export default function EconomicTab({ belt }: { belt: string }) {
  const { data, error } = useApi(() => real.analytics(belt), [belt]);
  if (error) return <p className="text-muted text-sm">Could not load economic data ({error}).</p>;
  if (!data) return <div className="h-64 bg-gray-100 rounded-xl animate-pulse" />;

  const years = data.years;
  const first = String(years[0]), last = String(years[years.length - 1]);
  const now = data.economic[last];
  const change = now.total_inr - data.economic[first].total_inr;
  const bars = SERVICES.map((s) => ({ label: s.label, crore: +(now[s.key] / 1e7).toFixed(1) }));
  const perHa = data.constants.esv_inr_per_ha_yr;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Kpi label={`Ecosystem value ${last}`} value={`${fmtInr(now.total_inr)}/yr`} sub={`${data.name} · ≈ $${fmtInt(now.total_usd / 1e6)}M`} />
        <Kpi label="Per hectare" value={`${fmtInr(data.constants.esv_total_inr_per_ha_yr)}/yr`} sub="sum of the four services" />
        <Kpi label={`Change since ${first}`} value={`${change >= 0 ? "+" : "−"}${fmtInr(Math.abs(change))}/yr`}
             sub={`${data.net_change_ha >= 0 ? "+" : "−"}${fmtInt(Math.abs(data.net_change_ha))} ha net`} />
        <Kpi label="Largest service" value="Fisheries" sub={`${fmtInr(perHa.fisheries)}/ha/yr`} />
      </div>

      <div className="card">
        <h3 className="section-title mb-1">Annual value by service, {last} (₹ crore)</h3>
        <p className="text-xs text-muted mb-4">Mapped hectares × literature value per hectare for the Konkan coast.</p>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart layout="vertical" data={bars} margin={{ top: 0, right: 56, left: 8, bottom: 0 }}>
            <CartesianGrid stroke="#EEF2F6" horizontal={false} />
            <XAxis type="number" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
            <YAxis type="category" dataKey="label" width={140} tick={{ fontSize: 12, fill: "#1E293B" }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }} formatter={(v) => [`₹${v} crore/yr`, "Value"]} />
            <Bar dataKey="crore" fill="#0D9488" radius={[0, 4, 4, 0]} barSize={18} isAnimationActive={false}>
              <LabelList dataKey="crore" position="right" formatter={(v) => `₹${v} Cr`} style={{ fontSize: 11, fill: "#64748B" }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="card overflow-x-auto">
        <h3 className="section-title mb-4">Value per hectare used</h3>
        <table className="w-full text-sm">
          <tbody>
            {SERVICES.map((s) => (
              <tr key={s.key} className="border-b border-border last:border-0">
                <td className="py-2 text-foreground">{s.label}</td>
                <td className="py-2 text-right tabular-nums">₹{fmtInt(perHa[s.rate])} / ha / yr</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-muted mt-3">
          Rates are literature estimates for the Konkan coast applied everywhere, so other belts are indicative only.
        </p>
      </div>
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="card">
      <p className="label mb-1">{label}</p>
      <p className="text-2xl font-bold text-foreground">{value}</p>
      <p className="text-xs text-muted mt-1">{sub}</p>
    </div>
  );
}
