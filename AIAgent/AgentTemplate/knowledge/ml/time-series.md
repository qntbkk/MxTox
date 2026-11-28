# Time series: forecasting and temporal ML

## Rules
- Split by time. Test = the most recent period of the length you will forecast.
- Backtest with an expanding (or sliding) window: several origins, same horizon.
- Features at time t may use only data up to t - gap (the gap = data latency in production).
- Compare with naive (last value) and seasonal-naive baselines; report MASE.

## Preparation
Regular frequency (`asfreq`/`resample`), explicit handling of gaps (do not silently forward-fill
long gaps), time zone and DST handling, outlier marking (don't delete events that matter),
calendar features, holidays (Thailand: use the `holidays` package with country 'TH').

## Methods
| Situation | Method |
|---|---|
| one or few series, clear seasonality | ETS, SARIMA (statsmodels / statsforecast AutoARIMA), Prophet |
| many related series | global LightGBM with lags (t-1, t-7, t-28), rolling means, calendar, series id |
| multiple seasonalities | MSTL decomposition, TBATS, or GBM with Fourier terms |
| intermittent demand | Croston/TSB, or zero-inflated models |
| long history, many series | N-BEATS, N-HiTS, TFT, PatchTST (neuralforecast, darts) |
| probabilistic | quantile regression (LightGBM objective='quantile'), conformal intervals |

## Classification on time windows (e.g. failure in next 7 days)
Label each (entity, date) with the future outcome; features from a lookback window ending at
the date; split by date AND by entity if generalization to new machines matters; avoid
overlapping windows straddling the train/test boundary (purge a gap).

## Evaluate a forecast (demand, sales, load, many products)
MAE/RMSE per horizon step, MASE (scaled by the seasonal-naive error, comparable across
products of different volume), WAPE for aggregated demand, coverage of prediction intervals,
error by series segment (fast/slow movers). Always show the naive and seasonal-naive
baselines. Plot actual vs forecast for a few series in the report.
