# Changelog

## 0.7.1 - 2026-12-03 (what the live pilots exposed)
- Trace (TRACE007/TRACE008): a Model or Test cell is split on `;`, `<br>` and commas OUTSIDE brackets, so a remark such as `Orders.Order_Overview (Data grid 2, filters)` stays one entry. An entry may hold prose around its references, but it must name at least one (file path, `file::name`, `module X` or `Module.Element`) and every one must exist; the message names each missing one. A description with no reference gets a message that says to write the reference and put remarks in brackets.
- Mendix trace names are checked against the real model: the names in mxcli's catalog (.mxcli/catalog.db: objects and module roles) plus mdlsource/ and tests/. MDL quoted names (`"Mod"."Elem"`) count as `Mod.Elem`. Without a catalog, agent tooling and generated folders (.claude, .ai-context, deployment, javasource, theme-cache and others) no longer count as proof: a live pilot passed a module role that existed only in a skill file.
- `mxtox exec` (toolkit mode) reads every MXTK-RESULT verdict: `applied-lint` (kept, verified, lint rose) is an applied write (exit 5, ok) and never tells the agent to run the script again; restored, refused, partial, applied-unverified and failed each get their own instruction; no verdict line is never success. A live pilot recorded four applied writes as failed, so EXEC002 blocked its stage forever. The ledger records verdict, applied and lintNew; EXEC002 names the script and the reason.
- SEC001 in an MDL script (e.g. `CREATE DEMO USER ... Password: '...'`) stays an error, but its message now gives the Mendix fix: an empty-default String constant set per environment and an after-startup microflow that creates the accounts. A live pilot needed seven gate-fix rounds to find it.

## 0.7.0 - 2026-12-01 (fixes from the live pilots 2026-12-03)
- Fixes found on real Mendix runs: lint warnings no longer stop the user-flow run (only errors do; `blocksUserFlows`), so a stage with warnings can still be verified and approved; `.icx/` is not linted; the toolkit check stops after 10 min with a clear "stopped after N min" error instead of a vague failure; the flow runner reports a port already in use; `flag()` refuses a missing value instead of swallowing the next option.
- Mendix model quality in the gate (stages 5, 6, D, E), measured on the model itself: selected mxcli lint rules now fail the gate (CONV011, CONV014, MPR008, MPR010, MPR011, QUAL001, QUAL003) plus the new MXTOX001 Starlark rule (database retrieve or commit inside a loop, also through called sub-microflows, up to 3 calls deep). Marketplace and System modules are not judged. One lint run per gate.
- The MXTOX rules live in harness/lint-rules and are copied into the project only for MxTox's own lint run, so the upstream toolkit's per-rule lint ratchet never counts them as a rise; `mxtox exec` removes any left-over copy before the toolkit write wrapper runs.
- Layout: microflows, nanoflows and domain models of the app's own modules must be laid out (LAY001/LAY002, `mxcli layout ... --dry-run`). `mxtox exec` lays out the touched modules after every successful write; new `mxtox layout` and `mxtox quality`; sync installs a default .claude/layout-config.yaml when the project has none.
- Design first: stage 3 needs a design reference (operator mockups, the toolkit's design/wireframes + design/prototype.html, or docs/design/prototype) with PNG screens, docs/design/DESIGN.md and prototype tokens in the mxcli theme vocabulary (DES001-DES005); from stage 5 the design theme must be created and applied (DES010/DES011); stage 6 adds the design-fidelity reviewer (role design) whenever DESIGN.md exists.
- Widget plan: docs/progress/widget-plan.json at stage 3 (WGT001-WGT004); widgets to install or build get their own build-plan section before the modules at stage 4 (WGT010-WGT012); from stage 5 custom widgets need source and package and every planned widget must be used on a page, read from the mxcli catalog (WGT020-WGT022). New `mxtox design-check`.
- Agents: new mxtox-mendix-design-reviewer and mxtox-mendix-widget-scout; mxtox-mendix-model-reviewer and mxtox-gate-fixer rewritten with the modelling standards and the fix for every new rule.

## 0.6.0 - 2026-11-29
- Domain gates: Altair (operator list from the installation, same-numbers-as-Python), ml (split before fit, baseline, seed), dl (seeds, determinism, reproducibility record), webapp (accessibility + security scan)
- review-config: 1-4 reviewers and a model per reviewer; new mxtox-cross-reviewer and mxtox-altair-reviewer
- dashboard: measured cost, rework and defects across tasks
- learn watches VoltAgent and wshobson (MIT); reviewer prompts extended in own words (NOTICE.md)

## 0.4.0 - 2026-11-28
- Single process for every task type: stage gates run in code and cannot be waived (FAIL goes back to the agent 3 times, PENDING to the operator)
- Lint rules, requirement->acceptance->model->test trace, hash-bound review gate, defect and rework ledger
- Subagents and stage skills written from scratch (mxtox-*), installed by sync
- mxtox exec: sanctioned Mendix model write; mxcli updater (clone/pull + SHA-256 verified release)
- learn also watches mxcli-project-toolkit and mxcli upstream (pending proposals only); toolkit dependency removed

## 0.3.0 - 2026-11-28
- Engines (AIAgent, MendixAppTemplate) moved to MxAgentic/engine; this repo holds only the harness

## 0.2.1 - 2026-11-28
- tryPush never prompts for credentials and times out after 60 s

## 0.2.0 - 2026-11-28
- Accuracy gate: requirement traceability check (trace)
- Parallel lanes and PC-based agent limit
- Approval-gated GitHub learning with read cache
- Versioned release flow (branch, VERSION, CHANGELOG, merge to main, tag)
- Agent folder template (knowledge, brain, skills, learning, cache)
- Mendix stage prompt reads .icx/team.json and runs the gate

## 0.1.0 - 2026-11-28
- Initial import: AIAgent (engine + console + hub) and MendixAppTemplate (ICX, requirements template, skills) merged into one repository.
