"use client";

import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { Leaf, Wind, TrendingDown, IndianRupee, Info } from "lucide-react";
import StatCard from "@/components/stat-card";
import { real } from "@/lib/api";
import { useApi, fmtInr, fmtInt } from "@/lib/use-api";

const mt = (t: number) => `${(t / 1e6).toFixed(2)} Mt`;

export default function CarbonTab({ belt }: { belt: string }) {
  const { data, error } = useApi(() => real.analytics(belt), [belt]);
  if (error) return <p className="text-muted text-sm">Could not load carbon data ({error}).</p>;
  if (!data) return <div className="h-64 bg-slate-100 rounded-xl animate-pulse" />;

  const years = data.years;
  const first = String(years[0]), last = String(years[years.length - 1]);
  const now = data.carbon[last];
  const chart = years.map((y) => ({
    year: String(y),
    stock: +(data.carbon[String(y)].carbon_stock_tco2 / 1e6).toFixed(3),
    seqK: +(data.carbon[String(y)].annual_seq_tco2 / 1e3).toFixed(1),
  }));
  const c = data.constants;
  const gmwLast = data.gmw_last_year;
  const hasS2 = gmwLast != null && years[years.length - 1] > gmwLast;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          icon={<Leaf className="w-4 h-4" />}
          color="green"
          highlight
          label={`Carbon stock (${last})`}
          value={`${mt(now.carbon_stock_tco2)}CO₂`}
          sub={`${fmtInt(now.area_ha)} ha × ${c.carbon_stock_tc_per_ha} tC/ha`}
        />
        <StatCard
          icon={<Wind className="w-4 h-4" />}
          color="teal"
          label="Annual sequestration"
          value={`${fmtInt(now.annual_seq_tco2)} tCO₂`}
          sub={`${c.seq_rate_tco2_per_ha_yr} tCO₂/ha/yr`}
        />
        <StatCard
          icon={<TrendingDown className="w-4 h-4" />}
          color={data.net_change_ha >= 0 ? "green" : "red"}
          label={`Net change (${first}–${last})`}
          value={`${data.net_change_ha >= 0 ? "+" : "−"}${fmtInt(Math.abs(data.net_change_ha))} ha`}
          sub={data.carbon_lost_tco2 > 0 ? `${mt(data.carbon_lost_tco2)}CO₂ stock lost` : "No net stock loss"}
        />
        <StatCard
          icon={<IndianRupee className="w-4 h-4" />}
          color="yellow"
          label="Sequestration value"
          value={`${fmtInr(now.carbon_value_inr)}/yr`}
          sub={`at ₹${fmtInt(c.carbon_price_inr_per_tco2)}/tCO₂`}
        />
      </div>

      <div className="grid lg:grid-cols-5 gap-6 items-stretch">
        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden lg:col-span-3 flex flex-col">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-semibold text-base text-canopy">
                Carbon stock, {data.name}
              </h3>
              <p className="text-xs text-muted mt-0.5">
                Million tonnes CO₂ equivalent ({first}–{last}).
              </p>
            </div>
            <span className="text-xs font-medium bg-white border border-mint-border text-canopy px-2.5 py-0.5 rounded-md">
              MtCO₂
            </span>
          </div>
          <div className="p-5 flex-1">
            <ResponsiveContainer width="100%" height={260}>
              <AreaChart data={chart} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="year" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={{ stroke: "#CBD5E1" }} tickLine={false} />
                <YAxis
                  domain={["auto", "auto"]}
                  tick={{ fontSize: 11, fill: "#64748B" }}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                  tickFormatter={(v) => Number(v).toFixed(1)}
                />
                <Tooltip
                  contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }}
                  formatter={(v) => [`${Number(v).toFixed(3)} MtCO₂`, "Carbon stock"]}
                />
                {hasS2 && (
                  <ReferenceLine
                    x={String(gmwLast)}
                    stroke="#0F3D2E"
                    strokeOpacity={0.45}
                    strokeDasharray="4 4"
                    label={{ value: "Sentinel-2 →", position: "insideTopRight", fontSize: 11, fill: "#0F3D2E" }}
                  />
                )}
                <Area
                  type="monotone"
                  dataKey="stock"
                  stroke="#16A34A"
                  fill="#16A34A"
                  fillOpacity={0.1}
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: "#16A34A", strokeWidth: 0 }}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden lg:col-span-2 flex flex-col">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-semibold text-base text-canopy">Annual CO₂ capture</h3>
              <p className="text-xs text-muted mt-0.5">Thousand tonnes CO₂/yr by map year.</p>
            </div>
            <span className="text-xs font-medium bg-white border border-mint-border text-canopy px-2.5 py-0.5 rounded-md">
              ktCO₂/yr
            </span>
          </div>
          <div className="p-5 flex-1">
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={chart} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="year" tick={{ fontSize: 10, fill: "#64748B" }} axisLine={{ stroke: "#CBD5E1" }} tickLine={false} />
                <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} width={44} />
                <Tooltip
                  contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }}
                  formatter={(v) => [`${v} ktCO₂/yr`, "Sequestration"]}
                />
                <Bar dataKey="seqK" fill="#0F766E" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
        <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
          <h3 className="font-display font-semibold text-base text-canopy">By map year</h3>
          <span className="text-xs font-medium bg-white border border-mint-border text-canopy px-2.5 py-0.5 rounded-md tabular-nums">
            {years.length} years
          </span>
        </div>
        <div className="max-h-[300px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 border-b border-border text-muted text-xs uppercase tracking-wide z-10">
              <tr>
                <th className="text-left px-5 py-2.5 font-semibold">Year</th>
                <th className="text-right px-4 py-2.5 font-semibold">Area (ha)</th>
                <th className="text-right px-4 py-2.5 font-semibold">Stock (tCO₂)</th>
                <th className="text-right px-5 py-2.5 font-semibold">Sequestration (tCO₂/yr)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {years.map((y) => {
                const r = data.carbon[String(y)];
                return (
                  <tr key={y} className="hover:bg-mint/30 transition-colors">
                    <td className="px-5 py-2.5 font-medium text-canopy tabular-nums">{y}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-foreground">{fmtInt(r.area_ha)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-muted">{fmtInt(r.carbon_stock_tco2)}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums font-medium text-teal-dark">{fmtInt(r.annual_seq_tco2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex items-start gap-2 bg-slate-50/80 border border-border rounded-lg px-4 py-2.5 text-[11px] text-muted leading-relaxed">
        <Info className="w-3.5 h-3.5 text-slate-400 flex-shrink-0 mt-0.5" />
        <p>
          Constants: {c.carbon_stock_tc_per_ha} tC/ha ecosystem stock (tropical mangrove average incl. soil), {c.co2_per_tc} tCO₂ per tC,{" "}
          {c.seq_rate_tco2_per_ha_yr} tCO₂/ha/yr sequestration. Areas are measured; carbon values are order-of-magnitude estimates.
        </p>
      </div>
    </div>
  );
}
