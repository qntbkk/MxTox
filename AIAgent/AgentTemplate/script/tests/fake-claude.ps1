# Stand-in for claude.exe (offline tests and the LINE rehearsal). Emits Claude Code stream-json.
# AGENT_FAKE_PLAN: comma list of outcomes, one per call: ok, needs, fix, ratelimit, auth, nosession, noresult
# AGENT_FAKE_LOG : log file (arguments of each call)
$log = $env:AGENT_FAKE_LOG
Add-Content -LiteralPath $log -Value (($args -join ' ') + " BASE=$env:ANTHROPIC_BASE_URL")
$plan = @($env:AGENT_FAKE_PLAN -split ',')
$counterFile = "$log.count"
$n = 0; if (Test-Path $counterFile) { $n = [int](Get-Content $counterFile) }
Set-Content $counterFile ($n + 1)
$outcome = 'ok'; if ($n -lt $plan.Count) { $outcome = $plan[$n] }
$sid = ''
for ($i = 0; $i -lt $args.Count; $i++) { if ($args[$i] -in '--session-id', '--resume') { $sid = $args[$i + 1] } }
$stage = 'X'; if (($args -join ' ') -match 'stage-([A-Z]\d*)-\d{8}') { $stage = $Matches[1] }
if ($env:ANTHROPIC_API_KEY -notlike 'sk-ant-test*') { $outcome = 'auth' }
function J($o) { Write-Output ($o | ConvertTo-Json -Depth 8 -Compress) }
function Result($o) { New-Item -ItemType Directory .agent\results -Force | Out-Null; Set-Content ".agent\results\stage-$stage.json" ($o | ConvertTo-Json -Depth 6) -Encoding UTF8 }
$ok = @{ type = 'result'; subtype = 'success'; is_error = $false; result = 'done'; session_id = $sid; total_cost_usd = 0.2
    model_usage_since_last_result = @{ 'fake-model' = @{ inputTokens = 1000; outputTokens = 2000; cacheReadInputTokens = 30000; cacheCreationInputTokens = 2000; costUSD = 0.2 } } }
if ($outcome -eq 'nosession') { [Console]::Error.WriteLine("No conversation found with session ID: $sid"); exit 1 }
J @{ type = 'system'; subtype = 'init'; session_id = $sid; model = 'fake-model' }
J @{ type = 'assistant'; message = @{ content = @(@{ type = 'text'; text = "Working on stage $stage ($outcome)" }, @{ type = 'tool_use'; name = 'Read'; input = @{ file_path = 'memory/RELEVANT-LESSONS.md' } }) } }
function Shots([string]$Dir, [object[]]$Names) {
    New-Item -ItemType Directory $Dir -Force | Out-Null
    Add-Type -AssemblyName System.Drawing
    foreach ($n in $Names) {
        $bmp = New-Object Drawing.Bitmap 320, 200; $g = [Drawing.Graphics]::FromImage($bmp)
        $g.Clear([Drawing.Color]::White); $g.FillRectangle([Drawing.Brushes]::SteelBlue, 0, 0, 320, 40)
        $g.DrawString($n.t, (New-Object Drawing.Font 'Arial', 10), [Drawing.Brushes]::Black, 10, 80); $g.Dispose()
        $bmp.Save((Join-Path $Dir $n.f), [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
    }
    Set-Content (Join-Path $Dir 'manifest.json') (ConvertTo-Json @($Names | ForEach-Object { @{ file = $_.f; title = $_.t; url = '/'; notes = '' } })) -Encoding UTF8
}
switch ($outcome) {
    'ok' {
        New-Item -ItemType Directory memory -Force | Out-Null
        Add-Content memory\RESUME.md "Stage $stage done (fake)."
        if ($stage -eq 'B') { Set-Content START.ps1 "param([switch]`$Stop, [switch]`$Check)`nWrite-Host 'fake product started'" -Encoding UTF8 }
        Result @{ status = 'ready'; summary = "Stage $stage done"; questions = @(); deliverables = @('workspace/x.py') }
        J $ok; exit 0 }
    'wrap' {
        Set-Content START.ps1 "param([switch]`$Stop, [switch]`$Check)`nWrite-Host 'fake product started'" -Encoding UTF8
        Result @{ status = 'ready'; summary = "Stage $stage done; START.ps1 added"; questions = @() }
        J $ok; exit 0 }
    'needs' {
        Result @{ status = 'needs_input'; summary = 'Need decisions'; questions = @('Which target column?', 'Which metric matters most?') }
        J $ok; exit 0 }
    'fix' {
        New-Item -ItemType Directory memory\lessons -Force | Out-Null
        $items = @(Get-ChildItem ".agent\rounds\$stage" -File | ForEach-Object { @{ id = $_.BaseName; status = 'fixed'; summary = 'root cause fixed, regression check added' } })
        $lesson = $env:AGENT_FAKE_LESSON
        $lid = 'LL-20260101-fake'
        if ($lesson -and (Test-Path $lesson)) {
            $text = (Get-Content $lesson -Raw).Replace('{{ROUND}}', $stage)
            if ($text -match '(?m)^id:\s*(\S+)') { $lid = $Matches[1] }
            Set-Content "memory\lessons\$lid.md" $text -Encoding UTF8
        }
        Result @{ status = 'ready'; summary = "$($items.Count) fixed; lesson $lid written"; questions = @(); items = $items; lessons = @($lid) }
        J $ok; exit 0 }
    'ui' {
        # Draw two real PNG "screenshots" into the run folder named in the prompt + manifest.
        $pf = ''; if (($args -join ' ') -match 'Read the file (\S+)') { $pf = $Matches[1] }
        $dir = 'screens/run-0'; if ($pf -and ((Get-Content $pf -Raw) -match '(screens/run-\d+)/')) { $dir = $Matches[1] }
        New-Item -ItemType Directory $dir -Force | Out-Null
        Add-Type -AssemblyName System.Drawing
        $names = @(@{ f = '01-home.png'; t = 'Home page (desktop)' }, @{ f = '02-login.png'; t = 'Login page (desktop)' })
        foreach ($n in $names) {
            $bmp = New-Object Drawing.Bitmap 320, 200; $g = [Drawing.Graphics]::FromImage($bmp)
            $g.Clear([Drawing.Color]::White); $g.FillRectangle([Drawing.Brushes]::SteelBlue, 0, 0, 320, 40)
            $g.DrawString($n.t, (New-Object Drawing.Font 'Arial', 10), [Drawing.Brushes]::Black, 10, 80); $g.Dispose()
            $bmp.Save((Join-Path $dir $n.f), [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
        }
        Set-Content (Join-Path $dir 'manifest.json') (ConvertTo-Json @($names | ForEach-Object { @{ file = $_.f; title = $_.t; url = '/'; notes = '' } })) -Encoding UTF8
        Result @{ status = 'ready'; summary = "UI test: 2 flows PASS, 0 console errors ($dir)"; questions = @(); screens = 2 }
        J $ok; exit 0 }
    'guide' {
        New-Item -ItemType Directory release -Force | Out-Null
        Set-Content USER-GUIDE.md "# User guide`n`n## Quick start`n.\start.ps1 then open http://localhost:8000`n`n## Check in a visitor`n1. Click Check in.`n" -Encoding UTF8
        Shots 'release/screens' @(@{ f = '01-start.png'; t = 'Start the app with START.ps1' }, @{ f = '02-result.png'; t = 'Result page with the count' }, @{ f = '03-download.png'; t = 'Download the results' })
        Set-Content release\FINAL-TEST.md "| Step | Result |`n|---|---|`n| Quick start | PASS |" -Encoding UTF8
        Result @{ status = 'ready'; summary = 'Final test 12/12 PASS following USER-GUIDE.md'; questions = @(); final_test = @{ total = 12; passed = 12; failed = 0 }
            quick_start = 'cd workspace\app; .\start.ps1; open http://localhost:8000'; guide = 'USER-GUIDE.md'; deliverables = @('USER-GUIDE.md', 'release/FINAL-TEST.md') }
        J $ok; exit 0 }
    'noui' { Result @{ status = 'ready'; summary = 'No web UI in this task'; no_ui = $true }; J $ok; exit 0 }
    'noresult'  { J $ok; exit 0 }
    'ratelimit' { J @{ type = 'result'; subtype = 'success'; is_error = $true; result = 'API Error: 429 rate_limit_error'; session_id = $sid; total_cost_usd = 0.01 }; exit 1 }
    'auth'      { J @{ type = 'result'; subtype = 'success'; is_error = $true; result = 'API Error: 401 authentication_error invalid x-api-key'; session_id = $sid }; exit 1 }
}
