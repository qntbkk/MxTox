# Business Requirements: VisitorLog

Document id: VL-BRD-001 · Version 1.0

## Goal
Reception keeps a paper visitor book today. Replace it with a simple app: who is in the building right now, and who visited when.

## Roles
| Role | Who | Needs |
|---|---|---|
| Receptionist | Front desk (2 people) | Sign visitors in and out, see who is inside |
| Admin | Facility manager | Everything the receptionist can do + delete wrong entries |

## Scope
In: sign in, sign out, list of visitors inside, history with a date filter.
Out: badge printing, email to the host, reports, SSO.

## Business rules
| Id | Rule | Example |
|---|---|---|
| BR-01 | A visit needs visitor name, company and host name | "Anna Lee, Contoso, host: Somchai" |
| BR-02 | Sign-out time cannot be before sign-in time | Signed in 09:00 → sign-out 08:30 is refused |
| BR-03 | A visitor still inside after 20:00 is shown in red in the "inside now" list | |
