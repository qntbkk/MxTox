# Agent skills and subagents (this help file is not imported)

ICX copies this folder into the generated project's `.claude/`:

| Put it here | Installed as | Used by |
|---|---|---|
| `skills/app-<name>/SKILL.md` (+ helper files) | `.claude/skills/app-<name>/` | The main agent loads the skill when its `description` matches the task |
| `agents/app-<name>.md` | `.claude/agents/app-<name>.md` | The main agent delegates to this subagent (own context, own tool list) |

Rules:
- Names must start with `app-`, so the toolkit's own skills and agents (ba-agent, mdl-agent, test-agent, ...) are never overwritten.
- `SKILL.md` starts with front matter: `name`, `description`. The description decides **when** the skill is used, so write it as "Use when ...".
- An agent file starts with front matter: `name`, `description`, `tools`, `model`.
- Keep each skill short (under 150 lines) and specific: standards, patterns, checklists. Long manuals cost tokens on every load.

Examples included: `app-mendix-standards` (naming, structure, security), `app-ui-theme` (tokens → Atlas),
`app-ui-fidelity-reviewer` (screenshot vs mockup). Delete what you don't need, or add your own, such as
`app-sap-integration`, `app-pdf-reports` or `app-workflow-patterns`.
