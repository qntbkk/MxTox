# AIAgent engine: one folder = one task. Claude Code does the work; this module handles the
# stages, budget, pause/resume, approvals, LINE, memory, lessons and retrieval.
# Windows PowerShell 5.1 compatible. ASCII only (PS 5.1 reads BOM-less files as ANSI).

$script:Root      = Split-Path -Parent $PSScriptRoot
$script:ScriptDir = $PSScriptRoot
$script:DataDir   = Join-Path $env:LOCALAPPDATA 'AIAgent'
if ($env:AGENT_DATA_DIR) { $script:DataDir = $env:AGENT_DATA_DIR }   # isolated settings (tests)
$script:KeyFile   = Join-Path $script:DataDir 'llm-key.dat'
$script:NotifyFile = Join-Path $script:DataDir 'notify.dat'
$script:IcxKeyFile = Join-Path $env:LOCALAPPDATA 'ICX\llm-key.dat'
if ($env:AGENT_DATA_DIR) { $script:IcxKeyFile = Join-Path $env:AGENT_DATA_DIR 'icx-llm-key.dat' }      # reuse of MendixAppTemplate settings
$script:IcxNotifyFile = Join-Path $env:LOCALAPPDATA 'ICX\notify.dat'
if ($env:AGENT_DATA_DIR) { $script:IcxNotifyFile = Join-Path $env:AGENT_DATA_DIR 'icx-notify.dat' }
$script:ApiKey    = $null
$script:AuthMode  = $null
$script:Cfg       = $null
$script:NotifySettings = $null
$script:Headless  = $false
$script:WebMode   = $false         # started by the web console: answers come from .agent\answer.json
$script:AskCtx    = $null          # what the next Wait-AgOperator asks for (kind, stage, questions, screens)
$script:DemoMode  = $false

$script:Stages = @(
    [pscustomobject]@{ Id = 'P'; Name = 'Plan';               Prompt = 'plan'   },
    [pscustomobject]@{ Id = 'B'; Name = 'Build';              Prompt = 'build'  },
    [pscustomobject]@{ Id = 'V'; Name = 'Verify and deliver'; Prompt = 'verify' },
    [pscustomobject]@{ Id = 'U'; Name = 'UI test and review'; Prompt = 'ui-test' },
    [pscustomobject]@{ Id = 'G'; Name = 'User guide and final test'; Prompt = 'guide' }
)
$script:RoundKinds = @{
    D = [pscustomobject]@{ Name = 'Defect / feedback round'; Folder = 'defects';      Done = 'fixed'; Prompt = 'defects' }
    E = [pscustomobject]@{ Name = 'Enhancement round';       Folder = 'enhancements'; Done = 'done';  Prompt = 'enhance' }
}

# ---------------------------------------------------------------- output and input helpers
function Write-Ag([string]$Text, [string]$Color = 'Gray') { Write-Host $Text -ForegroundColor $Color }
function Write-AgTitle([string]$Text) { Write-Host ''; Write-Host "=== $Text ===" -ForegroundColor Cyan }
function Get-AgUtc { return (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
function Write-AgFile([string]$Path, [string]$Text) {
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding($false)))
}
function Read-AgText([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return '' }
    return [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8)
}
function Read-AgChoice([string]$Prompt, [string[]]$Allowed, [string]$Default = '') {
    while ($true) {
        $answer = ([string](Read-Host $Prompt)).Trim()
        if (-not $answer -and $Default) { return $Default }
        foreach ($a in $Allowed) { if ($answer -ieq $a) { return $a } }
        Write-Ag "  Please enter one of: $($Allowed -join ', ')" Yellow
    }
}
function Read-AgYesNo([string]$Prompt, [bool]$Default = $true) {
    $suffix = '[y/N]'; if ($Default) { $suffix = '[Y/n]' }
    $a = ([string](Read-Host "$Prompt $suffix")).Trim()
    if (-not $a) { return $Default }
    return ($a -match '^(y|yes)$')
}
function Read-AgMultiline([string]$Intro) {
    if ($Intro) { Write-Ag $Intro White }
    Write-Ag '  (Type, then press Enter on an EMPTY line to send. A line with only "." also sends.)' Yellow
    $lines = New-Object System.Collections.Generic.List[string]
    while ($true) {
        $l = [string](Read-Host)
        if ($l -eq '.' -or -not $l.Trim()) { break }
        $lines.Add($l)
    }
    return ($lines -join "`r`n").Trim()
}
function ConvertTo-AgLine($Item) {
    if ($Item -is [Management.Automation.ErrorRecord]) { return [string]$Item.Exception.Message }
    return [string]$Item
}
function ConvertFrom-AgSecure([Security.SecureString]$Secure) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}
function Resolve-AgExe([string]$NameOrPath) {
    if (-not $NameOrPath) { return $null }
    if (Test-Path -LiteralPath $NameOrPath -PathType Leaf) { return (Resolve-Path -LiteralPath $NameOrPath).Path }
    $c = Get-Command $NameOrPath -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
    return $null
}

# ---------------------------------------------------------------- configuration
function Set-AgRoot([string]$Path) { $script:Root = [IO.Path]::GetFullPath($Path) }   # tests and the hub benchmark
function Get-AgRoot { return $script:Root }

function Get-AgConfig {
    $cfg = Get-Content -LiteralPath (Join-Path $script:ScriptDir 'config.example.json') -Raw | ConvertFrom-Json
    $local = Join-Path $script:ScriptDir 'config.local.json'
    if (Test-Path -LiteralPath $local) {
        $over = Get-Content -LiteralPath $local -Raw | ConvertFrom-Json
        foreach ($p in $over.PSObject.Properties) { $cfg | Add-Member -NotePropertyName $p.Name -NotePropertyValue $p.Value -Force }
    }
    $script:Cfg = $cfg
    return $cfg
}

function Get-AgTask {
    $p = Join-Path $script:Root 'task.json'
    $t = Get-Content -LiteralPath $p -Raw | ConvertFrom-Json
    $defaults = [ordered]@{ task_name = 'MyTask'; domain = 'auto'; mode = 'guided'; approve = 'plan-and-delivery'
        max_euro = 20; step_euro = 5; through = 'G'; web_research = $true; model = ''; effort = ''; learn_to_template = $true
        ui_review = 'auto'; ui_max_screens = 10; ui_viewports = 'desktop'; app_wrapper = 'auto' }
    foreach ($k in $defaults.Keys) { if (-not $t.PSObject.Properties[$k]) { $t | Add-Member -NotePropertyName $k -NotePropertyValue $defaults[$k] } }
    return $t
}

function Save-AgTask($Task) { Write-AgFile (Join-Path $script:Root 'task.json') ($Task | ConvertTo-Json -Depth 5) }

# ---------------------------------------------------------------- LLM endpoint and API key (same rules as ICX)
function Get-AgBaseUrl {
    $u = 'https://api.anthropic.com'
    if ($script:Cfg -and $script:Cfg.api_base_url) { $u = [string]$script:Cfg.api_base_url }
    return $u.TrimEnd('/')
}
function Get-AgAuthHeaders([string]$Plain, [string]$Mode) {
    $h = @{ 'anthropic-version' = '2023-06-01' }
    if ($Mode -eq 'bearer') { $h['Authorization'] = "Bearer $Plain" } else { $h['x-api-key'] = $Plain }
    return $h
}
function Get-AgHttpStatus($ErrorRecord) { try { return [int]$ErrorRecord.Exception.Response.StatusCode } catch { return 0 } }
function Get-AgAuthMode {
    if ($script:AuthMode) { return $script:AuthMode }
    if ($script:Cfg -and $script:Cfg.auth_header -in @('x-api-key', 'bearer')) { return [string]$script:Cfg.auth_header }
    return 'x-api-key'
}

function Test-AgApiKey([Security.SecureString]$Secure, [string]$Model) {
    # GET /v1/models costs no tokens. Returns ok | invalid | unknown.
    $plain = ConvertFrom-AgSecure $Secure
    $base = Get-AgBaseUrl
    $modes = @('x-api-key', 'bearer')
    if ($script:Cfg -and $script:Cfg.auth_header -in @('x-api-key', 'bearer')) { $modes = @([string]$script:Cfg.auth_header) }
    $denied = 0
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        foreach ($mode in $modes) {
            try {
                $r = Invoke-RestMethod -Uri "$base/v1/models" -Method Get -TimeoutSec 30 -Headers (Get-AgAuthHeaders $plain $mode)
                $script:AuthMode = $mode
                $ids = @($r.data | ForEach-Object { $_.id })
                Write-Ag "  Endpoint $base accepted the key ($mode)." DarkGray
                if ($Model -and $ids.Count -and ($ids -notcontains $Model)) { Write-Ag "  Note: '$Model' is not in this endpoint's model list: $($ids -join ', ')" Yellow }
                return 'ok'
            } catch {
                $status = Get-AgHttpStatus $_
                if ($status -eq 401 -or $status -eq 403) { $denied++; continue }
                if ($status -eq 404 -or $status -eq 405) { continue }
                Write-Ag "  Could not reach $base ($($_.Exception.Message))." Yellow
                return 'unknown'
            }
        }
        if ($denied -eq $modes.Count) { return 'invalid' }
        return 'unknown'
    } finally { $plain = $null }
}

function Request-AgApiKey([string]$Model, [switch]$ForceNew) {
    if (-not $ForceNew -and $script:ApiKey) { return $script:ApiKey }
    if (-not $ForceNew -and $env:AGENT_LLM_API_KEY -like 'sk-ant-test*') { $script:ApiKey = ConvertTo-SecureString $env:AGENT_LLM_API_KEY -AsPlainText -Force; return $script:ApiKey }   # offline tests (fake agent)
    Write-AgTitle "LLM API key for $(Get-AgBaseUrl)"
    if (-not $ForceNew) {
        foreach ($f in @($script:KeyFile, $script:IcxKeyFile)) {
            if (-not (Test-Path -LiteralPath $f)) { continue }
            $label = 'A saved key exists (encrypted, this Windows user only). Use it?'
            if ($f -eq $script:IcxKeyFile) { $label = 'Use the key saved by MendixAppTemplate / ICX (same gateway)?' }
            if ($script:Headless -or $script:WebMode -or (Read-AgYesNo $label $true)) {
                try {
                    $s = Get-Content -LiteralPath $f -Raw | ConvertTo-SecureString
                    if ((Test-AgApiKey $s $Model) -ne 'invalid') { $script:ApiKey = $s; Write-Ag '  API key loaded.' Green; return $s }
                    Write-Ag '  That key was rejected (401/403).' Yellow
                } catch { Write-Ag '  The saved key could not be decrypted.' Yellow }
            }
        }
        if ($env:AGENT_LLM_API_KEY) {
            $s = ConvertTo-SecureString $env:AGENT_LLM_API_KEY -AsPlainText -Force
            if ((Test-AgApiKey $s $Model) -ne 'invalid') { $script:ApiKey = $s; return $s }
        }
    }
    if ($script:Headless -or $script:WebMode) { throw 'No usable API key. Run .\AGENT.ps1 -TestEndpoint once in PowerShell and save the key (encrypted), then start again.' }
    while ($true) {
        $s = Read-Host 'Enter the LLM API key (input is hidden)' -AsSecureString
        if ($s.Length -lt 20) { Write-Ag '  That does not look like an API key.' Yellow; continue }
        $check = Test-AgApiKey $s $Model
        if ($check -eq 'invalid') { Write-Ag '  The endpoint rejected this key (401/403). Try again.' Red; continue }
        $script:ApiKey = $s
        if (Read-AgYesNo '  Save this key encrypted for this Windows user (DPAPI)?' $true) {
            Write-AgFile $script:KeyFile ($s | ConvertFrom-SecureString)
            Write-Ag "  Saved to $($script:KeyFile)" DarkGray
        }
        return $s
    }
}

function Get-AgLlmEnv($State) {
    $plain = ConvertFrom-AgSecure $script:ApiKey
    $v = @{ ANTHROPIC_API_KEY = $null; ANTHROPIC_AUTH_TOKEN = $null }
    if ((Get-AgAuthMode) -eq 'bearer') { $v['ANTHROPIC_AUTH_TOKEN'] = $plain } else { $v['ANTHROPIC_API_KEY'] = $plain }
    $base = Get-AgBaseUrl
    if ($base -ne 'https://api.anthropic.com') {
        $v['ANTHROPIC_BASE_URL'] = $base
        $v['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'] = '1'
        if ($State -and $State.model) { $v['ANTHROPIC_DEFAULT_HAIKU_MODEL'] = [string]$State.model; $v['ANTHROPIC_SMALL_FAST_MODEL'] = [string]$State.model }
    }
    return $v
}

function Get-AgChildEnv($Cfg, $State) {
    $envs = [ordered]@{ PYTHONUTF8 = '1'; GIT_TERMINAL_PROMPT = '0'; NO_COLOR = '1'; AGENT_ROOT = $script:Root; ENABLE_CLAUDEAI_MCP_SERVERS = 'false' }   # API-key runs cannot use claude.ai connectors: do not load them (and do not print the warning)
    if ($Cfg.bash) { $envs['CLAUDE_CODE_GIT_BASH_PATH'] = [string]$Cfg.bash }
    if ($Cfg.altair_home) { $envs['ALTAIR_AI_STUDIO_HOME'] = [string]$Cfg.altair_home }
    if ($State -and $State.effort) { $envs['CLAUDE_CODE_EFFORT_LEVEL'] = [string]$State.effort }
    $paths = @()
    if ($Cfg.python_dir) { $paths += @([string]$Cfg.python_dir, (Join-Path ([string]$Cfg.python_dir) 'Scripts')) }
    if ($Cfg.node_dir) { $paths += [string]$Cfg.node_dir }
    $envs['PATH'] = ((@($paths) + @($env:PATH)) | Where-Object { $_ }) -join ';'
    return $envs
}

function Invoke-AgWithEnv([hashtable]$Vars, [scriptblock]$Body) {
    $saved = @{}
    foreach ($k in @($Vars.Keys)) {
        $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process')
        [Environment]::SetEnvironmentVariable($k, [string]$Vars[$k], 'Process')
    }
    try { & $Body }
    finally { foreach ($k in @($saved.Keys)) { [Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process') } }
}

# ---------------------------------------------------------------- state (.agent\state.json)
function Get-AgStatePath { return (Join-Path $script:Root '.agent\state.json') }
function Read-AgState {
    $p = Get-AgStatePath
    if (-not (Test-Path -LiteralPath $p)) { return $null }
    return (Get-Content -LiteralPath $p -Raw | ConvertFrom-Json)
}
function Save-AgState($State) {
    $State.updated = Get-AgUtc
    Write-AgFile (Get-AgStatePath) ($State | ConvertTo-Json -Depth 8)
}
function New-AgStageRecord([string]$Id, [string]$Name) {
    return [pscustomobject]@{ id = $Id; name = $Name; status = 'not_started'; session_id = ''; runs = 0; cost_usd = 0.0
        session_total_usd = 0.0; pause_reason = ''; summary = ''; questions = @() }
}
function New-AgState($Cfg, $Task) {
    $model = [string]$Cfg.model; if ($Task.model) { $model = [string]$Task.model }
    $effort = [string]$Cfg.effort; if ($Task.effort) { $effort = [string]$Task.effort }
    $s = [pscustomobject]@{ task = [string]$Task.task_name; created = (Get-AgUtc); updated = (Get-AgUtc); model = $model; effort = $effort
        total_cost_usd = 0.0; max_total_eur = [double]$Task.max_euro; budget_warned = 0; rounds = [pscustomobject]@{ D = 0; E = 0 }
        stages = @($script:Stages | ForEach-Object { New-AgStageRecord $_.Id $_.Name }) }
    Save-AgState $s
    return $s
}
function Get-AgStageRecord($State, [string]$Id) { return @($State.stages | Where-Object { $_.id -eq $Id })[0] }

# ---------------------------------------------------------------- cost
function Get-AgRate($Cfg) { $r = [double]$Cfg.usd_to_eur; if ($r -le 0) { $r = 0.87 }; return $r }
function Get-AgSpentEur($Cfg, $State) { return [math]::Round([double]$State.total_cost_usd * (Get-AgRate $Cfg), 2) }
function Get-AgRunUsage($Result) {
    $u = [pscustomobject]@{ input = 0; output = 0; cache_read = 0; cache_write = 0; cost = 0.0 }
    if (-not $Result) { return $u }
    if ($Result.PSObject.Properties['model_usage_since_last_result'] -and $Result.model_usage_since_last_result) {
        foreach ($m in $Result.model_usage_since_last_result.PSObject.Properties) {
            $v = $m.Value
            if ($v.PSObject.Properties['inputTokens'])              { $u.input += [long]$v.inputTokens }
            if ($v.PSObject.Properties['outputTokens'])             { $u.output += [long]$v.outputTokens }
            if ($v.PSObject.Properties['cacheReadInputTokens'])     { $u.cache_read += [long]$v.cacheReadInputTokens }
            if ($v.PSObject.Properties['cacheCreationInputTokens']) { $u.cache_write += [long]$v.cacheCreationInputTokens }
            if ($v.PSObject.Properties['costUSD'])                  { $u.cost += [double]$v.costUSD }
        }
        return $u
    }
    if ($Result.PSObject.Properties['usage'] -and $Result.usage) {
        $x = $Result.usage
        if ($x.PSObject.Properties['input_tokens'])                { $u.input = [long]$x.input_tokens }
        if ($x.PSObject.Properties['output_tokens'])               { $u.output = [long]$x.output_tokens }
        if ($x.PSObject.Properties['cache_read_input_tokens'])     { $u.cache_read = [long]$x.cache_read_input_tokens }
        if ($x.PSObject.Properties['cache_creation_input_tokens']) { $u.cache_write = [long]$x.cache_creation_input_tokens }
    }
    return $u
}
function Get-AgUsageCostUsd($Cfg, $Usage) {
    $p = $Cfg.price_usd_per_mtok
    if (-not $p) { return 0.0 }
    return ($Usage.input * [double]$p.input + $Usage.output * [double]$p.output + $Usage.cache_read * [double]$p.cache_read + $Usage.cache_write * [double]$p.cache_write) / 1e6
}
function Get-AgSegmentBudgetUsd($Cfg, $State) {
    $task = Get-AgTask
    $eur = [double]$task.step_euro
    $cap = [double]$State.max_total_eur
    if ($cap -gt 0) { $left = $cap - (Get-AgSpentEur $Cfg $State); if ($eur -le 0 -or $left -lt $eur) { $eur = $left } }
    if ($eur -le 0) { return 0 }
    return [math]::Max(0.25, [math]::Round($eur / (Get-AgRate $Cfg), 2))
}
function Add-AgCostRow($State, [string]$Stage, $Usage, [double]$Cost) {
    $csv = Join-Path $script:Root '.agent\cost-runs.csv'
    if (-not (Test-Path -LiteralPath $csv)) { Write-AgFile $csv "utc,stage,input,output,cache_read,cache_write,usd`n" }
    Add-Content -LiteralPath $csv -Value ("{0},{1},{2},{3},{4},{5},{6:N4}" -f (Get-AgUtc), $Stage, $Usage.input, $Usage.output, $Usage.cache_read, $Usage.cache_write, $Cost) -Encoding UTF8
}
function Write-AgCostReport($Cfg, $State) {
    $csv = Join-Path $script:Root '.agent\cost-runs.csv'
    $rows = @(); if (Test-Path -LiteralPath $csv) { $rows = @(Import-Csv -LiteralPath $csv) }
    $rate = Get-AgRate $Cfg
    $sb = New-Object Text.StringBuilder
    [void]$sb.AppendLine("# Cost report: $($State.task)`n")
    [void]$sb.AppendLine(("Total: EUR {0:N2} of budget EUR {1:N0} ({2} agent runs)`n" -f (Get-AgSpentEur $Cfg $State), [double]$State.max_total_eur, $rows.Count))
    [void]$sb.AppendLine('| Stage | Runs | Input | Output | Cache read | Cache write | EUR |')
    [void]$sb.AppendLine('|---|---|---|---|---|---|---|')
    foreach ($g in ($rows | Group-Object stage)) {
        $sum = { param($f) ($g.Group | ForEach-Object { [double]$_.$f } | Measure-Object -Sum).Sum }
        [void]$sb.AppendLine(("| {0} | {1} | {2:N0} | {3:N0} | {4:N0} | {5:N0} | {6:N2} |" -f $g.Name, $g.Count, (& $sum 'input'), (& $sum 'output'), (& $sum 'cache_read'), (& $sum 'cache_write'), ((& $sum 'usd') * $rate)))
    }
    $p = Join-Path $script:Root 'COST-REPORT.md'
    Write-AgFile $p $sb.ToString()
    return $p
}

# ---------------------------------------------------------------- Claude Code runner
function Get-AgFailureKind([string]$Text, [string]$Subtype) {
    $t = "$Subtype $Text"
    if ($t -match 'No conversation found|session.{0,20}not found') { return 'nosession' }
    if ($t -match 'max_budget|error_max_budget') { return 'budget' }
    if ($t -match 'max_turns') { return 'maxturns' }
    if ($t -match '(?i)credit balance|billing|insufficient|quota|usage limit|spend(ing)? limit|budget_exceeded') { return 'credit' }
    if ($t -match '(?i)\b429\b|rate.?limit|too many requests') { return 'ratelimit' }
    if ($t -match '(?i)\b40[13]\b|invalid x-api-key|authentication_error|invalid api key|permission_error') { return 'auth' }
    if ($t -match '(?i)not_found_error|model.{0,40}(not found|does not exist|not available)') { return 'model' }
    if ($t -match '(?i)\b529\b|overloaded|\b50[0-4]\b|ECONN|ETIMEDOUT|ENOTFOUND|socket hang up|network|fetch failed|timed? ?out') { return 'transient' }
    return 'unknown'
}
$script:PauseText = @{
    credit = 'The LLM credit / quota is exhausted.'; ratelimit = 'LLM rate limit reached.'; auth = 'The API key was rejected (401/403).'
    model = 'The model is not available on this endpoint.'; transient = 'Temporary network or LLM service problem.'
    budget = 'The per-step spending cap (step_euro) was reached.'; maxturns = 'The per-step turn limit (max_turns) was reached.'
    totalcap = 'The total budget (max_euro) is used up.'; nosession = 'The saved conversation could not be found.'
    noresult = 'The agent finished without writing its result file.'; blocked = 'The agent reports it is blocked.'
    unknown = 'The agent run stopped with an error.'; interrupted = 'The run was interrupted (Ctrl+C or window closed).'
}

function Get-AgAllowedTools($Task) {
    $tools = 'Read,Edit,Write,MultiEdit,Glob,Grep,Bash,TodoWrite,Skill,Agent,NotebookEdit'
    if ($Task.web_research) { $tools += ',WebSearch,WebFetch' }
    return $tools
}

function Format-AgToolUse($Item) {
    $detail = ''
    try {
        $in = $Item.input
        foreach ($k in 'command', 'file_path', 'pattern', 'url', 'query', 'skill', 'description') {
            if ($in.PSObject.Properties[$k] -and $in.$k) { $detail = [string]$in.$k; break }
        }
    } catch { }
    $detail = ($detail -replace '\s+', ' ')
    if ($detail.Length -gt 140) { $detail = $detail.Substring(0, 140) + '...' }
    return "  > $($Item.name) $detail"
}

function Invoke-AgClaude($Cfg, $State, [string]$Stage, [string]$PromptFile, [string]$SessionId, [bool]$Resume) {
    $claude = Resolve-AgExe $Cfg.claude
    if (-not $claude) { throw 'Claude Code (claude.exe) was not found. Run .\script\Setup.ps1.' }
    $task = Get-AgTask
    $rel = $PromptFile.Substring($script:Root.Length).TrimStart('\') -replace '\\', '/'
    $cliArgs = @('-p', "Read the file $rel and carry out its instructions exactly.")
    if ($Resume) { $cliArgs += @('--resume', $SessionId) } else { $cliArgs += @('--session-id', $SessionId) }
    $cliArgs += @('--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits')
    if ($State.model)  { $cliArgs += @('--model', [string]$State.model) }
    if ($State.effort) { $cliArgs += @('--effort', [string]$State.effort) }
    $budget = Get-AgSegmentBudgetUsd $Cfg $State
    if ($budget -gt 0) { $cliArgs += @('--max-budget-usd', ([string]$budget)) }
    if ([int]$Cfg.max_turns -gt 0) { $cliArgs += @('--max-turns', ([string]$Cfg.max_turns)) }
    $cliArgs += @('--allowedTools', (Get-AgAllowedTools $task))

    $logDir = Join-Path $script:Root '.agent\logs'
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
    $log = Join-Path $logDir ("stage-$Stage-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.jsonl')
    $beatMin = [double]$Cfg.notify_heartbeat_minutes
    $acc = @{ result = $null; raw = New-Object Text.StringBuilder; session = $SessionId; last = ''; turns = 0; beat = [DateTime]::UtcNow; exit = 0 }
    $vars = @{}
    foreach ($e in (Get-AgChildEnv $Cfg $State).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    foreach ($e in (Get-AgLlmEnv $State).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    $prevEnc = [Console]::OutputEncoding
    Push-Location $script:Root
    try {
        try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) } catch { }
        Invoke-AgWithEnv $vars {
            $ErrorActionPreference = 'Continue'
            & $claude @cliArgs 2>&1 | ForEach-Object {
                $line = ConvertTo-AgLine $_
                [IO.File]::AppendAllText($log, $line + "`n")
                $o = $null
                if ($line.StartsWith('{')) { try { $o = $line | ConvertFrom-Json } catch { $o = $null } }
                if (-not $o) { if ($line -match 'claude\.ai connectors are disabled') { return }; if ($line.Trim()) { [void]$acc.raw.AppendLine($line); Write-Host "  ! $line" -ForegroundColor DarkYellow }; return }
                switch ([string]$o.type) {
                    'system' { if ($o.subtype -eq 'init') { Write-Host "  session $($o.session_id)  model $($o.model)" -ForegroundColor DarkGray; $acc.session = [string]$o.session_id } }
                    'assistant' {
                        $acc.turns++
                        foreach ($item in @($o.message.content)) {
                            if ($item.type -eq 'text' -and $item.text) {
                                $t = ($item.text -replace '\s+', ' ').Trim(); if ($t.Length -gt 300) { $t = $t.Substring(0, 300) + '...' }
                                Write-Host "  $t" -ForegroundColor White
                            } elseif ($item.type -eq 'tool_use') { $f = Format-AgToolUse $item; $acc.last = $f.Trim(); Write-Host $f -ForegroundColor DarkCyan }
                        }
                    }
                    'result' { $acc.result = $o }
                    default { }
                }
                if ($beatMin -gt 0 -and ([DateTime]::UtcNow - $acc.beat).TotalMinutes -ge $beatMin) {
                    $acc.beat = [DateTime]::UtcNow
                    $l = $acc.last; if ($l.Length -gt 90) { $l = $l.Substring(0, 90) + '...' }
                    Send-AgNotify $State "Stage $Stage still working ($($acc.turns) turns). Last: $l"
                }
            }
            $acc.exit = $LASTEXITCODE
        }
    } finally {
        try { [Console]::OutputEncoding = $prevEnc } catch { }
        Pop-Location
        $vars.Clear()
    }
    $r = $acc.result
    $cost = 0.0; $subtype = ''; $text = $acc.raw.ToString(); $isError = $true; $sessionTotal = 0.0
    $usage = Get-AgRunUsage $r
    if ($r) {
        if ($r.PSObject.Properties['total_cost_usd'] -and $r.total_cost_usd) { $sessionTotal = [double]$r.total_cost_usd }
        if ($usage.cost -gt 0) { $cost = $usage.cost }
        elseif ($sessionTotal -gt 0) {
            $prev = 0.0
            if ($Resume) { $rec0 = Get-AgStageRecord $State $Stage; if ($rec0) { $prev = [double]$rec0.session_total_usd } }
            $cost = $sessionTotal; if ($prev -gt 0 -and $prev -le $sessionTotal) { $cost = $sessionTotal - $prev }
        }
        $subtype = [string]$r.subtype
        if ($r.PSObject.Properties['result']) { $text = [string]$r.result + "`n" + $text }
        if ($r.PSObject.Properties['session_id'] -and $r.session_id) { $acc.session = [string]$r.session_id }
        $isError = ($r.is_error -eq $true) -or ($subtype -ne 'success')
    }
    if ($cost -le 0) { $cost = Get-AgUsageCostUsd $Cfg $usage }
    if ($acc.exit -ne 0 -and -not $r) { $isError = $true }
    $kind = 'ok'; if ($isError) { $kind = Get-AgFailureKind $text $subtype }
    return [pscustomobject]@{ Ok = (-not $isError); Kind = $kind; Text = $text.Trim(); Cost = $cost; SessionTotal = $sessionTotal
        Usage = $usage; SessionId = $acc.session; Log = $log; ExitCode = $acc.exit }
}

# ---------------------------------------------------------------- Claude conversation archive (survives Claude's 30-day cleanup)
function Get-AgClaudeSessionDir {
    $home0 = $env:CLAUDE_CONFIG_DIR; if (-not $home0) { $home0 = Join-Path $env:USERPROFILE '.claude' }
    return (Join-Path $home0 ('projects\' + ([IO.Path]::GetFullPath($script:Root).TrimEnd('\') -replace '[^A-Za-z0-9]', '-')))
}
function Save-AgSessionArchive([string]$SessionId) {
    if (-not $SessionId -or $script:DemoMode) { return }
    $f = Join-Path (Get-AgClaudeSessionDir) "$SessionId.jsonl"
    if (-not (Test-Path -LiteralPath $f)) { return }
    $arch = Join-Path $script:Root '.agent\sessions'
    New-Item -ItemType Directory -Path $arch -Force | Out-Null
    Copy-Item -LiteralPath $f -Destination $arch -Force
}
function Restore-AgSession([string]$SessionId) {
    if (-not $SessionId) { return $false }
    $dst = Get-AgClaudeSessionDir
    if (Test-Path -LiteralPath (Join-Path $dst "$SessionId.jsonl")) { return $true }
    $arch = Join-Path $script:Root ".agent\sessions\$SessionId.jsonl"
    if (-not (Test-Path -LiteralPath $arch)) { return $false }
    New-Item -ItemType Directory -Path $dst -Force | Out-Null
    Copy-Item -LiteralPath $arch -Destination $dst -Force
    Write-Ag "  Restored the archived conversation $SessionId." DarkGray
    return $true
}

# ---------------------------------------------------------------- retrieval: lessons and local knowledge
# Deterministic keyword retrieval (no embeddings, no tokens). The SAME function feeds the agent
# (memory\RELEVANT-LESSONS.md) and the benchmark, so the benchmark measures what the agent sees.
$script:StopWords = @('of','in','on','to','an','at','by','or','is','it','as','be','if','so','we','do','no','up','my','me','us','vs','the','and','for','with','that','this','from','into','when','what','which','have','has','are','was','were','will','would','should','could','can','not','but','all','any','each','use','using','used','make','build','create','task','please','need','want','also','then','than','your','you','our','its','their','there','here','how','why','who','one','two','new','via','per','about','does','did','done','get','set','run')
function Get-AgStem([string]$W) {
    # Light English stemming so 'forecasting'/'forecasts'/'forecasted' all match 'forecast'
    # and 'score'/'scoring'/'scored' all become 'scor'.
    if ($W -match '[^a-z]') { return $W }
    if ($W.Length -gt 6 -and $W.EndsWith('ing')) { $W = $W.Substring(0, $W.Length - 3) }
    elseif ($W.Length -gt 5 -and $W.EndsWith('ed') -and -not $W.EndsWith('eed')) { $W = $W.Substring(0, $W.Length - 2) }
    elseif ($W.Length -gt 4 -and $W.EndsWith('ies')) { $W = $W.Substring(0, $W.Length - 3) + 'y' }
    elseif ($W.Length -gt 4 -and $W.EndsWith('es') -and $W -match '(ss|x|ch|sh)es$') { $W = $W.Substring(0, $W.Length - 2) }
    elseif ($W.Length -gt 4 -and $W.EndsWith('s') -and -not $W.EndsWith('ss') -and -not $W.EndsWith('us') -and -not $W.EndsWith('is')) { $W = $W.Substring(0, $W.Length - 1) }
    if ($W.Length -gt 4 -and $W.EndsWith('e') -and -not $W.EndsWith('ee')) { $W = $W.Substring(0, $W.Length - 1) }
    return $W
}
function Get-AgTerms([string]$Text) {
    $out = New-Object System.Collections.Generic.List[string]
    foreach ($m in [regex]::Matches($Text.ToLowerInvariant(), '[\p{L}\p{N}][\p{L}\p{N}_\-\.]*[\p{L}\p{N}]|[\p{L}\p{N}]')) {
        $w = $m.Value
        if ($w.Length -lt 2 -or $script:StopWords -contains $w) { continue }
        $w = Get-AgStem $w
        $out.Add($w)
        if ($w.Contains('-')) { foreach ($p in $w.Split('-')) { if ($p.Length -ge 2 -and $script:StopWords -notcontains $p) { $out.Add($p) } } }
    }
    return $out
}

function ConvertFrom-AgFrontMatter([string]$Text) {
    $meta = @{}; $body = $Text
    if ($Text -match '(?s)^\s*---\r?\n(.*?)\r?\n---\r?\n?(.*)$') {
        $body = $Matches[2]
        foreach ($line in ($Matches[1] -split '\r?\n')) {
            if ($line -match '^\s*([A-Za-z_]+)\s*:\s*(.*)$') {
                $k = $Matches[1].ToLowerInvariant(); $v = $Matches[2].Trim()
                if ($v -match '^\[(.*)\]$') { $v = @($Matches[1] -split ',' | ForEach-Object { $_.Trim().Trim('"').Trim("'") } | Where-Object { $_ }) }
                else { $v = $v.Trim('"').Trim("'") }
                $meta[$k] = $v
            }
        }
    }
    return [pscustomobject]@{ Meta = $meta; Body = $body }
}

function Get-AgLessons([string]$Root = $script:Root) {
    $out = @()
    foreach ($dir in @((Join-Path $Root 'knowledge\lessons'), (Join-Path $Root 'memory\lessons'))) {
        if (-not (Test-Path -LiteralPath $dir)) { continue }
        foreach ($f in (Get-ChildItem -LiteralPath $dir -Recurse -File -Filter 'LL-*.md')) {
            $fm = ConvertFrom-AgFrontMatter (Read-AgText $f.FullName)
            $m = $fm.Meta
            $id = [string]$m['id']; if (-not $id) { $id = $f.BaseName }
            $title = ''; if ($fm.Body -match '(?m)^#+\s*(.+)$') { $title = $Matches[1].Trim() }
            $out += [pscustomobject]@{ Id = $id; Domain = [string]$m['domain']; Tags = @($m['tags']); Status = [string]$m['status']
                Title = $title; Body = $fm.Body.Trim(); Meta = $m; Path = $f.FullName; Inherited = ($f.FullName -like (Join-Path $Root 'knowledge\*')) }
        }
    }
    return $out
}

function Get-AgKnowledgeChunks([string]$Root = $script:Root) {
    $out = @()
    $dir = Join-Path $Root 'knowledge'
    if (-not (Test-Path -LiteralPath $dir)) { return $out }
    foreach ($f in (Get-ChildItem -LiteralPath $dir -Recurse -File | Where-Object { $_.Extension -in @('.md', '.txt') -and $_.FullName -notlike '*\lessons\*' -and $_.Name -notlike '_*' })) {
        $text = Read-AgText $f.FullName
        $rel = $f.FullName.Substring($Root.Length).TrimStart('\') -replace '\\', '/'
        $docTitle = ''; if ($text -match '(?m)^#\s+(.+)$') { $docTitle = $Matches[1].Trim() }
        $parts = [regex]::Split($text, '(?m)^(?=##\s)')
        foreach ($p in $parts) {
            if (-not $p.Trim()) { continue }
            $h = $docTitle; if ($p -match '^##\s+(.+)') { $h = "$docTitle / $($Matches[1].Trim())" }
            $out += [pscustomobject]@{ Id = "$rel#$h"; Title = $h; Body = $p.Trim(); Path = $rel; Tags = @() }
        }
    }
    return $out
}

function Get-AgScored($Items, [string[]]$QueryTerms, [string]$Domain) {
    $n = [math]::Max(1, @($Items).Count)
    $df = @{}
    $docs = @()
    foreach ($it in $Items) {
        $tagTerms = @(Get-AgTerms (($it.Tags -join ' ') + ' ' + [string]$it.Domain))
        $titleTerms = @(Get-AgTerms ([string]$it.Title))
        $bodyTerms = @(Get-AgTerms ([string]$it.Body))
        $tf = @{}
        foreach ($t in $bodyTerms) { $tf[$t] = 1 + [int]$tf[$t] }
        $set = @{}; foreach ($t in ($tagTerms + $titleTerms + $bodyTerms)) { $set[$t] = $true }
        foreach ($t in @($set.PSBase.Keys)) { $df[$t] = 1 + [int]$df[$t] }
        $docs += [pscustomobject]@{ Item = $it; Tag = $tagTerms; Title = $titleTerms; Tf = $tf; Len = [math]::Max(20, $bodyTerms.Count) }
    }
    $q = @($QueryTerms | Select-Object -Unique)
    $scored = @()
    foreach ($d in $docs) {
        $s = 0.0; $hits = 0
        foreach ($t in $q) {
            if (-not $df.ContainsKey($t)) { continue }
            $idf = [math]::Log(1 + ($n - $df[$t] + 0.5) / ($df[$t] + 0.5))
            $tfv = [double]$d.Tf[$t]
            $part = 0.0
            if ($tfv -gt 0) { $part += ($tfv * 2.2) / ($tfv + 1.2 * (0.25 + 0.75 * $d.Len / 200.0)) }
            if ($d.Title -contains $t) { $part += 1.5 }
            if ($d.Tag -contains $t) { $part += 2.0 }
            if ($part -gt 0) { $hits++; $s += $idf * $part }
        }
        if ($Domain -and $Domain -ne 'auto' -and [string]$d.Item.Domain -eq $Domain) { $s *= 1.25 }
        if ($hits -ge 2 -or ($hits -ge 1 -and $q.Count -le 2)) { $scored += [pscustomobject]@{ Item = $d.Item; Score = [math]::Round($s, 3); Hits = $hits } }
    }
    return @($scored | Sort-Object Score -Descending)
}

function Find-AgRelevant([string]$Query, [string]$Domain = 'auto', [int]$Lessons = 6, [int]$Chunks = 5, [string]$Root = $script:Root) {
    $terms = @(Get-AgTerms $Query)
    $ls = @(Get-AgLessons $Root | Where-Object { $_.Status -ne 'rejected' })
    $ks = @(Get-AgKnowledgeChunks $Root)
    # Weak matches are noise for the agent: keep items scoring at least 20% of the best one.
    $l = @(Get-AgScored $ls $terms $Domain); $c = @(Get-AgScored $ks $terms $Domain)
    if ($l.Count) { $min = 0.2 * $l[0].Score; $l = @($l | Where-Object { $_.Score -ge $min }) }
    if ($c.Count) { $min = 0.2 * $c[0].Score; $c = @($c | Where-Object { $_.Score -ge $min }) }
    return [pscustomobject]@{
        Lessons = @($l | Select-Object -First $Lessons)
        Chunks  = @($c | Select-Object -First $Chunks)
    }
}

function Format-AgRelevant($Found, [string]$Query) {
    $sb = New-Object Text.StringBuilder
    [void]$sb.AppendLine('# Relevant lessons and local knowledge (generated; do not edit)')
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('Written by AGENT.ps1 before every run from the task text, open defects and requests.')
    [void]$sb.AppendLine('LESSONS are mistakes made before on real tasks: follow every "Do instead" that applies.')
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('## Lessons learned (most relevant first)')
    if (-not @($Found.Lessons).Count) { [void]$sb.AppendLine('(none matched)') }
    foreach ($l in $Found.Lessons) {
        $src = 'template'; if (-not $l.Item.Inherited) { $src = 'this task' }
        [void]$sb.AppendLine('')
        [void]$sb.AppendLine("### $($l.Item.Id) [$($l.Item.Domain); from $src; score $($l.Score)]")
        [void]$sb.AppendLine($l.Item.Body)
    }
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('## Local knowledge sections to read first (before any web search)')
    if (-not @($Found.Chunks).Count) { [void]$sb.AppendLine('(none matched)') }
    foreach ($c in $Found.Chunks) {
        $ex = ($c.Item.Body -replace '\s+', ' '); if ($ex.Length -gt 600) { $ex = $ex.Substring(0, 600) + ' ...' }
        [void]$sb.AppendLine('')
        [void]$sb.AppendLine("### $($c.Item.Path) : $($c.Item.Title)")
        [void]$sb.AppendLine($ex)
    }
    return $sb.ToString()
}

function Get-AgQueryText([string]$Extra = '') {
    $parts = @()
    foreach ($f in @('task\00-TASK.md', 'memory\TASK-MEMORY.md')) { $parts += (Read-AgText (Join-Path $script:Root $f)) }
    foreach ($k in $script:RoundKinds.Keys) {
        $dir = Join-Path $script:Root $script:RoundKinds[$k].Folder
        if (Test-Path -LiteralPath $dir) {
            foreach ($f in (Get-ChildItem -LiteralPath $dir -File -Recurse | Where-Object { $_.Extension -in @('.md', '.txt') -and $_.Name -notlike '_*' -and $_.FullName -notmatch '\\(fixed|done)\\' })) { $parts += (Read-AgText $f.FullName) }
        }
    }
    $parts += $Extra
    $q = ($parts -join "`n")
    if ($q.Length -gt 20000) { $q = $q.Substring(0, 20000) }
    return $q
}

function Update-AgRelevantContext([string]$Extra = '') {
    $task = Get-AgTask
    $q = Get-AgQueryText $Extra
    $found = Find-AgRelevant $q ([string]$task.domain)
    $p = Join-Path $script:Root 'memory\RELEVANT-LESSONS.md'
    Write-AgFile $p (Format-AgRelevant $found $q)
    return $found
}

# ---------------------------------------------------------------- prompts and results
function Get-AgResultPath([string]$Stage) { return (Join-Path $script:Root ".agent\results\stage-$Stage.json") }
function Read-AgStageResult([string]$Stage) {
    $p = Get-AgResultPath $Stage
    if (-not (Test-Path -LiteralPath $p)) { return $null }
    $raw = Get-Content -LiteralPath $p -Raw -Encoding UTF8
    try { return ($raw | ConvertFrom-Json) } catch { }
    # Agents often write Windows paths with single backslashes ("C:\x", ".\START.ps1"), which is
    # invalid JSON. Escape every backslash that does not start a valid JSON escape and try again.
    try {
        $o = [regex]::Replace($raw, '\\(?!["\\/bfnrtu])', '\\') | ConvertFrom-Json
        Write-Ag "  Note: repaired unescaped backslashes in $(Split-Path $p -Leaf)." DarkGray
        return $o
    } catch { Write-Ag "  The result file $(Split-Path $p -Leaf) is not valid JSON: $($_.Exception.Message)" Yellow; return $null }
}

function Get-AgPromptName([string]$Stage) {
    $s = @($script:Stages | Where-Object { $_.Id -eq $Stage })[0]
    if ($s) { return $s.Prompt }
    $k = $Stage.Substring(0, 1)
    if ($script:RoundKinds.ContainsKey($k)) { return $script:RoundKinds[$k].Prompt }
    if ($Stage -eq 'M') { return 'memory' }
    throw "Unknown stage $Stage"
}

function New-AgPrompt($State, [string]$Stage, [string]$Kind, [string]$Body = '') {
    $task = Get-AgTask
    $name = Get-AgPromptName $Stage
    $tpl = Read-AgText (Join-Path $script:ScriptDir "prompts\$name.md")
    $interaction = 'GUIDED: when a decision materially changes the result and you cannot infer it, stop and ask (status needs_input). Ask at most 5 short questions.'
    if ($script:Headless -or $task.mode -eq 'headless') { $interaction = 'HEADLESS: nobody can answer questions. Make the most reasonable assumption, record it as ASSUMED in memory\decisions.md, and continue. Use needs_input only if continuing is impossible.' }
    $round = ''; $roundDir = ''
    if ($Stage.Length -gt 1) { $round = $Stage.Substring(1); $roundDir = ".agent/rounds/$Stage" }
    $text = $tpl.Replace('{{STAGE}}', $Stage).Replace('{{TASK_NAME}}', [string]$task.task_name).Replace('{{DOMAIN}}', [string]$task.domain)
    $text = $text.Replace('{{RESULT_FILE}}', ".agent/results/stage-$Stage.json").Replace('{{INTERACTION}}', $interaction)
    $text = $text.Replace('{{ROUND}}', $round).Replace('{{ROUND_DIR}}', $roundDir).Replace('{{TODAY}}', (Get-Date -Format 'yyyyMMdd'))
    $text = $text.Replace('{{UI_PREV_DIR}}', [string]$script:UiPrevDir).Replace('{{UI_DIR}}', [string]$script:UiDir).Replace('{{UI_MAX}}', [string]$task.ui_max_screens).Replace('{{UI_VIEWPORTS}}', [string]$task.ui_viewports)
    $web = 'Web research is DISABLED for this task: use only local knowledge, lessons and the inputs.'
    if ($task.web_research) { $web = 'Web research is allowed ONLY after local knowledge and lessons did not answer the question. Record what you learned from the web in memory\TASK-MEMORY.md (section "Learned during this task").' }
    $text = $text.Replace('{{WEB}}', $web).Replace('{{WRAPPER}}', (Get-AgWrapperText))
    switch ($Kind) {
        'answers'  { $text = "## Operator answers to your questions`n`n$Body`n`nContinue the stage with these answers. Record them in memory\decisions.md as CONFIRMED.`n`n---`n`n" + $text }
        'feedback' { $text = "## Operator review feedback`n`n$Body`n`nRevise your work for this stage accordingly, then write the result file again.`n`n---`n`n" + $text }
        'resume'   { $text = "## Resume`n`nThe previous run of this stage stopped ($Body). Continue where you left off: check memory\RESUME.md and the files you already changed.`n`n---`n`n" + $text }
        'restart'  { $text = "## Restart`n`nThe previous conversation was lost. Rebuild context from memory\TASK-MEMORY.md, memory\RESUME.md and the files on disk, then do this stage.`n`n---`n`n" + $text }
    }
    $p = Join-Path $script:Root (".agent\prompts\stage-$Stage-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + ".md")
    Write-AgFile $p $text
    return $p
}

# ---------------------------------------------------------------- one agent run of a stage
function Read-AgPauseDecision($Cfg, $State, $Rec, [string]$Kind, [string]$Detail) {
    $msg = "Stage $($Rec.id) paused: $($script:PauseText[$Kind]) $Detail"
    Write-Ag $msg Yellow
    if ($script:Headless) {
        if ($Kind -in @('ratelimit', 'transient')) { return 'wait:15' }
        Send-AgNotify $State "$msg Headless run stops; run the same command to resume."
        return 'leave'
    }
    $local = {
        $c = Read-AgChoice '[C] continue  [W] wait 15 min and retry  [R] raise total budget  [L] leave paused' @('C', 'W', 'R', 'L') 'C'
        switch ($c) {
            'C' { 'continue' }
            'W' { 'wait:15' }
            'R' { $n = Read-Host 'New total budget in EUR'; if ($n -match '^\d+([.,]\d+)?$') { 'budget:' + ($n -replace ',', '.') } else { 'continue' } }
            default { 'leave' }
        }
    }
    $parse = { param($t)
        if ($t -match '^(?i)(continue|c)$') { return 'continue' }
        if ($t -match '^(?i)wait\s+(\d+)$') { return 'wait:' + $Matches[1] }
        if ($t -match '^(?i)budget\s+(\d+([.,]\d+)?)$') { return 'budget:' + ($Matches[1] -replace ',', '.') }
        if ($t -match '^(?i)(stop|leave)$') { return 'leave' }
        return $null }
    $script:AskCtx = @{ kind = 'pause'; stage = [string]$Rec.id; summary = $msg }
    return (Wait-AgOperator $State $msg $local $parse 'Reply: continue | wait <minutes> | budget <EUR> | stop')
}

function Invoke-AgStep($Cfg, $State, [string]$Stage, [string]$Kind, [string]$Body = '') {
    $rec = Get-AgStageRecord $State $Stage
    $retries = [int]$Cfg.transient_retries; if ($retries -lt 0) { $retries = 0 }
    while ($true) {
        if ([double]$State.max_total_eur -gt 0 -and (Get-AgSpentEur $Cfg $State) -ge [double]$State.max_total_eur) {
            $rec.status = 'paused'; $rec.pause_reason = 'totalcap'; Save-AgState $State
            $d = Read-AgPauseDecision $Cfg $State $rec 'totalcap' ''
            if ($d -like 'budget:*') { $State.max_total_eur = [double]$d.Substring(7); Save-AgState $State; continue }
            return 'paused'
        }
        $resume = ($Kind -notin @('start', 'restart')) -and [bool]$rec.session_id
        if (-not $resume) { $rec.session_id = [guid]::NewGuid().ToString(); $rec.session_total_usd = 0.0 }
        else { [void](Restore-AgSession $rec.session_id) }   # if it is gone anyway, Claude reports it and we restart from memory
        if ($Stage -eq 'U') {
            $script:UiPrevDir = [string]$rec.ui_dir; if (-not $script:UiPrevDir) { $script:UiPrevDir = '(none: first run)' }
            $script:UiDir = "screens/run-$([int]$rec.runs + 1)"
            $rec | Add-Member -NotePropertyName ui_dir -NotePropertyValue $script:UiDir -Force
        }
        [void](Update-AgRelevantContext $Body)
        $prompt = New-AgPrompt $State $Stage $Kind $Body
        Remove-Item -LiteralPath (Get-AgResultPath $Stage) -ErrorAction SilentlyContinue
        $rec.status = 'running'; $rec.runs = [int]$rec.runs + 1; Save-AgState $State
        Write-AgTitle "Stage $Stage - $($rec.name) ($Kind)"
        Send-AgNotify $State "Stage $Stage $($rec.name) started ($Kind)."
        $r = Invoke-AgClaude $Cfg $State $Stage $prompt $rec.session_id $resume
        $State.total_cost_usd = [double]$State.total_cost_usd + $r.Cost
        $rec.cost_usd = [double]$rec.cost_usd + $r.Cost
        if ($r.SessionTotal -gt 0) { $rec.session_total_usd = $r.SessionTotal }
        if ($r.SessionId) { $rec.session_id = $r.SessionId }
        Add-AgCostRow $State $Stage $r.Usage $r.Cost
        Save-AgSessionArchive $rec.session_id
        Save-AgState $State
        Write-Ag ("  Cost of this run: EUR {0:N2}; total EUR {1:N2} of {2:N0}" -f ($r.Cost * (Get-AgRate $Cfg)), (Get-AgSpentEur $Cfg $State), [double]$State.max_total_eur) DarkGray
        Test-AgBudgetWarnings $Cfg $State
        if (-not $r.Ok) {
            if ($r.Kind -eq 'nosession') { $Kind = 'restart'; continue }
            if ($r.Kind -eq 'transient' -and $retries -gt 0) { $retries--; Write-Ag '  Temporary problem; retrying in 1 minute.' Yellow; Start-Sleep -Seconds 60; $Kind = 'resume'; $Body = 'transient error'; continue }
            $rec.status = 'paused'; $rec.pause_reason = $r.Kind; Save-AgState $State
            $d = Read-AgPauseDecision $Cfg $State $rec $r.Kind ''
            if ($d -eq 'leave') { return 'paused' }
            if ($d -like 'wait:*') { Start-Sleep -Seconds ([int]$d.Substring(5) * 60) }
            if ($d -like 'budget:*') { $State.max_total_eur = [double]$d.Substring(7); Save-AgState $State }
            if ($r.Kind -eq 'auth') { [void](Request-AgApiKey $State.model -ForceNew) }
            $Kind = 'resume'; $Body = $r.Kind
            continue
        }
        $res = Read-AgStageResult $Stage
        if (-not $res) {
            $rec.status = 'paused'; $rec.pause_reason = 'noresult'; $rec.summary = ($r.Text -replace '\s+', ' ')
            if ($rec.summary.Length -gt 400) { $rec.summary = $rec.summary.Substring(0, 400) }
            Save-AgState $State
            return 'paused'
        }
        $rec.summary = [string]$res.summary
        $rec.questions = @($res.questions | Where-Object { $_ })
        switch ([string]$res.status) {
            'needs_input' { $rec.status = 'needs_input' }
            'blocked'     { $rec.status = 'paused'; $rec.pause_reason = 'blocked' }
            default       { $rec.status = 'review'; $rec.pause_reason = '' }
        }
        Save-AgState $State
        Send-AgNotify $State "Stage $Stage $($rec.name): $($rec.status). $($rec.summary)"
        return $rec.status
    }
}

function Test-AgBudgetWarnings($Cfg, $State) {
    $cap = [double]$State.max_total_eur
    if ($cap -le 0) { return }
    $pct = 100 * (Get-AgSpentEur $Cfg $State) / $cap
    foreach ($t in 50, 80) {
        if ($pct -ge $t -and [int]$State.budget_warned -lt $t) {
            $State.budget_warned = $t; Save-AgState $State
            Send-AgNotify $State ("Budget {0}% used: EUR {1:N2} of EUR {2:N0}." -f [int]$pct, (Get-AgSpentEur $Cfg $State), $cap)
        }
    }
}

function Test-AgAutoApprove([string]$Stage) {
    $task = Get-AgTask
    if ($script:Headless -or $task.mode -eq 'headless' -or $task.approve -eq 'none') { return $true }
    if ($Stage -eq 'M') { return $true }
    if ($task.approve -eq 'plan-and-delivery') { return ($Stage -in @('B', 'V')) }
    return $false
}

function Add-AgDecision([string]$Text) {
    $p = Join-Path $script:Root 'memory\decisions.md'
    if (-not (Test-Path -LiteralPath $p)) { Write-AgFile $p "# Decisions`n`n" }
    Add-Content -LiteralPath $p -Value "- $(Get-AgUtc) $Text" -Encoding UTF8
}

# Drives one stage record until it is approved, paused or stopped.
function Invoke-AgDrive($Cfg, $State, [string]$Stage) {
    $rec = Get-AgStageRecord $State $Stage
    while ($true) {
        switch ([string]$rec.status) {
            'approved' { return 'approved' }
            'not_started' { [void](Invoke-AgStep $Cfg $State $Stage 'start') }
            'running' { $rec.status = 'paused'; $rec.pause_reason = 'interrupted'; Save-AgState $State }
            'paused' {
                if ($rec.pause_reason -eq 'noresult') {
                    # The result may exist after all (e.g. it was unreadable before): use it instead of re-running.
                    $late = Read-AgStageResult $Stage
                    if ($late -and $late.status) {
                        Write-Ag "Stage $Stage has a readable result file: continuing without re-running it." Green
                        $rec.summary = [string]$late.summary; $rec.questions = @($late.questions | Where-Object { $_ })
                        switch ([string]$late.status) { 'needs_input' { $rec.status = 'needs_input' } 'blocked' { $rec.status = 'paused'; $rec.pause_reason = 'blocked' } default { $rec.status = 'review'; $rec.pause_reason = '' } }
                        Save-AgState $State
                        continue
                    }
                }
                if ($rec.pause_reason -in @('noresult', 'blocked', 'interrupted')) {
                    Write-Ag "Stage $Stage is paused: $($script:PauseText[[string]$rec.pause_reason]) $($rec.summary)" Yellow
                    if ($script:Headless) { return 'paused' }
                    $local = { $a = Read-AgChoice '[C] continue the stage  [F] give instructions  [L] leave paused' @('C', 'F', 'L') 'C'
                        if ($a -eq 'F') { 'feedback:' + (Read-AgMultiline 'Instructions for the agent:') } elseif ($a -eq 'C') { 'continue' } else { 'leave' } }
                    $parse = { param($t) if ($t -match '^(?i)continue$') { 'continue' } elseif ($t -match '^(?i)stop$') { 'leave' } elseif ($t -match '^(?i)feedback\s+(.+)$') { 'feedback:' + $Matches[1] } else { $null } }
                    $script:AskCtx = @{ kind = 'stage-paused'; stage = $Stage; summary = [string]$rec.summary }
                    $d = Wait-AgOperator $State "Stage $Stage paused: $($rec.summary)" $local $parse 'Reply: continue | feedback <instructions> | stop'
                    if ($d -eq 'leave') { return 'paused' }
                    if ($d -like 'feedback:*') { Add-AgDecision "Stage $Stage instructions: $($d.Substring(9))"; [void](Invoke-AgStep $Cfg $State $Stage 'feedback' $d.Substring(9)) }
                    else { [void](Invoke-AgStep $Cfg $State $Stage 'resume' ([string]$rec.pause_reason)) }
                } else {
                    $d = Read-AgPauseDecision $Cfg $State $rec ([string]$rec.pause_reason) ''
                    if ($d -eq 'leave') { return 'paused' }
                    if ($d -like 'wait:*') { Start-Sleep -Seconds ([int]$d.Substring(5) * 60) }
                    if ($d -like 'budget:*') { $State.max_total_eur = [double]$d.Substring(7); Save-AgState $State }
                    [void](Invoke-AgStep $Cfg $State $Stage 'resume' ([string]$rec.pause_reason))
                }
            }
            'needs_input' {
                $qs = @($rec.questions); $i = 0
                $qText = ($qs | ForEach-Object { $i++; "Q$i. $_" }) -join "`n"
                Write-AgTitle "Stage $Stage has questions"
                Write-Ag $rec.summary White
                Write-Ag $qText White
                if ($script:Headless) {
                    $ans = 'Headless run: no operator is available. Make reasonable assumptions, record them as ASSUMED in memory\decisions.md, and finish the stage.'
                } else {
                    $local = { Read-AgMultiline 'Your answers (refer to Q1, Q2, ...):' }
                    $parse = { param($t) if ($t -match '^(?i)stop$') { return '::stop' }; if ($t -match '^(?i)(Q\d|answer\s)') { return ($t -replace '^(?i)answer\s+', '') }; return $null }
                    $script:AskCtx = @{ kind = 'questions'; stage = $Stage; questions = @($qs); summary = [string]$rec.summary }
                    $ans = Wait-AgOperator $State "Stage $Stage $($rec.name) has questions:`n$qText" $local $parse 'Reply: Q1 <answer> (new line) Q2 <answer> | answer <text> | stop'
                    if (-not $ans -or $ans -eq '::stop') { return 'stopped' }
                }
                Add-AgDecision "Stage $Stage answers:`n$ans"
                [void](Invoke-AgStep $Cfg $State $Stage 'answers' $ans)
            }
            'review' {
                if ($Stage -eq 'U') {
                    $d = Read-AgUiDecision $Cfg $State $rec
                    if ($d -eq 'approve') { $rec.status = 'approved'; Save-AgState $State; Complete-AgUiApproval $State $rec; continue }
                    if ($d -eq 'stop' -or -not $d) { return 'stopped' }
                    Add-AgDecision "UI review feedback: $($d.Substring(9))"
                    [void](Invoke-AgStep $Cfg $State $Stage 'feedback' $d.Substring(9))
                    continue
                }
                if ($Stage -in @('V', 'G') -and -not (Test-AgWrapperPresent)) {
                    $tries = 0; if ($rec.PSObject.Properties['wrapper_fixes']) { $tries = [int]$rec.wrapper_fixes }
                    if ($tries -lt 2) {
                        $rec | Add-Member -NotePropertyName wrapper_fixes -NotePropertyValue ($tries + 1) -Force; Save-AgState $State
                        Write-Ag 'START.ps1 is missing in the task folder: sending the agent back to build the application wrapper.' Yellow
                        [void](Invoke-AgStep $Cfg $State $Stage 'feedback' ('START.ps1 is missing in the task root. The delivery must start with ONE command. ' + (Get-AgWrapperText) + ' Follow knowledge/general/application-wrapper.md, test it, then write the result file again.'))
                        continue
                    }
                    Write-Ag 'WARNING: START.ps1 is still missing after 2 attempts. Review carefully.' Red
                    Send-AgNotify $State 'WARNING: the delivery has no START.ps1 launcher after 2 attempts.'
                }
                if ($Stage -eq 'G') {
                    $d = Read-AgReleaseDecision $Cfg $State $rec
                    if ($d -eq 'approve') { $rec.status = 'approved'; Save-AgState $State; Add-AgDecision 'Release approved.'; Send-AgNotify $State 'Release approved.'; continue }
                    if ($d -eq 'stop' -or -not $d) { return 'stopped' }
                    Add-AgDecision "Release feedback: $($d.Substring(9))"
                    [void](Invoke-AgStep $Cfg $State $Stage 'feedback' $d.Substring(9))
                    continue
                }
                if (Test-AgAutoApprove $Stage) { $rec.status = 'approved'; Save-AgState $State; Write-Ag "Stage $Stage approved automatically ($($rec.summary))." Green; continue }
                Write-AgTitle "Review stage $Stage - $($rec.name)"
                Write-Ag $rec.summary White
                Write-Ag 'Check the files (task\, workspace\, memory\PLAN.md, DELIVERY.md) before you approve.' Gray
                $local = { $a = Read-AgChoice '[A] approve  [F] feedback (agent revises)  [S] stop for now' @('A', 'F', 'S') 'A'
                    if ($a -eq 'A') { 'approve' } elseif ($a -eq 'F') { 'feedback:' + (Read-AgMultiline 'What should change?') } else { 'stop' } }
                $parse = { param($t) if ($t -match '^(?i)approve$') { 'approve' } elseif ($t -match '^(?i)stop$') { 'stop' } elseif ($t -match '^(?i)feedback\s+(.+)$') { 'feedback:' + $Matches[1] } else { $null } }
                $script:AskCtx = @{ kind = 'review'; stage = $Stage; summary = [string]$rec.summary }
                $d = Wait-AgOperator $State "Stage $Stage $($rec.name) is ready for review: $($rec.summary)" $local $parse 'Reply: approve | feedback <what to change> | stop'
                if ($d -eq 'approve') { $rec.status = 'approved'; Save-AgState $State; Add-AgDecision "Stage $Stage approved."; Send-AgNotify $State "Stage $Stage approved."; continue }
                if ($d -eq 'stop' -or -not $d) { return 'stopped' }
                $fb = $d.Substring(9)
                if (-not $fb) { return 'stopped' }
                Add-AgDecision "Stage $Stage feedback: $fb"
                [void](Invoke-AgStep $Cfg $State $Stage 'feedback' $fb)
            }
            default { return [string]$rec.status }
        }
    }
}

function Invoke-AgPipeline($Cfg, $State, [string]$Through = 'V') {
    $order = @($script:Stages | ForEach-Object { $_.Id })
    $last = [array]::IndexOf($order, $Through); if ($last -lt 0) { $last = $order.Count - 1 }
    foreach ($st in $script:Stages) { if (-not (Get-AgStageRecord $State $st.Id)) { $State.stages = @($State.stages) + @(New-AgStageRecord $st.Id $st.Name); Save-AgState $State } }   # older state files
    for ($i = 0; $i -le $last; $i++) {
        if ($order[$i] -eq 'U') {
            $u = Get-AgStageRecord $State 'U'
            if ($u.status -eq 'not_started' -and -not (Test-AgUiEnabled)) {
                $u.status = 'approved'; $u.summary = 'skipped: no web UI (task.json ui_review)'; Save-AgState $State
                continue
            }
        }
        $r = Invoke-AgDrive $Cfg $State $order[$i]
        if ($r -ne 'approved') { return $r }
    }
    if ($Through -ne $order[-1] -or $script:Headless) {
        Send-AgNotify $State "Task finished through stage $Through. Spent EUR $(Get-AgSpentEur $Cfg $State)."
        return 'done'
    }
    if ($State.PSObject.Properties['closed'] -and $State.closed) { Write-Ag "Task was closed at $($State.closed). Use .\AGENT.ps1 -Hold to reopen it." Cyan; return 'closed' }
    return (Invoke-AgHold $Cfg $State)
}

# ---------------------------------------------------------------- defect / enhancement rounds and lessons
function Get-AgOpenItems([string]$Kind) {
    $dir = Join-Path $script:Root $script:RoundKinds[$Kind].Folder
    if (-not (Test-Path -LiteralPath $dir)) { return @() }
    return @(Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Name -notlike '_*' -and $_.Name -ne 'README.md' })
}

function New-AgRequestFile([string]$Kind, [string]$Text) {
    $prefix = 'FB'; if ($Kind -eq 'E') { $prefix = 'CR' }
    $p = Join-Path (Join-Path $script:Root $script:RoundKinds[$Kind].Folder) ("$prefix-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.md')
    Write-AgFile $p "# $prefix quick request`n`nReported: $(Get-AgUtc) by $env:USERNAME`n`n$Text`n"
    return $p
}

function Set-AgLessonStatus([string]$Round, [string]$Status) {
    $n = 0
    $dir = Join-Path $script:Root 'memory\lessons'
    if (-not (Test-Path -LiteralPath $dir)) { return 0 }
    foreach ($f in (Get-ChildItem -LiteralPath $dir -File -Filter 'LL-*.md')) {
        $t = Read-AgText $f.FullName
        $fm = ConvertFrom-AgFrontMatter $t
        if ([string]$fm.Meta['source_round'] -ne $Round -or [string]$fm.Meta['status'] -eq $Status) { continue }
        $t = [regex]::Replace($t, '(?m)^status\s*:.*$', "status: $Status", 1)
        if ($t -notmatch '(?m)^approved_by\s*:' -and $Status -eq 'approved') { $t = [regex]::Replace($t, '(?m)^status\s*:.*$', "status: $Status`napproved_by: $env:USERNAME $(Get-AgUtc)", 1) }
        Write-AgFile $f.FullName $t
        $n++
    }
    return $n
}

function Invoke-AgRound($Cfg, $State, [string]$Kind, [string]$Request = '') {
    $info = $script:RoundKinds[$Kind]
    if ($Request) { [void](New-AgRequestFile $Kind $Request) }
    $items = @(Get-AgOpenItems $Kind)
    $open = @($State.stages | Where-Object { $_.id -like "$Kind*" -and $_.id.Length -gt 1 -and $_.status -ne 'approved' })[0]
    if (-not $open) {
        if (-not $items.Count) { Write-Ag "Nothing to do: put files in $($info.Folder)\ or use -Request / -Feedback." Yellow; return 'nothing' }
        $n = [int]$State.rounds.$Kind + 1; $State.rounds.$Kind = $n
        $id = "$Kind$n"
        $rdir = Join-Path $script:Root ".agent\rounds\$id"
        New-Item -ItemType Directory -Path $rdir -Force | Out-Null
        foreach ($f in $items) { Copy-Item -LiteralPath $f.FullName -Destination $rdir -Force }
        $open = New-AgStageRecord $id "$($info.Name) $n"
        $State.stages = @($State.stages) + @($open)
        Save-AgState $State
        Write-Ag "Round $id with $($items.Count) item(s): $(($items | ForEach-Object { $_.Name }) -join ', ')" Cyan
    }
    $r = Invoke-AgDrive $Cfg $State $open.id
    if ($r -ne 'approved') { return $r }
    # Approved: archive the inputs, write the report, approve the lessons, teach the template.
    $done = Join-Path (Join-Path $script:Root $info.Folder) ("$($info.Done)\round-$($open.id.Substring(1))")
    New-Item -ItemType Directory -Path $done -Force | Out-Null
    $copied = @(Get-ChildItem -LiteralPath (Join-Path $script:Root ".agent\rounds\$($open.id)") -File | ForEach-Object { $_.Name })
    foreach ($f in (Get-AgOpenItems $Kind)) { if ($copied -contains $f.Name) { Move-Item -LiteralPath $f.FullName -Destination $done -Force } }
    $res = Read-AgStageResult $open.id
    $rep = "# $($info.Name) $($open.id.Substring(1)) report`n`nApproved: $(Get-AgUtc)`n`n$($open.summary)`n`n| Item | Status | Summary |`n|---|---|---|`n"
    foreach ($it in @($res.items)) { $rep += "| $($it.id) | $($it.status) | $($it.summary) |`n" }
    Write-AgFile (Join-Path (Join-Path $script:Root $info.Folder) "_report-round-$($open.id.Substring(1)).md") $rep
    $nl = Set-AgLessonStatus $open.id 'approved'
    Write-Ag "Round $($open.id) approved. $nl lesson(s) approved for the template." Green
    if ($nl -gt 0) { [void](Start-AgLearn) }
    if ((Test-AgUiEnabled) -and (Get-AgStageRecord $State 'U')) {
        Write-Ag 'The app changed: re-running the UI test so you can review the new screens.' Cyan
        $u = Invoke-AgUiReview $Cfg $State
        if ($u -ne 'approved') { return "approved (UI review $u)" }
    }
    $g = Get-AgStageRecord $State 'G'
    if ($g -and $g.status -eq 'approved') {
        Write-Ag 'Updating the user guide and repeating the final acceptance test.' Cyan
        $gr = Invoke-AgGuideRefresh $Cfg $State
        if ($gr -ne 'approved') { return "approved (guide $gr)" }
    }
    return 'approved'
}

function Invoke-AgMemoryRefresh($Cfg, $State) {
    $rec = Get-AgStageRecord $State 'M'
    if (-not $rec) { $rec = New-AgStageRecord 'M' 'Memory refresh'; $State.stages = @($State.stages) + @($rec) }
    $rec.status = 'not_started'; $rec.session_id = ''; Save-AgState $State
    return (Invoke-AgDrive $Cfg $State 'M')
}

# Teaches the template in the background: the hub's Learn.ps1 harvests approved lessons,
# runs the benchmark and commits only when the score does not drop.
function Get-AgHub {
    $p = Join-Path $script:Root '.agent\hub.json'
    if (-not (Test-Path -LiteralPath $p)) { return $null }
    return (Get-Content -LiteralPath $p -Raw | ConvertFrom-Json)
}
function Start-AgLearn([switch]$Wait) {
    $task = Get-AgTask
    if (-not $task.learn_to_template) { Write-Ag 'learn_to_template is false: lessons stay in this task only.' DarkGray; return $false }
    $hub = Get-AgHub
    if (-not $hub -or -not $hub.hub) { Write-Ag 'No template hub registered (.agent\hub.json); lessons stay local.' Yellow; return $false }
    $learn = Join-Path $hub.hub 'Learn.ps1'
    if (-not (Test-Path -LiteralPath $learn)) { Write-Ag "Learn.ps1 not found in $($hub.hub)." Yellow; return $false }
    if ($Wait) {
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $learn -Project $script:Root | Out-Host
        return ($LASTEXITCODE -eq 0)
    }
    $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$learn`"", '-Project', "`"$($script:Root)`"", '-Quiet')
    Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -WindowStyle Hidden | Out-Null
    Write-Ag "Template learning started in the background (log: $($hub.hub)\.hub\learn.log)." Cyan
    return $true
}

# ---------------------------------------------------------------- UI test and review (screenshots to LINE)
# Stage U: the agent drives the finished app headless (Playwright), saves one screenshot per
# page/flow in screens\run-N\ with a manifest.json; the engine sends them to LINE as images and
# waits for "approve" or design feedback ("2 make the header blue"), re-running until approved.
function Test-AgUiEnabled {
    $t = Get-AgTask
    switch ([string]$t.ui_review) {
        'always' { return $true }
        'never'  { return $false }
        default {
            if ([string]$t.domain -eq 'webapp') { return $true }
            $p = Read-AgStageResult 'P'
            return [bool]($p -and $p.PSObject.Properties['web_ui'] -and $p.web_ui -eq $true)
        }
    }
}

function Get-AgUiShots($Rec) {
    if (-not $Rec.PSObject.Properties['ui_dir'] -or -not $Rec.ui_dir) { return @() }
    $dir = Join-Path $script:Root (([string]$Rec.ui_dir) -replace '/', '\')
    if (-not (Test-Path -LiteralPath $dir)) { return @() }
    $out = @()
    $m = Join-Path $dir 'manifest.json'
    if (Test-Path -LiteralPath $m) {
        $arr = Get-Content -LiteralPath $m -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($e in @($arr)) {
            $f = Join-Path $dir (([string]$e.file) -replace '/', '\')
            if (Test-Path -LiteralPath $f) { $out += [pscustomobject]@{ Path = $f; Title = [string]$e.title; Url = [string]$e.url; Notes = [string]$e.notes } }
        }
    }
    if (-not $out.Count) {
        foreach ($f in (Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Extension -in @('.png', '.jpg', '.jpeg') } | Sort-Object Name)) {
            $out += [pscustomobject]@{ Path = $f.FullName; Title = $f.BaseName; Url = ''; Notes = '' }
        }
    }
    $max = [int](Get-AgTask).ui_max_screens; if ($max -le 0) { $max = 10 }
    return @($out | Select-Object -First $max)
}

# LINE limits: original <= 10 MB, preview <= 1 MB. Returns the original path when small enough,
# otherwise a scaled JPEG in %TEMP%.
function ConvertTo-AgLineImage([string]$Path, [long]$MaxBytes, [int]$MaxWidth) {
    if ((Get-Item -LiteralPath $Path).Length -le $MaxBytes) { return $Path }
    Add-Type -AssemblyName System.Drawing
    $src = [Drawing.Image]::FromFile($Path)
    try {
        $codec = [Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
        $w = [math]::Min($MaxWidth, $src.Width); $q = 85
        while ($true) {
            $h = [math]::Max(1, [int]($src.Height * $w / $src.Width))
            $bmp = New-Object Drawing.Bitmap $w, $h
            $g = [Drawing.Graphics]::FromImage($bmp); $g.InterpolationMode = 'HighQualityBicubic'; $g.DrawImage($src, 0, 0, $w, $h); $g.Dispose()
            $ep = New-Object Drawing.Imaging.EncoderParameters 1
            $ep.Param[0] = New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality), ([long]$q)
            $out = Join-Path ([IO.Path]::GetTempPath()) ('aiagent-line-' + [guid]::NewGuid().ToString('N').Substring(0, 12) + '.jpg')
            $bmp.Save($out, $codec, $ep); $bmp.Dispose()
            if ((Get-Item -LiteralPath $out).Length -le $MaxBytes -or $w -le 120) { return $out }
            Remove-Item -LiteralPath $out -Force
            $w = [int]($w * 0.75); $q = [math]::Max(40, $q - 10)
        }
    } finally { $src.Dispose() }
}

function Invoke-AgRelayUpload([string]$Path) {
    $s = Get-AgNotifySettings
    $type = 'image/png'; if ($Path -match '\.jpe?g$') { $type = 'image/jpeg' }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $r = Invoke-RestMethod -Uri ($s.relay.TrimEnd('/') + '/upload') -Method Post -Headers @{ Authorization = "Bearer $($s.relay_token)" } -InFile $Path -ContentType $type -TimeoutSec 60 -UseBasicParsing
    if (-not $r -or -not $r.url -or [string]$r.url -notmatch '^https://') { throw 'the relay did not return an https image URL' }
    return [string]$r.url
}

$script:RelayUpgradeText = 'IMAGES NOT SENT: your LINE relay Worker is the old version (no /upload route). Cloudflare > Workers > your relay Worker > Edit code > paste AgentTemplate\line-relay\worker.js > Deploy. Then run .\AGENT.ps1 -TestLine.'
$script:RelayImages = $null
# Does the relay Worker accept screenshots? $true (new Worker), $false (old Worker: 404), $null (unknown/offline).
function Test-AgRelayImages([switch]$Fresh) {
    if ($script:RelayImages -ne $null -and -not $Fresh) { return $script:RelayImages }
    $s = Get-AgNotifySettings
    if (-not $s -or -not $s.relay -or -not $s.relay_token) { return $null }
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri ($s.relay.TrimEnd('/') + '/upload') -Method Post -Headers @{ Authorization = "Bearer $($s.relay_token)" } -ContentType 'image/png' -Body ([byte[]]@(0)) -TimeoutSec 20 -UseBasicParsing | Out-Null
        $script:RelayImages = $true      # a 1-byte "image" is accepted (expires in 2 days)
    } catch {
        $code = 0; try { $code = [int]$_.Exception.Response.StatusCode } catch { }
        if ($code -eq 404) { $script:RelayImages = $false }
        elseif ($code -in @(413, 415)) { $script:RelayImages = $true }
        else { return $null }
    }
    return $script:RelayImages
}

# Draws a small PNG, uploads it through the relay and pushes it: proves the whole image path.
function Send-AgTestImage {
    $p = Join-Path ([IO.Path]::GetTempPath()) ('aiagent-test-image-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.png')
    try {
        Add-Type -AssemblyName System.Drawing
        $bmp = New-Object Drawing.Bitmap 640, 360; $g = [Drawing.Graphics]::FromImage($bmp)
        $g.Clear([Drawing.Color]::FromArgb(0, 153, 153)); $g.TextRenderingHint = 'AntiAlias'
        $g.DrawString('AIAgent image test', (New-Object Drawing.Font 'Segoe UI', 30, ([Drawing.FontStyle]::Bold)), [Drawing.Brushes]::White, 40, 110)
        $g.DrawString("UI review screenshots will look like this.`n$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')", (New-Object Drawing.Font 'Segoe UI', 14), [Drawing.Brushes]::White, 44, 190)
        $g.Dispose(); $bmp.Save($p, [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
        $u = Invoke-AgRelayUpload $p
        Invoke-AgLinePush @(@{ type = 'text'; text = '[AGENT] Image test: the next message is a picture sent through your relay.' }, @{ type = 'image'; originalContentUrl = $u; previewImageUrl = $u })
        return $true
    } catch { Write-AgNotifyError "test image: $($_.Exception.Message)"; return $false }
    finally { Remove-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue }
}

# Sends the latest UI test screenshots to LINE again (no tokens).
function Send-AgLatestScreens($State) {
    $rec = Get-AgStageRecord $State 'U'
    if (-not $rec) { $rec = New-AgStageRecord 'U' 'UI test and review'; $State.stages = @($State.stages) + @($rec) }
    if (-not $rec.PSObject.Properties['ui_dir'] -or -not $rec.ui_dir) {
        $last = Get-ChildItem -LiteralPath (Join-Path $script:Root 'screens') -Directory -Filter 'run-*' -ErrorAction SilentlyContinue | Sort-Object { [int]($_.Name -replace '\D', '') } | Select-Object -Last 1
        if (-not $last) { Write-Ag 'No screenshots yet: run .\AGENT.ps1 -UiReview first.' Yellow; return 'none' }
        $rec | Add-Member -NotePropertyName ui_dir -NotePropertyValue ('screens/' + $last.Name) -Force
    }
    $shots = @(Get-AgUiShots $rec)
    if (-not $shots.Count) { Write-Ag "No screenshots in $($rec.ui_dir)." Yellow; return 'none' }
    if (-not (Test-AgRemoteEnabled)) { Write-Ag 'LINE is not set up: run .\AGENT.ps1 -SetupLine first.' Yellow; return 'none' }
    $script:RelayImages = $null
    $r = Send-AgUiScreens $State $rec $shots
    switch ($r) {
        'images' { Write-Ag "Sent the test result and $($shots.Count) screenshot(s) of $($rec.ui_dir) to LINE." Green }
        'text'   { Write-Ag 'Only text was sent (images could not be uploaded; see the message above).' Yellow }
        default  { Write-Ag "Nothing was sent; see $(Join-Path $script:DataDir 'notify-errors.log')." Red }
    }
    return $r
}

# Sends the screenshot list + images to LINE. Returns 'images', 'text' or 'none'.
function Send-AgUiScreens($State, $Rec, [object[]]$Shots, [string]$Kind = 'ui') {
    $s = Get-AgNotifySettings
    if (-not $s -or $s.provider -notin @('line', 'line2')) { return 'none' }
    # 1) The test result always arrives first, as its own message.
    $sum = "[AGENT $($State.task)] UI TEST RESULT (run $($Rec.runs), $(@($Shots).Count) screenshots)`n`n$($Rec.summary)"
    if ($Kind -eq 'release') { $sum = "[AGENT $($State.task)] FINAL RELEASE`n`n" + (Get-AgDeliveryMessage $State) }
    if ($sum.Length -gt 4900) { $sum = $sum.Substring(0, 4900) + ' ...' }
    try { Invoke-AgLinePush @(@{ type = 'text'; text = $sum }) } catch { Write-AgNotifyError "push: $($_.Exception.Message)" }
    # 2) Then the numbered list with the images.
    $i = 0
    $list = (@($Shots) | ForEach-Object { $i++; "$i. $($_.Title)" }) -join "`n"
    $head = "Screenshots of run $($Rec.runs):`n$list"
    if ($Kind -eq 'release') { $head = "Final screenshots (taken while following the user guide):`n$list" }
    $imgs = @(); $temp = @()
    $relayOk = Test-AgRelayImages
    if (@($Shots).Count -and $relayOk -eq $false) {
        $head += "`n`n" + $script:RelayUpgradeText + "`nFiles on the PC: $($Rec.ui_dir)"
        Write-Ag ('  ' + $script:RelayUpgradeText) Red
    } elseif (@($Shots).Count -and $s.relay -and $s.relay_token) {
        try {
            foreach ($sh in $Shots) {
                $orig = ConvertTo-AgLineImage $sh.Path 10000000 2000
                $prev = ConvertTo-AgLineImage $sh.Path 1000000 800
                foreach ($x in @($orig, $prev)) { if ($x -ne $sh.Path) { $temp += $x } }
                $u1 = Invoke-AgRelayUpload $orig
                $u2 = $u1; if ($prev -ne $orig) { $u2 = Invoke-AgRelayUpload $prev }
                $imgs += , @{ type = 'image'; originalContentUrl = $u1; previewImageUrl = $u2 }
            }
        } catch {
            Write-AgNotifyError "image upload: $($_.Exception.Message)"
            $imgs = @()
            $head += "`n`n(Images could not be uploaded: $($_.Exception.Message). Paste the new line-relay\worker.js into Cloudflare, see docs\LINE-Setup.md. Files on the PC: $($Rec.ui_dir))"
        } finally { foreach ($x in $temp) { Remove-Item -LiteralPath $x -Force -ErrorAction SilentlyContinue } }
    } elseif (@($Shots).Count) { $head += "`n`n(No relay configured, so images are not sent. Files on the PC: $($Rec.ui_dir))" }
    if ($head.Length -gt 4900) { $head = $head.Substring(0, 4900) + ' ...' }
    try {
        Invoke-AgLinePush (@(@{ type = 'text'; text = $head }) + @($imgs | Select-Object -First 4))
        for ($k = 4; $k -lt $imgs.Count; $k += 5) { Invoke-AgLinePush @($imgs[$k..([math]::Min($k + 4, $imgs.Count - 1))]) }
    } catch { Write-AgNotifyError "push: $($_.Exception.Message)"; return 'none' }
    if ($imgs.Count) { return 'images' }
    return 'text'
}

# "approve" | "stop" | "feedback <text>" | lines like "2 make the header blue" (screenshot numbers).
function ConvertFrom-AgUiReply([string]$Text, [string[]]$Titles) {
    $t = $Text.Trim()
    if ($t -match '^(?i)(approve|approved|ok)$') { return 'approve' }
    if ($t -match '^(?i)stop$') { return 'stop' }
    if ($t -match '^(?is)feedback\s+(.+)$') { return 'feedback:' + $Matches[1].Trim() }
    $items = @()
    foreach ($l in ($t -split '\r?\n')) {
        if ($l -match '^\s*#?(\d{1,2})\s*[\.:\)\-]?\s+(.+)$') {
            $n = [int]$Matches[1]; $what = $Matches[2].Trim()
            $title = '?'; if ($n -ge 1 -and $n -le @($Titles).Count) { $title = $Titles[$n - 1] }
            $items += "Screenshot $n ($title): $what"
        } elseif ($items.Count -and $l.Trim()) { $items[-1] += ' ' + $l.Trim() }
    }
    if ($items.Count) { return 'feedback:' + ($items -join "`n") }
    return $null
}

function Read-AgUiDecision($Cfg, $State, $Rec) {
    $res = Read-AgStageResult 'U'
    if ($res -and $res.PSObject.Properties['no_ui'] -and $res.no_ui -eq $true) { Write-Ag 'UI review skipped: the agent found no web UI.' DarkGray; return 'approve' }
    $shots = @(Get-AgUiShots $Rec)
    $titles = @($shots | ForEach-Object { $_.Title })
    Write-AgTitle "UI review - run $($Rec.runs): $($shots.Count) screenshot(s) in $($Rec.ui_dir)"
    Write-Ag $Rec.summary White
    $i = 0; foreach ($sh in $shots) { $i++; Write-Ag ("  {0,2}. {1}   {2}" -f $i, $sh.Title, $sh.Path) Gray }
    if (-not $shots.Count) { Write-Ag '  No screenshots were captured. Give feedback (e.g. how to start the app), or approve without screens.' Yellow }
    $sent = Send-AgUiScreens $State $Rec $shots
    if ($sent -eq 'images') { Write-Ag '  Screenshots sent to LINE.' Green }
    if ($script:Headless) { Write-Ag '  Headless: design accepted automatically; the screens stay in the folder for later review.' Yellow; return 'approve' }
    $local = {
        while ($true) {
            $a = Read-AgChoice '[A] approve the design  [F] feedback / adjust  [O] open the screenshots folder  [S] stop' @('A', 'F', 'O', 'S') 'A'
            if ($a -eq 'O') { if ($shots.Count) { try { Invoke-Item -LiteralPath (Split-Path $shots[0].Path) } catch { } }; continue }
            if ($a -eq 'A') { return 'approve' }
            if ($a -eq 'S') { return 'stop' }
            $fb = Read-AgMultiline 'What should change? Refer to screenshots by number, one per line, e.g. "2 make the header blue".'
            if (-not $fb) { continue }
            $c = ConvertFrom-AgUiReply $fb $titles
            if ($c -like 'feedback:*') { return $c }
            return 'feedback:' + $fb
        }
    }
    $parse = { param($t) ConvertFrom-AgUiReply $t $titles }
    $script:AskCtx = @{ kind = 'ui-review'; stage = 'U'; summary = [string]$Rec.summary; screens = @(Get-AgShotList $shots) }
    return (Wait-AgOperator $State "Review the $($shots.Count) screenshot(s) of UI test run $($Rec.runs)." $local $parse 'Reply: approve | <screenshot no.> <change> (one per line) | feedback <text> | stop')
}

function Complete-AgUiApproval($State, $Rec) {
    $shots = @(Get-AgUiShots $Rec)
    $md = "# Approved UI`n`nRun: $($Rec.ui_dir)`nApproved: $(Get-AgUtc) by $env:USERNAME`n`n$($Rec.summary)`n`n"
    $i = 0; foreach ($sh in $shots) { $i++; $md += "$i. $($sh.Title): $($sh.Path.Substring($script:Root.Length).TrimStart('\'))`n" }
    Write-AgFile (Join-Path $script:Root 'screens\APPROVED.md') $md
    Add-AgDecision "UI design approved ($($Rec.ui_dir))."
    Send-AgNotify $State "UI design approved ($($Rec.ui_dir))."
    $n = Set-AgLessonStatus 'U' 'approved'
    if ($n -gt 0) { Write-Ag "$n UI lesson(s) approved for the template." Green; [void](Start-AgLearn) }
}

# Re-run the UI test + review on demand (or after a defect/enhancement round).
function Invoke-AgUiReview($Cfg, $State) {
    $rec = Get-AgStageRecord $State 'U'
    if (-not $rec) { $rec = New-AgStageRecord 'U' 'UI test and review'; $State.stages = @($State.stages) + @($rec) }
    $rec.status = 'not_started'; $rec.session_id = ''; Save-AgState $State
    return (Invoke-AgDrive $Cfg $State 'U')
}

# ---------------------------------------------------------------- application wrapper and final release
function Get-AgWrapperText {
    switch ([string](Get-AgTask).app_wrapper) {
        'none' { return 'No launcher is required for this task (code/library only); still explain in the guide how to use it.' }
        'cli'  { return 'Deliver START.ps1 in the task root (first-time setup, start, -Check, -Stop) with a simple text menu to run the main function and show where the results are; no web UI.' }
        'web'  { return 'Deliver START.ps1 in the task root (first-time setup, start, -Check, -Stop) that opens a web UI in which the user runs the main function and sees the results.' }
        default { return 'Deliver START.ps1 in the task root (first-time setup, start everything, wait until healthy, open it; -Check self-test; -Stop). If the product has no user interface of its own (Altair process, model, script, pipeline), also build a small local web run panel that START.ps1 opens: choose the input, run, see progress and results, download the outputs.' }
    }
}
function Test-AgWrapperPresent {
    if ([string](Get-AgTask).app_wrapper -eq 'none') { return $true }
    return (Test-Path -LiteralPath (Join-Path $script:Root 'START.ps1'))
}

# Final release review: the result, how to start and the screenshots of the guide steps are sent
# automatically (PC + LINE); the operator approves or comments per screenshot.
function Read-AgReleaseDecision($Cfg, $State, $Rec) {
    $rel = [pscustomobject]@{ ui_dir = 'release/screens'; runs = $Rec.runs; summary = $Rec.summary }
    $shots = @(Get-AgUiShots $rel)
    $titles = @($shots | ForEach-Object { $_.Title })
    Write-AgTitle 'Final release: user guide + final acceptance test'
    Write-Ag (Get-AgDeliveryMessage $State) White
    $i = 0; foreach ($sh in $shots) { $i++; Write-Ag ("  {0,2}. {1}   {2}" -f $i, $sh.Title, $sh.Path) Gray }
    if (-not $shots.Count) { Write-Ag '  No release screenshots were captured (release\screens).' Yellow }
    if (Test-AgRemoteEnabled) {
        $sent = Send-AgUiScreens $State $rel $shots 'release'
        if ($sent -eq 'images') { Write-Ag '  Final result and screenshots sent to LINE.' Green }
    }
    if ($script:Headless) { return 'approve' }
    $local = {
        while ($true) {
            $a = Read-AgChoice '[A] approve the release  [F] feedback  [O] open the user guide  [S] stop' @('A', 'F', 'O', 'S') 'A'
            if ($a -eq 'O') { foreach ($g in @('USER-GUIDE.html', 'USER-GUIDE.md')) { $gp = Join-Path $script:Root $g; if (Test-Path -LiteralPath $gp) { try { Invoke-Item -LiteralPath $gp } catch { }; break } }; continue }
            if ($a -eq 'A') { return 'approve' }
            if ($a -eq 'S') { return 'stop' }
            $fb = Read-AgMultiline 'What should change? Refer to screenshots by number, e.g. "3 the count label is wrong".'
            if (-not $fb) { continue }
            $c = ConvertFrom-AgUiReply $fb $titles
            if ($c -like 'feedback:*') { return $c }
            return 'feedback:' + $fb
        }
    }
    $parse = { param($t) ConvertFrom-AgUiReply $t $titles }
    $script:AskCtx = @{ kind = 'release'; stage = 'G'; summary = (Get-AgDeliveryMessage $State); screens = @(Get-AgShotList $shots) }
    return (Wait-AgOperator $State 'Please review the final release (result, how to start and screenshots above).' $local $parse 'Reply: approve | <screenshot no.> <change> | feedback <text> | stop')
}
# ---------------------------------------------------------------- user guide, final acceptance and the open session
# Stage G writes USER-GUIDE.md and follows it as the final test. After delivery the session stays
# open (PC and LINE) until the operator replies "done"; fixes and changes run as rounds meanwhile.
function Get-AgDeliveryMessage($State) {
    $g = Read-AgStageResult 'G'
    $lines = @("Task '$($State.task)' is delivered.")
    if ($g -and $g.PSObject.Properties['final_test'] -and $g.final_test) {
        $ft = $g.final_test
        $verdict = 'PASS'; if ([int]$ft.failed -gt 0) { $verdict = 'FAIL' }
        $lines += ("Final acceptance test (following the user guide): {0}/{1} steps passed - {2}" -f [int]$ft.passed, [int]$ft.total, $verdict)
    }
    if ($g -and $g.summary) { $lines += [string]$g.summary }
    if ($g -and $g.PSObject.Properties['quick_start'] -and $g.quick_start) { $lines += ''; $lines += 'HOW TO START'; $lines += [string]$g.quick_start }
    $guide = 'USER-GUIDE.md'; if ($g -and $g.PSObject.Properties['guide'] -and $g.guide) { $guide = [string]$g.guide }
    $lines += ''
    $lines += "Documents on the PC: $guide (+ .html), release\FINAL-TEST.md, release\RELEASE-NOTES.md, DELIVERY.md"
    $lines += ("Spent EUR {0:N2} of {1:N0}." -f (Get-AgSpentEur $script:Cfg $State), [double]$State.max_total_eur)
    $text = $lines -join "`n"
    if ($text.Length -gt 4500) { $text = $text.Substring(0, 4500) + ' ...' }
    return $text
}

function ConvertFrom-AgHoldReply([string]$Text) {
    $t = $Text.Trim()
    if ($t -match '^(?i)(done|close|closed|finish|finished|complete)$') { return 'done' }
    if ($t -match '^(?i)stop$') { return 'stop' }
    if ($t -match '^(?i)(ui|screens?)$') { return 'ui' }
    if ($t -match '^(?i)guide$') { return 'guide' }
    if ($t -match '^(?is)(fix|bug|defect|feedback)\s+(.+)$') { return 'fix:' + $Matches[2].Trim() }
    if ($t -match '^(?is)(change|enhance|add|feature)\s+(.+)$') { return 'change:' + $Matches[2].Trim() }
    return $null
}

function Invoke-AgGuideRefresh($Cfg, $State) {
    $rec = Get-AgStageRecord $State 'G'
    if (-not $rec) { $rec = New-AgStageRecord 'G' 'User guide and final test'; $State.stages = @($State.stages) + @($rec) }
    $rec.status = 'not_started'; $rec.session_id = ''; Save-AgState $State
    return (Invoke-AgDrive $Cfg $State 'G')
}

# Keeps the task open after delivery until the operator says "done".
function Invoke-AgHold($Cfg, $State) {
    if ($State.PSObject.Properties['closed'] -and $State.closed) { $State.closed = ''; Save-AgState $State }
    while ($true) {
        $msg = "Task '$($State.task)' is released and stays open. Test it (.\START.ps1, USER-GUIDE.md) and reply when you are ready."
        Write-AgTitle 'Delivered - the task stays open until you say done'
        Write-Ag $msg White
        $local = {
            $a = Read-AgChoice '[D] done (close)  [F] fix a problem  [E] change request  [U] UI review again  [G] guide + final test again  [S] stop for now (stays open)' @('D', 'F', 'E', 'U', 'G', 'S')
            switch ($a) {
                'D' { 'done' }
                'F' { $x = Read-AgMultiline 'Describe the problem (steps, expected, actual, exact error):'; if ($x) { 'fix:' + $x } else { 'stop' } }
                'E' { $x = Read-AgMultiline 'Describe the change:'; if ($x) { 'change:' + $x } else { 'stop' } }
                'U' { 'ui' }
                'G' { 'guide' }
                default { 'stop' }
            }
        }
        $parse = { param($t) ConvertFrom-AgHoldReply $t }
        $script:AskCtx = @{ kind = 'hold'; stage = ''; summary = (Get-AgDeliveryMessage $State) }
        $d = Wait-AgOperator $State $msg $local $parse 'Reply: done | fix <problem> | change <request> | ui | guide | stop (keep open, answer later)'
        if (-not $d -or $d -eq 'stop') {
            Write-Ag 'The task stays open. Run .\AGENT.ps1 -Hold (or -Run) to continue waiting for your feedback.' Cyan
            return 'waiting'
        }
        if ($d -eq 'done') {
            $State | Add-Member -NotePropertyName closed -NotePropertyValue (Get-AgUtc) -Force
            Save-AgState $State
            Add-AgDecision 'Task closed by the operator (done).'
            Send-AgNotify $State "Task '$($State.task)' closed. Thank you. To reopen: .\AGENT.ps1 -Hold, -Feedback or -Enhance."
            Write-Ag 'Task closed.' Green
            return 'closed'
        }
        $r = $null
        if ($d -like 'fix:*') { Add-AgDecision "Fix requested: $($d.Substring(4))"; $r = Invoke-AgRound $Cfg $State 'D' $d.Substring(4) }
        elseif ($d -like 'change:*') { Add-AgDecision "Change requested: $($d.Substring(7))"; $r = Invoke-AgRound $Cfg $State 'E' $d.Substring(7) }
        elseif ($d -eq 'ui') { $r = Invoke-AgUiReview $Cfg $State }
        elseif ($d -eq 'guide') { $r = Invoke-AgGuideRefresh $Cfg $State }
        Write-Ag "Result: $r" Cyan
        if ($r -in @('paused', 'stopped')) { Send-AgNotify $State "The last step is $r. Reply in the PC window, or run .\AGENT.ps1 -Hold later." }
    }
}

# ---------------------------------------------------------------- status
function Show-AgStatus($Cfg, $State) {
    Write-AgTitle "Task $($State.task)"
    foreach ($s in $State.stages) {
        $c = 'Gray'; if ($s.status -eq 'approved') { $c = 'Green' } elseif ($s.status -in @('paused', 'needs_input', 'review')) { $c = 'Yellow' }
        $extra = ''; if ($s.status -eq 'paused' -and $s.pause_reason) { $extra = " ($($s.pause_reason))" }
        Write-Ag ("  {0,-3} {1,-28} {2,-12} EUR {3,6:N2}{4}" -f $s.id, $s.name, $s.status, ([double]$s.cost_usd * (Get-AgRate $Cfg)), $extra) $c
    }
    Write-Ag ("  Spent EUR {0:N2} of {1:N0}. Lessons available: {2}." -f (Get-AgSpentEur $Cfg $State), [double]$State.max_total_eur, @(Get-AgLessons).Count) Gray
}

# ---------------------------------------------------------------- LINE (two-way through the Cloudflare relay, same as ICX)
function Get-AgNotifySettings {
    if ($script:NotifySettings) { return $script:NotifySettings }
    if (-not (Test-Path -LiteralPath $script:NotifyFile)) { return $null }
    try { $script:NotifySettings = (ConvertFrom-AgSecure (Get-Content -LiteralPath $script:NotifyFile -Raw | ConvertTo-SecureString)) | ConvertFrom-Json } catch { return $null }
    return $script:NotifySettings
}
function Save-AgNotifySettings($Settings) {
    Write-AgFile $script:NotifyFile (ConvertTo-SecureString ($Settings | ConvertTo-Json -Compress) -AsPlainText -Force | ConvertFrom-SecureString)
    $script:NotifySettings = $Settings
}
function Write-AgNotifyError([string]$Text) { try { New-Item -ItemType Directory -Path $script:DataDir -Force | Out-Null; Add-Content -LiteralPath (Join-Path $script:DataDir 'notify-errors.log') -Value "$(Get-AgUtc) $Text" } catch { } }

function Write-AgEvent([string]$Text, [string]$Kind = 'info') {
    try {
        $line = (@{ t = (Get-AgUtc); kind = $Kind; text = $Text } | ConvertTo-Json -Compress) + "`n"
        $f = Join-Path $script:Root '.agent\events.jsonl'
        New-Item -ItemType Directory -Path (Split-Path $f) -Force | Out-Null
        [IO.File]::AppendAllText($f, $line, (New-Object Text.UTF8Encoding($false)))
    } catch { }
}

function Send-AgNotify($State, [string]$Text) {
    Write-AgEvent $Text
    $s = Get-AgNotifySettings
    if (-not $s -or $s.provider -notin @('line', 'line2')) { return }
    $name = ''; if ($State) { $name = " $($State.task)" }
    $msg = "[AGENT$name] $Text"
    if ($msg.Length -gt 4900) { $msg = $msg.Substring(0, 4900) + ' ...' }
    try { Invoke-AgLinePush @(@{ type = 'text'; text = $msg }) } catch { Write-AgNotifyError "push: $($_.Exception.Message)" }   # never stops the work
}

# One LINE push (max 5 messages; one push counts as one message toward the monthly quota).
function Invoke-AgLinePush([object[]]$Messages) {
    $s = Get-AgNotifySettings
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $body = [Text.Encoding]::UTF8.GetBytes((@{ to = $s.to; messages = @($Messages) } | ConvertTo-Json -Depth 6 -Compress))
    Invoke-WebRequest -Uri 'https://api.line.me/v2/bot/message/push' -Method Post -Headers @{ Authorization = "Bearer $($s.token)" } -Body $body -ContentType 'application/json; charset=utf-8' -TimeoutSec 20 -UseBasicParsing | Out-Null
}

function Test-AgRemoteEnabled { $s = Get-AgNotifySettings; return [bool]($s -and $s.provider -eq 'line2' -and $s.relay -and $s.to) }
function Get-AgEpochMs { return [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }

function Receive-AgRemote([long]$SinceMs, [switch]$AnySender) {
    $s = Get-AgNotifySettings
    if (-not $s -or -not $s.relay) { return @() }
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $r = Invoke-RestMethod -Uri ($s.relay.TrimEnd('/') + '/poll') -Headers @{ Authorization = "Bearer $($s.relay_token)" } -TimeoutSec 15 -UseBasicParsing
    } catch { Write-AgNotifyError "relay poll: $($_.Exception.Message)"; return @() }
    $out = @()
    foreach ($m in @($r)) {
        if (-not $m -or -not $m.PSObject.Properties['text']) { continue }
        if ([long]$m.at -lt $SinceMs) { continue }
        if (-not $AnySender -and [string]$m.from -ne ('line:' + $s.to)) { continue }   # only the registered user
        $out += $m
    }
    return $out
}

function Get-AgStatusLine($State) {
    if (-not $State) { return 'The agent is waiting for your reply.' }
    $cur = @($State.stages | Where-Object { $_.status -ne 'approved' })[0]
    $where = 'all stages approved'; if ($cur) { $where = "stage $($cur.id) $($cur.name): $($cur.status)" }
    $spent = 0.0; if ($script:Cfg) { $spent = Get-AgSpentEur $script:Cfg $State }
    return ("Status: {0}. Spent EUR {1:N2} of {2:N0}. Waiting for your reply." -f $where, $spent, [double]$State.max_total_eur)
}

# ---------------------------------------------------------------- web console channel
# The web console shows .agent\ask.json and answers through .agent\answer.json (same reply
# texts as LINE). The id makes sure an old answer never answers a new question.
function Write-AgAsk($State, [string]$Text, [string]$Hint, $Ctx) {
    $id = [guid]::NewGuid().ToString('N').Substring(0, 12)
    $ask = [ordered]@{ id = $id; created = (Get-AgUtc); task = $(if ($State) { [string]$State.task } else { '' })
        kind = 'text'; stage = ''; text = $Text; hint = $Hint; questions = @(); screens = @(); summary = ''; error = '' }
    if ($Ctx) { foreach ($k in @($Ctx.Keys)) { $ask[$k] = $Ctx[$k] } }
    $f = Join-Path $script:Root '.agent\ask.json'
    Remove-Item -LiteralPath (Join-Path $script:Root '.agent\answer.json') -ErrorAction SilentlyContinue
    Write-AgFile ($f + '.tmp') (ConvertTo-Json $ask -Depth 6)
    Move-Item -LiteralPath ($f + '.tmp') -Destination $f -Force
    return [pscustomobject]$ask
}
function Read-AgWebAnswer([string]$Id) {
    $f = Join-Path $script:Root '.agent\answer.json'
    if (-not (Test-Path -LiteralPath $f)) { return $null }
    $a = $null; try { $a = Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return $null }   # still being written
    Remove-Item -LiteralPath $f -ErrorAction SilentlyContinue
    if (-not $a -or [string]$a.id -ne $Id) { return $null }   # stale answer for an earlier question
    return [string]$a.text
}
function Set-AgAskError([string]$Message) {
    $f = Join-Path $script:Root '.agent\ask.json'
    try { $o = Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json; $o.error = $Message; Write-AgFile $f ($o | ConvertTo-Json -Depth 6) } catch { }
}
function Get-AgShotList($Shots) {
    return @(@($Shots) | ForEach-Object { [ordered]@{ path = ($_.Path.Substring($script:Root.Length).TrimStart('\') -replace '\\', '/'); title = $_.Title } })
}

# Waits for the PC keyboard, a LINE reply or the web console, whichever comes first.
function Wait-AgOperator($State, [string]$PhoneText, [scriptblock]$LocalRead, [scriptblock]$ParseRemote, [string]$Hint) {
    $ctx = $script:AskCtx; $script:AskCtx = $null
    $remote = Test-AgRemoteEnabled
    $web = [bool]$script:WebMode
    if (-not $remote -and -not $web) { return (& $LocalRead) }
    $ask = $null
    if ($web) { $ask = Write-AgAsk $State $PhoneText $Hint $ctx }
    try {
        $poll = 5
        if ($remote) { $s = Get-AgNotifySettings; if ($s.PSObject.Properties['poll_seconds'] -and [double]$s.poll_seconds -ge 2) { $poll = [double]$s.poll_seconds } }
        $since = (Get-AgEpochMs) - 15000
        Send-AgNotify $State "$PhoneText`n`n$Hint"
        $where = @(); if ($web) { $where += 'in the web console' } else { $where += 'here' }; if ($remote) { $where += 'in LINE' }
        Write-Ag "  Waiting for your answer $($where -join ' OR ') ($Hint)." DarkCyan
        $next = Get-Date
        while ($true) {
            if (-not $web) {
                $key = $false; try { $key = [Console]::KeyAvailable } catch { $key = $false }
                if ($key) { $r = & $LocalRead; Send-AgNotify $State 'Answered at the PC. Continuing.'; return $r }
            } else {
                $t = Read-AgWebAnswer $ask.id
                if ($null -ne $t) {
                    $t = $t.Trim()
                    $r = & $ParseRemote $t
                    if ($null -ne $r) {
                        $show = $t; if ($show.Length -gt 120) { $show = $show.Substring(0, 120) + '...' }
                        Write-Ag "  Answer received from the web console: $show" Green
                        if ($State) { Add-AgDecision "(via web) $show" }
                        Send-AgNotify $State 'Answered in the web console. Continuing.'
                        return $r
                    }
                    Set-AgAskError "Not understood: '$t'. $Hint"
                }
            }
            if (-not $remote) { Start-Sleep -Milliseconds 500; continue }
            if ((Get-Date) -ge $next) {
            $next = (Get-Date).AddSeconds($poll)
            foreach ($m in @(Receive-AgRemote $since)) {
                $t = ([string]$m.text).Trim()
                if ($t -match '^(?i)(status|\?)$') { Send-AgNotify $State (Get-AgStatusLine $State); continue }
                $r = & $ParseRemote $t
                if ($null -ne $r) {
                    $show = $t; if ($show.Length -gt 120) { $show = $show.Substring(0, 120) + '...' }
                    Write-Ag "  Answer received from LINE: $show" Green
                    Send-AgNotify $State 'Received. Continuing.'
                    if ($State) { Add-AgDecision "(via LINE) $show" }
                    return $r
                }
                Send-AgNotify $State "Not understood: '$t'. $Hint"
            }
        }
        Start-Sleep -Milliseconds 250
        }
    } finally {
        if ($web) { Remove-Item -LiteralPath (Join-Path $script:Root '.agent\ask.json') -ErrorAction SilentlyContinue }
    }
}

function Set-AgLine {
    Write-AgTitle 'LINE two-way setup (docs\LINE-Setup.md parts A-C first: LINE channel + Cloudflare relay)'
    if ((Test-Path -LiteralPath $script:IcxNotifyFile) -and (Read-AgYesNo 'MendixAppTemplate (ICX) LINE settings exist for this Windows user. Reuse the same bot and relay?' $true)) {
        try {
            $icx = (ConvertFrom-AgSecure (Get-Content -LiteralPath $script:IcxNotifyFile -Raw | ConvertTo-SecureString)) | ConvertFrom-Json
            if ($icx.provider -eq 'line2' -and $icx.relay -and $icx.to) {
                Save-AgNotifySettings $icx
                Write-Ag "  Imported. Saved (encrypted for this Windows user): $($script:NotifyFile)" Green
                Write-Ag '  Note: the relay hands each reply to ONE poller. Do not wait for LINE answers in ICX and AGENT at the same time.' Yellow
                Test-AgLine
                return
            }
            Write-Ag '  The ICX settings are not LINE two-way (provider line2). Continue with a manual setup.' Yellow
        } catch { Write-Ag "  Could not read the ICX settings: $($_.Exception.Message)" Yellow }
    }
    $token = ConvertFrom-AgSecure (Read-Host 'LINE channel access token (long-lived, hidden)' -AsSecureString)
    $relay = ([string](Read-Host 'Relay URL (e.g. https://agent-line.<your-subdomain>.workers.dev)')).Trim().TrimEnd('/')
    if ($relay -notmatch '^https://') { throw 'The relay URL must start with https://' }
    $rt = ConvertFrom-AgSecure (Read-Host 'Relay token = the RELAY_TOKEN secret in Cloudflare (hidden)' -AsSecureString)
    if ($rt.Length -lt 20) { throw 'The relay token must be at least 20 characters.' }
    $s = [pscustomobject]@{ provider = 'line2'; token = $token; relay = $relay; relay_token = $rt; to = ''; poll_seconds = 5 }
    $script:NotifySettings = $s
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-RestMethod -Uri "$relay/poll" -Headers @{ Authorization = "Bearer $rt" } -TimeoutSec 15 -UseBasicParsing | Out-Null
        Write-Ag '  Relay reachable and the token is accepted.' Green
    } catch { $script:NotifySettings = $null; throw "Relay check failed: $($_.Exception.Message). Check the URL, RELAY_TOKEN and the KV binding Q." }
    Write-Ag "`nOpen LINE and send  hello  to your bot (waiting up to 3 minutes)..." White
    $since = (Get-AgEpochMs) - 120000; $deadline = (Get-Date).AddMinutes(3); $from = $null
    while (-not $from -and (Get-Date) -lt $deadline) {
        foreach ($m in @(Receive-AgRemote $since -AnySender)) { if ([string]$m.from -like 'line:U*') { $from = ([string]$m.from).Substring(5); break } }
        if (-not $from) { Start-Sleep -Seconds 4 }
    }
    if (-not $from) { $script:NotifySettings = $null; throw 'No message arrived. Check: webhook URL ends with /line, "Use webhook" ON, bot added as friend.' }
    Write-Ag ("  Message from LINE user {0}...{1}. Only this user can answer the agent." -f $from.Substring(0, 5), $from.Substring($from.Length - 4)) Green
    $s.to = $from
    Save-AgNotifySettings $s
    Write-Ag "Saved (encrypted for this Windows user): $($script:NotifyFile)" Green
    Test-AgLine
}

function Remove-AgLine { if (Test-Path -LiteralPath $script:NotifyFile) { Remove-Item -LiteralPath $script:NotifyFile -Force }; $script:NotifySettings = $null; Write-Ag 'LINE turned off.' Green }

function Test-AgLine {
    if (-not (Test-AgRemoteEnabled)) { Write-Ag 'LINE two-way is not set up yet. Run .\AGENT.ps1 -SetupLine first.' Yellow; return $false }
    Write-AgTitle 'LINE round trip test (no AI tokens)'
    $r = Wait-AgOperator $null 'AGENT test: please reply to this message.' { Read-Host 'Type a reply here (or answer in LINE)' } { param($t) $t } 'Reply with any text, e.g.: hello agent'
    Write-Ag "Round trip OK. Reply: $r" Green
    Send-AgNotify $null "Round trip OK. Received: $r"
    $img = Test-AgRelayImages -Fresh
    if ($img -eq $true) {
        Write-Ag 'Relay Worker supports screenshots. Sending a test image to LINE...' Green
        if (Send-AgTestImage) { Write-Ag 'Test image sent: you should see it in LINE now (it can take a few seconds).' Green }
        else { Write-Ag "The test image could not be sent; see $(Join-Path $script:DataDir 'notify-errors.log')." Red }
    }
    elseif ($img -eq $false) { Write-Ag $script:RelayUpgradeText Red; Send-AgNotify $null $script:RelayUpgradeText }
    else { Write-Ag 'Could not check whether the relay supports screenshots (network?).' Yellow }
    return $true
}

# Zero-token rehearsal of the WHOLE operator experience with a stand-in agent and real LINE
# messages: questions -> plan review -> UI test result + real screenshot images -> design
# approval -> final release (guide + final test + how to start) -> open session until "done".
function Invoke-AgLineDemo($Cfg) {
    Write-AgTitle 'LINE + agent rehearsal (stand-in agent, NO tokens)'
    if (-not (Test-AgRemoteEnabled)) { Write-Ag 'LINE two-way is not set up: the rehearsal uses the keyboard only. Run -SetupLine for the phone test.' Yellow }
    Write-Ag 'In LINE you will: answer 2 questions (Q1 ... / Q2 ...), approve the plan, look at the screenshot images and approve, approve the release, then reply done.' White
    $savedRoot = $script:Root; $savedKey = $script:ApiKey
    $demo = Join-Path ([IO.Path]::GetTempPath()) 'aiagent-line-demo'
    if (Test-Path -LiteralPath $demo) { Remove-Item -LiteralPath $demo -Recurse -Force }
    New-Item -ItemType Directory -Path (Join-Path $demo '.agent') -Force | Out-Null
    Write-AgFile (Join-Path $demo 'task.json') (@{ task_name = 'LineDemo'; domain = 'webapp'; approve = 'plan-and-delivery'; max_euro = 1; web_research = $false; through = 'G'; ui_review = 'always'; ui_max_screens = 10; ui_viewports = 'desktop'; learn_to_template = $false } | ConvertTo-Json)
    $cmd = Join-Path $demo '.agent\fake-claude.cmd'
    Set-Content -LiteralPath $cmd -Value "@powershell -NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $script:ScriptDir 'tests\fake-claude.ps1')`" %*" -Encoding ASCII
    $c = $Cfg.PSObject.Copy(); $c.claude = $cmd; $c.transient_retries = 0
    # P asks, P done, B, V, U (two drawn screenshots), G (guide + final test); later rounds use 'ok'
    $savedLog = $env:AGENT_FAKE_LOG; $savedPlan = $env:AGENT_FAKE_PLAN
    $env:AGENT_FAKE_LOG = Join-Path $demo '.agent\fake.log'; $env:AGENT_FAKE_PLAN = 'needs,ok,ok,ok,ui,guide'
    $script:DemoMode = $true; $script:RelayImages = $null
    try {
        $script:Root = $demo
        $script:ApiKey = ConvertTo-SecureString 'sk-ant-test-demo-not-a-real-key' -AsPlainText -Force
        $state = New-AgState $c (Get-AgTask)
        $r = Invoke-AgPipeline $c $state 'G'
        $u = Get-AgStageRecord $state 'U'
        if ($r -eq 'closed') {
            Write-Ag "`nDEMO PASSED: questions, plan review, UI result + screenshots, release message and the open session all worked through LINE." Green
            Send-AgNotify $state 'DEMO PASSED: the full flow works through LINE (questions, screenshots, release, done).'
        } else { Write-Ag "Demo ended: $r (UI review runs: $($u.runs))" Yellow }
        return $r
    } finally {
        $script:Root = $savedRoot; $script:ApiKey = $savedKey; $script:DemoMode = $false
        $env:AGENT_FAKE_LOG = $savedLog; $env:AGENT_FAKE_PLAN = $savedPlan
    }
}

# ---------------------------------------------------------------- endpoint check
function Test-AgEndpoint($Cfg, [string]$Model) {
    Write-AgTitle "Endpoint test: $(Get-AgBaseUrl)  model $Model"
    [void](Request-AgApiKey $Model)
    $plain = ConvertFrom-AgSecure $script:ApiKey
    $body = [Text.Encoding]::UTF8.GetBytes((@{ model = $Model; max_tokens = 8; messages = @(@{ role = 'user'; content = 'Reply with OK.' }) } | ConvertTo-Json -Depth 5 -Compress))
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $r = Invoke-RestMethod -Uri "$(Get-AgBaseUrl)/v1/messages" -Method Post -Headers (Get-AgAuthHeaders $plain (Get-AgAuthMode)) -Body $body -ContentType 'application/json; charset=utf-8' -TimeoutSec 60
        Write-Ag ("  PASS: /v1/messages answered '{0}' (input {1}, output {2} tokens)." -f (@($r.content)[0].text), $r.usage.input_tokens, $r.usage.output_tokens) Green
        return $true
    } catch {
        Write-Ag "  FAILED (HTTP $(Get-AgHttpStatus $_)): $($_.Exception.Message)" Red
        Write-Ag '  Claude Code needs an Anthropic Messages API endpoint (/v1/messages). Check api_base_url / auth_header in script\config.local.json.' Yellow
        return $false
    } finally { $plain = $null }
}

# ---------------------------------------------------------------- interactive Claude in this folder
function Start-AgInteractive($Cfg, $State) {
    $claude = Resolve-AgExe $Cfg.claude
    if (-not $claude) { throw 'claude.exe not found.' }
    [void](Update-AgRelevantContext)
    $vars = @{}
    foreach ($e in (Get-AgChildEnv $Cfg $State).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    foreach ($e in (Get-AgLlmEnv $State).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    Push-Location $script:Root
    try { Invoke-AgWithEnv $vars { & $claude --model $State.model } } finally { Pop-Location; $vars.Clear() }
}

Export-ModuleMember -Function * -Variable Stages, RoundKinds
