"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Radar, Play, Pause, RotateCcw, Satellite, CloudRain, CircleCheck, CircleX, Bell } from "lucide-react";
import LiveMap from "@/components/live-map";
import AlertDetail from "@/components/alert-detail";
import RiskCheckCard from "@/components/risk-check-card";
import { live } from "@/lib/api";
import type {
  LiveAlert, LiveMode, LiveRegion, LiveRegionState, LiveScene, LiveStatus, TelegramStatus, WatchZone, ZoneBounds,
} from "@/lib/api";
import { STATUS_META, fmtArea, fmtDate } from "@/components/live-alert-style";
import { LANGS, useLang, useT } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n";

function fmtTime(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

const SPEEDS = [
  { label: "Fast", seconds: 1 },
  { label: "Normal", seconds: 3 },
  { label: "Slow", seconds: 6 },
];

type Connection = "connecting" | "live" | "reconnecting";

const REGION_DOT: Record<LiveRegionState, string> = {
  up_to_date: "bg-accent", backfill: "bg-warning", preparing: "bg-warning animate-pulse",
  waiting: "bg-gray-300", error: "bg-danger",
};

export default function LivePage() {
  const t = useT();
  const { lang } = useLang();
  const [status, setStatus]         = useState<LiveStatus | null>(null);
  const [alerts, setAlerts]         = useState<Record<number, LiveAlert>>({});
  const [scenes, setScenes]         = useState<LiveScene[]>([]);
  const [conn, setConn]             = useState<Connection>("connecting");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [speed, setSpeed]           = useState(3);
  const [error, setError]           = useState<string | null>(null);
  const [zones, setZones]           = useState<WatchZone[]>([]);
  const [telegram, setTelegram]     = useState<TelegramStatus | null>(null);
  const [drawMode, setDrawMode]     = useState(false);
  const [region, setRegion]         = useState<string | null>(null);   // null = all tracked regions
  const regionRef = useRef<string | null>(null);
  regionRef.current = region;

  // Full state reload — runs on mount and every time the stream (re)connects,
  // so nothing is missed while the connection was down.
  const resync = useCallback(async () => {
    try {
      const [st, al, sc, zs, tg] = await Promise.all([
        live.status(), live.alerts(), live.scenes(12, regionRef.current), live.zones(), live.telegram(),
      ]);
      setStatus(st);
      setAlerts(Object.fromEntries(al.alerts.map(a => [a.id, a])));
      setScenes(sc.scenes);
      setZones(zs.zones);
      setTelegram(tg);
      setError(null);
    } catch {
      setError("Cannot reach the backend — is it running?");
    }
  }, []);

  useEffect(() => {
    resync();
    const es = new EventSource(live.streamUrl);
    es.onopen  = () => { setConn("live"); resync(); };
    es.onerror = () => setConn("reconnecting");
    es.addEventListener("status", e => setStatus(JSON.parse((e as MessageEvent).data)));
    es.addEventListener("alert", e => {
      const a: LiveAlert = JSON.parse((e as MessageEvent).data);
      setAlerts(prev => ({ ...prev, [a.id]: a }));
    });
    es.addEventListener("scene", e => {
      const { scene, status: st } = JSON.parse((e as MessageEvent).data);
      setStatus(st);
      if (!regionRef.current || scene.region === regionRef.current) setScenes(prev => [scene, ...prev].slice(0, 12));
    });
    es.addEventListener("zones", e => setZones(JSON.parse((e as MessageEvent).data)));
    es.addEventListener("telegram", e => setTelegram(JSON.parse((e as MessageEvent).data)));
    es.addEventListener("reset", e => {
      setStatus(JSON.parse((e as MessageEvent).data));
      setAlerts({});
      setScenes([]);
      setSelectedId(null);
    });
    return () => es.close();
  }, [resync]);

  // Pass log for the chosen region
  useEffect(() => {
    live.scenes(12, region).then(r => setScenes(r.scenes)).catch(() => {});
  }, [region]);

  const regions = useMemo(() => (status?.mode === "earth_engine" ? status.regions ?? [] : []), [status]);
  const multi = regions.length > 1;
  const current: LiveRegion | null = regions.find(r => r.slug === region) ?? null;
  useEffect(() => {   // the chosen region is no longer tracked (or the data source changed)
    if (region && status && !regions.some(r => r.slug === region)) setRegion(null);
  }, [region, regions, status]);
  const regionName = useMemo(
    () => Object.fromEntries(regions.map(r => [r.slug, r.name])) as Record<string, string>, [regions]);

  const alertList = useMemo(
    () => Object.values(alerts)
      .filter(a => !region || a.region === region)
      .sort((a, b) => b.last_seen.localeCompare(a.last_seen) || b.id - a.id),
    [alerts, region],
  );
  const feed = alertList.filter(a => a.status !== "expired").slice(0, 40);

  async function control(action: "start" | "pause" | "reset", mode?: LiveMode) {
    try {
      const st = action === "start" ? await live.start(speed)
               : action === "pause" ? await live.pause()
               : await live.reset(mode);
      setStatus(st);
      if (action === "reset") { setAlerts({}); setScenes([]); setSelectedId(null); }
    } catch {
      setError(`Could not ${action} the monitor.`);
    }
  }

  async function zoneDrawn(b: ZoneBounds) {
    setDrawMode(false);
    const name = window.prompt(t("live.zone_name"), `Zone ${zones.length + 1}`)?.trim();
    if (!name) return;
    try {
      await live.createZone(name, b, lang);    // the list updates via the "zones" stream event
    } catch {
      setError("Could not create the watch zone.");
    }
  }

  async function zoneAction(action: "test" | "delete", z: WatchZone) {
    if (action === "delete" && !window.confirm(`Delete watch zone "${z.name}"?`)) return;
    try {
      if (action === "test") await live.testZone(z.id);
      else await live.deleteZone(z.id);
    } catch {
      setError(action === "test" ? "Test message failed — is the zone linked?" : "Could not delete the zone.");
    }
  }

  function switchMode(mode: LiveMode) {
    if (mode === status?.mode) return;
    if (status?.mode === "simulation" && alertList.length &&
        !window.confirm("Switching the data source clears the simulated alerts. Continue?")) return;
    control("reset", mode);   // real-data alerts are kept and resume when you switch back
  }

  async function review(id: number, verdict: "verified" | "false_alarm", note?: string) {
    try {
      const a = await live.review(id, verdict, note);
      setAlerts(prev => ({ ...prev, [a.id]: a }));
    } catch {
      setError("Review failed — the alert may already have been reviewed.");
    }
  }

  // Figures for the chosen region, or for everything tracked
  const view = current ?? status;
  const counts = current?.counts ?? status?.counts;
  const progress = view ? (view.passes_processed / Math.max(1, view.passes_total)) * 100 : 0;
  const selected = selectedId != null ? alerts[selectedId] ?? null : null;
  const reviewKey = status ? status.counts.confirmed + status.counts.verified + status.counts.false_alarm : 0;
  const ev = status?.evaluation;
  const info = current ?? status?.region;
  const isReal = status?.mode === "earth_engine";
  const shownError = error ?? (status?.last_error ? `Monitor stopped: ${status.last_error}` : null);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-accent text-sm font-medium mb-1">
            <Radar className="w-4 h-4" /> {t("live.kicker")}
          </div>
          <h1 className="text-2xl font-bold text-foreground">{t("live.title")}</h1>
          <p className="text-muted text-sm mt-1 max-w-2xl">{t("live.desc")}</p>
        </div>
        <div className="flex items-center gap-2">
          {isReal ? (
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-accent-light text-accent">
              {t("live.badge_real")}
            </span>
          ) : (
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-warning-light text-warning">
              {t("live.badge_sim")}
            </span>
          )}
          <ConnectionBadge conn={conn} />
        </div>
      </div>

      {shownError && <div className="card border-danger/30 bg-red-50 text-danger text-sm py-3">{shownError}</div>}

      {/* Controls + clock */}
      <div className="card flex flex-wrap items-center gap-6">
        <div className="flex items-center gap-2">
          {status?.running ? (
            <button className="btn-outline flex items-center gap-1.5" onClick={() => control("pause")}>
              <Pause className="w-4 h-4" /> {t("live.pause")}
            </button>
          ) : (
            <button className="btn-primary flex items-center gap-1.5 disabled:opacity-50"
                    disabled={!status || status.finished || status.preparing} onClick={() => control("start")}>
              <Play className="w-4 h-4" /> {status?.passes_processed ? t("live.resume") : t("live.start")}
            </button>
          )}
          <button
            className="btn-outline flex items-center gap-1.5"
            onClick={() => {
              if (isReal && !window.confirm(
                "Reset deletes all real-data alerts in every region (including field reviews) and re-downloads 120 days of passes for each region. Continue?")) return;
              control("reset");
            }}
          >
            <RotateCcw className="w-4 h-4" /> {t("live.reset")}
          </button>
          <select
            className="btn-outline py-2" value={status?.mode ?? "simulation"} disabled={status?.running}
            onChange={e => switchMode(e.target.value as LiveMode)} aria-label="Data source"
          >
            <option value="simulation">{t("live.source_sim")}</option>
            <option value="earth_engine" disabled={!status?.available_modes.includes("earth_engine")}>
              {t("live.source_real")}{status?.available_modes.includes("earth_engine") ? "" : " — set EE_PROJECT"}
            </option>
          </select>
          {!isReal && (
            <select
              className="btn-outline py-2" value={speed} disabled={status?.running}
              onChange={e => setSpeed(Number(e.target.value))} aria-label="Seconds per satellite pass"
            >
              {SPEEDS.map(s => <option key={s.seconds} value={s.seconds}>{s.label} ({s.seconds}s / pass)</option>)}
            </select>
          )}
        </div>

        <div className="flex-1 min-w-[220px]">
          <div className="flex justify-between text-xs text-muted mb-1">
            <span>
              {isReal ? t("live.latest_pass") : t("live.sim_date")}:{" "}
              <b className="text-foreground">{fmtDate(view?.data_date ?? null)}</b>
            </span>
            <span>{view?.passes_processed ?? 0} / {view?.passes_total ?? 0} {t("live.passes")}</span>
          </div>
          <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
            <div className="h-full bg-accent transition-all duration-500" style={{ width: `${progress}%` }} />
          </div>
          <p className="text-xs text-muted mt-1">
            {status?.preparing_region ? `Connecting to Earth Engine and setting up ${status.preparing_region}…`
              : status?.caught_up ? `Up to date · checked ${fmtTime(status.last_checked)} · next check in ${status.poll_hours} h`
              : isReal && status?.running ? "Downloading and processing past passes to build the baseline…"
              : ""}
            {isReal && status?.saved_at && ` · state saved ${fmtTime(status.saved_at)}`}
          </p>
        </div>

        <div className="flex gap-5 text-xs">
          {(["Sentinel-2", "Sentinel-1"] as const).map(s => (
            <div key={s}>
              <p className="label">{s === "Sentinel-2" ? t("live.next_optical") : t("live.next_radar")}</p>
              <p className="font-semibold text-foreground mt-0.5">{fmtDate(view?.next_pass[s] ?? null)}</p>
              <p className="text-muted">{view?.baseline_ready[s] ? t("live.baseline_ready") : t("live.baseline_building")}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Region selector (real data, several regions) */}
      {multi && (
        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={t("live.regions")}>
          <RegionChip active={region === null} onClick={() => setRegion(null)}
                      label={`${t("live.all_regions")} (${regions.length})`} />
          {regions.map(r => (
            <RegionChip key={r.slug} active={region === r.slug} onClick={() => setRegion(r.slug)}
                        label={r.name} sub={r.state} dot={REGION_DOT[r.status]}
                        title={`${t(`rstate.${r.status}`)}${r.error ? `: ${r.error}` : ""}`}
                        badge={r.counts.confirmed || undefined} />
          ))}
        </div>
      )}

      {/* Status counts */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {(["pending", "confirmed", "verified", "false_alarm"] as const).map(s => (
          <div key={s} className="card py-4">
            <p className="label">{t(`status.${s}`)}</p>
            <p className="text-3xl font-bold mt-1" style={{ color: STATUS_META[s].color }}>
              {counts?.[s] ?? 0}
            </p>
          </div>
        ))}
      </div>

      {/* Map + feed */}
      <div className="grid lg:grid-cols-3 gap-6">
        <div className="card p-3 lg:col-span-2">
          {drawMode && (
            <p className="text-xs text-accent font-medium px-2 pb-2">
              {t("live.zone_hint")}
            </p>
          )}
          <LiveMap
            alerts={alertList}
            bounds={current?.bounds ?? status?.bounds ?? null}
            regionBoxes={isReal && regions.length
              ? (current ? [current] : regions).map(r => ({ ...r.bounds, name: r.name })) : undefined}
            zones={zones}
            drawMode={drawMode}
            onZoneDrawn={zoneDrawn}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onReview={review}
          />
          <div className="flex flex-wrap gap-4 text-xs text-muted mt-3 px-2">
            {(["pending", "confirmed", "verified", "false_alarm"] as const).map(s => (
              <span key={s} className="flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full inline-block" style={{ background: STATUS_META[s].color }} />
                {t(`status.${s}`)}
              </span>
            ))}
          </div>
        </div>

        <div className="card p-0 flex flex-col max-h-[600px]">
          <div className="px-5 pt-5 pb-3 border-b border-border">
            <h2 className="font-semibold text-foreground">{t("live.feed")}</h2>
            <p className="text-xs text-muted">{t("live.feed_sub", { n: counts?.expired ?? 0 })}</p>
          </div>
          <div className="overflow-y-auto divide-y divide-border">
            {feed.length === 0 && (
              <p className="text-sm text-muted p-5">{t("live.no_alerts")}</p>
            )}
            {feed.map(a => (
              <div
                key={a.id}
                onClick={() => setSelectedId(a.id)}
                className={`px-5 py-3 cursor-pointer hover:bg-gray-50 ${a.id === selectedId ? "bg-gray-50" : ""}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-foreground">{t("alert.alert")} #{a.id}</span>
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${STATUS_META[a.status].badge}`}>
                    {t(`status.${a.status}`)}
                  </span>
                </div>
                {multi && !region && a.region && (
                  <p className="text-xs text-foreground/80 mt-0.5">{regionName[a.region] ?? a.region}</p>
                )}
                <p className="text-xs text-muted mt-1">
                  {fmtDate(a.first_detected)} · {a.detected_by}
                  {a.confirmed_by && a.confirmed_by !== a.detected_by ? ` → ${a.confirmed_by}` : ""}
                  {" "}· ~{fmtArea(a.area_ha)} ha · {Math.round(a.confidence * 100)}%
                </p>
                {(a.status === "pending" || a.status === "confirmed") && (
                  <div className="flex gap-3 mt-2">
                    <button className="text-xs font-medium text-accent flex items-center gap-1 hover:underline"
                            onClick={e => { e.stopPropagation(); review(a.id, "verified"); }}>
                      <CircleCheck className="w-3.5 h-3.5" /> {t("live.verify")}
                    </button>
                    <button className="text-xs font-medium text-muted flex items-center gap-1 hover:underline"
                            onClick={e => { e.stopPropagation(); review(a.id, "false_alarm"); }}>
                      <CircleX className="w-3.5 h-3.5" /> {t("live.false_alarm")}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {selected && (
        <AlertDetail key={selected.id} alert={selected} onReview={review} onClose={() => setSelectedId(null)} />
      )}

      {/* Watch zones */}
      <div className="card">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="font-semibold text-foreground flex items-center gap-2">
              <Bell className="w-4 h-4 text-accent" /> {t("live.zones")}
            </h2>
            <p className="text-xs text-muted mt-0.5">
              {t("live.zones_desc")}{" "}
              {telegram?.configured
                ? telegram.bot_username ? <>Bot: <b>@{telegram.bot_username}</b></> : telegram.error
                  ? <span className="text-danger">Telegram error: {telegram.error}</span> : "Connecting to Telegram…"
                : <span className="text-warning">Telegram not set up: add TELEGRAM_BOT_TOKEN to backend/.env.</span>}
            </p>
          </div>
          <button className={drawMode ? "btn-outline" : "btn-primary"} onClick={() => setDrawMode(d => !d)}>
            {drawMode ? t("live.zone_cancel") : t("live.zone_draw")}
          </button>
        </div>

        {zones.length === 0 ? (
          <p className="text-sm text-muted">{t("live.zone_none")}</p>
        ) : (
          <div className="divide-y divide-border">
            {zones.map(z => (
              <div key={z.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-foreground">{z.name}</p>
                  <p className="text-xs text-muted">
                    {z.lat_min.toFixed(3)}–{z.lat_max.toFixed(3)}°N, {z.lng_min.toFixed(3)}–{z.lng_max.toFixed(3)}°E
                    {" · "}{z.notified_count} message{z.notified_count === 1 ? "" : "s"} sent
                  </p>
                  {z.linked
                    ? <p className="text-xs text-accent">{t("live.zone_linked")}: {z.telegram_chat_title}</p>
                    : <p className="text-xs text-warning">{t("live.zone_unlinked")}</p>}
                  {z.last_error && <p className="text-xs text-danger">Last send failed: {z.last_error}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {z.links.personal && (
                    <a className="btn-outline py-1.5 text-xs" href={z.links.personal} target="_blank" rel="noreferrer">
                      {z.linked ? t("live.zone_relink") : t("live.zone_link_me")}
                    </a>
                  )}
                  {z.links.group && (
                    <a className="btn-outline py-1.5 text-xs" href={z.links.group} target="_blank" rel="noreferrer">
                      {t("live.zone_link_group")}
                    </a>
                  )}
                  {z.linked && (
                    <button className="btn-outline py-1.5 text-xs" onClick={() => zoneAction("test", z)}>{t("live.zone_test")}</button>
                  )}
                  <select className="btn-outline py-1.5 text-xs" value={z.language ?? "en"}
                          aria-label={t("live.zone_messages")} title={t("live.zone_messages")}
                          onChange={e => live.zoneLanguage(z.id, e.target.value as Lang).catch(() => setError("Could not change the language."))}>
                    {LANGS.map(l => <option key={l.key} value={l.key}>{t("live.zone_messages")}: {l.label}</option>)}
                  </select>
                  <button className="btn-outline py-1.5 text-xs text-danger" onClick={() => zoneAction("delete", z)}>
                    {t("live.zone_delete")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Pass log + evaluation */}
      <div className="grid lg:grid-cols-3 gap-6">
        <div className="card lg:col-span-2 overflow-x-auto">
          <h2 className="font-semibold text-foreground mb-3">{t("live.pass_log")}</h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left label border-b border-border">
                <th className="py-2 pr-4">Date</th>
                {multi && !region && <th className="py-2 pr-4">Region</th>}
                <th className="py-2 pr-4">Sensor</th>
                <th className="py-2 pr-4">Cloud</th>
                <th className="py-2 pr-4">Used</th>
                <th className="py-2 pr-4">New</th>
                <th className="py-2">Confirmed</th>
              </tr>
            </thead>
            <tbody>
              {scenes.length === 0 && (
                <tr><td colSpan={7} className="py-4 text-muted">No passes processed yet.</td></tr>
              )}
              {scenes.map(s => (
                <tr key={s.id} className="border-b border-border last:border-0">
                  <td className="py-2 pr-4">{fmtDate(s.acquired)}</td>
                  {multi && !region && <td className="py-2 pr-4 text-xs">{(s.region && regionName[s.region]) ?? "—"}</td>}
                  <td className="py-2 pr-4">
                    <span className="flex items-center gap-1.5">
                      {s.sensor === "Sentinel-2" ? <Satellite className="w-3.5 h-3.5 text-teal" />
                                                 : <Radar className="w-3.5 h-3.5 text-accent" />}
                      {s.sensor === "Sentinel-2" ? "Optical (S2)" : "Radar (S1)"}
                    </span>
                  </td>
                  <td className="py-2 pr-4">{s.sensor === "Sentinel-1" ? "n/a" : `${Math.round(s.cloud_pct)}%`}</td>
                  <td className="py-2 pr-4">
                    {s.usable ? "Yes" : (
                      <span className="flex items-center gap-1 text-warning"><CloudRain className="w-3.5 h-3.5" /> Too cloudy</span>
                    )}
                  </td>
                  <td className="py-2 pr-4">{s.new_alerts}</td>
                  <td className="py-2">{s.confirmed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {ev ? (
          <div className="card">
            <h2 className="font-semibold text-foreground">Detection accuracy</h2>
            <p className="text-xs text-muted mb-4">Confirmed alerts scored against the simulator&apos;s ground-truth clearings.</p>
            <dl className="space-y-3 text-sm">
              <Stat label="Clearings so far" value={ev.clearings_so_far} />
              <Stat label="Clearings detected" value={ev.clearings_detected} />
              <Stat label="Precision" value={ev.precision != null ? `${Math.round(ev.precision * 100)}%` : "—"} />
              <Stat label="Mean time to confirm" value={ev.mean_latency_days != null ? `${ev.mean_latency_days} days` : "—"} />
            </dl>
            <p className="text-xs text-muted mt-4 leading-relaxed">
              During the monsoon (Jun–Sep) most optical passes are too cloudy, so radar carries detection.
            </p>
          </div>
        ) : multi && !current ? (
          <div className="card overflow-x-auto">
            <h2 className="font-semibold text-foreground">{t("live.regions")}</h2>
            <p className="text-xs text-muted mb-3">
              One per belt: the region with the highest forecast loss. Click a region to focus on it.
            </p>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left label border-b border-border">
                  <th className="py-2 pr-2">Region</th>
                  <th className="py-2 pr-2 text-right">Passes</th>
                  <th className="py-2 text-right">{t("status.confirmed")}</th>
                </tr>
              </thead>
              <tbody>
                {regions.map(r => (
                  <tr key={r.slug} className="border-b border-border last:border-0 cursor-pointer hover:bg-gray-50"
                      onClick={() => setRegion(r.slug)}>
                    <td className="py-2 pr-2">
                      <span className="flex items-start gap-2">
                        <span className={`w-2 h-2 rounded-full mt-1.5 flex-shrink-0 ${REGION_DOT[r.status]}`} />
                        <span>
                          <span className="text-foreground font-medium">{r.name}</span>
                          <span className="block text-xs text-muted">
                            {t(`rstate.${r.status}`)}
                            {r.mangrove_area_ha != null ? ` · ${fmtArea(r.mangrove_area_ha)} ha` : ""}
                          </span>
                          {r.error && <span className="block text-xs text-danger break-all">{r.error}</span>}
                        </span>
                      </span>
                    </td>
                    <td className="py-2 pr-2 text-right tabular-nums text-xs">{r.passes_processed}/{r.passes_total}</td>
                    <td className="py-2 text-right tabular-nums">{r.counts.confirmed + r.counts.verified}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-muted mt-3 leading-relaxed">
              Confirmed includes verified. The detector was tuned on the Mumbai creeks; false-alarm rates in
              the other regions are not yet measured.
            </p>
          </div>
        ) : (
          <div className="card">
            <h2 className="font-semibold text-foreground">{t("live.region")}</h2>
            <p className="text-xs text-muted mb-4">Real passes have no ground truth: verify alerts in the field to measure accuracy.</p>
            <dl className="space-y-3 text-sm">
              <Stat label="Region" value={info?.name ?? "—"} />
              {current && <Stat label="Belt" value={`${current.belt_name}, ${current.state}`} />}
              <Stat label="Resolution" value={info?.resolution_m ? `${info.resolution_m} m` : "—"} />
              <Stat label="Mangrove area watched"
                    value={info?.mangrove_area_ha != null ? `${fmtArea(info.mangrove_area_ha)} ha` : "—"} />
              <Stat label="Field-verified losses" value={counts?.verified ?? 0} />
              {current?.s1_orbit && <Stat label="Radar orbit" value={current.s1_orbit.toLowerCase()} />}
            </dl>
            <p className="text-xs text-muted mt-4 leading-relaxed">
              Optical: Sentinel-2 with Cloud Score+ masking. Radar: Sentinel-1 VH, one orbit direction.
            </p>
          </div>
        )}
      </div>

      {isReal && <RiskCheckCard refreshKey={reviewKey} region={region} />}
    </div>
  );
}

function RegionChip({ active, onClick, label, sub, dot, title, badge }: {
  active: boolean; onClick: () => void; label: string; sub?: string; dot?: string; title?: string; badge?: number;
}) {
  return (
    <button role="radio" aria-checked={active} onClick={onClick} title={title}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-sm transition-colors ${
              active ? "bg-accent text-white border-accent" : "bg-white border-border text-foreground hover:bg-gray-50"}`}>
      {dot && <span className={`w-2 h-2 rounded-full flex-shrink-0 ${dot}`} />}
      <span className="font-medium">{label}</span>
      {sub && <span className={`text-xs ${active ? "text-white/80" : "text-muted"}`}>{sub}</span>}
      {badge != null && (
        <span className={`text-xs font-semibold px-1.5 rounded-full ${active ? "bg-white/20" : "bg-red-50 text-danger"}`}>
          {badge}
        </span>
      )}
    </button>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex justify-between">
      <dt className="text-muted">{label}</dt>
      <dd className="font-semibold text-foreground">{value}</dd>
    </div>
  );
}

function ConnectionBadge({ conn }: { conn: Connection }) {
  const t = useT();
  const style = conn === "live"
    ? { dot: "bg-accent animate-pulse", text: "text-accent", label: t("live.connected") }
    : { dot: "bg-warning", text: "text-warning", label: conn === "connecting" ? t("live.connecting") : t("live.reconnecting") };
  return (
    <span className={`flex items-center gap-1.5 text-xs font-semibold ${style.text}`}>
      <span className={`w-2 h-2 rounded-full inline-block ${style.dot}`} /> {style.label}
    </span>
  );
}
