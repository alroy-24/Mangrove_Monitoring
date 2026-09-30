"use client";

import { useEffect, useState } from "react";

/**
 * Fetch on mount, and again whenever `deps` change. `error` is set if the backend is down or
 * the data hasn't been generated. The previous data stays visible while a refetch runs.
 */
export function useApi<T>(fetcher: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetcher()
      .then((d) => { if (alive) { setData(d); setError(null); } })
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, loading };
}

export const fmtInt = (n: number) => Math.round(n).toLocaleString("en-IN");
export const fmtHa  = (ha: number) => `${fmtInt(ha)} ha`;
export const fmtPct = (x: number, digits = 1) => `${x.toFixed(digits)}%`;
/** A probability (0–1) as a percentage with sensible precision. */
export const fmtProb = (p: number) => `${(p * 100).toFixed(p < 0.01 ? 2 : 1)}%`;
/** Indian short scale for rupees: ₹12.3 Cr / ₹4.5 L. */
export function fmtInr(x: number) {
  if (Math.abs(x) >= 1e7) return `₹${(x / 1e7).toFixed(1)} Cr`;
  if (Math.abs(x) >= 1e5) return `₹${(x / 1e5).toFixed(1)} L`;
  return `₹${fmtInt(x)}`;
}
