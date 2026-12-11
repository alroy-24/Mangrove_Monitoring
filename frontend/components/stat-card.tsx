import { ReactNode } from "react";

interface StatCardProps {
  label: string;
  value: string | number;
  sub?: string;
  icon?: ReactNode;
  color?: "green" | "teal" | "yellow" | "red" | "blue" | "default";
  highlight?: boolean;
}

const iconStyles = {
  green:   "bg-canopy/10 text-canopy",
  teal:    "bg-teal-light text-teal-dark",
  yellow:  "bg-warning-light text-warning",
  red:     "bg-danger-light text-danger",
  blue:    "bg-blue-50 text-blue-600",
  default: "bg-slate-100 text-muted",
};

const borderStyles = {
  green:   "border-t-canopy",
  teal:    "border-t-teal",
  yellow:  "border-t-warning",
  red:     "border-t-danger",
  blue:    "border-t-blue-600",
  default: "border-t-slate-300",
};

export default function StatCard({
  label,
  value,
  sub,
  icon,
  color = "default",
  highlight = false,
}: StatCardProps) {
  return (
    <div
      className={`rounded-xl border border-t-4 shadow-card p-5 flex flex-col justify-between gap-3 ${
        borderStyles[color]
      } ${
        highlight
          ? "bg-mint border-mint-border"
          : "bg-white border-border"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="label">{label}</span>
        {icon && (
          <span className={`p-1.5 rounded-lg flex-shrink-0 ${iconStyles[color]}`}>
            {icon}
          </span>
        )}
      </div>
      <div>
        <p
          className={`font-display text-2xl sm:text-3xl font-bold tracking-tight tabular-nums ${
            highlight ? "text-canopy" : "text-foreground"
          }`}
        >
          {value}
        </p>
        {sub && (
          <p className="text-xs text-muted mt-1 leading-snug">{sub}</p>
        )}
      </div>
    </div>
  );
}
