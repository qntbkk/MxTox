---
id: LL-20261119-data-contract-at-scoring
domain: ml
tags: [predict, scoring, inference, onehotencoder, handle_unknown, unseen-categories, data-contract, validation, out-of-range, csv]
severity: medium
status: approved
approved_by: z005d8eb 2026-11-19T14:24:30Z
source_round: D1
source_task: RealTestChurn
harvested: 2026-11-19T14:40:03Z
probe_task: "Build a batch scoring script that applies a trained sklearn pipeline with categorical and numeric features to new CSV files of loan applications."
probe_expect: [contract, unseen, data_ok, WARNING]
---
# Validate scoring input against a training data contract and flag violating rows

**Trigger:** a predict/score script applies a fitted model to new data (CSV, API) with categorical or bounded numeric features.
**Mistake:** `OneHotEncoder(handle_unknown="ignore")` silently zeroed unseen categories (payment_method=crypto), so garbage rows got a normal-looking probability (0.57); the operator reported it.
**Root cause:** handle_unknown="ignore" was used only to avoid crashes; nothing checked inputs at inference, and the artifact stored no record of what training data looked like.
**Do instead:** at training save a contract in the model artifact (allowed categories, numeric min/max with a margin, from TRAIN rows only). At scoring, check every row, add `data_ok` and `data_issues` columns to the output, print a summary WARNING (count + first rows) to stderr, keep missing values allowed if imputed. Support old artifacts by deriving categories from the encoder.
**Check:** a test feeds unseen categories and an extreme number and asserts data_ok==0 with the issue text, while a clean row stays data_ok==1; use values truly absent from training.
