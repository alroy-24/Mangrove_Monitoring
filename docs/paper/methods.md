# Methods (shared by the paper draft)

This file holds the method description in paper form; `draft.md` carries the
results, generated from the pipeline outputs. Both are kept in the repository so the
text and the numbers stay in step with the code.

## Study regions

India's mangrove belts were divided into 25 non-overlapping rectangular regions
("tiles") drawn around the Global Mangrove Watch (GMW) v3 2020 extent, surveyed at
100 m: the Konkan coast of Maharashtra (6 tiles), the Gulf of Kachchh (5), the Indian
Sundarbans (3), the Godavari–Krishna deltas (3), Bhitarkanika–Mahanadi (2) and the
Andaman Islands (6). Each tile is processed on its own 30 m latitude–longitude grid of
at most ~6 million pixels. On tiles bordering Bangladesh and Pakistan the neighbouring
country's side is removed with LSIB boundaries (unassigned coastal pixels take the
nearest country). Small mangrove patches outside the boxes (Goa, Karnataka, Kerala,
Tamil Nadu, the Nicobar Islands) are not covered.

## Data

| Layer | Source | Use |
|---|---|---|
| Mangrove extent 1996, 2007–2010, 2015–2020 | GMW v3 (Bunting et al. 2022), vector layers rasterised in Earth Engine | labels, history features |
| Built-up surface 1995–2020 (5-year epochs) | GHSL GHS-BUILT-S R2023A (Pesaresi & Politis 2023) | built-up distance and density |
| Yearly water classes 1984–2021 | JRC Global Surface Water yearly history (Pekel et al. 2016) | water occurrence in the 10 years before t |
| Elevation | NASADEM | elevation |
| Sentinel-2 L2A, Cloud Score+ | Copernicus; Pasquarella et al. (2023) | forward test after 2020, alert evidence, live optical passes |
| Sentinel-1 GRD VH | Copernicus | live radar passes |

All layers are sampled on each tile's grid with Earth Engine `computePixels`
(Gorelick et al. 2017).

## Prediction task and labels

For a pixel mapped as mangrove in GMW year *t*, the label is 1 if it is not mangrove at
*t+1* **and** still not mangrove at the following map, and 0 if it stays mangrove.
Pixels lost at *t+1* but back at the next map are dropped as map flicker. Only one-year
steps are used (2007→08, 08→09, 09→10, 15→16, 16→17, 17→18 for training; 2018→19,
checked against 2020, for testing).

## Features (known at year t)

Distance to the nearest pixel lost between the two previous maps; share of the ~300 m
neighbourhood lost then; distance to the mangrove edge; mangrove share within ~300 m;
number of earlier GMW maps in which the pixel was mangrove; distance to built-up land
(≥ 20% built) in the latest GHSL epoch at or before *t*; built-up share within ~1 km;
distance to water present in ≥ 75% of the 10 years before *t*; that pixel's water
occurrence over the same 10 years; NASADEM elevation. No feature uses information
from after *t*.

## Models and training

One model per belt, pooling its tiles. Every lost pixel is kept and stable pixels are
subsampled at a rate *r* (≤ 10%, lower on large belts to cap training size);
probabilities are corrected back with p' = p·r / (p·r + 1 − p), and every metric
weights sampled pixels by 1/*r*. Compared on the held-out year: two single-rule
baselines (closeness to recent loss; closeness to the edge), logistic regression (on
log-distances), random forest, XGBoost (Chen & Guestrin 2016; 400 trees, depth 6) and
a small U-Net (Ronneberger et al. 2015) that sees 64×64-pixel windows of the same
features plus the last three GMW maps.

## Validation

1. **Held-out year** (2018→19): ROC-AUC, average precision, and the share of the year's
   loss inside the 10% of mangrove rated riskiest.
2. **Held-out tile**: each tile scored by a model trained on the belt's other tiles.
3. **Validation-scheme comparison** on the training years: random 5-fold vs spatial
   5-fold over ~5.6 km blocks (Roberts et al. 2017; Ploton et al. 2020), against the
   held-out-year score.
4. **Calibration** of the corrected probabilities on the held-out year.
5. **Leave-one-period-out backtests** of total loss; their observed/expected ratios set
   the forecast range.
6. **Cross-belt transfer**: a model trained on one belt scored on every other belt's
   held-out year, and a model trained on all other belts pooled.
7. **Sentinel-2 forward test**: GMW ends in 2020, so the 2020→21 forecast is also scored
   against loss seen afterwards by a different sensor. Dry-season (January–April)
   Sentinel-2 median NDVI composites, cloud-masked with Cloud Score+ (cs ≥ 0.6), are
   built for 2020–2026; on GMW 2020 mangrove with NDVI ≥ 0.3 in 2020, a pixel is lost in
   year *Y* when NDVI < 0.2 in *Y* and *Y*+1.

## Explanations

Per-pixel TreeSHAP contributions (Lundberg et al. 2020) of the final XGBoost model, in
log-odds, with the sampling correction log *r* added to the bias; reported as odds
factors exp(φ).

## Near-real-time detection

Each Sentinel-2 (NDVI) and Sentinel-1 (VH) pass over a tracked tile is compared with a
per-sensor rolling baseline (median of the last six clear observations) and each
pixel's robust spread. Pixels whose drop exceeds 0.2 and twice their own spread form
8-connected clusters (≥ 7 pixels at 30 m) that open *pending* alerts; an alert is
*confirmed* when at least half of its own pixels are low again on a later pass, and
expires after two misses.

## Restoration candidates

Pixels mangrove in at least one GMW map before 2020 but not in 2020, not built-up
(GHSL 2020 < 20%), not permanent water (< 75% of 2010–19), ≤ 20 m elevation and within
1 km of 2020 mangrove, scored 0.4 × (share of earlier maps as mangrove) + 0.4 ×
exp(−distance/250 m) + 0.2 × (1 − built-up share within 1 km / 0.3), and grouped into
8-connected sites of ≥ 0.5 ha.

## References

- Bunting, P. et al. (2022). Global Mangrove Extent Change 1996–2020: Global Mangrove Watch Version 3.0. *Remote Sensing* 14(15), 3657.
- Chen, T., Guestrin, C. (2016). XGBoost: a scalable tree boosting system. *KDD '16*.
- Gorelick, N. et al. (2017). Google Earth Engine: planetary-scale geospatial analysis for everyone. *Remote Sensing of Environment* 202, 18–27.
- Lundberg, S.M. et al. (2020). From local explanations to global understanding with explainable AI for trees. *Nature Machine Intelligence* 2, 56–67.
- Pasquarella, V.J., Brown, C.F., Czerwinski, W., Rucklidge, W.J. (2023). Comprehensive quality assessment of optical satellite imagery using weakly supervised video learning. *CVPR Workshops*.
- Pekel, J.-F., Cottam, A., Gorelick, N., Belward, A.S. (2016). High-resolution mapping of global surface water and its long-term changes. *Nature* 540, 418–422.
- Pesaresi, M., Politis, P. (2023). GHS-BUILT-S R2023A: GHS built-up surface grid, derived from Sentinel-2 composite and Landsat, multitemporal (1975–2030). European Commission, JRC.
- Ploton, P. et al. (2020). Spatial validation reveals poor predictive performance of large-scale ecological mapping models. *Nature Communications* 11, 4540.
- Roberts, D.R. et al. (2017). Cross-validation strategies for data with temporal, spatial, hierarchical, or phylogenetic structure. *Ecography* 40, 913–929.
- Ronneberger, O., Fischer, P., Brox, T. (2015). U-Net: convolutional networks for biomedical image segmentation. *MICCAI*.
- NASA JPL (2020). NASADEM Merged DEM Global 1 arc second V001.
- Ministry of Environment, Forest and Climate Change (2019). Coastal Regulation Zone Notification, 2019.
