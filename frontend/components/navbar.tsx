"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Radio,
  Layers,
  TrendingDown,
  ShieldAlert,
  Sprout,
  BarChart3,
  SlidersHorizontal,
  Cpu,
} from "lucide-react";
import { useT } from "@/lib/i18n";

const NAV = [
  { href: "/",          key: "nav.dashboard", icon: LayoutDashboard },
  { href: "/live",      key: "nav.live",      icon: Radio, isLive: true },
  { href: "/map",       key: "nav.map",       icon: Layers },
  { href: "/changes",   key: "nav.changes",   icon: TrendingDown },
  { href: "/risk",      key: "nav.risk",      icon: ShieldAlert },
  { href: "/restore",   key: "nav.restore",   icon: Sprout },
  { href: "/analytics", key: "nav.analytics", icon: BarChart3 },
  { href: "/predict",   key: "nav.predict",   icon: SlidersHorizontal },
  { href: "/model",     key: "nav.model",     icon: Cpu },
];

function MangroveLogo() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className="w-6 h-6"
      aria-hidden="true"
    >
      {/* Left & right mangrove leaves */}
      <path
        d="M12 13C12 8.5 8.8 5.5 4.5 5.5C4.5 9.8 7.5 13 12 13Z"
        fill="#6EE7B7"
      />
      <path
        d="M12 13C12 8.5 15.2 5.5 19.5 5.5C19.5 9.8 16.5 13 12 13Z"
        fill="#ECFDF5"
      />
      {/* Stem */}
      <path
        d="M12 12.5V17.5"
        stroke="#ECFDF5"
        strokeWidth="2"
        strokeLinecap="round"
      />
      {/* Coastal wave */}
      <path
        d="M4.5 18.5C6.5 17 8.5 17 10.5 18.5C12.5 20 14.5 20 16.5 18.5C17.8 17.5 18.8 17.5 19.8 18.2"
        stroke="#A7F3D0"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function Navbar() {
  const path = usePathname();
  const t = useT();

  return (
    <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-sm border-b border-border print:hidden">
      <div className="w-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 h-16">
        <Link href="/" className="flex items-center gap-2.5 flex-shrink-0 group">
          <span className="w-9 h-9 rounded-lg bg-canopy flex items-center justify-center">
            <MangroveLogo />
          </span>
          <span className="font-display font-bold text-lg tracking-tight text-canopy hidden sm:inline">
            {t("brand")}
          </span>
        </Link>

        <nav className="hidden lg:flex items-center gap-1 font-nav">
          {NAV.map(({ href, key, icon: Icon, isLive }) => {
            const active = href === "/" ? path === "/" : path.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[13.5px] font-medium transition-colors duration-150 ${
                  active
                    ? "bg-mint text-canopy ring-1 ring-mint-border font-semibold"
                    : "text-muted hover:text-canopy hover:bg-slate-50"
                }`}
              >
                <span className="relative inline-flex items-center justify-center">
                  <Icon className={`w-4 h-4 ${active ? "text-accent-hover" : ""}`} />
                  {isLive && (
                    <span
                      className="absolute w-1 h-1 rounded-full bg-danger"
                      aria-hidden="true"
                    />
                  )}
                </span>
                <span>{t(key)}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Narrow screens: scrollable icon row */}
      <div className="lg:hidden overflow-x-auto border-t border-border font-nav">
        <div className="flex px-2 py-1.5 gap-1">
          {NAV.map(({ href, key, icon: Icon, isLive }) => {
            const active = href === "/" ? path === "/" : path.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`flex-shrink-0 flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors duration-150 ${
                  active
                    ? "bg-mint text-canopy ring-1 ring-mint-border font-semibold"
                    : "text-muted hover:text-canopy"
                }`}
              >
                <span className="relative inline-flex items-center justify-center">
                  <Icon className={`w-4 h-4 ${active ? "text-accent-hover" : ""}`} />
                  {isLive && (
                    <span className="absolute w-1 h-1 rounded-full bg-danger" aria-hidden="true" />
                  )}
                </span>
                {t(key)}
              </Link>
            );
          })}
        </div>
      </div>
    </header>
  );
}
