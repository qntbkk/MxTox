# Acceptance criteria: VisitorLog

| Id | Given | When | Then |
|---|---|---|---|
| AC-01 | reception1 is signed in | registers "Anna Lee, Contoso, host Somchai" | Anna Lee appears in Inside now with the current time |
| AC-02 | Anna Lee is inside | reception1 clicks Sign out | she leaves Inside now and appears in History with both times |
| AC-03 | a visit signed in at 09:00 | someone sets sign-out 08:30 | the change is refused with a message |
| AC-04 | reception1 is signed in | opens History | there is no Delete button |

Demo users: reception1 (Receptionist), admin1 (Admin).
