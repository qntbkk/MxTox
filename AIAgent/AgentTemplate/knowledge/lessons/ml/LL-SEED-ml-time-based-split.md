---
id: LL-SEED-ml-time-based-split
domain: ml
tags: [time series, forecasting, temporal, random split, timeseriessplit, rolling, lag features, future leakage]
severity: high
status: approved
source_task: template-seed
probe_task: "Forecast next month sales from three years of daily data and evaluate the model"
probe_expect: [time, split, past]
---
# Split time-ordered data by time and build features only from the past

**Trigger:** rows have timestamps and the model predicts the future (forecasting, failure in next N days).
**Mistake:** random train/test split and centered rolling means gave excellent test scores that collapsed in production.
**Root cause:** the model saw the future through shuffled rows and windows that included later values.
**Do instead:** test = the most recent period; TimeSeriesSplit/expanding-window backtests; lags and rolling windows
computed with `shift(1)` / `closed='left'` so they use only the past; compare with a seasonal-naive baseline.
**Check:** max(train timestamp) < min(test timestamp); every feature uses data up to t-1 only.
