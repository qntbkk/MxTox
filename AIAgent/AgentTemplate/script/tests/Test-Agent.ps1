<#
.SYNOPSIS
  Offline self-test of the task engine (no tokens): retrieval, the plan/build/verify pipeline
  with questions, reviews, a pause and resume, a lost session, a defect round that writes and
  approves a lesson, and LINE replies - all with a fake Claude CLI.
#>
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$tplRoot = Split-Path (Split-Path $here)
Import-Module (Join-Path (Split-Path $here) 'Agent.psm1') -Force -DisableNameChecking
$mod = Get-Module Agent
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('aiagent-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$fail = 0
# Never touch the operator's real saved key or LINE settings (and never poll the real relay).
& $mod { param($d) $script:KeyFile = Join-Path $d 'llm-key.dat'; $script:NotifyFile = Join-Path $d 'notify.dat'
    $script:IcxKeyFile = Join-Path $d 'icx-llm-key.dat'; $script:IcxNotifyFile = Join-Path $d 'icx-notify.dat'
    $script:DataDir = $d; $script:NotifySettings = $null } $tmp
function Check([string]$Name, [bool]$Ok) { if ($Ok) { Write-Host "PASS $Name" -ForegroundColor Green } else { Write-Host "FAIL $Name" -ForegroundColor Red; $script:fail++ } }
try {
    # A scratch copy of the template is the task folder.
    $root = Join-Path $tmp 'Task'
    New-Item -ItemType Directory -Path $root -Force | Out-Null
    foreach ($i in (Get-ChildItem -LiteralPath $tplRoot -Force | Where-Object { $_.Name -notin @('.agent', 'workspace') })) { Copy-Item -LiteralPath $i.FullName -Destination $root -Recurse }
    New-Item -ItemType Directory -Path (Join-Path $root '.agent'), (Join-Path $root 'workspace') -Force | Out-Null
    Set-AgRoot $root
    $t = Get-AgTask; $t.task_name = 'SelfTest'; $t.domain = 'altair'; $t.approve = 'plan-and-delivery'; $t.max_euro = 50; Save-AgTask $t
    Set-Content (Join-Path $root 'task\00-TASK.md') "# Task`nBuild an Altair AI Studio process that normalizes sensor data and validates a k-NN model with cross validation." -Encoding UTF8

    # ---------- retrieval
    $found = Update-AgRelevantContext
    $rel = Get-Content (Join-Path $root 'memory\RELEVANT-LESSONS.md') -Raw
    Check 'relevant lessons: Altair CV lesson ranked first' ($found.Lessons[0].Item.Id -eq 'LL-SEED-altair-preprocessing-inside-cv')
    Check 'relevant context written with knowledge sections' ($rel -match 'knowledge/altair/process-xml.md' -and $rel -match 'Do instead')
    Check 'unrelated lessons not ranked first for a web task' ((Find-AgRelevant 'React Vite frontend with API key and CORS proxy').Lessons[0].Item.Id -eq 'LL-SEED-web-vite-env-and-proxy')

    # ---------- fake Claude + scripted operator
    $fakeLog = Join-Path $tmp 'fake.log'; $env:AGENT_FAKE_LOG = $fakeLog
    $cfg = Get-AgConfig
    $cfg.claude = Join-Path $tmp 'claude.cmd'; $cfg.transient_retries = 0; $cfg.notify_heartbeat_minutes = 0
    Set-Content $cfg.claude "@powershell -NoProfile -ExecutionPolicy Bypass -File `"$here\fake-claude.ps1`" %*" -Encoding ASCII
    & $mod {
        $script:ApiKey = ConvertTo-SecureString 'sk-ant-test-0000000000000000' -AsPlainText -Force
        $script:Choices = New-Object System.Collections.Generic.Queue[string]
        $script:Texts = New-Object System.Collections.Generic.Queue[string]
        $script:Notes = New-Object System.Collections.Generic.List[string]
        $script:LearnCalls = 0
        function script:Read-AgChoice($Prompt, $Allowed, $Default) { $c = $script:Choices.Dequeue(); Add-Content $env:AGENT_FAKE_LOG "CHOICE:$c"; $c }
        function script:Read-AgMultiline($Intro) { $script:Texts.Dequeue() }
        function script:Send-AgNotify($State, [string]$Text) { $script:Notes.Add($Text) }
        function script:Start-Sleep { }
        function script:Start-AgLearn { $script:LearnCalls++; $true }
    }
    function Queue([string[]]$Choices, [string[]]$Texts) { & $mod { param($c, $t) $script:Choices.Clear(); $script:Texts.Clear(); foreach ($x in $c) { $script:Choices.Enqueue($x) }; foreach ($x in $t) { $script:Texts.Enqueue($x) } } $Choices $Texts }
    function Plan([string]$P) { $env:AGENT_FAKE_PLAN = $P; Remove-Item "$fakeLog*" -ErrorAction SilentlyContinue }

    # ---------- pipeline: P asks questions -> answers -> review approve; B auto; V rate limit -> continue -> review approve
    $state = New-AgState $cfg (Get-AgTask)
    Plan 'needs,ok,ok,ratelimit,ok'
    Queue @('A', 'C', 'A') @('Q1 churn_flag`nQ2 recall')
    $r = Invoke-AgPipeline $cfg $state 'V'
    $log = Get-Content $fakeLog -Raw
    Check 'pipeline finished (done)' ($r -eq 'done')
    Check 'all three stages approved' (@($state.stages | Where-Object { $_.status -eq 'approved' }).Count -eq 3)
    Check 'answers resumed the SAME session (--resume)' ($log -match '--resume')
    Check 'answers logged in decisions.md' ((Get-Content (Join-Path $root 'memory\decisions.md') -Raw) -match 'churn_flag')
    Check 'rate limit paused, operator continued' ($log -match 'CHOICE:C' -and $log.Split("`n").Where({ $_ -match 'stage-V-' }).Count -ge 2)
    Check 'cost accumulated and report written' ([double]$state.total_cost_usd -gt 0.5 -and (Test-Path (Write-AgCostReport $cfg $state)))
    Check 'state persisted' ((Read-AgState).stages[2].status -eq 'approved')

    # ---------- lost conversation -> restarts from memory
    Plan 'nosession,ok'
    $rec = Get-AgStageRecord $state 'P'; $rec.status = 'paused'; $rec.pause_reason = 'interrupted'; Save-AgState $state
    Queue @('C', 'A') @()
    $r = Invoke-AgDrive $cfg $state 'P'
    $p = @(Get-ChildItem (Join-Path $root '.agent\prompts') -Filter 'stage-P-*.md' | Sort-Object LastWriteTime)[-1]
    Check 'lost session restarted and approved' ($r -eq 'approved' -and ((Get-Content $p.FullName -Raw) -match '## Restart'))

    # ---------- defect round: feedback -> fix + lesson -> approve -> lesson approved, files archived, learning triggered
    $lessonSrc = Join-Path $tmp 'lesson.md'
    Set-Content $lessonSrc @"
---
id: LL-20261119-altair-apply-model-ports
domain: altair
tags: [altair, apply model, unlabelled data, model port, scoring, connect]
severity: high
status: candidate
source_round: {{ROUND}}
source_task: SelfTest
probe_task: "Score new customer data with a trained model in an Altair AI Studio process"
probe_expect: [apply model, unlabelled data]
---
# Connect the trained model to Apply Model 'model' and the new data to 'unlabelled data'

**Trigger:** scoring data with a model in an Altair process.
**Mistake:** the example set output was connected to the model port.
**Root cause:** port confusion.
**Do instead:** learner 'model' -> Apply Model 'model'; data -> 'unlabelled data'.
**Check:** the process runs and the result has a prediction column.
"@ -Encoding UTF8
    $env:AGENT_FAKE_LESSON = $lessonSrc
    Plan 'fix'
    Queue @('A') @()
    $r = @(Invoke-AgRound $cfg $state 'D' 'Apply Model fails: expected model but received example set')
    Check 'round returns exactly one value (no leaked output)' ($r.Count -eq 1)
    $r = $r[-1]
    $ll = Get-Content (Join-Path $root 'memory\lessons\LL-20261119-altair-apply-model-ports.md') -Raw
    Check 'round approved' ($r -eq 'approved')
    Check 'lesson approved by the operator' ($ll -match '(?m)^status: approved' -and $ll -match 'approved_by')
    Check 'feedback moved to defects\fixed\round-1' (@(Get-ChildItem (Join-Path $root 'defects\fixed\round-1') -Filter 'FB-*.md').Count -eq 1 -and -not @(Get-AgOpenItems 'D').Count)
    Check 'round report written' (Test-Path (Join-Path $root 'defects\_report-round-1.md'))
    Check 'template learning triggered' ((& $mod { $script:LearnCalls }) -eq 1)
    $ids = @((Find-AgRelevant 'Score new customer data with a trained model in an Altair AI Studio process' 'altair').Lessons | ForEach-Object { $_.Item.Id })
    $rank = [array]::IndexOf($ids, 'LL-20261119-altair-apply-model-ports') + 1
    Check "new lesson is retrieved for its probe in the top 3 (rank $rank)" ($rank -ge 1 -and $rank -le 3)

    # ---------- LINE: an approval arrives from the phone (relay mocked)
    & $mod {
        $script:NotifySettings = [pscustomobject]@{ provider = 'line2'; token = 'x'; relay = 'https://relay.test'; relay_token = 'y'; to = 'Uabc'; poll_seconds = 2 }
        $script:Inbox = New-Object System.Collections.Generic.Queue[object]
        function script:Receive-AgRemote([long]$SinceMs, [switch]$AnySender) { if ($script:Inbox.Count) { return @($script:Inbox.Dequeue()) }; return @() }
    }
    & $mod { $script:Inbox.Enqueue([pscustomobject]@{ from = 'line:Uabc'; text = 'status'; at = 1 }); $script:Inbox.Enqueue([pscustomobject]@{ from = 'line:Uabc'; text = 'blah'; at = 2 }); $script:Inbox.Enqueue([pscustomobject]@{ from = 'line:Uabc'; text = 'feedback use 5 folds'; at = 3 }) }
    $rec = Get-AgStageRecord $state 'P'; $rec.status = 'review'; Save-AgState $state
    Plan 'ok'
    & $mod { $script:Inbox.Enqueue([pscustomobject]@{ from = 'line:Uabc'; text = 'approve'; at = 4 }) }
    $r = Invoke-AgDrive $cfg $state 'P'
    $notes = (& $mod { $script:Notes }) -join "`n"
    Check 'LINE: status answered, junk rejected, feedback + approve accepted' ($r -eq 'approved' -and $notes -match 'Status: ' -and $notes -match "Not understood: 'blah'" -and ((Get-Content (Join-Path $root 'memory\decisions.md') -Raw) -match 'use 5 folds'))

    # ---------- UI test stage: skipped without a web UI
    $r = Invoke-AgPipeline $cfg $state 'U'
    Check 'UI stage skipped for a task without web UI' ($r -eq 'done' -and (Get-AgStageRecord $state 'U').summary -like 'skipped*')

    # ---------- UI test + screenshot review through LINE (relay upload and push mocked)
    $t = Get-AgTask; $t.domain = 'webapp'; Save-AgTask $t
    & $mod {
        $script:Pushes = New-Object System.Collections.Generic.List[object]
        $script:Uploads = New-Object System.Collections.Generic.List[string]
        function script:Invoke-AgLinePush([object[]]$Messages) { $script:Pushes.Add(@($Messages)) }
        function script:Invoke-AgRelayUpload([string]$Path) { $script:Uploads.Add($Path); "https://relay.test/img/$($script:Uploads.Count).png" }
        $script:RelayOk = $true
        function script:Test-AgRelayImages([switch]$Fresh) { $script:RelayOk }
        $script:Inbox.Clear()
        $script:Inbox.Enqueue([pscustomobject]@{ from = 'line:Uabc'; text = "2 make the header blue`nand bigger"; at = 10 })
    }
    Plan 'ui,ui'
    & $mod { $script:Inbox.Enqueue([pscustomobject]@{ from = 'line:Uabc'; text = 'approve'; at = 11 }) }
    $r = Invoke-AgUiReview $cfg $state
    $pushes = @(& $mod { $script:Pushes })
    $imgs = @($pushes | ForEach-Object { @($_) } | Where-Object { $_.type -eq 'image' })
    $u = Get-AgStageRecord $state 'U'
    $p2 = @(Get-ChildItem (Join-Path $root '.agent\prompts') -Filter 'stage-U-*.md' | Sort-Object LastWriteTime)[-1]
    $p2t = Get-Content $p2.FullName -Raw
    Check 'UI review approved after one design-feedback round' ($r -eq 'approved' -and [int]$u.runs -eq 2)
    Check 'screenshots of both runs kept (run-1, run-2 with manifest)' (@(Get-ChildItem (Join-Path $root 'screens\run-1') -Filter '*.png').Count -eq 2 -and (Test-Path (Join-Path $root 'screens\run-2\manifest.json')))
    Check 'LINE got list text + 2 images per run as https URLs' ($pushes.Count -ge 2 -and $imgs.Count -eq 4 -and @($imgs | Where-Object { $_.originalContentUrl -notlike 'https://*' -or -not $_.previewImageUrl }).Count -eq 0 -and (@($pushes[0])[0].text -match '^\[AGENT .*\] UI TEST RESULT') -and (@($pushes[1])[0].text -match '2\. Login page'))
    Check 'feedback "2 ..." mapped to the screenshot title for the agent' ($p2t -match 'Screenshot 2 \(Login page \(desktop\)\): make the header blue and bigger' -and $p2t -match 'screens/run-1' -and $p2t -match 'screens/run-2/')
    Check 'approval recorded in screens\APPROVED.md (run-2)' ((Get-Content (Join-Path $root 'screens\APPROVED.md') -Raw) -match 'run-2')
    Check 'reply parsing: approve / numbered / feedback / junk' ((ConvertFrom-AgUiReply 'OK' @('a')) -eq 'approve' -and (ConvertFrom-AgUiReply '1. bigger logo' @('Home')) -eq 'feedback:Screenshot 1 (Home): bigger logo' -and (ConvertFrom-AgUiReply 'feedback all pages darker' @()) -eq 'feedback:all pages darker' -and $null -eq (ConvertFrom-AgUiReply 'hello' @()))
    Add-Type -AssemblyName System.Drawing
    $big = New-Object Drawing.Bitmap 900, 1400; $g = [Drawing.Graphics]::FromImage($big); $rnd = New-Object Random 7
    for ($y = 0; $y -lt 1400; $y += 7) { for ($x = 0; $x -lt 900; $x += 7) { $g.FillRectangle((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb($rnd.Next(256), $rnd.Next(256), $rnd.Next(256)))), $x, $y, 7, 7) } }
    $g.Dispose(); $png = Join-Path $root 'screens\big.png'; $big.Save($png, [Drawing.Imaging.ImageFormat]::Png); $big.Dispose()
    $limit = [long]((Get-Item $png).Length / 4)
    $small = ConvertTo-AgLineImage $png $limit 800
    Check "oversized image converted to a JPEG under the LINE limit ($((Get-Item $png).Length) -> $((Get-Item $small).Length) bytes)" ($small -like '*.jpg' -and (Get-Item $small).Length -le $limit)
    Remove-Item $small -ErrorAction SilentlyContinue

    # ---------- the agent reports no UI -> approved without asking
    Plan 'noui'
    & $mod { $script:Pushes.Clear() }
    Check 'no_ui result approves without a review' ((Invoke-AgUiReview $cfg $state) -eq 'approved' -and (& $mod { $script:Pushes.Count }) -eq 0)

    # ---------- old relay Worker: summary still arrives, a clear upgrade instruction, no images
    Plan 'ui'
    & $mod { $script:Pushes.Clear(); $script:RelayOk = $false; $script:Inbox.Clear(); $script:Inbox.Enqueue([pscustomobject]@{ from = 'line:Uabc'; text = 'approve'; at = 20 }) }
    $r = Invoke-AgUiReview $cfg $state
    $texts = (@(& $mod { $script:Pushes }) | ForEach-Object { @($_) } | Where-Object { $_.type -eq 'text' } | ForEach-Object { $_.text }) -join "`n"
    $nimg = @(@(& $mod { $script:Pushes }) | ForEach-Object { @($_) } | Where-Object { $_.type -eq 'image' }).Count
    Check 'old Worker: test summary sent, upgrade instruction sent, no images' ($r -eq 'approved' -and $texts -match 'UI TEST RESULT' -and $texts -match 'IMAGES NOT SENT.*worker\.js' -and $nimg -eq 0)
    & $mod { $script:RelayOk = $true }

    # ---------- -TestLine image check and -SendScreens (no tokens)
    & $mod { $script:Pushes.Clear() }
    $ok = Send-AgTestImage
    $tp = @(& $mod { $script:Pushes })
    Check 'test image drawn, uploaded and pushed as text + image' ($ok -and $tp.Count -eq 1 -and @($tp[0])[1].type -eq 'image' -and @($tp[0])[1].originalContentUrl -like 'https://*')
    & $mod { $script:Pushes.Clear() }
    $r = Send-AgLatestScreens $state
    $sp = @(& $mod { $script:Pushes }) | ForEach-Object { @($_) }
    Check 'SendScreens resends the latest run (result text + images)' ($r -eq 'images' -and @($sp | Where-Object { $_.type -eq 'image' }).Count -ge 2 -and @($sp | Where-Object { $_.type -eq 'text' -and $_.text -match 'UI TEST RESULT' }).Count -eq 1)

    # ---------- -TestLineAgent: full no-token rehearsal through LINE (questions, screenshots, release, done)
    & $mod {
        $script:Pushes.Clear(); $script:Notes.Clear(); $script:Inbox.Clear()
        foreach ($m in @("Q1 visitors`nQ2 desktop", 'approve', 'approve', 'approve', 'done')) { $script:Inbox.Enqueue([pscustomobject]@{ from = 'line:Uabc'; text = $m; at = 40 }) }
    }
    $r = Invoke-AgLineDemo $cfg
    $dp = @(& $mod { $script:Pushes }) | ForEach-Object { @($_) }
    $dn = (& $mod { $script:Notes }) -join "`n"
    $dt = (@($dp | Where-Object { $_.type -eq 'text' }) | ForEach-Object { $_.text }) -join "`n"
    Check 'rehearsal: questions, UI result + 2 images, FINAL RELEASE + HOW TO START + 3 images, closed on done' ($r -eq 'closed' -and @($dp | Where-Object { $_.type -eq 'image' }).Count -eq 5 -and $dt -match 'UI TEST RESULT' -and $dt -match 'FINAL RELEASE' -and $dt -match 'HOW TO START' -and $dt -match 'Final screenshots' -and $dn -match 'DEMO PASSED' -and (Get-AgRoot) -eq $root)

    # ---------- full loop: P -> B -> V -> U -> G (guide + final test) -> stays open -> fix from LINE -> done
    $env:AGENT_FAKE_LESSON = $lessonSrc
    $state = New-AgState $cfg (Get-AgTask)
    Plan 'ok,ok,ok,ui,guide,fix,ui,guide'
    & $mod {
        $script:Pushes.Clear(); $script:Notes.Clear(); $script:Inbox.Clear()
        foreach ($m in @('approve', 'approve', 'approve', 'fix the export button does nothing', 'approve', 'approve', 'approve', 'done')) { $script:Inbox.Enqueue([pscustomobject]@{ from = 'line:Uabc'; text = $m; at = 30 }) }
    }
    $r = Invoke-AgPipeline $cfg $state 'G'
    $notes = (& $mod { $script:Notes }) -join "`n"
    $g = Get-AgStageRecord $state 'G'
    Check 'full loop ends only when the operator says done (closed)' ($r -eq 'closed' -and [bool]$state.closed -and (& $mod { $script:Inbox.Count }) -eq 0)
    Check 'build and verify approved automatically; plan, UI and final guide reviewed' ((Get-AgStageRecord $state 'V').status -eq 'approved' -and $g.status -eq 'approved')
    $fp = @(& $mod { $script:Pushes }) | ForEach-Object { @($_) }
    $ft = (@($fp | Where-Object { $_.type -eq 'text' }) | ForEach-Object { $_.text }) -join "`n"
    Check 'last stage sends automatically: FINAL RELEASE, final test 12/12, how to start, guide screenshots' ($ft -match 'FINAL RELEASE' -and $ft -match 'Final acceptance test \(following the user guide\): 12/12 steps passed - PASS' -and $ft -match 'HOW TO START' -and $ft -match '1\. Start the app with START\.ps1' -and @($fp | Where-Object { $_.type -eq 'image' }).Count -ge 6)
    Check 'START.ps1 launcher delivered' (Test-Path (Join-Path $root 'START.ps1'))

    # ---------- missing launcher: the engine sends the agent back before the review
    Remove-Item (Join-Path $root 'START.ps1')
    $v = Get-AgStageRecord $state 'V'; $v.status = 'review'; Save-AgState $state
    Plan 'wrap'
    $r = Invoke-AgDrive $cfg $state 'V'
    $pv = @(Get-ChildItem (Join-Path $root '.agent\prompts') -Filter 'stage-V-*.md' | Sort-Object LastWriteTime)[-1]
    Check 'missing START.ps1 sends the agent back, then continues' ($r -eq 'approved' -and (Test-Path (Join-Path $root 'START.ps1')) -and ((Get-Content $pv.FullName -Raw) -match 'START\.ps1 is missing'))
    Check 'while waiting, a LINE "fix ..." ran a defect round, new screens and a new guide test' ([int]$state.rounds.D -eq 1 -and [int]$g.runs -eq 2 -and [int](Get-AgStageRecord $state 'U').runs -ge 2 -and (Get-ChildItem (Join-Path $root 'defects\fixed') -Recurse -Filter 'FB-*.md').Count -ge 2)
    Check 'user guide and final test documents delivered' ((Test-Path (Join-Path $root 'USER-GUIDE.md')) -and (Test-Path (Join-Path $root 'release\FINAL-TEST.md')))
    Check 'closed task does not wait again on -Run' ((Invoke-AgPipeline $cfg $state 'G') -eq 'closed')
    Check 'hold replies parsed' ((ConvertFrom-AgHoldReply 'Done') -eq 'done' -and (ConvertFrom-AgHoldReply 'fix login fails') -eq 'fix:login fails' -and (ConvertFrom-AgHoldReply 'change add export') -eq 'change:add export' -and (ConvertFrom-AgHoldReply 'ui') -eq 'ui' -and $null -eq (ConvertFrom-AgHoldReply 'hello'))

    # ---------- web console channel: ask.json -> answer.json (a background job plays the browser)
    & $mod { $script:WebMode = $true; $script:Inbox.Clear() }
    $p0 = Get-AgStageRecord $state 'P'; $p0.status = 'review'; $p0.summary = 'plan ready'; Save-AgState $state
    $job = Start-Job -ArgumentList $root -ScriptBlock { param($r)
        $f = "$r\.agent\ask.json"
        for ($i = 0; $i -lt 200; $i++) {
            if (Test-Path $f) {
                $a = Get-Content $f -Raw -Encoding UTF8 | ConvertFrom-Json
                [IO.File]::WriteAllText("$r\.agent\answer.json", (@{ id = 'stale-id'; text = 'stop' } | ConvertTo-Json))
                Start-Sleep -Milliseconds 1500
                [IO.File]::WriteAllText("$r\.agent\answer.json", (@{ id = $a.id; text = 'approve' } | ConvertTo-Json))
                return "$($a.kind)|$($a.stage)|$($a.summary)"
            }
            Start-Sleep -Milliseconds 200
        }
        return 'no ask'
    }
    $r = Invoke-AgDrive $cfg $state 'P'
    $seen = Receive-Job $job -Wait -AutoRemoveJob
    Check "web console: ask published ($seen), stale answer ignored, approval accepted" ($r -eq 'approved' -and $seen -eq 'review|P|plan ready' -and -not (Test-Path (Join-Path $root '.agent\ask.json')) -and ((Get-Content (Join-Path $root 'memory\decisions.md') -Raw) -match '\(via web\) approve'))
    & $mod { $script:WebMode = $false }
    # result file with Windows paths in single backslashes (seen in a real run): repaired, and a
    # stage paused as "noresult" continues from it without re-running the agent
    [IO.File]::WriteAllText((Join-Path $root '.agent\results\stage-G.json'), '{ "status": "ready", "summary": "start .\START.ps1 in C:\AgentTasks\x", "quick_start": "cd workspace\app" }')
    $gr = Read-AgStageResult 'G'
    Check 'result JSON with unescaped backslashes is repaired' ($gr.status -eq 'ready' -and $gr.summary -eq 'start .\START.ps1 in C:\AgentTasks\x')
    $g0 = Get-AgStageRecord $state 'G'; $g0.status = 'paused'; $g0.pause_reason = 'noresult'; Save-AgState $state
    $runsBefore = [int]$g0.runs
    & $mod { $script:Choices.Clear(); $script:Choices.Enqueue('A') }
    & $mod { $script:RelayOk = $true; $script:Inbox.Clear(); $script:Inbox.Enqueue([pscustomobject]@{ from = 'line:Uabc'; text = 'approve'; at = 50 }) }
    $r = Invoke-AgDrive $cfg $state 'G'
    Check 'stage paused with "noresult" continues from the readable result without re-running' ($r -eq 'approved' -and [int]$g0.runs -eq $runsBefore)
    Write-AgEvent 'event for the console'
    Check 'events.jsonl written for the web console' ((Get-Content (Join-Path $root '.agent\events.jsonl') -Raw) -match 'event for the console')

    # ---------- relay worker routes (Node, if installed)
    if (Get-Command node -ErrorAction SilentlyContinue) {
        $out = & node (Join-Path $here 'test-worker.mjs') (Join-Path (Split-Path (Split-Path $here)) 'line-relay\worker.js') 2>&1
        Check "relay worker: upload/serve/auth/poll ($(($out | Select-Object -Last 1)))" ($LASTEXITCODE -eq 0)
    }
} finally {
    Remove-Item Env:AGENT_FAKE_LOG, Env:AGENT_FAKE_PLAN, Env:AGENT_FAKE_LESSON -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
if ($fail) { Write-Host "$fail check(s) FAILED" -ForegroundColor Red; exit 1 }
Write-Host 'All self-tests passed.' -ForegroundColor Green
exit 0
