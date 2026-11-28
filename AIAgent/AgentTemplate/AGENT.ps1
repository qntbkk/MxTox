<#
.SYNOPSIS
  AIAgent: one folder = one task. Claude Code does the work (code, ML/DL, Altair AI Studio,
  web apps...), using the template's skills, local knowledge and lessons learned.

.EXAMPLE
  .\AGENT.ps1 -Run                     # plan -> build -> verify (asks you when needed; run again to resume)
  .\AGENT.ps1 -Run -Through P          # plan only
  .\AGENT.ps1 -Run -Headless           # unattended: no questions, assumptions are recorded
  .\AGENT.ps1 -Feedback "The Altair process fails: Apply Model got an untrained model"
  .\AGENT.ps1 -FixDefects              # all files in .\defects -> agent fixes them, writes lessons
  .\AGENT.ps1 -Enhance -Request "Add an export to Excel"
  .\AGENT.ps1 -UiReview                # headless UI test + screenshots to LINE for approval
  .\AGENT.ps1 -SendScreens             # send the latest screenshots + test result to LINE again (no tokens)
  .\AGENT.ps1 -Hold                    # wait for your feedback (PC or LINE) until you reply done
  .\AGENT.ps1 -RefreshMemory           # rewrite memory\TASK-MEMORY.md + RESUME.md
  .\AGENT.ps1 -Learn                   # send approved lessons to the template now (benchmark-gated)
  .\AGENT.ps1 -Context                 # rebuild memory\RELEVANT-LESSONS.md (no tokens)
  .\AGENT.ps1 -Status | -CostReport | -Interactive
  .\AGENT.ps1 -TestEndpoint | -SetupLine | -TestLine | -TestLineAgent | -LineOff
  .\AGENT.ps1                          # menu
#>
[CmdletBinding()]
param(
    [switch]$Run,
    [ValidateSet('P', 'B', 'V', 'U', 'G')][string]$Through = '',
    [switch]$Headless,
    [switch]$FixDefects,
    [string]$Feedback = '',
    [switch]$Enhance,
    [string]$Request = '',
    [switch]$UiReview,
    [switch]$Hold,
    [switch]$SendScreens,
    [switch]$RefreshMemory,
    [switch]$Learn,
    [switch]$Context,
    [switch]$Status,
    [switch]$CostReport,
    [switch]$Interactive,
    [switch]$TestEndpoint,
    [switch]$SetupLine,
    [switch]$TestLine,
    [switch]$TestLineAgent,
    [switch]$LineOff,
    [switch]$Web          # started by the web console: answers come from the browser (and LINE)
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'script\Agent.psm1') -Force -DisableNameChecking

if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'script\config.local.json'))) {
    Write-Host 'First run on this PC: checking prerequisites (script\Setup.ps1)...' -ForegroundColor Cyan
    & (Join-Path $PSScriptRoot 'script\Setup.ps1')
}
$cfg = Get-AgConfig
$task = Get-AgTask
if ($Headless -or $task.mode -eq 'headless') { & (Get-Module Agent) { $script:Headless = $true } }
if ($Web) { & (Get-Module Agent) { $script:WebMode = $true }; try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) } catch { } }

Write-Host ''
Write-Host "  AIAgent task '$($task.task_name)'  domain $($task.domain)  ($(Get-AgBaseUrl), model $($cfg.model))" -ForegroundColor Cyan

if ($SetupLine) { Set-AgLine; return }
if ($TestLine) { [void](Test-AgLine); return }
if ($LineOff) { Remove-AgLine; return }
if ($TestLineAgent) { Invoke-AgLineDemo $cfg; return }
if ($Context) { $f = Update-AgRelevantContext; Write-Host "memory\RELEVANT-LESSONS.md: $(@($f.Lessons).Count) lessons, $(@($f.Chunks).Count) knowledge sections." -ForegroundColor Green; return }

$state = Read-AgState
if (-not $state) { $state = New-AgState $cfg $task }
if ($SendScreens) { [void](Send-AgLatestScreens $state); return }
if ($Status) { Show-AgStatus $cfg $state; return }
if ($CostReport) { Write-Host "Written: $(Write-AgCostReport $cfg $state)" -ForegroundColor Green; return }
if ($Learn) { [void](Start-AgLearn -Wait); return }

if ($task.task_name -eq 'MyTask' -and -not $Web -and -not (Read-AgYesNo 'task.json still has task_name "MyTask". Continue anyway?' $false)) { return }
if ($TestEndpoint) { [void](Test-AgEndpoint $cfg $state.model); return }
[void](Request-AgApiKey $state.model)

if ($Interactive) { Start-AgInteractive $cfg $state; return }
if ($Hold) { Write-Host "Session: $(Invoke-AgHold $cfg $state)" -ForegroundColor Cyan; [void](Write-AgCostReport $cfg $state); return }
if ($UiReview) { Write-Host "UI review: $(Invoke-AgUiReview $cfg $state)" -ForegroundColor Cyan; [void](Write-AgCostReport $cfg $state); return }
if ($RefreshMemory) { Write-Host "Memory refresh: $(Invoke-AgMemoryRefresh $cfg $state)" -ForegroundColor Cyan; [void](Write-AgCostReport $cfg $state); return }
if ($Feedback) { $FixDefects = $true; $Request = $Feedback }
if ($FixDefects -or $Enhance) {
    $kind = 'D'; if ($Enhance) { $kind = 'E' }
    $r = Invoke-AgRound $cfg $state $kind $Request
    Show-AgStatus $cfg $state; [void](Write-AgCostReport $cfg $state)
    Write-Host "Round: $r. Run the same command again to continue or for the next round." -ForegroundColor Cyan
    return
}
if ($Run) {
    if (-not $Through) { $Through = [string]$task.through }
    $r = Invoke-AgPipeline $cfg $state $Through
    Show-AgStatus $cfg $state; [void](Write-AgCostReport $cfg $state)
    Write-Host "Result: $r. Run .\AGENT.ps1 -Run again to continue." -ForegroundColor Cyan
    return
}

# ---------------------------------------------------------------- menu
while ($true) {
    Show-AgStatus $cfg $state
    Write-AgTitle 'What next? (nothing runs until you choose)'
    $menu = [ordered]@{
        'R' = 'Run / continue the task (plan -> build -> verify -> UI review -> guide + final test)'
        'H' = 'Delivered: wait for feedback until done (PC or LINE)'
        'W' = 'UI test + screenshot review (headless browser, images to LINE)'
        'D' = 'Fix defects / feedback (files in .\defects, or type one)'
        'E' = 'Enhancement round (files in .\enhancements, or type one)'
        'Y' = 'Refresh the task memory (memory\TASK-MEMORY.md, RESUME.md)'
        'L' = 'Send approved lessons to the template now (benchmark-gated)'
        'X' = 'Rebuild memory\RELEVANT-LESSONS.md (no tokens)'
        'I' = 'Open interactive Claude Code in this folder'
        'C' = 'Write COST-REPORT.md'
        'T' = 'Test the LLM endpoint'
        'N' = 'Set up LINE (two-way)'
        'Q' = 'Quit (everything is saved)'
    }
    foreach ($k in $menu.Keys) { Write-Host ("  {0}. {1}" -f $k, $menu[$k]) }
    $c = Read-AgChoice 'Choice' @($menu.Keys)
    try {
        switch ($c) {
            'R' { [void](Invoke-AgPipeline $cfg $state ([string]$task.through)) }
            'D' { $t = Read-AgMultiline 'Describe the problem (or leave empty to use the files in .\defects):'; [void](Invoke-AgRound $cfg $state 'D' $t) }
            'E' { $t = Read-AgMultiline 'Describe the change (or leave empty to use the files in .\enhancements):'; [void](Invoke-AgRound $cfg $state 'E' $t) }
            'W' { [void](Invoke-AgUiReview $cfg $state) }
            'H' { [void](Invoke-AgHold $cfg $state) }
            'Y' { [void](Invoke-AgMemoryRefresh $cfg $state) }
            'L' { [void](Start-AgLearn -Wait) }
            'X' { [void](Update-AgRelevantContext) }
            'I' { Start-AgInteractive $cfg $state }
            'C' { [void](Write-AgCostReport $cfg $state) }
            'T' { [void](Test-AgEndpoint $cfg $state.model) }
            'N' { Set-AgLine }
            'Q' { Write-Host 'Bye. Run .\AGENT.ps1 again any time; paused work continues where it stopped.' -ForegroundColor Cyan; return }
        }
    } catch {
        Write-Host "Error: $($_.Exception.Message)" -ForegroundColor Red
        Write-Host 'Nothing was discarded. Fix the problem and choose again.' -ForegroundColor Yellow
    }
}
