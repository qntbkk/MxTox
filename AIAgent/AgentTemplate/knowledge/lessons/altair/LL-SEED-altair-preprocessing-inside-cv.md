---
id: LL-SEED-altair-preprocessing-inside-cv
domain: altair
tags: [altair, rapidminer, cross validation, normalize, nominal to numerical, leakage, group models, preprocessing model]
severity: high
status: approved
source_task: template-seed
probe_task: "Build an Altair AI Studio process that normalizes sensor data and evaluates a k-NN classifier with 10-fold cross validation"
probe_expect: [training subprocess, preprocessing model, group models]
---
# Fit Normalize / Nominal to Numerical inside the Cross Validation training subprocess

**Trigger:** an Altair AI Studio process scales, encodes, imputes or selects features and validates a model.
**Mistake:** Normalize placed before Cross Validation; performance looked better than on new data.
**Root cause:** the scaling statistics were computed on all rows, including the test folds (leakage).
**Do instead:** put Normalize (and other learning preprocessing) in the training subprocess, connect its
`preprocessing model` and the learner `model` to Group Models, and output the grouped model; Apply Model in the
testing subprocess then applies both to the test fold.
**Check:** no learning preprocessing operator connects into the `example set` port of Cross Validation.
