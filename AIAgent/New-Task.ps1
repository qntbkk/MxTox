<#
.SYNOPSIS
  Create a new task folder from AgentTemplate (one folder = one task), like copying
  MendixAppTemplate. The copy gets the template's latest skills, knowledge and lessons,
  and is registered so its approved lessons can teach the template later.

.EXAMPLE
  .\New-Task.ps1 -Name ChurnAltair -Domain altair
  .\New-Task.ps1 -Name SensorAnomaly -Domain ml -Destination D:\Work
  .\New-Task.ps1 -Name ShiftPlannerWeb -Domain webapp -Open
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Name,
    [ValidateSet('auto', 'altair', 'ml', 'dl', 'webapp', 'python', 'data', 'general')][string]$Domain = 'auto',
    [string]$Destination = 'C:\AgentTasks',
    [switch]$Open
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'hub\Hub.psm1') -Force -DisableNameChecking
$tpl = Join-Path $PSScriptRoot 'AgentTemplate'
if (-not (Test-Path -LiteralPath (Join-Path $tpl 'script\config.local.json'))) {
    Write-Host 'First use on this PC: checking prerequisites once for the template...' -ForegroundColor Cyan
    & (Join-Path $tpl 'script\Setup.ps1')
}
if (-not (Test-Path -LiteralPath $Destination)) { New-Item -ItemType Directory -Path $Destination -Force | Out-Null }
$target = New-HubTask $Name $Destination $Domain
$lessons = @(Get-ChildItem -LiteralPath (Join-Path $target 'knowledge\lessons') -Recurse -Filter 'LL-*.md').Count
Write-Host ''
Write-Host "Created $target  (template $(Get-HubCommit), $lessons lessons inherited)" -ForegroundColor Green
Write-Host ''
Write-Host 'Next:' -ForegroundColor Cyan
Write-Host "  cd $target"
Write-Host '  1. Describe the task in task\00-TASK.md and put input files in task\inputs\'
Write-Host '  2. Check task.json (domain, budget max_euro, approve, web_research)'
Write-Host '  3. .\AGENT.ps1 -Run             (plan -> build -> verify -> UI screenshots -> user guide + final test;'
Write-Host '                                  answer by keyboard or LINE; it waits until you reply done)'
Write-Host '  4. While it waits: reply fix <problem> / change <request> / done (or later: .\AGENT.ps1 -Feedback "...")'
if ($Open) { Start-Process explorer.exe $target }
