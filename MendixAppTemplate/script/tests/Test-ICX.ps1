<#
.SYNOPSIS
  Offline self-test of ICX (no tokens, no Mendix build): requirement intake for
  md/docx/xlsx, and pause/resume of a stage across credit, rate-limit, overload,
  bad-key and lost-session failures, using a fake Claude CLI.
#>
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
Import-Module (Join-Path (Split-Path $here) 'ICX.psm1') -Force -DisableNameChecking
$mod = Get-Module ICX
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('icx-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null
$fail = 0
# Never touch the operator's real saved LLM key, LINE settings or Mendix token.
& $mod { param($d)
    $script:KeyFile = Join-Path $d 'llm-key.dat'; $script:NotifyFile = Join-Path $d 'notify.dat'; $script:PatFile = Join-Path $d 'mendix-pat.dat'
    $script:NotifySettings = $null; $script:MendixPat = $null } $tmp
function Check([string]$Name, [bool]$Ok) { if ($Ok) { Write-Host "PASS $Name" -ForegroundColor Green } else { Write-Host "FAIL $Name" -ForegroundColor Red; $script:fail++ } }

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
function New-Zip([string]$Path, [hashtable]$Parts) {
    $z = [IO.Compression.ZipFile]::Open($Path, 'Create')
    foreach ($k in $Parts.Keys) { $e = $z.CreateEntry($k); $w = New-Object IO.StreamWriter($e.Open()); $w.Write($Parts[$k]); $w.Dispose() }
    $z.Dispose()
}
try {
    # ---------- intake
    $req = Join-Path $tmp 'requirement'; New-Item -ItemType Directory -Path "$req\sub" -Force | Out-Null
    Set-Content "$req\a.md" '# Ticket app'
    New-Zip "$req\sub\spec.docx" @{ 'word/document.xml' = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Roles</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Agent</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Resolves tickets</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>' }
    New-Zip "$req\data.xlsx" @{
        'xl/workbook.xml' = '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Priorities" sheetId="1" r:id="rId1"/></sheets></workbook>'
        'xl/_rels/workbook.xml.rels' = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'
        'xl/sharedStrings.xml' = '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>P1</t></si></sst>'
        'xl/worksheets/sheet1.xml' = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>4</v></c></row></sheetData></worksheet>'
    }
    Set-Content "$req\scan.pdf" '%PDF-1.4 fake'
    $proj = Join-Path $tmp 'App'; New-Item -ItemType Directory -Path $proj | Out-Null
    $cfg = Get-IcxConfig
    $n = Import-IcxRequirements $cfg $req $proj
    $combined = Get-Content "$proj\source\requirements.md" -Raw
    Check 'intake counts 4 documents' ($n -eq 4)
    Check 'docx heading + table extracted' ($combined -match '# Roles' -and $combined -match '\| Agent \| Resolves tickets \|')
    Check 'xlsx sheet + shared string extracted' ($combined -match 'Sheet: Priorities' -and $combined -match 'A1=P1 \| B1=4')
    Check 'pdf kept as original for Claude to read' ($combined -match 'Read the original file directly' -and (Test-Path "$proj\source\documents\scan.pdf"))

    # ---------- stage runs with a fake Claude
    $fakeLog = Join-Path $tmp 'fake.log'
    $env:ICX_FAKE_LOG = $fakeLog
    $cfg.claude = Join-Path $tmp 'claude.cmd'
    Set-Content $cfg.claude "@powershell -NoProfile -ExecutionPolicy Bypass -File `"$here\fake-claude.ps1`" %*" -Encoding ASCII
    $cfg.transient_retries = 1
    $state = [pscustomobject]@{ app = 'App'; project = $proj; mpr = "$proj\App.mpr"; created = ''; updated = ''
        model = 'fake-model'; effort = 'medium'; interview_mode = 'steering'; documents = 4; total_cost_usd = 0.0
        stages = @([pscustomobject]@{ id = 'P'; name = 'Kickoff'; status = 'not_started'; session_id = ''; runs = 0; cost_usd = 0.0; gate = ''; pause_reason = ''; summary = ''; questions = @() }) }
    & $mod {
        param($c) $script:TestCfg = $c
        $script:ApiKey = ConvertTo-SecureString 'sk-ant-test-0000000000000000' -AsPlainText -Force
        $script:Decisions = New-Object System.Collections.Generic.Queue[string]
        function script:Read-IcxPauseDecision($Cfg, $State, $Rec, $Kind, $Detail) {
            Add-Content $env:ICX_FAKE_LOG "PAUSE:$Kind"
            if ($Kind -eq 'auth') { $script:ApiKey = ConvertTo-SecureString 'sk-ant-test-1111111111111111' -AsPlainText -Force }
            return $script:Decisions.Dequeue()
        }
        $script:Gates = New-Object System.Collections.Generic.Queue[string]   # queued verdicts; PASS when empty
        function script:Invoke-IcxGate($Cfg, $State, $Stage) {
            $v = 'PASS'; if ($script:Gates.Count) { $v = $script:Gates.Dequeue() }
            (Get-IcxStageRecord $State $Stage).gate = $v; $v
        }
        $script:Notes = New-Object System.Collections.Generic.List[string]
        function script:Send-IcxNotify($State, [string]$Text) { $script:Notes.Add($Text) }   # never call real services
        function script:Save-IcxCheckpoint($Cfg, $State, $Message) { $true }
        function script:Start-Sleep { }   # no real waiting in tests
        function script:Write-Progress { }
    } $cfg
    function Set-Decisions([string[]]$d) { & $mod { param($x) $script:Decisions.Clear(); foreach ($i in $x) { $script:Decisions.Enqueue($i) } } $d }
    function Reset-Fake([string]$Plan) { $env:ICX_FAKE_PLAN = $Plan; Remove-Item "$fakeLog*" -ErrorAction SilentlyContinue }
    $rec = $state.stages[0]

    # 1) credit exhausted -> user leaves it paused; state survives
    Reset-Fake 'credit'; Set-Decisions @('leave')
    Invoke-IcxStep $cfg $state 'P' 'start' *> $null
    $sid = $rec.session_id
    Check 'credit limit pauses (not failed)' ($rec.status -eq 'paused' -and $rec.pause_reason -match 'credit')
    $saved = Read-IcxState $proj
    Check 'paused state persisted to disk' ($saved.stages[0].status -eq 'paused' -and $saved.stages[0].session_id -eq $sid)

    # 2) continue later: overloaded (auto-retry) -> rate limit (user continues) -> ok, always the SAME session
    Reset-Fake 'overloaded,ratelimit,ok'; Set-Decisions @('continue')
    Invoke-IcxStep $cfg $state 'P' 'resume' 'credit' *> $null
    $calls = @(Get-Content $fakeLog | Where-Object { $_ -notlike 'PAUSE:*' })
    Check 'resume used --resume with the original session id (3 calls)' ($calls.Count -eq 3 -and @($calls | Where-Object { $_ -match "--resume $sid" }).Count -eq 3)
    Check 'overload retried automatically, rate limit asked the user once' (@(Get-Content $fakeLog | Where-Object { $_ -like 'PAUSE:*' }) -join ',' -eq 'PAUSE:ratelimit')
    Check 'stage finished and awaits review with gate PASS' ($rec.status -eq 'review' -and $rec.gate -eq 'PASS')
    Check 'cost accumulated across runs' ([math]::Abs($rec.cost_usd - 0.48) -lt 0.001)

    # 3) questions -> answers continue the same session
    Reset-Fake 'needs,ok'; Set-Decisions @()
    $rec.status = 'not_started'
    Invoke-IcxStep $cfg $state 'P' 'start' *> $null
    Check 'agent questions surface as needs_input' ($rec.status -eq 'needs_input' -and @($rec.questions).Count -eq 2)
    $sid2 = $rec.session_id
    Invoke-IcxStep $cfg $state 'P' 'answers' 'Q1 Agent and Requester. Q2 8 hours.' *> $null
    $last = @(Get-Content $fakeLog)[-1]; if ($env:ICX_TEST_DEBUG) { Write-Host "LAST>>$last<<" }
    Check 'answers resume the same session' ($rec.status -eq 'review' -and $last -match "--resume $sid2")
    $msg = Get-ChildItem "$proj\.icx\prompts\*answers.md" | Select-Object -Last 1 | Get-Content -Raw
    Check 'answers are passed to the agent as CONFIRMED' ($msg -match 'Q2 8 hours' -and $msg -match 'CONFIRMED')

    # 4) bad key -> new key -> continue; lost session -> fresh session, no crash
    Reset-Fake 'auth,ok'; Set-Decisions @('continue')
    & $mod { $script:ApiKey = ConvertTo-SecureString 'bad-key-000000000000000000' -AsPlainText -Force }
    Invoke-IcxStep $cfg $state 'P' 'feedback' 'Add a priority matrix.' *> $null
    Check 'rejected key pauses, new key continues' ($rec.status -eq 'review' -and (Get-Content $fakeLog) -contains 'PAUSE:auth')
    Reset-Fake 'nosession,ok'
    Invoke-IcxStep $cfg $state 'P' 'resume' 'test' *> $null
    $calls = @(Get-Content $fakeLog)
    Check 'lost conversation falls back to a fresh session' ($rec.status -eq 'review' -and $calls[1] -match '--session-id' -and $calls[1] -notmatch $sid2)
    Check 'API key not left in this process environment' (-not $env:ANTHROPIC_API_KEY -and -not $env:ANTHROPIC_AUTH_TOKEN)

    # 5) gateway env, tokens and EUR
    Check 'gateway URL and background model passed to Claude Code' ($calls[-1] -match 'BASE=https://llm\.sdc\.siemens\.cloud' -and $calls[-1] -match 'HAIKU=fake-model')
    Check 'tokens tracked from usage' ([long]$state.tokens.cache_read -ge 300000 -and [long]$rec.tokens.output -ge 2000)
    Check 'per-step EUR cap passed as --max-budget-usd' ($calls[-1] -match '--max-budget-usd 5\.7')
    & $mod { $script:AuthMode = 'bearer' }
    $llm = & $mod { Get-IcxLlmEnv ([pscustomobject]@{ model = 'claude-sonnet-5-5' }) }
    Check 'bearer auth uses ANTHROPIC_AUTH_TOKEN, not ANTHROPIC_API_KEY' ($llm['ANTHROPIC_AUTH_TOKEN'] -and -not $llm['ANTHROPIC_API_KEY'] -and $llm['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'] -eq '1')
    & $mod { $script:AuthMode = 'x-api-key' }

    # 6) headless: credit wait -> continue, gate FAIL -> repair round -> PASS, auto-accept, notifications
    $hs = [pscustomobject]@{ app = 'App'; project = $proj; mpr = "$proj\App.mpr"; created = ''; updated = ''
        model = 'fake-model'; effort = 'medium'; interview_mode = 'steering'; documents = 4; total_cost_usd = 0.0; max_total_eur = 100
        stages = @(foreach ($id in 'P', '0') { [pscustomobject]@{ id = $id; name = "S$id"; status = 'not_started'; session_id = ''; runs = 0; cost_usd = 0.0; gate = ''; pause_reason = ''; summary = ''; questions = @() } }) }
    & $mod { $script:Notes.Clear(); $script:Gates.Clear(); $script:Gates.Enqueue('PASS'); $script:Gates.Enqueue('FAIL'); $script:Gates.Enqueue('PASS') }
    Reset-Fake 'credit,ok,ok,ok'
    $r = Invoke-IcxHeadless $cfg $hs '0' 6> $null
    $notes = & $mod { @($script:Notes) }
    if ($env:ICX_TEST_DEBUG) { Get-ChildItem "$proj\.icx\prompts" | ForEach-Object { Write-Host "DBG $($_.Name)" } }
    Check 'headless finishes both stages' ($r -eq 'done' -and $hs.stages[0].status -eq 'approved' -and $hs.stages[1].status -eq 'approved')
    Check 'headless waited out the credit limit and notified' (@($notes | Where-Object { $_ -match 'PAUSED stage P' }).Count -eq 1)
    Check 'headless sent a gate-repair round for stage 0' (@(Get-ChildItem "$proj\.icx\prompts\*-0-*gatefix.md").Count -eq 1)
    Check 'headless prompts use auto mode, never claim human approval' ((Get-ChildItem "$proj\.icx\prompts\stage-0-*-start.md" | Get-Content -Raw) -match 'Interview mode: auto' -and (Get-Content "$proj\.icx\decisions.md" -Raw) -match 'HEADLESS policy')
    Check 'headless notifications: start, stage done, finished' (@($notes | Where-Object { $_ -match 'Headless run started' }).Count -eq 1 -and @($notes | Where-Object { $_ -match 'finished: gate PASS' }).Count -ge 2 -and @($notes | Where-Object { $_ -match 'Headless run finished' }).Count -eq 1)

    # 7) total budget: headless stops (resumable) before spending more
    foreach ($st in $hs.stages) { $st.status = 'not_started'; $st.gate = '' }
    $hs.max_total_eur = 0.3; $hs.budget_warned = 0; $hs.total_cost_usd = 0.0     # one fake run costs ~EUR 0.39
    & $mod { $script:Notes.Clear() }
    Reset-Fake 'ok,ok'
    $r = Invoke-IcxHeadless $cfg $hs '0' 6> $null
    $notes = & $mod { @($script:Notes) }
    Check 'total budget stops headless before the next stage (resumable)' ($r -eq 'paused' -and $hs.stages[0].status -eq 'approved' -and $hs.stages[1].status -eq 'paused' -and @(Get-Content $fakeLog).Count -eq 1 -and @($notes | Where-Object { $_ -match 'total budget' }).Count -eq 1)
    Check 'budget warnings sent at 50% and 80%' (@($notes | Where-Object { $_ -match 'Budget \d+% used' }).Count -eq 2)

    # 8) guided: Enter -> stage runs -> agent asks -> operator answers inline -> review -> Approve -> next stage -> Stop
    $gs = [pscustomobject]@{ app = 'App'; project = $proj; mpr = "$proj\App.mpr"; created = ''; updated = ''
        model = 'fake-model'; effort = 'medium'; interview_mode = 'steering'; documents = 4; total_cost_usd = 0.0; max_total_eur = 100
        stages = @(foreach ($id in 'P', '0') { [pscustomobject]@{ id = $id; name = "S$id"; status = 'not_started'; session_id = ''; runs = 0; cost_usd = 0.0; gate = ''; pause_reason = ''; summary = ''; questions = @() } }) }
    & $mod {
        $script:Inputs = New-Object System.Collections.Generic.Queue[string]
        foreach ($i in '', 'Q1 roles: Planner and Admin', '.', 'A', 'S') { $script:Inputs.Enqueue($i) }
        function script:Read-Host { param($Prompt, [switch]$AsSecureString) $script:Inputs.Dequeue() }
        $script:Gates.Clear()
    }
    Reset-Fake 'needs,ok'
    $r = Invoke-IcxGuided $cfg $gs '6' 6> $null
    Check 'guided: questions answered inline, stage approved, operator stopped before next stage' ($r -eq 'stopped' -and $gs.stages[0].status -eq 'approved' -and $gs.stages[1].status -eq 'not_started' -and (Get-Content "$proj\.icx\decisions.md" -Raw) -match 'Planner and Admin')
    Check 'guided: answers continued the same conversation' (@(Get-Content $fakeLog)[1] -match "--resume $($gs.stages[0].session_id)")
    & $mod { Remove-Item function:Read-Host -ErrorAction SilentlyContinue }

    # 9) intake keeps data and code out of the combined requirements
    New-Item -ItemType Directory "$req\data", "$req\reference-ui" -Force | Out-Null
    Set-Content "$req\data\fleet.csv" ("UDI,Type`n" + ((1..3000 | ForEach-Object { "$_,L" }) -join "`n"))
    Set-Content "$req\reference-ui\Dash.tsx" 'export function Dash() { return null }'
    [void](Import-IcxRequirements $cfg $req $proj 6> $null)
    $combined = Get-Content "$proj\source\requirements.md" -Raw
    Check 'data file summarized (row count), not inlined' ($combined -match 'Data file .*3000 data rows' -and $combined -notmatch '2999,L')
    Check 'reference code noted, not inlined, original copied' ($combined -match 'Reference source code' -and $combined -notmatch 'export function Dash' -and (Test-Path "$proj\source\documents\reference-ui\Dash.tsx"))

    # ---------- failure classification

    # ---------- requirement package (template, app.json, skills install, _help files skipped)
    $pkgDir = Join-Path $tmp 'pkg'
    $pkgSrc = Join-Path $here 'app-package'                                   # inside a MendixAppTemplate copy
    if (-not (Test-Path -LiteralPath $pkgSrc)) { $pkgSrc = Join-Path (Split-Path (Split-Path $here)) 'template\app-package' }   # ICX
    Copy-Item -LiteralPath $pkgSrc -Destination $pkgDir -Recurse
    $pk = Read-IcxPackage $pkgDir
    Check 'package app.json read with defaults' ($pk.mode -eq 'guided' -and $pk.approve -eq 'hard-gates' -and $pk.through -eq '6' -and $pk.run_app -eq $true)
    $pproj = Join-Path $tmp 'pkgproj'; New-Item -ItemType Directory -Path $pproj -Force | Out-Null
    $pn = Import-IcxRequirements $cfg $pkgDir $pproj
    $preq = Get-Content -LiteralPath (Join-Path $pproj 'source\requirements.md') -Raw
    Check 'package skills and subagent installed into .claude' ((Test-Path "$pproj\.claude\skills\app-mendix-standards\SKILL.md") -and (Test-Path "$pproj\.claude\agents\app-ui-fidelity-reviewer.md") -and $preq -match 'app-ui-theme')
    Check 'help files and agent-skills not imported as requirements' ($preq -notmatch '_HOW-TO' -and $preq -notmatch 'DOC-\d+ : 08-agent-skills' -and $preq -match 'DOC-\d+ : 01-business-requirements.BRD\.md')

    # ---------- cost per run: resumed sessions report a CUMULATIVE total_cost_usd
    $r2 = '{"type":"result","total_cost_usd":9.31,"model_usage_since_last_result":{"m":{"inputTokens":66,"outputTokens":29277,"cacheReadInputTokens":8905766,"cacheCreationInputTokens":1326061,"costUSD":4.4986}},"usage":{"input_tokens":1}}' | ConvertFrom-Json
    $mu2 = Get-IcxRunModelUsage $r2
    Check 'run cost from model_usage_since_last_result, not cumulative total' ([math]::Abs($mu2.cost - 4.4986) -lt 0.001 -and (Get-IcxUsage $r2).cache_read -eq 8905766)
    Check 'classify credit'    ((Get-IcxFailureKind 'Your credit balance is too low' '') -eq 'credit')
    Check 'classify usage cap' ((Get-IcxFailureKind 'You have reached your specified API usage limits' '') -eq 'credit')
    Check 'classify budget'    ((Get-IcxFailureKind '' 'error_max_budget_usd') -eq 'budget')
    Check 'classify max turns' ((Get-IcxFailureKind '' 'error_max_turns') -eq 'maxturns')
    Check 'classify network'   ((Get-IcxFailureKind 'fetch failed ECONNRESET' '') -eq 'transient')

    # ---------- LINE two-way: phone replies drive the guided pipeline (simulated relay, no network)
    & $mod {
        $script:RemoteQueue = New-Object System.Collections.Generic.Queue[string]
        function script:Test-IcxRemoteEnabled { $true }
        function script:Receive-IcxRemote([long]$SinceMs, [switch]$AnySender) {
            if (-not $script:RemoteQueue.Count) { throw 'test: no more simulated LINE replies' }
            return ,@([pscustomobject]@{ from = 'line:Utest'; text = $script:RemoteQueue.Dequeue(); at = [long]::MaxValue })
        }
    }
    & $mod { foreach ($t in @('status', 'hello?', "Q1 Agent and Requester`nQ2 8 hours", 'approve')) { $script:RemoteQueue.Enqueue($t) } }
    & $mod { $script:Notes.Clear() }
    $cfg.apps_dir = $tmp
    Invoke-IcxLineAgentDemo $cfg (Join-Path $tmp '_LineDemo') *> $null
    $demo = Join-Path $tmp '_LineDemo'
    $dlog = Get-Content (Join-Path $demo '.icx\decisions.md') -Raw
    $notes = (& $mod { $script:Notes }) -join "`n"; if ($env:ICX_DEBUG) { Write-Host "NOTES>>$notes<<"; Write-Host "DLOG>>$dlog<<" }
    Check 'LINE: questions pushed to the phone, status answered, unknown text rejected' ($notes -match 'Q1\. Which roles exist\?' -and $notes -match 'Status: stage P' -and $notes -match "Not understood: 'hello\?'")
    Check 'LINE: answers from the phone continue the same session' ($dlog -match 'via LINE:' -and $dlog -match 'Q2 8 hours' -and (Get-ChildItem "$demo\.icx\prompts\*answers.md" | Get-Content -Raw) -match 'CONFIRMED')
    Check 'LINE: approve from the phone approves the stage' ($dlog -match 'APPROVED by operator .* via LINE' -and $notes -match 'DEMO PASSED')

    # ---------- template layout: the project lives directly in apps_dir (one app per template copy)
    $flat = $cfg.PSObject.Copy(); $flat | Add-Member -NotePropertyName app_in_apps_dir -NotePropertyValue $true -Force
    $flat.apps_dir = Join-Path $tmp 'mxapps'; New-Item -ItemType Directory -Path "$($flat.apps_dir)\.icx" -Force | Out-Null
    $nf = $cfg.PSObject.Copy(); $nf | Add-Member -NotePropertyName app_in_apps_dir -NotePropertyValue $false -Force
    Set-Content "$($flat.apps_dir)\.icx\state.json" '{"app":"AssetRegister","project":"x","stages":[]}'
    Check 'template layout: app folder is mxapps itself, app listed by name' ((Get-IcxAppDir $flat 'AssetRegister') -eq $flat.apps_dir -and (@(Get-IcxApps $flat) -join ',') -eq 'AssetRegister' -and (Get-IcxAppDir $nf 'A') -like '*\A')

    # ---------- QA defect round (stage D) in a template copy, with Marketplace token and cost report
    $copy = Join-Path $tmp 'Copy'; $mx = Join-Path $copy 'mxapps'
    New-Item -ItemType Directory -Path "$mx\.icx", "$copy\defects" -Force | Out-Null
    Set-Content "$mx\.icx\decisions.md" '# decisions'
    $dcfg = $cfg.PSObject.Copy(); $dcfg | Add-Member -NotePropertyName app_in_apps_dir -NotePropertyValue $true -Force; $dcfg.apps_dir = $mx
    $ds = [pscustomobject]@{ app = 'Dx'; project = $mx; mpr = "$mx\Dx.mpr"; created = ''; updated = ''; model = 'fake-model'; effort = 'low'
        interview_mode = 'steering'; documents = 1; total_cost_usd = 0.0; max_total_eur = 50
        stages = @(@('P', '0', '1', '2', '3', '4', '5', '6') | ForEach-Object { [pscustomobject]@{ id = $_; name = "S$_"; status = 'approved'; session_id = ''; runs = 0; cost_usd = 0.0; gate = 'PASS'; pause_reason = ''; summary = ''; questions = @() } }) }
    Set-Content "$copy\defects\DEF-001-login.md" 'Login button does nothing for Inspector'
    Set-Content "$copy\defects\DEF-001-screen.png" 'png'
    Set-Content "$copy\defects\DEF-002-report.md" 'Report total is wrong'
    Set-Content "$copy\defects\_HOW-TO.md" 'help text'
    Remove-Item "$fakeLog.count" -ErrorAction SilentlyContinue
    $env:ICX_FAKE_LOG = $fakeLog; $env:ICX_FAKE_PLAN = 'defects'
    & $mod { $script:MendixPat = ConvertTo-SecureString 'pat-test-value' -AsPlainText -Force; $script:RemoteQueue.Clear(); $script:RemoteQueue.Enqueue('approve') }
    Set-IcxPackagePolicy -AutoStart $true -AutoApproveSoft $false -AutoFinish $true -Package $false -Run $false
    $r = Invoke-IcxDefectFix $dcfg $ds *>&1 | Where-Object { $_ -is [string] } | Select-Object -Last 1
    $dp = Get-ChildItem "$mx\.icx\prompts\stage-D-*-start.md" | Get-Content -Raw
    $last = @(Get-Content $fakeLog)[-1]; if ($env:ICX_TEST_DEBUG) { Write-Host "LAST>>$last<<" }
    $rep = Get-Content "$copy\defects\_report-round-1.md" -Raw
    $cost = Get-Content "$copy\COST-REPORT.md" -Raw
    Check 'defects: round folder built from QA files (help files skipped)' ((Get-Content "$mx\qa\defects\round-1\DEFECTS.md" -Raw) -match 'Login button does nothing' -and (Test-Path "$mx\qa\defects\round-1\DEF-001-screen.png") -and -not (Test-Path "$mx\qa\defects\round-1\_HOW-TO.md"))
    Check 'defects: prompt names the round and allows Marketplace + widget builds' ($dp -match 'defect round 1' -and $dp -match 'qa/defects/round-1' -and $dp -match 'Mendix Marketplace: AUTHORIZED' -and $dp -match 'npm registry: AUTHORIZED')
    Check 'marketplace token passed as MENDIX_PAT; docs WebFetch allowed' ($last -match 'PAT=True' -and $last -match 'WebFetch\(domain:docs\.mendix\.com\)')
    Check 'ICX skills installed into the project' ((Test-Path "$mx\.claude\skills\icx-marketplace\SKILL.md") -and (Test-Path "$mx\.claude\skills\icx-widget-development\SKILL.md") -and (Test-Path "$mx\.claude\agents\icx-widget-builder.md"))
    Check 'defects: approved in LINE, fixed ones moved, open ones kept, report written' ((Get-IcxStageRecord $ds 'D').status -eq 'approved' -and (Test-Path "$copy\defects\fixed\round-1\DEF-001-login.md") -and (Test-Path "$copy\defects\fixed\round-1\DEF-001-screen.png") -and (Test-Path "$copy\defects\DEF-002-report.md") -and $rep -match 'DEF-002 \| needs_info')
    Check 'cost report per stage in the copy folder' ($cost -match '\| D \| Defect fixing' -and $cost -match '\| 0\.42 \|' -and $cost -match '323,000' -and (Test-Path "$mx\.icx\cost-runs.csv"))
    & $mod { $script:MendixPat = $null }
    $pol = & $mod { Get-IcxExternalPolicy ([pscustomobject]@{ allow_marketplace = $true; allow_npm = $false }) }
    Check 'no token: agent told to list Marketplace items as MANUAL; npm off' ($pol -match 'NO token' -and $pol -match 'MANUAL' -and $pol -match 'npm registry: NOT authorized')

    # ---------- enhancement round (stage E): request files + a request typed on the command line
    New-Item -ItemType Directory -Path "$copy\enhancements" -Force | Out-Null
    Set-Content "$copy\enhancements\CR-001-export.md" 'Add Excel export to the findings list'
    Set-Content "$copy\enhancements\_HOW-TO.md" 'help'
    Remove-Item "$fakeLog.count" -ErrorAction SilentlyContinue
    $env:ICX_FAKE_LOG = $fakeLog; $env:ICX_FAKE_PLAN = 'changes'
    & $mod { $script:RemoteQueue.Clear(); $script:RemoteQueue.Enqueue('approve') }
    [void](Invoke-IcxEnhance $dcfg $ds 'Show the overdue count on the home page' *>&1)
    $ep = Get-ChildItem "$mx\.icx\prompts\stage-E-*-start.md" | Get-Content -Raw
    $chg = Get-Content "$mx\qa\changes\round-1\CHANGES.md" -Raw
    Check 'enhance: typed request saved as a file and included with the request files' ($chg -match 'Add Excel export' -and $chg -match 'overdue count on the home page' -and $chg -notmatch 'help')
    Check 'enhance: prompt starts from the app memory and names the round folder' ($ep -match 'enhancement round 1' -and $ep -match 'docs/APP-MEMORY\.md' -and $ep -match 'qa/changes/round-1')
    Check 'enhance: approved, done request moved, report written, cost row E' ((Get-IcxStageRecord $ds 'E').status -eq 'approved' -and (Test-Path "$copy\enhancements\done\round-1\CR-001-export.md") -and (Get-Content "$copy\enhancements\_report-round-1.md" -Raw) -match 'CR-001 \| done' -and (Get-Content "$copy\COST-REPORT.md" -Raw) -match '\| E \| Enhancement')

    # ---------- memory hand-over (stage M)
    Remove-Item "$fakeLog.count" -ErrorAction SilentlyContinue; $env:ICX_FAKE_PLAN = 'ok'
    $mr = Invoke-IcxMemoryRefresh $dcfg $ds 6> $null
    $mp = Get-ChildItem "$mx\.icx\prompts\stage-M-*-start.md" | Get-Content -Raw
    Check 'memory hand-over runs without a human stop and asks for APP-MEMORY.md + RESUME.md' ($mr -eq 'done' -and (Get-IcxStageRecord $ds 'M').status -eq 'approved' -and $mp -match 'docs/APP-MEMORY\.md' -and $mp -match 'RESUME\.md' -and (Get-Content "$mx\.icx\decisions.md" -Raw) -match 'Memory hand-over written')

    # ---------- user manual (stage U): written in the project, copied to <copy>\manual for QA
    New-Item -ItemType Directory -Path "$mx\docs\manual\img" -Force | Out-Null
    Set-Content "$mx\docs\manual\USER-MANUAL.md" '# Dx: user manual'; Set-Content "$mx\docs\manual\img\pg-01-admin.png" 'png'
    Remove-Item "$fakeLog.count" -ErrorAction SilentlyContinue; $env:ICX_FAKE_PLAN = 'ok'
    $ur = Invoke-IcxUserManual $dcfg $ds 6> $null
    $up = Get-ChildItem "$mx\.icx\prompts\stage-U-*-start.md" | Get-Content -Raw
    Check 'user manual: runs without a human stop, prompt covers login, data entry, QA, cheap screenshots' ($ur -eq 'done' -and (Get-IcxStageRecord $ds 'U').status -eq 'approved' -and $up -match 'icx-user-manual' -and $up -match 'Credentials' -and $up -match 'Do NOT open or view the image')
    Check 'user manual copied to the copy folder for QA' ((Test-Path "$copy\manual\USER-MANUAL.md") -and (Test-Path "$copy\manual\img\pg-01-admin.png") -and (Get-Content "$copy\COST-REPORT.md" -Raw) -match '\| U \| User manual')
    Check 'ICX skill for the manual installed' (Test-Path "$mx\.claude\skills\icx-user-manual\SKILL.md")

    # ---------- conversation archive survives Claude Code's 30-day cleanup
    $env:CLAUDE_CONFIG_DIR = Join-Path $tmp 'claude-home'
    $sdir = & $mod { param($p) Get-IcxClaudeSessionDir $p } $mx
    New-Item -ItemType Directory -Path "$sdir\sess-1\subagents" -Force | Out-Null
    Set-Content "$sdir\sess-1.jsonl" '{"type":"user"}'; Set-Content "$sdir\sess-1\subagents\a.jsonl" 'x'
    Set-Content "$mx\.gitignore" '.icx/logs/'
    & $mod { param($s) Save-IcxSessionArchive $s 'sess-1' } $ds
    Remove-Item "$sdir" -Recurse -Force
    $ok = & $mod { param($s) Restore-IcxSession $s 'sess-1' } $ds 6> $null
    Check 'conversation archived to .icx\sessions (git-ignored) and restored after deletion' ($sdir -like '*claude-home\projects\*-Copy-mxapps' -and (Test-Path "$mx\.icx\sessions\sess-1.jsonl") -and $ok -and (Test-Path "$sdir\sess-1.jsonl") -and (Test-Path "$sdir\sess-1\subagents\a.jsonl") -and (Get-Content "$mx\.gitignore" -Raw) -match '\.icx/sessions/')
    Remove-Item Env:CLAUDE_CONFIG_DIR -ErrorAction SilentlyContinue
    Set-IcxPackagePolicy -AutoStart $false -AutoApproveSoft $false -AutoFinish $false
} finally {
    Remove-Item Env:ICX_FAKE_LOG, Env:ICX_FAKE_PLAN -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
if ($fail) { Write-Host "$fail check(s) failed" -ForegroundColor Red; exit 1 }
Write-Host 'All ICX self-tests passed.' -ForegroundColor Green



