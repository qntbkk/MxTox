# Requirement package: index for the AI agent

> This file is read by the AI agent. It explains what each folder of this package contains and
> which folder wins when two of them disagree. Fill in the table at the bottom; leave the rest
> as it is.

## How to read this package

| Folder | Content | Authority |
|---|---|---|
| `01-business-requirements/` | **BRD**: why the app exists, users, scope, business rules | Highest. The business rules here win over every other folder |
| `02-functional-design/` | **FDS**: pages, flows, fields, statuses, permissions per role | Wins on *how* the app behaves |
| `03-technical-requirements/` | **TRS**: integrations, data, security, non-functional, platform constraints | Wins on technical constraints (versions, endpoints, security) |
| `04-mockups/` | Screens: PNG/JPG/PDF exports, sketches, Figma/Excel wireframes | Wins on **layout**. Implement what you see; list every deviation |
| `05-theme/` | Design tokens and CSS/SCSS: colours, fonts, spacing, component styles | Wins on **look**. Map the tokens to Atlas/SCSS variables in `themesource` |
| `06-data/` | Sample or initial data (CSV/JSON/XLSX) | Data to import or seed. Never inline it; build imports or seed microflows |
| `07-reference/` | Existing code, an old app, screenshots of a system to replace | Reference only. Never copy code; reproduce the behaviour in Mendix |
| `09-acceptance/` | Acceptance criteria (Given/When/Then) | The definition of done. Stage 6 tests every criterion |

`08-agent-skills/` is **not** a requirement. ICX installs it into the project's `.claude/`
folder as skills and subagents: the team's own Mendix standards.

## Conflict rule

Use this order: BRD > FDS > TRS > mockups > theme > reference. If two documents still
contradict each other, return `needs_input` and quote both passages. Do not guess.

## Package facts (fill in)

| Item | Value |
|---|---|
| App name | MyApp |
| One-sentence purpose | ... |
| Owner / product owner | ... |
| Mendix version | 11.12.6 |
| Demo or production intent | Demo / POC / Production |
| Modules (expected) | e.g. Core, Admin |
| Out of scope | ... |
