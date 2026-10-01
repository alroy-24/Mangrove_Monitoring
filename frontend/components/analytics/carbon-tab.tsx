"use client";

import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from "recharts";
import { Leaf, Wind, TrendingDown, IndianRupee } from "lucide-react";
import { real } from "@/lib/api";
import { useApi, fmtInr, fmtInt } from "@/lib/use-api";

const mt = (t: number) => `${(t / 1e6).toFixed(2)} Mt`;

export default function CarbonTab({ belt }: { belt: string }) {
  const { data, error } = useApi(() => real.analytics(belt), [belt]);
  if (error) return <p className="text-muted text-sm">Could not load carbon data ({error}).</p>;
  if (!data) return <div className="h-64 bg-gray-100 rounded-xl animate-pulse" />;

  const years = data.years;
  const first = String(years[0]), last = String(years[years.length - 1]);
  const now = data.carbon[last];
  const chart = years.map((y) => ({ year: String(y), stock: data.carbon[String(y)].carbon_stock_tco2 / 1e6 }));
  const c = data.constants;
  const gmwLast = data.gmw_last_year;
  const hasS2 = gmwLast != null && years[years.length - 1] > gmwLast;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Kpi icon={<Leaf className="w-5 h-5" />} label={`Carbon stock ${last}`} value={`${mt(now.carbon_stock_tco2)}CO₂`}
             sub={`${fmtInt(now.area_ha)} ha × ${c.carbon_stock_tc_per_ha} tC/ha`} />
        <Kpi icon={<Wind className="w-5 h-5" />} label="Sequestered per year" value={`${fmtInt(now.annual_seq_tco2)} tCO₂`}
             sub={`${c.seq_rate_tco2_per_ha_yr} tCO₂/ha/yr`} />
        <Kpi icon={<TrendingDown className="w-5 h-5" />} label={`Net change ${first}–${last}`}
             value={`${data.net_change_ha >= 0 ? "+" : "−"}${fmtInt(Math.abs(data.net_change_ha))} ha`}
             sub={data.carbon_lost_tco2 > 0 ? `${mt(data.carbon_lost_tco2)}CO₂ of stock lost` : "no net loss of stock"} />
        <Kpi icon={<IndianRupee className="w-5 h-5" />} label="Sequestration value" value={`${fmtInr(now.carbon_value_inr)}/yr`}
             sub={`at ₹${fmtInt(c.carbon_price_inr_per_tco2)}/tCO₂`} />
      </div>

      <div className="card">
        <h3 className="section-title mb-1">Carbon stock, {data.name} (MtCO₂)</h3>
        <p className="text-xs text-muted mb-4">
          Stock follows mapped area: Global Mangrove Watch hectares × a literature stock per hectare.
          {hasS2 && ` After ${gmwLast}: GMW ${gmwLast} minus Sentinel-2-observed loss (gains not mapped, so stock can only fall; ${years[years.length - 1]} provisional).`}
        </p>
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={chart} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#EEF2F6" vertical={false} />
            <XAxis dataKey="year" tick={{ fontSize: 12, fill: "#64748B" }} axisLine={{ stroke: "#E2E8F0" }} tickLine={false} />
            <YAxis domain={["auto", "auto"]} tick={{ fontSize: 12, fill: "#64748B" }} axisLine={false} tickLine={false} width={48}
                   tickFormatter={(v) => Number(v).toFixed(1)} />
            <Tooltip contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }}
                     formatter={(v) => [`${Number(v).toFixed(3)} MtCO₂`, "Carbon stock"]} />
            {hasS2 && (
              <ReferenceLine x={String(gmwLast)} stroke="#94A3B8" strokeDasharray="4 4"
                             label={{ value: "Sentinel-2 →", position: "insideTopRight", fontSize: 11, fill: "#64748B" }} />
            )}
            <Line type="monotone" dataKey="stock" stroke="#16A34A" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="card overflow-x-auto">
        <h3 className="section-title mb-4">By map year</h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-muted">
              <th className="text-left pb-2 font-semibold">Year</th>
              <th className="text-right pb-2 font-semibold">Area (ha)</th>
              <th className="text-right pb-2 font-semibold">Stock (tCO₂)</th>
              <th className="text-right pb-2 font-semibold">Sequestration (tCO₂/yr)</th>
            </tr>
          </thead>
          <tbody>
            {years.map((y) => {
              const r = data.carbon[String(y)];
              return (
                <tr key={y} className="border-b border-border last:border-0">
                  <td className="py-2">{y}</td>
                  <td className="py-2 text-right tabular-nums">{fmtInt(r.area_ha)}</td>
                  <td className="py-2 text-right tabular-nums">{fmtInt(r.carbon_stock_tco2)}</td>
                  <td className="py-2 text-right tabular-nums">{fmtInt(r.annual_seq_tco2)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted leading-relaxed">
        Constants: {c.carbon_stock_tc_per_ha} tC/ha total ecosystem stock (tropical mangrove average incl. soil; Indian
        stands vary widely), {c.co2_per_tc} tCO₂ per tC, {c.seq_rate_tco2_per_ha_yr} tCO₂/ha/yr sequestration. Treat the
        values as order-of-magnitude; the areas are measured.
      </p>
    </div>
  );
}

function Kpi({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub: string }) {
  return (
    <div className="card flex flex-col gap-2">
      <span className="p-2 rounded-lg bg-accent-light text-accent w-fit">{icon}</span>
      <p className="label">{label}</p>
      <p className="text-2xl font-bold text-foreground">{value}</p>
      <p className="text-xs text-muted">{sub}</p>
    </div>
  );
}
