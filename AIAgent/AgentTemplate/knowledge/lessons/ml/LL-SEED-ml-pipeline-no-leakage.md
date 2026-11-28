---
id: LL-SEED-ml-pipeline-no-leakage
domain: ml
tags: [scikit-learn, pipeline, leakage, scaler, imputer, smote, cross validation, preprocessing, columntransformer]
severity: high
status: approved
source_task: template-seed
probe_task: "Train a classifier on a CSV with missing values and imbalanced classes and report cross-validated scores"
probe_expect: [pipeline, inside, fold]
---
# Put every fitted preprocessing step in a Pipeline evaluated inside each CV fold

**Trigger:** scaling, imputation, encoding, feature selection, PCA or resampling (SMOTE) before model evaluation.
**Mistake:** StandardScaler/SMOTE fitted on the full dataset before cross validation; scores dropped on new data.
**Root cause:** statistics and synthetic samples leaked information from validation rows into training.
**Do instead:** sklearn `Pipeline`/`ColumnTransformer` (imblearn `Pipeline` for SMOTE) passed to `cross_validate`;
split the test set off first and fit only on training data, inside each fold.
**Check:** no `.fit`/`.fit_transform` call on X before the split; resampling exists only inside the pipeline.
