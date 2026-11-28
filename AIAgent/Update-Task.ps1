<#
.SYNOPSIS
  Upgrade an existing task folder to the current template engine (stages, prompts, skills,
  knowledge, LINE features) WITHOUT touching the work: workspace\, memory\, defects\,
  enhancements\, screens\, release\, task state and costs stay as they are.
  The replaced files are backed up in .agent\upgrade-backup-<time>\.

.EXAMPLE
  .\Update-Task.ps1 -Path C:\AgentTasks\ObjectDetectionCouting
  .\Update-Task.ps1 -All          # every registered task folder
#>
[CmdletBinding()]
param([string]$Path = '', [switch]$All)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'hub\Hub.psm1') -Force -DisableNameChecking
$src = Join-Path $PSScriptRoot 'AgentTemplate'
$items = @('AGENT.ps1', 'CLAUDE.md', 'README.md', 'script\Agent.psm1', 'script\Setup.ps1', 'script\config.example.json', 'script\prompts', 'script\tests', 'docs', 'line-relay', '.claude', 'knowledge')
$targets = @()
if ($All) { $targets = @(Get-HubRegistry | ForEach-Object { [string]$_.path } | Where-Object { Test-Path -LiteralPath $_ }) }
elseif ($Path) { $targets = @([IO.Path]::GetFullPath($Path)) }
else { throw 'Use -Path <task folder> or -All.' }
foreach ($t in $targets) {
    if (-not (Test-Path -LiteralPath (Join-Path $t 'AGENT.ps1')) -or -not (Test-Path -LiteralPath (Join-Path $t 'task.json'))) { Write-Host "Skipped (not a task folder): $t" -ForegroundColor Yellow; continue }
    if ($t.TrimEnd('\') -ieq $src.TrimEnd('\')) { Write-Host 'Skipped: that is the template itself.' -ForegroundColor Yellow; continue }
    $bk = Join-Path $t ('.agent\upgrade-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    New-Item -ItemType Directory -Path $bk -Force | Out-Null
    foreach ($i in $items) {
        $p = Join-Path $t $i
        if (Test-Path -LiteralPath $p) {
            $parent = Split-Path $i -Parent
            if ($parent) { New-Item -ItemType Directory -Path (Join-Path $bk $parent) -Force | Out-Null }
            Copy-Item -LiteralPath $p -Destination (Join-Path $bk $i) -Recurse -Force
        }
    }
    foreach ($i in $items) {
        $s = Join-Path $src $i; $d = Join-Path $t $i
        if ((Get-Item -LiteralPath $s).PSIsContainer) { New-Item -ItemType Directory -Path $d -Force | Out-Null; Copy-Item -Path (Join-Path $s '*') -Destination $d -Recurse -Force }
        else { Copy-Item -LiteralPath $s -Destination $d -Force }
    }
    Get-ChildItem -LiteralPath $t -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\(node_modules|\.venv)\\' } | Unblock-File -ErrorAction SilentlyContinue
    # task.json: keep the operator's values, add new keys, run to the last stage
    $tp = Join-Path $t 'task.json'
    $tj = Get-Content -LiteralPath $tp -Raw | ConvertFrom-Json
    $def = Get-Content -LiteralPath (Join-Path $src 'task.json') -Raw | ConvertFrom-Json
    foreach ($pr in $def.PSObject.Properties) { if (-not $tj.PSObject.Properties[$pr.Name]) { $tj | Add-Member -NotePropertyName $pr.Name -NotePropertyValue $pr.Value } }
    $tj.through = $def.through
    [IO.File]::WriteAllText($tp, ($tj | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding($false)))
    $hp = Join-Path $t '.agent\hub.json'
    $hj = [pscustomobject]@{ hub = $PSScriptRoot }
    if (Test-Path -LiteralPath $hp) { $hj = Get-Content -LiteralPath $hp -Raw | ConvertFrom-Json }
    $hj | Add-Member -NotePropertyName upgraded_to -NotePropertyValue (Get-HubCommit) -Force
    $hj | Add-Member -NotePropertyName upgraded -NotePropertyValue (Get-HubUtc) -Force
    [IO.File]::WriteAllText($hp, ($hj | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
    Write-Host "Upgraded $t to template $(Get-HubCommit). Backup: $bk" -ForegroundColor Green
    Write-Host '  Next: .\AGENT.ps1 -Status, then .\AGENT.ps1 -Run (new stages run; approved stages are not repeated).' -ForegroundColor Gray
}
