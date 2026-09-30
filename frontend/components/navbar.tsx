"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Leaf, Map, TrendingDown, AlertTriangle, Activity, Info, BarChart2, FlaskConical, Radar, Sprout } from "lucide-react";
import { LANGS, useLang, useT } from "@/lib/i18n";

const NAV = [
  { href: "/",          key: "nav.dashboard", icon: BarChart2 },
  { href: "/live",      key: "nav.live",      icon: Radar },
  { href: "/map",       key: "nav.map",       icon: Map },
  { href: "/changes",   key: "nav.changes",   icon: TrendingDown },
  { href: "/risk",      key: "nav.risk",      icon: AlertTriangle },
  { href: "/restore",   key: "nav.restore",   icon: Sprout },
  { href: "/analytics", key: "nav.analytics", icon: FlaskConical },
  { href: "/predict",   key: "nav.predict",   icon: Activity },
  { href: "/model",     key: "nav.model",     icon: Info },
];

function LanguageSwitch() {
  const { lang, setLang } = useLang();
  return (
    <div className="flex items-center gap-0.5 text-xs border border-border rounded-full p-0.5 bg-gray-50" role="radiogroup" aria-label="Language">
      {LANGS.map((l) => (
        <button key={l.key} role="radio" aria-checked={lang === l.key} onClick={() => setLang(l.key)}
                className={`px-2 py-1 rounded-full font-medium transition-colors ${
                  lang === l.key ? "bg-white text-foreground shadow-sm" : "text-muted hover:text-foreground"}`}>
          {l.label}
        </button>
      ))}
    </div>
  );
}

export default function Navbar() {
  const path = usePathname();
  const t = useT();
  return (
    <header className="sticky top-0 z-50 bg-white border-b border-border shadow-sm print:hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 h-16">
        <Link href="/" className="flex items-center gap-2 font-semibold text-foreground flex-shrink-0">
          <span className="bg-accent-light p-1.5 rounded-lg">
            <Leaf className="w-5 h-5 text-accent" />
          </span>
          <span className="text-base hidden sm:inline">{t("brand")}</span>
        </Link>

        <nav className="hidden lg:flex items-center gap-0.5">
          {NAV.map(({ href, key, icon: Icon }) => {
            const active = href === "/" ? path === "/" : path.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-1.5 px-2 py-2 rounded-lg text-sm font-medium transition-colors ${
                  active ? "bg-accent-light text-accent" : "text-muted hover:text-foreground hover:bg-gray-50"
                }`}
              >
                <Icon className="w-4 h-4" />
                {t(key)}
              </Link>
            );
          })}
        </nav>

        <LanguageSwitch />
      </div>

      {/* Narrow screens: scrollable icon row */}
      <div className="lg:hidden overflow-x-auto border-t border-border">
        <div className="flex px-2 py-1 gap-1">
          {NAV.map(({ href, key, icon: Icon }) => {
            const active = href === "/" ? path === "/" : path.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`flex-shrink-0 flex flex-col items-center gap-0.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                  active ? "bg-accent-light text-accent" : "text-muted"
                }`}
              >
                <Icon className="w-4 h-4" />
                {t(key)}
              </Link>
            );
          })}
        </div>
      </div>
    </header>
  );
}
