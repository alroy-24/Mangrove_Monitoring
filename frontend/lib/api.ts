export const BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`API ${path} failed: ${res.status}`);
  return res.json();
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`API ${path} failed: ${res.status}`);
  return res.json();
}

async function del<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { method: "DELETE", cache: "no-store" });
  if (!res.ok) throw new Error(`API ${path} failed: ${res.status}`);
  return res.json();
}

export type CoverageYear = {
  coverage_pct: number;
  mangrove_px: number;
  total_px: number;
};

export type CoverageResponse = {
  years: number[];
  data: Record<number, CoverageYear>;
  region: string;
  lat_bounds: [number, number];
  lng_bounds: [number, number];
};

export type ChangePeriod = {
  loss_px: number;
  gain_px: number;
  net_change_px: number;
  net_change_pct: number;
};

export type ChangesResponse = { periods: Record<string, ChangePeriod> };

export type RiskZone = { count: number; pct: number };
export type RiskSummaryResponse = {
  zones: { low: RiskZone; medium: RiskZone; high: RiskZone };
  total_pixels: number;
  summary: string;
};

export type FeatureStats = Record<string, Record<string, number>>;
export type FeaturesResponse = {
  columns: string[];
  stats: FeatureStats;
  row_count: number;
};

export type FeatureImportance = { feature: string; importance: number };
export type ModelInfoResponse = {
  algorithm: string;
  n_estimators: number;
  max_depth: number;
  metrics: Record<string, number>;
  feature_importances: FeatureImportance[];
};

export type PredictRequest = {
  ndvi_trend: number;
  distance_to_urban: number;
  distance_to_coast: number;
  previous_loss_count: number;
  water_proximity: number;
  current_mangrove: number;
};

export type PredictResponse = {
  probability: number;
  risk_level: "Low" | "Medium" | "High";
  color: string;
  recommendation: string;
  inputs: PredictRequest;
};

export type ZoneBounds = {
  lat_min: number;
  lat_max: number;
  lng_min: number;
  lng_max: number;
};

export type ZoneReport = {
  zone: ZoneBounds;
  total_pixels: number;
  area_ha: number;
  risk_distribution: {
    low:    { pixels: number; pct: number };
    medium: { pixels: number; pct: number };
    high:   { pixels: number; pct: number };
  };
  dominant_risk: "Low" | "Medium" | "High";
  carbon_stock_tco2: number;
  annual_value_inr: number;
};

// ── Live tracking ────────────────────────────────────────────────────────────

export type AlertStatus = "pending" | "confirmed" | "verified" | "false_alarm" | "expired";
export type Sensor = "Sentinel-2" | "Sentinel-1";

export type LiveAlert = {
  id: number;
  source: string;
  status: AlertStatus;
  detected_by: Sensor;
  confirmed_by: Sensor | null;
  lat: number;
  lng: number;
  lat_min: number;
  lat_max: number;
  lng_min: number;
  lng_max: number;
  area_ha: number;
  n_pixels: number;
  mean_drop: number;
  observations: number;
  confidence: number;
  first_detected: string;
  last_seen: string;
  confirmed_at: string | null;
  reviewed_at: string | null;
  review_note: string | null;
};

export type LiveScene = {
  id: number;
  sensor: Sensor;
  acquired: string;
  cloud_pct: number;
  usable: number;
  new_alerts: number;
  confirmed: number;
};

export type LiveMode = "simulation" | "earth_engine";

export type LiveStatus = {
  mode: LiveMode;
  available_modes: LiveMode[];
  region: { name: string; resolution_m: number | null; mangrove_area_ha: number | null };
  running: boolean;
  preparing: boolean;
  caught_up: boolean;
  finished: boolean;
  last_error: string | null;
  saved_at: string | null;      // real-data mode: when tracking state was last saved to disk
  last_checked: string | null;
  poll_hours: number;
  data_date: string | null;
  passes_processed: number;
  passes_total: number;
  seconds_per_pass: number;
  next_pass: Record<Sensor, string | null>;
  baseline_ready: Record<Sensor, boolean>;
  counts: Record<AlertStatus, number>;
  // Only in simulation mode, where ground-truth clearings are known
  evaluation: {
    clearings_so_far: number;
    clearings_detected: number;
    confirmed_alerts: number;
    precision: number | null;
    mean_latency_days: number | null;
  } | null;
  bounds: ZoneBounds;
};

export type WatchZone = ZoneBounds & {
  id: number;
  name: string;
  linked: boolean;
  telegram_chat_title: string | null;
  notified_count: number;
  last_notified: string | null;
  last_error: string | null;
  links: { personal?: string; group?: string };
};

export type TelegramStatus = { configured: boolean; bot_username: string | null; error: string | null };

export const live = {
  status:  () => get<LiveStatus>("/api/live/status"),
  start:   (seconds_per_pass: number) => post<LiveStatus>("/api/live/start", { seconds_per_pass }),
  pause:   () => post<LiveStatus>("/api/live/pause", {}),
  reset:   (mode?: LiveMode) => post<LiveStatus>("/api/live/reset", mode ? { mode } : {}),
  alerts:  (limit = 500) => get<{ alerts: LiveAlert[] }>(`/api/live/alerts?limit=${limit}`),
  scenes:  (limit = 12) => get<{ scenes: LiveScene[] }>(`/api/live/scenes?limit=${limit}`),
  review:  (id: number, verdict: "verified" | "false_alarm", note?: string) =>
    post<LiveAlert>(`/api/live/alerts/${id}/review`, { verdict, note }),
  telegram:   () => get<TelegramStatus>("/api/live/telegram"),
  zones:      () => get<{ zones: WatchZone[] }>("/api/live/zones"),
  createZone: (name: string, b: ZoneBounds) => post<WatchZone>("/api/live/zones", { name, ...b }),
  deleteZone: (id: number) => del<{ deleted: number }>(`/api/live/zones/${id}`),
  testZone:   (id: number) => post<{ sent: boolean }>(`/api/live/zones/${id}/test`, {}),
  streamUrl: `${BASE}/api/live/stream`,
};

export const api = {
  coverage:      () => get<CoverageResponse>("/api/coverage"),
  changes:       () => get<ChangesResponse>("/api/changes"),
  riskSummary:   () => get<RiskSummaryResponse>("/api/risk-summary"),
  features:      () => get<FeaturesResponse>("/api/features"),
  modelInfo:     () => get<ModelInfoResponse>("/api/model-info"),
  predict:       (body: PredictRequest) => post<PredictResponse>("/api/predict", body),
  riskZoneQuery: (body: ZoneBounds) => post<ZoneReport>("/api/risk-zone-query", body),
  mapImageUrl:   (type: string) => `${BASE}/api/map-image/${type}`,
};
