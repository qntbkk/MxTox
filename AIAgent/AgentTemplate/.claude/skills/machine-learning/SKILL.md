---
name: machine-learning
description: Use when a task trains, evaluates, tunes or explains a classical ML model (classification, regression, clustering, anomaly detection, forecasting, recommendation) in Python with scikit-learn, XGBoost/LightGBM, statsmodels, or when choosing metrics and validation.
---

# Machine learning workflow

Reference: `knowledge/ml/` (workflow-and-validation, metrics, model-selection,
feature-engineering, time-series, imbalanced-and-anomaly) and `knowledge/industrial/` for
sensor / maintenance data. Check `memory/RELEVANT-LESSONS.md` first.

## 1. Frame the problem
- Target, unit of prediction (customer, machine-day, transaction), prediction time and what
  is known at that time (prevents leakage from the future).
- Problem type -> metric (see `knowledge/ml/metrics.md`). Agree the business threshold or
  cost of errors if one exists. Write both in `memory/PLAN.md`.
- A baseline you must beat: majority class / mean / last value / simple rule.

## 2. Look at the data (EDA script in `workspace/`, saved output)
Shape, dtypes, missing values, duplicates, target distribution, leakage suspects (columns
created after the event, IDs, near-perfect single-feature predictors), time range, groups
(same customer in many rows), outliers. Record facts in `memory/TASK-MEMORY.md`.

## 3. Split before fitting anything
- Hold out a test set once (stratified for classification; by time for temporal data; by
  group with GroupShuffleSplit/GroupKFold when rows share an entity).
- All preprocessing in an sklearn `Pipeline`/`ColumnTransformer` so it is fitted inside
  each CV fold only. Tune with CV on the training part; touch the test set once at the end.

## 4. Model
Start simple (linear/logistic, tree), then gradient boosting (LightGBM/XGBoost/
HistGradientBoosting) for tabular data. See `knowledge/ml/model-selection.md`.
Fix seeds. Use early stopping on a validation fold, never on the test set.

## 5. Evaluate honestly
- Test metric with a confidence interval (bootstrap) and the baseline next to it.
- Confusion matrix at the chosen threshold; calibration if probabilities are used.
- Error analysis by segment; check for leakage when results look too good.
- Explain: permutation importance / SHAP on the test set, partial dependence for key features.

## 6. Deliver
`workspace/` with `train.py` (or notebook + script), `predict.py`, saved model (`joblib`),
`requirements.txt` (pinned), `reports/metrics.json` + a short markdown report, tests for the
data contract and for `predict` on a sample. Document the exact commands in DELIVERY.md.

## Checklist before "ready"
- [ ] No preprocessing fitted outside the CV/training data
- [ ] Metric matches the business goal; baseline reported
- [ ] Seeds fixed; results reproduced by a second run
- [ ] Group/time structure respected in splits
- [ ] Predict script works on raw new data (same columns, unseen categories handled)
