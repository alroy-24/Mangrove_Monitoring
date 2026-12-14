"use client";

import Link from "next/link";
import { Leaf, ArrowRight, Layers, ShieldAlert, Sprout, Radio } from "lucide-react";
import DashboardStats from "@/components/dashboard-stats";
import AreaIndexChart from "@/components/area-index-chart";
import { real } from "@/lib/api";
import { BELT_COLOR } from "@/lib/belts";
import { useApi, fmtHa } from "@/lib/use-api";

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
      <div className="rounded-2xl bg-canopy text-white p-6 sm:p-8 flex flex-col md:flex-row md:items-center md:justify-between gap-6 border border-canopy-light">
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wider">
            <Leaf className="w-3.5 h-3.5" /> India&apos;s mangrove belts · 30 m
          </div>
          <h1 className="font-display text-3xl font-bold text-white leading-tight tracking-tight">
            Mangrove Monitor
          </h1>
          <p className="text-emerald-100/90 max-w-xl text-sm leading-relaxed">
            Satellite mangrove extent, next-year loss risk, restoration sites, and live clearing alerts.
          </p>
          <div className="flex flex-wrap gap-2 pt-0.5">
            {["GMW v3 (1996–2026)", "Sentinel-1/2 Live", "30 m · TreeSHAP"].map((tag) => (
              <span
                key={tag}
                className="text-xs bg-canopy-light/80 border border-emerald-700/60 text-emerald-100 px-2.5 py-1 rounded-md"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 self-start md:self-center flex-shrink-0">
          <Link
            href="/map"
            className="bg-accent hover:bg-accent-hover text-white px-4 py-2.5 rounded-lg font-medium text-sm flex items-center gap-2 transition-colors duration-150"
          >
            Open Map <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            href="/live"
            className="bg-white/10 hover:bg-white/15 border border-white/20 text-white px-4 py-2.5 rounded-lg font-medium text-sm transition-colors duration-150"
          >
            Live Alerts
          </Link>
        </div>
      </div>

      {error && <div className="card text-sm text-muted">Real-data outputs not available ({error}). Run <code>python -m historical.run</code> in mangrove_loss_prediction.</div>}

      <DashboardStats index={index} />

      {index && (
        <div className="grid lg:grid-cols-5 gap-6">
          <div className="card border-t-4 border-t-canopy lg:col-span-3 flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="section-title">Mangrove area by belt, {first}–{last}</h2>
                <p className="text-xs text-muted mt-0.5">
                  Indexed to {first} = 100 (hover points for hectares).
                </p>
              </div>
              <span className="text-xs font-medium bg-mint text-canopy border border-mint-border px-2.5 py-1 rounded-md flex-shrink-0">
                {first} = 100
              </span>
            </div>
            <AreaIndexChart belts={index.belts} years={index.years} gmwLast={index.gmw_last_year} />
            <div className="bg-slate-50 border border-border rounded-lg px-3 py-2 text-xs text-muted flex flex-wrap items-center justify-between gap-2">
              <span>1996–2020: Global Mangrove Watch v3</span>
              <span>2021–2026: GMW 2020 minus Sentinel-2 clearing</span>
            </div>
          </div>

          <div className="card border-t-4 border-t-teal lg:col-span-2 flex flex-col justify-between gap-4 overflow-x-auto">
            <div>
              <div className="flex items-center justify-between gap-2 mb-4">
                <h2 className="section-title">Belts</h2>
                <span className="text-xs font-medium bg-slate-100 text-muted px-2.5 py-1 rounded-md">
                  {index.belts.length} {index.belts.length === 1 ? "belt" : "belts"}
                </span>
              </div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-muted text-left text-xs uppercase tracking-wide">
                    <th className="pb-2.5 font-semibold">Belt</th>
                    <th className="pb-2.5 font-semibold text-right">{last}</th>
                    <th className="pb-2.5 font-semibold text-right">vs {first}</th>
                    <th className="pb-2.5 font-semibold text-right">Lost / yr</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    const totalLast = index.belts.reduce((s, x) => s + (x.area_ha[last] ?? 0), 0) || 1;
                    return index.belts.map((b) => {
                      const change = (b.area_ha[last] / b.area_ha[first] - 1) * 100;
                      const unstable = maxYearStep(b.area_ha, index.years, index.gmw_last_year) > UNSTABLE_STEP;
                      const sharePct = Math.max(4, Math.round((b.area_ha[last] / totalLast) * 100));
                      const dotColor = index.belts.length === 1 ? "#0F766E" : BELT_COLOR[b.key];
                      return (
                        <tr key={b.key} className="border-b border-border last:border-0 hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 pr-2">
                            <Link
                              href={`/risk?belt=${b.key}`}
                              onClick={() => {
                                try { window.localStorage.setItem("mangrove.belt", b.key); } catch { /* storage blocked */ }
                              }}
                              className="group flex items-start gap-2.5"
                            >
                              <span className="w-2.5 h-2.5 rounded-full mt-1.5 flex-shrink-0" style={{ background: dotColor }} />
                              <div className="min-w-0 flex-1">
                                <span className="text-foreground font-medium group-hover:text-canopy transition-colors">
                                  {b.name}
                                </span>
                                <span className="block text-xs text-muted">{b.state}</span>
                                <div className="mt-1.5 h-1.5 w-24 bg-slate-100 rounded-full overflow-hidden">
                                  <div className="h-full rounded-full" style={{ width: `${sharePct}%`, background: dotColor }} />
                                </div>
                              </div>
                            </Link>
                          </td>
                          <td className="py-3 text-right tabular-nums font-medium text-foreground whitespace-nowrap">
                            {fmtHa(b.area_ha[last])}
                          </td>
                          <td className="py-3 text-right tabular-nums whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold ${
                                change >= 0 ? "bg-mint text-canopy" : "bg-danger-light text-danger"
                              }`}
                            >
                              {change >= 0 ? "+" : ""}{change.toFixed(1)}%
                              {unstable && <span className="ml-0.5 text-muted" title="Map unstable: see note below">†</span>}
                            </span>
                          </td>
                          <td className="py-3 text-right tabular-nums text-muted whitespace-nowrap">
                            {b.mean_yearly_loss_ha != null ? fmtHa(b.mean_yearly_loss_ha) : "–"}
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>

            <div className="bg-slate-50 border border-border rounded-lg p-3 text-xs text-muted leading-relaxed space-y-1">
              <p>Net change hides turnover: every belt loses and gains mangrove each year. &ldquo;Lost / yr&rdquo; is gross loss.</p>
              {index.belts.some((b) => maxYearStep(b.area_ha, index.years, index.gmw_last_year) > UNSTABLE_STEP) && (
                <p>
                  † Map varies &gt;{UNSTABLE_STEP * 100}% between single years; read long-term trend with caution.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
        <div className="px-6 py-4 bg-mint/50 border-b border-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
          <h2 className="section-title">How it works</h2>
          <p className="text-xs text-muted">
            From satellite imagery to early-warning alerts in four steps
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-border">
          {[
            {
              step: "01",
              title: "Map the coast",
              desc: "Satellites track where mangroves grow and where they have been cleared from 1996 to 2026.",
              tag: "1996–2026 · 30 m",
              icon: Layers,
            },
            {
              step: "02",
              title: "Spot areas at risk",
              desc: "The model learns from past losses to flag which mangrove areas face the highest risk next year.",
              tag: "Yearly risk forecast",
              icon: ShieldAlert,
            },
            {
              step: "03",
              title: "Explain & restore",
              desc: "Shows what drives each risk (like nearby building or water changes) and ranks spots for replanting.",
              tag: "Drivers & restoration",
              icon: Sprout,
            },
            {
              step: "04",
              title: "Watch in real time",
              desc: "New satellite passes are checked automatically; confirmed clearing sends alerts with before-and-after photos.",
              tag: "Sentinel-1/2 alerts",
              icon: Radio,
            },
          ].map(({ step, title, desc, tag, icon: Icon }) => (
            <div key={step} className="p-5 flex flex-col justify-between gap-4 hover:bg-slate-50/70 transition-colors">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold tracking-wider text-teal-dark bg-mint border border-mint-border px-2 py-0.5 rounded">
                    STEP {step}
                  </span>
                  <Icon className="w-4 h-4 text-canopy/70" />
                </div>
                <h3 className="font-semibold text-sm text-canopy">{title}</h3>
                <p className="text-xs text-muted leading-relaxed">{desc}</p>
              </div>
              <p className="text-[11px] font-medium text-slate-500 pt-2 border-t border-slate-100">
                {tag}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
