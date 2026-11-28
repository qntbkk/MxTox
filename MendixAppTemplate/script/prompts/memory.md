# ICX memory hand-over for application {{PROJECT_NAME}}

The generation (or the latest round of work) is finished. Write the project memory, so that a
person or an agent coming back months later, possibly on another PC without any earlier
conversation, can continue correctly. Documentation only: do NOT change the Mendix model, tests
or code. Target: Mendix {{MENDIX_VERSION}}. Toolkit scripts run with Git Bash ("{{BASH}}").

Load skill `icx-app-memory` first: it defines the structure and the rules.

## Read (sources of truth, in this order)
1. The model, queried with `./mxcli.exe` (modules, entities, pages, microflows, security, workflows,
   widgets in widgets/, Marketplace modules). Never copy long lists the model can answer.
2. PROJECT.md (CONFIRMED / ASSUMED decisions), .icx/decisions.md (human answers, approvals).
3. docs/progress/RESUME.md, FINDINGS.md, docs/HANDOFF.md, docs/marketplace.md, reports/, tests/.
4. qa/defects/round-*/RESULTS.md and qa/changes/round-*/RESULTS.md, `git log --oneline`.

## Write
1. `docs/APP-MEMORY.md` (create or replace) following the skill's structure, at most ~250 lines.
   Facts only; mark anything you could not verify as UNVERIFIED.
2. `docs/progress/RESUME.md`: rewrite "Where we are" and "Next actions" to the TRUE current state
   (for example: all stages done, app in QA). Remove statements that are no longer true (work
   listed as "not built" that git and the model show as built). Keep the "Do not lose" items that
   still apply.
3. If the toolkit's project brain is in use (docs/brain/), add captured decisions there per skill
   `project-brain`; do not create it otherwise.
4. Local git commit: `docs(memory): hand-over` (no push).

## Finish
Write `.icx/results/stage-M.json`:

    {"status": "ready", "summary": "what the memory now says in 3-5 lines, and anything UNVERIFIED", "questions": []}

and end your final reply with exactly that JSON. Do not ask questions: put open points under
"Open questions" in APP-MEMORY.md instead.
