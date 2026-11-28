# Industrial data: predictive maintenance, quality, sensors

## Problem types
| Question | Formulation | Typical method |
|---|---|---|
| Will this asset fail in the next N days? | binary classification per asset-day | GBM on rolling sensor features; label from failure log |
| How long until failure (RUL)? | regression / survival | GBM regression, Cox / random survival forest, 1D-CNN/LSTM on windows |
| Is the behaviour abnormal now? | anomaly detection | healthy-baseline models, PCA/autoencoder, control charts |
| Which process settings cause defects? | classification + explanation | GBM + SHAP, design of experiments |
| Forecast energy / load | time-series forecasting | GBM with lags/calendar, ETS |

## Data handling
- Join sensor time series with maintenance logs and failure records by asset id and time;
  check clock/time zone alignment between systems.
- Resample to a common frequency; mark sensor dropouts (don't treat 0 as a value if 0 means "offline").
- Exclude maintenance periods and the period right after repair from "healthy" training data.
- Failures are rare: use asset-level splits, PR-AUC, and lead-time evaluation.

## Features
Rolling mean/std/min/max/slope over several windows, time since last maintenance, cumulative
operating hours, counts of alarms, vibration: RMS, peak, crest factor, kurtosis, FFT band
energies around known fault frequencies (bearing BPFO/BPFI, gear mesh), temperature deltas
vs ambient, load-normalized values.

## Evaluation
Per-asset cross validation (new machines), lead time distribution of true alerts, alerts
per week the maintenance team can handle, cost of missed failure vs false alarm.

## Delivery
Scoring script that runs on new data daily, alert table with explanation (top deviating
features), and a monitoring note (data drift, retraining trigger).
