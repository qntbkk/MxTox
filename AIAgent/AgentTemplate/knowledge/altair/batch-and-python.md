# Running Altair AI Studio processes headless, and Python interop

## Batch mode
The installation has a `scripts` folder (Windows: `rapidminer-batch.bat`). Find it:

```powershell
Get-ChildItem "$env:ALTAIR_AI_STUDIO_HOME\scripts"
& "$env:ALTAIR_AI_STUDIO_HOME\scripts\rapidminer-batch.bat"      # prints its usage
```

Typical use takes the process LOCATION, usually a repository path:

```powershell
& "$env:ALTAIR_AI_STUDIO_HOME\scripts\rapidminer-batch.bat" "//Local Repository/processes/churn_model"
```

Some versions also accept a process file path; check the usage text and record the command
that works in `memory/TASK-MEMORY.md`. To run a `.rmp` file from `workspace/`, copy it into a
repository folder (each repository is a folder on disk; the Local Repository is under the
user's profile, check Studio > Repository > right-click > Open in file browser), or follow the
usage text. Capture the output to a log and search for `ERROR`, `Exception`, and the
performance values. Memory: the scripts usually read an environment variable for the Java heap
(check the script text, e.g. `MAX_JAVA_MEMORY`).

If batch mode is not available, deliver a manual test script: open the process, press Run,
and the exact results the operator should see.

## Translating between Python and Altair
- Build and validate the model in Python first when the data is new; then mirror the pipeline in
  Altair with the same split and seed and compare metrics. Differences usually mean a different
  preprocessing step or a leaked statistic.
- sklearn `Pipeline` steps map to operators: SimpleImputer -> Replace Missing Values,
  OneHotEncoder -> Nominal to Numerical (dummy coding), StandardScaler -> Normalize (Z),
  train_test_split -> Split Data, cross_val_score -> Cross Validation, GridSearchCV ->
  Optimize Parameters (Grid) around Cross Validation.

## Execute Python operator
```python
import pandas as pd

def rm_main(data):          # one input port -> one DataFrame argument
    data['ratio'] = data['a'] / data['b'].replace(0, pd.NA)
    return data             # return several DataFrames as a tuple for several outputs
```
Requires the Python Scripting extension and a Python path configured in the preferences.
Roles (label, id) can be lost through Python: Set Role again after the operator.
