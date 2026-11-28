# harness/
lib/ (trace, limits, learn, release) · bin/mxtox.mjs · prompts/ (accuracy-rules, orchestration) · skills/ · agent-template/ (structure copied into every new agent in C:/Bots) · tests/ · learn-data/ (runtime cache, git-ignored: seen.json, log.jsonl, proposals/).
What was taken from mxcli-project-toolkit: hard gates with PASS/PENDING/FAIL, decision register, per-module review by a read-only agent, skill routing on demand. What is added: automatic requirement-to-acceptance-to-evidence trace, lane planning for parallel agents, approval-gated learning with a read cache, versioned releases.

## 0.4.0 additions
Commands: `gate <stage>`, `trace-matrix`, `lint`, `review-stamp`, `defect-open`, `defect-close`, `ledger`, `exec`, `mxcli-update`, `sync` (see `node harness/bin/mxtox.mjs` for the usage). Tests: `npm test` (24).
Ideas taken from mxcli-project-toolkit (read at commit 517b4dd, no licence file, so nothing was copied): verdict vocabulary with PENDING for "not there yet", read-only reviewer subagents, refusing agents with unresolved placeholders, user-text lint for build words. Improved here: gates are enforced by the engine in code and cannot be waived; the review is bound to file hashes (stale detection); the trace resolves Model and Test cells to real artefacts; defects cannot close without a regression test; rework is measured per stage.
