# Choosing metrics

## Classification
| Situation | Primary metric | Also report |
|---|---|---|
| Balanced classes, equal error costs | accuracy, macro F1 | confusion matrix |
| Imbalanced (positive < 10%) | PR-AUC (average precision), recall at fixed precision | ROC-AUC, precision/recall at the chosen threshold |
| Ranking quality / threshold chosen later | ROC-AUC | PR-AUC |
| Probabilities used for decisions | log loss, Brier score | calibration curve (CalibratedClassifierCV) |
| Different error costs | expected cost at the chosen threshold | the cost matrix used |
| Multi-class | macro F1 (all classes matter), weighted F1 (frequent matter) | per-class recall |

Accuracy on imbalanced data is misleading: 95% accuracy when 95% are negatives is the
baseline. Choose the threshold on validation data from the business requirement (e.g. recall
>= 0.9), not 0.5 by default.

## Regression
| Situation | Metric |
|---|---|
| Errors in the target unit, robust to outliers | MAE |
| Large errors are worse | RMSE |
| Relative error, target > 0 and not near 0 | MAPE (avoid near zero), sMAPE |
| Explained variance | R^2 (report with MAE/RMSE, never alone) |
| Skewed positive target | RMSLE or model log(target) |
| Forecasting | MASE vs naive/seasonal-naive forecast |

## Clustering
Silhouette, Davies-Bouldin for internal quality; stability across seeds/bootstraps; and a
business check: are the clusters describable and actionable (profile table per cluster).

## Anomaly detection
With some labels: PR-AUC, precision@k (alerts per day the team can handle), recall of known
incidents, detection lead time. Without labels: alert rate, stability, expert review of the
top-k anomalies.

## Ranking / recommendation
NDCG@k, MAP@k, recall@k, hit rate; plus coverage and diversity; evaluate on a time-based split.

## Deep learning specifics
Vision classification: top-1/top-5 accuracy, per-class recall. Detection: mAP@0.5:0.95.
Segmentation: IoU / Dice. NLP classification: macro F1. Generation: task-specific (BLEU/ROUGE
are weak; prefer human or LLM-judge evaluation with a rubric). Speech: WER.
