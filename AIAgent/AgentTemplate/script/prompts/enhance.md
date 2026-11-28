# Enhancement round {{ROUND}}  (stage {{STAGE}}, task {{TASK_NAME}})

{{INTERACTION}}
{{WEB}}

The operator asks for changes or new features. The requests (copies) are in `{{ROUND_DIR}}/`.

Follow the read order in CLAUDE.md (memory first: you are continuing earlier work), then for
EACH request:

1. Analyse the impact on the existing files in `workspace/` (read `memory/TASK-MEMORY.md`
   for the structure). Ask only if a request is ambiguous in a way that changes the result.
2. Implement it, add or extend automated checks, and re-run ALL checks (no regressions).
3. If you hit a mistake that could recur in other tasks, write a lesson exactly as described
   in `script/prompts/defects.md` step 4 (`source_round: {{STAGE}}`).
4. Update `DELIVERY.md`, `memory/TASK-MEMORY.md` (history + structure) and `memory/RESUME.md`.

Write `{{RESULT_FILE}}` with `items` (id = request file name without extension, status done |
needs_info), `lessons` (ids written, may be empty) and status `ready` or `needs_input`.
