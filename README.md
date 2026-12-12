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
| Altair gate | `harness/lib/domain.mjs`, `harness/data/altair-core-operators.json`, `harness/data/altair-deprecated-operators.json` | `.rmp` well-formed, every operator class exists in Altair AI Studio 2026.1 core (list extracted from the installation; a deprecated core operator is a warning, ALT015, with its replacement), unique names, valid connections, seed, no absolute paths; `workspace/compare/altair-vs-python.json` must show the same numbers as the Python original within tolerance (max 5 % relative) and be newer than the process |
| ML gate | same | preprocessing fitted before the split or on the full data = FAIL; a split, a baseline and a seed are required |
| DL gate | same | seed, determinism setting or statement, pinned framework, training log, validation, and a reproducibility record (`mxtox repro-record`: two same-seed runs agree) |
| Webapp gate | same | static accessibility scan (alt, lang, labels, clickable divs, title) and security scan (innerHTML, eval, CORS *, SQL / shell string building, TLS off, tokens in web storage, committed .env, no lockfile); `mxtox-allow: <reason>` on a line silences one rule visibly |
| Cross-review config | `mxtox review-config` | `--reviews 1..4` (correctness, adversarial, security, cross) and `--model <role>=<model id>` per reviewer, per task or `--global`; new reviewers `mxtox-cross-reviewer` (independent full re-review on another model) and `mxtox-altair-reviewer` |
| Dashboard | `mxtox dashboard --tasks C:/AgentTasks --out file.md --html file.html` | measured cost (cost-runs.csv), rerun rate, rounds, operator defects, gate rework, per task, per domain, with gates vs before gates |
| Learning | `harness/lib/watch.mjs`, `NOTICE.md` | VoltAgent and wshobson (MIT) added to the upstream watch; ideas adopted in our own words |

`mxtox domain-check [--stage B|V|round]` runs the domain gates alone. Domains come from `task.json` or are detected from the files.

## Since 0.8.0: the build must look like the design, and every stage leaves evidence
| What | Command | Notes |
|---|---|---|
| Design comparison | `mxtox design-compare [--root DIR] [--json]` | Every page that `docs/design/DESIGN.md` (`## Screens`) maps to a reference image: the screenshot of the BUILT page (`docs/design/built/<Page>-<width>.png`, from the running app) must exist, be newer than the last change of the page or theme, not be a copy of a reference, and look like it (page colour, palette overlap, brightness, accent hue). Writes side-by-side images (left reference, right built) to `docs/progress/reports/design/`. Gate rules DSG001-DSG005 at stages 5, 6 and rounds. |
| Stage report | `mxtox stage-report <stage> [--root DIR] [--type T] [--link-prefix P]` | `docs/progress/reports/stage-<id>.html` and `.md`, generated from the files, the ledger and the checks (who vouches: code / reviewing model / agent). `gate --engine` writes it on every engine gate run; `index.json` lists the reports. |
| Hand-off | `mxtox handoff <stage> [--root DIR] [--type T]` | `docs/progress/HANDOFF.md`: gate findings, reviews, pages against the design, last model writes, recent commits, decisions. The engine starts a fresh conversation with it when the old one is very long. |
| Models and team | `mxtox models`, `mxtox stage-model <stage>`, `mxtox review-config --preset economy|balanced|quality` | The team of a task (roles, their sub-agents, the stages whose main conversation they run) with a model per role, a price tier and the price per 1M tokens from the gateway price list. `models.json` (written by the app from Settings -> Models) sits above `review-policy.json`; the agent files get the model of their role. |
| Design specifications | `mxtox mockup-measure`, `mxtox spec-check [--stage 3|4|5]` | `docs/design/MEASURED.md` (measured sizes, colours, repeated tiles), `docs/design/COMPONENTS.md` (every component of every reference image), `docs/design/widgets/<Name>.md` (a design specification per custom widget), reviewed BEFORE the build by an independent model (role `specreview`, covers `docs/design` only). Gate rules DSN001-DSN030. |
| Review status | `mxtox review-status [--json] [--root DIR] [--type T]` | Which review stamps are still FRESH (the delivery is as reviewed: do not pay for that review again) and, for a STALE one, exactly which files changed since. A stale review (REV006) names the files too. A review covers the model, MDL, widgets, stylesheets, tests and documents; what a gate, build, journey, engine sync or tool rewrites on its own is not part of it (`MENDIX_NOT_DELIVERABLE` in `lib/gate.mjs`). |
| State folder | `.mxtox` (was `.icx`) | Readers use `.mxtox` and fall back to `.icx`; `lib/paths.mjs` renames the old folder. |

## Since 0.10.0: MyMxTox, the interview that grounds the blueprint
A task folder with `MyMxTox/manifest.json` gets an interview before the plan: stage I in the standard engine, stage P (Kickoff) in a Mendix app. The agent answers a frozen question set (`harness/interview/`, built from `use-case-interview.html`, which stays the master) from the operator's files and writes only `MyMxTox/interview.json`; code checks every quote, renders `interview.md` and the blueprint, seeds `BP-nn` rows into the requirement trace and, after approval, writes a managed block into `task/00-TASK.md`.

| Command (all take `--root <task folder>`, print one JSON object, exit 0 or 2) | What |
|---|---|
| `interview-prepare [--type T] [--size S\|M\|L]` | manifest, input inventory (sha256, kind), digest, the frozen question set |
| `interview-finish` | validate interview.json, render interview.md, blueprint.md/json, seed the trace; returns status, `ready`, `questionsForOperator`, findings |
| `interview-status --json` | the same plus `approved`, `stale` |
| `interview-answer --item ID --text T [--accept-assumption] [--by operator]` | append an operator answer (append only; parallel calls are serialized by a lock file, none is lost) |
| `interview-approve --by operator\|headless` | approve when nothing blocks; headless records every open item as accepted by headless |
Gate rules IV001-IV013 and BP001 (table in `harness/interview/README.md`) exist only for a task that has the manifest; a task without it behaves exactly as before. The gate command is the usual one: `mxtox gate I|P --root <task> --type generic|mendix --json`.
