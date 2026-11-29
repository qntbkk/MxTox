# Changelog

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
