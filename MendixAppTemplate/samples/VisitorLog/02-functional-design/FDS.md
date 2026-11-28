# Functional Design: VisitorLog

Document id: VL-FDS-001 · Traces to VL-BRD-001

## Domain model
| Entity | Attributes | Relations |
|---|---|---|
| Visit | VisitorName (String 100, required), Company (String 100, required), HostName (String 100, required), SignedInAt (DateTime, default now), SignedOutAt (DateTime, empty while inside), IsInside (Boolean, calculated: SignedOutAt empty) | none |

## Pages
| Id | Page | Roles | Content |
|---|---|---|---|
| PG-01 | Inside now (home) | Receptionist, Admin | Data grid of visits with no SignedOutAt: name, company, host, signed in (HH:mm). Button **Sign out** per row. Button **New visitor** → PG-02 |
| PG-02 | New visitor (popup) | Receptionist, Admin | Name, company, host; **Save** signs in now |
| PG-03 | History | Receptionist, Admin | Data grid of all visits, filter on sign-in date range; Admin has **Delete** per row |

## Rules
| Id | Rule |
|---|---|
| FR-01 | Sign out sets SignedOutAt = now (BR-02 validated) |
| FR-02 | Rows in PG-01 inside after 20:00 get the class `badge-late` (red) |

## Security
| Entity | Receptionist | Admin |
|---|---|---|
| Visit | Create, Read, Write SignedOutAt | Create, Read, Write, Delete |

Navigation: Inside now (home), History. Demo users: reception1 (Receptionist), admin1 (Admin).
