"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { TrendingDown } from "lucide-react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine,
} from "recharts";
import BeltSelect from "@/components/belt-select";
import RealMap from "@/components/real-map";
import SentinelCard from "@/components/sentinel-card";
import { real } from "@/lib/api";
import type { OverlayName } from "@/lib/api";
import { beltTiles, resolveBelt, unionBounds, useBelt } from "@/lib/belts";
import { useApi, fmtHa } from "@/lib/use-api";

const oneYear = (period: string) => Number(period.slice(5)) - Number(period.slice(0, 4)) === 1;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : 0);

export default function ChangesPage() {
  const { data: index, error } = useApi(real.index);
  const [belt, setBelt] = useBelt();
  const beltKey = resolveBelt(index?.belts, belt);
  const { data: s } = useApi(() => real.belt(beltKey), [beltKey]);
  const [period, setPeriod] = useState<string | null>(null);

  const tiles = useMemo(() => (index ? beltTiles(index.belts, beltKey) : []), [index, beltKey]);
  const focus = useMemo(() => unionBounds(tiles), [tiles]);

  if (error) return <p className="text-muted text-sm">Real-data outputs not available — run python -m historical.run.</p>;

  const years = s ? Object.keys(s.gmw_area_ha) : [];
  const first = years[0], last = years[years.length - 1];
  const gmwLast = index?.gmw_last_year ?? 2020;
  // Up to 2020: GMW v3 maps (loss and gain). After: GMW 2020 minus Sentinel-2-observed loss (gain not mapped).
  const isGmw = (period: string) => Number(period.slice(5)) <= gmwLast;
  const isProvisional = (period: string) => s?.year_sources?.[period.slice(5)]?.includes("provisional") ?? false;
  const mark = (period: string) => (isGmw(period) ? (oneYear(period) ? "" : "*") : isProvisional(period) ? "‡" : "†");
  const chart = s ? s.gmw_change.map((c) => ({
    period: c.period.replace("-", "→") + mark(c.period),
    Gain: isGmw(c.period) ? c.gain_ha : null,
    "Loss (GMW)": isGmw(c.period) ? -c.loss_ha : null,
    "Loss (Sentinel-2)": isGmw(c.period) ? null : -c.loss_ha,
  })) : [];
  const yearly = s ? s.gmw_change.filter((c) => oneYear(c.period) && isGmw(c.period)) : [];
  const recent = s ? s.gmw_change.filter((c) => !isGmw(c.period) && !isProvisional(c.period)) : [];
  const meanLoss = mean(yearly.map((c) => c.loss_ha));
  const meanGain = mean(yearly.map((c) => c.gain_ha ?? 0));
  const meanRecent = mean(recent.map((c) => c.loss_ha));
  const net = s ? s.gmw_area_ha[last] - s.gmw_area_ha[first] : 0;
  const lt = s?.lost_to;
  const selected = period ?? (years.length ? `${first}_${last}` : "");

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2 text-accent text-sm font-medium mb-1">
          <TrendingDown className="w-4 h-4" /> Change Detection
        </div>
        <h1 className="text-2xl font-bold text-foreground">Mangrove Change, {first ?? "1996"}–{last ?? "2026"}</h1>
        <p className="text-muted text-sm mt-1 max-w-3xl">
          Gross loss and gain between consecutive Global Mangrove Watch maps at 30 m up to {gmwLast}. Net change hides the
          turnover underneath: mangrove is lost and regained every year. From {gmwLast + 1}, the {gmwLast} map is updated
          with loss seen by Sentinel-2 (two bare dry seasons running; the last year is provisional). Sentinel-2 cannot
          tell new mangrove from other vegetation, so gains after {gmwLast} are not mapped and those years only show loss.
        </p>
      </div>

      {index && <BeltSelect belts={index.belts} value={beltKey} onChange={setBelt} />}

      {s && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <Tile label={`Area ${last}`} value={fmtHa(s.gmw_area_ha[last])}
                  sub={`${fmtHa(s.gmw_area_ha[first])} in ${first}; ${fmtHa(s.gmw_area_ha[String(gmwLast)])} in ${gmwLast}`} />
            <Tile label="Net change" value={`${net >= 0 ? "+" : "−"}${fmtHa(Math.abs(net))}`}
                  sub={`${((net / s.gmw_area_ha[first]) * 100).toFixed(1)}% since ${first} (no gains counted after ${gmwLast})`}
                  tone={net >= 0 ? "text-accent" : "text-danger"} />
            <Tile label={`Gross loss / year, to ${gmwLast}`} value={fmtHa(meanLoss)}
                  sub={`GMW, ${yearly.length} one-year steps; gain ${fmtHa(meanGain)} / yr`} tone="text-danger" />
            <Tile label={`Loss / year since ${gmwLast}`} value={fmtHa(meanRecent)}
                  sub={`Sentinel-2, ${recent.length} confirmed years; complete canopy removal only`} tone="text-danger" />
          </div>

          <div className="grid lg:grid-cols-5 gap-6">
            <div className="card lg:col-span-3">
              <h2 className="section-title mb-1">Loss and gain between maps</h2>
              <p className="text-xs text-muted mb-4">
                Hectares. * multi-year gaps between GMW maps (1996→2007, 2010→2015). † Sentinel-2-observed loss on the
                {" "}{gmwLast} map (a stricter test than GMW&apos;s, so lower; gain not mapped). ‡ provisional, one dry season.
              </p>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
                  <CartesianGrid stroke="#EEF2F6" vertical={false} />
                  <XAxis dataKey="period" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={{ stroke: "#E2E8F0" }} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} width={56}
                         tickFormatter={(v) => `${Math.abs(Number(v)).toLocaleString("en-IN")}`} />
                  <ReferenceLine y={0} stroke="#94A3B8" />
                  <Tooltip contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }}
                           formatter={(v, name) => [fmtHa(Math.abs(Number(v))), name]} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="Gain" fill="#16A34A" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="Loss (GMW)" stackId="loss" fill="#DC2626" radius={[0, 0, 4, 4]} isAnimationActive={false} />
                  <Bar dataKey="Loss (Sentinel-2)" stackId="loss" fill="#9F1239" radius={[0, 0, 4, 4]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="card lg:col-span-2">
              <h2 className="section-title mb-1">What replaced lost mangrove</h2>
              <p className="text-xs text-muted mb-4">
                Pixels mangrove in any GMW map 1996–2019 but not in 2020, by their 2020 cover.
              </p>
              {lt && lt.total_ha > 0 && (
                <>
                  <div className="flex rounded-md overflow-hidden h-4 gap-0.5 bg-gray-100 mb-3">
                    <div style={{ width: `${(lt.built_ha / lt.total_ha) * 100}%`, background: "#64748B" }} />
                    <div style={{ width: `${(lt.water_ha / lt.total_ha) * 100}%`, background: "#2a78d6" }} />
                    <div style={{ width: `${(lt.other_ha / lt.total_ha) * 100}%`, background: "#eda100" }} />
                  </div>
                  <dl className="space-y-2 text-sm">
                    <Row color="#64748B" label="Built-up land (GHSL 2020)" ha={lt.built_ha} total={lt.total_ha} />
                    <Row color="#2a78d6" label="Open water most of 2010–19 (erosion, ponds)" ha={lt.water_ha} total={lt.total_ha} />
                    <Row color="#eda100" label="Other: mudflat, ponds, farmland, degraded" ha={lt.other_ha} total={lt.total_ha} />
                  </dl>
                  <p className="text-xs text-muted mt-3">
                    {fmtHa(lt.total_ha)} in total. The &ldquo;other&rdquo; class is where restoration candidates come from (see Restore).
                  </p>
                </>
              )}
            </div>
          </div>

          <SentinelCard belt={beltKey} compact />

          <div className="card p-3">
            <div className="flex flex-wrap items-center justify-between gap-3 px-2 pb-3">
              <h2 className="font-semibold text-foreground">Change map</h2>
              <select className="btn-outline py-1.5" value={selected} onChange={(e) => setPeriod(e.target.value)} aria-label="Change period">
                <option value={`${first}_${last}`}>{first} → {last}</option>
                {s.gmw_change.map((c) => (
                  <option key={c.period} value={c.period.replace("-", "_")}>{c.period.replace("-", " → ")}</option>
                ))}
              </select>
            </div>
            <RealMap tiles={tiles} overlay={`change_${selected}` as OverlayName} focus={focus} height={440} />
            <div className="flex gap-4 text-xs text-muted mt-3 px-2">
              <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-red-600 inline-block" /> Lost</span>
              <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-green-600 inline-block" /> Gained</span>
              <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-green-300 inline-block" /> Unchanged mangrove</span>
            </div>
          </div>

          <div className="card overflow-x-auto">
            <h2 className="section-title mb-4">By region</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-muted">
                  <th className="text-left pb-2 font-semibold">Region</th>
                  <th className="text-right pb-2 font-semibold">{first}</th>
                  <th className="text-right pb-2 font-semibold">{last}</th>
                  <th className="text-right pb-2 font-semibold">Lost / yr</th>
                  <th className="text-right pb-2 font-semibold">Gained / yr</th>
                  <th className="text-right pb-2 font-semibold">Lost / yr since {gmwLast}</th>
                  <th className="text-right pb-2 font-semibold">To built-up</th>
                  <th className="text-right pb-2 font-semibold">To water</th>
                </tr>
              </thead>
              <tbody>
                {s.tiles.map((t) => {
                  const ys = t.gmw_change.filter((c) => oneYear(c.period) && isGmw(c.period));
                  const l = mean(ys.map((c) => c.loss_ha));
                  const g = mean(ys.map((c) => c.gain_ha ?? 0));
                  const r = mean(t.gmw_change.filter((c) => !isGmw(c.period) && !isProvisional(c.period)).map((c) => c.loss_ha));
                  return (
                    <tr key={t.slug} className="border-b border-border last:border-0">
                      <td className="py-2"><Link href={`/map?tile=${t.slug}&layer=change`} className="text-foreground hover:text-accent hover:underline">{t.name}</Link></td>
                      <td className="py-2 text-right tabular-nums">{fmtHa(t.gmw_area_ha[first])}</td>
                      <td className="py-2 text-right tabular-nums">{fmtHa(t.gmw_area_ha[last])}</td>
                      <td className="py-2 text-right tabular-nums text-danger">{fmtHa(l)}</td>
                      <td className="py-2 text-right tabular-nums text-accent">{fmtHa(g)}</td>
                      <td className="py-2 text-right tabular-nums text-danger">{fmtHa(r)}</td>
                      <td className="py-2 text-right tabular-nums">{fmtHa(t.lost_to.built_ha)}</td>
                      <td className="py-2 text-right tabular-nums">{fmtHa(t.lost_to.water_ha)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="card overflow-x-auto">
            <h2 className="section-title mb-4">All periods ({s.name})</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-muted">
                  <th className="text-left pb-2 font-semibold">Period</th>
                  <th className="text-right pb-2 font-semibold">Loss</th>
                  <th className="text-right pb-2 font-semibold">Gain</th>
                  <th className="text-right pb-2 font-semibold">Net</th>
                </tr>
              </thead>
              <tbody>
                {s.gmw_change.map((c) => {
                  const net = c.gain_ha === null ? null : c.gain_ha - c.loss_ha;
                  return (
                    <tr key={c.period} className="border-b border-border last:border-0">
                      <td className="py-2 text-foreground">
                        {c.period.replace("-", " → ")} {mark(c.period)}
                        {!isGmw(c.period) && <span className="text-xs text-muted"> Sentinel-2</span>}
                      </td>
                      <td className="py-2 text-right tabular-nums text-danger">−{fmtHa(c.loss_ha)}</td>
                      <td className="py-2 text-right tabular-nums text-accent">
                        {c.gain_ha === null ? <span className="text-muted">not mapped</span> : `+${fmtHa(c.gain_ha)}`}
                      </td>
                      <td className={`py-2 text-right tabular-nums ${net === null ? "text-muted" : net >= 0 ? "text-accent" : "text-danger"}`}>
                        {net === null ? "–" : `${net >= 0 ? "+" : "−"}${fmtHa(Math.abs(net))}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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

function Row({ color, label, ha, total }: { color: string; label: string; ha: number; total: number }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="flex items-center gap-2 text-muted">
        <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ background: color }} /> {label}
      </dt>
      <dd className="tabular-nums text-foreground font-medium">{fmtHa(ha)} · {((ha / total) * 100).toFixed(0)}%</dd>
    </div>
  );
}
