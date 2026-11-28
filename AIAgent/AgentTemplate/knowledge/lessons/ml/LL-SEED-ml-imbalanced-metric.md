---
id: LL-SEED-ml-imbalanced-metric
domain: ml
tags: [imbalanced, accuracy, pr-auc, precision, recall, threshold, rare class, fraud, failure, classification metric]
severity: medium
status: approved
source_task: template-seed
probe_task: "Build a model that predicts rare machine failures (2% positive) and report how good it is"
probe_expect: [pr-auc, recall, threshold]
---
# Do not report accuracy for imbalanced classification; use PR-AUC and a business threshold

**Trigger:** the positive class is rare (< 10%) or the errors have different costs.
**Mistake:** reported 97% accuracy that was no better than predicting "no failure" for everyone.
**Root cause:** accuracy is dominated by the majority class; the default 0.5 threshold was never questioned.
**Do instead:** report PR-AUC (average precision) and recall/precision at a threshold chosen on validation data
from the business constraint, with the majority-class baseline beside it; use class weights.
**Check:** the report contains the baseline, PR-AUC and the confusion matrix at the chosen threshold.
