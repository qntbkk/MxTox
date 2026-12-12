---
name: mxtox-mendix-stages
description: Use for every stage of a Mendix app (P,0..6,D,E,U,M): handover notes, build plan, exec wrapper, acceptance run.
domains: mendix
---
# Mendix stage contract
Every stage writes docs/progress/stage-<id>.md (>= 200 characters: what was decided, artefacts, open questions; TBD/???/TODO makes the gate PENDING and a person answers).

MxAgentic checks these level-two sections before approving a planning stage:

| Stage | Required sections and their content |
|---|---|
| P Kickoff | **Outcome**, **Scope**, **Source documents**. Name the desired result, what is excluded and the documents that define scope. |
| 0 Triage | **Priorities**, **Dependencies**, **Operator decisions**. Identify prerequisites, priorities and the decisions the operator must make. |
| 1 Analysis | **User workflows**, **Data and integrations**, **Risks**. Describe realistic journeys, systems and data boundaries, and ways to check high-risk assumptions. |
| 2 Requirements | **Requirement coverage**, **Acceptance scenarios**. Give each trace ID its own source or requirement explanation and describe measurable expected results. |
| 3 Design | **Design coverage**, **Roles and permissions**, **Failure handling**, **Visual design**, **Widgets**. Map each trace ID to an actual design decision and describe access and failure paths. Link the design reference and summarise the widget plan (see Design first below). |
| 4 Build plan | **Build sequence**, **Dependencies and ownership**, **Verification plan**. Name the order, ownership and prerequisites. Give every trace ID a planned check with an action and expected outcome. Widgets to install or build come first, each under its own `## Widget: <Name>` heading. |

## Design first (stage 3) and widget plan (stages 3-5)
The app must look like a hand-built product page, not a default Atlas form. So the look is decided and approved BEFORE
the first page is written, and the build is checked against it.

1. **Design reference.** Use the operator's mockups in `source/documents/04-mockups/` when they exist. Otherwise build
   an HTML prototype of every main screen: the toolkit's `design/wireframes/*.html` assembled into
   `design/prototype.html` (upstream skill `design-artifacts.md`), or `docs/design/prototype/index.html`. Product
   quality: a clear page shell, real hierarchy, KPI tiles, Data-grid-like tables with status badges, charts with the
   design's palette (dataviz rules), empty/error states, realistic sample data. No lorem ipsum. Declare the design
   tokens in the prototype's `:root` with the mxcli theme names (`--mxt-brand`, `--mxt-ground`, `--mxt-surface`,
   `--mxt-ink`, `--mxt-line`, `--mxt-font`, `--mxt-radius`, ...; full list: `./mxcli.exe theme show signal`) and style
   the prototype with them, so the Mendix theme is generated from the very same values (gate DES005).
2. **Screens.** Capture every main screen of the reference at 1440 x 900 into `docs/design/screens/<screen>.png`
   (Playwright). These images are what stage 6 compares the app with.
3. **`docs/design/DESIGN.md`** with `## Visual direction`, `## Design tokens` (colours, font family and scale, spacing,
   radius, shadow) and `## Screens` (one row per reference image: image file -> Mendix page -> role). The stage 3
   approval of the operator covers these screens.
4. **Widget plan.** Run the `mxtox-mendix-widget-scout` agent: it writes `docs/progress/widget-plan.json`, one row per UI
   need (core / platform / library / marketplace / custom, with the widget id). Check with `{{MXTOX}} design-check --root .`.
4a. **Specifications BEFORE the build** (skill `mxtox-mendix-design-specs`; gates DSN001-DSN030). In this order: `{{MXTOX}} mockup-measure --root .` (measured facts) ->
   `mxtox-mendix-designer` writes `docs/design/COMPONENTS.md` (every component of every reference image) -> the widget plan -> `mxtox-mendix-widget-designer` writes
   `docs/design/widgets/<Widget>.md` for every custom widget -> `{{MXTOX}} spec-check --root .` -> the independent `mxtox-mendix-spec-reviewer` (another model, `--role specreview`).
   The architect (`mxtox-mendix-architect`) decides the structure first and plans the build in stage 4 from these documents. Departures from the mockups are `DEP-n` items for the operator.
5. **Theme from the design.** In stage 5, before the first page:
   `./mxcli.exe theme create <name> -p <app>.mpr --from <prototype file>` then `./mxcli.exe theme apply <name> -p <app>.mpr`
   (mxcli skills `theme-styling`, `migrate-design-prototype`), so the tokens reach the compiled theme (gate DES010/DES011).
   If the project has the toolkit's `bin/check-design-reaches-app.sh`, run it after the theme build.
6. **Pages from the plan.** Build each page with the widgets the plan names for its screen and the classes of the theme.
   Lists of records in Data grid 2 or Gallery, charts in chart widgets, inputs in a layout grid. Custom widgets are built
   by the `mxtox-widget-builder` agent before the modules that place them.
7. **Look at every page against its design WHILE you build (stage 5).** After each page or theme change, run the app, capture the page
   as the role it is for (1440 px wide, real seed data) and save it as `docs/design/built/<Page>-1440.png`. Keep the capture in a
   re-runnable script (`tests/design-capture.mjs`, Playwright). Then run `{{MXTOX}} design-compare --root .`: it compares each built page with its
   reference image (page colour, palette, accent) and writes side-by-side images (left reference, right built) to
   `docs/progress/reports/design/`. Open them and fix what you see before you move on. The gate runs the same comparison and
   fails stage 5 while a page still wears the default look (DSG001 no screenshot, DSG002 screenshot older than the page or theme,
   DSG003 does not look like the design, DSG004 screenshot is a copy of a reference image).
8. **Design review.** `mxtox-mendix-design-reviewer` compares the running app with each reference screen and stamps `--role design`.
   Required at stage 5 (after the last page change, before the cross-review of the finished build) and again at stage 6 only if something changed.

Gate rules: DES001-DES005 (reference, screens, DESIGN.md, prototype tokens) and WGT001-WGT004 (plan) at stage 3;
WGT010-WGT012 (widget items in the build plan) at stage 4; from stage 5 on WGT020-WGT022 (custom widget source and
package, planned widgets used on pages) and DES010/DES011 (design theme created and applied).

## Model quality (stage 5, 6, D, E)
The gate reads the model back and fails on (`{{MXTOX}} quality --root . --mxcli <exe>` shows the same list):
- LAY001/LAY002: a microflow, nanoflow or domain model is not laid out. `{{MXTOX}} exec` lays out the touched modules
  after every write; `{{MXTOX}} layout --project . --mxcli <exe>` lays out everything. Do not write `@position` by hand;
  the style lives in `.claude/layout-config.yaml`.
- MXQ-MXTOX001 / MXQ-CONV011: database retrieve or commit inside a loop, directly or through a called sub-microflow (N+1).
- MXQ-QUAL003 (> 25 activities), MXQ-QUAL001 (McCabe > 10), MXQ-CONV014 (Continue error handling),
  MXQ-MPR008 / MPR011 (overlapping or escaped activities), MXQ-MPR010 (form inputs outside a layout grid).
Warnings (CONV009, CONV021, ...) come back with the findings; fix them when you touch that microflow.

Use one concrete line per trace ID in the coverage or verification section. In build-plan.md, describe the work and expected evidence under each module heading. For a section that does not apply, record a reason specific to the task. Raise any unresolved decisions through the stage's questions before building.

In Stage 6 finish the model, test scripts and setup before asking for review. Run `{{MXTOX}} verify-user-flows 6 --root . --type mendix --min-tests <configured minimum>` on that version, then obtain the required reviewers' stamps. A review-only repair should leave passing test and product files alone. If the runtime or tool is unavailable, report the specific blocker and ask for help instead of repeating the same model call.
- 2, 3: {{TRACE}} at level plan. 4: also docs/progress/build-plan.md with one "## Module: <Name>" heading per module.
- 5: model writes ONLY through `{{MXTOX}} exec <script.mdl> --project . --mxcli <exe>` (check -> exec -> lint -> ledger; exit 4 = script invalid, 5 = lint errors, 6 = tool failure). Never call `mxcli exec` yourself. Model cells must name existing elements (`Module.Entity`). After each module run mxtox-mendix-model-reviewer. Gate also runs `mxcli lint`.
- 6: real runtime and real Playwright journeys writing tests/results/acceptance.xml (at least the configured number of non-skipped cases, all passing, ids of the acceptance criteria in the test names), Test cells filled, then mxtox-delivery-reviewer.
- In MxAgentic, stages 6, D and E also need `user-flows.json` in the project. Read User-flow verification in the harness README. Include the .mpr and resources, use a Playwright config that launches the local Mendix runtime, and give every trace requirement a named user journey. The harness runs those journeys and reads their results itself.
- Never print or store tokens. No deployment, no git push.
Check: `{{MXTOX}} gate <stage> --root . --type mendix [--mxcli <exe>]`.

## Per-module review and cross-review (v0.5.0)
Stage 5: after EACH module, run `mxtox-mendix-model-reviewer` for that module; it stamps `--role module-<Module>`. The stage 5 gate lists every `## Module:` of the build plan and fails without a clean PASS stamp for each one. Then the correctness and adversarial reviewers stamp the whole model (different models). Stage 6 adds the security reviewer. `mxtox review-policy` shows the roles and models.

## Evidence reports, hand-off and restarts (v0.8.0)
- **Stage report.** Whenever the engine runs the gate it writes `docs/progress/reports/stage-<id>.html` and `.md` from the files, the ledger and the
  checks (never from an agent's claim): trace rows against the model, reviews, design comparison with side-by-side images, plan against built,
  cost. Read the Markdown version before you report a stage as ready; never edit it. `{{MXTOX}} stage-report <stage> --root . --type mendix` refreshes it.
- **Say what is verified.** In your summary separate "checked by code" (gate, trace names, design comparison, mx check) from "I did" (your own notes).
  Never write "all requirements covered" unless the report's Requirement trace check is OK.
- **A restart is a new conversation.** The engine starts a fresh session when the old one has grown very long (every turn re-reads it: slow, expensive,
  less accurate). Then read `docs/progress/HANDOFF.md` first (generated: gate findings, reviews, pages against the design, last model writes,
  recent commits, operator decisions) and `docs/progress/RESUME.md`; do not read the whole transcript, do not redo finished work, do not re-apply a script
  the ledger lists as applied. Keep RESUME.md current in small saved steps so a restart loses nothing.
- **Model writes while helpers run.** Only the lead writes the model (`mxtox exec`). Helpers build widgets, scripts and tests in their own folders; when a
  helper needs the model checked, it asks the lead.
- **A built widget counts only when it is proven in the app.** The helper that builds a custom widget reports the `.mpk` in `widgets/`; the lead then (1) reads the package definition (`mxcli widget extract` / `describe`), (2) places the widget through `mxtox exec` (which runs mx check on the page), (3) captures the page that shows it with real data (`docs/design/built/`) and runs `mxtox design-compare`. Do this right after the helper reports, not at the final review. A helper never opens the .mpr for writing, so the answer "not checked in the model" from a helper is expected: the lead owes that check.
