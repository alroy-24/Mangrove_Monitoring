<div align="center">

# Mangrove Monitor
### Forecasting, explaining and catching mangrove loss along India's coasts

**Global Mangrove Watch history at 30 m for India's eight mangrove belts, updated to 2026 with
Sentinel-2, a 2026→27 loss-risk
forecast for every mangrove pixel with the reasons behind it, restoration sites, and
near-real-time Sentinel-1/2 alerts with evidence imagery and Telegram notifications.**

![Next.js](https://img.shields.io/badge/Next.js-14-black?style=for-the-badge&logo=next.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.11+-3776AB?style=for-the-badge&logo=python&logoColor=white)
![Earth Engine](https://img.shields.io/badge/Google_Earth_Engine-4285F4?style=for-the-badge&logo=google&logoColor=white)
![XGBoost](https://img.shields.io/badge/XGBoost-SHAP-FF6600?style=for-the-badge)
![PyTorch](https://img.shields.io/badge/PyTorch-U--Net-EE4C2C?style=for-the-badge&logo=pytorch&logoColor=white)
![Leaflet](https://img.shields.io/badge/Leaflet-1.9-199900?style=for-the-badge&logo=leaflet&logoColor=white)

</div>

---

## What it does

| | |
|---|---|
| **History** | Mangrove extent 1996–2020 (Global Mangrove Watch v3) at 30 m for 34 regions in 8 belts: Konkan coast, Gulf of Kachchh, Sundarbans, Godavari–Krishna, Bhitarkanika–Mahanadi, Andaman Islands, South-west coast (Goa, Karnataka, Kerala) and Tamil Nadu coast. Gross loss and gain per period, and what replaced lost mangrove. |
| **Forecast** | One model per belt gives every mangrove pixel its chance of being lost within a year, judged on a year, regions and belts it never saw, and against Sentinel-2 imagery after 2020. |
| **Explanations** | Click any pixel or draw a zone: TreeSHAP shows which factors raise or lower the risk (distance to the edge, recent loss nearby, built-up land, water history, …). |
| **Restoration** | Former mangrove that is not now built-up or open water, scored and ranked into sites (CSV export). |
| **Live alerts** | Eight regions, one per belt (the one with the highest forecast loss), about 134,000 ha of mangrove. Every Sentinel-2 (optical) and Sentinel-1 (radar) pass is compared with a rolling per-pixel baseline; confirmed losses reach Telegram. Each alert has before/after imagery, a 12-month signal history with automatic hints, a CRZ-IA note and a printable report. An automatic check sorts confirmed alerts into a review queue (canopy dropped → check first; no canopy before → likely false alarm). |
| **For field staff** | Live page, alert reports and Telegram messages in English, मराठी and हिंदी; optional "Ask the data" assistant. |

![Dashboard](docs/screenshots/dashboard.png)

## Key results

Evaluated honestly: labels are observed loss between real maps, every feature is known at
year *t*, and the headline test is a future year (2018→19) the models never saw.
Full tables: [`docs/paper/results.md`](docs/paper/results.md) (generated from the pipeline).

<!-- KEY-RESULTS -->
The timeline runs **1996–2026**: GMW v3 maps to 2020, then GMW 2020 minus the loss Sentinel-2 has seen since
(complete canopy removal in two dry seasons running; 2026 provisional; gains after 2020 are not mapped).

| Belt | Mangrove 2020 | Mangrove 2026 | AUC, held-out year | AUC, unseen regions | Loss in riskiest 10% | Sentinel-2 forward test (1 yr) | Refreshed backtests 2022–25 (vs 2020 forecast) | Forecast 2026→27 |
|---|---|---|---|---|---|---|---|---|
| Konkan coast | 26,800 ha | 26,557 ha | 0.910 | 0.903 | 69% | 0.74 | 0.57–0.87 (0.52–0.75) | 129 ha (60–197) |
| Gulf of Kachchh | 31,689 ha | 31,405 ha | 0.904 | 0.896 | 60% | 0.80 | 0.86–0.91 (0.68–0.76) | 366 ha (276–462) |
| Sundarbans | 210,951 ha | 209,847 ha | 0.957 | 0.956 | 89% | 0.84 | 0.92–0.96 (0.76–0.83) | 1,194 ha (595–1,758) |
| Godavari–Krishna | 34,048 ha | 33,478 ha | 0.943 | 0.937 | 80% | 0.81 | 0.89–0.95 (0.77–0.78) | 377 ha (238–588) |
| Bhitarkanika–Mahanadi | 17,727 ha | 17,533 ha | 0.850 | 0.756 | 55% | 0.73 | 0.87–0.97 (0.79–0.81) | 160 ha (45–729) |
| Andaman Islands | 56,027 ha | 55,987 ha | 0.958 | 0.956 | 90% | 0.93* | 0.88–0.96 (0.86–0.93) | 409 ha (142–720) |
| South-west coast (Goa, Karnataka, Kerala) | 8,348 ha | 8,168 ha | 0.863 | 0.735 | 48% | 0.71 | 0.67–0.84 (0.50–0.73) | 70 ha (12–253) |
| Tamil Nadu coast | 5,492 ha | 5,323 ha | 0.803 | 0.718 | 38% | 0.65 | 0.78–0.88 (0.49–0.61) | 257 ha (102–540) |

- Random cross-validation overstates skill by up to **+0.11 AUC** (Bhitarkanika, South-west coast); a model trained on the other seven
  belts stays within **0.05 AUC** of each belt's own model.
- **The two southern belts (added 2026-11-18) are the weakest.** They are small (about 8,200 and 5,300 ha) and their
  GMW maps are noisy: in the South-west coast the simple "near recent loss" rule (0.91) beats the model (0.86) on the
  held-out year, and Tamil Nadu's map of Muthupet's sparse scrub swings by 15–20% between single years (so its
  "−45% since 1996" is map instability, not a measured trend). Refreshing with Sentinel-2 still helps most there
  (Tamil Nadu 0.78–0.88 vs 0.49–0.61). Read both as indicative.
- A U-Net with ~2 km of spatial context matches XGBoost (within 0.025 AUC); XGBoost stays the
  forecaster because every pixel's risk is explained with TreeSHAP. (U-Net numbers are from the run before the
  2026-10-01 feature fix below, and it was not run for the two southern belts.)
- The forward test uses loss seen by Sentinel-2 in 2021–22, a different sensor from the training
  maps, scored on all 34 regions; it beats a simple edge-distance rule in 6 of 8 belts (not Sundarbans or
  Bhitarkanika, where edge erosion is most of the loss). Its misses are mostly large planned clearings.
  *Andaman: only 31 lost pixels, indicative.
- **Drift check to 2026** (`python -m historical.drift`): the 2020 forecast ages slowly (Sundarbans 0.84 → 0.76,
  Kachchh 0.80 → 0.68 from one to five years out; level in Godavari–Krishna and the Andamans; fastest in the two
  southern belts, South-west 0.71 → 0.50 and Tamil Nadu 0.65 → 0.55; Konkan's 2025 loss, mostly planned clearings,
  is near chance for the forecast and the edge rule alike).
- **Refreshing wins the skill back:** the same model re-run each year on GMW 2020 minus the Sentinel-2 loss known
  by then ranks the next year's loss better than the ageing 2020 forecast in every belt and year. The 2026→27
  forecast is made the same way. Its hectares count loss as GMW does (including thinning and edge change); Sentinel-2
  sees only complete clearing, a quarter to a half of that in six belts (about the same in the South-west coast, far
  less in the Andamans), so read the hectares as an upper
  estimate and the map as the ranking that was validated.
- The *years as mangrove* input was out of its training range by construction; it is now a share of earlier maps
  (0–1), which also raised held-out AUC slightly in four belts.
- In the 2026 monsoon (June–August) only 24 of 170 Sentinel-2 passes over Mumbai were usable (mean cloud
  83–96%), against 59 of 67 Sentinel-1 passes; radar opened 9 in 10 of that season's alerts.
<!-- /KEY-RESULTS -->

The first version of this project reported "96% accuracy" from labels that were a rule
over the model's own inputs, on simulated maps. Evaluated properly it was near chance
(ROC-AUC 0.55); that pipeline is kept only as a labelled demo on the Model page.

## Screens

| Map: risk, extent, change, restoration | Alert report with satellite evidence |
|---|---|
| ![Map](docs/screenshots/map.png) | ![Alert report](docs/screenshots/alert-report.png) |
| **Risk by region, and why** | **Model evaluation** |
| ![Risk](docs/screenshots/risk.png) | ![Model](docs/screenshots/model.png) |

## Quick start (Windows)

**First time on a new machine.** You need Python 3.11+ and Node.js 18.17+.

```bat
pip install -r backend\requirements.txt -r mangrove_loss_prediction\requirements.txt
cd frontend && npm install --legacy-peer-deps && cd ..
copy .env.example backend\.env
```

The results the app serves (`mangrove_loss_prediction/outputs/real/`) are too large for git. Copy that folder from
a teammate's machine, or rebuild it with the [data pipeline](#re-running-the-data-pipeline) (needs Earth Engine,
takes a few hours). Without it the real-data pages have nothing to show (the API answers "Real-data outputs not
found").

**Every day:**

```bat
start.bat            REM production build, backend :8002, frontend :3000, opens the Live page
start.bat rebuild    REM after changing frontend code
run.bat              REM development mode with hot reload
```

`backend/.env`: `EE_PROJECT` (Earth Engine project; run `earthengine authenticate` once) and
`LIVE_SOURCE=earth_engine` for real satellite passes (the default, `simulation`, needs no account),
`TELEGRAM_BOT_TOKEN` for alerts, and optionally `ANTHROPIC_API_KEY` for the assistant. On a fresh machine the
real-data tracker starts empty and backfills the last 120 days on its first run. Ports 8000/8001 are left free on purpose.

## Re-running the data pipeline

```bash
cd mangrove_loss_prediction
python -m historical.run --download          # GMW + GHSL + JRC water + NASADEM for all 34 regions (resumable)
python -m historical.sentinel --download --belts all   # Sentinel-2 composites 2021-26 (before the models)
python -m historical.run                     # one model per belt, 2021-26 maps, 2026->27 forecast -> outputs/real/
python -m historical.run --national          # cross-belt transfer
python -m historical.sentinel --belts all    # Sentinel-2 forward test
python -m historical.drift                   # is the 2020 forecast still fit?
python -m historical.cnn --belts all         # U-Net comparison (CPU)
python -m historical.report                  # -> docs/paper/results.md
python -m pytest ../tests                    # fast checks, no Earth Engine needed
```

## How it works

```mermaid
flowchart LR
    subgraph EE["Google Earth Engine"]
        GMW["GMW v3 1996–2020"]; CTX["GHSL built-up · JRC water · NASADEM"]
        S2["Sentinel-2 + Cloud Score+"]; S1["Sentinel-1 VH"]
    end
    subgraph PIPE["historical/ (offline)"]
        F["features at year t"] --> M["belt models<br/>held-out year · held-out tile · CV comparison"]
        M --> O["forecast · TreeSHAP · restoration · overlays · GeoTIFF"]
        M --> V["Sentinel-2 forward test · U-Net · transfer"]
    end
    subgraph LIVE["backend/live (always on)"]
        D["rolling-baseline detector"] --> A["alerts: pending → confirmed → verified"]
        A --> T["Telegram · evidence · CRZ note"]
        A --> Q["automatic check → review queue"]
    end
    GMW --> F; CTX --> F; S2 --> V; S2 --> D; S1 --> D
    O --> API["FastAPI :8002"]; A --> API
    API --> UI["Next.js :3000<br/>Dashboard · Live · Map · Changes · Risk · Restore · Analytics · Predict · Model"]
```

## Project structure

```
mangrove_loss_prediction/
  regions.py            34 regions in 8 belts (boxes around the GMW 2020 extent)
  ee_auth.py            Earth Engine login: laptop credentials or a service-account key
  historical/           real-data pipeline: store, gmw, features, model, outputs, national,
                        sentinel, recent (2021-26 maps), drift, cnn, report, run
  realtime/             live detector, Earth Engine + simulated scene sources
  main.py, src/         original synthetic demo pipeline (kept for reference)
backend/
  api.py                FastAPI app (+ demo endpoints)
  historical_routes.py  /api/real/*: index, belts, overlays, pixel, zone-query, predict, sites, analytics
  live/                 /api/live/*: monitor, store (SQLite), evidence, triage, zones, Telegram, messages
  assistant.py          /api/assistant/*: optional Claude-backed Q&A over the data
  valuation.py          carbon and ecosystem-service constants
frontend/               Next.js 14 app (lib/api.ts typed client, lib/i18n.tsx EN/MR/HI)
docs/paper/             paper draft, methods, generated results
docs/SEM8_PLAN.md       Phase II (Semester 8) plan in plain language: what we build, who does what, when
docs/live_alert_desk_check_2026-11-18.csv   desk check of the 176 confirmed alerts
tests/                  pytest checks
start.bat, run.bat      Windows launchers (production / hot reload)
DEPLOY.md               GitHub Actions tracker (current), Docker Compose + Caddy deployment, service account
.github/workflows/      live-tracker.yml: scheduled tracking runs (backend/track_once.py)
```

## API (selected)

| Endpoint | What it returns |
|---|---|
| `GET /api/real/index` | belts, regions, national totals |
| `GET /api/real/belts/{belt}` | evaluation, forecast, drivers, restoration, per-region numbers |
| `GET /api/real/pixel?lat=&lng=` | one pixel's GMW history, forecast and TreeSHAP drivers |
| `POST /api/real/zone-query` | risk, drivers, area history, restoration and value in a box |
| `POST /api/real/predict` | the belt model on hand-set feature values, with contributions |
| `GET /api/real/tiles/{slug}/risk.tif` | forecast GeoTIFF (EPSG:4326) |
| `GET /api/live/stream` | Server-Sent Events: passes, alerts, status |
| `GET /api/live/alerts/{id}/evidence` | before/after chips, signal series, hints |
| `GET /api/live/triage` | progress of the automatic alert check (each alert carries its `triage`) |
| `GET /api/live/risk-check` | how live alerts compare with the forecast |

Interactive docs at `http://localhost:8002/docs`.

## Honest limitations

- GMW v3 ends in 2020. 2021–2026 are GMW 2020 minus Sentinel-2-observed loss: only complete clearing is caught,
  gains are not mapped (so post-2020 area can only fall), and 2026 rests on one dry season. The 2020→21 forecast is
  kept and checked against Sentinel-2; the current forecast is 2026→27. The level of loss varies about ±2× between
  years, so the useful output is the ranking.
- GMW's own mapping errors become label noise; GHSL (100 m) misses small encroachments.
- Carbon and ₹ values use literature constants per hectare; areas are measured.
- Country borders follow LSIB approximately; patches outside the 34 boxes are not covered (mainly the Gulf of
  Khambhat and south Gujarat, Kasaragod and the Nicobar Islands).
- Live tracking watches eight regions (`LIVE_REGIONS` in `backend/.env`), not all 34: each region adds Earth Engine
  quota and backfill time. The detector was tuned on the Mumbai creeks only.
- **Most confirmed alerts are not new clearing.** A desk check of all 176 confirmed alerts (2026-11-18,
  `docs/live_alert_desk_check_2026-11-18.csv`) found 2 real clearings; 82 sat on pixels with no green canopy
  before 2026 (mudflat, water or an older clearing inside the 2020 map), 30 showed no loss and 62 were unclear.
  Treat alerts as leads to review, not findings. Phase II adds a canopy mask and a learned alert verifier.
- The automatic alert check (`backend/live/triage.py`) uses fixed NDVI and radar thresholds checked against one desk
  review (2026-11-18); it orders the review queue and does not replace it.
- Marathi/Hindi translations should be reviewed by native speakers.

## Next: Phase II (Semester 8)

Our own yearly mangrove maps after 2020 (with regrowth), fewer false alarms, the cause of each loss, and a field
app so alerts get checked on the ground. The plan, in plain language: [`docs/SEM8_PLAN.md`](docs/SEM8_PLAN.md).

## Deployment

The live tracker runs on **GitHub Actions** every 6 hours and sends the watch-zone Telegram alerts
without any server; the laptop's copy of the site is view-only and syncs with it
([DEPLOY.md §6](DEPLOY.md#6-without-a-server-scheduled-runs-on-github-actions-current-setup)).
Hosting the whole app is also prepared ([DEPLOY.md](DEPLOY.md)): an Earth Engine service account,
Docker Compose on a small VM, HTTPS and a site password with Caddy.

## Team

Team 3 capstone project. Data: Global Mangrove Watch (Bunting et al. 2022), Copernicus
Sentinel-1/2, JRC GHSL and Global Surface Water, NASADEM, via Google Earth Engine.

## License

Academic research and conservation advocacy. GMW data is subject to its open-data licence. All other code: MIT.
