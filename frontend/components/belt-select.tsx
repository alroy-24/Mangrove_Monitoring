"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Globe2 } from "lucide-react";
import type { IndexBelt } from "@/lib/api";
import { ALL, BELT_COLOR } from "@/lib/belts";

/** Custom-styled belt dropdown; `allowAll` adds an "All India" option. Handles many belts without horizontal overflow. */
export default function BeltSelect({
  belts,
  value,
  onChange,
  allowAll = false,
}: {
  belts: IndexBelt[];
  value: string;
  onChange: (b: string) => void;
  allowAll?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const current = belts.find((b) => b.key === value);

  return (
    <div className="relative inline-block" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Mangrove belt"
        className="flex items-center gap-2.5 bg-mint/60 hover:bg-mint border border-mint-border text-canopy text-sm font-medium rounded-lg px-3.5 py-2 transition-colors min-w-[210px] justify-between"
      >
        <span className="flex items-center gap-2 truncate">
          {value === ALL || !current ? (
            <>
              <Globe2 className="w-4 h-4 text-teal-dark flex-shrink-0" />
              <span className="font-semibold">All India</span>
            </>
          ) : (
            <>
              <span
                className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                style={{ background: BELT_COLOR[current.key] }}
              />
              <span className="font-semibold truncate">{current.name}</span>
              <span className="text-xs text-muted hidden sm:inline truncate">· {current.state}</span>
            </>
          )}
        </span>
        <ChevronDown className={`w-4 h-4 text-canopy/70 flex-shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <ul
          role="listbox"
          className="absolute left-0 mt-1.5 w-72 max-h-72 overflow-y-auto bg-white border border-border rounded-xl shadow-card-hover py-1 z-40"
        >
          {allowAll && (
            <li>
              <button
                type="button"
                role="option"
                aria-selected={value === ALL}
                onClick={() => {
                  onChange(ALL);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 text-sm text-left transition-colors ${
                  value === ALL ? "bg-mint text-canopy font-semibold" : "text-foreground hover:bg-slate-50"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Globe2 className="w-4 h-4 text-teal-dark flex-shrink-0" />
                  <span>All India</span>
                </span>
                {value === ALL && <Check className="w-4 h-4 text-teal-dark flex-shrink-0" />}
              </button>
            </li>
          )}
          {belts.map((b) => {
            const active = value === b.key;
            return (
              <li key={b.key}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(b.key);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm text-left transition-colors ${
                    active ? "bg-mint text-canopy font-semibold" : "text-foreground hover:bg-slate-50"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                      style={{ background: BELT_COLOR[b.key] }}
                    />
                    <span className="min-w-0">
                      <span className="block truncate">{b.name}</span>
                      <span className="block text-[11px] font-normal text-muted truncate">{b.state}</span>
                    </span>
                  </span>
                  {active && <Check className="w-4 h-4 text-teal-dark flex-shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
