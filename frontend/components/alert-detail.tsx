"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CircleCheck, CircleX, ExternalLink, FileText, Scale, X } from "lucide-react";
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

export default function AlertDetail({ alert, onReview, onClose, onNext }: {
  alert: LiveAlert;
  onReview: (id: number, verdict: "verified" | "false_alarm", note?: string) => void;
  onClose: () => void;
  onNext?: () => void;      // open the next alert in the review queue
}) {
  const [note, setNote] = useState("");
  const t = useT();
  const meta = STATUS_META[alert.status];
  const open = alert.status === "pending" || alert.status === "confirmed";

  return (
    <div className="card space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-foreground flex items-center gap-2">
            {t("alert.alert")} #{alert.id}
            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${meta.badge}`}>{t(`status.${alert.status}`)}</span>
          </h2>
          <p className="text-xs text-muted mt-1">
            {t("alert.first_seen")} {fmtDate(alert.first_detected)} ({alert.detected_by})
            {alert.confirmed_at && ` · ${t("alert.confirmed")} ${fmtDate(alert.confirmed_at)} (${alert.confirmed_by})`}
            {" "}· ~{fmtArea(alert.area_ha)} ha · {t("alert.drop")} {alert.mean_drop.toFixed(2)} · {Math.round(alert.confidence * 100)}% {t("alert.confidence")}
            {" "}· {alert.lat.toFixed(5)}°N, {alert.lng.toFixed(5)}°E
          </p>
          <ModelRisk alert={alert} />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {onNext && (
            <button onClick={onNext} className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
              {t("live.next_alert")} <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          <Link href={`/live/alert/${alert.id}`} className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" /> {t("alert.report")}
          </Link>
          <button onClick={onClose} className="text-muted hover:text-foreground" aria-label="Close alert details">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <CrzNote alert={alert} />
      <TriageNote alert={alert} />
      <AlertEvidence alert={alert} />
      {open && <DeskCheck alert={alert} />}

      {open ? (
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border">
          <input
            className="flex-1 min-w-[200px] border border-border rounded-lg px-3 py-2 text-sm"
            placeholder={t("alert.note")}
            value={note} maxLength={500} onChange={(e) => setNote(e.target.value)}
          />
          <button className="btn-primary flex items-center gap-1.5" onClick={() => onReview(alert.id, "verified", note || undefined)}>
            <CircleCheck className="w-4 h-4" /> {t("live.verify")}
          </button>
          <button className="btn-outline flex items-center gap-1.5" onClick={() => onReview(alert.id, "false_alarm", note || undefined)}>
            <CircleX className="w-4 h-4" /> {t("live.false_alarm")}
          </button>
        </div>
      ) : alert.reviewed_at && (
        <p className="text-xs text-muted border-t border-border pt-3">
          {t("alert.reviewed")} {new Date(alert.reviewed_at).toLocaleString("en-IN")}{alert.review_note ? `: “${alert.review_note}”` : ""}
        </p>
      )}
    </div>
  );
}
