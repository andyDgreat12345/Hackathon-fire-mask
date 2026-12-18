# Storey-count model: evaluated, not approved for operational prediction

Decision: **shadow only**. The single fixed Random Forest did not reach the predeclared
90% held-out source-label coverage criterion. Neither model establishes actual floor
labels, rescue locations or safe escape instructions.

## Inputs, split and model

There are193 positive integer OSM `building:levels` labels. These are community-reported
storey counts, not independently verified truth. Ten literal0 tags are retained as raw
source data but excluded from positive counts. GBA heights are a published model output,
not field measurements. Several major tower heights disagree strongly with current OSM.

A seed42 random permutation of sorted source IDs was saved **before fit**:
115 fit,39 calibration,39 held-out. There was no hyperparameter search, source-label
correction after scoring, or model selection from held-out results. The model uses only
four features, in this order:

`[gba_height_m, area_m2, perimeter_m, compactness]`

Area is polygon outer area minus holes; perimeter includes outer/hole boundaries.
Coordinates are projected to a local metre grid centred at114.06E,22.54N.
Compactness is `4*pi*area/perimeter^2`. IDs, coordinates, names, source-reported heights
and floor-count tags are excluded as predictive features.

Fixed learner:128 RandomForestRegressor trees, maximum depth6, minimum leaf3,
max_features1.0, random_state42, n_jobs1. Fit only uses the115 fit rows. For each method,
absolute residuals on the39 calibration rows produce an independent split-conformal
radius at the finite-sample90% quantile. Held-out predictions are scored after those
values are fixed. No intervals are narrowed using reported counts.

## One-time held-out results against source labels

| Metric | Random Forest | Raw GBA height /3.2 baseline |
| --- | ---: | ---: |
| Held-out records |39|39|
| Mean absolute count error |3.443 storeys|4.765 storeys|
| RMSE |5.769 storeys|7.853 storeys|
| Rounded exact source count |13/39 (33.3%)|2/39 (5.1%)|
| Rounded within2 storeys |23/39 (59.0%)|17/39 (43.6%)|
| Source label inside interval |35/39 (89.74%)|37/39 (94.87%)|
| Predeclared at least90% criterion |**Failed**|Passed|
| Mean candidate count |22.82|32.18|
| Calibration radius |12.64556 storeys|18.82832 storeys|

The baseline passes coverage with an extremely broad interval. That is not useful exact
floor identification. RF improves average point error but misses the coverage criterion.
For held-out source counts of30 or more (12 records), RF covers9/12=75%, with MAE6.46;
the baseline covers11/12=91.7%, with MAE5.66 and mean interval width37.83 candidate counts.
Tall-building performance therefore remains a material failure.

All39 held-out records happen to lie within the four fit-feature min/max ranges.
Across the complete1,521-building inventory,1,459 are in range and62 are outside;
those62 must be Unknown under the declared feature guard. These range checks do not
establish statistical in-distribution membership or per-building calibrated confidence.

A same-area random split cannot demonstrate spatial transfer to another neighbourhood.
Conformal interpretation additionally depends on exchangeability. Labels can be wrong,
refer to a podium or omit mechanical levels. Ground-truth validation, numbered floor
labels and per-floor elevations are absent. Do not imply certification or measured
firefighter/response-time benefits from these model metrics.

## Portable artifact and checks

`floor-count-model.json` includes version, feature specification/order, projection,
fit min/max,128 compact trees, calibration radius, source provenance/licenses, frozen
parameters and held-out metrics. It records the full-source GBA SHA256 verification.
Each node is `[left_child,right_child,feature_index,threshold,leaf_value]`;
`left_child == -1` identifies a leaf. Average the128 leaf values. Compare `<=` after
converting features to float32, matching sklearn (`Math.fround` in JavaScript).
Apply feature min/max checks to the original raw values before float32 conversion.
Unknown on missing, nonfinite or out-of-range features.

The independent plain-tree evaluator matched sklearn on all1,521 vectors with maximum
absolute difference2.84e-14. `floor-count-parity-probes.json` retains all vectors/expected
values. `floor-count-sklearn-probes.json` contains100 direct sklearn predictions covering
feature extremes, four tall buildings and seed42 random fill. Its generation reproduced
every frozen tree node exactly; this was a reproducibility/parity check, not new model
selection or another held-out tuning pass.

Files:

- `train_floor_count.py`: fixed fit/calibration/one-time evaluation/export
- `floor-count-split-audit.json`: split IDs and exact feature/label rows saved before fit
- `floor-count-evaluation.json`: detailed metrics, every held-out prediction, worst cases
- `floor-training-requirements.txt`: exact package versions
- `export_sklearn_probes.py`, `export_floor_probes.py`: runtime parity artifacts
- `height-source-comparison.json`: all62 source-height comparisons, not ground truth

Runtime: Python3.14.7, numpy2.5.5, scikit-learn1.9.1, CPU only. No LLM, model API or GPU.
The source features/labels retain GBA CC BY-NC and OSM ODbL provenance; these artifacts
do not confer commercial deployment rights or remove source licensing obligations.
