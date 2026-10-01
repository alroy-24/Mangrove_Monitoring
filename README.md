<div align="center">

# Mangrove Monitor
### Forecasting, explaining and catching mangrove loss along India's coasts

**Global Mangrove Watch history at 30 m for India's six main mangrove belts, a loss-risk
forecast for every mangrove pixel with the reasons behind it, restoration sites, and
near-real-time Sentinel-1/2 alerts with evidence imagery and Telegram notifications.**

![Next.js](https://img.shields.io/badge/Next.js-14-black?style=for-the-badge&logo=next.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.10+-3776AB?style=for-the-badge&logo=python&logoColor=white)
![Earth Engine](https://img.shields.io/badge/Google_Earth_Engine-4285F4?style=for-the-badge&logo=google&logoColor=white)
![XGBoost](https://img.shields.io/badge/XGBoost-SHAP-FF6600?style=for-the-badge)
![PyTorch](https://img.shields.io/badge/PyTorch-U--Net-EE4C2C?style=for-the-badge&logo=pytorch&logoColor=white)
![Leaflet](https://img.shields.io/badge/Leaflet-1.9-199900?style=for-the-badge&logo=leaflet&logoColor=white)

</div>

---

## What it does

| | |
|---|---|
| **History** | Mangrove extent 1996–2020 (Global Mangrove Watch v3) at 30 m for 25 regions in 6 belts: Konkan coast, Gulf of Kachchh, Sundarbans, Godavari–Krishna, Bhitarkanika–Mahanadi, Andaman Islands. Gross loss and gain per period, and what replaced lost mangrove. |
| **Forecast** | One model per belt gives every mangrove pixel its chance of being lost within a year, judged on a year, regions and belts it never saw, and against Sentinel-2 imagery after 2020. |
| **Explanations** | Click any pixel or draw a zone: TreeSHAP shows which factors raise or lower the risk (distance to the edge, recent loss nearby, built-up land, water history, …). |
| **Restoration** | Former mangrove that is not now built-up or open water, scored and ranked into sites (CSV export). |
| **Live alerts** | Every Sentinel-2 (optical) and Sentinel-1 (radar) pass is compared with a rolling per-pixel baseline; confirmed losses reach Telegram. Each alert has before/after imagery, a 12-month signal history with automatic hints, a CRZ-IA note and a printable report. |
| **For field staff** | Live page, alert reports and Telegram messages in English, मराठी and हिंदी; optional "Ask the data" assistant. |

![Dashboard](docs/screenshots/dashboard.png)

## Key results

Evaluated honestly: labels are observed loss between real maps, every feature is known at
year *t*, and the headline test is a future year (2018→19) the models never saw.
Full tables: [`docs/paper/results.md`](docs/paper/results.md) (generated from the pipeline).

<!-- KEY-RESULTS -->
| Belt | Mangrove 2020 | AUC, held-out year | AUC, unseen regions | Loss in riskiest 10% | Sentinel-2 forward test (1 yr) | Forecast 2020→21 |
|---|---|---|---|---|---|---|
| Konkan coast | 26,800 ha | 0.897 | 0.890 | 64% | 0.74 | 327 ha (114–457) |
| Gulf of Kachchh | 31,689 ha | 0.899 | 0.885 | 58% | 0.84 | 1,027 ha (449–1,559) |
| Sundarbans | 210,951 ha | 0.957 | 0.954 | 89% | 0.82 | 1,849 ha (778–3,074) |
| Godavari–Krishna | 34,048 ha | 0.943 | 0.934 | 80% | 0.81 | 461 ha (229–992) |
| Bhitarkanika–Mahanadi | 17,727 ha | 0.843 | 0.757 | 56% | 0.67 | 359 ha (84–1,552) |
| Andaman Islands | 56,027 ha | 0.954 | 0.948 | 87% | 0.92* | 395 ha (112–1,011) |

- Random cross-validation overstates skill by up to **+0.12 AUC**; a model trained on the other five
  belts stays within **0.05 AUC** of each belt's own model.
- A U-Net with ~2 km of spatial context matches XGBoost (within 0.025 AUC); XGBoost stays the
  forecaster because every pixel's risk is explained with TreeSHAP.
- The forward test uses loss seen by Sentinel-2 in 2021–22, a different sensor from the training
  maps, scored on all 25 regions; it beats a simple edge-distance rule in 4 of 6 belts (not Sundarbans or
  Bhitarkanika, where edge erosion is most of the loss). Its misses are mostly large planned clearings.
  *Andaman: only 31 lost pixels, indicative.
- **Drift check to 2026** (`python -m historical.drift`): the 2020 forecast ages slowly. One-year → five-year
  AUC is 0.82 → 0.72 in the Sundarbans and 0.83 → 0.68 in Kachchh, and stays level in Godavari–Krishna (0.81 → 0.76)
  and the Andamans (0.92 → 0.88). Konkan's 2025 loss, mostly large planned clearings, is at chance (0.51) for the
  forecast and the edge rule alike. Satellite greenness of 2020 mangrove is unchanged through 2026 (±5 points), so
  loss stays local. One input, *years as mangrove*, is out of its training range by construction (10 earlier maps
  in 2020, at most 7 in training).
- Through the 2026 monsoon no optical pass over Mumbai was usable for three months; radar raised
  every alert.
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

```bat
start.bat            REM production build, backend :8002, frontend :3000, opens the Live page
start.bat rebuild    REM after changing frontend code
run.bat              REM development mode with hot reload
```

`backend/.env` (copy from `.env.example`): `EE_PROJECT` (Earth Engine project; run
`earthengine authenticate` once), `LIVE_SOURCE=earth_engine`, `TELEGRAM_BOT_TOKEN`, and
optionally `ANTHROPIC_API_KEY` for the assistant. Ports 8000/8001 are left free on purpose.

## Re-running the data pipeline

```bash
cd mangrove_loss_prediction
python -m historical.run --download          # GMW + GHSL + JRC water + NASADEM for all 25 regions (resumable)
python -m historical.run                     # one model per belt -> outputs/real/
python -m historical.run --national          # cross-belt transfer
python -m historical.sentinel --download --belts all && python -m historical.sentinel --belts all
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
    end
    GMW --> F; CTX --> F; S2 --> V; S2 --> D; S1 --> D
    O --> API["FastAPI :8002"]; A --> API
    API --> UI["Next.js :3000<br/>Dashboard · Live · Map · Changes · Risk · Restore · Analytics · Predict · Model"]
```

## Project structure

```
mangrove_loss_prediction/
  regions.py            25 regions in 6 belts (boxes around the GMW 2020 extent)
  ee_auth.py            Earth Engine login: laptop credentials or a service-account key
  historical/           real-data pipeline: store, gmw, features, model, outputs, national,
                        sentinel, cnn, report, run
  realtime/             live detector, Earth Engine + simulated scene sources
  main.py, src/         original synthetic demo pipeline (kept for reference)
backend/
  api.py                FastAPI app (+ demo endpoints)
  historical_routes.py  /api/real/*: index, belts, overlays, pixel, zone-query, predict, sites, analytics
  live/                 /api/live/*: monitor, store (SQLite), evidence, zones, Telegram, messages
  assistant.py          /api/assistant/*: optional Claude-backed Q&A over the data
  valuation.py          carbon and ecosystem-service constants
frontend/               Next.js 14 app (lib/api.ts typed client, lib/i18n.tsx EN/MR/HI)
docs/paper/             paper draft, methods, generated results
tests/                  pytest checks
DEPLOY.md               Docker Compose + Caddy deployment, service account, access control
PROGRESS.md             running log of the upgrade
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
| `GET /api/live/risk-check` | how live alerts compare with the forecast |

Interactive docs at `http://localhost:8002/docs`.

## Honest limitations

- GMW v3 ends in 2020; the forecast is for 2020→21 and is checked against Sentinel-2 afterwards.
  The level of loss varies about ±2× between years, so the useful output is the ranking.
- GMW's own mapping errors become label noise; GHSL (100 m) misses small encroachments.
- Carbon and ₹ values use literature constants per hectare; areas are measured.
- Country borders follow LSIB approximately; small patches outside the 25 boxes are not covered.
- Live tracking watches one region at a time (Earth Engine quota); switch with `LIVE_REGION`.
- Marathi/Hindi translations should be reviewed by native speakers.

## Deployment

See [DEPLOY.md](DEPLOY.md): an Earth Engine service account, Docker Compose on a small VM,
optional HTTPS and password protection with Caddy.

## Team

Team 3 capstone project. Data: Global Mangrove Watch (Bunting et al. 2022), Copernicus
Sentinel-1/2, JRC GHSL and Global Surface Water, NASADEM, via Google Earth Engine.

## License

Academic research and conservation advocacy. GMW data is subject to its open-data licence. All other code: MIT.
