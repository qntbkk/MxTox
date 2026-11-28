# Stage {{STAGE}}: Plan  (task {{TASK_NAME}}, domain setting: {{DOMAIN}})

{{INTERACTION}}
{{WEB}}

Follow the read order in CLAUDE.md, then:

1. Classify the task: domain(s) (altair, ml, dl, webapp, python, data, general, or several),
   deliverable type, inputs available, constraints (tools installed on this PC, time, data size).
   Check what is installed (python version and packages, node, Altair at $env:ALTAIR_AI_STUDIO_HOME).
2. Open the matching skill(s) in `.claude/skills/` and the knowledge files they reference.
3. Inspect the input data/files (shape, types, quality) when there are any.
4. Write `memory/PLAN.md`:
   - Goal and acceptance criteria (measurable; e.g. "AUC >= 0.80 on a held-out test set",
     "process runs in Altair without errors", "all API tests pass").
   - Approach, step by step, with the files you will create in `workspace/`.
   - Lessons from `memory/RELEVANT-LESSONS.md` that apply, and how you will respect them.
   - How you will verify each criterion. Risks and assumptions.
5. Start `memory/TASK-MEMORY.md` and `memory/RESUME.md`.
6. Do NOT build the deliverable in this stage (small data probes are fine).

## Application wrapper (required)
{{WRAPPER}}
Plan it explicitly in `memory/PLAN.md` (section "Application wrapper": what START.ps1 starts,
which UI the user gets, how the user runs the main function and sees the result).


Write `{{RESULT_FILE}}` (see CLAUDE.md), including `"web_ui": true` when the delivered product -
including the application wrapper / run panel - has pages a person uses in a browser, otherwise
`"web_ui": false`.
Web UIs get a headless UI test with screenshots for the operator after delivery (stage U).
Status `ready` when the plan is complete, `needs_input` with questions when a material
decision is missing.
