# Stage {{STAGE}}: Build  (task {{TASK_NAME}}, domain setting: {{DOMAIN}})

{{INTERACTION}}
{{WEB}}

Follow the read order in CLAUDE.md, then implement `memory/PLAN.md` in `workspace/`:

1. Work in small steps. After each step run it (script, tests, notebook, Altair batch run,
   dev server + HTTP check) and fix what fails before moving on.
2. Apply every relevant lesson from `memory/RELEVANT-LESSONS.md`. Re-read it if you switch
   to a different part of the work (for example from data preparation to modelling).
3. Write automated checks next to the code (`workspace/tests/` or a `verify` script) that
   prove the acceptance criteria. They will be re-run in the verify stage and after fixes.
4. Keep `memory/RESUME.md` current, so an interruption loses nothing.
5. Build the application wrapper: {{WRAPPER}}
   Follow `knowledge/general/application-wrapper.md`. Start it with `.\START.ps1`, use the main
   function once through it, `.\START.ps1 -Check` must PASS, `.\START.ps1 -Stop` must leave nothing running.
6. When the plan turns out wrong, adapt it, and record why in `memory/PLAN.md` (section
   "Changes during build").

Write `{{RESULT_FILE}}`: `ready` when everything in the plan is built and runs through `START.ps1`,
`needs_input` only for a decision you cannot make, `blocked` with the reason when a tool or
input is missing (say exactly what the operator must provide).
