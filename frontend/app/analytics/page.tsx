"use client";

import { useState } from "react";
import { FlaskConical, Leaf, IndianRupee, GitBranch, Download } from "lucide-react";
import dynamic from "next/dynamic";
import BeltSelect from "@/components/belt-select";
import { real } from "@/lib/api";
import { ALL, resolveBelt, useBelt } from "@/lib/belts";
import { useApi } from "@/lib/use-api";

const CarbonTab   = dynamic(() => import("@/components/analytics/carbon-tab"),   { ssr: false });
const EconomicTab = dynamic(() => import("@/components/analytics/economic-tab"), { ssr: false });
const DriversTab  = dynamic(() => import("@/components/analytics/drivers-tab"),  { ssr: false });
const DownloadTab = dynamic(() => import("@/components/analytics/download-tab"), { ssr: false });

const TABS = [
  { key: "carbon", label: "Carbon", icon: Leaf, description: "Carbon stock, annual sequestration & market value" },
  { key: "economic", label: "Economic", icon: IndianRupee, description: "Ecosystem-service valuation in ₹ Cr/yr" },
  { key: "drivers", label: "Drivers", icon: GitBranch, description: "Feature deciles & cross-region loss correlations" },
  { key: "downloads", label: "Downloads", icon: Download, description: "30 m GeoTIFFs, live alerts & JSON summaries" },
] as const;

type TabKey = typeof TABS[number]["key"];

export default function AnalyticsPage() {
  const [active, setActive] = useState<TabKey>("carbon");
  const { data: index } = useApi(real.index);
  const [belt, setBelt] = useBelt();
  const current = TABS.find((t) => t.key === active)!;
  const scoped = active === "drivers" ? resolveBelt(index?.belts, belt) : (belt === ALL ? ALL : resolveBelt(index?.belts, belt));

  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-canopy text-white p-6 border border-canopy-light">
        <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wider mb-1">
          <FlaskConical className="w-3.5 h-3.5" /> Data &amp; Analytics
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
          Carbon, Value &amp; Loss Drivers
        </h1>
        <p className="text-emerald-100/90 text-sm mt-1 max-w-2xl">
          Quantify blue-carbon storage, ecosystem value in ₹, spatial drivers of mangrove loss, and export raw datasets.
        </p>
      </div>

      <div className="bg-white rounded-xl border border-border shadow-card p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 bg-slate-50 border border-border rounded-lg p-1" role="tablist">
          {TABS.map(({ key, label, icon: Icon }) => {
            const isActive = active === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActive(key)}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-teal-dark text-white"
                    : "text-muted hover:text-canopy hover:bg-white"
                }`}
              >
                <Icon className="w-4 h-4" /> {label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-muted hidden md:inline">{current.description}</span>
          {index && active !== "downloads" && (
            <BeltSelect belts={index.belts} value={scoped} onChange={setBelt} allowAll={active !== "drivers"} />
          )}
        </div>
      </div>

      <div>
        {active === "carbon"    && <CarbonTab belt={scoped} />}
        {active === "economic"  && <EconomicTab belt={scoped} />}
        {active === "drivers"   && <DriversTab belt={scoped} />}
        {active === "downloads" && <DownloadTab />}
      </div>
    </div>
  );
}
