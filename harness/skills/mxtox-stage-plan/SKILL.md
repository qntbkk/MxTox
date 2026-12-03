---
name: mxtox-stage-plan
description: Use in the plan stage (P) of any task: plan, requirements, trace table, open questions. The P gate checks them.
---
# Stage P gate (run by the engine; you can pre-check it)
Needs: memory/PLAN.md (at least 300 characters: approach, steps, risks, acceptance criteria, how to run and test) and {{TRACE}} at level plan.

For a standard MxAgentic task, use level-two sections named **Outcome and scope**, **Inputs and dependencies**, **Implementation sequence**, **Risks**, **Verification plan**, and **Domain checks**. Include the acceptance action and expected outcome in a concrete line for every trace ID under Verification plan. Explain any section that does not apply.

Choose domain checks up front. For a web app, name the browser entry point and accessibility and permission checks. For ML, plan a split before fitting, baseline and metrics. For DL, specify the seed, framework version and reproducibility evidence. For Altair, name the process, sample inputs, expected outputs and comparison tolerance when replacing Python. For data tasks, plan source and output schema, missing values and invariants. For Python or general tasks, specify their real entry point, representative inputs, expected results and failure cases.

For each criterion, agree where the user starts, what they do, and what they should see. Keep the requirement ID when turning it into a named user-flow test. Verify from the requested menu, task chat, launcher or other starting point.
1. Use the mxtox-requirements-analyst subagent for the trace table.
2. Put every guess to the operator as a question (status needs_input); never hide it in the plan. TBD/???/TODO in the plan makes the gate PENDING: a person must answer.
3. Check: `{{MXTOX}} gate P --root . --type {{TYPE}}`. FAIL is sent back to you automatically, at most 3 times, then the operator is asked.
