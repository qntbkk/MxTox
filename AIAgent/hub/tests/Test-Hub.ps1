<#
.SYNOPSIS
  Offline end-to-end test of the learning loop on a scratch copy of the hub (own git repo):
  New-Task -> approved lesson in the task -> Learn (background entry point) -> benchmark gate ->
  commit -> next New-Task inherits the lesson. Also: duplicate reinforcement, invalid lesson
  rejected, unretrievable lesson rejected by the gate, regression blocked. No tokens.
#>
$ErrorActionPreference = 'Stop'
$src = Split-Path (Split-Path $PSScriptRoot)
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('aiagent-hubtest-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$fail = 0
function Check([string]$Name, [bool]$Ok) { if ($Ok) { Write-Host "PASS $Name" -ForegroundColor Green } else { Write-Host "FAIL $Name" -ForegroundColor Red; $script:fail++ } }
function New-Lesson([string]$Dir, [string]$Id, [string]$Tags, [string]$Probe, [string]$Expect, [string]$Title, [string]$DoInstead, [string]$Status = 'approved') {
    New-Item -ItemType Directory -Path $Dir -Force | Out-Null
    Set-Content (Join-Path $Dir "$Id.md") @"
---
id: $Id
domain: altair
tags: [$Tags]
severity: high
status: $Status
source_round: D1
source_task: test
probe_task: "$Probe"
probe_expect: [$Expect]
---
# $Title

**Trigger:** scoring data with a model in an Altair AI Studio process.
**Mistake:** wrong port connected.
**Root cause:** port confusion.
**Do instead:** $DoInstead
**Check:** the process runs and the result has a prediction column.
"@ -Encoding UTF8
}
try {
    # ---------- scratch hub with its own git repository
    $hub = Join-Path $tmp 'hub'
    New-Item -ItemType Directory -Path $hub -Force | Out-Null
    foreach ($i in 'AgentTemplate', 'hub', 'benchmarks', 'New-Task.ps1', 'Learn.ps1', 'Benchmark.ps1', '.gitignore', '.gitattributes') { Copy-Item -LiteralPath (Join-Path $src $i) -Destination $hub -Recurse }
    Remove-Item -LiteralPath (Join-Path $hub 'benchmarks\results'), (Join-Path $hub 'benchmarks\history.csv') -Recurse -Force -ErrorAction SilentlyContinue
    & git -C $hub init -q; & git -C $hub config user.email 'test@example.invalid'; & git -C $hub config user.name 'hub test'
    & git -C $hub add -A; & git -C $hub commit -q -m 'scratch hub'
    Import-Module (Join-Path $hub 'hub\Hub.psm1') -Force -DisableNameChecking
    Set-HubRoot $hub
    Import-HubAgentModule

    # ---------- New-Task
    $tasks = Join-Path $tmp 'tasks'
    $t1 = New-HubTask 'TaskOne' $tasks 'altair'
    $tj = Get-Content (Join-Path $t1 'task.json') -Raw | ConvertFrom-Json
    $hj = Get-Content (Join-Path $t1 '.agent\hub.json') -Raw | ConvertFrom-Json
    Check 'new task copied with name, domain and hub link' ($tj.task_name -eq 'TaskOne' -and $tj.domain -eq 'altair' -and $hj.hub -eq $hub)
    Check 'new task inherits template lessons and skills' (@(Get-ChildItem (Join-Path $t1 'knowledge\lessons') -Recurse -Filter 'LL-*.md').Count -ge 8 -and (Test-Path (Join-Path $t1 '.claude\skills\altair-ai-studio\SKILL.md')))
    Check 'task registered in the hub' (@(Get-HubRegistry | Where-Object { $_.path -eq $t1 }).Count -eq 1)

    # ---------- a good approved lesson, learned through the task's own background entry point
    New-Lesson (Join-Path $t1 'memory\lessons') 'LL-20261119-altair-apply-model-ports' 'altair, apply model, unlabelled data, model port, scoring, connect' `
        'Score new customer data with a trained model in an Altair AI Studio process' 'apply model, unlabelled data' `
        'Connect the learner model to Apply Model model and new data to unlabelled data' 'learner model output to Apply Model model; data to unlabelled data.'
    New-Lesson (Join-Path $t1 'memory\lessons') 'LL-20261119-candidate-only' 'altair, x, y' 'p' 'q' 'Not approved yet' 'nothing' 'candidate'
    Set-AgRoot $t1
    $ok = Start-AgLearn -Wait
    $added = Join-Path $hub 'AgentTemplate\knowledge\lessons\altair\LL-20261119-altair-apply-model-ports.md'
    $hist = @(Import-Csv (Join-Path $hub 'benchmarks\history.csv'))
    $log = & git -C $hub log --oneline
    Check 'Learn ran from the task (Start-AgLearn -Wait)' $ok
    Check 'approved lesson added to the template' (Test-Path $added)
    Check 'candidate (unapproved) lesson NOT added' (-not (Test-Path (Join-Path $hub 'AgentTemplate\knowledge\lessons\altair\LL-20261119-candidate-only.md')))
    Check 'baseline + learn rows in history.csv' ($hist.Count -eq 2 -and $hist[0].note -eq 'baseline')
    Check 'capability grew, index not lower' ([int]$hist[1].passed -gt [int]$hist[0].passed -and [double]$hist[1].index -ge [double]$hist[0].index)
    Check 'learn commit created' (($log -join "`n") -match 'learn \+1 new, 0 reinforced \(index')
    Check 'task got a learn report' ((Get-Content (Join-Path $t1 '.agent\learn-report.md') -Raw) -match 'ACCEPTED')

    # ---------- second run: nothing new
    $s = Invoke-HubLearn @($t1)
    Check 'already harvested lessons are not processed again' ($s.candidates -eq 0)

    # ---------- second task: duplicate, invalid and unretrievable lessons
    $t2 = New-HubTask 'TaskTwo' $tasks 'altair'
    Check 'next task inherits the learned lesson' (Test-Path (Join-Path $t2 'knowledge\lessons\altair\LL-20261119-altair-apply-model-ports.md'))
    Set-AgRoot $t2
    Check 'next task retrieves it for a similar job' ((Find-AgRelevant 'Apply a trained model to score new data in Altair AI Studio').Lessons[0].Item.Id -eq 'LL-20261119-altair-apply-model-ports')
    $l2 = Join-Path $t2 'memory\lessons'
    New-Lesson $l2 'LL-20261120-apply-model-port-again' 'altair, apply model, unlabelled data, model port, scoring' `
        'Score new data with a trained model in Altair' 'apply model' `
        'Connect the learner model to Apply Model model and new data to unlabelled data' 'learner model output to Apply Model model; data to unlabelled data.'
    Set-Content (Join-Path $l2 'LL-20261120-broken.md') "---`nid: LL-20261120-broken`ndomain: altair`nstatus: approved`n---`n# no fields" -Encoding UTF8
    New-Lesson $l2 'LL-20261120-unfindable' 'zzqx, qqzz, xxyy' 'Make a pivot table of quarterly revenue in Excel' 'pivot' `
        'Unrelated title words zzqx' 'zzqx qqzz pivot.'
    $s = Invoke-HubLearn @($t2)
    $dupText = Get-Content $added -Raw
    Check 'duplicate lesson reinforced (seen: 2, also_seen_in) instead of copied' ($s.merged -eq 1 -and $dupText -match '(?m)^seen: 2' -and $dupText -match 'TaskTwo' -and -not (Test-Path (Join-Path $hub 'AgentTemplate\knowledge\lessons\altair\LL-20261120-apply-model-port-again.md')))
    Check 'invalid lesson rejected' ((($s.messages -join "`n") -match 'REJECTED LL-20261120-broken'))
    Check 'unretrievable lesson rejected by the benchmark gate and removed' ((($s.messages -join "`n") -match 'REJECTED LL-20261120-unfindable.*gate') -and -not (Test-Path (Join-Path $hub 'AgentTemplate\knowledge\lessons\altair\LL-20261120-unfindable.md')))
    Check 'template tree clean after learn (all committed)' (-not ((& git -C $hub status --porcelain -- AgentTemplate/knowledge benchmarks) -join ''))

    # ---------- regression is blocked
    Remove-Item (Join-Path $hub 'AgentTemplate\knowledge\altair\batch-and-python.md')
    $code = (Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $hub 'Benchmark.ps1'), '-Gate' -Wait -PassThru -WindowStyle Hidden).ExitCode
    Check 'Benchmark -Gate fails when knowledge is removed (regression)' ($code -eq 1)
    & git -C $hub checkout -q -- AgentTemplate/knowledge
    $code = (Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $hub 'Benchmark.ps1'), '-Gate' -Wait -PassThru -WindowStyle Hidden).ExitCode
    Check 'Benchmark -Gate passes again after restore' ($code -eq 0)
} finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
if ($fail) { Write-Host "$fail check(s) FAILED" -ForegroundColor Red; exit 1 }
Write-Host 'All hub tests passed.' -ForegroundColor Green
exit 0
