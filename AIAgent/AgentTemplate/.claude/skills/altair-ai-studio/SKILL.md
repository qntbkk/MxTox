---
name: altair-ai-studio
description: Use when a task involves Altair AI Studio (formerly RapidMiner Studio) - building, fixing or running .rmp processes, operators, repositories, cross validation, Execute Python, batch runs, or translating a Python/ML workflow into an Altair process.
---

# Altair AI Studio (RapidMiner) processes

Altair AI Studio is the renamed RapidMiner Studio (Altair acquired RapidMiner in 2022).
A process is an XML file (`.rmp`) of operators connected through ports. You build the XML
in `workspace/processes/`, run it in batch mode to prove it works, and the operator opens it
in the Studio GUI (File > Import Process, or copy into the repository folder).

## Before you write any XML

1. Read `knowledge/altair/process-xml.md` (structure, ports, connections, macros) and
   `knowledge/altair/common-errors.md` (what breaks most often). Check `memory/RELEVANT-LESSONS.md`.
2. Look for real processes first: `task/inputs/*.rmp`, the repository folders, and the
   installation (`$env:ALTAIR_AI_STUDIO_HOME`). Copy the `version`/`compatibility` values and
   operator `class` keys from a process exported by THIS installation; they are authoritative.
   The class keys in `knowledge/altair/operators.md` are the usual ones; verify unknown ones.
3. Find how to run headless on this PC: list `$env:ALTAIR_AI_STUDIO_HOME\scripts\` and read the
   usage of `rapidminer-batch.bat` (run it without arguments). Record the working command in
   `memory/TASK-MEMORY.md`. See `knowledge/altair/batch-and-python.md`.

## Building rules (each one comes from a real failure)

- Set Role first: label (and id) before any learner, Cross Validation or Performance operator.
- Match label type to the task: nominal label for classification, numerical for regression
  (convert with Numerical to Polynominal / Nominal to Numerical as appropriate).
- Learners that need numerical inputs (SVM, Linear/Logistic Regression, Neural Net, Deep
  Learning, k-NN distance on mixed data): add Nominal to Numerical and Normalize.
- Everything that LEARNS from data (Normalize, Nominal to Numerical with unseen values,
  feature selection, PCA, imputation by model) goes INSIDE the training subprocess of Cross
  Validation, and its preprocessing model is applied in the testing subprocess (Apply Model,
  or Group Models to bundle preprocessing + model). Doing it before validation leaks test data.
- Missing values: Replace Missing Values (inside validation if it uses statistics) or a learner
  that handles them. Check with the Statistics view / a Python probe first.
- Every model output must reach an Apply Model `model` port; every Apply Model needs both
  `model` and `unlabelled data` connected; Performance needs `labelled data`.
- Use the right Performance operator: Binominal Classification (AUC, precision/recall for the
  positive class), Classification (multi-class accuracy, kappa), Regression (RMSE, MAE, R^2).
  Set the positive class explicitly when the business cares about one class.
- Reproducibility: process-level `random_seed`; `use local random seed` on Split Data and
  sampling operators when the result must be stable.
- No absolute personal paths in the delivered process: use repository entries or a macro
  (`%{data_dir}`) defined in the process context, and document it in DELIVERY.md.
- Connect the final outputs to the process result ports (`result 1`, `result 2` ...).
- Keep operator names unique and meaningful; the XML `connect` lines reference names.

## Verifying

1. Validate the XML is well formed (PowerShell `[xml](Get-Content file.rmp -Raw)`).
2. Check every `connect` references existing operator names and real ports of those operators.
3. Run it in batch mode and capture the log; look for `ERROR`/`Exception`, and for the
   performance vector values. If batch mode is unavailable, say so and give the operator a
   precise manual test (open, run, expected numbers) in DELIVERY.md.
4. Cross-check the model quality in Python (same split/seed) when the numbers look suspicious.

## Execute Python inside a process

Needs the Python Scripting extension and a configured Python (Settings > Preferences >
Python Scripting). The script defines `rm_main(data)` taking/returning pandas DataFrames.
Prefer native operators when they exist; use Python for what Altair lacks. Pin the packages
the script needs in `workspace/requirements.txt`.

## Application wrapper (required)

The operator must be able to run the process without opening the Studio: `START.ps1` in the task
root opens a run panel (or a menu for `app_wrapper = "cli"`) that takes the input file, runs the
process in batch mode with that file as a macro, and shows the result tables. Check the licence
first and print a plain message when the licence server is unreachable.
See `knowledge/general/application-wrapper.md`.

## Deliver

`workspace/processes/<name>.rmp`, sample data or the repository path, the run command,
the expected performance numbers, and screenshots or a step list for opening it in the GUI.
