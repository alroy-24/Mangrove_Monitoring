"use client";

import { Square, X } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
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
  const history = report
    ? Object.entries(report.history_ha).map(([year, ha]) => ({ year, ha }))
    : [];
  return (
    <div className={`card border ${report ? RISK_CARD[report.dominant_risk] : "border-border"}`}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-semibold text-foreground flex items-center gap-2">
          <Square className="w-4 h-4 text-accent" /> Zone report
          {report && (
            <span className="text-xs font-normal text-muted">
              · {report.tiles.map((t) => t.name).join(", ")} · forecast {report.forecast}
            </span>
          )}
        </h3>
        <button onClick={onClose} className="text-muted hover:text-foreground" aria-label="Close zone report">
          <X className="w-4 h-4" />
        </button>
      </div>

      {loading && <div className="h-24 bg-gray-100 rounded-lg animate-pulse" />}
      {error && !loading && <p className="text-sm text-danger">{error}</p>}
      {report && !loading && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
            <Kpi label={`Mangrove (${report.forecast.slice(0, 4)})`} value={fmtHa(report.area_ha)} sub={`${fmtInt(report.total_pixels)} pixels of 30 m`} />
            <Kpi label="Dominant risk" value={report.dominant_risk} valueClass={RISK_TEXT[report.dominant_risk]}
                 sub={`mean ${(report.mean_risk * 100).toFixed(2)}% / yr`} />
            <Kpi label="Expected loss" value={`${report.expected_loss_ha.toFixed(1)} ha`} sub="in the forecast year" />
            <Kpi label="Restorable" value={fmtHa(report.restoration_ha.high + report.restoration_ha.medium)}
                 sub={`${fmtHa(report.restoration_ha.high)} high suitability`} />
            <Kpi label="Value at stake" value={`${fmtInr(report.annual_value_inr)}/yr`}
                 sub={`${fmtInt(report.carbon_stock_tco2 / 1000)}k tCO₂ stored`} />
          </div>

          <div>
            <p className="label mb-2">Risk distribution</p>
            <div className="flex rounded-full overflow-hidden h-3 gap-0.5 bg-gray-100">
              <div style={{ width: `${report.risk_distribution.low.pct}%` }} className="bg-accent" />
              <div style={{ width: `${report.risk_distribution.medium.pct}%` }} className="bg-warning" />
              <div style={{ width: `${report.risk_distribution.high.pct}%` }} className="bg-danger" />
            </div>
            <div className="flex gap-4 mt-1.5 text-xs text-muted">
              <span>Low {report.risk_distribution.low.pct}%</span>
              <span>Medium {report.risk_distribution.medium.pct}%</span>
              <span>High {report.risk_distribution.high.pct}%</span>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div>
              <p className="label mb-2">What drives the risk here</p>
              {report.drivers ? <DriverBars drivers={report.drivers} limit={6} />
                : <p className="text-sm text-muted">No mangrove in this zone.</p>}
            </div>
            <div>
              <p className="label mb-2">Mangrove area in this zone (GMW to 2020, then Sentinel-2-updated)</p>
              <ResponsiveContainer width="100%" height={190}>
                <LineChart data={history} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#EEF2F6" vertical={false} />
                  <XAxis dataKey="year" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} width={48}
                         domain={["auto", "auto"]} tickFormatter={(v) => fmtInt(Number(v))} />
                  <Tooltip formatter={(v) => [fmtHa(Number(v)), "Mangrove"]}
                           contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }} />
                  <Line type="monotone" dataKey="ha" stroke="#0D9488" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <p className="text-xs text-muted">
            Zone {report.zone.lat_min.toFixed(3)}–{report.zone.lat_max.toFixed(3)}°N,{" "}
            {report.zone.lng_min.toFixed(3)}–{report.zone.lng_max.toFixed(3)}°E. Value uses literature ₹/ha rates.
          </p>
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value, sub, valueClass = "text-foreground" }: {
  label: string; value: string; sub?: string; valueClass?: string;
}) {
  return (
    <div>
      <p className="label mb-1">{label}</p>
      <p className={`font-bold text-lg ${valueClass}`}>{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </div>
  );
}
