"use client";

import type { Driver } from "@/lib/api";

/** Format a feature value in its own units. */
export function fmtFeature(key: string, v: number): string {
  if (key.endsWith("_m")) return v >= 1000 ? `${(v / 1000).toFixed(1)} km` : `${Math.round(v)} m`;
  if (key === "years_mangrove") return `${v.toFixed(v % 1 ? 1 : 0)} maps`;
  return `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
}

/**
 * TreeSHAP contributions as diverging bars around zero: red raises the odds of loss,
 * green lowers them. Values are printed, so the list is also the table view.
 */
export default function DriverBars({ drivers, limit = 10 }: { drivers: Driver[]; limit?: number }) {
  const rows = drivers.slice(0, limit);
  const max = Math.max(0.05, ...rows.map((d) => Math.abs(d.contrib)));
  return (
    <div className="space-y-1.5" role="table" aria-label="Contribution of each feature to the risk">
      {rows.map((d) => {
        const w = (Math.abs(d.contrib) / max) * 50;
        const up = d.contrib > 0;
        return (
          <div key={d.key} role="row" className="grid grid-cols-[minmax(0,12rem)_1fr_4.5rem] items-center gap-3 text-sm">
            <span role="cell" className="text-foreground leading-tight">
              {d.feature}
              {d.value != null && <span className="block text-muted text-xs">{fmtFeature(d.key, d.value)}</span>}
            </span>
            <span role="cell" className="relative h-3" aria-hidden>
              <span className="absolute left-1/2 top-0 bottom-0 w-px bg-border" />
              <span
                className="absolute top-0 bottom-0 rounded-sm"
                style={{
                  left: up ? "50%" : `${50 - w}%`, width: `${w}%`,
                  background: up ? "#DC2626" : "#16A34A", opacity: 0.85,
                }}
              />
            </span>
            <span role="cell" className={`text-right tabular-nums text-xs font-semibold ${up ? "text-danger" : "text-accent"}`}>
              {up ? "▲" : "▼"} ×{d.odds_factor.toFixed(2)}
            </span>
          </div>
        );
      })}
      <p className="text-xs text-muted pt-1">
        ×N: how many times this feature multiplies the odds of loss (TreeSHAP, relative to the average pixel).
      </p>
    </div>
  );
}
