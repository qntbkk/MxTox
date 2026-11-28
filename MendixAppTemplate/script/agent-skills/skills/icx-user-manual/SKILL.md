---
name: icx-user-manual
description: "Use when writing or updating the user manual of a generated Mendix app (docs/manual/USER-MANUAL.md and .html): login per role, navigation, data entry with field rules, every feature step by step, roles and permissions, and a QA test guide. Also use at the end of every defect or enhancement round whose changes users can see."
---
# The user manual (docs/manual)

Readers: QA testers first (they must be able to test every feature without asking anyone), then
end users and key users. Write plainly: short sentences, numbered steps, exact button and field
labels as the app shows them (in **bold**), one action per step.

## Files

```text
docs/manual/
  USER-MANUAL.md        the manual (source, in git)
  USER-MANUAL.html      same content, one printable page (Ctrl+P -> PDF)
  img/<pg-id>-<role>.png screenshots, 1280x800
  test-data/            example import files (fictitious)
```
ICX copies the folder to `<copy folder>\manual\` for QA after the step.

## Structure of USER-MANUAL.md (keep the numbering)

```markdown
# <App>: user manual
Version: <date> · build <package date> · Mendix <version> · generated with ICX

## 1. About the app
Purpose in 3-5 lines. Who uses it (roles, one line each). Main objects (e.g. Finding, Project).

## 2. Getting started
### 2.1 Open the app
URL (local: http://localhost:8080), supported browsers, how the operator starts it
(`.\ICX.ps1 -RunApp` in the copy folder), how to start with a clean database.
### 2.2 Sign in
| Role | User name | Password | Lands on | Can do |
Copied exactly from docs/HANDOFF.md. Sign out, change password, session limits of the local runtime.
### 2.3 Navigation
Menu items per role (table), home page per role, screenshot of the home page.

## 3. Set-up data (do this first)
Order in which reference/master data must exist before transactions (e.g. Projects -> Trades ->
Locations -> users assigned). For each: where, who, fields, or which import file loads it.

## 4. Features
One subsection per feature, in the order a user meets them. For each:
### 4.n <Feature name> (PG-xx, roles)
- Purpose: one line.
- Steps: numbered, starting from the menu.
- Fields:
  | Field | Required | Type / format | Rule (validation message shown) | Example |
- Buttons: | Button | Visible when / for whom | What it does |
- Status changes and who is notified (table or "Draft -> Submitted -> ...").
- Screenshot: ![PG-xx as role](img/pg-xx-role.png)
- Notes: limits, what is deliberately not possible.

## 5. Processes and statuses
Each workflow / status model: states, allowed transitions, who may do each, what triggers
notifications, escalations, scheduled events (with their timing).

## 6. Imports, exports and reports
File formats (columns, types, required), sample files in test-data/, how to run, error handling.
Reports / dashboards: what each figure means and how it is calculated.

## 7. Roles and permissions
| Function | Role A | Role B | ... |  (Yes / Own only / Read / No)

## 8. QA test guide
### 8.1 Test environment
Start with a clean database, demo users, test data files, how to reset.
### 8.2 Test scenarios
| ID | Feature | Role | Steps | Expected result | AC ref |
At least one positive scenario per feature and per acceptance criterion, plus negative ones:
required fields empty, invalid formats, boundary values, wrong role (access denied), illegal
status transitions. Expected results quote the exact messages the app shows.
### 8.3 Already automated
Which scenarios tests/run-acceptance.mjs and the unit tests cover, and how to run them.
### 8.4 Reporting a defect
Put one file per defect in the copy folder's defects\ (template defects\_TEMPLATE-defect.md),
with steps, expected, actual, screenshot with the same id.

## 9. Known limitations and configuration still needed
Features not built, switched off (e.g. email sending), Marketplace items still manual, settings
an administrator must complete (constant names, never values).

## 10. Troubleshooting and FAQ

## Open points
Numbered; anything UNVERIFIED.
```

## HTML version
One self-contained page: `<!doctype html>`, UTF-8, a short `<style>` (system font, max-width
960px, tables with borders, `@media print` page breaks before each `h2`), a table of contents
linking to each section, images as `<img src="img/...">`. Same text as the Markdown; no scripts,
no external resources.

## Updating (defect and enhancement rounds)
Change only the sections the round affected (fields, buttons, rules, scenarios), add new
features as new 4.n subsections, update section 8 scenarios and section 9, regenerate the HTML,
refresh only the screenshots of changed pages, and bump "Version".
