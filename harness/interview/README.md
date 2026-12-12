# The frozen question sets of MyMxTox

`base.json` holds the universal sections of the use-case template (`../../use-case-interview.html`, the master): S01 to S11, Later (SL) and the derived Open items (SA), plus SX, the environment and constraints that every task type needs. One file per task type adds its own authored sections and says which sections it asks:

| File | Task type | Authored sections |
|---|---|---|
| `mendix.json` | Mendix application | MX platform choices |
| `webapp.json` | web application | WR run and test entry |
| `altair.json` | Altair AI Studio process | AL parity with the original |
| `ml.json` | machine learning | ML target, metric, baseline, split |
| `dl.json` | deep learning | ML and DL hardware, framework, reproducibility |
| `data.json` | data analysis | DQ questions and output |
| `python.json` | Python program | PY interface and packaging |
| `general.json` | anything else (also the set for type `auto` until the agent classifies the task) | GD audience and deliverable |

A test (`harness/tests/interview.test.mjs`) keeps the numbered titles, Later and Open items of `base.json` equal to the template block in the HTML, so the HTML stays the master. Another test lints these files: no company data, absolute paths, prices, secrets or placeholders. The repository is public.

## Overlay keys
- `need`: section id -> `R` (required) or `O` (optional: decide it or mark it not_applicable with a reason). A section that is not listed is not asked.
- `reword`: a new `ask` for a base section, when it reads differently for this type (for a pipeline, "People" means who consumes the result).
- `fields`: per field id overrides: `skip` (not asked), `required`, `requiredWhen` (null removes it), `ask`.
- `sections`: the authored sections of this type.

## Field types
`text`, `quantity` (`{"value": 5, "unit": "orders"}`), `choice` (one of `options`), `list` (array of short texts), `table` (one item per row; `cols`, a trailing `?` marks an optional column; `colEnum` limits a column; `noneOk` lets one row say `none`).

## What the commands do with them
`mxtox interview-prepare --root <task> [--type T] [--size S|M|L]` composes the set for the type and size (about 2-3k tokens) and writes it as `MyMxTox/question-set.json`. The gate judges the interview against that frozen file as long as it is untouched (its hash is in `manifest.json`); an edited file is ignored and the harness's own set is used.

Sizes (from the template): Small = up to 2 kinds of people, 5 kinds of information, 5 screens; Medium and Large = 5, 10, 10 (Large shapes slice 1 in Medium size and lists the rest under Later). Rule IV010 fails an interview that exceeds its size while Later is empty.

## interview.json
```
{ "schema": 1, "domain": "only for type auto", "title": "short name",
  "sections": [ { "id": "S01", "status": "decided|open|not_discussed|not_applicable", "reason": "not_applicable only",
                  "items": [ { "field": "S01.problem", "value": ..., "source": { "type": "file|operator|assumed", "ref": "...", "quote": "..." } } ] } ],
  "assumptions": [ { "id": "A1", "section": "S04", "field": "S04.rows", "open_item": "...", "assumption": "...", "who_confirms": "..." } ],
  "contradictions": [ { "id": "C1", "section": "S04", "text": "question that quotes both", "sources": [ ... ] } ],
  "questions_for_operator": [ { "id": "Q1", "section": "S10", "field": "S10.volume", "text": "business words" } ],
  "requirements": [ { "id": "BP-01", "section": "S03", "text": "...", "acceptance": "testable sentence", "source": { ... } } ] }
```
The agent cannot accept its own assumptions or answer its own questions: that comes from `answers.json`, which only `interview-answer` and `interview-approve` write (append only).

## Rules
| Rule | Severity | Meaning |
|---|---|---|
| IV001 | error | manifest.json missing or invalid (type, size, input roots) |
| IV002 | error | interview.json missing, not JSON, wrong shape; or changed after the last interview-finish |
| IV003 | error / warning | a required section or field is missing, not_discussed or not_applicable; an open section that says nothing about what is open |
| IV004 | error / warning | an item without a source, a file that is not in the inputs, a quote that does not occur in the file or the answer; a PDF, image or office source is only a warning (code cannot read it) |
| IV005 | error | TBD, TODO, `???`, `<name>`, `...`, "standard approval flow" with no number |
| IV006 | pending | a question or an assumption waits for the operator |
| IV007 | error | an assumption without open item, assumption or who confirms; an assumed item whose row does not exist |
| IV008 | pending | a contradiction waits for the operator |
| IV009 | error | the input files changed since the interview (stage I only) |
| IV010 | error | version 1 is bigger than the chosen size and Later is empty |
| IV011 | error | no requirements, or an acceptance sentence that fails the plan-level trace check |
| IV012 | error / warning | the interview is not approved (stages after it: error; at the interview stage only a warning once it is complete) |
| IV013 | error | the operator answered, and the answer is not used in the interview yet |
| BP001 | error | a blueprint requirement BP-nn is missing from the trace table (P, B, V and rounds; Mendix 2-6 and rounds) |

Every rule exists only for a task that has `MyMxTox/manifest.json`. A task without it behaves exactly as before.
