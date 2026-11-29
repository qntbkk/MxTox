---
name: mxtox-stage-build
description: Use in the build stage (B) of any task: tests with the code, trace Model/Test columns, lint.
---
# Stage B gate
Needs: non-empty workspace/, {{TRACE}} at level build (every Model cell resolves), lint clean (no secrets, no absolute user paths, pinned dependencies).
1. One requirement at a time: mxtox-test-writer writes the test, then you implement.
2. Fill the Model cell as soon as the code exists. Seeds fixed, one run command, relative paths.
3. Check: `{{MXTOX}} gate B --root . --type {{TYPE}}`, and `{{MXTOX}} lint --root .` for the findings list.

## Spec-first tests (v0.5.0)
Before building, run `mxtox-test-writer` for every requirement row (tests expected red), then `{{MXTOX}} tests-lock`. Build until the locked tests are green. The gate fails when a locked test is changed or deleted; add new tests freely. If a requirement changed, `{{MXTOX}} tests-unlock --reason "<why>"` records it in the ledger.
