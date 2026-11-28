# Change requests and new features (this help file is not sent to the agent)

When the app is generated and in use, put requests for changes or new features here, then run
from the copy folder:

```powershell
.\ICX.ps1 -Enhance
```

For a quick one-line request, type it directly. It's saved here as a file first:

```powershell
.\ICX.ps1 -Enhance -Request "Add an Excel export button to the findings overview (PG-01)"
```

## One request = one file (+ mockups)

Name the files with the request id first, so ICX can match them:

```text
enhancements\
  CR-001-excel-export.md          copy _TEMPLATE-change.md and fill it in
  CR-001-mockup.png               mockup or screenshot, same id prefix
  CR-002-sla-escalation.docx      Word, PDF or text also work
```

A single Excel/CSV list (one row per request, with an Id column) also works.

## What happens

1. ICX copies the open files into the app (`mxapps\qa\changes\round-N\`). No tokens are used.
2. The agent reads the app memory (`mxapps\docs\APP-MEMORY.md`) and analyses the impact of each
   request. It builds the request, checks it on the running app, makes sure the existing tests
   still pass, and makes a git commit.
3. If a request is unclear, or conflicts with an earlier decision, it asks you, at the PC or in LINE.
4. You review the result and reply `approve`, or `feedback <text>`.
5. ICX moves the **done** requests to `enhancements\done\round-N\` and writes
   `enhancements\_report-round-N.md`. It then rebuilds the package and restarts the app.
6. The agent updates the app memory, so the next round, or a person, starts from the
   current state.

Anything still in `enhancements\` is open: run `.\ICX.ps1 -Enhance` again. Each round's cost is
shown in `COST-REPORT.md` as stage **E**.

Defects (something that doesn't work as specified) go in `defects\` instead: `.\ICX.ps1 -FixDefects`.
