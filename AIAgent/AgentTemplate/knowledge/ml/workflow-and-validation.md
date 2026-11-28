# ML workflow and validation

## Leakage: the most common reason good-looking models fail
- Target leakage: a feature that is only known after the outcome (e.g. "refund_date" to predict
  churn, "repair_cost" to predict failure). Ask for each feature: is it known at prediction time?
- Train/test contamination: scaling, imputation, encoding, feature selection, SMOTE or PCA
  fitted on all data. Fix: sklearn Pipeline inside cross validation.
- Group leakage: the same customer/machine/patient in train and test. Use GroupKFold /
  GroupShuffleSplit.
- Temporal leakage: random split of time-ordered data. Use TimeSeriesSplit or a cut-off date;
  features computed only from the past (rolling windows with `closed='left'` / `shift(1)`).
- Duplicates across splits: deduplicate before splitting.
- Symptom: accuracy close to 100%, or one feature with huge importance. Investigate before reporting.

## Pipeline pattern (scikit-learn)
```python
from sklearn.compose import ColumnTransformer
from sklearn.pipeline import Pipeline
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.model_selection import StratifiedKFold, cross_validate, train_test_split
from sklearn.ensemble import HistGradientBoostingClassifier

num = X.select_dtypes('number').columns
cat = X.columns.difference(num)
pre = ColumnTransformer([
    ('num', Pipeline([('imp', SimpleImputer(strategy='median')), ('sc', StandardScaler())]), num),
    ('cat', Pipeline([('imp', SimpleImputer(strategy='most_frequent')),
                      ('oh', OneHotEncoder(handle_unknown='ignore', min_frequency=10))]), cat)])
model = Pipeline([('pre', pre), ('clf', HistGradientBoostingClassifier(random_state=42))])
X_tr, X_te, y_tr, y_te = train_test_split(X, y, test_size=0.2, stratify=y, random_state=42)
cv = StratifiedKFold(5, shuffle=True, random_state=42)
scores = cross_validate(model, X_tr, y_tr, cv=cv, scoring=['roc_auc', 'average_precision'])
```

## Choosing the validation scheme
| Data | Scheme |
|---|---|
| i.i.d. rows, enough data | stratified k-fold (5) on train + one held-out test |
| small data (< 1000 rows) | repeated stratified k-fold, no separate test or nested CV for tuning |
| groups (customer, machine, patient) | GroupKFold / StratifiedGroupKFold |
| time ordered | TimeSeriesSplit / expanding window, test = most recent period |
| hyperparameter tuning | nested CV, or CV on train + final test once |

## Hyperparameter tuning
RandomizedSearchCV or Optuna with the pipeline as estimator (parameters as `clf__max_depth`).
Limit the budget; record the search space and best parameters. Never tune on the test set.

## Reproducibility
`random_state` everywhere, pinned versions, data hash or row count logged, one command reruns.

## Reporting
Metric with a confidence interval (bootstrap the test set), baseline, confusion matrix at the
chosen threshold, segment analysis, top features (permutation importance), known limitations.
