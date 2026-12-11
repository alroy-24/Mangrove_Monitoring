"use client";

import {
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import type { IndexBelt } from "@/lib/api";
import { BELT_COLOR } from "@/lib/belts";
import { fmtHa } from "@/lib/use-api";

/**
 * Mangrove area per belt, indexed to the first GMW year (= 100) so belts of very
 * different size share one axis. Absolute hectares are in the tooltip and the table.
 * Years after `gmwLast` are GMW 2020 minus Sentinel-2-observed loss (marked by a divider).
 */
export default function AreaIndexChart({
  belts,
  years,
  gmwLast,
}: {
  belts: IndexBelt[];
  years: number[];
  gmwLast?: number;
}) {
  const base = String(years[0]);
  const data = years.map((y) => {
    const row: Record<string, number | string> = { year: String(y) };
    for (const b of belts) {
      row[b.key] = +(b.area_ha[String(y)] / b.area_ha[base] * 100).toFixed(1);
    }
    return row;
  });
  const names = Object.fromEntries(belts.map((b) => [b.key, b.name]));
  const single = belts.length === 1;

  return (
    <ResponsiveContainer width="100%" height={300}>
      <ComposedChart data={data} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="year"
          tick={{ fontSize: 12, fill: "#64748B" }}
          axisLine={{ stroke: "#CBD5E1" }}
          tickLine={false}
        />
        <YAxis
          domain={["auto", "auto"]}
          tick={{ fontSize: 12, fill: "#64748B" }}
          axisLine={false}
          tickLine={false}
          width={40}
        />
        <ReferenceLine
          y={100}
          stroke="#94A3B8"
          strokeWidth={1.2}
          label={{
            value: `${base} = 100`,
            position: "insideTopLeft",
            fontSize: 11,
            fill: "#64748B",
          }}
        />
        {gmwLast != null && years[years.length - 1] > gmwLast && (
          <ReferenceLine
            x={String(gmwLast)}
            stroke="#0F3D2E"
            strokeOpacity={0.45}
            strokeDasharray="4 4"
            label={{
              value: "Sentinel-2 →",
              position: "insideTopRight",
              fontSize: 11,
              fill: "#0F3D2E",
            }}
          />
        )}
        <Tooltip
          contentStyle={{
            border: "1px solid #E2E8F0",
            borderRadius: 8,
            fontSize: 12,
            boxShadow: "0 2px 8px rgba(0,0,0,0.06)",
          }}
          formatter={(v, key, item) => {
            const b = belts.find((x) => x.key === key);
            const ha = b ? b.area_ha[(item.payload as { year: string }).year] : 0;
            return [`${v} (${fmtHa(ha)})`, names[String(key)]];
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12, paddingTop: 6 }} formatter={(key) => names[String(key)]} />
        {belts.map((b) => {
          const color = single ? "#0F766E" : BELT_COLOR[b.key];
          return single ? (
            <Area
              key={b.key}
              type="monotone"
              dataKey={b.key}
              stroke={color}
              fill={color}
              fillOpacity={0.09}
              strokeWidth={2.5}
              dot={{ r: 3.5, fill: color, strokeWidth: 0 }}
              activeDot={{ r: 5.5, fill: "#0F3D2E" }}
              isAnimationActive={false}
            />
          ) : (
            <Line
              key={b.key}
              type="monotone"
              dataKey={b.key}
              stroke={color}
              strokeWidth={2.5}
              dot={{ r: 3, fill: color, strokeWidth: 0 }}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            />
          );
        })}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
