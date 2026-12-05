"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import LiveMap from "@/components/live-map";
import AlertEvidence from "@/components/alert-evidence";
import { CrzNote, DeskCheck, ModelRisk } from "@/components/alert-detail";
import { TriageNote } from "@/components/triage";
import { live } from "@/lib/api";
import { fmtArea, fmtDate } from "@/components/live-alert-style";
import { useApi } from "@/lib/use-api";
import { useT } from "@/lib/i18n";

/** A printable one-page record of an alert: location, detection history, evidence, review. */
export default function AlertReportPage() {
  const params = useParams<{ id: string }>();
  const t = useT();
  const id = Number(params.id);
  const { data: a, error } = useApi(() => live.alert(id), [id]);

  if (error) return <p className="text-sm text-danger">Alert #{params.id} not found ({error}).</p>;
  if (!a) return <div className="h-64 card bg-gray-50 animate-pulse" />;

  const pad = 0.006;
  const bounds = { lat_min: a.lat_min - pad, lat_max: a.lat_max + pad, lng_min: a.lng_min - pad, lng_max: a.lng_max + pad };
  const rows: [string, string][] = [
    [t("report.status"), t(`status.${a.status}`)],
    [t("report.location"), `${a.lat.toFixed(5)}°N, ${a.lng.toFixed(5)}°E`],
    [t("report.footprint"), `${a.lat_min.toFixed(5)}–${a.lat_max.toFixed(5)}°N, ${a.lng_min.toFixed(5)}–${a.lng_max.toFixed(5)}°E`],
    [t("report.area"), `~${fmtArea(a.area_ha)} ha (${a.n_pixels} px)`],
    [t("report.first"), `${fmtDate(a.first_detected)} · ${a.detected_by}`],
    [t("report.confirmed"), a.confirmed_at ? `${fmtDate(a.confirmed_at)} · ${a.confirmed_by}` : t("report.not_yet")],
    [t("report.signal"), `${a.mean_drop.toFixed(2)} / ${Math.round(a.confidence * 100)}%`],
    [t("report.data"), a.source === "earth_engine" ? t("report.real") : t("report.simulated")],
    [t("report.review"), a.reviewed_at ? `${new Date(a.reviewed_at).toLocaleString("en-IN")}${a.review_note ? ` — ${a.review_note}` : ""}` : t("report.not_reviewed")],
  ];

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      <div className="flex items-center justify-between print:hidden">
        <Link href="/live" className="text-sm text-muted hover:text-foreground flex items-center gap-1.5">
          <ArrowLeft className="w-4 h-4" /> {t("report.back")}
        </Link>
        <button className="btn-primary flex items-center gap-1.5" onClick={() => window.print()}>
          <Printer className="w-4 h-4" /> {t("report.print")}
        </button>
      </div>

      <div>
        <p className="label">{t("report.kicker")}</p>
        <h1 className="text-2xl font-bold text-foreground">{t("report.title", { id: a.id })}</h1>
        <p className="text-xs text-muted">{t("report.generated")} {new Date().toLocaleString("en-IN")}</p>
      </div>

      <div className="card p-0 overflow-hidden">
        <table className="w-full text-sm">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k} className="border-b border-border last:border-0">
                <td className="py-2 px-4 text-muted w-48">{k}</td>
                <td className="py-2 px-4 text-foreground">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <CrzNote alert={a} />
      <ModelRisk alert={a} />
      <TriageNote alert={a} />

      <div className="card p-3 break-inside-avoid">
        <LiveMap alerts={[a]} bounds={bounds} zones={[]} drawMode={false} onZoneDrawn={() => {}}
                 selectedId={a.id} onSelect={() => {}} onOpenReview={() => {}} />
      </div>

      <div className="card break-inside-avoid">
        <h2 className="font-semibold text-foreground mb-3">{t("report.evidence")}</h2>
        <AlertEvidence alert={a} autoLoad />
      </div>

      {a.source === "earth_engine" && (
        <div className="card print:hidden">
          <DeskCheck alert={a} />
        </div>
      )}

      <p className="text-xs text-muted leading-relaxed">{t("report.footer")}</p>
    </div>
  );
}
