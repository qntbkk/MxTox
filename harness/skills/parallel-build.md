---
name: parallel-build
description: Use when a Mendix task has two or more modules and the operator allows more than one agent - split into lanes and merge.
---
See prompts/orchestration.md. Never let two lanes write the same module. Domain model first, then lanes in parallel, then integrate and run the full gate.
