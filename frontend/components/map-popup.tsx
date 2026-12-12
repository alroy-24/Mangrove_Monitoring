"use client";

import { useEffect } from "react";
import type { ReactNode } from "react";
import { useMap } from "react-leaflet";

/** Re-runs Leaflet popup positioning after React paints content so autoPan never clips the top. */
export function PopupAutoFit() {
  const map = useMap();
  useEffect(() => {
    const onOpen = (e: { popup: { update: () => void } }) => {
      setTimeout(() => e.popup.update(), 30);
    };
    map.on("popupopen", onOpen);
    return () => {
      map.off("popupopen", onOpen);
    };
  }, [map]);
  return null;
}

export interface MapPopupProps {
  title: string;
  subtitle?: string;
  badge?: { label: string; className: string };
  children: ReactNode;
  footer?: ReactNode;
}

/**
 * Shared map popup shell used across both RealMap and LiveMap.
 * Uses div/span instead of <p> to avoid Leaflet's default 1.3em <p> margin.
 */
export default function MapPopup({
  title,
  subtitle,
  badge,
  children,
  footer,
}: MapPopupProps) {
  return (
    <div className="w-[250px] sm:w-[275px] font-sans text-foreground bg-white">
      <div className="px-3 py-2 pr-8 bg-canopy text-white">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="font-display font-semibold text-[13px] leading-tight text-white truncate">
            {title}
          </div>
          {badge && (
            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full flex-shrink-0 leading-none ${badge.className}`}>
              {badge.label}
            </span>
          )}
        </div>
        {subtitle && (
          <div className="text-[11px] text-emerald-200/90 tabular-nums mt-0.5 truncate leading-tight">
            {subtitle}
          </div>
        )}
      </div>

      <div className="p-3 space-y-2 text-xs leading-snug max-h-[210px] overflow-y-auto">
        {children}
      </div>

      {footer && (
        <div className="px-3 py-2 bg-slate-50 border-t border-border">
          {footer}
        </div>
      )}
    </div>
  );
}
