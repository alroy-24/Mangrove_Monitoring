"use client";

import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine } from "recharts";
import type { IndexBelt } from "@/lib/api";
import { BELT_COLOR } from "@/lib/belts";
import { fmtHa } from "@/lib/use-api";

/**
 * Mangrove area per belt, indexed to the first GMW year (= 100) so belts of very
 * different size share one axis. Absolute hectares are in the tooltip and the table.
 * Years after `gmwLast` are GMW 2020 minus Sentinel-2-observed loss (marked by a divider).
 */
export default function AreaIndexChart({ belts, years, gmwLast }: { belts: IndexBelt[]; years: number[]; gmwLast?: number }) {
  const base = String(years[0]);
  const data = years.map((y) => {
    const row: Record<string, number | string> = { year: String(y) };
    for (const b of belts) row[b.key] = +(b.area_ha[String(y)] / b.area_ha[base] * 100).toFixed(1);
    return row;
  });
  const names = Object.fromEntries(belts.map((b) => [b.key, b.name]));
  return (
    <ResponsiveContainer width="100%" height={300}>
      <LineChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#EEF2F6" vertical={false} />
        <XAxis dataKey="year" tick={{ fontSize: 12, fill: "#64748B" }} axisLine={{ stroke: "#E2E8F0" }} tickLine={false} />
        <YAxis domain={["auto", "auto"]} tick={{ fontSize: 12, fill: "#64748B" }} axisLine={false} tickLine={false} width={40} />
        <ReferenceLine y={100} stroke="#CBD5E1" />
        {gmwLast != null && years[years.length - 1] > gmwLast && (
          <ReferenceLine x={String(gmwLast)} stroke="#94A3B8" strokeDasharray="4 4"
                         label={{ value: "Sentinel-2 →", position: "insideTopRight", fontSize: 11, fill: "#64748B" }} />
        )}
        <Tooltip
          contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }}
          formatter={(v, key, item) => {
            const b = belts.find((x) => x.key === key);
            const ha = b ? b.area_ha[(item.payload as { year: string }).year] : 0;
            return [`${v} (${fmtHa(ha)})`, names[String(key)]];
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} formatter={(key) => names[String(key)]} />
        {belts.map((b) => (
          <Line key={b.key} dataKey={b.key} stroke={BELT_COLOR[b.key]} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }}
                isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
