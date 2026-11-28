<#
.SYNOPSIS
  Register (or remove) a daily Windows scheduled task that runs Learn.ps1 for all registered
  task folders, for the current user only. Learning also runs right after each approved
  defect round; this is the safety net for lessons approved while the PC was busy or offline.

.EXAMPLE
  .\Install-LearnSchedule.ps1                 # daily at 18:00
  .\Install-LearnSchedule.ps1 -At 07:30
  .\Install-LearnSchedule.ps1 -Remove
#>
[CmdletBinding()]
param([string]$At = '18:00', [switch]$Remove)
$ErrorActionPreference = 'Stop'
$name = 'AIAgent-Learn'
if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Removed scheduled task $name." -ForegroundColor Green
    return
}
$learn = Join-Path $PSScriptRoot 'Learn.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$learn`" -Quiet" -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1) -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description 'Teach AgentTemplate from approved lessons (benchmark-gated, commits to the local git repo).' -Force | Out-Null
Write-Host "Scheduled task $name registered: daily at $At for $env:USERNAME. Log: .hub\learn.log" -ForegroundColor Green
