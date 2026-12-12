## Mendix tasks: how to fix the common findings

Model changes only through `{{MXTOX}} exec <script.mdl> --project . --mxcli <exe>`. When you re-run the gate for a Mendix stage, add `--mxcli <exe>`.

- **LAY001 / LAY002** (flows or domain model not laid out): run `{{MXTOX}} layout --project . --mxcli <exe>`. Remove any
  hand-written `@position` from scripts you write later.
- **MXQ-MXTOX001 / MXQ-CONV011** (database work in a loop): before the loop retrieve the whole list once (one XPath over
  all rows needed); inside the loop use list operations (Find / Filter by attribute or association) on that list;
  collect changed objects in a list and commit it once after the loop. When the loop only counts or sums, replace it with
  an XPath `count`/aggregate retrieve or OQL.
- **MXQ-QUAL003 / MXQ-QUAL001** (too long / too complex): extract cohesive parts into SUB_ microflows with clear
  parameters and return values.
- **MXQ-CONV014**: replace "Continue" with a custom error handler (log + user message + rollback where needed).
- **MXQ-MPR010**: wrap the data view inputs in a layout grid (rows/columns) so labels and inputs align.
- **MXQ-MPR008 / MPR011**: run `{{MXTOX}} layout`.
- **WGT0xx** (widget plan): complete docs/progress/widget-plan.json; add "## Widget: <Name>" sections before the modules
  in the build plan; place planned widgets on their pages; build custom widgets with the mxtox-widget-builder agent.
- **DES0xx** (design reference): build the prototype and screenshots, complete docs/design/DESIGN.md (see the
  mxtox-mendix-stages skill).
