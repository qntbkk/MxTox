# Stage {{STAGE}}: Verify and deliver  (task {{TASK_NAME}})

{{INTERACTION}}

Follow the read order in CLAUDE.md, then:

1. Start from a clean state where possible (new shell, fresh virtual environment or
   `npm ci`, re-run the process from its saved file) and run every acceptance check in
   `memory/PLAN.md`. Record the exact commands and the real results.
2. Start the product exactly as a user would: a fresh PowerShell window, `.\START.ps1` in the task
   root, use the main function, `.\START.ps1 -Check`, `.\START.ps1 -Stop`. {{WRAPPER}}
   If START.ps1 is missing or fails, fix it now - it is part of the delivery.
3. Review your own work as a strict reviewer would: data leakage, wrong metric, hard-coded
   paths, missing error handling, unpinned dependencies, secrets in files, untested branches.
   Also check each relevant lesson in `memory/RELEVANT-LESSONS.md` is respected. Fix what you find
   and re-run the checks.
4. Write `DELIVERY.md` in the task root:
   - What was delivered (files in `workspace/` with one line each).
   - How to run it, step by step, from a fresh PC with the prerequisites.
   - Verification evidence: each acceptance criterion, command, result (PASS/FAIL), numbers.
   - Known limitations, assumptions (from `memory/decisions.md`), and suggested next steps.
   - How to report a problem: put a file in `defects\` (see `defects\_TEMPLATE-defect.md`)
     or run `.\AGENT.ps1 -Feedback "..."`.
5. Update `memory/TASK-MEMORY.md` and `memory/RESUME.md` (state: delivered, waiting for feedback).

Write `{{RESULT_FILE}}` with status `ready`, a summary with the key verified numbers, and
the deliverables list.
