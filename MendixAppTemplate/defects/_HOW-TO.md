# QA defects (this help file is not sent to the agent)

After the app is generated, QA tests it. Put every defect found here, then run, from the copy
folder:

```powershell
.\ICX.ps1 -FixDefects
```

## One defect = one file (+ screenshots)

Name the files with the defect id first, so ICX can match them:

```text
defects\
  DEF-001-inspector-cannot-submit.md       copy _TEMPLATE-defect.md and fill it in
  DEF-001-screenshot.png                   any screenshot, same id prefix
  DEF-002-report-total-wrong.docx          Word, PDF or text also work
```

A single Excel/CSV list (one row per defect, with an Id column) also works: `defects.xlsx`.

## What happens

1. ICX copies the open files into the app (`mxapps\qa\defects\round-N\`). No tokens are used.
2. The agent fixes the defects one by one. For each one it reproduces the problem, fixes it,
   checks it on the running app, adds a regression test and makes a git commit.
3. If something is unclear, it asks you, at the PC or in LINE.
4. You review the result and reply `approve`, or `feedback <text>`.
5. ICX moves the **fixed** defects to `defects\fixed\round-N\` and writes
   `defects\_report-round-N.md`. It then rebuilds the package and restarts the app for retest.

Whatever is still in `defects\` is open. QA retests, updates or adds files, and you run
`.\ICX.ps1 -FixDefects` again for the next round. The cost of each round is listed in
`COST-REPORT.md` under stage **D**.

Don't put real customer data, passwords or keys in defect files.
