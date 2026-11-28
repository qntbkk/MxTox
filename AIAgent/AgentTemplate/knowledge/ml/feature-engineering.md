# Feature engineering for tabular data

## Numerical
Log/Box-Cox for skewed positive values (linear models); ratios and differences that carry
domain meaning; binning only for interpretability; clip extreme outliers (winsorize) with limits
fitted on training data. Trees don't need scaling; linear, k-NN, SVM, neural nets do.

## Categorical
| Cardinality | Encoding |
|---|---|
| low (< 15) | one-hot (`handle_unknown='ignore'`) |
| medium/high | target encoding with CV (sklearn `TargetEncoder`, fitted inside the pipeline), frequency encoding, CatBoost native |
| ordinal meaning | ordinal encoding with explicit order |
Never target-encode with statistics from the full dataset.

## Dates and times
Year, month, day of week, hour, holiday flag, days since event, cyclic encoding (sin/cos) for
hour/month in linear/NN models. Durations between events. Convert time zones explicitly.

## Aggregations (customer/machine level)
Counts, sums, means over windows (last 7/30/90 days) computed ONLY from data before the
prediction time. Use `groupby().rolling()` with `closed='left'` or shift by one period.

## Text fields in tabular data
Length, keyword flags, TF-IDF top terms, or sentence embeddings reduced with PCA.

## Missing values
Missingness can be informative: add `is_missing` indicators. Impute with median/most frequent
inside the pipeline; trees in LightGBM/XGBoost/HistGB handle NaN natively.

## Feature selection
Remove constant/duplicate columns, IDs, leakage suspects. Use permutation importance on
validation data or L1 regularization; do selection inside CV. Fewer, meaningful features
generalize better and are easier to explain.
