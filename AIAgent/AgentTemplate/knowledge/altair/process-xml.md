# Altair AI Studio process XML (.rmp)

Altair AI Studio (formerly RapidMiner Studio) stores a process as XML. Version numbers below
are examples; copy the `version` and `compatibility` values from a process exported by the
installed Studio (File > Export Process) because operator behaviour can depend on them.

## Skeleton

```xml
<?xml version="1.0" encoding="UTF-8"?><process version="10.4.000">
  <context>
    <input/>
    <output/>
    <macros>
      <macro><key>data_dir</key><value>C:/data</value></macro>
    </macros>
  </context>
  <operator activated="true" class="process" compatibility="10.4.000" expanded="true" name="Process">
    <parameter key="logverbosity" value="init"/>
    <parameter key="random_seed" value="2001"/>
    <process expanded="true">
      <!-- operators -->
      <!-- connect lines -->
      <portSpacing port="source_input 1" spacing="0"/>
      <portSpacing port="sink_result 1" spacing="0"/>
    </process>
  </operator>
</process>
```

## Operators

```xml
<operator activated="true" class="read_csv" compatibility="10.4.000" expanded="true"
          height="68" name="Read CSV" width="90" x="45" y="85">
  <parameter key="csv_file" value="%{data_dir}/churn.csv"/>
  <parameter key="column_separators" value=","/>
  <parameter key="first_row_as_names" value="true"/>
</operator>
```

- `class` is the operator key (see `operators.md`). `name` must be unique in its subprocess;
  connections refer to it. `x`, `y`, `width`, `height` are only GUI layout.
- Parameters are `key`/`value` strings. Lists use `<list key="..."><parameter key="a" value="b"/></list>`;
  enumerations use `<enumeration key="..."><parameter key="..." value="..."/></enumeration>`.
- Operators with subprocesses (Cross Validation, Optimize Parameters, Loop, Subprocess)
  contain one `<process expanded="true">` child per subprocess, in a fixed order.

## Connections

```xml
<connect from_op="Read CSV" from_port="output" to_op="Set Role" to_port="example set input"/>
<connect from_op="Set Role" from_port="example set output" to_op="Cross Validation" to_port="example set"/>
<connect from_op="Cross Validation" from_port="performance 1" to_port="result 1"/>
```

- Without `to_op`, `to_port="result N"` goes to the process output (results shown after a run).
- Without `from_op` inside a subprocess, `from_port` is the subprocess's own input
  (e.g. `training set` in the Cross Validation training subprocess); without `to_op` the
  `to_port` is the subprocess's output (e.g. `model`, `performance 1`).
- An input port can have only one connection. Use Multiply to feed one output to several
  operators.

## Common port names (verify against the GUI if unsure)

| Operator | Inputs | Outputs |
|---|---|---|
| Read CSV / Read Excel / Retrieve | - | `output` |
| Set Role, Select Attributes, Filter Examples, Replace Missing Values, Generate Attributes | `example set input` | `example set output`, `original output` |
| Normalize, Nominal to Numerical | `example set input` | `example set output`, `original output`, `preprocessing model` |
| Split Data | `example set` | `partition 1`, `partition 2`, ... |
| Learners (Decision Tree, Random Forest, k-NN, Naive Bayes, GBT, Deep Learning ...) | `training set` | `model`, `example set` (some also `weights`) |
| Apply Model | `model`, `unlabelled data` | `labelled data`, `model` |
| Performance (any) | `labelled data`, `performance` (optional) | `performance`, `example set` |
| Cross Validation | `example set` | `model`, `example set`, `test result set`, `performance 1` |
| Group Models | `models in 1`, `models in 2`, ... | `model out` |
| Multiply | `input` | `output 1`, `output 2`, ... |
| Store | `input` | `through` |

## Cross Validation done right (no leakage)

```xml
<operator activated="true" class="concurrency:cross_validation" compatibility="10.4.000" expanded="true" name="Cross Validation">
  <parameter key="number_of_folds" value="10"/>
  <parameter key="sampling_type" value="stratified sampling"/>
  <parameter key="use_local_random_seed" value="true"/>
  <parameter key="local_random_seed" value="1992"/>
  <process expanded="true">   <!-- training subprocess -->
    <operator class="normalize" name="Normalize" .../>
    <operator class="concurrency:parallel_random_forest" name="Random Forest" .../>
    <operator class="group_models" name="Group Models" .../>
    <connect from_port="training set" to_op="Normalize" to_port="example set input"/>
    <connect from_op="Normalize" from_port="example set output" to_op="Random Forest" to_port="training set"/>
    <connect from_op="Normalize" from_port="preprocessing model" to_op="Group Models" to_port="models in 1"/>
    <connect from_op="Random Forest" from_port="model" to_op="Group Models" to_port="models in 2"/>
    <connect from_op="Group Models" from_port="model out" to_port="model"/>
  </process>
  <process expanded="true">   <!-- testing subprocess -->
    <operator class="apply_model" name="Apply Model" .../>
    <operator class="performance_binominal_classification" name="Performance" .../>
    <connect from_port="model" to_op="Apply Model" to_port="model"/>
    <connect from_port="test set" to_op="Apply Model" to_port="unlabelled data"/>
    <connect from_op="Apply Model" from_port="labelled data" to_op="Performance" to_port="labelled data"/>
    <connect from_op="Performance" from_port="performance" to_port="performance 1"/>
  </process>
</operator>
```

The grouped model applies Normalize then the learner, both fitted on the training fold only.

## Macros

Define in `<context><macros>` or with Set Macro / Generate Macro / Extract Macro operators.
Use as `%{name}` inside parameter values. Predefined: `%{process_name}`, `%{t}` (time),
`%{a}` (apply count). Good use: a `data_dir` macro instead of absolute paths.
