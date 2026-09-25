"use client";

import dynamic from "next/dynamic";
import type { LiveMapProps } from "./live-map-inner";

// Leaflet must be loaded client-side only
const LiveMapInner = dynamic(() => import("./live-map-inner"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full min-h-[520px] flex items-center justify-center bg-gray-50 rounded-xl text-muted text-sm">
      Loading map…
    </div>
  ),
});

export default function LiveMap(props: LiveMapProps) {
  return <LiveMapInner {...props} />;
}
