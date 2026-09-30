"use client";

import { useCallback, useEffect, useState } from "react";
import { Satellite, AlertTriangle, Info, CircleAlert } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from "recharts";
import { BASE, live } from "@/lib/api";
import type { Evidence, LiveAlert } from "@/lib/api";
import { fmtDate } from "@/components/live-alert-style";
import { hasKey, useT } from "@/lib/i18n";

const CHIPS = ["optical_before", "optical_after", "radar_before", "radar_after"] as const;

const HINT_STYLE = {
  info: { icon: Info, cls: "text-blue-700 bg-blue-50 border-blue-100" },
  warning: { icon: AlertTriangle, cls: "text-amber-800 bg-amber-50 border-amber-200" },
  alert: { icon: CircleAlert, cls: "text-red-800 bg-red-50 border-red-200" },
} as const;

/** Earth Engine imagery + signal history for one real-data alert (built on demand, then cached). */
export default function AlertEvidence({ alert, autoLoad = false }: { alert: LiveAlert; autoLoad?: boolean }) {
  const [ev, setEv] = useState<Evidence | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requested, setRequested] = useState(false);
  const t = useT();

  const load = useCallback(async () => {
    setRequested(true);
    setLoading(true);
    setError(null);
    try {
      setEv(await live.evidence(alert.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [alert.id]);

  // A different alert starts fresh
  useEffect(() => {
    setEv(null); setError(null); setRequested(false);
    if (autoLoad && alert.source === "earth_engine") load();
  }, [alert.id, alert.source, autoLoad, load]);

  if (alert.source !== "earth_engine") {
    return <p className="text-xs text-muted">Imagery exists only for real-data alerts.</p>;
  }
  if (!requested) {
    return (
      <button className="btn-outline flex items-center gap-1.5 text-sm" onClick={load}>
        <Satellite className="w-4 h-4" /> {t("alert.imagery")}
      </button>
    );
  }
  if (loading) {
    return <div className="text-sm text-muted flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-accent animate-pulse" />
      {t("alert.imagery_loading")}</div>;
  }
  if (error) return <p className="text-sm text-danger">Imagery failed: {error}</p>;
  if (!ev) return null;

  const first = ev.first_detected;
  const ndvi = ev.series.filter((r) => r.sensor === "Sentinel-2").map((r) => ({ date: r.date, v: r.value }));
  const vh = ev.series.filter((r) => r.sensor === "Sentinel-1").map((r) => ({ date: r.date, v: r.value }));

  return (
    <div className="space-y-4">
      {ev.hints.length > 0 && (
        <ul className="space-y-2">
          {ev.hints.map((h, i) => {
            const { icon: Icon, cls } = HINT_STYLE[h.level];
            return (
              <li key={i} className={`flex gap-2 text-xs leading-relaxed border rounded-lg px-3 py-2 ${cls}`}>
                <Icon className="w-4 h-4 flex-shrink-0 mt-0.5" />
                {h.code && hasKey(`hint.${h.code}`) ? t(`hint.${h.code}`, h.params) : h.text}
              </li>
            );
          })}
          <li className="text-[11px] text-muted">{t("alert.hints_note")}</li>
        </ul>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {CHIPS.map((key) => {
          const c = ev.chips[key];
          const label = t(`alert.${key}`);
          return (
            <figure key={key} className="space-y-1">
              <div className="aspect-square rounded-lg overflow-hidden border border-border"
                   style={{ background: "repeating-conic-gradient(#F1F5F9 0% 25%, #FFFFFF 0% 50%) 50% / 16px 16px" }}>
                {c.url
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={`${BASE}${c.url}`} alt={`${label}, ${c.since} to ${c.until}`} className="w-full h-full object-cover [image-rendering:pixelated]" />
                  : <div className="w-full h-full flex items-center justify-center text-xs text-muted p-2 text-center">{t("alert.no_image")}</div>}
              </div>
              <figcaption className="text-[11px] text-muted leading-tight">
                <span className="font-semibold text-foreground">{label}</span><br />
                {fmtDate(c.since)} – {fmtDate(c.until)} · {c.images} pass{c.images === 1 ? "" : "es"}
                {c.clear_share != null && key.startsWith("optical") && ` · ${Math.round(c.clear_share * 100)}% ${t("alert.clear")}`}
              </figcaption>
            </figure>
          );
        })}
      </div>
      <p className="text-[11px] text-muted">
        {t("alert.chip_caption", { km: (ev.chip_m / 1000).toFixed(1), orbit: ev.orbit.toLowerCase() })}
      </p>

      <div className="grid sm:grid-cols-2 gap-4">
        <Series title={t("alert.ndvi")} data={ndvi} first={first} color="#16A34A" fmt={(v) => v.toFixed(2)} marker={t("alert.detected")} />
        <Series title={t("alert.vh")} data={vh} first={first} color="#2a78d6" fmt={(v) => v.toFixed(1)} marker={t("alert.detected")} />
      </div>
    </div>
  );
}

function Series({ title, data, first, color, fmt, marker }: {
  title: string; data: { date: string; v: number }[]; first: string; color: string; fmt: (v: number) => string;
  marker: string;
}) {
  return (
    <div>
      <p className="text-xs font-semibold text-foreground mb-1">{title}</p>
      {data.length === 0 ? <p className="text-xs text-muted">No observations.</p> : (
        <ResponsiveContainer width="100%" height={150}>
          <LineChart data={data} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
            <CartesianGrid stroke="#EEF2F6" vertical={false} />
            <XAxis dataKey="date" tick={{ fontSize: 10, fill: "#64748B" }} tickFormatter={(d) => String(d).slice(5)}
                   axisLine={{ stroke: "#E2E8F0" }} tickLine={false} minTickGap={24} />
            <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10, fill: "#64748B" }} axisLine={false} tickLine={false}
                   tickFormatter={(v) => fmt(Number(v))} />
            <ReferenceLine x={data.find((d) => d.date >= first)?.date} stroke="#DC2626"
                           label={{ value: marker, position: "insideTopLeft", fontSize: 10, fill: "#DC2626" }} />
            <Tooltip contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }}
                     formatter={(v) => [fmt(Number(v)), title]} labelFormatter={(d) => fmtDate(String(d))} />
            <Line dataKey="v" stroke={color} strokeWidth={2} dot={{ r: 2.5 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}
