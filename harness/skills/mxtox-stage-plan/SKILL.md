---
name: mxtox-stage-plan
description: Use in the plan stage (P) of any task: plan, requirements, trace table, open questions. The P gate checks them.
---
# Stage P gate (run by the engine; you can pre-check it)
Needs: memory/PLAN.md (at least 300 characters: approach, steps, risks, acceptance criteria, how to run and test) and {{TRACE}} at level plan.
1. Use the mxtox-requirements-analyst subagent for the trace table.
2. Put every guess to the operator as a question (status needs_input); never hide it in the plan. TBD/???/TODO in the plan makes the gate PENDING: a person must answer.
3. Check: `{{MXTOX}} gate P --root . --type {{TYPE}}`. FAIL is sent back to you automatically, at most 3 times, then the operator is asked.
