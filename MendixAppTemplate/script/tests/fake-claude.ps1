# Stand-in for claude.exe used by Test-ICX.ps1. Emits Claude Code stream-json.
# ICX_FAKE_PLAN: comma list of outcomes consumed one per call: ok, needs, credit, ratelimit, overloaded, auth, nosession
$log = $env:ICX_FAKE_LOG
Add-Content -LiteralPath $log -Value (($args -join ' ') + " BASE=$env:ANTHROPIC_BASE_URL HAIKU=$env:ANTHROPIC_DEFAULT_HAIKU_MODEL PAT=$([bool]$env:MENDIX_PAT)")
$plan = @($env:ICX_FAKE_PLAN -split ',')
$counterFile = "$log.count"
$n = 0; if (Test-Path $counterFile) { $n = [int](Get-Content $counterFile) }
Set-Content $counterFile ($n + 1)
$outcome = 'ok'; if ($n -lt $plan.Count) { $outcome = $plan[$n] }
$sid = ''
for ($i = 0; $i -lt $args.Count; $i++) { if ($args[$i] -in '--session-id','--resume') { $sid = $args[$i + 1] } }
$stage = 'X'; if (($args -join ' ') -match 'stage-(\w)-') { $stage = $Matches[1] }
if ($env:ANTHROPIC_API_KEY -notlike 'sk-ant-test*') { $outcome = 'auth' }
function J($o) { Write-Output ($o | ConvertTo-Json -Depth 8 -Compress) }
if ($outcome -eq 'nosession') { [Console]::Error.WriteLine("No conversation found with session ID: $sid"); exit 1 }
J @{ type = 'system'; subtype = 'init'; session_id = $sid; model = 'fake-model' }
J @{ type = 'assistant'; message = @{ content = @(@{ type = 'text'; text = "Working on stage $stage ($outcome)" }, @{ type = 'tool_use'; name = 'Bash'; input = @{ command = 'bash bin/gate-check.sh . ' + $stage } }) } }
switch ($outcome) {
    'ok'    { New-Item -ItemType Directory .icx\results -Force | Out-Null
              Set-Content ".icx\results\stage-$stage.json" (@{ status = 'ready'; summary = "Stage $stage done"; questions = @() } | ConvertTo-Json)
              J @{ type = 'result'; subtype = 'success'; is_error = $false; result = 'done'; session_id = $sid; total_cost_usd = 0.42; model_usage_since_last_result = @{ 'fake-model' = @{ inputTokens = 1000; outputTokens = 2000; cacheReadInputTokens = 300000; cacheCreationInputTokens = 20000; costUSD = 0.42 } }; usage = @{ input_tokens = 1000; output_tokens = 2000; cache_read_input_tokens = 300000; cache_creation_input_tokens = 20000 } }; exit 0 }
    'defects' { New-Item -ItemType Directory .icx\results -Force | Out-Null
              Set-Content ".icx\results\stage-$stage.json" (@{ status = 'ready'; summary = '1 fixed, 1 needs info'; questions = @()
                      defects = @(@{ id = 'DEF-001'; status = 'fixed'; summary = 'login microflow guard fixed' }, @{ id = 'DEF-002'; status = 'needs_info'; summary = 'expected total unclear' }) } | ConvertTo-Json -Depth 5)
              J @{ type = 'result'; subtype = 'success'; is_error = $false; result = 'done'; session_id = $sid; duration_ms = 90000; num_turns = 7; total_cost_usd = 0.42; model_usage_since_last_result = @{ 'fake-model' = @{ inputTokens = 1000; outputTokens = 2000; cacheReadInputTokens = 300000; cacheCreationInputTokens = 20000; costUSD = 0.42 } } }; exit 0 }
    'changes' { New-Item -ItemType Directory .icx\results -Force | Out-Null
              Set-Content ".icx\results\stage-$stage.json" (@{ status = 'ready'; summary = '1 done'; questions = @()
                      changes = @(@{ id = 'CR-001'; status = 'done'; summary = 'Excel export added' }) } | ConvertTo-Json -Depth 5)
              J @{ type = 'result'; subtype = 'success'; is_error = $false; result = 'done'; session_id = $sid; total_cost_usd = 0.30; model_usage_since_last_result = @{ 'fake-model' = @{ inputTokens = 10; outputTokens = 100; cacheReadInputTokens = 1000; cacheCreationInputTokens = 100; costUSD = 0.30 } } }; exit 0 }
    'needs' { New-Item -ItemType Directory .icx\results -Force | Out-Null
              Set-Content ".icx\results\stage-$stage.json" (@{ status = 'needs_input'; summary = 'Need decisions'; questions = @('Which roles exist?', 'SLA hours?') } | ConvertTo-Json)
              J @{ type = 'result'; subtype = 'success'; is_error = $false; result = 'questions'; session_id = $sid; total_cost_usd = 0.10 }; exit 0 }
    'credit'     { J @{ type = 'result'; subtype = 'success'; is_error = $true; result = 'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}'; session_id = $sid; total_cost_usd = 0.05 }; exit 1 }
    'ratelimit'  { J @{ type = 'result'; subtype = 'success'; is_error = $true; result = 'API Error: 429 rate_limit_error'; session_id = $sid; total_cost_usd = 0.01 }; exit 1 }
    'overloaded' { J @{ type = 'result'; subtype = 'success'; is_error = $true; result = 'API Error: 529 overloaded_error'; session_id = $sid; total_cost_usd = 0 }; exit 1 }
    'auth'       { J @{ type = 'result'; subtype = 'success'; is_error = $true; result = 'API Error: 401 authentication_error invalid x-api-key'; session_id = $sid }; exit 1 }
}
