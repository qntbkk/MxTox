---
name: mxtox-requirements-trace
description: Use when writing or checking the requirement trace table {{TRACE}} (requirement -> acceptance -> model -> test), in any stage.
---
# The trace table
File {{TRACE}}, one row per requirement:

| Req | Requirement | Acceptance | Model | Test |
|---|---|---|---|---|
| REQ-01 | Import the CSV | Given a CSV with 3 bad rows, the report lists exactly 3 rejects | {{WORK}}/src/importer.py::import_rows | {{WORK}}/tests/test_import.py::test_REQ_01_rejects |

Rules (checked in code by `{{MXTOX}} trace-matrix --level plan|build|full`):
- Acceptance: a testable sentence, no "works", no TBD.
- Model: file path, `path::name` (name must occur in the file), or for Mendix a qualified element such as `Orders.Order` that occurs in the model sources.
- Test: an existing test or evidence file, optionally `path::test name`.
- Ids are unique. Never delete a row to pass: change the task text via the operator.
Levels: plan = acceptance only, build = + model, full = + test.
