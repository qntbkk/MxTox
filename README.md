# MxTox

Agent harness for building Mendix applications that match the user's input, with less rework.
Built on ideas from [mxcli-project-toolkit](https://github.com/MendixMau/mxcli-project-toolkit) (stages, gates, CONFIRMED/ASSUMED register, skills, review agents) and [mxcli](https://github.com/mendixlabs/mxcli).

Since 0.3.0 this repository holds **only the harness**. The task engines (generic AIAgent engine and the Mendix app template) are maintained inside MxAgentic (`engine/agent`, `engine/mendix`) so there is one copy.

| Folder | What |
|---|---|
| `harness/` | accuracy gate (traceability), parallel lanes + limits, scheduled learning with approval, agent template, rules and skills |

## Harness commands
```
node harness/bin/mxtox.mjs trace <requirementsDir> [evidenceDir...]   # PASS 0 / FAIL 1 / PENDING 2
node harness/bin/mxtox.mjs limits [auto|N]
node harness/bin/mxtox.mjs lanes <limit> <Module...>
node harness/bin/mxtox.mjs learn [--budget N]                         # needs MXTOX_GITHUB_TOKEN (MxAgentic sets it from Settings)
node harness/bin/mxtox.mjs proposals | approve <id> | skip <id>
node harness/bin/mxtox.mjs release <major|minor|patch> [--dry] "note"
npm test
```
Update rule: every harness change = a version bump through `release`, merged to `main`. Learning proposals are never applied without the operator's approval.

## Since 0.4.0: one process for every task type
MxTox is the single process: the engine (MxAgentic) runs the stage gates **in code**; a stage cannot be approved until its gate is PASS. Failed gates go back to the agent up to 3 times, open questions go to the operator, and there is no waiver. The same gates serve generic tasks (plan, build, verify, UI, guide, rounds) and Mendix apps (stages P, 0-6, rounds, manual, hand-over; plus `mxcli lint`, the `exec` ledger and the acceptance-test run).

| Part | Where | What |
|---|---|---|
| Gates | `harness/lib/gate.mjs` | per stage and task type; verdicts PASS / FAIL / PENDING; every run is recorded |
| Lint | `harness/lib/lint.mjs` | secrets, user-profile paths, unpinned dependencies, unfilled placeholders and TODOs in delivered docs, build words and typed dates in Mendix user texts |
| Trace | `harness/lib/matrix.mjs` | requirement -> acceptance -> model -> test; Model and Test cells must resolve to real files, names or model elements |
| Review gate | `harness/lib/review.mjs` | read-only reviewer stamps SHA-256 hashes of the trace and the deliverables; any later change makes the review stale |
| Defects and rework | `harness/lib/ledger.mjs` | append-only ledger: defects need a regression test to close; gate attempts give the rework rate per stage |
| Subagents and stage skills | `harness/agents`, `harness/skills/mxtox-*` | installed into every task or project (`mxtox sync`), written from scratch |
| Mendix model writes | `harness/lib/mdlexec.mjs` | `mxtox exec`: mxcli check, exec, lint, record (exit 4 / 5 / 6) |
| mxcli updater | `harness/lib/mxcli.mjs` | clones/pulls mxcli source and installs the newest SHA-256 verified release before each Mendix stage; offline-safe |
| Upstream watch | `harness/lib/watch.mjs` | the scheduled `learn` run watches mxcli-project-toolkit and mxcli for new commits and writes pending proposals; an approved proposal means "an agent reads the changes and writes MxTox's own better version" (the toolkit has no published licence: ideas only, nothing is copied) |

## Since 0.6.0: domain gates, configurable cross-review, dashboard
| Part | Where | What |
|---|---|---|
| Altair gate | `harness/lib/domain.mjs`, `harness/data/altair-core-operators.json` | `.rmp` well-formed, every operator class exists in Altair AI Studio 2026.1 core (list extracted from the installation), unique names, valid connections, seed, no absolute paths; `workspace/compare/altair-vs-python.json` must show the same numbers as the Python original within tolerance (max 5 % relative) and be newer than the process |
| ML gate | same | preprocessing fitted before the split or on the full data = FAIL; a split, a baseline and a seed are required |
| DL gate | same | seed, determinism setting or statement, pinned framework, training log, validation, and a reproducibility record (`mxtox repro-record`: two same-seed runs agree) |
| Webapp gate | same | static accessibility scan (alt, lang, labels, clickable divs, title) and security scan (innerHTML, eval, CORS *, SQL / shell string building, TLS off, tokens in web storage, committed .env, no lockfile); `mxtox-allow: <reason>` on a line silences one rule visibly |
| Cross-review config | `mxtox review-config` | `--reviews 1..4` (correctness, adversarial, security, cross) and `--model <role>=<model id>` per reviewer, per task or `--global`; new reviewers `mxtox-cross-reviewer` (independent full re-review on another model) and `mxtox-altair-reviewer` |
| Dashboard | `mxtox dashboard --tasks C:/AgentTasks --out file.md --html file.html` | measured cost (cost-runs.csv), rerun rate, rounds, operator defects, gate rework, per task, per domain, with gates vs before gates |
| Learning | `harness/lib/watch.mjs`, `NOTICE.md` | VoltAgent and wshobson (MIT) added to the upstream watch; ideas adopted in our own words |

`mxtox domain-check [--stage B|V|round]` runs the domain gates alone. Domains come from `task.json` or are detected from the files.
