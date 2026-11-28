---
name: accuracy-gate
description: Use before the build stage of a Mendix app and after every module - runs the requirement traceability check and decides continue / ask / stop.
---
Run `node MxTox/harness/bin/mxtox.mjs trace requirements <evidence dirs>`. Exit 0 = continue. Exit 2 (PENDING) = list the open questions to the operator. Exit 1 = fix traceability first (add the missing acceptance criterion or the missing test), never edit the checker. See prompts/accuracy-rules.md.
