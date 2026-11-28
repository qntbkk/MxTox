# Functional Design Specification (FDS): MyApp

Document id: MYAPP-FDS-001 · Traces to: MYAPP-BRD-001

## 1. Domain model (business view)
| Entity | Purpose | Key attributes (type) | Relations |
|---|---|---|---|
| Ticket | A support request | Title (String 200), Description (String unlimited), Priority (enum Low/Medium/High), Status (enum) | many-to-one Category, many-to-one Requester (Account) |
| Category | Classification | Name (String 100, unique), Active (Boolean) | one-to-many Ticket |

## 2. Status model
```
New --assign--> Assigned --start--> InProgress --resolve--> Resolved --confirm--> Closed
                                                   Resolved --reopen--> InProgress
```
| Transition | Who may do it | Condition | Side effect |
|---|---|---|---|
| assign | Agent, Admin | Category set | Notify assignee (in-app) |

## 3. Pages
Give every page an id. Link it to a mockup file in `04-mockups/` when one exists.
| Id | Page | Role(s) | Purpose | Main widgets | Mockup |
|---|---|---|---|---|---|
| PG-01 | My tickets | Requester | Own tickets | Data grid 2 with filters (status, date), New button | 04-mockups/PG-01.png |
| PG-02 | Ticket detail | All | View or edit one ticket | Form, comment list, status buttons | 04-mockups/PG-02.png |

For each page, list the fields shown, the buttons with their actions, validation messages and empty states.

### PG-01 My tickets
- Columns: Number, Title, Status (badge colour per status), Priority, Created on (dd-MM-yyyy)
- Default sort: Created on, newest first. Page size 20
- Button **New ticket** → PG-03
- Empty state: "You have no tickets yet."

## 4. Functional rules (system behaviour)
| Id | Rule | Traces to |
|---|---|---|
| FR-01 | Ticket number = TCK-yyyy-00001, sequential per year | BR-.. |

## 5. Security matrix (role × entity: C/R/W/D)
| Entity | Requester | Agent | Admin |
|---|---|---|---|
| Ticket | C, R own, W own while New | R all, W | CRWD |

## 6. Navigation
Menu items per role, home page per role.

## 7. Notifications, emails and scheduled jobs
Which events, which text, which schedule? Write "none" if there are none.
