import type { AlertStatus } from "@/lib/api";

export const STATUS_META: Record<AlertStatus, { label: string; color: string; badge: string }> = {
  pending:     { label: "Pending",     color: "#D97706", badge: "bg-warning-light text-warning" },
  confirmed:   { label: "Confirmed",   color: "#DC2626", badge: "bg-danger-light text-danger" },
  verified:    { label: "Verified",    color: "#16A34A", badge: "bg-mint text-canopy border border-mint-border" },
  false_alarm: { label: "False alarm", color: "#64748B", badge: "bg-gray-100 text-muted" },
  expired:     { label: "Expired",     color: "#CBD5E1", badge: "bg-gray-50 text-muted" },
};

// Real-data alerts are fractions of a hectare; simulated ones are ~85 ha pixels
export function fmtArea(ha: number) {
  return ha < 10 ? ha.toFixed(2) : Math.round(ha).toLocaleString("en-IN");
}

export function fmtDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
