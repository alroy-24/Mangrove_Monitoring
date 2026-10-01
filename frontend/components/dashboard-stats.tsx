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

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      <StatCard
        label={`Mangrove mapped, ${last}`}
        value={t ? fmtHa(t.area_ha[last]) : "…"}
        sub={index ? `${index.belts.length} belts · ${t?.n_tiles} regions · net ${net >= 0 ? "+" : "−"}${fmtHa(Math.abs(net))} since ${first}` : ""}
        icon={<Leaf className="w-4 h-4" />}
        color="green"
      />
      <StatCard
        label="Gross loss per year"
        value={index ? fmtHa(yearlyLoss) : "…"}
        sub={recentLoss ? `GMW one-year steps 2007–${gmwLast}; Sentinel-2 since ${gmwLast}: ${fmtHa(recentLoss)} / yr (canopy removal only)`
                         : `mean of the one-year GMW steps, 2007–${gmwLast}`}
        icon={<TrendingDown className="w-4 h-4" />}
        color="yellow"
      />
      <StatCard
        label={`High-risk mangrove ${fc ? `${fc.from_year}→${fc.to_year}` : ""}`}
        value={t ? fmtHa(t.high_risk_ha) : "…"}
        sub={aucs.length ? `models score ROC-AUC ${Math.min(...aucs).toFixed(2)}–${Math.max(...aucs).toFixed(2)} on a held-out year` : ""}
        icon={<AlertTriangle className="w-4 h-4" />}
        color="red"
      />
      <StatCard
        label="Restoration candidates"
        value={t ? fmtHa(t.restoration_ha) : "…"}
        sub="former mangrove, not built over or open water"
        icon={<Sprout className="w-4 h-4" />}
        color="blue"
      />
    </div>
  );
}
