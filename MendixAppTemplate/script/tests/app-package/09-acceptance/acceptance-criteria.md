# Acceptance criteria: MyApp

Stage 6 turns every criterion into an automated test (microflow test or browser journey) and
reports pass or fail per id. Write them so that a person can check them in two minutes.

| Id | Given | When | Then | Traces to |
|---|---|---|---|---|
| AC-01 | I am signed in as requester1 | I create a ticket with title "Printer broken", category Hardware | It appears in My tickets with status New and number TCK-<year>-00001 | FR-01, PG-01 |
| AC-02 | A ticket is New | agent1 assigns it to himself | Status is Assigned and requester1 sees the assignee | BR-.. |
| AC-03 | I am signed in as requester1 | I open the Categories page by URL | Access is denied | Security matrix |

## Demo users for testing
| User | Role |
|---|---|
| requester1 | Requester |
| agent1 | Agent |
| admin1 | Admin |
