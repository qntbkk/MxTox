# Memory refresh  (stage {{STAGE}}, task {{TASK_NAME}})

Do not change `workspace/`. Read the whole folder (task, workspace, DELIVERY.md, memory,
defect and enhancement reports, `.agent/state.json`) and rewrite:

- `memory/TASK-MEMORY.md`: purpose; domain; structure of `workspace/` (each key file, one
  line); how to set up, run and test (exact commands); data facts; key decisions (CONFIRMED vs
  ASSUMED); lessons applied; quality status (what is verified, what is not); history (one line
  per stage or round); open questions; "Learned during this task".
- `memory/RESUME.md`: current state, next actions, open items.

Someone who has never seen this task must be able to continue it from these two files alone.
Write `{{RESULT_FILE}}` with status `ready` and a one-line summary.
