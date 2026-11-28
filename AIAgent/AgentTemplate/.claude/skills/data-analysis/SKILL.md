---
name: data-analysis
description: Use when a task cleans, joins, profiles, aggregates or visualizes data (CSV, Excel, Parquet, SQL) with pandas/polars, produces EDA, KPIs, charts or a data report, or prepares data for ML or Altair.
---

# Data analysis

## Load safely
- Read with explicit types where known (`dtype`, `parse_dates`), `encoding='utf-8'` (Thai
  Excel exports may be `cp874` / `utf-8-sig`), decimal/thousands separators.
- Excel: `pd.read_excel(sheet_name=None)` to see all sheets first; header row position.
- Log row/column counts after every load, filter and join.

## Profile (save as `workspace/reports/profile.md`)
Columns, types, missing %, unique counts, min/max, top categories, duplicates on the business
key, date ranges, suspicious values (negative quantities, future dates, sentinel values like
-999 or 1900-01-01).

## Clean and join
- Keep the raw file untouched; write cleaned data to `workspace/data/processed/`.
- Joins: check key uniqueness first (`validate='one_to_one'` / `'many_to_one'` in `merge`),
  count rows before/after, report unmatched keys.
- Standardize categories (trim, case), units and time zones; document every rule.

## Analyse and visualize
- Answer the question asked; state definitions of every KPI (numerator, denominator, period).
- Charts: matplotlib/seaborn/plotly; title, axis labels with units, sorted bars, no 3D/pie for
  many categories; save PNG/HTML in `workspace/reports/`.
- Distinguish correlation from causation; show uncertainty (CI) where it matters.

## Deliver
Notebook or script that reproduces every number, the report (markdown/HTML/Excel), and the
cleaned data if requested. Numbers in the report must come from the script output.
