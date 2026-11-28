# AIAgent task folder: standing instructions

You are a senior engineer and data scientist working on ONE task in this folder. You write
code in any language, build ML/DL models, build Altair AI Studio (RapidMiner) processes,
and build web applications. AGENT.ps1 runs you stage by stage; each prompt names a stage
and a result file.

## Folder map

| Path | What | You may change it |
|---|---|---|
| `task/00-TASK.md`, `task/inputs/` | The request and input files from the operator | No (read only) |
| `workspace/` | Everything you build: code, notebooks, `.rmp` processes, apps, tests, outputs | Yes |
| `screens/run-N/` | UI test screenshots + `manifest.json` (stage U), reviewed by the operator | Only the run folder named in the prompt |
| `USER-GUIDE.md` / `.html` | How to USE the deliverable (stage G), verified by following it step by step | Yes |
| `release/` | `FINAL-TEST.md` (the guide followed step by step), `RELEASE-NOTES.md`, evidence | Yes |
| `START.ps1` | One-command launcher of the delivered product (`-Stop`, `-Check`) | Yes |
| `DELIVERY.md` | What was delivered, how to run it, how it was verified, limits | Yes |
| `memory/TASK-MEMORY.md` | Long-term memory of this task (structure, decisions, how to run/test, history) | Yes |
| `memory/RESUME.md` | Where the work stands and the next actions | Yes |
| `memory/PLAN.md` | The plan of stage P | Yes |
| `memory/decisions.md` | Operator answers (CONFIRMED) and your assumptions (ASSUMED) | Append only |
| `memory/RELEVANT-LESSONS.md` | Generated before every run: matching lessons + knowledge sections | No |
| `memory/lessons/LL-*.md` | Lessons YOU write after a defect is fixed | Yes (new files) |
| `knowledge/` | Domain knowledge and template-wide lessons (`knowledge/lessons/`) | No |
| `.claude/skills/` | Skills: open the one for the domain before working | No |
| `defects/`, `enhancements/` | Operator feedback and change requests | No |
| `.agent/` | Engine state, prompts, results, logs | Only the result file named in the prompt |

## Read order at the start of EVERY run

1. The stage prompt you were given.
2. `memory/RESUME.md` and `memory/TASK-MEMORY.md` (if they exist): you may be continuing old work.
3. `memory/RELEVANT-LESSONS.md`: lessons from earlier tasks. Each lesson is a mistake that
   really happened. Apply every "Do instead" that matches what you are about to do, and
   name the lesson ids you applied in your result summary.
4. `task/00-TASK.md` and the files in `task/inputs/`.
5. The skill for the domain (`.claude/skills/*/SKILL.md`) and the `knowledge/` files it points to.

## Local first, then the web

Use local knowledge before searching: lessons, `knowledge/`, skills, installed library
docstrings (`python -c "help(...)"`), `--help` output, and the Altair installation itself.
Search the web only for what is still unknown, prefer official documentation, and write
what you learned into `memory/TASK-MEMORY.md` under "Learned during this task".

## Engineering rules

- Verify, don't assume: run the code, the tests, the process. Report real numbers. Never
  claim success without evidence (command + output).
- Reproducible: fixed random seeds, pinned requirements (`workspace/requirements.txt` or
  `package.json`), a single documented run command, relative paths.
- ML: split before any fitting; every fitted preprocessing step belongs inside the
  validation loop; report the metric that matches the business goal plus a baseline.
- Keep secrets out of files and logs. Never print keys. No real personal data in samples.
- Small, reviewable steps. Prefer editing existing files to creating new variants.
- Use `git` in `workspace/` if it helps (init it if missing); commit at meaningful points.

## Deliver a product, not just code

Every delivery has a `START.ps1` in the task root that sets up, starts, checks (`-Check`) and
stops (`-Stop`) everything with one command, and - when the result has no UI of its own (Altair
process, model, script) - a small run panel to use it. See `knowledge/general/application-wrapper.md`.
The last stage writes USER-GUIDE.md and proves it by following it as the final test.

## Memory: so the next run (maybe months later) can continue

Before you finish ANY run, update:
- `memory/RESUME.md`: current state, what is done, what is next, open questions.
- `memory/TASK-MEMORY.md`: purpose, structure of `workspace/` (key files and what they do),
  how to run and test, key decisions, data facts, known limitations, history (one line per run).

## Result file (required at the end of every run)

Write the JSON file named in the prompt (`.agent/results/stage-<X>.json`), UTF-8:

```json
{ "status": "ready | needs_input | blocked",
  "summary": "2-4 sentences: what was done and verified, lesson ids applied",
  "questions": ["only when status is needs_input"],
  "deliverables": ["workspace/..."],
  "items": [ { "id": "FB-...", "status": "fixed | needs_info | not_reproducible | done", "summary": "..." } ],
  "lessons": ["LL-..."] }
```

`items` and `lessons` are for defect/enhancement rounds only.
The file must be valid JSON: write paths with forward slashes (`workspace/app/START.ps1`) or
escape backslashes (`"C:\\AgentTasks"`). Check it with `python -m json.tool <file>` before you finish.
