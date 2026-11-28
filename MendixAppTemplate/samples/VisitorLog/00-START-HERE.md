# Requirement package: index for the AI agent

| Folder | Content | Authority |
|---|---|---|
| `01-business-requirements/` | BRD | Highest |
| `02-functional-design/` | FDS: entity, pages, rules, security | How the app behaves |
| `03-technical-requirements/` | TRS | Technical constraints |
| `09-acceptance/` | Acceptance criteria | Definition of done |

Conflict rule: BRD > FDS > TRS. If documents still contradict each other, return `needs_input`.

## Package facts

| Item | Value |
|---|---|
| App name | VisitorLog |
| Purpose | Reception registers office visitors and signs them out |
| Owner / product owner | Facility team (demo) |
| Mendix version | 11.12.6 |
| Demo or production intent | Demo |
| Modules (expected) | Visitors |
| Out of scope | Badge printing, email, SSO, reports |
