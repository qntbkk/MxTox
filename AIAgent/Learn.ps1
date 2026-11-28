<#
.SYNOPSIS
  Teach the template: harvest APPROVED lessons from task folders, add each one to
  AgentTemplate\knowledge\lessons (or reinforce a duplicate), run the benchmark after each,
  keep only changes that pass the gate, and commit. Runs in the background after every
  approved defect round, from the daily scheduled task, or by hand.

.EXAMPLE
  .\Learn.ps1                      # all registered task folders
  .\Learn.ps1 -Project C:\AgentTasks\ChurnAltair
  .\Learn.ps1 -DryRun              # show what would be accepted; change nothing
  .\Learn.ps1 -Live                # also ask the real agent (costs tokens) after accepting
#>
[CmdletBinding()]
param([string]$Project = '', [switch]$DryRun, [switch]$Live, [switch]$Quiet)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'hub\Hub.psm1') -Force -DisableNameChecking
$stateDir = Join-Path $PSScriptRoot '.hub'
New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
if ($Quiet) { try { Start-Transcript -LiteralPath (Join-Path $stateDir 'learn-last-run.txt') -Force | Out-Null } catch { } }
$lock = Join-Path $stateDir 'learn.lock'
$fs = $null
try {
    for ($i = 0; $i -lt 60 -and -not $fs; $i++) {
        try { $fs = [IO.File]::Open($lock, 'OpenOrCreate', 'ReadWrite', 'None') } catch { Start-Sleep -Seconds 5 }
    }
    if (-not $fs) { throw 'Another Learn.ps1 is still running (lock .hub\learn.lock).' }
    $projects = @()
    if ($Project) { $projects = @([IO.Path]::GetFullPath($Project)) }
    else { $projects = @(Get-HubRegistry | ForEach-Object { [string]$_.path } | Where-Object { Test-Path -LiteralPath $_ }) }
    Write-HubLog "Learn: $($projects.Count) task folder(s) $(if ($DryRun) { '(dry run)' })" Cyan
    $s = Invoke-HubLearn $projects -DryRun:$DryRun -Live:$Live
    Write-HubLog ("Learn done: {0} candidate(s), {1} added, {2} reinforced, {3} rejected; index {4} -> {5}; committed {6}" -f $s.candidates, $s.added, $s.merged, $s.rejected, $s.index_before, $s.index_after, $s.committed) Cyan
    if ($s.candidates -gt 0 -and -not $DryRun) {
        try {
            Import-HubAgentModule
            Send-AgNotify $null ("Template learning: {0} new lesson(s), {1} reinforced, {2} rejected. Benchmark index {3} -> {4}." -f $s.added, $s.merged, $s.rejected, $s.index_before, $s.index_after)
        } catch { }
    }
    exit 0
} catch {
    Write-HubLog "Learn FAILED: $($_.Exception.Message)" Red
    exit 1
} finally {
    if ($fs) { $fs.Dispose() }
    if ($Quiet) { try { Stop-Transcript | Out-Null } catch { } }
}
