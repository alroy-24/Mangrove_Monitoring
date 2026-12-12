"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { TrendingDown, Leaf, Satellite, ArrowDownRight, ArrowUpRight, ArrowRight, ChevronDown, Check } from "lucide-react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, PieChart, Pie, Cell,
} from "recharts";
import BeltSelect from "@/components/belt-select";
import StatCard from "@/components/stat-card";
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
  const [periodOpen, setPeriodOpen] = useState(false);
  const periodRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (periodRef.current && !periodRef.current.contains(e.target as Node)) setPeriodOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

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
      <div className="rounded-2xl bg-canopy text-white p-6 border border-canopy-light">
        <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wider mb-1">
          <TrendingDown className="w-3.5 h-3.5" /> Change Detection · 30 m
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
          Mangrove Change, {first ?? "1996"}–{last ?? "2026"}
        </h1>
        <p className="text-emerald-100/90 text-sm mt-1 max-w-2xl">
          Gross loss and gain from Global Mangrove Watch up to {gmwLast}, updated through {last ?? "2026"} with Sentinel-2 canopy loss (loss only after {gmwLast}).
        </p>
      </div>

      {index && <BeltSelect belts={index.belts} value={beltKey} onChange={setBelt} />}

      {s && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label={`Area ${last}`}
              value={fmtHa(s.gmw_area_ha[last])}
              sub={`${fmtHa(s.gmw_area_ha[first])} in ${first} · ${fmtHa(s.gmw_area_ha[String(gmwLast)])} in ${gmwLast}`}
              icon={<Leaf className="w-4 h-4" />}
              color="green"
              highlight
            />
            <StatCard
              label="Net change"
              value={`${net >= 0 ? "+" : "−"}${fmtHa(Math.abs(net))}`}
              sub={`${((net / s.gmw_area_ha[first]) * 100).toFixed(1)}% vs ${first} (loss only post-${gmwLast})`}
              icon={net >= 0 ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
              color={net >= 0 ? "green" : "red"}
            />
            <StatCard
              label={`Gross loss / yr (to ${gmwLast})`}
              value={fmtHa(meanLoss)}
              sub={`GMW ${yearly.length} steps · gain ${fmtHa(meanGain)}/yr`}
              icon={<TrendingDown className="w-4 h-4" />}
              color="yellow"
            />
            <StatCard
              label={`Loss / yr (since ${gmwLast})`}
              value={fmtHa(meanRecent)}
              sub={`Sentinel-2 · ${recent.length} yrs (complete clearing)`}
              icon={<Satellite className="w-4 h-4" />}
              color="teal"
            />
          </div>

          <div className="grid lg:grid-cols-5 gap-6 items-stretch">
            <div className="bg-white rounded-xl border border-border shadow-card p-5 lg:col-span-3 flex flex-col justify-between">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                <div>
                  <h2 className="font-display font-semibold text-base text-canopy">Loss and gain between maps</h2>
                  <p className="text-xs text-muted mt-0.5">Hectares gained or lost in each period ({first}–{last}).</p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-accent" /> Gain
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-danger" /> Loss (GMW)
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#9F1239]" /> Loss (S2)
                  </span>
                </div>
              </div>

              <ResponsiveContainer width="100%" height={270}>
                <BarChart data={chart} margin={{ top: 6, right: 8, left: 0, bottom: 0 }} barGap={2}>
                  <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="period" tick={{ fontSize: 11, fill: "#64748B" }} axisLine={{ stroke: "#CBD5E1" }} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} width={52}
                         tickFormatter={(v) => `${Math.abs(Number(v)).toLocaleString("en-IN")}`} />
                  <ReferenceLine y={0} stroke="#64748B" strokeWidth={1.2} />
                  <Tooltip
                    contentStyle={{
                      border: "1px solid #E2E8F0",
                      borderRadius: 8,
                      fontSize: 12,
                      boxShadow: "0 2px 8px rgba(0,0,0,0.06)",
                    }}
                    formatter={(v, name) => [fmtHa(Math.abs(Number(v))), name]}
                  />
                  <Bar dataKey="Gain" fill="#16A34A" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="Loss (GMW)" stackId="loss" fill="#DC2626" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="Loss (Sentinel-2)" stackId="loss" fill="#9F1239" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>

              <div className="flex flex-wrap gap-2 pt-3 mt-2 border-t border-slate-100 text-[11px] text-muted">
                <span className="bg-slate-50 border border-border px-2 py-0.5 rounded">* multi-year gap</span>
                <span className="bg-slate-50 border border-border px-2 py-0.5 rounded">† Sentinel-2 loss only</span>
                <span className="bg-slate-50 border border-border px-2 py-0.5 rounded">‡ provisional (1 dry season)</span>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-border shadow-card p-5 lg:col-span-2 flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div>
                    <h2 className="font-display font-semibold text-base text-canopy">What replaced lost mangrove</h2>
                    <p className="text-xs text-muted mt-0.5">2020 cover of areas lost in {first}–2019.</p>
                  </div>
                </div>

                {lt && lt.total_ha > 0 && (() => {
                  const pieData = [
                    { name: "Built-up land", value: lt.built_ha, color: "#64748B" },
                    { name: "Open water (erosion, ponds)", value: lt.water_ha, color: "#2a78d6" },
                    { name: "Mudflat, farmland & degraded", value: lt.other_ha, color: "#D97706" },
                  ];
                  return (
                    <div className="space-y-4">
                      <div className="relative h-[185px] flex items-center justify-center">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              data={pieData}
                              dataKey="value"
                              nameKey="name"
                              cx="50%"
                              cy="50%"
                              innerRadius={56}
                              outerRadius={78}
                              paddingAngle={2}
                              isAnimationActive={false}
                            >
                              {pieData.map((d) => (
                                <Cell key={d.name} fill={d.color} stroke="none" />
                              ))}
                            </Pie>
                            <Tooltip
                              contentStyle={{ border: "1px solid #E2E8F0", borderRadius: 8, fontSize: 12 }}
                              formatter={(v) => [fmtHa(Number(v)), "Area"]}
                            />
                          </PieChart>
                        </ResponsiveContainer>
                        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                          <span className="font-display font-bold text-lg text-canopy tabular-nums">
                            {fmtHa(lt.total_ha)}
                          </span>
                          <span className="text-[11px] text-muted">total lost</span>
                        </div>
                      </div>

                      <div className="divide-y divide-border border border-border rounded-lg overflow-hidden">
                        {pieData.map((d) => (
                          <Row key={d.name} color={d.color} label={d.name} ha={d.value} total={lt.total_ha} />
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-3 text-xs">
                <span className="text-muted">Degraded &amp; mudflat spots can be replanted.</span>
                <Link
                  href="/restore"
                  className="font-semibold text-teal-dark hover:text-canopy flex items-center gap-1 flex-shrink-0"
                >
                  Restore <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          </div>

          <SentinelCard belt={beltKey} compact />

          <div className="max-w-5xl mx-auto w-full bg-white rounded-xl border border-border shadow-card overflow-hidden">
            <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <h2 className="font-display font-semibold text-base text-canopy">Change map</h2>
                <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-danger inline-block" /> Lost
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-accent inline-block" /> Gained
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-green-300 inline-block" /> Unchanged
                  </span>
                </div>
              </div>

              <div className="relative" ref={periodRef}>
                <button
                  type="button"
                  onClick={() => setPeriodOpen((o) => !o)}
                  aria-haspopup="listbox"
                  aria-expanded={periodOpen}
                  aria-label="Change period"
                  className="flex items-center gap-2 bg-white hover:bg-mint/60 border border-mint-border text-canopy text-xs sm:text-sm font-medium rounded-lg px-3.5 py-1.5 transition-colors"
                >
                  <span className="tabular-nums">{selected.replace("_", " → ")}</span>
                  <ChevronDown className={`w-4 h-4 text-canopy/70 transition-transform ${periodOpen ? "rotate-180" : ""}`} />
                </button>
                {periodOpen && (
                  <ul
                    role="listbox"
                    className="absolute right-0 mt-1.5 w-44 max-h-64 overflow-y-auto bg-white border border-border rounded-xl shadow-card-hover py-1 z-40"
                  >
                    {[`${first}_${last}`, ...s.gmw_change.map((c) => c.period.replace("-", "_"))].map((val) => {
                      const active = selected === val;
                      return (
                        <li key={val}>
                          <button
                            type="button"
                            role="option"
                            aria-selected={active}
                            onClick={() => { setPeriod(val); setPeriodOpen(false); }}
                            className={`w-full flex items-center justify-between px-3.5 py-2 text-sm text-left tabular-nums transition-colors ${
                              active ? "bg-mint text-canopy font-semibold" : "text-foreground hover:bg-slate-50"
                            }`}
                          >
                            <span>{val.replace("_", " → ")}</span>
                            {active && <Check className="w-3.5 h-3.5 text-teal-dark" />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>

            <div className="p-3">
              <div className="relative isolate z-0 rounded-lg overflow-hidden border border-border map-overlay-boost">
                <RealMap tiles={tiles} overlay={`change_${selected}` as OverlayName} focus={focus} height={460} />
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
            <div className="max-h-[320px] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 border-b border-border text-muted text-xs uppercase tracking-wide z-10">
                  <tr>
                    <th className="text-left px-5 py-2.5 font-semibold">Region</th>
                    <th className="text-right px-3 py-2.5 font-semibold">{first}</th>
                    <th className="text-right px-3 py-2.5 font-semibold">{last}</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Lost / yr</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Gained / yr</th>
                    <th className="text-right px-3 py-2.5 font-semibold">Lost / yr (post-{gmwLast})</th>
                    <th className="text-right px-3 py-2.5 font-semibold">To built-up</th>
                    <th className="text-right px-5 py-2.5 font-semibold">To water</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {s.tiles.map((t) => {
                    const ys = t.gmw_change.filter((c) => oneYear(c.period) && isGmw(c.period));
                    const l = mean(ys.map((c) => c.loss_ha));
                    const g = mean(ys.map((c) => c.gain_ha ?? 0));
                    const r = mean(t.gmw_change.filter((c) => !isGmw(c.period) && !isProvisional(c.period)).map((c) => c.loss_ha));
                    return (
                      <tr key={t.slug} className="hover:bg-mint/30 transition-colors">
                        <td className="px-5 py-2.5 font-medium">
                          <Link href={`/map?tile=${t.slug}&layer=change`} className="text-canopy hover:text-teal-dark hover:underline">
                            {t.name}
                          </Link>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-muted">{fmtHa(t.gmw_area_ha[first])}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-foreground">{fmtHa(t.gmw_area_ha[last])}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-danger font-medium">{fmtHa(l)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-accent font-medium">{fmtHa(g)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-danger">{fmtHa(r)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-muted">{fmtHa(t.lost_to.built_ha)}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-muted">{fmtHa(t.lost_to.water_ha)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
            <div className="px-5 py-3.5 bg-mint/40 border-b border-border flex items-center justify-between gap-2">
              <h2 className="font-display font-semibold text-base text-canopy">All periods ({s.name})</h2>
              <span className="text-xs font-medium bg-white border border-mint-border text-canopy px-2.5 py-0.5 rounded-md tabular-nums">
                {s.gmw_change.length} periods
              </span>
            </div>
            <div className="max-h-[320px] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 border-b border-border text-muted text-xs uppercase tracking-wide z-10">
                  <tr>
                    <th className="text-left px-5 py-2.5 font-semibold">Period</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Loss</th>
                    <th className="text-right px-4 py-2.5 font-semibold">Gain</th>
                    <th className="text-right px-5 py-2.5 font-semibold">Net</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {s.gmw_change.map((c) => {
                    const net = c.gain_ha === null ? null : c.gain_ha - c.loss_ha;
                    return (
                      <tr key={c.period} className="hover:bg-mint/30 transition-colors">
                        <td className="px-5 py-2.5 font-medium text-foreground">
                          <span className="tabular-nums">{c.period.replace("-", " → ")} {mark(c.period)}</span>
                          {!isGmw(c.period) && (
                            <span className="ml-2 text-[11px] font-medium bg-slate-100 text-muted px-2 py-0.5 rounded">
                              Sentinel-2
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-danger font-medium">−{fmtHa(c.loss_ha)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-accent font-medium">
                          {c.gain_ha === null ? <span className="text-muted font-normal">not mapped</span> : `+${fmtHa(c.gain_ha)}`}
                        </td>
                        <td className="px-5 py-2.5 text-right tabular-nums">
                          {net === null ? (
                            <span className="text-muted">–</span>
                          ) : (
                            <span className={`inline-flex px-2 py-0.5 rounded-md text-xs font-semibold ${
                              net >= 0 ? "bg-mint text-canopy" : "bg-danger-light text-danger"
                            }`}>
                              {net >= 0 ? "+" : "−"}{fmtHa(Math.abs(net))}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
      {!s && !error && <div className="h-64 card bg-gray-50 animate-pulse" />}
    </div>
  );
}

function Row({ color, label, ha, total }: { color: string; label: string; ha: number; total: number }) {
  const pct = Math.round((ha / total) * 100);
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2 bg-slate-50/50 text-xs">
      <span className="flex items-center gap-2 font-medium text-foreground">
        <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: color }} /> {label}
      </span>
      <span className="tabular-nums text-muted font-semibold flex-shrink-0">
        {fmtHa(ha)} · {pct}%
      </span>
    </div>
  );
}
