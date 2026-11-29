---
name: mxtox-mendix-stages
description: Use for every stage of a Mendix app (P,0..6,D,E,U,M): handover notes, build plan, exec wrapper, acceptance run.
---
# Mendix stage contract
Every stage writes docs/progress/stage-<id>.md (>= 200 characters: what was decided, artefacts, open questions; TBD/???/TODO makes the gate PENDING and a person answers).
- 2, 3: {{TRACE}} at level plan. 4: also docs/progress/build-plan.md with one "## Module: <Name>" heading per module.
- 5: model writes ONLY through `{{MXTOX}} exec <script.mdl> --project . --mxcli <exe>` (check -> exec -> lint -> ledger; exit 4 = script invalid, 5 = lint errors, 6 = tool failure). Never call `mxcli exec` yourself. Model cells must name existing elements (`Module.Entity`). After each module run mxtox-mendix-model-reviewer. Gate also runs `mxcli lint`.
- 6: real runtime and real Playwright journeys writing tests/results/acceptance.xml (at least the configured number of non-skipped cases, all passing, ids of the acceptance criteria in the test names), Test cells filled, then mxtox-delivery-reviewer.
- Never print or store tokens. No deployment, no git push.
Check: `{{MXTOX}} gate <stage> --root . --type mendix [--mxcli <exe>]`.

## Per-module review and cross-review (v0.5.0)
Stage 5: after EACH module, run `mxtox-mendix-model-reviewer` for that module; it stamps `--role module-<Module>`. The stage 5 gate lists every `## Module:` of the build plan and fails without a clean PASS stamp for each one. Then the correctness and adversarial reviewers stamp the whole model (different models). Stage 6 adds the security reviewer. `mxtox review-policy` shows the roles and models.
