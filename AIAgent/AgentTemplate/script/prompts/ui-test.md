# Stage {{STAGE}}: UI test and screenshot review  (task {{TASK_NAME}})

{{INTERACTION}}

The application is built and verified. Now test its user interface the way a user would, in a
headless browser, and capture screenshots for the operator to approve the design (they see them
in LINE or in the folder). Use the skill `.claude/skills/web-app/SKILL.md` and
`knowledge/web/ui-testing-playwright.md`.

If this task has NO web user interface (an API, a script, a model), write the result file with
`"status": "ready", "no_ui": true` and a one-line summary, and stop.

## Steps

1. Read `memory/TASK-MEMORY.md` / `DELIVERY.md` for how to start the app. Start it in the
   background on a free port, wait until it answers (health URL or home page), and STOP it at the
   end (also when something fails).
2. Use Playwright headless. Prefer the existing `workspace/ui-tests/` script if there is one;
   otherwise create it there so it can be re-run (Python: `pip install playwright` then
   `python -m playwright install chromium`; or Node `npx playwright`). The script takes the base
   URL and the output folder as arguments.
3. Cover every page and the main user flows from `memory/PLAN.md` (login, list, create, edit,
   search, error states, empty states) with realistic test data, never real personal data.
   Viewports: {{UI_VIEWPORTS}} (desktop = 1366x768; mobile = 390x844).
4. For each meaningful state take ONE screenshot (full page) into `{{UI_DIR}}/` named
   `NN-short-name.png` (01, 02, ...), at most {{UI_MAX}} in total. Choose the screens that show
   the design best; skip near-duplicates.
5. During the run collect: browser console errors, failed network requests (4xx/5xx), broken
   images, text overflowing its box, elements outside the viewport, missing labels. Fix real
   bugs you find in `workspace/` and capture again.
6. Write `{{UI_DIR}}/manifest.json` (UTF-8), in screenshot order:
   ```json
   [ { "file": "01-login.png", "title": "Login page (desktop)", "url": "/login", "notes": "empty form, validation hidden" } ]
   ```
   Titles are what the operator sees next to the image number: short and clear.
7. Update `DELIVERY.md` (section "UI test": command to re-run it, flows covered, issues found and
   fixed) and `memory/TASK-MEMORY.md` / `memory/RESUME.md`.

## When the operator gave design feedback

The feedback refers to screenshots by number and title from the previous run ({{UI_PREV_DIR}}).
Change the design/behaviour in `workspace/` accordingly, keep everything else working (re-run the
automated checks), then capture ALL screenshots again into the NEW folder `{{UI_DIR}}/`.
In the summary, say per feedback point what you changed. If a point states a general preference
that should apply to future apps (e.g. house style, accessibility rule), you may write a lesson
as described in `script/prompts/defects.md` step 4 with `domain: webapp` and `source_round: U`.

## Result

Write `{{RESULT_FILE}}`: `"status": "ready"`, a summary (flows tested, PASS/FAIL, issues fixed,
console errors left), `"screens": <count>`, `"deliverables": ["workspace/ui-tests/..."]`, and
`"lessons"` if you wrote any. Use `blocked` with the reason if the app cannot be started.
