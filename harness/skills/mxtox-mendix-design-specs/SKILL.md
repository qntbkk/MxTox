---
name: mxtox-mendix-design-specs
description: Use in stages 3 to 5 of a Mendix app with mockups: the component specification of every screen (docs/design/COMPONENTS.md), the design specification of every custom widget (docs/design/widgets/<Name>.md), the measured facts of the mockups, and the review that must pass BEFORE anything is built.
domains: mendix
---
# Design specifications: decide on paper, then build

A wrong design is the most expensive mistake of a Mendix build: the pages, the widgets, the tests and the theme are all built on it. So the design is written down in
a form a program can check, reviewed by a different model than the one that wrote it, and only then built. Three artefacts:

1. **`docs/design/MEASURED.md`** (written by code: `{{MXTOX}} mockup-measure --root .`). Per reference image: size, ground colour, palette with shares, accent, and the
   rectangles of the page (position, size, fill) from the outside in. These are facts, not opinions: cite them, do not contradict them. They do not replace looking at
   the image: open every image (the Read tool shows it).
2. **`docs/design/COMPONENTS.md`** (senior UX / system analyst). One section per reference image that DESIGN.md `## Screens` maps to a page.
3. **`docs/design/widgets/<WidgetName>.md`** (senior developer). One file per custom widget of `docs/progress/widget-plan.json` (source `custom`, status not `dropped`).

Check with `{{MXTOX}} spec-check --root .` (the same rules the gate runs: DSN001-DSN012). Then the design-spec reviewer (a different model) stamps `--role specreview`.

## COMPONENTS.md: one section per screen
```
# Component specification
Measured facts: docs/design/MEASURED.md. Every count and every label below is taken from the image, not from memory.

## Screen: PG-02-recovery-planner.png -> DelayWarning.RiskDetail
Role: ProjectManager. Ground #0d1035, cards #151a48, accent #00e0b0 (MEASURED.md).
| # | Region (position, size) | Component | Realised by | Data | States |
|---|---|---|---|---|---|
| 1 | top band, full width, 64 px | Page title and role badge | layout header + Text | session user, role | - |
| 2 | left column x 24, 7 rows of 52 px | Ranked list of risks (ID, project, activity, score chip) | Data grid 2 (platform), chip = class dw-chip | Risk (score desc) | empty: "No open risks"; selected row |
| 3 | right panel x 760, 560 x 420 | Recovery plan panel: 3 chips, narrative, numbered plan, estimate, two buttons | custom widget RecoveryPanel (widgets/RecoveryPanel.md) | Plan | awaiting approval / approved / changes requested |
```
Rules (the gate checks the first four):
- The heading is `## Screen: <image file> -> <Module.Page>` and names a reference image and the page DESIGN.md maps it to.
- At least 3 component rows per screen; the columns are exactly the six above; **Realised by** is never empty (a core widget, a pluggable widget id or name from the
  widget plan, `layout`, `Text`, or a theme class).
- Every custom widget named in **Realised by** has a file in `docs/design/widgets/`.
- Count what the image shows: 4 KPI tiles are 4 tiles in one row, 5 sliders are 5 sliders. A repeated element is ONE row with its count in the region column.
- Quote the visible labels exactly (button texts, headings, chip texts). The reviewer compares them with the image.
- `## Departures` (optional, at the end): anything the mockup shows that you propose NOT to build or to build differently, with the reason. The operator decides
  (the stage waits for them); an undeclared omission is a defect.

## Widget design specification: the sections (all required)
```
# <WidgetName> design specification
Mockup regions: PG-03-graph-root-cause.png (centre canvas 880 x 520, right inspector 300 x 520); PG-03-graph-impact.png (same regions)

## Purpose and mockup mapping
What the widget shows and for whom; which regions of which reference images it realises, and what is NOT part of it (the page around it).

## Visual specification (measured)
Sizes, colours (hex from MEASURED.md), fonts and sizes, spacing, node and edge styles, legends: every value the mockup fixes. Quote the labels.

## Data contract
| Property key | Type | Required | Description |
|---|---|---|---|
| nodes | datasource | yes | entities shown as nodes: Activity (id, name, score) |
| edges | datasource | yes | associations drawn as edges |
| onSelect | action | no | microflow called with the selected node |
The keys are the `key` attributes of `src/<WidgetName>.xml`; the gate compares them with the built widget.

## Behaviour and states
Interactions (select, hover, zoom, keyboard), the algorithm where it matters (layout, ranking, limits), empty, loading and error states, how large a data set it must handle.

## Mendix integration
Pluggable widget API, supported Mendix version, where it is placed (page, placeholder), theme classes it relies on, the packages it needs (licence MIT, Apache-2.0, BSD or ISC) and how it is built and packaged.

## Test plan
The Playwright checks that prove the widget matches the mockup: selectors (`data-testid`), the numbers and texts to assert, the screenshot to compare. At least three checks.

## Acceptance checklist
| Region | The mockup shows | The widget does | Check |
|---|---|---|---|
| right inspector | title, 4 attribute rows, 2 buttons | same, from the selected node | RP-3 |

## Decisions and risks
Alternatives considered (including Marketplace widgets that were rejected and why), open questions, what can go wrong.
```
The widget builder builds exactly this and nothing more; a change of the design is a change of this file, reviewed again, not a surprise in the code.

## The review before the build
`mxtox-mendix-spec-reviewer` runs on a different model than the designers (policy role `specreview`). It counts the components in every image itself, compares them with
COMPONENTS.md, checks the measured values and the labels, checks that every widget specification is buildable (complete data contract, states, test plan) and that
nothing is specified that the mockup does not show. Its stamp covers `docs/design/`, the widget plan and the build plan only, so building code never makes it stale; a
change to a specification does.

Order: measure -> component specification -> widget plan -> widget specifications -> `spec-check` -> review -> fix and review again only what changed -> gate.
