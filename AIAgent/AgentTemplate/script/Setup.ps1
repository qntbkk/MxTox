<#
.SYNOPSIS
  One-time prerequisite check for this PC. Writes script\config.local.json (no secrets).
  Re-run any time; existing values are kept unless a better one is found.
#>
[CmdletBinding()]
param([switch]$Quiet)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$localPath = Join-Path $PSScriptRoot 'config.local.json'
$local = [ordered]@{}
if (Test-Path -LiteralPath $localPath) {
    (Get-Content -LiteralPath $localPath -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $local[$_.Name] = $_.Value }
}
# Files copied from a download or mail carry the "internet" mark; with a RemoteSigned policy
# PowerShell then refuses to run them. This folder is your own project: clear the mark.
Get-ChildItem -LiteralPath $root -Recurse -File -Force -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\(node_modules|\.venv)\\' } | Unblock-File -ErrorAction SilentlyContinue

function Show([string]$Name, [bool]$Ok, [string]$Detail, [bool]$Required = $true) {
    $tag = '[OK]  '; $c = 'Green'
    if (-not $Ok) { if ($Required) { $tag = '[MISSING]'; $c = 'Red' } else { $tag = '[optional]'; $c = 'Yellow' } }
    Write-Host ("  {0} {1,-18} {2}" -f $tag, $Name, $Detail) -ForegroundColor $c
}
function Find-First([string[]]$Candidates) {
    foreach ($c in $Candidates) {
        if (-not $c) { continue }
        if (Test-Path -LiteralPath $c) { return (Resolve-Path -LiteralPath $c).Path }
        $cmd = Get-Command $c -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd) { return $cmd.Source }
    }
    return $null
}
$icx = $null
$icxLocal = 'C:\Tony\RootCode\MendixVibe\MendixAppTemplate\script\config.local.json'
if (Test-Path -LiteralPath $icxLocal) { try { $icx = Get-Content -LiteralPath $icxLocal -Raw | ConvertFrom-Json } catch { } }

Write-Host 'Prerequisites' -ForegroundColor Cyan
$claude = Find-First @([string]$local['claude'], [string]$icx.claude, (Join-Path $env:USERPROFILE '.local\bin\claude.exe'), 'claude')
Show 'Claude Code' ([bool]$claude) $(if ($claude) { $claude } else { 'install: https://docs.claude.com/claude-code (npm i -g @anthropic-ai/claude-code or the native installer)' })
if ($claude) { $local['claude'] = $claude }

$bash = Find-First @([string]$local['bash'], [string]$icx.bash, 'C:\Program Files\Git\bin\bash.exe')
Show 'Git Bash' ([bool]$bash) $(if ($bash) { $bash } else { 'install Git for Windows (Claude Code needs its bash)' })
if ($bash) { $local['bash'] = $bash }
$git = Find-First @('git')
Show 'git' ([bool]$git) $(if ($git) { $git } else { 'install Git for Windows' })

$pyDir = [string]$local['python_dir']
if (-not $pyDir -and $icx -and $icx.python_dir) { $pyDir = [string]$icx.python_dir }
if (-not $pyDir) { $p = Find-First @('python'); if ($p -and $p -notlike '*WindowsApps*') { $pyDir = Split-Path $p } }
Show 'Python' ([bool]$pyDir) $(if ($pyDir) { $pyDir } else { 'install Python 3.11+ (needed for ML/DL and data tasks)' }) $false
if ($pyDir) { $local['python_dir'] = $pyDir }

$nodeDir = [string]$local['node_dir']
if (-not $nodeDir -and $icx -and $icx.node_dir) { $nodeDir = [string]$icx.node_dir }
if (-not $nodeDir) { $n = Find-First @('node'); if ($n) { $nodeDir = Split-Path $n } }
Show 'Node.js' ([bool]$nodeDir) $(if ($nodeDir) { $nodeDir } else { 'install Node.js LTS (needed for web apps)' }) $false
if ($nodeDir) { $local['node_dir'] = $nodeDir }

$altair = [string]$local['altair_home']
if (-not $altair) {
    $roots = @("$env:ProgramFiles\Altair", "$env:ProgramFiles\RapidMiner", "${env:ProgramFiles(x86)}\Altair")
    foreach ($r in $roots) {
        if (-not (Test-Path -LiteralPath $r)) { continue }
        $hit = Get-ChildItem -LiteralPath $r -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'AI Studio|RapidMiner Studio' } | Sort-Object Name -Descending | Select-Object -First 1
        if ($hit) { $altair = $hit.FullName; break }
    }
}
Show 'Altair AI Studio' ([bool]$altair) $(if ($altair) { $altair } else { 'not found; set altair_home in script\config.local.json if installed elsewhere' }) $false
if ($altair) { $local['altair_home'] = $altair }

[IO.File]::WriteAllText($localPath, (($local | ConvertTo-Json -Depth 5)), (New-Object Text.UTF8Encoding($false)))
$ok = [bool]($claude -and $bash -and $git)
if ($ok) { Write-Host "Setup OK. Saved $localPath" -ForegroundColor Green }
else { Write-Host 'Install the MISSING items, then run .\script\Setup.ps1 again.' -ForegroundColor Red }
if (-not $ok) { exit 1 }
