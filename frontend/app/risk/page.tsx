"use client";

import { useMemo } from "react";
import Link from "next/link";
import { AlertTriangle, Gauge, ShieldAlert, ShieldCheck, TrendingDown } from "lucide-react";
import BeltSelect from "@/components/belt-select";
import DriverBars from "@/components/driver-bars";
import RealMap from "@/components/real-map";
import StatCard from "@/components/stat-card";
import { real } from "@/lib/api";
import type { DriftCheck, MeanDriver } from "@/lib/api";
import { beltTiles, resolveBelt, unionBounds, useBelt } from "@/lib/belts";
import { useApi, fmtHa } from "@/lib/use-api";

const asDrivers = (ds: MeanDriver[]) =>
  ds.map((d) => ({ key: d.key, feature: d.feature, contrib: d.mean_contrib, odds_factor: Math.exp(d.mean_contrib) }));

export default function RiskPage() {
  const { data: index, error } = useApi(real.index);
  const [belt, setBelt] = useBelt();
  const beltKey = resolveBelt(index?.belts, belt);
  const { data: s } = useApi(() => real.belt(beltKey), [beltKey]);
  const { data: drift } = useApi(() => real.drift(beltKey).catch(() => null), [beltKey]);
  const tiles = useMemo(() => (index ? beltTiles(index.belts, beltKey) : []), [index, beltKey]);
  const focus = useMemo(() => unionBounds(tiles), [tiles]);

  if (error) return <p className="text-muted text-sm">Real-data outputs not available — run python -m historical.run.</p>;
  const f = s?.forecast;
  const auc = s?.results.XGBoost;

  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-canopy text-white p-6 border border-canopy-light">
        <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wider mb-1">
          <ShieldAlert className="w-3.5 h-3.5" /> Risk Analysis · 30 m
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
          Loss Risk {f ? `${f.from_year}→${f.to_year}` : ""}
        </h1>
        <p className="text-emerald-100/90 text-sm mt-1 max-w-2xl">
          Yearly loss probability for every 30 m mangrove pixel. Low &lt; 1%, Medium 1–5%, High ≥ 5% per year.
        </p>
      </div>

      {index && <BeltSelect belts={index.belts} value={beltKey} onChange={setBelt} />}

      {s && f && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label="Expected loss"
              value={fmtHa(f.expected_loss_ha)}
              sub={f.range_ha ? `Backtest range ${fmtHa(f.range_ha[0])}–${fmtHa(f.range_ha[1])}` : "Upper estimate (GMW def.)"}
              icon={<TrendingDown className="w-4 h-4" />}
              color="red"
            />
            <StatCard
              label="High risk"
              value={fmtHa(f.zones.high.area_ha)}
              sub={`${f.zones.high.pct.toFixed(1)}% of mapped mangrove`}
              icon={<ShieldAlert className="w-4 h-4" />}
              color="red"
            />
            <StatCard
              label="Medium risk"
              value={fmtHa(f.zones.medium.area_ha)}
              sub={`${f.zones.medium.pct.toFixed(1)}% of mapped mangrove`}
              icon={<AlertTriangle className="w-4 h-4" />}
              color="yellow"
            />
            <StatCard
              label="Model skill"
              value={auc ? `AUC ${auc.roc_auc.toFixed(2)}` : "–"}
              sub={auc ? `${Math.round(auc.loss_caught_top10pct * 100)}% of ${s.test_period} loss in top 10%` : ""}
              icon={<Gauge className="w-4 h-4" />}
              color="green"
              highlight
            />
          </div>

          {drift?.refresh && drift.refresh.length > 0 && <TrustCard drift={drift} />}

          <div className="bg-white rounded-xl border border-border shadow-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-display font-semibold text-base text-canopy">
                Mangrove by risk class
              </p>
              <span className="text-xs font-semibold bg-mint border border-mint-border text-canopy px-2.5 py-1 rounded-md tabular-nums">
                {fmtHa(f.zones.low.area_ha + f.zones.medium.area_ha + f.zones.high.area_ha)} total
              </span>
            </div>
            <div className="flex rounded-full overflow-hidden h-3 gap-0.5 bg-slate-100">
              <div style={{ width: `${f.zones.low.pct}%` }} className="bg-accent" title={`Low ${f.zones.low.pct}%`} />
              <div style={{ width: `${f.zones.medium.pct}%` }} className="bg-warning" title={`Medium ${f.zones.medium.pct}%`} />
              <div style={{ width: `${f.zones.high.pct}%` }} className="bg-danger" title={`High ${f.zones.high.pct}%`} />
            </div>
            <div className="flex flex-wrap gap-5 text-xs text-muted tabular-nums">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-accent" />
                Low {f.zones.low.pct.toFixed(1)}% · <b className="text-foreground">{fmtHa(f.zones.low.area_ha)}</b>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-warning" />
                Medium {f.zones.medium.pct.toFixed(1)}% · <b className="text-foreground">{fmtHa(f.zones.medium.area_ha)}</b>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-danger" />
                High {f.zones.high.pct.toFixed(1)}% · <b className="text-foreground">{fmtHa(f.zones.high.area_ha)}</b>
              </span>
            </div>
          </div>

          <div className="grid lg:grid-cols-5 gap-6 items-stretch">
            <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden lg:col-span-3 flex flex-col">
              <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
                <h2 className="font-display font-semibold text-base text-canopy">Risk forecast map</h2>
                <span className="text-xs text-muted">Click any pixel for details</span>
              </div>
              <div className="p-3 flex-1">
                <div className="relative isolate z-0 rounded-lg overflow-hidden border border-border map-overlay-boost">
                  <RealMap tiles={tiles} overlay="risk" focus={focus} height={460} />
                </div>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden lg:col-span-2 flex flex-col">
              <div className="px-5 py-3.5 bg-mint/40 border-b border-border">
                <h2 className="font-display font-semibold text-base text-canopy">Why pixels are high risk</h2>
                <p className="text-xs text-muted mt-0.5">
                  Average TreeSHAP effect in {s.name}.
                </p>
              </div>
              <div className="p-5 flex-1">
                <DriverBars drivers={asDrivers(s.high_risk_drivers)} limit={10} />
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
            <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
              <h2 className="font-display font-semibold text-base text-canopy">By region</h2>
              <span className="text-xs font-medium bg-white border border-mint-border text-canopy px-2.5 py-0.5 rounded-md tabular-nums">
                {s.tiles.length} {s.tiles.length === 1 ? "region" : "regions"}
              </span>
            </div>
            <div className="max-h-[340px] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 border-b border-border text-muted text-xs uppercase tracking-wide z-10">
                  <tr>
                    <th className="text-left px-5 py-2.5 font-semibold">Region</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Mangrove</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Expected loss</th>
                    <th className="text-right px-3 py-2.5 font-semibold">High risk</th>
                    <th className="text-right px-3 py-2.5 font-semibold">AUC ({s.test_period})</th>
                    <th className="text-left px-5 py-2.5 font-semibold">Main drivers</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {s.tiles.map((t) => (
                    <tr key={t.slug} className="hover:bg-mint/30 transition-colors align-top">
                      <td className="px-5 py-2.5 font-medium">
                        <Link href={`/map?tile=${t.slug}&layer=risk`} className="text-canopy hover:text-teal-dark hover:underline">
                          {t.name}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-foreground">
                        {fmtHa(t.gmw_area_ha[String(f.from_year)])}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-muted">
                        {fmtHa(t.forecast.expected_loss_ha)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-danger-light text-danger">
                          {fmtHa(t.forecast.zones.high.area_ha)} ({t.forecast.zones.high.pct.toFixed(1)}%)
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-medium">
                        {t.test ? t.test.roc_auc.toFixed(2) : "–"}
                      </td>
                      <td className="px-5 py-2.5 text-xs text-muted">
                        {t.high_risk_drivers.slice(0, 3).map((d) => d.feature).join(", ") || "–"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-border text-xs text-muted flex flex-wrap items-center justify-between gap-2">
              <span>Per-region AUC uses the belt model on that region&apos;s held-out year (&ldquo;–&rdquo; = &lt;10 lost pixels).</span>
              <Link href="/model" className="font-semibold text-teal-dark hover:text-canopy">
                How the models are evaluated →
              </Link>
            </div>
          </div>
        </>
      )}
      {!s && !error && <div className="h-64 card bg-slate-50 animate-pulse" />}
    </div>
  );
}

/** Re-made forecasts (inputs refreshed with Sentinel-2) vs the ageing 2020 forecast, scored on next-year Sentinel-2 loss. */
function TrustCard({ drift }: { drift: DriftCheck }) {
  const r = drift.refresh ?? [];
  const range = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x != null);
    return v.length ? `${Math.min(...v).toFixed(2)}–${Math.max(...v).toFixed(2)}` : "–";
  };
  const mean = (k: "refreshed_expected_ha" | "observed_ha") => r.reduce((a, x) => a + (x[k] ?? 0), 0) / r.length;
  const shifted = (drift.current_inputs?.features ?? []).filter((x) => x.status_2020 === "large").map((x) => x.feature);
  return (
    <div className="bg-mint/40 border border-mint-border rounded-xl p-4 flex items-start gap-3">
      <ShieldCheck className="w-5 h-5 text-teal-dark flex-shrink-0 mt-0.5" />
      <div className="space-y-1">
        <h3 className="font-display font-semibold text-sm text-canopy">How far to trust this forecast</h3>
        <p className="text-xs text-muted leading-relaxed">
          Backtests ({r[0].made_in}–{r[r.length - 1].made_in}) scored <b className="text-foreground">ROC-AUC {range(r.map((x) => x.refreshed_auc))}</b>{" "}
          vs {range(r.map((x) => x.forecast_2020_auc))} unrefreshed, so the spatial ranking holds up. Expected {fmtHa(mean("refreshed_expected_ha"))}/yr
          vs {fmtHa(mean("observed_ha"))}/yr complete clearing seen by Sentinel-2 (GMW also counts thinning/edge change).
          {shifted.length > 0 && ` Shifted inputs: ${shifted.join(", ").toLowerCase()}.`}
        </p>
      </div>
    </div>
  );
}
