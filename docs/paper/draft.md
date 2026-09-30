# Forecasting mangrove loss across India's coasts: honest validation, explanations and a Sentinel-2 forward test

*Draft. Team 3, Mangrove Monitor capstone. Methods: `methods.md`; tables: `results.md` (generated).*

## Abstract

We map mangrove extent and change for 25 regions covering India's six main mangrove
belts (377,243 ha in 2020) from Global Mangrove Watch (GMW) v3 at 30 m, train one
loss-risk model per belt on 2007–2018, and evaluate it the way it will be used. On a
held-out year (2018→19) XGBoost ranks next-year loss with ROC-AUC 0.84–0.96, and the
10% of mangrove it rates riskiest holds 56–89% of the year's loss; regions never seen in
training lose at most 0.09 AUC, and a model trained on the other five belts pooled stays
within 0.05 AUC of each belt's own model. Random cross-validation overstates skill by up
to 0.12 AUC. Against loss observed afterwards by Sentinel-2 (2021–2026), a different sensor
and method, the 2020 forecast scores 0.72–0.88 one year ahead, beating a simple
edge-distance rule in four of six belts; large planned clearings (e.g. near the Navi
Mumbai airport) are its main misses. A small U-Net with spatial context matches XGBoost
(within 0.025 AUC) but gives up per-pixel explanations, which TreeSHAP provides. A near-real-time
Sentinel-1/2 tracker keeps detecting loss through the monsoon, when no optical pass over
Mumbai was usable for three months.

## 1. Introduction

India holds about 4,990 km² of mangrove (Forest Survey of India 2021), spread from the
arid Gulf of Kachchh to the Sundarbans delta and the Andaman Islands. Maps of where
mangrove *was* are now routine; the questions a forest department asks are where it
is likely to go *next*, why, and whether a loss happening now can be caught in time.

An earlier version of this project answered the first question with a model whose
headline accuracy (96%) came from labels defined as a rule over the model's own inputs,
evaluated on a random split of spatially autocorrelated pixels over simulated maps.
Re-evaluated honestly (labels = observed loss, a later year held out) it scored close to
chance (ROC-AUC 0.55). This paper rebuilds the analysis on real data and keeps the
evaluation strict throughout:

1. Labels are observed change between real maps, and every feature is known at year *t*.
2. The headline test is a future year; we also hold out whole regions and whole belts.
3. We measure how much random cross-validation overstates skill on these data.
4. GMW ends in 2020, so we test the 2020 forecast against Sentinel-2 imagery of 2021–2026.

## 2. Study area and data

See `methods.md` (regions, layers) and Table 1 of `results.md` (extent and gross change
per belt). Gross change is an order of magnitude larger than net change in every belt:
mangrove is lost and regained each year, and a net figure hides the loss.

## 3. Methods

See `methods.md`.

## 4. Results

All numbers are from `results.md` (Tables 1–9).

**4.1 Extent and turnover.** (Table 1) The 25 regions held 383,598 ha of mangrove in 1996 and
377,243 ha in 2020 (−1.7%), with the Sundarbans alone at 210,951 ha. Net change hides
turnover: every belt loses and regains hundreds to thousands of hectares a year (e.g. the
Gulf of Kachchh loses 1,322 ha and gains 954 ha a year on average).

**4.2 Skill on a future year.** (Table 2) On the held-out year 2018→19 XGBoost reaches ROC-AUC
0.843 (Bhitarkanika–Mahanadi) to 0.957 (Sundarbans), always above both single-rule
baselines; the riskiest 10% of mangrove holds 56–89% of the year's loss. Logistic
regression, random forest and XGBoost stay within 0.012 AUC of each other in every belt:
the skill comes from the features, not the learner.

**4.3 New places and other belts.** Scoring each region with a model trained on its belt's
other regions costs 0.003–0.014 AUC in five belts and 0.086 in Bhitarkanika–Mahanadi, whose
two regions differ strongly. (Table 6) A model trained on the other five belts pooled scores
within 0.006–0.051 AUC of each belt's own model, so the features generalise across
ecosystems from the arid Kachchh coast to the Andaman Islands.

**4.4 Random cross-validation flatters.** (Table 3) Random 5-fold CV reports higher AUC than
the future year in five of six belts, by up to +0.12 (Bhitarkanika–Mahanadi); spatial-block CV
sits between the two. Neighbouring 30 m pixels are near-copies, so a random split lets the
model see the answers.

**4.5 Calibration and uncertainty.** (Table 4) Ranking is stable but the level of loss is not.
In every belt the held-out year had more loss than forecast (1.4–4.3×), which points to the
GMW 2019 map rather than to any one region; leave-one-period-out backtests span 0.23–4.3×
the expected loss. We therefore report each 2020→21 forecast with its backtest range
(all belts: 4,418 ha expected).

**4.6 Why pixels are at risk.** (Table 5) Distance to the mangrove edge is the leading driver
in four belts (odds ×1.4–3.6 for high-risk pixels; ×3.6 in the eroding Sundarbans);
proximity to recent loss leads in Bhitarkanika–Mahanadi, and distance to permanent water
in the Andaman Islands. Built-up land matters less than proximity to earlier loss at this
resolution.

**4.7 Deep learning with spatial context.** A small U-Net over ~2 km windows (three seeds,
mean probability) gains on Bhitarkanika–Mahanadi (0.867 vs 0.843) and Konkan (0.910 vs
0.897), ties on the Andaman Islands and Kachchh, and loses slightly on the Sundarbans and
Godavari–Krishna (−0.005, −0.006). Seed spread is 0.005–0.021 AUC. Spatial context helps
where the hand-built neighbourhood features are weakest, but not enough to give up
per-pixel TreeSHAP explanations.

**4.8 What happened after 2020.** (Table 7) Scored against loss that Sentinel-2 saw afterwards
(one region per belt, all six regions for Konkan), the 2020 forecast reaches AUC 0.72–0.88
for loss in 2021 and 0.63–0.90 for loss by 2025, beating the edge rule in four of six belts;
it loses where edge erosion is almost the whole story (Sundarbans, Bhitarkanika). Skill is
lower than on GMW labels: GMW "loss" includes edge flicker that the model learns, while
Sentinel-2 sees complete canopy removal. The largest post-2020 clearings on the Konkan
coast (25 ha at Malad creek, 10 ha next to the Navi Mumbai airport site, the Uran/JNPT port
area) are planned projects the features cannot foresee, and the case for live tracking.

**4.9 Where mangrove went, and where it could return.** (Table 8) Of 41,370 ha that were
mangrove in an earlier map but not in 2020, 47% is now open water most of the year
(erosion, or ponds) and almost none is mapped as built-up by the 100 m GHSL grid, which
under-counts small encroachments. 21,341 ha qualify as restoration candidates
(14,909 ha of high suitability).

## 5. Near-real-time detection through the monsoon

(Table 9) Over the Mumbai–Thane creeks from May to September 2026, Sentinel-2 delivered
13–15 passes a month but none usable from July to September (97–100% cloud), while
Sentinel-1 passed 2–3 times a month and was always usable; every alert opened in those
months came from radar. Radar alone, however, flags 7–10% of mangrove pixels every pass
from speckle and tides; requiring the same pixels to be low again on a later pass
(rather than a nearby cluster) cut unexplained confirmations from 624 to 11 in a
5-month test with 30 injected clearings, while still catching 25 of them. Reviewing the
first real alerts with before/after imagery showed two typical false-alarm modes: a
temporary radar drop that recovers after the monsoon flood, and mapped mangrove that was
already unvegetated before the monsoon (a map error or an older loss).

## 6. Discussion

- **Honest evaluation changes the story.** The same pipeline that reported 96% accuracy
  on simulated data scores ~0.9 ROC-AUC on real data, and its useful output is a ranking,
  not a yes/no map: the level of loss varies ±2× between years.
- **Features over learners.** Linear and tree models agree; the spatial CNN's gain shows
  that context beyond the hand-built 300 m / 1 km windows still carries signal.
- **Explainability as a requirement.** Forest staff need the reason for a flag; TreeSHAP
  odds factors give it per pixel, which the CNN cannot yet match.
- **Limitations.** GMW's maps come from different radars (JERS-1 for 1996, ALOS PALSAR for
  2007–2010, ALOS-2 PALSAR-2 for 2015–2020), so the 1996→2007 step mixes real change with
  sensor change and is never used for training. GMW's own classification errors propagate into labels; the 2020 map is
  the last one; GHSL misses small encroachments; carbon and ₹ values use literature
  constants; country borders follow LSIB approximately; Marathi/Hindi text needs review
  by native speakers.

## 7. Conclusion

Evaluated strictly, GMW-based models forecast where mangrove will be lost next with useful
skill across all of India's main belts, transfer between belts with little loss, and name
the reasons pixel by pixel; they do not forecast *how much* will be lost in a given year to
better than a factor of about two, and they cannot foresee planned clearings. Pairing the
forecast with near-real-time radar tracking, which works through the monsoon, covers both
the slow edge losses and the sudden ones.

## Data and code availability

All code is in this repository; the Earth Engine collections are public. Results tables
regenerate with `python -m historical.report`.
