"use client";

import dynamic from "next/dynamic";
import type { RealMapProps } from "./real-map-inner";

// Leaflet touches `window`, so the map is client-side only
const RealMapInner = dynamic(() => import("./real-map-inner"), {
  ssr: false,
  loading: () => (
    <div className="w-full min-h-[400px] flex items-center justify-center bg-gray-50 rounded-xl text-muted text-sm">
      Loading map…
    </div>
  ),
});

export default function RealMap(props: RealMapProps) {
  return <RealMapInner {...props} />;
}
