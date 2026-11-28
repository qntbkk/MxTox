# Stage {{STAGE}}: User guide and final acceptance test  (task {{TASK_NAME}})

{{INTERACTION}}

The deliverable is built, verified and (for web apps) its UI was reviewed. Now write the
document a user needs to USE it (starting with `.\START.ps1`), then prove the document is right by following it exactly as
the final acceptance test. The operator receives the result and keeps the task open until
they say "done".

## 1. Write `USER-GUIDE.md` (task root) for the END USER, not for developers

1. **What it is**: purpose in 2-3 sentences, who uses it, what it does NOT do.
2. **Quick start** (max 10 lines): prerequisites, `.\START.ps1` (the ONE command) and what happens on the first start,
   where to open it (URL/port, file, Altair repository path), how to stop it. Copy-paste ready
   commands for Windows PowerShell.
3. **Features, step by step**: one section per feature or user flow. Numbered steps with the
   exact button/field/menu names as they appear on screen, example input values, and what the
   user should see as a result. For web apps, reference the approved screenshots
   (`screens/APPROVED.md` lists them) with relative image links, e.g.
   `![Check-in form](screens/run-2/05-check-in-form.png)`.
4. **Inputs and outputs**: accepted file formats, sizes, columns; where results are saved.
5. **Errors and troubleshooting**: every error message the user can see and what to do; how
   to restart; where logs are.
6. **FAQ / limitations**: known limits from `DELIVERY.md` and `memory/decisions.md`.

Plain language, short sentences, no internal code details. Also write `USER-GUIDE.html` with the
same content (simple HTML + inline CSS, images by relative path) so it can be opened or printed.

## 2. Final acceptance test: follow the guide literally

1. Start from a clean state (stop running instances; fresh start as written in the Quick start).
2. Execute EVERY numbered step of the guide exactly as written: CLI steps as commands; web steps
   with a Playwright script (reuse `workspace/ui-tests/`, add `workspace/ui-tests/guide_test.*`);
   Altair steps in batch mode where possible.
3. Record each step in `release/FINAL-TEST.md`: guide section, step, expected, actual, PASS/FAIL,
   evidence (command output excerpt or screenshot file in `release/evidence/`).
4. While following the guide, take ONE screenshot per important step (the screen the user sees
   after the step) into `release/screens/` named `NN-short-name.png` (max {{UI_MAX}}), and write
   `release/screens/manifest.json` like the UI test manifest (`file`, `title`, `url`, `notes`).
   Use the same images in USER-GUIDE.md/.html. For a CLI-only product, screenshot the terminal
   output (render it to PNG) or the result files opened in the run panel. These screenshots are sent
   to the operator automatically with the final result, so they must show the real product.
5. If a step fails: fix the guide when the guide is wrong, fix `workspace/` when the product is
   wrong (re-run its automated checks), then repeat the failed steps. Stop the app at the end
   (`.\START.ps1 -Stop`).

## 3. Release

- `release/RELEASE-NOTES.md`: version/date, what is included, how to install/start, final test
  result (n/n PASS), known limitations, open items.
- Update `DELIVERY.md` (link to the guide and the final test) and `memory/TASK-MEMORY.md` /
  `memory/RESUME.md` (state: released, waiting for operator feedback).

## Result

Write `{{RESULT_FILE}}`:

```json
{ "status": "ready",
  "summary": "Final test 14/14 PASS following USER-GUIDE.md; fixed 1 guide step",
  "final_test": { "total": 14, "passed": 14, "failed": 0 },
  "quick_start": "max 800 characters: how to start and open it, copy-paste ready",
  "guide": "USER-GUIDE.md",
  "screens": 8,
  "deliverables": ["START.ps1", "USER-GUIDE.md", "USER-GUIDE.html", "release/FINAL-TEST.md", "release/RELEASE-NOTES.md", "release/screens/"] }
```

Use `blocked` with the reason if the product cannot be started from the guide.
