# How to report a defect or feedback

After you tested the delivery, put ONE file per problem here, e.g. `DEF-001-process-fails.md`
(copy `_TEMPLATE-defect.md`), plus screenshots or logs with the same prefix
(`DEF-001-error.png`, `DEF-001-log.txt`). Then run:

    .\AGENT.ps1 -FixDefects

Quick alternative without a file:

    .\AGENT.ps1 -Feedback "Running the process gives: Apply Model expects a model at port mod"

The agent reproduces each problem, fixes the root cause, adds a regression check and writes
a LESSON when the mistake could happen in other tasks. You review the round (approve or
feedback, also from LINE). Approved lessons are sent to the template, benchmark-checked, and
committed, so the next task does not repeat the mistake.
Fixed reports move to `fixed\round-N\`; the round report is `_report-round-N.md`.
