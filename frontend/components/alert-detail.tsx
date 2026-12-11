"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleX,
  ExternalLink,
  FileText,
  Scale,
  X,
} from "lucide-react";
import AlertEvidence from "@/components/alert-evidence";
import { TriageNote } from "@/components/triage";
import type { LiveAlert } from "@/lib/api";
import { STATUS_META, fmtArea, fmtDate } from "@/components/live-alert-style";
import { useT } from "@/lib/i18n";

export function CrzNote({ alert }: { alert: LiveAlert }) {
  const t = useT();
  if (!alert.in_mapped_mangrove) return null;
  return (
    <p className="flex gap-2 text-xs text-foreground bg-slate-50 border border-border rounded-lg px-3 py-2 leading-relaxed">
      <Scale className="w-4 h-4 flex-shrink-0 mt-0.5 text-muted" />
      <span>{t("alert.crz")}</span>
    </p>
  );
}

export function ModelRisk({ alert }: { alert: LiveAlert }) {
  const t = useT();
  const r = alert.model_risk;
  if (!r || !r.mangrove_px || r.mean_risk == null) return null;
  const tone = r.zone === "high" ? "text-danger" : r.zone === "medium" ? "text-warning" : "text-accent";
  return (
    <p className="text-xs text-muted">
      {t("alert.model_risk")}:{" "}
      <b className={tone}>{(r.mean_risk * 100).toFixed(1)}% {t("alert.per_year")}, {t(`zone.${r.zone}`)}</b> · {r.mangrove_px} px
      {r.max_risk != null && ` (max ${(r.max_risk * 100).toFixed(1)}%)`}.
    </p>
  );
}

const DAY_MS = 86_400_000;

/** "YYYY-MM-DD" of an ISO date/time string, shifted by whole days. */
function isoDay(s: string, offsetDays = 0): string {
  const d = new Date(`${s.slice(0, 10)}T00:00:00Z`);
  return new Date(d.getTime() + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

/** Copernicus Browser, Sentinel-2 true colour, latest image in [from, to] at the point. */
function copernicusUrl(lat: number, lng: number, from: string, to: string): string {
  const q = new URLSearchParams({
    zoom: "16", lat: lat.toFixed(5), lng: lng.toFixed(5), themeId: "DEFAULT-THEME",
    datasetId: "S2_L2A_CDAS", layerId: "1_TRUE_COLOR",
    fromTime: `${from}T00:00:00.000Z`, toTime: `${to}T23:59:59.999Z`,
  });
  return `https://browser.dataspace.copernicus.eu/?${q}`;
}

/**
 * Links for desk-verifying a real alert in independent imagery (no field visit needed):
 * Sentinel-2 just before / after the detection, dated high-resolution archives, Google Earth.
 */
export function DeskCheck({ alert }: { alert: LiveAlert }) {
  const t = useT();
  if (alert.source !== "earth_engine") return null;
  const { lat, lng } = alert;
  const first = alert.first_detected;
  const links = [
    { label: t("desk.s2_before"), href: copernicusUrl(lat, lng, isoDay(first, -60), isoDay(first, -1)) },
    { label: t("desk.s2_after"), href: copernicusUrl(lat, lng, isoDay(first), isoDay(alert.confirmed_at ?? alert.last_seen, 30)) },
    { label: t("desk.wayback"), href: `https://livingatlas.arcgis.com/wayback/#mapCenter=${lng.toFixed(5)}%2C${lat.toFixed(5)}%2C17` },
    { label: t("desk.earth"), href: `https://earth.google.com/web/@${lat.toFixed(5)},${lng.toFixed(5)},10a,1200d,35y,0h,0t,0r` },
  ];
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-foreground">{t("desk.title")}</p>
      <div className="flex flex-wrap gap-2">
        {links.map((l) => (
          <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer"
             className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
            <ExternalLink className="w-3.5 h-3.5" /> {l.label}
          </a>
        ))}
      </div>
      <p className="text-xs text-muted leading-relaxed">{t("desk.hint")}</p>
    </div>
  );
}

export default function AlertDetail({
  alert,
  onReview,
  onClose,
  onNext,
}: {
  alert: LiveAlert;
  onReview: (id: number, verdict: "verified" | "false_alarm", note?: string) => Promise<void> | void;
  onClose: () => void;
  onNext?: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [showEvidence, setShowEvidence] = useState(false);
  const t = useT();
  const meta = STATUS_META[alert.status];
  const open = alert.status === "pending" || alert.status === "confirmed";

  useEffect(() => {
    setNote("");
    setBusy(false);
    setMinimized(false);
    setShowEvidence(false);
  }, [alert.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit(verdict: "verified" | "false_alarm") {
    if (busy) return;
    setBusy(true);
    try {
      await onReview(alert.id, verdict, note.trim() || undefined);
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <aside
      aria-label={`${t("alert.alert")} #${alert.id}`}
      className="fixed bottom-4 right-4 z-40 w-[min(460px,calc(100vw-2rem))] bg-white rounded-xl border-2 border-canopy/25 shadow-2xl overflow-hidden flex flex-col"
    >
      {/* Header */}
      <div className="px-4 py-3 bg-canopy text-white flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="font-display font-semibold text-sm text-white truncate">
            {t("alert.alert")} #{alert.id}
          </h2>
          <span className={`text-xs font-semibold px-2 py-0.5 rounded-full flex-shrink-0 ${meta.badge}`}>
            {t(`status.${alert.status}`)}
          </span>
        </div>

        <div className="flex items-center gap-1 flex-shrink-0">
          {onNext && (
            <button
              type="button"
              onClick={onNext}
              title={t("live.next_alert")}
              className="px-2 py-1 rounded-md text-xs font-medium bg-white/15 hover:bg-white/25 text-white flex items-center gap-1 transition-colors"
            >
              Next <ArrowRight className="w-3 h-3" />
            </button>
          )}
          <Link
            href={`/live/alert/${alert.id}`}
            title={t("alert.report")}
            className="p-1.5 rounded-md text-emerald-100 hover:text-white hover:bg-white/15 transition-colors"
          >
            <FileText className="w-4 h-4" />
          </Link>
          <button
            type="button"
            onClick={() => setMinimized((m) => !m)}
            aria-label={minimized ? "Expand alert panel" : "Minimize alert panel"}
            className="p-1.5 rounded-md text-emerald-100 hover:text-white hover:bg-white/15 transition-colors"
          >
            {minimized ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close alert details"
            className="p-1.5 rounded-md text-emerald-100 hover:text-white hover:bg-white/15 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      {!minimized && (
        <>
          <div className="p-4 space-y-3 max-h-[52vh] overflow-y-auto">
            <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 border border-border rounded-lg p-3">
              <div>
                <span className="text-muted block">Detected</span>
                <span className="font-semibold text-foreground">{fmtDate(alert.first_detected)} ({alert.detected_by})</span>
              </div>
              <div>
                <span className="text-muted block">Area &amp; Confidence</span>
                <span className="font-semibold text-foreground tabular-nums">
                  ~{fmtArea(alert.area_ha)} ha · {Math.round(alert.confidence * 100)}%
                </span>
              </div>
              <div>
                <span className="text-muted block">Coordinates</span>
                <span className="font-medium text-foreground tabular-nums">
                  {alert.lat.toFixed(4)}°N, {alert.lng.toFixed(4)}°E
                </span>
              </div>
              <div>
                <span className="text-muted block">Signal drop</span>
                <span className="font-medium text-foreground tabular-nums">{alert.mean_drop.toFixed(2)}</span>
              </div>
            </div>

            <ModelRisk alert={alert} />
            <CrzNote alert={alert} />
            <TriageNote alert={alert} />

            {alert.source === "earth_engine" && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowEvidence((s) => !s)}
                  className="text-xs font-medium text-teal-dark hover:underline flex items-center gap-1"
                >
                  {showEvidence ? "Hide satellite evidence" : "Show satellite evidence"}
                  {showEvidence ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showEvidence && (
                  <div className="mt-2">
                    <AlertEvidence alert={alert} />
                  </div>
                )}
              </div>
            )}

            {open && <DeskCheck alert={alert} />}
          </div>

          {/* Footer */}
          {open ? (
            <div className="p-3.5 bg-slate-50 border-t border-border space-y-2.5">
              <input
                type="text"
                disabled={busy}
                className="w-full border border-border bg-white rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-teal-dark/30 focus:border-teal-dark disabled:opacity-50"
                placeholder={t("alert.note")}
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => submit("verified")}
                  className="flex-1 bg-teal-dark hover:bg-teal text-white px-3 py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <CircleCheck className="w-4 h-4" /> {busy ? "Saving…" : t("live.verify")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => submit("false_alarm")}
                  className="flex-1 bg-white hover:bg-slate-100 border border-border text-foreground px-3 py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <CircleX className="w-4 h-4 text-muted" /> {t("live.false_alarm")}
                </button>
              </div>
            </div>
          ) : (
            <div className="p-3.5 bg-mint/30 border-t border-border text-xs space-y-1">
              <div className="flex items-center justify-between gap-2 text-muted">
                <span>
                  {t("alert.reviewed")}{" "}
                  {alert.reviewed_at ? new Date(alert.reviewed_at).toLocaleString("en-IN") : "—"}
                </span>
              </div>
              <p className="text-sm text-canopy font-medium">
                {alert.review_note ? `“${alert.review_note}”` : "No review note added."}
              </p>
            </div>
          )}
        </>
      )}
    </aside>,
    document.body
  );
}
