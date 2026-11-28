---
name: icx-defect-fixing
description: "Use in an ICX defect round (stage D), or whenever QA-reported defects in a generated Mendix app must be triaged, reproduced, fixed, verified and reported one by one."
---
# Fixing QA defects in a generated Mendix app

## Triage first (before any change)

Read `qa/defects/round-<N>/DEFECTS.md` and open every screenshot. Make a list:

| Id | Title | Severity | Area (page / microflow / security / data / integration / look) | Requirement / AC |
|---|---|---|---|---|

Severity: blocker (app or main flow unusable) > major (a requirement fails) > minor > cosmetic.
Fix in that order. Several reports with one root cause: fix once and say so for each id.

## Reproduce

- Start the app: `./mxcli.exe run --local --db-type hsqldb --listen-addr 127.0.0.1 --detach -p <app>.mpr`
  (stop with `./mxcli.exe run stop -p <app>.mpr`). Demo users: docs/HANDOFF.md.
- Drive it with the toolkit's Playwright helpers (see skills `test-app`, `run-local`); journeys
  live in tests/. Log out between users (the unlicensed runtime limits sessions).
- Model-level questions: `./mxcli.exe describe ...`, `./mxcli.exe docker check`, runtime log
  `.mxcli/run.log`.
- Cannot reproduce after a real attempt: status `cannot_reproduce`, write exactly what you tried.

## Typical root causes in generated apps

| Symptom | Look at |
|---|---|
| Button does nothing / error popup | the microflow behind it, `$currentUser` guards (microflows called from workflows run without a user), runtime log |
| Data missing for a role | entity access rules and XPath constraints per module role (skill `manage-security`) |
| Wrong data on a page | the page datasource, XPath, association direction |
| Validation not applied | the validation microflow is not called on that save path |
| Looks wrong vs mockup | Atlas classes, theme tokens in themesource, the mockup in source/documents |
| Missing widget / module | skill `icx-marketplace`, then `icx-widget-development` |
| Runtime error only | string functions on short or empty values, empty lists, null associations |

## Fix and verify

- Smallest change that fixes the root cause. Model writes only through bin/exec.sh.
- After each fix: `./mxcli.exe docker check` (0 errors), lint not worse, the scenario passes on
  the running app. Add a regression check: a Playwright journey step or a unit test that fails
  before the fix and passes after. Never hand-write a passing report.
- One local git commit per defect: `fix(<id>): <what>`.
- Update `qa/defects/round-<N>/RESULTS.md` right away (resumable):

| Defect | Status | Root cause | Fix | Verified by | Commit |
|---|---|---|---|---|---|

## Hand back

Summarize for the QA team in the result JSON summary: what to retest, new demo data or users,
known limitations. Every defect of the round must appear in the `defects` array of
`.icx/results/stage-D.json` with one of: fixed, partially_fixed, not_a_defect,
cannot_reproduce, needs_info, blocked, wont_fix.
