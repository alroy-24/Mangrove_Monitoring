"use client";

import { ListChecks } from "lucide-react";
import type { LiveAlert, TriageCategory } from "@/lib/api";
import { fmtDate } from "@/components/live-alert-style";
import { useT } from "@/lib/i18n";

/** Automatic triage of confirmed real-data alerts (backend/live/triage.py). */
export type TriageKey = TriageCategory | "unchecked";

/** Review order: most likely real loss first; alerts not checked yet sit after "unclear". */
export const TRIAGE_KEYS: TriageKey[] = [
  "canopy_drop", "radar_low", "unclear", "unchecked", "radar_ok", "no_change", "no_canopy_before",
];
const RANK = Object.fromEntries(TRIAGE_KEYS.map((k, i) => [k, i])) as Record<TriageKey, number>;

export const TRIAGE_STYLE: Record<TriageKey, string> = {
  canopy_drop:      "bg-danger-light text-danger",
  radar_low:        "bg-warning-light text-warning",
  unclear:          "bg-slate-100 text-slate-700",
  unchecked:        "bg-white text-muted border border-border",
  radar_ok:         "bg-cyan-50 text-cyan-800",
  no_change:        "bg-blue-50 text-blue-700",
  no_canopy_before: "bg-gray-100 text-muted",
};

export const triageKey = (a: LiveAlert): TriageKey => a.triage?.category ?? "unchecked";

/** Within a category, larger alerts first. */
export function byReviewOrder(a: LiveAlert, b: LiveAlert) {
  return RANK[triageKey(a)] - RANK[triageKey(b)] || b.area_ha - a.area_ha || a.id - b.id;
}

export function TriageBadge({ alert }: { alert: LiveAlert }) {
  const t = useT();
  const k = triageKey(alert);
  return (
    <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${TRIAGE_STYLE[k]}`}
          title={t(`triage.desc.${k}`)}>
      {t(`triage.cat.${k}`)}
    </span>
  );
}

const f2 = (v: number | null) => (v == null ? "—" : v.toFixed(2));
const f1 = (v: number | null) => (v == null ? "—" : v.toFixed(1));

/** What the automatic check measured, for the review panel and the alert report. */
export function TriageNote({ alert }: { alert: LiveAlert }) {
  const t = useT();
  if (alert.source !== "earth_engine" || alert.status === "pending" || alert.status === "expired") return null;
  const tr = alert.triage;
  const k = triageKey(alert);
  return (
    <div className="border border-border rounded-lg px-3 py-2.5 space-y-1.5 break-inside-avoid">
      <div className="flex flex-wrap items-center gap-2">
        <ListChecks className="w-4 h-4 text-muted" />
        <span className="text-xs font-semibold text-foreground">{t("triage.title")}</span>
        <TriageBadge alert={alert} />
        {tr && <span className="text-[11px] text-muted">{t("triage.checked", { date: fmtDate(tr.checked) })}</span>}
      </div>
      <p className="text-xs text-foreground leading-relaxed">{t(`triage.desc.${k}`)}</p>
      {tr && (
        <ul className="text-[11px] text-muted space-y-0.5 tabular-nums">
          <li>
            {t("triage.ndvi", {
              before: f2(tr.ndvi_before), nb: tr.n_before, bfrom: fmtDate(tr.windows.before[0]), bto: fmtDate(tr.windows.before[1]),
              now: f2(tr.ndvi_now), nn: tr.n_now, nfrom: fmtDate(tr.windows.now[0]),
            })}
          </li>
          {tr.orbit && (
            <li>{t("triage.radar", { vb: f1(tr.vh_before), vn: f1(tr.vh_now), orbit: tr.orbit.toLowerCase() })}</li>
          )}
        </ul>
      )}
      <p className="text-[11px] text-muted">{t("triage.note")}</p>
    </div>
  );
}
