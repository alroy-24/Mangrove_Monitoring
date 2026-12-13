"use client";

import { BookOpen, Cpu, Gauge, Layers, ShieldCheck, Target, TrendingDown } from "lucide-react";
import BeltSelect from "@/components/belt-select";
import SentinelCard from "@/components/sentinel-card";
import StatCard from "@/components/stat-card";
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
      <div className="rounded-2xl bg-canopy text-white p-6 border border-canopy-light">
        <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wider mb-1">
          <Cpu className="w-3.5 h-3.5" /> Model Evaluation &amp; Methods
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
          How Good Are the Loss Forecasts?
        </h1>
        <p className="text-emerald-100/90 text-sm mt-1 max-w-2xl">
          Each coastal belt has its own model, tested on a future year, unseen regions, and real Sentinel-2 satellite imagery it never trained on.
        </p>
      </div>

      {index && <BeltSelect belts={index.belts} value={beltKey} onChange={setBelt} />}
      {error && <div className="card text-sm text-muted">Model outputs not available: {error}</div>}

      {s && best && f && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              icon={<Gauge className="w-4 h-4" />}
              color="green"
              highlight
              label="Forecast skill (ROC-AUC)"
              value={best.roc_auc.toFixed(2)}
              sub="0.50 = random guess · 1.00 = perfect"
            />
            <StatCard
              icon={<Target className="w-4 h-4" />}
              color="teal"
              label="Loss caught in top 10%"
              value={pct(best.loss_caught_top10pct)}
              sub={`Of ${s.test_period} loss in riskiest 10%`}
            />
            <StatCard
              icon={<ShieldCheck className="w-4 h-4" />}
              color="default"
              label="Avg. precision"
              value={best.avg_precision.toFixed(2)}
              sub={`Base rate ${(best.base_rate * 100).toFixed(1)}% · held-out ${s.test_period}`}
            />
            <StatCard
              icon={<TrendingDown className="w-4 h-4" />}
              color="red"
              label={`Forecast ${f.from_year}→${f.to_year}`}
              value={fmtHa(f.expected_loss_ha)}
              sub={f.range_ha ? `Backtest range ${fmtHa(f.range_ha[0])}–${fmtHa(f.range_ha[1])}` : "Upper estimate (GMW def.)"}
            />
          </div>

          <div className="bg-mint/40 border border-mint-border rounded-xl p-4 flex items-start gap-3">
            <BookOpen className="w-5 h-5 text-teal-dark flex-shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs text-muted leading-relaxed">
              <p className="font-semibold text-canopy text-sm">
                How {s.name} ({s.state}) was trained &amp; tested · {s.tiles.length} regions at {s.resolution_m} m
              </p>
              <p>
                <strong className="text-foreground">In plain terms:</strong> The model studied {s.train_periods.length} past years
                ({s.train_periods[0]}–{s.train_periods[s.train_periods.length - 1]}) to learn what makes a 30 m mangrove patch disappear.
                We then hid <strong>{s.test_period}</strong> and asked it to rank which pixels would be lost.
              </p>
              <p className="text-[11px] tabular-nums">
                Technical: Label = {s.label} · Train = {fmtInt(s.n_train)} sampled pixels ({fmtInt(s.n_train_lost)} lost) ·
                Test ({s.test_period}) = {fmtInt(best.n_pixels)} pixels ({fmtInt(best.n_lost)} lost, {fmtHa(best.lost_ha)}).
                {s.tiles_missing.length > 0 && ` Excluded: ${s.tiles_missing.join(", ")}.`}
              </p>
            </div>
          </div>

          <SentinelCard belt={beltKey} />

          <div className="grid lg:grid-cols-2 gap-6 items-stretch">
            <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden flex flex-col justify-between">
              <div>
                <div className="px-5 py-3.5 bg-mint/40 border-b border-border">
                  <h2 className="font-display font-semibold text-base text-canopy">Model comparison ({s.test_period})</h2>
                  <p className="text-xs text-muted mt-0.5">
                    Every model &amp; simple rule tested on the exact same unseen year.
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 border-b border-border text-muted text-xs uppercase tracking-wide">
                      <tr>
                        <th className="text-left px-5 py-2.5 font-semibold">Model</th>
                        <th className="text-right px-3 py-2.5 font-semibold">AUC</th>
                        <th className="text-right px-3 py-2.5 font-semibold">Avg. prec.</th>
                        <th className="text-right px-5 py-2.5 font-semibold">Top 10%</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {Object.entries(s.results).filter(([, r]) => r).map(([name, r]) => {
                        const isBest = name === s.final_model;
                        return (
                          <tr key={name} className={isBest ? "bg-mint/50 font-semibold" : "hover:bg-slate-50"}>
                            <td className={`px-5 py-2.5 ${name.startsWith("Baseline") ? "text-muted" : "text-canopy"}`}>
                              {name}
                              {isBest && (
                                <span className="ml-2 text-[10px] font-semibold bg-teal-dark text-white px-1.5 py-0.5 rounded">
                                  Active
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{r!.roc_auc.toFixed(3)}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{r!.avg_precision.toFixed(3)}</td>
                            <td className="px-5 py-2.5 text-right tabular-nums">{pct(r!.loss_caught_top10pct)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="px-5 py-3 bg-slate-50 border-t border-border text-xs text-muted leading-relaxed">
                &ldquo;Unseen tile&rdquo; tests on regions left out of training.
                {s.results["U-Net (spatial CNN)"] && (
                  <> U-Net uses ~2 km patches; XGBoost stays active so every pixel has exact TreeSHAP explanations.</>
                )}
              </p>
            </div>

            <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 bg-mint/40 border-b border-border">
                <h2 className="font-display font-semibold text-base text-canopy">What drives the forecast</h2>
                <p className="text-xs text-muted mt-0.5">
                  Factors that matter most across all 2020 mangrove pixels (mean |TreeSHAP|, {s.final_model}).
                </p>
              </div>
              <div className="p-5 flex-1">
                <ImportanceBars items={s.feature_importances} />
              </div>
            </div>
          </div>

          <div className="grid lg:grid-cols-3 gap-6 items-stretch">
            <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 bg-mint/40 border-b border-border">
                <h2 className="font-display font-semibold text-sm text-canopy">Why random splits mislead</h2>
                <p className="text-xs text-muted mt-0.5">
                  Nearby pixels look alike, so random splits leak answers and inflate scores.
                </p>
              </div>
              <div className="p-4 flex-1">
                <ValidationBars v={s.validation} />
              </div>
            </div>

            <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 bg-mint/40 border-b border-border">
                <h2 className="font-display font-semibold text-sm text-canopy">Are the percentages honest?</h2>
                <p className="text-xs text-muted mt-0.5 tabular-nums">
                  Dots near the line = predicted % matches real loss ({s.test_period}). Expected {fmtHa(s.calibration.expected_ha)} vs observed {fmtHa(s.calibration.observed_ha)} · Brier {s.calibration.brier}.
                </p>
              </div>
              <div className="p-4 flex-1">
                <CalibrationChart bins={s.calibration.bins} />
              </div>
            </div>

            <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 bg-mint/40 border-b border-border">
                <h2 className="font-display font-semibold text-sm text-canopy">Year-by-year stability</h2>
                <p className="text-xs text-muted mt-0.5">
                  Each period predicted from all other years; the spread sets the forecast range.
                </p>
              </div>
              <div className="p-4 flex-1">
                <BacktestChart backtests={s.backtests} />
              </div>
            </div>
          </div>
        </>
      )}

      {nat && (
        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display font-semibold text-base text-canopy flex items-center gap-2">
                <Layers className="w-4 h-4 text-teal-dark" /> Does a model work in another belt?
              </h2>
              <p className="text-xs text-muted mt-0.5">
                Held-out ROC-AUC (2018→19) when trained on one belt and tested on another (diagonal = own belt; bottom row = all others pooled).
              </p>
            </div>
          </div>
          <div className="p-5 overflow-x-auto">
            <TransferMatrix n={nat} />
          </div>
        </div>
      )}

      <DemoSection />
    </div>
  );
}

/** The original 256×256 Konkan pipeline (main.py) on synthetic maps, kept for reference. */
function DemoSection() {
  const { data: m } = useApi(demo.modelInfo);
  if (!m) return null;
  const t = m.metrics;
  return (
    <details className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
      <summary className="cursor-pointer px-5 py-3.5 bg-slate-50 hover:bg-slate-100/80 font-display font-semibold text-sm text-canopy transition-colors">
        Original Phase-0 prototype on synthetic maps (Vasai–Konkan 256×256 demo)
      </summary>
      <div className="p-5 space-y-2 text-xs text-muted leading-relaxed border-t border-border">
        <p>
          The first version trained {m.algorithm} on simulated maps. Evaluated honestly on {m.test_period}, it scores
          ROC-AUC {t.roc_auc?.toFixed(2) ?? "–"} (spatial CV {m.spatial_cv_auc.mean?.toFixed(2) ?? "–"}) — near chance because simulated change had no real pattern. Everything above replaces it with real Global Mangrove Watch data.
        </p>
        <p className="text-[11px]">Run {new Date(m.generated_at).toLocaleString()} · {m.data_source}</p>
      </div>
    </details>
  );
}
