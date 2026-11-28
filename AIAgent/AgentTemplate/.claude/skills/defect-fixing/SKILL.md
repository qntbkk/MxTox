---
name: defect-fixing
description: Use in defect / feedback rounds - reproducing an operator-reported problem, finding the root cause, fixing it with a regression check, and writing a reusable lesson so the template agent does not repeat the mistake.
---

# Fixing reported defects and learning from them

## Per report
1. **Understand**: read the report and attachments; restate expected vs actual in one line.
2. **Reproduce**: run the same thing (same command, data, process). Save the failing output.
   Not reproducible -> try the operator's environment details; ask a precise question.
3. **Root cause**: trace to the first wrong thing (not where it crashed). Ask "why" until you
   reach a rule that was violated (e.g. "preprocessing fitted before validation").
4. **Fix** the cause; keep the change minimal and consistent with the existing code.
5. **Regression check**: a test or verify step that fails on the old version and passes now.
   Re-run all checks.
6. **Evidence** in DELIVERY.md: report id, cause, fix, check command, result.

## When to write a lesson (memory/lessons/LL-*.md)
Write one when the root cause is a reusable rule another task could break: a tool quirk
(Altair operator needing a role, Windows encoding), a method error (leakage, wrong metric),
a recurring integration problem, a misunderstanding of what operators usually want.
Do NOT write one for: typos, data facts of this task, one-off environment glitches.

## Good lesson = retrievable + actionable + checkable
- `tags`: words a FUTURE task description would contain (tool names, operator names, data
  type, problem type), not words only from this task ("customer_x.csv").
- `Do instead`: concrete (operator/parameter/code), so following it fixes the problem.
- `Check`: how to verify before delivery.
- `probe_task`: a different task where the same mistake could happen; `probe_expect`: 2-4
  keywords of the correct practice. The template benchmark uses them: the lesson must be
  found for the probe, otherwise it is rejected.
- Search `knowledge/lessons/` and `memory/lessons/` first; extend an existing lesson's
  understanding instead of duplicating (mention the existing id in your result).
