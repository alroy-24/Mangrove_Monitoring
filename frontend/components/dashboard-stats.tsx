"use client";

import { Leaf, TrendingDown, AlertTriangle, Sprout } from "lucide-react";
import StatCard from "@/components/stat-card";
import type { RealIndex } from "@/lib/api";
import { fmtHa } from "@/lib/use-api";

/** National headline numbers across every mapped belt (GMW v3, Sentinel-2 updates after 2020, the belt risk models). */
export default function DashboardStats({ index }: { index: RealIndex | null }) {
  const t = index?.totals;
  const last = index ? String(index.last_year) : "";
  const first = index ? String(index.years[0]) : "";
  const yearlyLoss = index ? index.belts.reduce((s, b) => s + (b.mean_yearly_loss_ha ?? 0), 0) : 0;
  const recentLoss = index ? index.belts.reduce((s, b) => s + (b.mean_yearly_loss_s2_ha ?? 0), 0) : 0;
  const gmwLast = index?.gmw_last_year ?? 2020;
  const fc = index?.forecast;
  const net = t ? t.area_ha[last] - t.area_ha[first] : 0;

  const aucs = index ? index.belts.map((b) => b.roc_auc).filter((x): x is number => x != null) : [];
  const aucMin = aucs.length ? Math.min(...aucs).toFixed(2) : null;
  const aucMax = aucs.length ? Math.max(...aucs).toFixed(2) : null;
  const aucText = aucMin && aucMax
    ? aucMin === aucMax
      ? `Held-out ROC-AUC ${aucMin}`
      : `Held-out ROC-AUC ${aucMin}–${aucMax}`
    : "";

  const beltLabel = index ? `${index.belts.length} ${index.belts.length === 1 ? "belt" : "belts"}` : "";

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <StatCard
        label={`Mangrove mapped (${last})`}
        value={t ? fmtHa(t.area_ha[last]) : "…"}
        sub={index ? `${beltLabel} · ${t?.n_tiles} regions · ${net >= 0 ? "+" : "−"}${fmtHa(Math.abs(net))} vs ${first}` : ""}
        icon={<Leaf className="w-4 h-4" />}
        color="green"
        highlight
      />
      <StatCard
        label="Gross loss / year"
        value={index ? fmtHa(yearlyLoss) : "…"}
        sub={recentLoss ? `GMW 2007–${gmwLast} · S2: ${fmtHa(recentLoss)}/yr` : `GMW 2007–${gmwLast} mean`}
        icon={<TrendingDown className="w-4 h-4" />}
        color="yellow"
      />
      <StatCard
        label={`High-risk ${fc ? `${fc.from_year}–${fc.to_year}` : ""}`}
        value={t ? fmtHa(t.high_risk_ha) : "…"}
        sub={aucText}
        icon={<AlertTriangle className="w-4 h-4" />}
        color="red"
      />
      <StatCard
        label="Restoration sites"
        value={t ? fmtHa(t.restoration_ha) : "…"}
        sub="Former mangrove, non-built"
        icon={<Sprout className="w-4 h-4" />}
        color="teal"
      />
    </div>
  );
}
