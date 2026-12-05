# Mangrove Monitor, Phase II: the Semester 8 plan in plain language

This is our Semester 8 proposal rewritten so the whole team can follow it: what we are building, why, in what
order, and where each part goes in the code. The formal version (college format, with names and roll numbers) is
kept outside this public repo. If the two ever disagree, the submitted formal version wins.

**Formal title:** *Mangrove Monitor – Phase II: Deep-Learning Mangrove Mapping, Verified Near-Real-Time Loss
Alerts and Driver Attribution for India's Coastline*

---

## The plan in one minute

**What works now (Phase I, Semester 7).** The app maps mangroves in 34 regions across 8 coastal belts (about 96%
of India's mangrove), forecasts which pixels will be lost next year, explains each forecast, and watches 8 regions
live with Sentinel-1/2 satellites, sending Telegram alerts in English, Marathi and Hindi.

**What doesn't work well yet.** Four problems:

| # | Problem | What it means in practice |
|---|---|---|
| 1 | **No map after 2020 shows regrowth** | Global Mangrove Watch (GMW) stops at 2020. Our 2021–2026 maps are "GMW 2020 minus the loss Sentinel-2 saw", so the area can only go down. Plantations and regrowth are invisible. |
| 2 | **Too many false alarms** | In our desk check of 18 Nov 2026, only **2 of 176** confirmed alerts were real new clearing. **82** were on pixels that had no green canopy to begin with (mudflat, water, old clearing). |
| 3 | **Alerts don't say *what* happened** | An alert says "vegetation dropped", not "turned into a fish pond" or "built over", and not whether that breaks coastal law. |
| 4 | **Nothing is checked on the ground** | No alert has been verified in the field, so the system cannot learn from the people who use it. |

**What Phase II builds.** One work package (WP) per problem, plus one to tie it together:

| WP | In one line | Fixes |
|---|---|---|
| **WP1** | Train our own model to make yearly mangrove maps for 2021–2026, showing gain as well as loss, and cover the missing 4% | Problem 1 |
| **WP2** | Ignore pixels with no canopy, add a model that scores how likely each alert is real, and go live in every region | Problem 2 |
| **WP3** | Label each confirmed loss with its cause (fish pond, construction, erosion, dieback) and flag losses inside protected zones | Problem 3 |
| **WP4** | An offline field app and a two-way Telegram bot so officers and citizens can check alerts; every answer becomes training data | Problem 4 |
| **WP5** | Join everything in the app, measure it against Phase I, write the paper and the Sem 8 report | All |

---

## WP1: Our own yearly mangrove maps, 2021–2026

**Goal:** a map of where mangrove is for every year from 2021 to 2026, made by our own model, that can show
mangrove *appearing* as well as disappearing.

**What we actually do**

1. **Get the satellite images.** For each region and each year, ask Earth Engine for one cloud-free picture of the
   dry season (January to May): the *median* of all Sentinel-2 passes, with clouds removed by Cloud Score+.
   Bands: blue, green, red, near-infrared, two short-wave infrared (B2–B4, B8, B11, B12) plus NDVI, NDWI and the
   Mangrove Vegetation Index. Add a yearly Sentinel-1 radar median (VV and VH), and the elevation and water layers
   we already use. Everything goes on the same 30 m grid as Phase I.
2. **Train a U-Net.** Use the 2020 pictures as input and GMW 2020 as the answer key. Cut the images into 256 × 256
   patches. Keep separate areas for training, validation and testing in every belt, so the test is on places the
   model never saw.
3. **Make the maps.** Run the trained model on 2021–2026. A pixel only counts as changed if the change is still
   there the next year (so 2026 stays provisional).
4. **Add the missing 4%.** New regions for the Gulf of Khambhat and south Gujarat, the Nicobar Islands, and the
   edges of existing belts.
5. **Rebuild the forecast** on the new maps and compare it with Phase I.

**How we know it worked**

- F1 and IoU on the held-out test tiles.
- Our state totals versus the India State of Forest Report (ISFR) 2021 and 2023.
- A sample of pixels the model calls loss or gain, checked by eye on dated imagery.
- It must beat two simple baselines: a random forest on the same pixels, and a plain threshold on the Mangrove
  Vegetation Index.

**Done when:** GeoTIFF maps for 2021–2026 for every region, plus an accuracy report.

**Where in the code**

- `mangrove_loss_prediction/historical/sentinel.py`: already downloads Sentinel-2 composites (start here).
- `mangrove_loss_prediction/historical/cnn.py`: the U-Net from the Phase I comparison, a starting point for the
  mapping model.
- `mangrove_loss_prediction/historical/recent.py`: today's 2021–2026 maps (GMW 2020 minus Sentinel-2 loss). WP1
  replaces these.
- `mangrove_loss_prediction/regions.py`: add the new regions here.

**Needs:** the RTX 5060 laptop for training; about 50 GB free disk for the yearly composites.

---

## WP2: Fewer false alarms, every region live

**Goal:** most alerts that reach Telegram should be real, and we should be able to say *how many* are real, per
region, with numbers.

**What we actually do**

1. **Canopy mask.** Only watch pixels that are mangrove in the latest WP1 map **and** were green (NDVI above a
   floor set per belt) in the last dry season. In the desk check this alone would have removed 82 of the 176
   alerts. Until the WP1 maps are ready, use GMW 2020 plus NDVI.
2. **Alert verifier.** A model that gives each alert a score from 0 to 1: *how likely is this real loss?*
   - **What it looks at:** greenness (NDVI) and radar (VH) before and after, whether the drop lasts, cloud cover,
     water index, distance to the mangrove edge, and the belt.
   - **Examples of real loss:** clearings Sentinel-2 has already seen in 2021–2026, fake clearings we inject into
     real satellite passes, and alerts that reviewers confirmed.
   - **Examples of false alarms:** alerts reviewers marked as false alarms, and unchanged mangrove on the same dates.
   - **Model:** gradient boosting (XGBoost) with calibrated scores (a score of 0.8 should be right about 80% of
     the time), tested one region at a time.
   - It replaces today's fixed-threshold check. Low-scoring alerts stay in the review queue and are not sent to
     Telegram. The queue shows the alerts the model is *least sure about* first, because reviewing those teaches it
     the most (active learning).
3. **Every region live.** Phase I measured about 1.3 Earth Engine compute-seconds per Sentinel-2 pass and 3.7 per
   Sentinel-1 pass, well inside the free tier, so all regions can be tracked.
4. **Optional:** if NISAR (the new NASA–ISRO L-band radar) data for India is public during the semester, test it
   as an extra input.

**How we know it worked**

- **Precision** per region: take a fresh, mixed sample of confirmed alerts and check them (desk and field).
- **Recall** and **detection delay**: inject fake clearings into real passes and see how many we catch, and how
  fast (the Phase I method).
- Score the old (Phase I) and new (Phase II) detectors the same way, side by side.

**Done when:** the verifier runs in the app, every region is live, and we have a precision/recall table, Phase I
versus Phase II.

**Where in the code**

- `backend/live/triage.py`: today's fixed-threshold automatic check. The verifier replaces its rules.
- `docs/live_alert_desk_check_2026-11-18.csv`: the 176-alert desk check. First labels for the verifier.
- `mangrove_loss_prediction/realtime/detector.py`: the live detector (the canopy mask goes here).
- `mangrove_loss_prediction/realtime/gee_source.py`: fetches the live satellite passes.
- `backend/live/monitor.py`: runs the tracker; regions come from `LIVE_REGIONS` (`mangrove_loss_prediction/config.py`,
  overridable in `backend/.env`).

---

## WP3: What replaced the mangrove

**Goal:** an alert that reads like *"3 ha converted to aquaculture, inside CRZ-IA"* instead of *"vegetation
dropped"*.

**What we actually do**

1. **Label examples.** Pick a few hundred loss patches from all belts. Look at each one on dated high-resolution
   imagery (Esri Wayback, Google Earth's history slider) and label it: **aquaculture pond**, **construction or
   reclamation**, **open water or erosion**, **dieback**, or **unknown**. Two of us label the same patches
   separately, and we report how often we agree (Cohen's kappa).
2. **Train a classifier.** Describe each patch by:
   - its satellite signal *after* the loss (water, built-up and soil indices; radar brightness and texture),
   - its shape (fish ponds are rectangles; erosion is ragged),
   - what is nearby: built-up land (GHSL), roads (OpenStreetMap), channels.

   Random forest / XGBoost, tested on belts it was not trained on.
3. **Show it in the app.** Add the 50 m mangrove buffer from the CRZ Notification 2019 and protected-area boundaries
   (WDPA) to the existing CRZ-IA note. A new **Drivers** page shows loss by cause, belt and year. Alerts, reports
   and Telegram messages name the cause.

**How we know it worked:** accuracy per cause on held-out belts, and the two labellers' agreement.

**Done when:** a labelled dataset of loss causes, the trained classifier, and the Drivers page.

**Where in the code**

- `mangrove_loss_prediction/historical/outputs.py`: Phase I already estimates what replaced lost mangrove *per
  belt*, from 2020 land cover. WP3 does it *per alert*.
- `backend/live/monitor.py` and `backend/live/routes.py`: where alerts get their CRZ note today.
- `frontend/app/`: add a `drivers/` page next to `map/`, `risk/` and the others.

---

## WP4: Field and citizen loop

**Goal:** alerts get checked on the ground, and every check makes the models better.

**What we actually do**

1. **Field app.** A web app you can install on a phone that **works offline** (a progressive web app). A field
   officer downloads the alerts and map tiles for an area, walks to each alert with GPS, records a verdict, a note
   and geotagged photos, and syncs when back online. Each verdict becomes a training label for WP2 and WP3.
2. **Two-way Telegram bot.** Commands in English, Marathi and Hindi:
   - `/status`: how the tracker is doing,
   - `/alerts`: recent alerts in your watch zone,
   - `/report`: a citizen sends a photo and location, which goes into the review queue as a citizen report.
3. **Logins and roles.** Reviewer, field officer and admin, with an audit trail of who decided what. Native speakers
   review the Marathi and Hindi text.
4. **Pilot.** Ask the Mangrove Cell / Mangrove Foundation of Maharashtra or a local NGO to try the app on Mumbai
   alerts. If that doesn't work out, we check accessible Mumbai creek alerts ourselves.
5. **Deploy** on a small cloud VM using the Docker set-up from Phase I (`DEPLOY.md`), because phones in the field
   must be able to reach the app.

**Done when:** the field app and bot work, the app is online, and at least one field pilot has happened.

**Where in the code**

- `backend/live/telegram.py`, `backend/live/messages.py`: today's one-way Telegram messages.
- `backend/live/zones.py`: watch zones.
- `backend/live/store.py`: the SQLite database (add users, roles, verdicts, photos).
- `frontend/lib/i18n.tsx`: all English/Marathi/Hindi text.
- `DEPLOY.md`, `docker-compose.yml`, `deploy/Caddyfile`: deployment.

---

## WP5: Put it together, measure it, write it up

1. Join WP1–WP4 in the web app: new maps on the Map and Changes pages, verifier score and cause on every alert, the
   Drivers page, the field app.
2. Extend the automated tests (`tests/`).
3. Measure the whole system against Phase I: map accuracy, forecast skill, alert precision / recall / delay per
   region, cause accuracy, and number of field verdicts collected.
4. Write the research paper (target: an IEEE remote-sensing conference such as InGARSS, or a remote-sensing journal)
   and the Semester 8 report. The Phase I paper draft is in `docs/paper/`.

---

## Timeline (tentative, to be lined up with the Sem 8 academic calendar)

| Month | WP1 Maps | WP2 Alerts | WP3 Causes | WP4 Field loop | WP5 |
|---|---|---|---|---|---|
| **Dec 2026** | Sentinel-1/2 yearly composites for all regions and the new tiles | Canopy mask | Labelling guide | Field app design | |
| **Jan 2027** | U-Net training and validation | | Label the loss patches | Logins, roles, audit trail | |
| **Feb 2027** | Maps 2021–2026; retrained forecast | Alert verifier | | Field app and Telegram bot | |
| **Mar 2027** | | Every region live; precision study | Cause model, CRZ/WDPA flags, Drivers page | Deployment and field pilot | |
| **Apr 2027** | | | | | Evaluation vs Phase I; paper; Sem 8 report and final presentation |

**What waits on what**

- WP2's canopy mask works best on the WP1 maps. Start with GMW 2020 + NDVI and switch when WP1 is ready.
- WP2's verifier and WP3's classifier learn from WP4's field verdicts. Start with the desk-check and reviewer labels.
- WP5 needs everything, so April is evaluation and writing only, no new features.

---

## Who does what

The proposal does not assign owners. Agree on a lead for each WP and fill this in:

| WP | Lead | Helps | Skills it needs |
|---|---|---|---|
| WP1 Maps | | | Earth Engine, PyTorch (U-Net), raster data (rasterio/NumPy), a GPU |
| WP2 Alerts | | | Python backend, XGBoost/scikit-learn, Earth Engine |
| WP3 Causes | | | Careful image labelling, scikit-learn/XGBoost, a Next.js page |
| WP4 Field loop | | | Next.js/TypeScript (offline app), FastAPI/SQLite, Telegram bot, Docker |
| WP5 Paper + report | everyone | | Writing, tables and figures |

WP3 labelling needs **two** people labelling the same patches separately.

---

## What we hand in at the end

- Yearly mangrove maps of India, 2021–2026 (GeoTIFF), with an accuracy report.
- The alert verifier and a per-region precision table (Phase I vs Phase II).
- A labelled dataset of loss causes.
- The field app and the Telegram bot.
- The updated Mangrove Monitor web app.
- A research paper and the Semester 8 report.

---

## Words you'll see

| Term | Plain meaning |
|---|---|
| **Belt / region** | India's coast is split into 8 belts (e.g. Konkan, Sundarbans), each split into regions (boxes). 34 regions in total. |
| **GMW** (Global Mangrove Watch v3) | Public maps of the world's mangroves up to 2020. Phase I's answer key. |
| **Sentinel-2** | European optical satellite, 10–20 m pixels, a pass every few days. Can't see through cloud. |
| **Sentinel-1** | European radar satellite. Sees through cloud (important in the monsoon). VV and VH are its two signals. |
| **NISAR** | New NASA–ISRO radar satellite (L-band, sees deeper into the canopy). Optional for us. |
| **NDVI** | Greenness from red and near-infrared light. High = healthy leaves; low = bare, built-up or water. |
| **NDWI / MVI** | A water index and the Mangrove Vegetation Index, built the same way from other bands. |
| **Cloud Score+** | Google's per-pixel "how clear is this" score, used to drop cloudy pixels. |
| **Median composite** | Many passes combined into one picture by taking the middle value per pixel, which removes clouds and noise. |
| **U-Net** | A deep-learning model that labels every pixel of an image (here: mangrove or not). |
| **Held-out** tiles / years / belts | Data kept away from training and used only for testing, so the score is honest. |
| **F1, IoU** | Map accuracy scores, 0 to 1, higher is better. |
| **ROC-AUC** | How well a model ranks risky pixels above safe ones. 0.5 = coin flip, 1 = perfect. |
| **Precision** | Of the alerts we send, the share that are real. |
| **Recall** | Of the real clearings, the share we catch. |
| **Detection delay** | Days from a clearing happening to our alert. |
| **Injected clearings** | A fake clearing pasted into real satellite data to test whether the detector catches it. |
| **Canopy mask** | Only watch pixels that are mangrove *and* actually green. |
| **Alert verifier** | The WP2 model that scores each alert "how likely is this real". |
| **Calibrated score** | A score of 0.8 means "right about 80% of the time". |
| **Active learning** | Show reviewers the cases the model is least sure about, so each review teaches it the most. |
| **Cohen's kappa** | How much two labellers agree beyond chance (1 = always, 0 = no better than chance). |
| **CRZ / CRZ-IA** | Coastal Regulation Zone Notification 2019. CRZ-IA is the most protected class. It includes mangroves, and a 50 m buffer around mangrove patches larger than 1,000 m². |
| **WDPA** | World Database on Protected Areas: boundaries of sanctuaries and national parks. |
| **ISFR** | India State of Forest Report (Forest Survey of India): official mangrove area per state, our cross-check. |
| **GHSL / OSM** | Global Human Settlement Layer (built-up land) and OpenStreetMap (roads). |
| **Esri Wayback** | An archive of past high-resolution satellite basemaps: see a place as it was on a given date. |
| **PWA** (progressive web app) | A website you can install on a phone that keeps working offline. |
| **MISHTI** | The government scheme for planting mangroves. Our gain maps can track it. |
| **TreeSHAP** | Explains which inputs pushed a pixel's forecast up or down (already in the app). |

---

## Your first week

1. Clone the repo and start the app (see **Quick start** in the [README](../README.md)). Open
   `http://localhost:3000` and look at the Live, Map and Risk pages.
2. Read **Key results** and **Honest limitations** in the README. Phase II fixes those limitations.
3. Set up Earth Engine (`earthengine authenticate`). WP1, WP2 and WP3 all need it.
4. Run the tests: `cd mangrove_loss_prediction && python -m pytest ../tests` (no Earth Engine needed).
5. Open `docs/live_alert_desk_check_2026-11-18.csv`: the desk check behind WP2.
6. Pick your WP and read the files listed under **Where in the code**.
