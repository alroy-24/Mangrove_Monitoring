"use client";

import { useEffect, useRef } from "react";
import { Loader2, MapPin, X } from "lucide-react";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import DriverBars from "@/components/driver-bars";
import type { ZoneReport as Report } from "@/lib/api";
import { fmtHa, fmtInr, fmtInt } from "@/lib/use-api";

const RISK_TEXT = { High: "text-danger", Medium: "text-warning", Low: "text-accent" } as const;
const RISK_CARD = {
  High: "border-danger/30", Medium: "border-warning/30", Low: "border-accent/30",
} as const;

export default function ZoneReport({ report, loading, error, onClose }: {
  report: Report | null; loading: boolean; error?: string | null; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!loading && !report) return;
    ref.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [loading, report]);

  const history = report
    ? Object.entries(report.history_ha).map(([year, ha]) => ({ year, ha }))
    : [];
  return (
    <div
      ref={ref}
      className={`bg-white rounded-xl border shadow-card overflow-hidden scroll-mt-20 ${
        report ? RISK_CARD[report.dominant_risk] : "border-border"
      }`}
    >
      <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <MapPin className="w-4 h-4 text-teal-dark flex-shrink-0" />
          <h3 className="font-display font-semibold text-base text-canopy">Zone report</h3>
          {report && (
            <span className="text-xs text-muted truncate">
              · {report.tiles.map((t) => t.name).join(", ")} · forecast {report.forecast}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-muted hover:text-foreground hover:bg-white/80 transition-colors"
          aria-label="Close zone report"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-5">
      {loading && (
        <div className="space-y-4">
          <div className="bg-mint/40 border border-mint-border rounded-lg px-4 py-3 flex items-center gap-2.5 text-sm font-medium text-canopy">
            <Loader2 className="w-4 h-4 text-teal-dark animate-spin flex-shrink-0" />
            <span>Calculating zone area, risk forecast &amp; drivers…</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-20 rounded-xl bg-slate-100 border border-border animate-pulse" />
            ))}
          </div>
        </div>
      )}
      {error && !loading && <p className="text-sm text-danger">{error}</p>}
      {report && !loading && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <Kpi
              label={`Mangrove (${report.forecast.slice(0, 4)})`}
              value={fmtHa(report.area_ha)}
              sub={`${fmtInt(report.total_pixels)} pixels (30 m)`}
              highlight
            />
            <Kpi
              label="Dominant risk"
              value={report.dominant_risk}
              valueClass={RISK_TEXT[report.dominant_risk]}
              sub={`mean ${(report.mean_risk * 100).toFixed(2)}% / yr`}
            />
            <Kpi
              label="Expected loss"
              value={`${report.expected_loss_ha.toFixed(1)} ha`}
              sub="in forecast year"
            />
            <Kpi
              label="Restorable"
              value={fmtHa(report.restoration_ha.high + report.restoration_ha.medium)}
              sub={`${fmtHa(report.restoration_ha.high)} high suitability`}
            />
            <Kpi
              label="Value at stake"
              value={`${fmtInr(report.annual_value_inr)}/yr`}
              sub={`${fmtInt(report.carbon_stock_tco2 / 1000)}k tCO₂ stored`}
            />
          </div>

          <div className="rounded-xl border border-border bg-slate-50/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <p className="label">Risk distribution</p>
              <div className="flex flex-wrap items-center gap-4 text-xs text-muted tabular-nums">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-accent" /> Low {report.risk_distribution.low.pct}%
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-warning" /> Medium {report.risk_distribution.medium.pct}%
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-danger" /> High {report.risk_distribution.high.pct}%
                </span>
              </div>
            </div>
            <div className="flex rounded-full overflow-hidden h-2.5 gap-0.5 bg-slate-200/70">
              <div style={{ width: `${report.risk_distribution.low.pct}%` }} className="bg-accent" />
              <div style={{ width: `${report.risk_distribution.medium.pct}%` }} className="bg-warning" />
              <div style={{ width: `${report.risk_distribution.high.pct}%` }} className="bg-danger" />
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-border bg-white p-4">
              <p className="label mb-3">What drives the risk here</p>
              {report.drivers ? <DriverBars drivers={report.drivers} limit={6} />
                : <p className="text-sm text-muted">No mangrove in this zone.</p>}
            </div>
            <div className="rounded-xl border border-border bg-white p-4 flex flex-col justify-between">
              <p className="label mb-2">Mangrove area in this zone (1996–{report.forecast.slice(0, 4)})</p>
              <ResponsiveContainer width="100%" height={200}>
                <AreaChart data={history} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="year" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} width={48}
                         domain={["auto", "auto"]} tickFormatter={(v) => fmtInt(Number(v))} />
                  <Tooltip formatter={(v) => [fmtHa(Number(v)), "Mangrove"]}
                           contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }} />
                  <Area type="monotone" dataKey="ha" stroke="#0F766E" fill="#0F766E" fillOpacity={0.09} strokeWidth={2.5} dot={{ r: 3, fill: "#0F766E", strokeWidth: 0 }} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <p className="text-xs text-muted border-t border-border pt-3 tabular-nums">
            Zone {report.zone.lat_min.toFixed(3)}–{report.zone.lat_max.toFixed(3)}°N,{" "}
            {report.zone.lng_min.toFixed(3)}–{report.zone.lng_max.toFixed(3)}°E · Ecosystem value uses literature ₹/ha rates.
          </p>
        </div>
      )}
      </div>
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  valueClass = "text-foreground",
  highlight = false,
}: {
  label: string;
  value: string;
  sub?: string;
  valueClass?: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-3.5 ${
        highlight ? "bg-mint/60 border-mint-border" : "bg-slate-50/70 border-border"
      }`}
    >
      <p className="label text-[10px]">{label}</p>
      <p className={`font-display font-bold text-xl mt-1 tabular-nums ${highlight ? "text-canopy" : valueClass}`}>
        {value}
      </p>
      {sub && <p className="text-xs text-muted mt-0.5">{sub}</p>}
    </div>
  );
}
