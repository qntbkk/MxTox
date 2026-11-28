---
name: icx-widget-development
description: "Use when a page needs a UI element that no built-in, project or Marketplace widget provides (e.g. a network/graph visualization, a floor-plan or site map with markers, a Gantt view, a custom KPI tile) and you have to build a Mendix pluggable web widget (React + TypeScript), package it as .mpk, install it and place it on a page. Also use to fix or extend such a widget."
---
# Building a Mendix pluggable widget in an ICX project

Toolkit skills with the exact file formats (read the section you need with `sed -n`):
- `create-custom-widget`: scaffold, widget.xml property types, React component, build, checklist.
- `custom-widgets`: how MDL places any installed widget (`./mxcli.exe widget describe <name>`).
For heavy work, delegate to the subagent `icx-widget-builder` with a precise brief.

## 0. Is a custom widget really needed?

Go through skill `icx-marketplace` step 1 first. Build only when nothing fits, and write the
reason in docs/marketplace.md (row "custom widget <Name>", alternatives rejected).
Check "Allowed downloads" in your prompt: building needs the npm registry. If npm is not
authorized, stop and report it as a blocker instead of hand-writing the bundle.

## 1. Learn from the official sources (read, do not copy blindly)

| Source | Use it for |
|---|---|
| https://docs.mendix.com/apidocs-mxsdk/apidocs/pluggable-widgets/ | Concepts, widget.xml schema, lifecycle |
| https://docs.mendix.com/apidocs-mxsdk/apidocs/pluggable-widgets-property-types/ | Every property type (datasource, attribute, action, expression, widgets, object lists) |
| https://docs.mendix.com/apidocs-mxsdk/apidocs/pluggable-widgets-client-apis/ | ListValue, EditableValue, ActionValue, loading states |
| https://docs.mendix.com/howto/extensibility/create-a-pluggable-widget-one/ | End-to-end walkthrough |
| https://github.com/mendix/web-widgets (`packages/pluggableWidgets/*-web`) | Real, maintained widgets: copy patterns for datasource paging, loading states, accessibility, editor config |

Read pages with WebFetch (allowed for docs.mendix.com and github.com). For many files, take a
shallow, sparse copy of one reference widget, outside the model:

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/mendix/web-widgets .mxcli/ref/web-widgets
git -C .mxcli/ref/web-widgets sparse-checkout set packages/pluggableWidgets/<similar-widget>-web
```

Pick the closest reference: data from a datasource -> a gallery/datagrid/charts widget;
a single value -> a simple input widget. Never commit `.mxcli/ref/`.

## 2. Design the widget contract first

Write `widgets-src/<WidgetName>/README.md` before code:
- What it shows, which page(s) use it, which requirement / AC ids it serves.
- Properties (widget.xml): prefer a `datasource` + `attribute` properties linked to it, and
  `action` properties for clicks, over hard-coded entity names. Everything the page designer
  might want to change is a property (height, colours via CSS classes, labels).
- Behaviour while loading (`status === "loading"`), when empty, and on error.

## 3. Scaffold, build, package

Location: `widgets-src/<WidgetName>/` in the project. Make sure `.gitignore` contains
`widgets-src/*/node_modules/` and `widgets-src/*/dist/`.

Follow `create-custom-widget` steps 1-7 (package.json with `@mendix/pluggable-widgets-tools`,
`src/<WidgetName>.xml`, `src/package.xml`, `src/<WidgetName>.tsx`, component, CSS).
- packagePath: `com.<company>.widgets` (from PROJECT.md naming rules; else `com.icx.widgets`).
- Third-party libraries: only MIT / Apache-2.0 / BSD / ISC licences; record name, version and
  licence in the README. Typical choices: graph / network: cytoscape or vis-network;
  charts: echarts; maps: leaflet (with tiles allowed by the customer; no API keys in code).
- Do not run interactive generators (`npx @mendix/generator-widget` asks questions): write the
  files directly as the skill shows.

```bash
cd widgets-src/<WidgetName>
npm install
npm run lint
npm run build                       # -> dist/<version>/<packagePath>.<WidgetName>.mpk
cp dist/*/*.mpk ../../widgets/
cd ../..
./mxcli.exe widget extract --help   # then extract/register the new .mpk (skill custom-widgets, "Adding a Third-Party Widget")
./mxcli.exe fix widgets -p <app>.mpr
```

## 4. Place it and prove it works

1. `./mxcli.exe widget describe <name> -p <app>.mpr`: copy the MDL it prints.
2. Add it to the page through bin/exec.sh (never edit the .mpr directly).
3. `./mxcli.exe docker check -p <app>.mpr` -> 0 errors (CE0463 = run `fix widgets` again).
4. Run the app and look at the page with Playwright (toolkit helpers): it renders, shows real
   data, reacts to clicks, no console errors. Save a screenshot under docs/looks/.
5. Commit: `feat(widget): <WidgetName> <version>` (source + the .mpk in widgets/).

## 5. Changing it later

Bump `version` in package.json AND `src/package.xml`, rebuild, copy the new .mpk over the old
one, `fix widgets`, check, look again. Property changes in widget.xml require updating every
page that uses the widget (CE0463 tells you where).
