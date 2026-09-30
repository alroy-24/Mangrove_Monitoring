"use client";

import type { IndexBelt } from "@/lib/api";
import { ALL, BELT_COLOR } from "@/lib/belts";

/** Belt picker; `allowAll` adds an "All India" option. */
export default function BeltSelect({
  belts, value, onChange, allowAll = false,
}: { belts: IndexBelt[]; value: string; onChange: (b: string) => void; allowAll?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-1 bg-white border border-border rounded-xl p-1" role="radiogroup"
         aria-label="Mangrove belt">
      {allowAll && (
        <button
          role="radio" aria-checked={value === ALL}
          onClick={() => onChange(ALL)}
          className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
            value === ALL ? "bg-foreground text-white" : "text-muted hover:text-foreground"}`}
        >
          All India
        </button>
      )}
      {belts.map((b) => (
        <button
          key={b.key} role="radio" aria-checked={value === b.key}
          onClick={() => onChange(b.key)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
            value === b.key ? "bg-foreground text-white" : "text-muted hover:text-foreground"}`}
        >
          <span className="w-2 h-2 rounded-full inline-block" style={{ background: BELT_COLOR[b.key] }} />
          {b.name}
        </button>
      ))}
    </div>
  );
}
