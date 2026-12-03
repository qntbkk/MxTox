---
name: mxtox-stage-round
description: Use in defect (D) and enhancement (E) rounds: ledger, regression test, trace update, fresh review.
---
# Round gate (D and E)
1. Defects: mxtox-defect-triager (reproduce, ledger, root cause, regression test, close with --test).
2. Enhancements: add rows to {{TRACE}} first (acceptance), then test, then code.
3. Re-run ALL checks, update DELIVERY.md and memory, run mxtox-delivery-reviewer again.
4. Update `user-flows.json` in MxAgentic tasks. Map every saved request file to the criteria it changes, add named regression tests that use the actual reported entry point, and list the changed build outputs. See User-flow verification in the harness README.
Gate: trace full, lint clean, no open blocker/high defect, fresh review. Check: `{{MXTOX}} gate <round id, e.g. E4> --root . --type {{TYPE}}`.
