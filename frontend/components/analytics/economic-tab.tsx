"use client";

import {
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LabelList,
  Cell,
} from "recharts";
import { IndianRupee, Landmark, TrendingDown, Fish, Info } from "lucide-react";
import StatCard from "@/components/stat-card";
import { real } from "@/lib/api";
import { useApi, fmtInr, fmtInt } from "@/lib/use-api";

const SERVICES = [
  { key: "fisheries_inr", rate: "fisheries", label: "Fisheries nursery", color: "#0F3D2E" },
  { key: "coastal_protection_inr", rate: "coastal_protection", label: "Coastal protection", color: "#0F766E" },
  { key: "biodiversity_inr", rate: "biodiversity", label: "Biodiversity", color: "#16A34A" },
  { key: "carbon_market_inr", rate: "carbon_market", label: "Carbon market", color: "#4D7C0F" },
] as const;

export default function EconomicTab({ belt }: { belt: string }) {
  const { data, error } = useApi(() => real.analytics(belt), [belt]);
  if (error) return <p className="text-muted text-sm">Could not load economic data ({error}).</p>;
  if (!data) return <div className="h-64 bg-slate-100 rounded-xl animate-pulse" />;

  const years = data.years;
  const first = String(years[0]), last = String(years[years.length - 1]);
  const now = data.economic[last];
  const change = now.total_inr - data.economic[first].total_inr;
  const bars = SERVICES.map((s) => ({ label: s.label, crore: +(now[s.key] / 1e7).toFixed(1), color: s.color }));
  const timeline = years.map((y) => ({
    year: String(y),
    crore: +(data.economic[String(y)].total_inr / 1e7).toFixed(1),
  }));
  const perHa = data.constants.esv_inr_per_ha_yr;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          icon={<IndianRupee className="w-4 h-4" />}
          color="green"
          highlight
          label={`Ecosystem value (${last})`}
          value={`${fmtInr(now.total_inr)}/yr`}
          sub={`${data.name} · ≈ $${fmtInt(now.total_usd / 1e6)}M`}
        />
        <StatCard
          icon={<Landmark className="w-4 h-4" />}
          color="teal"
          label="Per hectare"
          value={`${fmtInr(data.constants.esv_total_inr_per_ha_yr)}/yr`}
          sub="Sum of all four services"
        />
        <StatCard
          icon={<TrendingDown className="w-4 h-4" />}
          color={change >= 0 ? "green" : "red"}
          label={`Change since ${first}`}
          value={`${change >= 0 ? "+" : "−"}${fmtInr(Math.abs(change))}/yr`}
          sub={`${data.net_change_ha >= 0 ? "+" : "−"}${fmtInt(Math.abs(data.net_change_ha))} ha net`}
        />
        <StatCard
          icon={<Fish className="w-4 h-4" />}
          color="yellow"
          label="Largest service"
          value="Fisheries"
          sub={`${fmtInr(perHa.fisheries)}/ha/yr`}
        />
      </div>

      <div className="grid lg:grid-cols-5 gap-6 items-stretch">
        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden lg:col-span-3 flex flex-col">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-semibold text-base text-canopy">Annual value by service ({last})</h3>
              <p className="text-xs text-muted mt-0.5">Mapped hectares × literature rate per hectare.</p>
            </div>
            <span className="text-xs font-medium bg-white border border-mint-border text-canopy px-2.5 py-0.5 rounded-md">
              ₹ Crore/yr
            </span>
          </div>
          <div className="p-5 flex-1">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart layout="vertical" data={bars} margin={{ top: 4, right: 64, left: 8, bottom: 0 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="label" width={135} tick={{ fontSize: 12, fill: "#1E293B" }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }} formatter={(v) => [`₹${v} crore/yr`, "Value"]} />
                <Bar dataKey="crore" radius={[0, 4, 4, 0]} barSize={20} isAnimationActive={false}>
                  {bars.map((b) => (
                    <Cell key={b.label} fill={b.color} />
                  ))}
                  <LabelList dataKey="crore" position="right" formatter={(v) => `₹${v} Cr`} style={{ fontSize: 11, fill: "#475569", fontWeight: 600 }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden lg:col-span-2 flex flex-col">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-semibold text-base text-canopy">Value over time</h3>
              <p className="text-xs text-muted mt-0.5">Total ecosystem value ({first}–{last}).</p>
            </div>
            <span className="text-xs font-medium bg-white border border-mint-border text-canopy px-2.5 py-0.5 rounded-md">
              ₹ Crore
            </span>
          </div>
          <div className="p-5 flex-1">
            <ResponsiveContainer width="100%" height={240}>
              <AreaChart data={timeline} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="year" tick={{ fontSize: 10, fill: "#64748B" }} axisLine={{ stroke: "#CBD5E1" }} tickLine={false} />
                <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} width={48} />
                <Tooltip contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }} formatter={(v) => [`₹${v} Cr/yr`, "Total value"]} />
                <Area
                  type="monotone"
                  dataKey="crore"
                  stroke="#0F766E"
                  fill="#0F766E"
                  fillOpacity={0.1}
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: "#0F766E", strokeWidth: 0 }}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
        <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
          <h3 className="font-display font-semibold text-base text-canopy">Valuation rates per hectare</h3>
          <span className="text-xs font-medium bg-white border border-mint-border text-canopy px-2.5 py-0.5 rounded-md">
            4 services
          </span>
        </div>
        <div className="divide-y divide-border">
          {SERVICES.map((s) => (
            <div key={s.key} className="px-5 py-3 flex items-center justify-between gap-3 text-sm hover:bg-mint/30 transition-colors">
              <span className="flex items-center gap-2.5 font-medium text-foreground">
                <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="tabular-nums font-semibold text-canopy">₹{fmtInt(perHa[s.rate])} / ha / yr</span>
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-start gap-2 bg-slate-50/80 border border-border rounded-lg px-4 py-2.5 text-[11px] text-muted leading-relaxed">
        <Info className="w-3.5 h-3.5 text-slate-400 flex-shrink-0 mt-0.5" />
        <p>Rates are literature estimates for the Konkan coast applied across belts; other belts are indicative.</p>
      </div>
    </div>
  );
}
