---
id: LL-20261123-altair-unique-operator-names-generated-rmp
domain: altair
tags: [altair, rapidminer, rmp, generated, xml, cross-validation, subprocess, operator, names, connect, performance]
severity: medium
status: approved
approved_by: z005d8eb 2026-11-23T05:04:26Z
source_round: E1
source_task: SandJDataStudy
harvested: 2026-11-23T05:04:29Z
probe_task: "Generate a .rmp process with a Python script that contains several Cross Validation operators, each with Learner and Performance operators inside."
probe_expect: [unique, name, connect, Cross Validation]
---
# Give every operator in a generated .rmp a process-wide unique name

**Trigger:** a script generates Altair AI Studio process XML with the same inner operators (Learner, Apply Model, Performance) in several Cross Validation or Subprocess blocks.
**Mistake:** the process failed with "A performance measuring operator is required to execute Cross Validation. The performance operator's output port needs to be connected" for the second and later Cross Validation, although the XML had the connect lines.
**Root cause:** Studio renames duplicate operator names ("Learner (2)") while loading, before the connect lines are resolved, so the connections of the later blocks pointed to nothing.
**Do instead:** suffix every inner operator name with the block id (`Fold performance [ridge_core]`) in the generator, in `name=`, `from_op=` and `to_op=` alike. Also, in Select Attributes with a regular expression keep `include_special_attributes=false`, otherwise the label and id roles are filtered out as well.
**Check:** all operator names in the .rmp are unique (a pytest over the XML), and a batch run executes every Cross Validation.
