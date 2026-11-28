# ICX user manual for application {{PROJECT_NAME}}

The app is generated and tested. Write the user manual that QA testers and end users work from:
how to log in, how to enter data, and every feature, with a QA test guide. Documentation only:
do NOT change the Mendix model, tests or code. Target: Mendix {{MENDIX_VERSION}}. Toolkit scripts
run with Git Bash ("{{BASH}}"); no WSL.

Load skill `icx-user-manual` first: it defines the structure, the rules and the HTML version.

## Sources of truth (the running app wins over documents)
1. The model, queried with `./mxcli.exe`: navigation per role, pages and their widgets, fields
   and validation, microflows behind buttons, workflows, status enumerations, security per role.
2. The running app: start it (`./mxcli.exe run --local --db-type hsqldb --listen-addr 127.0.0.1
   --detach -p {{PROJECT_NAME}}.mpr`, with the constants in docs/HANDOFF.md), sign in as each
   role and walk every documented flow ONCE with Playwright (reuse tests/run-acceptance.mjs and
   the toolkit helpers). Stop it at the end (`./mxcli.exe run stop -p {{PROJECT_NAME}}.mpr`).
3. docs/HANDOFF.md (demo users, configuration), docs/APP-MEMORY.md, PROJECT.md, the acceptance
   criteria in source/requirements.md, tests/, docs/marketplace.md, qa/*/round-*/RESULTS.md.

## Screenshots (keep them cheap)
Capture one screenshot per page per role that uses it, with Playwright, at 1280x800, into
`docs/manual/img/<PG-id>-<role>.png` (lower case, no spaces). Do NOT open or view the image files
yourself: check the page through its DOM text instead. Viewing images is the most expensive
thing an agent can do here. Reuse current images in docs/looks/ only if they show the final page.

## Credentials
Copy demo user names and passwords exactly as docs/HANDOFF.md states them (they are local test
accounts). Never invent a password; never write a production secret, API key or SMTP password.
If HANDOFF.md has no password, write where it is set (constant name) instead.

## Write
1. `docs/manual/USER-MANUAL.md` following the skill's structure. Every step must be something
   you did in the running app or read in the model. Mark anything you could not verify UNVERIFIED.
2. `docs/manual/USER-MANUAL.html`: the same content as one printable HTML page (skill explains;
   images referenced as `img/...`).
3. `docs/manual/test-data/`: small example files for every import the app offers (CSV/JSON/XLSX in
   the exact expected format, 3-10 rows, fictitious data), referenced from the manual.
4. Local git commit: `docs(manual): user manual` (no push).

## Finish
Write `.icx/results/stage-U.json`:

    {"status": "ready", "summary": "roles and features covered, number of QA scenarios, anything UNVERIFIED", "questions": []}

and end your final reply with exactly that JSON. Do not ask questions: put open points under
"Open points" in the manual instead.
