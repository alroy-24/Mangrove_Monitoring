"use client";

import { useEffect, useState } from "react";
import type { IndexBelt, IndexTile } from "@/lib/api";

/**
 * Categorical colours follow the belt, never its rank (fixed order, validated for
 * colour-vision deficiency on adjacent pairs). Coasts get the first three slots,
 * which also pass all-pairs, for scatter plots.
 */
export const BELT_COLOR: Record<string, string> = {
  konkan: "#2a78d6",
  kachchh: "#eb6834",
  sundarbans: "#1baf7a",
  godavari_krishna: "#eda100",
  bhitarkanika: "#e87ba4",
  andaman: "#008300",
  southwest_coast: "#6250d6",
  tamil_nadu: "#e34948",
};
export const COAST_COLOR: Record<string, string> = { West: "#2a78d6", East: "#eb6834", Islands: "#1baf7a" };

export const ALL = "all";
const KEY = "mangrove.belt";

/** The selected belt, shared across pages and remembered in this browser. */
export function useBelt(defaultBelt = "konkan"): [string, (b: string) => void] {
  const [belt, setBelt] = useState(defaultBelt);
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search).get("belt");
      if (q) {
        setBelt(q);
        window.localStorage.setItem(KEY, q);
        return;
      }
      const saved = window.localStorage.getItem(KEY);
      if (saved) setBelt(saved);
    } catch { /* storage blocked */ }
  }, []);
  const set = (b: string) => {
    setBelt(b);
    try { window.localStorage.setItem(KEY, b); } catch { /* storage blocked */ }
  };
  return [belt, set];
}

/** A modelled belt: the remembered one if it exists in the index, else the first (for per-belt pages). */
export function resolveBelt(belts: IndexBelt[] | undefined, belt: string): string {
  if (!belts || !belts.length) return belt === ALL ? "konkan" : belt;
  return belts.some((b) => b.key === belt) ? belt : belts[0].key;
}

export type LatLngBounds = [[number, number], [number, number]];

export function tileBounds(t: IndexTile): LatLngBounds {
  return [[t.lat_bounds[0], t.lng_bounds[0]], [t.lat_bounds[1], t.lng_bounds[1]]];
}

/** Bounding box of a set of tiles (a belt, or everything). */
export function unionBounds(tiles: IndexTile[]): LatLngBounds | null {
  if (!tiles.length) return null;
  return [
    [Math.min(...tiles.map((t) => t.lat_bounds[0])), Math.min(...tiles.map((t) => t.lng_bounds[0]))],
    [Math.max(...tiles.map((t) => t.lat_bounds[1])), Math.max(...tiles.map((t) => t.lng_bounds[1]))],
  ];
}

export function beltTiles(belts: IndexBelt[], belt: string): (IndexTile & { belt: string })[] {
  return belts
    .filter((b) => belt === ALL || b.key === belt)
    .flatMap((b) => b.tiles.map((t) => ({ ...t, belt: b.key })));
}
