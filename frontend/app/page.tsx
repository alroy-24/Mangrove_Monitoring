"use client";

import Link from "next/link";
import {
  Leaf, Map, TrendingDown, AlertTriangle, Activity, ArrowRight, FlaskConical, Radar, Sprout,
} from "lucide-react";
import DashboardStats from "@/components/dashboard-stats";
import AreaIndexChart from "@/components/area-index-chart";
import { real } from "@/lib/api";
import { BELT_COLOR } from "@/lib/belts";
import { useApi, fmtHa } from "@/lib/use-api";

const QUICK_LINKS = [
  { href: "/live", icon: Radar, title: "Live alerts", desc: "Sentinel-1/2 passes over eight regions, one per belt, checked for new clearing every 6 hours.", color: "bg-red-50 text-danger" },
  { href: "/map", icon: Map, title: "Interactive map", desc: "30 m risk, extent and change for every belt. Click a pixel to see why it is at risk.", color: "bg-blue-50 text-blue-600" },
  { href: "/changes", icon: TrendingDown, title: "Change", desc: "Gross loss and gain between Global Mangrove Watch maps, and what replaced lost mangrove.", color: "bg-accent-light text-accent" },
  { href: "/risk", icon: AlertTriangle, title: "Risk", desc: "Next-year loss forecast per belt and region, with the drivers behind high-risk pixels.", color: "bg-warning-light text-warning" },
  { href: "/restore", icon: Sprout, title: "Restore", desc: "Former mangrove sites ranked for restoration: history, nearby mangrove, no built-up land.", color: "bg-purple-50 text-purple-700" },
  { href: "/analytics", icon: FlaskConical, title: "Analytics", desc: "Carbon and ecosystem value, driver analysis across regions, and data downloads.", color: "bg-teal-light text-teal" },
  { href: "/predict", icon: Activity, title: "Predict", desc: "Try the belt models on real pixels or your own values, with a SHAP explanation.", color: "bg-gray-100 text-foreground" },
];

/** A one-year step between GMW maps larger than this is map instability, not a trend. */
const UNSTABLE_STEP = 0.1;

/** Largest relative change between two consecutive one-year GMW maps (years up to gmwLast). */
function maxYearStep(area: Record<string, number>, years: number[], gmwLast: number | undefined): number {
  let worst = 0;
  for (let i = 1; i < years.length; i++) {
    const [a, b] = [years[i - 1], years[i]];
    if (b - a !== 1 || (gmwLast != null && b > gmwLast) || !area[String(a)]) continue;
    worst = Math.max(worst, Math.abs(area[String(b)] / area[String(a)] - 1));
  }
  return worst;
}

export default function DashboardPage() {
  const { data: index, error } = useApi(real.index);
  const last = index ? String(index.last_year) : "";
  const first = index ? String(index.years[0]) : "";

  return (
    <div className="space-y-8">
      <div className="rounded-2xl bg-gradient-to-br from-accent-light via-white to-teal-light border border-border p-8 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-accent text-sm font-semibold">
            <Leaf className="w-4 h-4" /> India&apos;s mangrove belts
          </div>
          <h1 className="text-3xl font-bold text-foreground leading-tight">Mangrove Monitor</h1>
          <p className="text-muted max-w-2xl text-sm leading-relaxed">
            Tracks mangrove extent and change from satellite data, forecasts which 30 m pixels are likely to be lost
            next, explains why, and ranks former mangrove for restoration: from the Gulf of Kachchh and the Konkan
            coast to Goa, Kerala and Tamil Nadu, the Sundarbans and the Andaman Islands. New clearing is picked up
            from live Sentinel passes.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            {["Global Mangrove Watch v3", "Sentinel-1/2 live", "30 m", "Held-out-year evaluation", "SHAP explanations"].map((tag) => (
              <span key={tag} className="text-xs bg-white border border-border text-muted px-2.5 py-1 rounded-full">{tag}</span>
            ))}
          </div>
        </div>
        <Link href="/map" className="btn-primary flex items-center gap-2 self-start md:self-center whitespace-nowrap">
          Open the map <ArrowRight className="w-4 h-4" />
        </Link>
      </div>

      {error && <div className="card text-sm text-muted">Real-data outputs not available ({error}). Run <code>python -m historical.run</code> in mangrove_loss_prediction.</div>}

      <DashboardStats index={index} />

      {index && (
        <div className="grid lg:grid-cols-5 gap-6">
          <div className="card lg:col-span-3">
            <h2 className="section-title mb-1">Mangrove area by belt, {first}–{last}</h2>
            <p className="text-xs text-muted mb-4">
              Indexed to {first} = 100 so small and large belts share one scale (hover for hectares).
            </p>
            <AreaIndexChart belts={index.belts} years={index.years} gmwLast={index.gmw_last_year} />
          </div>
          <div className="card lg:col-span-2 overflow-x-auto">
            <h2 className="section-title mb-4">Belts</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-muted text-left">
                  <th className="pb-2 font-semibold">Belt</th>
                  <th className="pb-2 font-semibold text-right">{last}</th>
                  <th className="pb-2 font-semibold text-right">vs {first}</th>
                  <th className="pb-2 font-semibold text-right">Lost / yr</th>
                </tr>
              </thead>
              <tbody>
                {index.belts.map((b) => {
                  const change = (b.area_ha[last] / b.area_ha[first] - 1) * 100;
                  const unstable = maxYearStep(b.area_ha, index.years, index.gmw_last_year) > UNSTABLE_STEP;
                  return (
                    <tr key={b.key} className="border-b border-border last:border-0">
                      <td className="py-2">
                        <span className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full" style={{ background: BELT_COLOR[b.key] }} />
                          <span>
                            <span className="text-foreground font-medium">{b.name}</span>
                            <span className="block text-xs text-muted">{b.state}</span>
                          </span>
                        </span>
                      </td>
                      <td className="py-2 text-right tabular-nums">{fmtHa(b.area_ha[last])}</td>
                      <td className={`py-2 text-right tabular-nums ${change >= 0 ? "text-accent" : "text-danger"}`}>
                        {change >= 0 ? "+" : ""}{change.toFixed(1)}%{unstable && <span className="text-muted" title="Map unstable: see the note below">&nbsp;†</span>}
                      </td>
                      <td className="py-2 text-right tabular-nums">{b.mean_yearly_loss_ha != null ? fmtHa(b.mean_yearly_loss_ha) : "–"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="text-xs text-muted mt-3 leading-relaxed">
              Net change hides turnover: every belt loses and gains mangrove each year. &ldquo;Lost / yr&rdquo; is gross loss.
            </p>
            {index.belts.some((b) => maxYearStep(b.area_ha, index.years, index.gmw_last_year) > UNSTABLE_STEP) && (
              <p className="text-xs text-muted mt-2 leading-relaxed">
                † Global Mangrove Watch&apos;s map of this belt changes by more than {UNSTABLE_STEP * 100}% between single
                years (sparse, low mangrove is hard to map from space), so read its long-term trend with caution.
              </p>
            )}
          </div>
        </div>
      )}

      <div>
        <h2 className="section-title mb-4">Explore</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {QUICK_LINKS.map(({ href, icon: Icon, title, desc, color }) => (
            <Link key={href} href={href} className="card hover:shadow-card-hover transition-shadow duration-200 group flex flex-col gap-3">
              <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${color}`}>
                <Icon className="w-5 h-5" />
              </span>
              <div>
                <p className="font-semibold text-foreground text-sm group-hover:text-accent transition-colors">{title}</p>
                <p className="text-xs text-muted mt-0.5 leading-relaxed">{desc}</p>
              </div>
              <ArrowRight className="w-4 h-4 text-muted group-hover:text-accent transition-colors mt-auto" />
            </Link>
          ))}
        </div>
      </div>

      <div className="card">
        <h2 className="section-title mb-4">How it works</h2>
        <div className="grid sm:grid-cols-4 gap-4">
          {[
            { step: "01", title: "History", desc: "11 Global Mangrove Watch maps (1996–2020) per region at 30 m, updated to 2026 with the loss Sentinel-2 has seen, plus built-up land (GHSL), water history (JRC) and elevation (NASADEM)." },
            { step: "02", title: "Risk model", desc: "One model per belt learns which mangrove pixels are lost the next year; scored on a held-out year, held-out regions and other belts." },
            { step: "03", title: "Explain & act", desc: "TreeSHAP names the drivers behind every forecast; former mangrove is ranked for restoration." },
            { step: "04", title: "Live watch", desc: "Each Sentinel-1/2 pass is compared with a rolling baseline; confirmed losses reach Telegram with evidence imagery." },
          ].map(({ step, title, desc }) => (
            <div key={step} className="flex flex-col gap-2">
              <span className="text-2xl font-bold text-accent-light">{step}</span>
              <p className="font-semibold text-sm text-foreground">{title}</p>
              <p className="text-xs text-muted leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
