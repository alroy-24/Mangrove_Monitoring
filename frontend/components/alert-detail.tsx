"use client";

import { useState } from "react";
import Link from "next/link";
import { CircleCheck, CircleX, FileText, Scale, X } from "lucide-react";
import AlertEvidence from "@/components/alert-evidence";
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

export default function AlertDetail({ alert, onReview, onClose }: {
  alert: LiveAlert;
  onReview: (id: number, verdict: "verified" | "false_alarm", note?: string) => void;
  onClose: () => void;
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
        <div className="flex items-center gap-2">
          <Link href={`/live/alert/${alert.id}`} className="btn-outline py-1.5 text-xs flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" /> {t("alert.report")}
          </Link>
          <button onClick={onClose} className="text-muted hover:text-foreground" aria-label="Close alert details">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <CrzNote alert={alert} />
      <AlertEvidence alert={alert} />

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
