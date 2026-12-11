"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Radar, Play, Pause, RotateCcw, Satellite, CloudRain, CircleCheck, Bell, ListChecks, ArrowRight, ChevronDown, Check, Clock, AlertTriangle, ShieldCheck, XCircle, Trash2, Info, MapPin } from "lucide-react";
import LiveMap from "@/components/live-map";
import AlertDetail from "@/components/alert-detail";
import RiskCheckCard from "@/components/risk-check-card";
import ConfirmModal from "@/components/confirm-modal";
import type { ModalConfig } from "@/components/confirm-modal";
import { TRIAGE_KEYS, TRIAGE_STYLE, TriageBadge, byReviewOrder, triageKey } from "@/components/triage";
import type { TriageKey } from "@/components/triage";
import { live } from "@/lib/api";
import type {
  LiveAlert, LiveMode, LiveRegion, LiveRegionState, LiveScene, LiveStatus, TelegramStatus, TriageStatus, WatchZone,
  ZoneBounds,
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
type FeedView = "newest" | "queue";
type StatusFilter = "all" | "pending" | "confirmed" | "verified" | "false_alarm";

/** Real alerts the automatic triage looks at (it skips pending and expired ones). */
const hasTriage = (a: LiveAlert) =>
  a.source === "earth_engine" && (a.status === "confirmed" || a.status === "verified" || a.status === "false_alarm");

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
  const [speedOpen, setSpeedOpen]   = useState(false);
  const speedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (speedRef.current && !speedRef.current.contains(e.target as Node)) setSpeedOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const [error, setError]           = useState<string | null>(null);
  const [zones, setZones]           = useState<WatchZone[]>([]);
  const [telegram, setTelegram]     = useState<TelegramStatus | null>(null);
  const [drawMode, setDrawMode]     = useState(false);
  const [region, setRegion]         = useState<string | null>(null);   // null = all tracked regions
  const [loaded, setLoaded]         = useState(false);                 // first full alert list received
  const [feedView, setFeedView]     = useState<FeedView>("newest");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [queueFilter, setQueueFilter] = useState<TriageKey | null>(null);  // null = every category
  const [triage, setTriage]         = useState<TriageStatus | null>(null);
  const [drawerId, setDrawerId]     = useState<number | null>(null);
  const [modal, setModal]           = useState<ModalConfig | null>(null);
  const regionRef = useRef<string | null>(null);
  regionRef.current = region;
  const deepLinkDone = useRef(false);
  const feedItemRefs = useRef<Record<number, HTMLDivElement | null>>({});

  useEffect(() => {
    if (selectedId == null) return;
    feedItemRefs.current[selectedId]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedId]);

  /** Select an alert on the map and open the floating corner review/detail panel. */
  const openReview = useCallback((id: number) => {
    setSelectedId(id);
    setDrawerId(id);
  }, []);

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
      setLoaded(true);
      setError(null);
    } catch {
      setError("Cannot reach the backend — is it running?");
    }
    live.triage().then(setTriage).catch(() => setTriage(null));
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
    es.addEventListener("triage", e => setTriage(JSON.parse((e as MessageEvent).data)));
    es.addEventListener("reset", e => {
      setStatus(JSON.parse((e as MessageEvent).data));
      setAlerts({});
      setScenes([]);
      setSelectedId(null);
      setDrawerId(null);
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
  const statusCounts = useMemo(() => {
    const c = { all: 0, pending: 0, confirmed: 0, verified: 0, false_alarm: 0 };
    for (const a of alertList) {
      if (a.status === "expired") continue;
      c.all += 1;
      if (a.status in c) c[a.status as keyof typeof c] += 1;
    }
    return c;
  }, [alertList]);
  const mapAlerts = useMemo(
    () => statusFilter === "all" ? alertList : alertList.filter(a => a.status === statusFilter),
    [alertList, statusFilter],
  );
  const feed = useMemo(
    () => mapAlerts.filter(a => a.status !== "expired").slice(0, 40),
    [mapAlerts],
  );

  // Review queue: confirmed real alerts, most likely real loss first (automatic triage)
  const queueAll = useMemo(
    () => alertList.filter(a => a.source === "earth_engine" && a.status === "confirmed").sort(byReviewOrder),
    [alertList],
  );
  const queueCounts = useMemo(() => {
    const c = Object.fromEntries(TRIAGE_KEYS.map(k => [k, 0])) as Record<TriageKey, number>;
    for (const a of queueAll) c[triageKey(a)] += 1;
    return c;
  }, [queueAll]);
  const queue = queueFilter ? queueAll.filter(a => triageKey(a) === queueFilter) : queueAll;

  // Deep link: /live?alert=<id> opens that alert's review panel (reviewed alerts open their report).
  useEffect(() => {
    if (deepLinkDone.current || !loaded) return;
    deepLinkDone.current = true;
    const id = Number(new URLSearchParams(window.location.search).get("alert"));
    if (!id) return;
    const a = alerts[id];
    if (!a) { window.location.assign(`/live/alert/${id}`); return; }
    if (a.region) setRegion(a.region);
    openReview(id);
  }, [alerts, loaded, openReview]);

  async function control(action: "start" | "pause" | "reset", mode?: LiveMode) {
    try {
      const st = action === "start" ? await live.start(speed)
               : action === "pause" ? await live.pause()
               : await live.reset(mode);
      setStatus(st);
      if (action === "reset") { setAlerts({}); setScenes([]); setSelectedId(null); setDrawerId(null); }
    } catch {
      setError(`Could not ${action} the monitor.`);
    }
  }

  function zoneDrawn(b: ZoneBounds) {
    setDrawMode(false);
    setModal({
      title: "Create watch zone",
      message: t("live.zone_name"),
      inputDefault: `Zone ${zones.length + 1}`,
      inputPlaceholder: "e.g. Thane Creek North",
      confirmLabel: "Save zone",
      onConfirm: async (name) => {
        if (!name) return;
        try {
          await live.createZone(name, b, lang);
        } catch {
          setError("Could not create the watch zone.");
        }
      },
    });
  }

  async function zoneAction(action: "test" | "delete", z: WatchZone) {
    if (action === "delete") {
      setModal({
        title: "Delete watch zone",
        message: `Are you sure you want to delete "${z.name}"?`,
        confirmLabel: "Delete",
        tone: "danger",
        onConfirm: async () => {
          try {
            await live.deleteZone(z.id);
          } catch {
            setError("Could not delete the zone.");
          }
        },
      });
      return;
    }
    try {
      await live.testZone(z.id);
    } catch {
      setError("Test message failed — is the zone linked?");
    }
  }

  function switchMode(mode: LiveMode) {
    if (mode === status?.mode) return;
    if (status?.mode === "simulation" && alertList.length) {
      setModal({
        title: "Switch data source",
        message: "Switching the data source clears the simulated alerts. Continue?",
        confirmLabel: "Switch mode",
        onConfirm: () => control("reset", mode),
      });
      return;
    }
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
  const drawerAlert = drawerId != null ? alerts[drawerId] ?? null : null;
  const reviewKey = status ? status.counts.confirmed + status.counts.verified + status.counts.false_alarm : 0;
  const ev = status?.evaluation;
  const info = current ?? status?.region;
  const isReal = status?.mode === "earth_engine";
  const feedMode: FeedView = isReal ? feedView : "newest";
  const shownList = feedMode === "queue" ? queue : feed;
  const hasNext = isReal && queue.some(a => a.id !== selectedId);

  /** Open the next alert in the (filtered) review queue: the one after the open alert, else the first. */
  function openNext() {
    const i = queue.findIndex(a => a.id === selectedId);
    const next = i >= 0 ? queue[i + 1] ?? queue.find(a => a.id !== selectedId) : queue[0];
    if (!next) return;
    setFeedView("queue");
    openReview(next.id);
  }

  function chooseFilter(k: TriageKey | null) {
    setQueueFilter(prev => (prev === k ? null : k));
    setFeedView("queue");
  }

  const shownError = error ?? (status?.last_error ? `Monitor stopped: ${status.last_error}` : null);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl bg-canopy text-white p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 border border-canopy-light">
        <div>
          <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wider mb-1">
            <Radar className="w-3.5 h-3.5" /> {t("live.kicker")}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">{t("live.title")}</h1>
          <p className="text-emerald-100/90 text-sm mt-1 max-w-xl">{t("live.desc")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start md:self-center">
          {conn !== "live" && (
            <span className="bg-white/10 border border-white/15 rounded-lg px-3 py-1.5">
              <ConnectionBadge conn={conn} onDark />
            </span>
          )}
          <div
            className="inline-flex items-center p-1 rounded-lg bg-black/25 border border-white/15"
            role="group"
            aria-label="Data source"
          >
            <button
              type="button"
              disabled={status?.running || !isReal}
              onClick={() => switchMode("simulation")}
              title={status?.running ? "Pause monitor to switch mode" : "Switch to simulated satellite passes"}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                !isReal
                  ? "bg-amber-400/20 text-amber-100 border border-amber-300/40"
                  : "text-emerald-100/75 hover:text-white disabled:opacity-60"
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-amber-300 inline-block" aria-hidden="true" />
              Simulated
            </button>
            <button
              type="button"
              disabled={status?.running || isReal || !status?.available_modes.includes("earth_engine")}
              onClick={() => switchMode("earth_engine")}
              title={
                !status?.available_modes.includes("earth_engine")
                  ? "Set EE_PROJECT in backend/.env to enable Earth Engine"
                  : status?.running
                  ? "Pause monitor to switch mode"
                  : "Switch to live Sentinel-1/2 Earth Engine data"
              }
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                isReal
                  ? "bg-white text-canopy shadow-sm"
                  : "text-emerald-100/80 hover:text-white disabled:opacity-45 disabled:cursor-not-allowed"
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-red-500 inline-block" aria-hidden="true" />
              Live · Earth Engine
            </button>
          </div>
        </div>
      </div>

      {shownError && <div className="card border-danger/30 bg-red-50 text-danger text-sm py-3">{shownError}</div>}

      {/* Controls + clock */}
      <div className="bg-white rounded-xl border border-border shadow-card p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center gap-5">
        <div className="flex flex-wrap items-center gap-2.5">
          {status?.running ? (
            <button
              className="bg-mint hover:bg-mint-border/40 border border-mint-border text-canopy px-4 py-2 rounded-lg font-semibold text-sm flex items-center gap-1.5 transition-colors"
              onClick={() => control("pause")}
            >
              <Pause className="w-4 h-4" /> {t("live.pause")}
            </button>
          ) : (
            <button
              className="bg-teal-dark hover:bg-teal text-white px-4 py-2 rounded-lg font-medium text-sm flex items-center gap-1.5 transition-colors disabled:opacity-50"
              disabled={!status || status.finished || status.preparing}
              onClick={() => control("start")}
            >
              <Play className="w-4 h-4" /> {status?.passes_processed ? t("live.resume") : t("live.start")}
            </button>
          )}
          <button
            className="bg-mint/60 hover:bg-mint border border-mint-border text-canopy px-3.5 py-2 rounded-lg font-medium text-sm flex items-center gap-1.5 transition-colors"
            onClick={() => {
              if (isReal) {
                setModal({
                  title: "Reset live tracker",
                  message: "Reset deletes all real-data alerts in every region (including field reviews) and re-downloads 120 days of passes for each region. Continue?",
                  confirmLabel: "Reset all",
                  tone: "danger",
                  onConfirm: () => control("reset"),
                });
                return;
              }
              control("reset");
            }}
          >
            <RotateCcw className="w-3.5 h-3.5" /> {t("live.reset")}
          </button>

          {!isReal && (
            <div className="relative" ref={speedRef}>
              <button
                type="button"
                disabled={status?.running}
                onClick={() => setSpeedOpen(o => !o)}
                aria-haspopup="listbox"
                aria-expanded={speedOpen}
                aria-label="Seconds per satellite pass"
                className="flex items-center gap-2 bg-mint/60 hover:bg-mint border border-mint-border text-canopy text-sm font-medium rounded-lg px-3.5 py-2 transition-colors disabled:opacity-50"
              >
                <span>{SPEEDS.find(s => s.seconds === speed)?.label} ({speed}s / pass)</span>
                <ChevronDown className={`w-4 h-4 text-canopy/70 transition-transform ${speedOpen ? "rotate-180" : ""}`} />
              </button>
              {speedOpen && (
                <ul
                  role="listbox"
                  className="absolute left-0 mt-1.5 w-48 bg-white border border-border rounded-xl shadow-card-hover py-1 z-30"
                >
                  {SPEEDS.map(s => {
                    const active = s.seconds === speed;
                    return (
                      <li key={s.seconds}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => { setSpeed(s.seconds); setSpeedOpen(false); }}
                          className={`w-full flex items-center justify-between px-3 py-2 text-sm text-left transition-colors ${
                            active
                              ? "bg-mint text-canopy font-semibold"
                              : "text-foreground hover:bg-slate-50"
                          }`}
                        >
                          <span>{s.label} ({s.seconds}s / pass)</span>
                          {active && <Check className="w-3.5 h-3.5 text-accent-hover" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 min-w-[220px]">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="text-muted">
              {isReal ? t("live.latest_pass") : t("live.sim_date")}:{" "}
              <b className="text-canopy font-semibold">{fmtDate(view?.data_date ?? null)}</b>
            </span>
            <span className="font-medium text-foreground tabular-nums bg-slate-100 px-2 py-0.5 rounded">
              {view?.passes_processed ?? 0} / {view?.passes_total ?? 0} {t("live.passes")}
            </span>
          </div>
          <div className="h-2.5 bg-mint rounded-full overflow-hidden border border-mint-border/60">
            <div className="h-full bg-accent transition-all duration-300" style={{ width: `${progress}%` }} />
          </div>
          {(status?.preparing_region || status?.caught_up || (isReal && status?.running) || (isReal && status?.saved_at)) && (
            <p className="text-xs text-muted mt-1.5">
              {status?.preparing_region ? `Connecting to Earth Engine and setting up ${status.preparing_region}…`
                : status?.caught_up ? `Up to date · checked ${fmtTime(status.last_checked)} · next check in ${status.poll_hours} h`
                : isReal && status?.running ? "Downloading and processing past passes to build the baseline…"
                : ""}
              {isReal && status?.saved_at && ` · state saved ${fmtTime(status.saved_at)}`}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 flex-shrink-0">
          {(["Sentinel-2", "Sentinel-1"] as const).map(s => (
            <div key={s} className="bg-mint/60 border border-mint-border rounded-lg px-3 py-2 text-xs min-w-[130px]">
              <p className="label text-[10px] text-canopy/70">{s === "Sentinel-2" ? t("live.next_optical") : t("live.next_radar")}</p>
              <p className="font-semibold text-canopy mt-0.5 tabular-nums">{fmtDate(view?.next_pass[s] ?? null)}</p>
              <p className="text-[11px] text-muted mt-0.5">
                {view?.baseline_ready[s] ? t("live.baseline_ready") : t("live.baseline_building")}
              </p>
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
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {([
          {
            key: "pending",
            sub: "Seen once — awaiting next pass",
            border: "border-t-warning",
            iconBg: "bg-warning-light text-warning",
            Icon: Clock,
          },
          {
            key: "confirmed",
            sub: "Repeated drop — needs review",
            border: "border-t-danger",
            iconBg: "bg-danger-light text-danger",
            Icon: AlertTriangle,
          },
          {
            key: "verified",
            sub: "Verified clearing on ground",
            border: "border-t-accent",
            iconBg: "bg-mint text-canopy",
            Icon: ShieldCheck,
          },
          {
            key: "false_alarm",
            sub: "Dismissed after review",
            border: "border-t-slate-400",
            iconBg: "bg-slate-100 text-muted",
            Icon: XCircle,
          },
        ] as const).map(({ key: s, sub, border, iconBg, Icon }) => (
          <div
            key={s}
            className={`bg-white rounded-xl border border-border border-t-4 ${border} shadow-card p-5 flex flex-col justify-between gap-3`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="label">{t(`status.${s}`)}</span>
              <span className={`p-1.5 rounded-lg flex-shrink-0 ${iconBg}`}>
                <Icon className="w-4 h-4" />
              </span>
            </div>
            <div>
              <p
                className="font-display text-2xl sm:text-3xl font-bold tracking-tight tabular-nums"
                style={{ color: STATUS_META[s].color }}
              >
                {counts?.[s] ?? 0}
              </p>
              <p className="text-xs text-muted mt-1 leading-snug">{sub}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Map + feed */}
      <div className="grid lg:grid-cols-3 gap-6 items-stretch">
        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden lg:col-span-2 flex flex-col">
          <div className="px-4 py-3 bg-mint/40 border-b border-border flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-display font-semibold text-sm text-canopy">Live Satellite Map</h2>
              {drawMode && (
                <span className="text-xs font-medium bg-amber-100 text-warning px-2 py-0.5 rounded">
                  {t("live.zone_hint")}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
              {(["pending", "confirmed", "verified", "false_alarm"] as const).map(s => (
                <span key={s} className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: STATUS_META[s].color }} />
                  {t(`status.${s}`)}
                </span>
              ))}
            </div>
          </div>
          <div className="p-3 flex-1 relative isolate z-0 overflow-hidden">
            <LiveMap
              alerts={feedMode === "queue" ? queue : mapAlerts}
              bounds={current?.bounds ?? status?.bounds ?? null}
              regionBoxes={isReal && regions.length
                ? (current ? [current] : regions).map(r => ({ ...r.bounds, name: r.name })) : undefined}
              zones={zones}
              drawMode={drawMode}
              onZoneDrawn={zoneDrawn}
              selectedId={selectedId}
              onSelect={(id) => {
                setSelectedId(id);
                const a = alerts[id];
                const isRev = a && (a.status === "verified" || a.status === "false_alarm");
                if (isRev || drawerId != null) setDrawerId(id);
              }}
              onOpenReview={openReview}
            />
          </div>
        </div>

        <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden flex flex-col lg:h-[600px]">
          <div className="px-5 py-3.5 bg-mint/40 border-b border-border">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="font-display font-semibold text-sm text-canopy">{t("live.feed")}</h2>
                <span className="text-[11px] font-semibold bg-white border border-mint-border text-canopy px-2 py-0.5 rounded-md tabular-nums">
                  {shownList.length}
                </span>
              </div>
              {isReal && (
                <div className="flex rounded-lg border border-mint-border bg-white overflow-hidden text-xs p-0.5" role="tablist">
                  {(["newest", "queue"] as const).map(v => (
                    <button key={v} role="tab" aria-selected={feedMode === v} onClick={() => setFeedView(v)}
                            className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                              feedMode === v ? "bg-teal-dark text-white" : "text-muted hover:text-canopy"
                            }`}>
                      {t(v === "newest" ? "live.view_newest" : "live.view_queue")}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <p className="text-xs text-muted mt-0.5">
              {feedMode === "queue"
                ? queueFilter ? `${t(`triage.cat.${queueFilter}`)} · ${queue.length}` : t("live.queue_sub", { n: queueAll.length })
                : t("live.feed_sub", { n: counts?.expired ?? 0 })}
            </p>
          </div>
          {feedMode === "newest" ? (
            <div className="px-4 py-2 bg-slate-50/70 border-b border-border flex flex-wrap gap-1.5" role="group" aria-label="Filter alerts by status">
              {([
                { key: "all", label: "All" },
                { key: "pending", label: t("status.pending") },
                { key: "confirmed", label: t("status.confirmed") },
                { key: "verified", label: t("status.verified") },
                { key: "false_alarm", label: t("status.false_alarm") },
              ] as const).map(({ key, label }) => {
                const active = statusFilter === key;
                const count = statusCounts[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatusFilter(active && key !== "all" ? "all" : key)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors ${
                      active
                        ? "bg-teal-dark text-white"
                        : "bg-white border border-border text-muted hover:text-canopy hover:border-mint-border"
                    }`}
                  >
                    <span>{label}</span>
                    <span className={`tabular-nums ${active ? "text-white/85" : "text-slate-400"}`}>{count}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="px-4 py-2 bg-slate-50/70 border-b border-border flex flex-wrap items-center justify-between gap-1.5" role="radiogroup" aria-label={t("triage.title")}>
              <div className="flex flex-wrap gap-1.5">
                <button
                  role="radio"
                  aria-checked={queueFilter === null}
                  onClick={() => chooseFilter(null)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    queueFilter === null
                      ? "bg-teal-dark text-white"
                      : "bg-white border border-border text-muted hover:text-canopy"
                  }`}
                >
                  {t("live.queue_all")} <span className="tabular-nums">{queueAll.length}</span>
                </button>
                {TRIAGE_KEYS.filter(k => queueCounts[k] > 0).map(k => (
                  <button
                    key={k}
                    role="radio"
                    aria-checked={queueFilter === k}
                    onClick={() => chooseFilter(k)}
                    title={t(`triage.desc.${k}`)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium ${TRIAGE_STYLE[k]} ${
                      queueFilter === k ? "ring-2 ring-teal-dark" : "hover:opacity-80"
                    }`}
                  >
                    {t(`triage.cat.${k}`)} <span className="tabular-nums">{queueCounts[k]}</span>
                  </button>
                ))}
              </div>
              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={openNext}
                  className="px-2 py-1 rounded-md text-[11px] font-semibold bg-mint text-canopy border border-mint-border hover:bg-mint-border/40 flex items-center gap-1"
                >
                  {t("live.queue_next")} <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          )}
          <div className="overflow-y-auto flex-1">
            {shownList.length === 0 && (
              <div className="text-sm text-muted p-6 text-center space-y-2">
                <p>
                  {feedMode === "queue"
                    ? (!loaded ? "…" : queueAll.length ? t("live.queue_empty") : t("live.queue_done"))
                    : statusFilter !== "all"
                    ? `No ${t(`status.${statusFilter}`).toLowerCase()} alerts.`
                    : t("live.no_alerts")}
                </p>
                {feedMode === "newest" && statusFilter !== "all" && (
                  <button
                    type="button"
                    onClick={() => setStatusFilter("all")}
                    className="text-xs font-medium text-teal-dark hover:underline"
                  >
                    Show all alerts
                  </button>
                )}
              </div>
            )}
            {shownList.map(a => {
              const isSelected = a.id === selectedId;
              const isReviewed = a.status === "verified" || a.status === "false_alarm";
              return (
                <div
                  key={a.id}
                  ref={(el) => { feedItemRefs.current[a.id] = el; }}
                  onClick={() => {
                    setSelectedId(a.id);
                    if (isReviewed || drawerId != null) setDrawerId(a.id);
                  }}
                  className={`relative px-4 py-3 border-b border-border last:border-b-0 cursor-pointer transition-colors ${
                    isSelected
                      ? "bg-mint/60"
                      : "hover:bg-slate-50"
                  }`}
                >
                  {isSelected && (
                    <span className="absolute left-0 top-0 bottom-0 w-1 bg-teal-dark" aria-hidden="true" />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-canopy">{t("alert.alert")} #{a.id}</span>
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${STATUS_META[a.status].badge}`}>
                      {t(`status.${a.status}`)}
                    </span>
                  </div>
                  {multi && !region && a.region && (
                    <p className="text-xs font-medium text-foreground/80 mt-0.5">{regionName[a.region] ?? a.region}</p>
                  )}
                  <p className="text-xs text-muted mt-1 tabular-nums">
                    {fmtDate(a.first_detected)} · {a.detected_by}
                    {a.confirmed_by && a.confirmed_by !== a.detected_by ? ` → ${a.confirmed_by}` : ""}
                    {" "}· ~{fmtArea(a.area_ha)} ha · {Math.round(a.confidence * 100)}%
                  </p>
                  {(hasTriage(a) || a.status === "pending" || a.status === "confirmed") && (
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      {hasTriage(a) && <TriageBadge alert={a} />}
                      {(a.status === "pending" || a.status === "confirmed") && (
                        <button
                          className="text-xs font-medium bg-mint/70 hover:bg-mint text-canopy border border-mint-border px-2.5 py-1 rounded-md flex items-center gap-1 transition-colors"
                          onClick={e => { e.stopPropagation(); openReview(a.id); }}
                        >
                          <CircleCheck className="w-3.5 h-3.5 text-teal-dark" /> {t("live.review")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {drawerAlert && (
        <AlertDetail
          key={drawerAlert.id}
          alert={drawerAlert}
          onReview={review}
          onClose={() => setDrawerId(null)}
          onNext={hasNext ? openNext : undefined}
        />
      )}

      {/* Watch zones */}
      <div className="bg-white rounded-xl border border-border shadow-card overflow-hidden">
        <div className="px-5 py-4 bg-mint/40 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-teal-dark" />
              <h2 className="font-display font-semibold text-base text-canopy">{t("live.zones")}</h2>
              {telegram?.configured && telegram.bot_username && (
                <span className="text-xs font-medium bg-mint border border-mint-border text-canopy px-2 py-0.5 rounded-md">
                  @{telegram.bot_username}
                </span>
              )}
            </div>
            <p className="text-xs text-muted mt-0.5">{t("live.zones_desc")}</p>
          </div>
          <button
            type="button"
            onClick={() => setDrawMode(d => !d)}
            className={`px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-1.5 transition-colors ${
              drawMode
                ? "bg-amber-50 border border-amber-300 text-warning hover:bg-amber-100"
                : "bg-teal-dark hover:bg-teal text-white"
            }`}
          >
            <MapPin className="w-4 h-4" />
            {drawMode ? t("live.zone_cancel") : t("live.zone_draw")}
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!telegram?.configured && (
            <div className="flex items-start gap-3 bg-amber-50/70 border border-amber-200 rounded-lg px-4 py-3 text-xs text-slate-700">
              <Info className="w-4 h-4 text-warning flex-shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold text-foreground">Telegram alerts are not connected yet</p>
                <p className="text-muted leading-relaxed">
                  You can still draw and save watch zones on the map. To send notifications to Telegram, create a bot via{" "}
                  <span className="font-medium text-foreground">@BotFather</span> and add{" "}
                  <code className="bg-white px-1.5 py-0.5 rounded border border-amber-200 text-foreground">TELEGRAM_BOT_TOKEN</code>{" "}
                  to <code className="bg-white px-1.5 py-0.5 rounded border border-amber-200 text-foreground">backend/.env</code>, then restart the backend.
                </p>
              </div>
            </div>
          )}

          {telegram?.configured && telegram.error && (
            <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 text-xs text-danger">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <span>Telegram connection error: {telegram.error}</span>
            </div>
          )}

          {zones.length === 0 ? (
            <p className="text-sm text-muted py-2">{t("live.zone_none")}</p>
          ) : (
            <div className="divide-y divide-border border border-border rounded-xl overflow-hidden">
              {zones.map(z => (
                <div key={z.id} className="px-4 py-3.5 bg-white hover:bg-slate-50/70 flex flex-wrap items-center justify-between gap-4 transition-colors">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-canopy">{z.name}</p>
                      {z.linked ? (
                        <span className="text-[11px] font-semibold bg-mint border border-mint-border text-canopy px-2 py-0.5 rounded-full">
                          {t("live.zone_linked")}: {z.telegram_chat_title}
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium bg-amber-50 border border-amber-200 text-warning px-2 py-0.5 rounded-full">
                          {t("live.zone_unlinked")}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted tabular-nums">
                      {z.lat_min.toFixed(3)}–{z.lat_max.toFixed(3)}°N, {z.lng_min.toFixed(3)}–{z.lng_max.toFixed(3)}°E
                      {" · "}{z.notified_count} message{z.notified_count === 1 ? "" : "s"} sent
                    </p>
                    {z.last_error && <p className="text-xs text-danger">Last send failed: {z.last_error}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {z.links.personal && (
                      <a
                        className="px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-slate-50 text-xs font-medium text-foreground transition-colors"
                        href={z.links.personal}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {z.linked ? t("live.zone_relink") : t("live.zone_link_me")}
                      </a>
                    )}
                    {z.links.group && (
                      <a
                        className="px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-slate-50 text-xs font-medium text-foreground transition-colors"
                        href={z.links.group}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {t("live.zone_link_group")}
                      </a>
                    )}
                    {z.linked && (
                      <button
                        type="button"
                        className="px-3 py-1.5 rounded-lg border border-border bg-white hover:bg-slate-50 text-xs font-medium text-foreground transition-colors"
                        onClick={() => zoneAction("test", z)}
                      >
                        {t("live.zone_test")}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => zoneAction("delete", z)}
                      className="px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-xs font-medium text-danger flex items-center gap-1.5 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {t("live.zone_delete")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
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

      <ConfirmModal modal={modal} onClose={() => setModal(null)} />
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

function ConnectionBadge({ conn, onDark = false }: { conn: Connection; onDark?: boolean }) {
  const t = useT();
  const style = conn === "live"
    ? { dot: "bg-emerald-400", text: onDark ? "text-emerald-100" : "text-accent", label: t("live.connected") }
    : { dot: "bg-warning", text: onDark ? "text-amber-200" : "text-warning", label: conn === "connecting" ? t("live.connecting") : t("live.reconnecting") };
  return (
    <span className={`flex items-center gap-1.5 text-xs font-semibold ${style.text}`}>
      <span className={`w-2 h-2 rounded-full inline-block ${style.dot}`} /> {style.label}
    </span>
  );
}
