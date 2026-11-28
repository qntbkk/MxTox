# Imbalanced classes and anomaly detection

## Imbalanced classification
1. Use the right metric (PR-AUC, recall at precision) and a stratified split.
2. Start with class weights (`class_weight='balanced'`, `scale_pos_weight` in XGBoost =
   negatives/positives) before resampling.
3. If resampling (SMOTE, undersampling): ONLY inside the training folds
   (`imblearn.pipeline.Pipeline`), never before the split, never on validation/test.
4. Choose the decision threshold on validation data from the business constraint.
5. Calibrate probabilities if they are shown to users (resampling distorts them).

## Anomaly detection
| Data | Method |
|---|---|
| tabular, no labels | Isolation Forest (contamination = expected rate), LOF, robust z-score / MAD per feature |
| multivariate sensors | PCA reconstruction error, autoencoder, Mahalanobis distance on healthy baseline |
| time series | residuals of a forecast model (STL, ARIMA) with dynamic thresholds; change-point detection (ruptures) |
| few labels | semi-supervised: train on known-normal data only; validate with the labeled anomalies |

Fit the "normal" model on a clean, known-healthy period; tune thresholds for an alert rate
the team can handle; evaluate on labeled incidents (precision@k, recall, lead time).
Explain each alert (which features/sensors deviate most).
