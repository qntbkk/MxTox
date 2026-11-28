---
name: app-ui-theme
description: How to apply this app's design tokens (05-theme/theme-tokens.css) and mockups to Atlas pages. Use when creating or styling pages, layouts, navigation, data grids, charts, badges or the SCSS theme.
---

# Applying the app's look

1. Read `source/documents/05-theme/theme-tokens.css` and every mockup in `source/documents/04-mockups/`.
2. Map the tokens to Atlas variables in `themesource/<module>/web/custom-variables.scss`:
   - `--brand-primary` → `$brand-primary`; `--color-success|warning|danger|info` → `$brand-success|warning|danger|info`
   - `--font-family` → `$font-family-base`; `--font-size-base` → `$font-size-default`
   - `--radius` → `$border-radius-default`; `--bg-page` → `$bg-color`
3. Put component rules (cards, badges, KPI tiles) in `themesource/<module>/web/main.scss` as
   Atlas-style classes, and apply them through the widget `class` property, never inline styles.
4. Layout: use Atlas layout grids (row/col). Match the mockup's column split at 1440 px and check 1024 px.
5. Status values get a badge class per value (`badge-status-<value>`), with colours from the semantic tokens.
6. After each page, render it (the toolkit's look/browser proof). Compare it with the mockup and
   write any difference to the fidelity list in `docs/`.

Don't invent colours. If a needed colour has no token, use the closest token and record the deviation.
