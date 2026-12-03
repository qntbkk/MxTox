# harness/
lib/ (trace, limits, learn, release) · bin/mxtox.mjs · prompts/ (accuracy-rules, orchestration) · skills/ · agent-template/ (structure copied into every new agent in C:/Bots) · tests/ · learn-data/ (runtime cache, git-ignored: seen.json, log.jsonl, proposals/).
What was taken from mxcli-project-toolkit: hard gates with PASS/PENDING/FAIL, decision register, per-module review by a read-only agent, skill routing on demand. What is added: automatic requirement-to-acceptance-to-evidence trace, lane planning for parallel agents, approval-gated learning with a read cache, versioned releases.

## 0.4.0 additions
Commands: `gate <stage>`, `trace-matrix`, `lint`, `review-stamp`, `defect-open`, `defect-close`, `ledger`, `exec`, `mxcli-update`, `sync` (see `node harness/bin/mxtox.mjs` for the usage). Tests: `npm test` (24).
Ideas taken from mxcli-project-toolkit (read at commit 517b4dd, no licence file, so nothing was copied): verdict vocabulary with PENDING for "not there yet", read-only reviewer subagents, refusing agents with unresolved placeholders, user-text lint for build words. Improved here: gates are enforced by the engine in code and cannot be waived; the review is bound to file hashes (stale detection); the trace resolves Model and Test cells to real artefacts; defects cannot close without a regression test; rework is measured per stage.

## User-flow verification

MxAgentic checks the planning evidence before build. Standard tasks need a scope, inputs, risks, implementation sequence, domain checks and a planned check per trace requirement. Mendix checks the corresponding evidence at Kickoff, Triage, Analysis, Requirements, Design and Build plan. See the stage skills for the required headings.

| Task type | Additional checks |
|---|---|
| Mendix | Model and trace evidence, mxcli lint, module and cross-reviews, and browser journeys on the local runtime |
| Web app | Web accessibility and security checks, UI review and named browser journeys |
| Altair | Process structure and Python comparison when a Python original is present |
| ML and DL | Data splitting, baseline, seeds and reproducibility checks where applicable |
| Data | Requirements and user-flow checks plus the domain reviewer |
| Python and general | Requirements, shared delivery checks, and user flows on the delivered entry point |
| Auto | Shared gates and applicable domain checks inferred from the project files |

Engine checks track recurring failures separately from agent pre-checks. They pause automatic model repairs when the same blockers recur or a local verifier is unavailable. A later gate check can reuse passing user-flow results when the attempt, inputs, tested files and required count still match. An explicit user-flow verification always runs the tests.

MxAgentic runs this check at generic Release (G), Mendix Test (6), and every defect and enhancement round. It runs after the other MxTox checks, before approval. For CLI jobs, `gate <stage> --user-flows` enables the same check.

Put `user-flows.json` in the task root, or in `mxapps` for Mendix. Each requirement in `memory/TRACE.md` (generic) or `docs/progress/TRACE.md` (Mendix) needs one named, executable journey. Record the actual entry point the user described. Add a trace row for each new acceptance criterion in a change or defect round.

For a change round, map every saved request file to the criteria that verify it. For example, add `"changes": { "E2": { "CR-settings.md": ["REQ-01"] } }`. Use the path relative to the round's request folder. Mendix uses the full round identifier too, such as `D3`.

```json
{
  "build": ["START.ps1", "workspace/dist"],
  "runner": { "kind": "playwright", "config": "workspace/playwright.acceptance.config.ts" },
  "flows": [
    {
      "id": "REQ-01",
      "entry": "Workspace home → left sidebar → Settings",
      "startPath": "/",
      "file": "workspace/tests/acceptance.spec.ts",
      "test": "[REQ-01] Both messaging switches are available from the sidebar"
    }
  ]
}
```

Use the exact test name in its specified file. List the delivered runtime files and launcher in `build`. The verifier tracks relative JavaScript and TypeScript imports from the test files and runner configuration. List fixtures or files loaded dynamically in `runner.inputs` so changes invalidate saved results. Build before starting the check. Tests must exercise the listed build without rebuilding or editing it. Keep runtime data, test results and temporary files outside the listed build. For Mendix, include the `.mpr` and its project resources. The check verifies the local build that Playwright launches.

For web and Mendix, use Playwright with one `webServer` that starts the built application on loopback and sets `url` and `reuseExistingServer: false`. Use the same origin for `baseURL`. Each test uses `page.goto` to start at its `startPath`, then performs the user's actions and asserts the outcome with Playwright `expect`. The reporter checks the observed first navigation and requires an assertion. Keep test data isolated, especially for notifications and deployments. For headless products, `"runner": { "kind": "node" }` runs named `node:test` cases and does not need `startPath`. A case can invoke the product's normal CLI with a fixture and assert the output file's contents.

If review stamps are stale, the gate can still refresh the local user-flow evidence. Approval requires fresh reviews and passing evidence for the current build. A shared first-navigation mismatch is grouped in the findings and pauses automatic model repair so the test setup can be corrected before more tokens are spent.

The harness reads a fresh test runner report. Missing, skipped, failed and expected-failure checks leave the delivery awaiting verification. The result records the stage, requirement IDs, entry points and SHA-256 fingerprint of the declared delivery and tests. Changes to those inputs or the stage attempt invalidate the result. `verify-user-flows <stage> --root <project> --type generic|mendix` reruns the checks without a model call. `user-flow-status` checks the result for that stage.
