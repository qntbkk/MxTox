# Application wrapper: every delivery must be usable with ONE command

The operator and end users are not developers. A delivery is not finished until a person can
start and use it without knowing about virtual environments, npm, ports or Altair batch files.

## START.ps1 in the task root (always, unless task.json app_wrapper = "none")

```powershell
# START.ps1 - start <product name>. Usage: .\START.ps1   |  .\START.ps1 -Stop  |  .\START.ps1 -Check
param([switch]$Stop, [switch]$Check, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot; $ws = Join-Path $root 'workspace'
$pidFile = Join-Path $root 'workspace\.run\pids.txt'
if ($Stop) {
    if (Test-Path $pidFile) { Get-Content $pidFile | ForEach-Object { taskkill /PID $_ /T /F 2>$null | Out-Null }; Remove-Item $pidFile }
    Write-Host 'Stopped.'; return
}
# 1. First-time setup (idempotent): venv + pip, npm ci, model download... with clear messages
if (-not (Test-Path "$ws\.venv\Scripts\python.exe")) { Write-Host 'First start: installing (5-10 min)...'; py -3 -m venv "$ws\.venv" ... }
# 2. Start every part in the background, remember the PIDs
New-Item -ItemType Directory "$ws\.run" -Force | Out-Null
$api = Start-Process "$ws\.venv\Scripts\python.exe" -ArgumentList '-m','uvicorn','service.app:app','--port','8765' -WorkingDirectory $ws -WindowStyle Hidden -PassThru
Set-Content $pidFile $api.Id
# 3. Wait for health, with a timeout and a readable error
# 4. Open the browser (unless -NoBrowser) and print: URL, how to stop, where results/logs are
```

Rules:
- Idempotent: running it twice must not break anything; a second start reuses the setup.
- Check prerequisites first (Python/Node/Altair present? port free? licence reachable?) and print
  what to do in plain words instead of a stack trace.
- `-Check` runs the self-check (health URL, a tiny sample job) and prints PASS/FAIL - used by the
  final acceptance test.
- No absolute personal paths; everything relative to the task root; logs in `workspace\.run\`.
- One URL or one window for the user. Several services (API + frontend) start together.

## A user interface for deliverables that have none ("run panel")

When `app_wrapper` is "auto" and the product has no UI of its own (an Altair process, a trained
model, a batch script, a data pipeline), build a small local web page started by START.ps1:

| Section | Content |
|---|---|
| Input | upload or choose the input file(s); the main parameters with sensible defaults and help text |
| Run | one button; progress or log tail while it runs; clear error message on failure |
| Result | the key numbers/tables, charts, preview (image/video), download of every output file |
| History | the last runs with time, input, status, link to results |
| Help | link to USER-GUIDE.html |

Recommended stack: FastAPI + a single HTML page (or Streamlit for data/ML outputs). Keep it to
what the user needs to RUN and SEE the result; it is not a second product.

## Altair AI Studio deliverables

- The run panel (or START.ps1 menu for `app_wrapper = "cli"`) runs the process in batch mode
  (`<altair_home>\scripts\...batch...`), passes the input file through a macro, and shows the
  produced result files (CSV/Excel tables) in the page.
- Check the Altair licence before running and show "Altair licence server not reachable: ..."
  instead of a Java stack trace.
- Also keep the manual path: how to open the .rmp in the Studio GUI and run it there.

## Verify

From a fresh PowerShell window: `.\START.ps1` -> app opens and works; `.\START.ps1 -Check` -> PASS;
`.\START.ps1 -Stop` -> nothing left running (`netstat -ano | findstr <port>` empty).
