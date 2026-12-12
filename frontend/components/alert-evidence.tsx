"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Satellite, AlertTriangle, Info, CircleAlert, Loader2, Maximize2, ChevronLeft, ChevronRight, X } from "lucide-react";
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
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);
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
    setEv(null); setError(null); setRequested(false); setExpandedIdx(null);
    if (autoLoad && alert.source === "earth_engine") load();
  }, [alert.id, alert.source, autoLoad, load]);

  useEffect(() => {
    if (expandedIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpandedIdx(null);
      else if (e.key === "ArrowLeft") setExpandedIdx((i) => (i == null ? null : (i + CHIPS.length - 1) % CHIPS.length));
      else if (e.key === "ArrowRight") setExpandedIdx((i) => (i == null ? null : (i + 1) % CHIPS.length));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expandedIdx]);

  if (alert.source !== "earth_engine") {
    return <p className="text-xs text-muted">Imagery exists only for real-data alerts.</p>;
  }
  if (!requested) {
    return (
      <button
        type="button"
        className="bg-mint/60 hover:bg-mint border border-mint-border text-canopy px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors"
        onClick={load}
      >
        <Satellite className="w-3.5 h-3.5 text-teal-dark" /> {t("alert.imagery")}
      </button>
    );
  }
  if (loading) {
    return (
      <div className="bg-mint/40 border border-mint-border rounded-lg p-3 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-medium text-canopy">
          <Loader2 className="w-4 h-4 text-teal-dark animate-spin flex-shrink-0" />
          <span>{t("alert.imagery_loading")}</span>
        </div>
        <div className="grid grid-cols-2 gap-2" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-12 rounded-md bg-white/80 border border-border animate-pulse" />
          ))}
        </div>
      </div>
    );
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
        {CHIPS.map((key, idx) => {
          const c = ev.chips[key];
          const label = t(`alert.${key}`);
          return (
            <figure key={key} className="space-y-1">
              {c.url ? (
                <button
                  type="button"
                  onClick={() => setExpandedIdx(idx)}
                  title={`Expand ${label}`}
                  className="group relative block w-full aspect-square rounded-lg overflow-hidden border border-border hover:border-teal-dark transition-colors focus:outline-none focus:ring-2 focus:ring-teal-dark/40"
                  style={{ background: "repeating-conic-gradient(#F1F5F9 0% 25%, #FFFFFF 0% 50%) 50% / 16px 16px" }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`${BASE}${c.url}`} alt={`${label}, ${c.since} to ${c.until}`} className="w-full h-full object-cover [image-rendering:pixelated]" />
                  <span className="absolute top-1.5 right-1.5 p-1 rounded bg-canopy/80 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                    <Maximize2 className="w-3 h-3" />
                  </span>
                </button>
              ) : (
                <div
                  className="aspect-square rounded-lg overflow-hidden border border-border flex items-center justify-center text-xs text-muted p-2 text-center"
                  style={{ background: "repeating-conic-gradient(#F1F5F9 0% 25%, #FFFFFF 0% 50%) 50% / 16px 16px" }}
                >
                  {t("alert.no_image")}
                </div>
              )}
              <figcaption className="text-[11px] text-muted leading-tight">
                <span className="font-semibold text-foreground">{label}</span><br />
                {fmtDate(c.since)} – {fmtDate(c.until)} · {c.images} pass{c.images === 1 ? "" : "es"}
                {c.clear_share != null && key.startsWith("optical") && ` · ${Math.round(c.clear_share * 100)}% ${t("alert.clear")}`}
              </figcaption>
            </figure>
          );
        })}
      </div>

      {expandedIdx !== null && (() => {
        const key = CHIPS[expandedIdx];
        const c = ev.chips[key];
        const label = t(`alert.${key}`);
        return createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-white/15 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label={label}
            onMouseDown={(e) => { if (e.target === e.currentTarget) setExpandedIdx(null); }}
          >
            <div className="w-full max-w-sm bg-white rounded-xl border border-border shadow-2xl overflow-hidden">
              <div className="px-4 py-3 bg-canopy text-white flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display font-semibold text-sm text-white">{label}</h3>
                  <p className="text-[11px] text-emerald-200/90 tabular-nums">
                    {fmtDate(c.since)} – {fmtDate(c.until)} · {c.images} pass{c.images === 1 ? "" : "es"}
                    {c.clear_share != null && key.startsWith("optical") && ` · ${Math.round(c.clear_share * 100)}% ${t("alert.clear")}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setExpandedIdx(null)}
                  aria-label="Close image preview"
                  className="p-1.5 rounded-md text-emerald-100 hover:text-white hover:bg-white/15 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-3 bg-slate-50 flex items-center justify-center">
                <div
                  className="relative aspect-square w-full max-w-[320px] rounded-lg overflow-hidden border border-border flex items-center justify-center"
                  style={{ background: "repeating-conic-gradient(#F1F5F9 0% 25%, #FFFFFF 0% 50%) 50% / 16px 16px" }}
                >
                  {c.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`${BASE}${c.url}`}
                      alt={`${label}, ${c.since} to ${c.until}`}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <p className="text-sm text-muted">{t("alert.no_image")}</p>
                  )}
                </div>
              </div>
              <div className="px-4 py-2.5 bg-slate-50 border-t border-border flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => setExpandedIdx((expandedIdx + CHIPS.length - 1) % CHIPS.length)}
                  className="px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-slate-100 font-medium text-foreground flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Previous
                </button>
                <span className="text-muted tabular-nums">{expandedIdx + 1} / {CHIPS.length}</span>
                <button
                  type="button"
                  onClick={() => setExpandedIdx((expandedIdx + 1) % CHIPS.length)}
                  className="px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-slate-100 font-medium text-foreground flex items-center gap-1"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}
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
