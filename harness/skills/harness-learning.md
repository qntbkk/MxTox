---
name: harness-learning
description: Use when the learning schedule runs or a proposal is approved - evaluate a found repo against MxTox and implement only what is clearly better.
---
Read the proposal in harness/learn-data/proposals. Compare with MxTox features (README feature list). If not clearly better: `mxtox skip <id>` and go on. If approved by the operator: implement on branch, add a test, run `node --test harness/tests`, then `mxtox release <minor|patch> "note"` (branch, VERSION, CHANGELOG, merge to main, tag). Never read a repo again unless its pushed_at changed (seen.json).
