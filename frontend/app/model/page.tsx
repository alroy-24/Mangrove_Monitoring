"use client";

import { Info, ShieldAlert } from "lucide-react";
import BeltSelect from "@/components/belt-select";
import SentinelCard from "@/components/sentinel-card";
import {
  BacktestChart, CalibrationChart, ImportanceBars, TransferMatrix, ValidationBars,
} from "@/components/model-charts";
import { demo, real } from "@/lib/api";
import { resolveBelt, useBelt } from "@/lib/belts";
import { useApi, fmtHa, fmtInt } from "@/lib/use-api";

const pct = (x: number) => `${(x * 100).toFixed(0)}%`;

export default function ModelPage() {
  const { data: index } = useApi(real.index);
  const [belt, setBelt] = useBelt();
  const beltKey = resolveBelt(index?.belts, belt);
  const { data: s, error } = useApi(() => real.belt(beltKey), [beltKey]);
  const { data: nat } = useApi(real.national);

  const best = s?.results[s.final_model];
  const f = s?.forecast;

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2 text-muted text-sm font-medium mb-1">
          <Info className="w-4 h-4" /> Model Information
        </div>
        <h1 className="text-2xl font-bold text-foreground">How Good Are the Loss Forecasts?</h1>
        <p className="text-muted text-sm mt-1 max-w-3xl">
          One model per belt, trained on Global Mangrove Watch change 2007–2018 and judged on 2018→19, a year it never
          saw, plus regions it never saw and belts it was not trained on.
        </p>
      </div>

      {index && <BeltSelect belts={index.belts} value={beltKey} onChange={setBelt} />}
      {error && <div className="card text-sm text-muted">Model outputs not available: {error}</div>}

      {s && best && f && (
        <>
          <div className="card border-accent/30">
            <div className="flex items-center gap-2 text-accent text-sm font-semibold mb-1">
              <ShieldAlert className="w-4 h-4" /> Real data · {s.name}, {s.state} · {s.tiles.length} regions at {s.resolution_m} m
            </div>
            <p className="text-muted text-sm leading-relaxed">
              Label: {s.label}. Trained on {s.train_periods.length} one-year periods ({s.train_periods[0]} … {s.train_periods[s.train_periods.length - 1]};{" "}
              {fmtInt(s.n_train)} sampled pixels, {fmtInt(s.n_train_lost)} lost), scored on <strong>{s.test_period}</strong>{" "}
              ({fmtInt(best.n_pixels)} mangrove pixels, {fmtInt(best.n_lost)} lost, {fmtHa(best.lost_ha)}).
              {s.tiles_missing.length > 0 && ` Not yet included: ${s.tiles_missing.join(", ")}.`}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-5">
              <Metric label="ROC-AUC, held-out year" value={best.roc_auc.toFixed(2)} note="0.5 = chance" tone="text-teal" />
              <Metric label="Loss caught, riskiest 10%" value={pct(best.loss_caught_top10pct)} note="of next year's loss" tone="text-accent" />
              <Metric label="Avg. precision" value={best.avg_precision.toFixed(2)} note={`base rate ${(best.base_rate * 100).toFixed(1)}%`} tone="text-teal" />
              <Metric label={`Forecast ${f.from_year}→${f.to_year}`} value={fmtHa(f.expected_loss_ha)}
                      note={f.range_ha ? `range ${fmtHa(f.range_ha[0])}–${fmtHa(f.range_ha[1])} (GMW-style loss, upper estimate)` : ""} tone="text-danger" />
            </div>
          </div>

          <SentinelCard belt={beltKey} />

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="card overflow-x-auto">
              <h2 className="section-title mb-1">Models on the held-out year</h2>
              <p className="text-xs text-muted mb-4">Same unseen year for all. Baselines are single rules the models must beat.</p>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-muted">
                    <th className="text-left pb-2 font-semibold">Model</th>
                    <th className="text-right pb-2 font-semibold">AUC</th>
                    <th className="text-right pb-2 font-semibold">Avg. prec.</th>
                    <th className="text-right pb-2 font-semibold">Top 10%</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(s.results).filter(([, r]) => r).map(([name, r]) => (
                    <tr key={name} className={`border-b border-border last:border-0 ${name === s.final_model ? "font-semibold" : ""}`}>
                      <td className={`py-2 ${name.startsWith("Baseline") ? "text-muted" : "text-foreground"}`}>{name}</td>
                      <td className="py-2 text-right tabular-nums">{r!.roc_auc.toFixed(3)}</td>
                      <td className="py-2 text-right tabular-nums">{r!.avg_precision.toFixed(3)}</td>
                      <td className="py-2 text-right tabular-nums">{pct(r!.loss_caught_top10pct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-xs text-muted mt-3 leading-relaxed">
                &ldquo;Unseen tile&rdquo;: each region is scored by a model trained on the belt&apos;s other regions only, so it tests a new
                place as well as a new year.
                {s.results["U-Net (spatial CNN)"] && (
                  <> The U-Net sees ~2 km windows of the same features plus the last three maps; the map forecast stays
                  with XGBoost because every pixel&apos;s risk can be explained exactly with TreeSHAP.</>
                )}
              </p>
            </div>

            <div className="card">
              <h2 className="section-title mb-1">What drives the forecast</h2>
              <p className="text-xs text-muted mb-4">Mean absolute TreeSHAP effect over every 2020 mangrove pixel ({s.final_model}).</p>
              <ImportanceBars items={s.feature_importances} />
            </div>
          </div>

          <div className="grid lg:grid-cols-3 gap-6">
            <div className="card">
              <h2 className="section-title mb-1">Random CV flatters</h2>
              <p className="text-xs text-muted mb-4">
                Neighbouring pixels are near-copies, so a random split leaks answers into training.
              </p>
              <ValidationBars v={s.validation} />
            </div>
            <div className="card">
              <h2 className="section-title mb-1">Calibration ({s.test_period})</h2>
              <p className="text-xs text-muted mb-2">
                Forecast vs observed loss rate per probability bin (dot size = share of mangrove). On the line = well calibrated.
                Expected {fmtHa(s.calibration.expected_ha)}, observed {fmtHa(s.calibration.observed_ha)}; Brier {s.calibration.brier}.
              </p>
              <CalibrationChart bins={s.calibration.bins} />
            </div>
            <div className="card">
              <h2 className="section-title mb-1">Backtests: total loss</h2>
              <p className="text-xs text-muted mb-2">
                Each period predicted by a model trained on all the others. The spread sets the forecast range.
              </p>
              <BacktestChart backtests={s.backtests} />
            </div>
          </div>
        </>
      )}

      {nat && (
        <div className="card">
          <h2 className="section-title mb-1">Does a model travel to another belt?</h2>
          <p className="text-xs text-muted mb-4 max-w-3xl">
            ROC-AUC on each belt&apos;s held-out year (2018→19) for a model trained on another belt&apos;s history. The diagonal is
            the belt&apos;s own model; the last row is trained on every other belt pooled. Hover a cell for the share of loss caught
            in the riskiest 10%.
          </p>
          <TransferMatrix n={nat} />
        </div>
      )}

      <DemoSection />
    </div>
  );
}

function Metric({ label, value, note, tone }: { label: string; value: string; note: string; tone: string }) {
  return (
    <div className="text-center">
      <p className="label mb-1">{label}</p>
      <p className={`text-2xl font-bold ${tone}`}>{value}</p>
      <p className="text-xs text-muted">{note}</p>
    </div>
  );
}

/** The original 256×256 Konkan pipeline (main.py) on synthetic maps, kept for reference. */
function DemoSection() {
  const { data: m } = useApi(demo.modelInfo);
  if (!m) return null;
  const t = m.metrics;
  return (
    <details className="card">
      <summary className="cursor-pointer font-semibold text-foreground">
        Original pipeline on synthetic maps (Vasai–Konkan 256×256 demo)
      </summary>
      <div className="mt-4 space-y-3 text-sm text-muted leading-relaxed">
        <p>
          The first version of this project trained {m.algorithm} on synthetic yearly maps (the Global Mangrove Watch
          download failed, so a generator stood in). Evaluated honestly on a later period ({m.test_period}), it scores
          ROC-AUC {t.roc_auc?.toFixed(2) ?? "–"} with spatial CV {m.spatial_cv_auc.mean?.toFixed(2) ?? "–"}: near chance, because
          the simulated change has no real pattern to learn. Earlier write-ups quoted ~96% accuracy from labels that were a
          rule over the model&apos;s own inputs. Everything above replaces it with real Global Mangrove Watch data.
        </p>
        <p className="text-xs">Run {new Date(m.generated_at).toLocaleString()} · {m.data_source}</p>
      </div>
    </details>
  );
}
