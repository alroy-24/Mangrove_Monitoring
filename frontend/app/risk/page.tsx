"use client";

import { useMemo } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import BeltSelect from "@/components/belt-select";
import DriverBars from "@/components/driver-bars";
import RealMap from "@/components/real-map";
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
      <div>
        <div className="flex items-center gap-2 text-warning text-sm font-medium mb-1">
          <AlertTriangle className="w-4 h-4" /> Risk Analysis
        </div>
        <h1 className="text-2xl font-bold text-foreground">
          Loss Risk {f ? `${f.from_year}→${f.to_year}` : ""}
        </h1>
        <p className="text-muted text-sm mt-1 max-w-3xl">
          The chance that each 30 m mangrove pixel is lost within a year and stays lost, from the belt&apos;s model
          trained on Global Mangrove Watch change{f && f.from_year > (index?.gmw_last_year ?? 2020)
            ? `, applied to the ${f.from_year} map (GMW ${index?.gmw_last_year ?? 2020} minus the loss Sentinel-2 has seen since)`
            : ""}. Classes: low &lt; 1% a year, medium 1–5%, high ≥ 5%.
        </p>
      </div>

      {index && <BeltSelect belts={index.belts} value={beltKey} onChange={setBelt} />}

      {s && f && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <Tile label="Expected loss (GMW definition)" value={fmtHa(f.expected_loss_ha)}
                  sub={f.range_ha ? `backtest range ${fmtHa(f.range_ha[0])}–${fmtHa(f.range_ha[1])}; an upper estimate` : "an upper estimate"}
                  tone="text-danger" />
            <Tile label="High risk" value={fmtHa(f.zones.high.area_ha)} sub={`${f.zones.high.pct.toFixed(1)}% of mangrove`} tone="text-danger" />
            <Tile label="Medium risk" value={fmtHa(f.zones.medium.area_ha)} sub={`${f.zones.medium.pct.toFixed(1)}% of mangrove`} tone="text-warning" />
            <Tile label="Model skill" value={auc ? `AUC ${auc.roc_auc.toFixed(2)}` : "–"}
                  sub={auc ? `${Math.round(auc.loss_caught_top10pct * 100)}% of ${s.test_period} loss in the riskiest 10%` : ""} />
          </div>

          {drift?.refresh && drift.refresh.length > 0 && <TrustCard drift={drift} />}

          <div className="card">
            <p className="label mb-2">Mangrove by risk class ({fmtHa(f.zones.low.area_ha + f.zones.medium.area_ha + f.zones.high.area_ha)})</p>
            <div className="flex rounded-md overflow-hidden h-4 gap-0.5 bg-gray-100">
              <div style={{ width: `${f.zones.low.pct}%` }} className="bg-accent" title={`Low ${f.zones.low.pct}%`} />
              <div style={{ width: `${f.zones.medium.pct}%` }} className="bg-warning" title={`Medium ${f.zones.medium.pct}%`} />
              <div style={{ width: `${f.zones.high.pct}%` }} className="bg-danger" title={`High ${f.zones.high.pct}%`} />
            </div>
            <div className="flex flex-wrap gap-5 mt-2 text-sm text-muted">
              <span><span className="inline-block w-2.5 h-2.5 rounded-sm bg-accent mr-1.5" />Low {f.zones.low.pct.toFixed(1)}% · {fmtHa(f.zones.low.area_ha)}</span>
              <span><span className="inline-block w-2.5 h-2.5 rounded-sm bg-warning mr-1.5" />Medium {f.zones.medium.pct.toFixed(1)}% · {fmtHa(f.zones.medium.area_ha)}</span>
              <span><span className="inline-block w-2.5 h-2.5 rounded-sm bg-danger mr-1.5" />High {f.zones.high.pct.toFixed(1)}% · {fmtHa(f.zones.high.area_ha)}</span>
            </div>
          </div>

          <div className="grid lg:grid-cols-5 gap-6">
            <div className="card p-3 lg:col-span-3">
              <RealMap tiles={tiles} overlay="risk" focus={focus} height={460} />
              <p className="text-xs text-muted px-2 pt-2">Click a pixel for its probability and the reasons behind it.</p>
            </div>
            <div className="card lg:col-span-2">
              <h2 className="section-title mb-1">Why pixels are high risk</h2>
              <p className="text-xs text-muted mb-4">
                Average TreeSHAP effect across medium- and high-risk pixels in {s.name}.
              </p>
              <DriverBars drivers={asDrivers(s.high_risk_drivers)} limit={10} />
            </div>
          </div>

          <div className="card overflow-x-auto">
            <h2 className="section-title mb-4">By region</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-muted">
                  <th className="text-left pb-2 font-semibold">Region</th>
                  <th className="text-right pb-2 font-semibold">Mangrove</th>
                  <th className="text-right pb-2 font-semibold">Expected loss</th>
                  <th className="text-right pb-2 font-semibold">High risk</th>
                  <th className="text-right pb-2 font-semibold">AUC ({s.test_period})</th>
                  <th className="text-left pb-2 pl-4 font-semibold">Main drivers of high risk</th>
                </tr>
              </thead>
              <tbody>
                {s.tiles.map((t) => (
                  <tr key={t.slug} className="border-b border-border last:border-0 align-top">
                    <td className="py-2"><Link href={`/map?tile=${t.slug}&layer=risk`} className="text-foreground hover:text-accent hover:underline">{t.name}</Link></td>
                    <td className="py-2 text-right tabular-nums">{fmtHa(t.gmw_area_ha[String(f.from_year)])}</td>
                    <td className="py-2 text-right tabular-nums">{fmtHa(t.forecast.expected_loss_ha)}</td>
                    <td className="py-2 text-right tabular-nums text-danger">
                      {fmtHa(t.forecast.zones.high.area_ha)} <span className="text-muted">({t.forecast.zones.high.pct.toFixed(1)}%)</span>
                    </td>
                    <td className="py-2 text-right tabular-nums">{t.test ? t.test.roc_auc.toFixed(2) : "–"}</td>
                    <td className="py-2 pl-4 text-muted">{t.high_risk_drivers.slice(0, 3).map((d) => d.feature).join(", ") || "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-muted mt-3">
              Per-region AUC uses the belt model on that region&apos;s held-out year; &ldquo;–&rdquo; means fewer than 10 lost pixels to score.{" "}
              <Link href="/model" className="text-accent hover:underline">How the models are evaluated →</Link>
            </p>
          </div>
        </>
      )}
      {!s && !error && <div className="h-64 card bg-gray-50 animate-pulse" />}
    </div>
  );
}

function Tile({ label, value, sub, tone = "text-foreground" }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="card">
      <p className="label mb-1">{label}</p>
      <p className={`text-2xl font-bold ${tone}`}>{value}</p>
      {sub && <p className="text-xs text-muted mt-1">{sub}</p>}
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
    <div className="card">
      <h3 className="section-title mb-1">How far to trust this forecast</h3>
      <p className="text-sm text-muted">
        Backtest: forecasts re-made the same way in {r[0].made_in}–{r[r.length - 1].made_in} ranked the next year&apos;s
        Sentinel-2-observed loss at <b className="text-foreground">ROC-AUC {range(r.map((x) => x.refreshed_auc))}</b>, against{" "}
        {range(r.map((x) => x.forecast_2020_auc))} for the 2020 forecast left unrefreshed. So the map&apos;s ranking
        of where loss comes next holds up. The hectares are looser: those forecasts expected {fmtHa(mean("refreshed_expected_ha"))} a
        year where Sentinel-2 saw {fmtHa(mean("observed_ha"))} of complete clearing (the model counts loss the way GMW
        does, including thinning and edge change).
        {shifted.length > 0 && ` Inputs outside the training range: ${shifted.join(", ").toLowerCase()} (Sentinel-2 loss is sparser than GMW's).`}
      </p>
    </div>
  );
}
