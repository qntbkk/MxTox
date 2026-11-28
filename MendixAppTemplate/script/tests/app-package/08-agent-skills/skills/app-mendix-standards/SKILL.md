---
name: app-mendix-standards
description: The team's Mendix naming, structure and security standards for this app. Use whenever you create or rename entities, attributes, microflows, nanoflows, pages, snippets, enumerations, constants, module roles or folders, and before every MDL script you execute.
---

# Team Mendix standards

Apply these on top of the toolkit's lint rules. If a rule here conflicts with a toolkit gate,
the gate wins; record the conflict in PROJECT.md.

## Naming
| Element | Pattern | Example |
|---|---|---|
| Entity | PascalCase singular noun | `Ticket`, `TicketComment` |
| Attribute | PascalCase; booleans start with Is/Has/Can | `IsActive`, `CreatedOn` |
| Enumeration | `ENUM_` + PascalCase | `ENUM_TicketStatus` |
| Microflow called from a button | `ACT_<Entity>_<Verb>` | `ACT_Ticket_Assign` |
| Data source microflow | `DS_<Page>_<What>` | `DS_TicketDetail_Comments` |
| Sub microflow | `SUB_<Entity>_<Verb>` | `SUB_Ticket_NextNumber` |
| Validation | `VAL_<Entity>` | `VAL_Ticket` |
| Scheduled event / queue task | `SE_` / `TASK_` | `SE_Ticket_Escalate` |
| Page | `<Entity>_<Purpose>` (Overview, Edit, View, NewEdit) | `Ticket_Overview` |
| Snippet | `SNIP_` | `SNIP_TicketHeader` |
| Constant | `CONST_` or the module's existing convention | `CONST_ScoringBaseUrl` |

## Structure
- Folders per feature: `<Feature>/Pages`, `<Feature>/Microflows`, `<Feature>/Services`.
- No more than 25 activities per microflow. Split into SUB_ flows.
- Every REST call has error handling (custom error handler with a log line and a user message).
- Use no hard-coded URLs or keys: constants only, with dev defaults.

## Security
- Security level Production. Every entity has access rules; every XPath on a user-owned entity is restricted to the owner.
- No anonymous access unless the FDS says so.
- Demo users are created only by a startup microflow behind the constant `CONST_CreateDemoUsers` (default true in dev).

## Documentation
- Every microflow has a one-line documentation text: what it does and who calls it.
- Every deviation from mockups or requirements is written to `docs/` (the toolkit's register).
