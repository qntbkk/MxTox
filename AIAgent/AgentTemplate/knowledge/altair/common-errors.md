# Altair AI Studio: common errors and their fixes

## The input example set has no label / "label attribute missing"
Cause: no Set Role before the learner, Cross Validation or Performance; or the label was
removed by Select Attributes (special attributes are kept only if `include_special_attributes`).
Fix: Set Role (`target_role` = label) directly after loading; check special attributes survive.

## Learner does not have sufficient capabilities: polynominal / binominal / numerical attributes
Cause: SVM, Linear/Logistic Regression, Neural Net need numerical attributes; some learners
need a binominal label (two classes); regression learners need a numerical label.
Fix: Nominal to Numerical (dummy coding) and Normalize for numerical-only learners; Nominal to
Binominal or Polynomial by Binomial Classification for two-class learners; Numerical to
Polynominal when a 0/1 label was read as integer but the task is classification.

## Missing values not supported
Fix: Replace Missing Values (inside the validation training subprocess if it uses averages),
or Filter Examples (`no_missing_attributes`) with a documented reason, or a learner that
handles missing values (trees, GBT).

## Too optimistic performance (data leakage)
Cause: Normalize, feature selection, PCA, imputation, or target-based encoding fitted on the
whole data before Split Data / Cross Validation; ID-like attributes used as features; the label
derived from a feature; time series shuffled.
Fix: fit preprocessing inside the training subprocess and apply the preprocessing model in
testing (Group Models); Set Role `id` on identifiers; time-ordered split for temporal data
(Split Data with `linear sampling`, or a sliding window validation).

## Apply Model: model / unlabelled data input missing, or "expected model but received example set"
Cause: a port left unconnected or connected to the wrong output (`example set` instead of `model`).
Fix: every learner's `model` port to Apply Model `model`; the test data to `unlabelled data`.

## Attributes in test data differ from training ("attribute X missing" when applying)
Cause: different preprocessing in scoring vs training; dummy coding of a category not seen in
training; renamed columns.
Fix: apply the SAME preprocessing models (grouped) to new data; handle unknown categories in
Nominal to Numerical; keep column names stable.

## Performance (Binominal Classification) error or wrong positive class
Cause: label has more than two values, or is not binominal; positive class taken from the
internal mapping, not the business definition.
Fix: Nominal to Binominal; set the positive class explicitly; report precision/recall for it.

## Results change every run
Cause: no seeds. Fix: process `random_seed`, `use_local_random_seed` on Split Data, Cross
Validation, Sample, Random Forest, Deep Learning (`reproducible` = true).

## Process works in the GUI but fails in batch mode
Causes: repository path differs for the batch user; extension not loaded; file paths relative
to the GUI working directory; not enough memory.
Fix: absolute repository location or macro for file paths; check the batch log for extension
loading; increase memory (environment variable such as `MAX_JAVA_MEMORY`, check the script).

## Read CSV types wrong (numbers as polynominal, dates as text)
Fix: set the column types in the `data_set_meta_data_information` (wizard) or convert after
loading; set the decimal character and date format; check a sample with a Python probe.

## Execute Python fails
Causes: Python Scripting extension not installed; Python path not configured; packages missing
in that environment; `rm_main` not returning a DataFrame.
Fix: configure the Python path in preferences; install the packages in that environment; return
`pandas.DataFrame` objects (tuple for several outputs).
