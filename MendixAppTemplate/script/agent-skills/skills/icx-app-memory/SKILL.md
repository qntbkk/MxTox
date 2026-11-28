---
name: icx-app-memory
description: "Use when starting any work on an already generated Mendix app (enhancement, defect, question), and when finishing a stage, round or memory hand-over: read and update docs/APP-MEMORY.md, the short project memory that lets a person or agent continue months later without earlier conversations."
---
# The app memory (docs/APP-MEMORY.md)

Conversations disappear (Claude Code deletes them after about 30 days; another PC has none).
The files are the memory. APP-MEMORY.md is the entry point: short, current, factual.

## Reading it (start of every piece of work)
1. Read docs/APP-MEMORY.md completely (it is short by design).
2. Then only what your task needs: the module's decisions in PROJECT.md, RESUME.md, the last
   round's RESULTS.md. Query the model with `./mxcli.exe` for anything structural.
3. If APP-MEMORY.md and the model disagree, the model wins: fix the memory at the end.

## The rule
Write down what no query can answer: purpose, why things are the way they are, what is
deliberately NOT done, constraints, how to run and verify, what is open. Do not transcribe what
`./mxcli.exe` can list (all entities, all microflows): it goes stale silently. Name the anchors
(module, page id PG-xx, microflow name) so a reader can query the details.

## Structure (keep the headings; at most ~250 lines)

```markdown
# <App>: app memory
Updated: <date> by <stage / round> · Mendix <version> · Generated with ICX

## Purpose and users
2-4 lines: what the app does, for whom. Roles (user roles -> what each can do, one line each).

## Modules
| Module | Responsibility | Key pages | Key microflows / workflows |

## Key decisions (why)
- <decision> - <reason> (PROJECT.md ref, CONFIRMED/ASSUMED, date)
Only decisions a newcomer could get wrong. Link the rest: "more in PROJECT.md".

## Deliberately not done / constraints
Scope-out items, licence limits, things switched off (e.g. email sending flag off by default).

## Marketplace modules and custom widgets
| Item | Version | Why | Configuration needed |   (from docs/marketplace.md, widgets/, widgets-src/)

## Configuration and secrets (names only, never values)
Constants the operator must set (SMTP, API keys) and where.

## Run, test, package
Exact commands that work on this project (local run with hsqldb, demo users from docs/HANDOFF.md,
acceptance journeys, unit tests, package). Known machine-specific workarounds.

## Quality status
Last results: docker check, lint (errors/warnings), unit tests, acceptance journeys (x/y),
date. Where the reports are.

## History
| Date | Step | What changed |   (stages, defect rounds D-n, enhancement rounds E-n; one line each)

## Open questions and known issues
Numbered; who must decide; link to the file with details.
```

## Updating it (end of every stage 6, round or hand-over)
- Change only the sections your work affected, plus "Updated", "Quality status", "History".
- Remove statements that are no longer true. Never leave "in progress" for finished work.
- Commit with the work: `docs(memory): <what>`.
