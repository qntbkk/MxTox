---
name: software-engineering
description: Use for general coding tasks in any language (Python, PowerShell, JavaScript/TypeScript, C#, Java, SQL, Bash) - scripts, CLIs, libraries, automation, integrations, refactoring, and for project structure, tests, packaging and Windows specifics.
---

# General coding

## Start
- Read existing code in `task/inputs/` before writing new code; follow its style and versions.
- Pick the smallest tech that fits; record language/runtime versions in TASK-MEMORY.md.
- Create `workspace/<project>/` with a README section (in DELIVERY.md), a tests folder and a
  dependency file (`requirements.txt` / `pyproject.toml`, `package.json`, `*.csproj`).

## While coding
- Write the test (or a runnable check) with the code, run it after each change.
- Handle errors at boundaries (files, network, user input) with clear messages; no silent `except:`.
- Configuration via arguments / environment / config file; no hard-coded personal paths.
- Logging instead of prints for long-running tools; non-zero exit code on failure.
- Keep functions small; name things for the domain.

## Python
`python -m venv workspace/.venv`, install, `pip freeze > requirements.txt` (or pin direct deps).
`pytest -q`, `ruff check` if available. Use `pathlib`, `argparse`/`typer`, type hints,
`if __name__ == '__main__':`. Read/write files with `encoding='utf-8'`.

## PowerShell (Windows PowerShell 5.1 unless told otherwise)
- No `&&`/`||`, no ternary; `$ErrorActionPreference = 'Stop'`; `-LiteralPath` for paths.
- Save scripts as UTF-8 WITH BOM if they contain non-ASCII, or keep them ASCII.
- `Set-Content` defaults to ANSI in 5.1: pass `-Encoding UTF8`.
- Native command errors: check `$LASTEXITCODE`.
- Execution policy may block downloaded scripts: `Unblock-File` on the user's own files.

## JavaScript / TypeScript
Node LTS, `npm ci` with a lockfile, ESM, `tsc --noEmit` clean, Vitest/Jest tests.

## SQL
Parameterized queries only; test on a sample DB; explain plans for slow queries; migrations.

## Windows specifics
Paths with spaces quoted; max path 260 (keep folders short); CRLF vs LF in scripts used by
bash (`.gitattributes`); Git Bash is used by Claude Code for shell commands, PowerShell
commands run with `powershell -NoProfile -Command "..."`.

## Done means
Tests pass from a clean environment, one command runs it, DELIVERY.md explains it.
