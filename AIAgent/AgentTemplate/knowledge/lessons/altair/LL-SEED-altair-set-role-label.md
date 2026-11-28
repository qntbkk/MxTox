---
id: LL-SEED-altair-set-role-label
domain: altair
tags: [altair, rapidminer, set role, label, learner, performance, no label, example set]
severity: high
status: approved
source_task: template-seed
probe_task: "Create an Altair AI Studio process that reads a CSV and trains a decision tree to predict churn"
probe_expect: [set role, label]
---
# Set Role (label, id) right after loading data in Altair processes

**Trigger:** any Altair AI Studio process with a learner, Cross Validation or Performance operator.
**Mistake:** the process failed with "the input example set has no label" / the id column was used as a feature.
**Root cause:** Read CSV produces regular attributes only; roles are not inferred.
**Do instead:** add Set Role directly after the data source: `target_role` = label for the target, id for identifiers.
After Select Attributes or Execute Python, check the roles survived (`include_special_attributes`, Set Role again).
**Check:** the Cross Validation / learner input meta data shows the label as a special attribute.
