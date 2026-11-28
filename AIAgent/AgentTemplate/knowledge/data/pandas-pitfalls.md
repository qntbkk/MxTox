# pandas / data preparation pitfalls

## Joins (merge) that duplicate or lose rows
- Check key uniqueness BEFORE joining: `df.key.duplicated().sum()`.
- Let pandas enforce it: `pd.merge(a, b, on='key', how='left', validate='many_to_one')`
  (`one_to_one`, `one_to_many`, `many_to_one`) raises MergeError instead of silently duplicating rows.
- Count rows before and after; with `indicator=True` report unmatched keys (`_merge` = left_only / right_only).
- Normalize keys first: same dtype (int vs str '00123'), trimmed, same case; dates at the same granularity.

## Reading files
- Excel: `pd.read_excel(path, sheet_name=None)` lists all sheets; set `header=` when the table does not start at row 1.
- CSV: explicit `sep`, `decimal`, `thousands`, `encoding` ('utf-8-sig' for Excel exports with BOM, 'cp874' for old Thai Windows files), `dtype` for ID columns so leading zeros survive.
- Dates: `parse_dates` plus `dayfirst=True` for dd/mm/yyyy; Thai Buddhist years (2567 = 2024) need converting (-543).

## Silent errors
- Chained assignment (`df[df.a > 0]['b'] = 1`) does nothing: use `df.loc[df.a > 0, 'b'] = 1`.
- `groupby` drops NaN keys by default: `dropna=False` to keep them.
- Integer columns with NaN become float; use `Int64` dtype if integers matter.
- `value_counts()` hides NaN: `value_counts(dropna=False)`.
- Floating point sums of money: round at the end, or use integers in the smallest unit.

## Large data
`usecols` and `dtype` when reading, categoricals for repeated strings, Parquet instead of CSV for
intermediate files, polars or DuckDB when pandas runs out of memory.
