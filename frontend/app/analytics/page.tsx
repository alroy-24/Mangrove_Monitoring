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
  { key: "carbon", label: "Carbon", icon: Leaf, description: "Carbon stock and sequestration of mapped mangrove" },
  { key: "economic", label: "Economic", icon: IndianRupee, description: "Ecosystem-service value in ₹" },
  { key: "drivers", label: "Drivers", icon: GitBranch, description: "What goes with loss, pixel by pixel and region by region" },
  { key: "downloads", label: "Downloads", icon: Download, description: "GeoTIFFs, alerts, JSON" },
] as const;

type TabKey = typeof TABS[number]["key"];

export default function AnalyticsPage() {
  const [active, setActive] = useState<TabKey>("carbon");
  const { data: index } = useApi(real.index);
  const [belt, setBelt] = useBelt();
  const current = TABS.find((t) => t.key === active)!;
  // Carbon / economic can sum every belt; drivers are per belt
  const scoped = active === "drivers" ? resolveBelt(index?.belts, belt) : (belt === ALL ? ALL : resolveBelt(index?.belts, belt));

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2 text-muted text-sm font-medium mb-1">
          <FlaskConical className="w-4 h-4" /> Analytics
        </div>
        <h1 className="text-2xl font-bold text-foreground">Data & Analytics</h1>
        <p className="text-muted text-sm mt-1">
          Carbon and ecosystem value of the mapped mangrove, what goes with loss, and data downloads.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            onClick={() => setActive(key)}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-semibold transition-all ${
              active === key ? "bg-accent-light text-accent border-accent shadow-sm" : "bg-white border-border text-muted hover:text-foreground"
            }`}
          >
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-sm text-muted">
          <current.icon className="w-4 h-4" /> {current.description}
        </span>
        {index && active !== "downloads" && (
          <BeltSelect belts={index.belts} value={scoped} onChange={setBelt} allowAll={active !== "drivers"} />
        )}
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
