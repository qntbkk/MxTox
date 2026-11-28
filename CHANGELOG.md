# Changelog

## 0.3.0 - 2026-11-28
- Engines (AIAgent, MendixAppTemplate) moved to MxAgentic/engine; this repo holds only the harness

## 0.2.1 - 2026-11-28
- tryPush never prompts for credentials and times out after 60 s

## 0.2.0 - 2026-11-28
- Accuracy gate: requirement traceability check (trace)
- Parallel lanes and PC-based agent limit
- Approval-gated GitHub learning with read cache
- Versioned release flow (branch, VERSION, CHANGELOG, merge to main, tag)
- Agent folder template (knowledge, brain, skills, learning, cache)
- Mendix stage prompt reads .icx/team.json and runs the gate

## 0.1.0 - 2026-11-28
- Initial import: AIAgent (engine + console + hub) and MendixAppTemplate (ICX, requirements template, skills) merged into one repository.
