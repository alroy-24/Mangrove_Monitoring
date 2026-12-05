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
  if (!res.ok) {
    let detail = `${res.status}`;
    try { detail = (await res.json()).detail ?? detail; } catch { /* not JSON */ }
    throw new Error(detail);
  }
  return res.json();
}

async function del<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { method: "DELETE", cache: "no-store" });
  if (!res.ok) throw new Error(`API ${path} failed: ${res.status}`);
  return res.json();
}

export type ZoneBounds = {
  lat_min: number;
  lat_max: number;
  lng_min: number;
  lng_max: number;
};

export type RiskZoneName = "low" | "medium" | "high";
export type RiskZone = { count: number; pct: number; area_ha: number };
export type FeatureImportance = { feature: string; key: string; importance: number; mean_abs_shap?: number };

// ── Real data: GMW v3 history + loss-risk models across India's mangrove belts ──
// Map years after `gmw_last_year` (2020) are GMW 2020 minus Sentinel-2-observed loss: loss only, no gains
// (gain_ha is null for those periods), and the last year is provisional. `year_sources` labels each year.

export type ModelScore = {
  roc_auc: number;
  avg_precision: number;
  loss_caught_top5pct: number;
  loss_caught_top10pct: number;
  base_rate: number;
  n_pixels: number;
  n_lost: number;
  lost_ha: number;
};

export type GmwChange = {
  period: string; loss_ha: number; gain_ha: number | null; persistent_share?: number | null; source?: string;
};
export type LostTo = { total_ha: number; built_ha: number; water_ha: number; other_ha: number };
export type RestorationSummary = {
  candidate_ha: number; high_ha: number; medium_ha: number; n_sites: number;
  thresholds?: { medium: number; high: number };
};
export type Driver = {
  key: string;
  feature: string;
  contrib: number;          // log-odds contribution (TreeSHAP)
  odds_factor: number;      // exp(contrib): how many times the odds of loss
  value?: number;           // the feature's value (pixel) or mean (zone)
};
export type MeanDriver = { key: string; feature: string; mean_contrib: number };
export type TileContext = {
  loss_rate_pct_yr: number | null;
  edge_share: number;
  near_built_share: number;
  built_density: number;
  water_occurrence: number;
  elevation_m: number;
  mangrove_density: number;
};

export type TileSummary = {
  slug: string;
  name: string;
  lat_bounds: [number, number];
  lng_bounds: [number, number];
  resolution_m: number;
  grid_shape: [number, number];
  pixel_area_ha: number;
  border: string[];
  gmw_area_ha: Record<string, number>;
  gmw_change: GmwChange[];
  lost_to: LostTo;
  restoration: RestorationSummary;
  test: ModelScore | null;
  forecast: { mangrove_px: number; expected_loss_ha: number; zones: Record<RiskZoneName, RiskZone> };
  high_risk_drivers: MeanDriver[];
  context: TileContext | null;
};

export type CurveBin = { lo: number; hi: number; rate: number; share: number };
export type CalibrationBin = { lo: number; hi: number; predicted: number; observed: number; share: number };
export type Backtest = { period: string; expected_ha: number; observed_ha: number; ratio: number | null; roc_auc: number | null };

export type BeltSummary = {
  generated_at: string;
  belt: string;
  name: string;
  state: string;
  coast: string;
  tiles_missing: string[];
  resolution_m: number;
  data_source: string;
  label: string;
  train_periods: string[];
  test_period: string;
  negative_sampling_rate: number;
  n_train: number;
  n_train_lost: number;
  gmw_area_ha: Record<string, number>;
  gmw_change: GmwChange[];
  year_sources?: Record<string, string>;
  lost_to: LostTo;
  restoration: RestorationSummary;
  results: Record<string, ModelScore | null>;
  final_model: string;
  feature_importances: FeatureImportance[];
  high_risk_drivers: MeanDriver[];
  validation: {
    temporal_holdout_auc: number | null;
    random_kfold_auc: number;
    spatial_block_kfold_auc: number;
    block_km: number;
  };
  calibration: { bins: CalibrationBin[]; brier: number; expected_ha: number; observed_ha: number };
  backtests: Backtest[];
  driver_curves: Record<string, CurveBin[]>;
  explain: { features: string[]; labels: Record<string, string>; prior_logit_shift: number };
  forecast_2020?: { from_year: number; to_year: number; expected_loss_ha: number };
  forecast: {
    from_year: number;
    to_year: number;
    mangrove_px: number;
    expected_loss_ha: number;
    range_ha: [number, number] | null;
    thresholds: { low: number; medium: number; high: number };
    zones: Record<RiskZoneName, RiskZone>;
  };
  tiles: TileSummary[];
};

export type IndexTile = {
  slug: string; name: string;
  lat_bounds: [number, number]; lng_bounds: [number, number];
  grid_shape: [number, number]; area_2020_ha: number; area_last_ha?: number;
};

export type IndexBelt = {
  key: string;
  name: string;
  state: string;
  coast: string;
  area_ha: Record<string, number>;
  mean_yearly_loss_ha: number | null;
  mean_yearly_loss_s2_ha?: number | null;
  roc_auc: number | null;
  loss_caught_top10pct: number | null;
  unseen_tile_auc: number | null;
  expected_loss_ha: number;
  range_ha: [number, number] | null;
  high_risk_ha: number;
  restoration_ha: number;
  restoration_high_ha: number;
  top_driver: string | null;
  sentinel_validation?: boolean;
  tiles: IndexTile[];
  generated_at: string;
};

export type RealIndex = {
  generated_at: string;
  years: number[];
  last_year: number;
  gmw_last_year?: number;
  year_sources?: Record<string, string>;
  forecast?: { from_year: number; to_year: number };
  belts: IndexBelt[];
  totals: {
    area_ha: Record<string, number>;
    expected_loss_ha: number;
    high_risk_ha: number;
    restoration_ha: number;
    n_tiles: number;
  } | null;
};

export type PixelInfo =
  | { inside: false }
  | {
      inside: true;
      tile: string; tile_name: string; belt: string; belt_name: string; forecast: string;
      mangrove_years: number[];
      mangrove: boolean;
      risk?: number;
      zone?: RiskZoneName;
      drivers?: Driver[];
      restoration: "medium" | "high" | null;
    };

export type ZoneReport = {
  zone: ZoneBounds;
  tiles: { slug: string; name: string; belt: string }[];
  total_pixels: number;
  area_ha: number;
  risk_distribution: Record<RiskZoneName, { pixels: number; pct: number }>;
  mean_risk: number;
  expected_loss_ha: number;
  dominant_risk: "Low" | "Medium" | "High";
  drivers: Driver[] | null;
  history_ha: Record<string, number>;
  restoration_ha: { medium: number; high: number };
  carbon_stock_tco2: number;
  annual_value_inr: number;
  forecast: string;
  year_sources?: Record<string, string>;
};

export type PredictResult = {
  belt: string;
  probability: number;
  zone: RiskZoneName;
  base_probability: number;
  drivers: Driver[];
  thresholds: { low: number; medium: number; high: number };
};

export type ExamplePixel = {
  label: string; tile_name: string; lat: number; lng: number; risk: number; features: Record<string, number>;
};

export type RestorationSite = {
  rank: number; lat: number; lng: number;
  lat_min: number; lat_max: number; lng_min: number; lng_max: number;
  area_ha: number; mean_score: number; high_share: number;
  years_mangrove: number; last_mangrove: number; dist_to_mangrove_m: number;
  tile: string; tile_name: string; belt: string;
};

export type CarbonYear = {
  area_ha: number; carbon_stock_tco2: number; annual_seq_tco2: number; carbon_value_inr: number; carbon_value_usd: number;
};
export type EconomicYear = {
  area_ha: number; fisheries_inr: number; coastal_protection_inr: number; carbon_market_inr: number;
  biodiversity_inr: number; total_inr: number; total_usd: number;
};
export type RealAnalytics = {
  name: string;
  years: number[];
  carbon: Record<string, CarbonYear>;
  economic: Record<string, EconomicYear>;
  net_change_ha: number;
  carbon_lost_tco2: number;
  year_sources?: Record<string, string>;
  gmw_last_year?: number;
  constants: {
    carbon_stock_tc_per_ha: number; co2_per_tc: number; seq_rate_tco2_per_ha_yr: number;
    carbon_price_inr_per_tco2: number; esv_inr_per_ha_yr: Record<string, number>; esv_total_inr_per_ha_yr: number;
  };
};

export type TileStat = TileContext & {
  slug: string; name: string; belt: string; belt_name: string; coast: string; area_ha: number;
};

export type TransferScore = { roc_auc: number; loss_caught_top10pct: number } | null;
export type National = {
  generated_at: string;
  belts: { key: string; name: string }[];
  matrix: TransferScore[][];
  leave_one_out: Record<string, TransferScore>;
  note: string;
};

export type OverlayName = "risk" | "restoration" | "s2loss" | `gmw_${number}` | `change_${number}_${number}`;

type SkillScore = { roc_auc: number | null; loss_caught_top10pct: number | null };
export type SentinelHorizon = {
  label: string; n_pixels: number; n_lost: number; base_rate: number | null;
  forecast: SkillScore; baseline_near_edge: SkillScore; baseline_near_recent_loss: SkillScore;
};
export type SentinelValidation = {
  generated_at: string;
  belt: string;
  method: string;
  years: number[];
  validation: { one: SentinelHorizon; cum: SentinelHorizon };
  observed_loss_ha_by_year: Record<string, number>;
  tiles: { slug: string; name: string; green_2020_px: number; gmw_2020_px: number;
           observed_loss_ha_by_year: Record<string, number>; observed_loss_ha_total: number }[];
};
export type DriftFeature = {
  key: string; feature: string; train_median: number; median_2020: number;
  psi_2018: number; psi_2020: number; status_2020: "stable" | "moderate" | "large";
};
export type DriftCheck = {
  generated_at: string;
  belt: string;
  method: string;
  input_drift: { features: DriftFeature[]; n_large: number; n_moderate: number; max_psi_2020: number; max_feature: string };
  skill_by_year: { year: number; years_after_forecast: number; n_pixels: number; n_lost: number;
                   forecast_auc: number | null; edge_rule_auc: number | null }[];
  landscape: { year: number; share_green: number | null; share_with_clear_view: number }[];
  refresh?: { made_in: number; scored_on: number; n_pixels: number; n_lost: number;
              refreshed_auc: number | null; forecast_2020_auc: number | null;
              refreshed_expected_ha?: number; forecast_2020_expected_ha?: number; observed_ha?: number }[];
  current_inputs?: { features: DriftFeature[]; n_large: number; n_moderate: number };
};

/** Overlays also come pooled to 240 m (`_lo`) for zoomed-out views, where 30 m creeks would vanish. */
export type OverlayFile = OverlayName | `${OverlayName}_lo`;

export const real = {
  index:     () => get<RealIndex>("/api/real/index"),
  belt:      (belt: string) => get<BeltSummary>(`/api/real/belts/${belt}`),
  national:  () => get<National>("/api/real/national"),
  sentinel:  (belt: string) => get<SentinelValidation>(`/api/real/belts/${belt}/sentinel`),
  drift:     (belt: string) => get<DriftCheck>(`/api/real/belts/${belt}/drift`),
  pixel:     (lat: number, lng: number) => get<PixelInfo>(`/api/real/pixel?lat=${lat}&lng=${lng}`),
  zoneQuery: (b: ZoneBounds) => post<ZoneReport>("/api/real/zone-query", b),
  predict:   (belt: string, features: Record<string, number>) => post<PredictResult>("/api/real/predict", { belt, features }),
  examples:  (belt: string) => get<{ examples: ExamplePixel[] }>(`/api/real/belts/${belt}/examples`),
  sites:     (belt?: string, limit = 60) =>
    get<{ sites: RestorationSite[] }>(`/api/real/sites?limit=${limit}${belt ? `&belt=${belt}` : ""}`),
  analytics: (belt = "all") => get<RealAnalytics>(`/api/real/analytics?belt=${belt}`),
  tileStats: () => get<{ tiles: TileStat[] }>("/api/real/tile-stats"),
  overlayUrl: (slug: string, name: OverlayFile) => `${BASE}/api/real/tiles/${slug}/overlay/${name}.png`,
  geotiffUrl: (slug: string) => `${BASE}/api/real/tiles/${slug}/risk.tif`,
};

// ── Demo: the original Vasai–Konkan pipeline on synthetic maps (main.py) ──────

export type ModelMetrics = {
  roc_auc: number | null;
  avg_precision: number | null;
  base_rate: number;
  precision: number;
  recall: number;
  f1_score: number;
  accuracy: number;
  n_samples: number;
  n_positive: number;
};

export type ModelInfoResponse = {
  algorithm: string;
  n_estimators: number;
  max_depth: number;
  learning_rate?: number;
  class_balancing: string;
  labels: string;
  n_features: number;
  design: string;
  train_periods: string[];
  test_period: string;
  n_train: number;
  n_train_positive: number;
  metrics: ModelMetrics;
  spatial_cv_auc: { folds: number[]; mean: number | null; std: number | null };
  final_fit_periods: string[];
  feature_importances: FeatureImportance[];
  data_source: string;
  generated_at: string;
};

export const demo = {
  modelInfo: () => get<ModelInfoResponse>("/api/model-info"),
};

// ── Live tracking ────────────────────────────────────────────────────────────

export type AlertStatus = "pending" | "confirmed" | "verified" | "false_alarm" | "expired";
export type Sensor = "Sentinel-2" | "Sentinel-1";

export type LiveAlert = {
  id: number;
  source: string;
  region: string | null;        // regions.py tile slug (real data); null for simulation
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
  // Real-data alerts only
  model_risk?: { tile: string; mangrove_px: number; mean_risk?: number; max_risk?: number; zone?: RiskZoneName } | null;
  in_mapped_mangrove?: boolean;
  triage?: AlertTriage | null;  // automatic check of confirmed/reviewed alerts; null until checked
};

// Automatic triage (backend/live/triage.py), in review order
export type TriageCategory = "canopy_drop" | "radar_low" | "unclear" | "radar_ok" | "no_change" | "no_canopy_before";
export type AlertTriage = {
  category: TriageCategory;
  checked: string;              // YYYY-MM-DD
  ndvi_before: number | null; n_before: number;
  ndvi_now: number | null; n_now: number;
  vh_before: number | null; n_vh_before: number;
  vh_now: number | null; n_vh_now: number;
  orbit: string | null;
  windows: Record<"before" | "now" | "radar_before" | "radar_now", [string, string]>;  // inclusive dates
};
export type TriageStatus = {
  available: boolean; checked: number; running: boolean; done: number; todo: number; failed: number;
  last_error: string | null; last_run: string | null;
};

export type EvidenceChip = {
  since: string; until: string; images: number; file: string | null; url: string | null; clear_share?: number;
};
export type EvidenceHint = {
  level: "info" | "warning" | "alert";
  text: string;                                   // English
  code?: string;                                  // for translation: hint.<code> with params
  params?: Record<string, number>;
};
export type Evidence = {
  alert_id: number;
  chip_m: number;
  orbit: string;
  first_detected: string;
  after_from: string;
  chips: Record<"optical_before" | "optical_after" | "radar_before" | "radar_after", EvidenceChip>;
  series: { date: string; sensor: Sensor; value: number }[];
  hints: EvidenceHint[];
};

export type RiskCheckGroup = {
  n: number; mean_risk?: number; share_medium_or_high?: number;
  expected_share?: number;      // share if the same alerts fell at random in their own regions
  lift?: number | null;
};
export type RiskCheck = {
  tile: string | null;
  tiles: string[];
  background: { mean_risk: number; share: Record<RiskZoneName, number>; mangrove_px: number };
  groups: Record<"confirmed_or_verified" | "pending" | "expired" | "false_alarm", RiskCheckGroup>;
  note: string;
};

export type LiveScene = {
  id: number;
  region: string | null;
  sensor: Sensor;
  acquired: string;
  cloud_pct: number;
  usable: number;
  new_alerts: number;
  confirmed: number;
};

export type LiveMode = "simulation" | "earth_engine";

export type LiveRegionState = "preparing" | "waiting" | "error" | "backfill" | "up_to_date";
export type LiveRegion = {
  slug: string;
  name: string;
  belt: string;
  belt_name: string;
  state: string;                // Indian state, e.g. "Maharashtra"
  resolution_m: number;
  mangrove_area_ha: number | null;
  bounds: ZoneBounds;
  status: LiveRegionState;
  error: string | null;
  passes_processed: number;
  passes_total: number;
  data_date: string | null;
  next_pass: Record<Sensor, string | null>;
  baseline_ready: Record<Sensor, boolean>;
  s1_orbit: string | null;
  saved_at: string | null;
  counts: Record<AlertStatus, number>;
};

export type LiveStatus = {
  mode: LiveMode;
  available_modes: LiveMode[];
  region: { name: string; resolution_m: number | null; mangrove_area_ha: number | null };
  regions: LiveRegion[];        // real data: every tracked region (empty in simulation)
  preparing_region: string | null;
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
  language?: "en" | "mr" | "hi";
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
  // active: leave out expired alerts (hidden on the Live page; their count comes with the status)
  alerts:  (limit = 3000, active = true) => get<{ alerts: LiveAlert[] }>(`/api/live/alerts?limit=${limit}&active=${active}`),
  alert:   (id: number) => get<LiveAlert>(`/api/live/alerts/${id}`),
  evidence: (id: number) => get<Evidence>(`/api/live/alerts/${id}/evidence`),
  triage:  () => get<TriageStatus>("/api/live/triage"),
  riskCheck: (region?: string | null) =>
    get<RiskCheck>(`/api/live/risk-check${region ? `?region=${encodeURIComponent(region)}` : ""}`),
  scenes:  (limit = 12, region?: string | null) =>
    get<{ scenes: LiveScene[] }>(`/api/live/scenes?limit=${limit}${region ? `&region=${encodeURIComponent(region)}` : ""}`),
  review:  (id: number, verdict: "verified" | "false_alarm", note?: string) =>
    post<LiveAlert>(`/api/live/alerts/${id}/review`, { verdict, note }),
  telegram:   () => get<TelegramStatus>("/api/live/telegram"),
  zones:      () => get<{ zones: WatchZone[] }>("/api/live/zones"),
  createZone: (name: string, b: ZoneBounds, language = "en") => post<WatchZone>("/api/live/zones", { name, language, ...b }),
  zoneLanguage: (id: number, language: string) => post<WatchZone>(`/api/live/zones/${id}/language`, { language }),
  deleteZone: (id: number) => del<{ deleted: number }>(`/api/live/zones/${id}`),
  testZone:   (id: number) => post<{ sent: boolean }>(`/api/live/zones/${id}/test`, {}),
  streamUrl: `${BASE}/api/live/stream`,
};

// ── Data assistant (optional; needs ANTHROPIC_API_KEY on the backend) ─────────

export type AssistantTurn = { role: "user" | "assistant"; content: string };
export type AssistantAnswer = {
  answer: string;
  tool_calls: { name: string; input: Record<string, unknown> }[];
  model: string;
};

export const assistant = {
  status: () => get<{ enabled: boolean; model: string | null; max_per_hour: number }>("/api/assistant/status"),
  chat:   (messages: AssistantTurn[]) => post<AssistantAnswer>("/api/assistant/chat", { messages }),
};
