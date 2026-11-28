<#
.SYNOPSIS
  Start the AIAgent web console (Next.js + Siemens iX) on this PC: http://localhost:3100
  First start installs and builds it (a few minutes). It only listens on 127.0.0.1.

.EXAMPLE
  .\Console.ps1              # start (or reuse) and open the browser
  .\Console.ps1 -Stop        # stop it
  .\Console.ps1 -Rebuild     # rebuild after updating the console source
  .\Console.ps1 -Dev         # development mode with hot reload (for changing the console)
#>
[CmdletBinding()]
param([switch]$Stop, [switch]$Rebuild, [switch]$Dev, [switch]$NoBrowser, [int]$Port = 3100)
$ErrorActionPreference = 'Stop'
$hub = $PSScriptRoot
$app = Join-Path $hub 'console'
$stateFile = Join-Path $hub '.hub\console.json'
New-Item -ItemType Directory -Path (Join-Path $hub '.hub') -Force | Out-Null
$url = "http://localhost:$Port"

function Get-ConsoleState { if (Test-Path -LiteralPath $stateFile) { try { return Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json } catch { } }; return $null }
function Test-Up { try { $r = Invoke-WebRequest -Uri "$url/api/tasks" -UseBasicParsing -TimeoutSec 3; return $r.StatusCode -eq 200 } catch { return $false } }

$st = Get-ConsoleState
if ($Stop) {
    if ($st -and $st.pid) { & taskkill /PID $st.pid /F 2>$null | Out-Null }   # not /T: running agents stay alive
    Remove-Item -LiteralPath $stateFile -ErrorAction SilentlyContinue
    Write-Host 'Console stopped. Running agents keep running; start the console again to follow them.' -ForegroundColor Green
    return
}
if (-not $Rebuild -and (Test-Up)) {
    Write-Host "Console already running: $url" -ForegroundColor Green
    if (-not $NoBrowser) { Start-Process $url }
    return
}

# Node.js: from PATH, else the path Setup found
$node = (Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $node) {
    $cfgPath = Join-Path $hub 'AgentTemplate\script\config.local.json'
    if (Test-Path -LiteralPath $cfgPath) { $nd = (Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json).node_dir; if ($nd) { $node = Join-Path $nd 'node.exe' } }
}
if (-not $node -or -not (Test-Path -LiteralPath $node)) { throw 'Node.js was not found. Install Node.js LTS (https://nodejs.org) and run .\Console.ps1 again.' }
$env:PATH = (Split-Path $node) + ';' + $env:PATH
$npm = Join-Path (Split-Path $node) 'npm.cmd'; if (-not (Test-Path -LiteralPath $npm)) { $npm = 'npm' }

Push-Location $app
try {
    if (-not (Test-Path -LiteralPath (Join-Path $app 'node_modules\next'))) {
        Write-Host 'First start: installing the console (2-5 minutes)...' -ForegroundColor Cyan
        & $npm install --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'npm install failed (proxy? set HTTPS_PROXY and retry).' }
    }
    $buildId = Join-Path $app '.next\BUILD_ID'
    $newest = Get-ChildItem -LiteralPath $app -Recurse -File -Include *.ts, *.tsx, *.css, *.mjs, package.json |
        Where-Object { $_.FullName -notmatch '\\(node_modules|\.next|e2e)\\' } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $Dev -and ($Rebuild -or -not (Test-Path -LiteralPath $buildId) -or ($newest -and $newest.LastWriteTime -gt (Get-Item -LiteralPath $buildId).LastWriteTime))) {
        Write-Host 'Building the console...' -ForegroundColor Cyan
        $env:NEXT_TELEMETRY_DISABLED = '1'
        & $node (Join-Path $app 'node_modules\next\dist\bin\next') build
        if ($LASTEXITCODE -ne 0) { throw 'Console build failed; see the output above.' }
    }
} finally { Pop-Location }

if ($st -and $st.pid) { & taskkill /PID $st.pid /F 2>$null | Out-Null }   # restart the server only; agents keep running
$env:AGENT_HUB = $hub
$env:NEXT_TELEMETRY_DISABLED = '1'
$mode = 'start'; if ($Dev) { $mode = 'dev' }
$log = Join-Path $hub '.hub\console.log'
$p = Start-Process -FilePath $node -ArgumentList @("`"$(Join-Path $app 'node_modules\next\dist\bin\next')`"", $mode, '-H', '127.0.0.1', '-p', $Port) `
    -WorkingDirectory $app -WindowStyle Hidden -PassThru -RedirectStandardOutput $log -RedirectStandardError "$log.err"
[IO.File]::WriteAllText($stateFile, (@{ pid = $p.Id; port = $Port; mode = $mode; started = (Get-Date).ToString('o') } | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
Write-Host "Starting the console ($mode)..." -ForegroundColor Cyan
for ($i = 0; $i -lt 120 -and -not (Test-Up); $i++) {
    if ($p.HasExited) { throw "The console stopped. See $log and $log.err." }
    Start-Sleep -Milliseconds 500
}
if (-not (Test-Up)) { throw "The console did not answer on $url within 60 s. See $log." }
Write-Host "Console running: $url   (stop: .\Console.ps1 -Stop)" -ForegroundColor Green
if (-not $NoBrowser) { Start-Process $url }
