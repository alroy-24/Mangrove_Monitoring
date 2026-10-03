"use client";

import { useCallback } from "react";
import { live } from "@/lib/api";
import type { RiskCheckGroup } from "@/lib/api";
import { useApi } from "@/lib/use-api";

const GROUPS = [
  ["confirmed_or_verified", "Confirmed / verified"],
  ["pending", "Pending"],
  ["expired", "Expired (not seen again)"],
  ["false_alarm", "False alarm"],
] as const;

/** Do real-data alerts land where the loss model (trained on 2007–2019) expected loss? */
export default function RiskCheckCard({ refreshKey, region }: { refreshKey: number; region?: string | null }) {
  const fetcher = useCallback(() => live.riskCheck(region), [region]);
  const { data, error } = useApi(fetcher, [refreshKey, region]);
  if (error || !data) return null;
  const base = data.background.share.medium + data.background.share.high;
  const several = data.tiles.length > 1;
  return (
    <div className="card">
      <h2 className="font-semibold text-foreground">Alerts vs the risk forecast</h2>
      <p className="text-xs text-muted mb-4">
        Share of alerts falling in pixels the model rated medium or high risk, against {(base * 100).toFixed(0)}% of all
        watched mangrove{several ? ` in ${data.tiles.length} regions (each alert is compared with its own region)` : ""}.
        Lift above 1 means the model pointed to where 2026 alerts happened.
      </p>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-muted text-left">
            <th className="pb-2 font-semibold">Alerts</th>
            <th className="pb-2 font-semibold text-right">n</th>
            <th className="pb-2 font-semibold text-right">Medium/high</th>
            <th className="pb-2 font-semibold text-right">Lift</th>
          </tr>
        </thead>
        <tbody>
          {GROUPS.map(([key, label]) => {
            const g: RiskCheckGroup = data.groups[key];
            return (
              <tr key={key} className="border-b border-border last:border-0">
                <td className="py-2 text-foreground">{label}</td>
                <td className="py-2 text-right tabular-nums">{g.n}</td>
                <td className="py-2 text-right tabular-nums">{g.share_medium_or_high != null ? `${Math.round(g.share_medium_or_high * 100)}%` : "–"}</td>
                <td className="py-2 text-right tabular-nums font-semibold">{g.lift != null ? `×${g.lift.toFixed(1)}` : "–"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-xs text-muted mt-3 leading-relaxed">
        {data.note} Expired alerts (never seen again, mostly noise) are the comparison group: detector noise and the
        model both concentrate on mangrove edges, so the signal is how far confirmed alerts beat expired ones, not
        the baseline. Small counts: a first check, not a result.
      </p>
    </div>
  );
}
