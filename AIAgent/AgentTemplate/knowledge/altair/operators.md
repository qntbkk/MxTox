# Altair AI Studio operator catalog (common operators)

Class keys are the usual ones in recent RapidMiner/Altair versions. Extensions add a prefix
(`concurrency:`, `h2o:`, `python_scripting:`, `text:`, `operator_toolbox:`). If a key is
rejected ("unknown operator"), export a process from the installed Studio that uses the
operator and copy its `class` value. Record corrections as a lesson.

## Data access

| Operator | class | Key parameters / notes |
|---|---|---|
| Read CSV | `read_csv` | `csv_file`, `column_separators`, `first_row_as_names`, `encoding`, `date_format`; check types in the import wizard data set meta data |
| Read Excel | `read_excel` | `excel_file`, `sheet_number` or `sheet_selection`, `imported_cell_range`, `first_row_as_names` |
| Retrieve | `retrieve` | `repository_entry` like `//Local Repository/data/churn` |
| Store | `store` | `repository_entry` |
| Write CSV / Write Excel | `write_csv` / `write_excel` | file path parameter; use a macro for the folder |
| Read Database | `read_database` | needs a configured connection; never put passwords in the process XML |

## Roles, selection, cleaning

| Operator | class | Notes |
|---|---|---|
| Set Role | `set_role` | `attribute_name`, `target_role` (`label`, `id`, `weight`, `cluster`, or custom); `set_additional_roles` list for more |
| Select Attributes | `select_attributes` | `attribute_filter_type` (single, subset, regular_expression, value_type, no_missing_values ...), `attributes`, `invert_selection` |
| Filter Examples | `filter_examples` | `condition_class` or the newer `filters_list`; check the GUI for the version's parameter set |
| Replace Missing Values | `replace_missing_values` | `default` (average, minimum, zero, value ...); statistics-based: put inside validation |
| Remove Duplicates | `remove_duplicates` | attribute subset |
| Rename | `rename` | `old_name`, `new_name` |
| Generate Attributes | `generate_attributes` | `function_descriptions` list: name -> expression, e.g. `if([Age]>60,"senior","other")`, `date_diff([start],[end])` |
| Sample | `sample` | absolute/relative/probability; `use_local_random_seed` |
| Remove Useless Attributes | `remove_useless_attributes` | drops constant / near-constant / id-like attributes |
| Remove Correlated Attributes | `remove_correlated_attributes` | `correlation` threshold; fit inside validation if used for modelling |

## Type conversion and scaling

| Operator | class | Notes |
|---|---|---|
| Nominal to Numerical | `nominal_to_numerical` | `coding_type` dummy / effect / unique integers; outputs a preprocessing model; set `use_comparison_groups` and how to handle unknown values |
| Numerical to Polynominal | `numerical_to_polynominal` | e.g. a 0/1 label to nominal for classification |
| Nominal to Binominal | `nominal_to_binominal` | binominal label for two-class learners and Binominal Performance |
| Discretize by Binning / Frequency | `discretize_by_bins` / `discretize_by_frequency` | |
| Normalize | `normalize` | `method` Z-transformation / range transformation; outputs a preprocessing model |
| Principal Component Analysis | `principal_component_analysis` | numerical inputs only; fit inside validation |
| Date to Numerical | `date_to_numerical` | extract year, month, day of week ... |

## Modelling (classification / regression)

| Operator | class | Label | Inputs | Notes |
|---|---|---|---|---|
| Decision Tree | `concurrency:parallel_decision_tree` | nominal | mixed | `criterion`, `maximal_depth`, pruning |
| Random Forest | `concurrency:parallel_random_forest` | nominal (regression in newer versions) | mixed | `number_of_trees`, `maximal_depth` |
| Gradient Boosted Trees | `h2o:gradient_boosted_trees` | nominal or numerical | mixed | `number_of_trees`, `learning_rate`, `maximal_depth` |
| Deep Learning | `h2o:deep_learning` | both | numerical (converts nominal internally) | `hidden_layer_sizes`, `epochs`, `activation`; set `reproducible` + seed for stable results |
| Generalized Linear Model | `h2o:generalized_linear_model` | both | mixed | `family`, regularization |
| Logistic Regression | `h2o:logistic_regression` (or `logistic_regression`) | binominal | numerical | normalize first |
| Naive Bayes | `naive_bayes` | nominal | mixed | `laplace_correction` |
| k-NN | `k_nn` | both | numerical best | `k`, `measure_types`; normalize first |
| Support Vector Machine | `support_vector_machine` | binominal / numerical | numerical | normalize; two classes only (wrap with Polynomial by Binomial Classification) |
| Linear Regression | `linear_regression` | numerical | numerical | `feature_selection` |
| Neural Net | `neural_net` | both | numerical | normalize |
| Polynomial by Binomial Classification | `polynomial_by_binomial_classification` | multi-class wrapper for two-class learners | | |

## Validation and evaluation

| Operator | class | Notes |
|---|---|---|
| Split Data | `split_data` | `partitions` list of ratios, `sampling_type`, `use_local_random_seed` |
| Cross Validation | `concurrency:cross_validation` | `number_of_folds`, `sampling_type`, two subprocesses (training, testing) |
| Apply Model | `apply_model` | inputs `model`, `unlabelled data` |
| Performance (Classification) | `performance_classification` | accuracy, kappa, class precision/recall |
| Performance (Binominal Classification) | `performance_binominal_classification` | AUC, precision, recall, f-measure; needs a binominal label and the positive class |
| Performance (Regression) | `performance_regression` | RMSE, absolute error, squared correlation |
| Optimize Parameters (Grid) | `concurrency:optimize_parameters_grid` | parameter list `OperatorName.parameter`; put Cross Validation inside |
| Group Models | `group_models` | bundles preprocessing models + learner into one model |
| Explain Predictions | `model_simulator:explain_predictions` (extension-dependent) | local explanations |
| Weight by Information Gain / Correlation | `weight_by_information_gain` / `weight_by_correlation` | with Select by Weights |

## Clustering, association, utility

| Operator | class |
|---|---|
| k-Means | `concurrency:k_means` |
| DBSCAN | `dbscan` |
| FP-Growth / Create Association Rules | `concurrency:fp_growth` / `create_association_rules` |
| Multiply | `multiply` |
| Join / Append / Aggregate | `concurrency:join` / `append` / `aggregate` |
| Loop Values / Loop Attributes | `concurrency:loop_values` / `concurrency:loop_attributes` |
| Set Macro / Generate Macro / Extract Macro | `set_macro` / `generate_macro` / `extract_macro` |
| Execute Python | `python_scripting:execute_python` |
| Subprocess | `subprocess` |
| Log | `log` |
