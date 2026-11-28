# ICX - step-by-step Mendix generation with mxcli, the project toolkit and Claude Code.
# Windows PowerShell 5.1 compatible. No Python is needed by this module itself
# (the toolkit's own Bash scripts do need Python 3, which Setup.ps1 checks).

# (No StrictMode: stream-json events have optional fields.)

$script:IcxRoot   = Split-Path -Parent $PSScriptRoot
$script:ScriptDir = $PSScriptRoot
$script:ApiKey    = $null          # SecureString, this PowerShell session only
$script:KeyFile   = Join-Path $env:LOCALAPPDATA 'ICX\llm-key.dat'
$script:NotifyFile = Join-Path $env:LOCALAPPDATA 'ICX\notify.dat'
$script:PatFile   = Join-Path $env:LOCALAPPDATA 'ICX\mendix-pat.dat'   # Mendix Marketplace token (DPAPI)
$script:MendixPat = $null          # SecureString, loaded on demand
$script:Cfg       = $null          # last loaded configuration
$script:AuthMode  = $null          # 'x-api-key' or 'bearer', detected from the endpoint
$script:Headless  = $false         # true while Invoke-IcxHeadless runs

$script:Stages = @(
    [pscustomobject]@{ Id = 'P'; Name = 'Kickoff';                   HardGate = $false },
    [pscustomobject]@{ Id = '0'; Name = 'Triage';                    HardGate = $true  },
    [pscustomobject]@{ Id = '1'; Name = 'Analysis';                  HardGate = $false },
    [pscustomobject]@{ Id = '2'; Name = 'Requirements (BRD)';        HardGate = $false },
    [pscustomobject]@{ Id = '3'; Name = 'Architecture and design';   HardGate = $true  },
    [pscustomobject]@{ Id = '4'; Name = 'Build plan';                HardGate = $true  },
    [pscustomobject]@{ Id = '5'; Name = 'Build (module by module)';  HardGate = $false },
    [pscustomobject]@{ Id = '6'; Name = 'Test';                      HardGate = $false }
)
# Steps after the pipeline (not part of a new app's stage list): D = defect fixing rounds.
$script:ExtraStages = @(
    [pscustomobject]@{ Id = 'D'; Name = 'Defect fixing';             HardGate = $true  },
    [pscustomobject]@{ Id = 'E'; Name = 'Enhancement';               HardGate = $true  },
    [pscustomobject]@{ Id = 'U'; Name = 'User manual';               HardGate = $false },
    [pscustomobject]@{ Id = 'M'; Name = 'Memory hand-over';          HardGate = $false }
)

# ---------------------------------------------------------------- output helpers
function Write-Icx([string]$Text, [string]$Color = 'Gray') { Write-Host $Text -ForegroundColor $Color }
function Write-IcxTitle([string]$Text) { Write-Host ''; Write-Host "=== $Text ===" -ForegroundColor Cyan }
function Read-IcxChoice([string]$Prompt, [string[]]$Allowed, [string]$Default = '') {
    while ($true) {
        $answer = (Read-Host $Prompt).Trim()
        if (-not $answer -and $Default) { return $Default }
        foreach ($a in $Allowed) { if ($answer -ieq $a) { return $a } }
        Write-Icx "  Please enter one of: $($Allowed -join ', ')" Yellow
    }
}
function Read-IcxYesNo([string]$Prompt, [bool]$Default = $true) {
    $suffix = '[y/N]'; if ($Default) { $suffix = '[Y/n]' }
    $a = (Read-Host "$Prompt $suffix").Trim()
    if (-not $a) { return $Default }
    return ($a -match '^(y|yes)$')
}
function Read-IcxMultiline([string]$Intro) {
    Write-Icx $Intro White
    Write-Icx '  (Type your text, then press Enter on an EMPTY line to send it. A line with only "." also sends.)' Yellow
    $lines = New-Object System.Collections.Generic.List[string]
    while ($true) {
        $l = Read-Host
        if ($l -eq '.') { break }
        if (-not $l.Trim() -and $lines.Count -gt 0) { break }   # empty line after text = send
        if (-not $l.Trim()) { break }                            # empty first line = nothing to send
        $lines.Add($l)
    }
    return ($lines -join "`r`n").Trim()
}
function Get-IcxUtc { return (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
function Write-IcxFile([string]$Path, [string]$Text) {
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding($false)))
}
function ConvertTo-IcxLine($Item) {
    if ($Item -is [Management.Automation.ErrorRecord]) { return [string]$Item.Exception.Message }
    return [string]$Item
}
function ConvertTo-BashPath([string]$Path) {
    $p = $Path -replace '\\', '/'
    if ($p -match '^([A-Za-z]):/(.*)$') { return '/' + $Matches[1].ToLowerInvariant() + '/' + $Matches[2] }
    return $p
}

# ---------------------------------------------------------------- configuration
function Get-IcxConfig {
    $example = Join-Path $script:ScriptDir 'config.example.json'
    $local   = Join-Path $script:ScriptDir 'config.local.json'
    $cfg = Get-Content -LiteralPath $example -Raw | ConvertFrom-Json
    if (Test-Path -LiteralPath $local) {
        $over = Get-Content -LiteralPath $local -Raw | ConvertFrom-Json
        foreach ($p in $over.PSObject.Properties) { $cfg | Add-Member -NotePropertyName $p.Name -NotePropertyValue $p.Value -Force }
    }
    foreach ($key in 'requirement_dir','toolkit_dir','mxcli','python_dir','node_dir','apps_dir') {
        $v = [string]$cfg.$key
        if ($v -and -not [IO.Path]::IsPathRooted($v)) {
            $cfg.$key = [IO.Path]::GetFullPath((Join-Path $script:ScriptDir $v))
        }
    }
    $script:Cfg = $cfg
    return $cfg
}

function Resolve-IcxExe([string]$NameOrPath) {
    if (-not $NameOrPath) { return $null }
    if (Test-Path -LiteralPath $NameOrPath -PathType Leaf) { return (Resolve-Path -LiteralPath $NameOrPath).Path }
    $c = Get-Command $NameOrPath -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
    return $null
}

# ---------------------------------------------------------------- LLM endpoint and API key
# The key is never written to config or logs. It lives in memory (SecureString), optionally
# DPAPI-encrypted for the current Windows user, and is given only to child processes.
function ConvertFrom-IcxSecure([Security.SecureString]$Secure) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function Get-IcxBaseUrl {
    $u = 'https://api.anthropic.com'
    if ($script:Cfg -and $script:Cfg.api_base_url) { $u = [string]$script:Cfg.api_base_url }
    return $u.TrimEnd('/')
}

function Get-IcxAuthHeaders([string]$Plain, [string]$Mode) {
    $h = @{ 'anthropic-version' = '2023-06-01' }
    if ($Mode -eq 'bearer') { $h['Authorization'] = "Bearer $Plain" } else { $h['x-api-key'] = $Plain }
    return $h
}

function Get-IcxHttpStatus($ErrorRecord) {
    try { return [int]$ErrorRecord.Exception.Response.StatusCode } catch { return 0 }
}

function Test-IcxApiKey([Security.SecureString]$Secure, [string]$Model) {
    # GET <endpoint>/v1/models uses no tokens. Returns 'ok', 'invalid' or 'unknown'.
    # With auth_header 'auto' it tries x-api-key, then Authorization: Bearer, and remembers what worked.
    $plain = ConvertFrom-IcxSecure $Secure
    $base = Get-IcxBaseUrl
    $modes = @('x-api-key', 'bearer')
    if ($script:Cfg -and $script:Cfg.auth_header -in @('x-api-key', 'bearer')) { $modes = @([string]$script:Cfg.auth_header) }
    $denied = 0
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        foreach ($mode in $modes) {
            try {
                $r = Invoke-RestMethod -Uri "$base/v1/models" -Method Get -TimeoutSec 30 -Headers (Get-IcxAuthHeaders $plain $mode)
                $script:AuthMode = $mode
                $ids = @($r.data | ForEach-Object { $_.id })
                $script:AvailableModels = $ids
                Write-Icx "  Endpoint $base accepted the key ($mode). Models: $($ids -join ', ')" DarkGray
                if ($Model -and $ids.Count -and ($ids -notcontains $Model)) { Write-Icx "  Note: '$Model' is not in this endpoint's model list." Yellow }
                return 'ok'
            } catch {
                $status = Get-IcxHttpStatus $_
                if ($status -eq 401 -or $status -eq 403) { $denied++; continue }
                if ($status -eq 404 -or $status -eq 405) { continue }   # gateway without a model list
                Write-Icx "  Could not reach $base ($($_.Exception.Message))." Yellow
                return 'unknown'
            }
        }
        if ($denied -eq $modes.Count) { return 'invalid' }
        Write-Icx "  $base has no model list to check the key against; it will be checked on the first request (Test endpoint)." Yellow
        return 'unknown'
    } finally { $plain = $null }
}

function Get-IcxAuthMode {
    if ($script:AuthMode) { return $script:AuthMode }
    if ($script:Cfg -and $script:Cfg.auth_header -in @('x-api-key', 'bearer')) { return [string]$script:Cfg.auth_header }
    return 'x-api-key'
}

function Request-IcxApiKey([string]$Model, [switch]$ForceNew) {
    Write-IcxTitle "LLM API key for $(Get-IcxBaseUrl)"
    if (-not $ForceNew) {
        if ($script:ApiKey) { return $script:ApiKey }
        if (Test-Path -LiteralPath $script:KeyFile) {
            if (Read-IcxYesNo 'A saved key exists (encrypted, this Windows user only). Use it?' $true) {
                try {
                    $s = Get-Content -LiteralPath $script:KeyFile -Raw | ConvertTo-SecureString
                    if ((Test-IcxApiKey $s $Model) -ne 'invalid') { $script:ApiKey = $s; Write-Icx '  API key loaded.' Green; return $s }
                    Write-Icx '  The saved key was rejected (401/403). Enter a new one.' Yellow
                } catch { Write-Icx '  The saved key could not be decrypted. Enter a new one.' Yellow }
            }
        } elseif ($env:ICX_LLM_API_KEY) {
            $s = ConvertTo-SecureString $env:ICX_LLM_API_KEY -AsPlainText -Force
            if ((Test-IcxApiKey $s $Model) -ne 'invalid') { $script:ApiKey = $s; Write-Icx '  Using ICX_LLM_API_KEY from the environment.' Green; return $s }
        }
    }
    while ($true) {
        $s = Read-Host 'Enter the LLM API key (input is hidden)' -AsSecureString
        if ($s.Length -lt 20) { Write-Icx '  That does not look like an API key.' Yellow; continue }
        $check = Test-IcxApiKey $s $Model
        if ($check -eq 'invalid') { Write-Icx '  The endpoint rejected this key (401/403). Try again.' Red; continue }
        if ($check -eq 'ok') { Write-Icx '  API key accepted.' Green }
        $script:ApiKey = $s
        if (Read-IcxYesNo '  Save this key encrypted for this Windows user (DPAPI), so you are not asked again?' $false) {
            Write-IcxFile $script:KeyFile ($s | ConvertFrom-SecureString)
            Write-Icx "  Saved to $($script:KeyFile)" DarkGray
        }
        return $s
    }
}

function Remove-IcxSavedKey {
    if (Test-Path -LiteralPath $script:KeyFile) { Remove-Item -LiteralPath $script:KeyFile -Force; Write-Icx 'Saved key removed.' Green }
    $script:ApiKey = $null
}

# ---------------------------------------------------------------- Mendix Marketplace token (PAT)
# Same rules as the LLM key: DPAPI file for this Windows user only, handed to child processes
# as MENDIX_PAT. Create it at https://user-settings.mendix.com/ with scope mx:marketplace-content:read.
function Get-IcxMendixPat {
    if ($script:MendixPat) { return $true }
    if (Test-Path -LiteralPath $script:PatFile) {
        try { $script:MendixPat = Get-Content -LiteralPath $script:PatFile -Raw | ConvertTo-SecureString; return $true } catch { return $false }
    }
    return $false
}

function Test-IcxMendixPat($Cfg, [Security.SecureString]$Secure) {
    # Returns 'ok', 'invalid' or 'unknown' (network). mxcli checks it against the marketplace API.
    $saved = [Environment]::GetEnvironmentVariable('MENDIX_PAT', 'Process')
    try {
        [Environment]::SetEnvironmentVariable('MENDIX_PAT', (ConvertFrom-IcxSecure $Secure), 'Process')
        $ErrorActionPreference = 'Continue'
        $out = (& $Cfg.mxcli auth status --json 2>$null | Out-String)
        $j = $null; if ($out -match '(?s)\{.*\}') { try { $j = $Matches[0] | ConvertFrom-Json } catch { } }
        if (-not $j) { return 'unknown' }
        if ($j.valid -eq $true) { return 'ok' }
        if ([string]$j.valid_detail -match '401|403|rejected') { return 'invalid' }
        return 'unknown'
    } finally { [Environment]::SetEnvironmentVariable('MENDIX_PAT', $saved, 'Process') }
}

function Set-IcxMendixPat($Cfg) {
    Write-IcxTitle 'Mendix Marketplace access (Personal Access Token)'
    Write-Icx 'Lets the agent search, download and install Marketplace modules and widgets (mxcli marketplace).' White
    Write-Icx '  1. Open https://user-settings.mendix.com/  ->  Developer Settings  ->  Personal Access Tokens  ->  New Token' Gray
    Write-Icx '  2. Name it e.g. ICX, select ONLY the scope  mx:marketplace-content:read , create, copy the token.' Gray
    Write-Icx '  The token is stored encrypted for this Windows user only and never written to the project.' Gray
    if (Test-Path -LiteralPath $script:PatFile) {
        $c = Read-IcxChoice 'A token is saved. [K] keep it  [N] enter a new one  [R] remove it' @('K', 'N', 'R') 'K'
        if ($c -eq 'K') { [void](Get-IcxMendixPat); Write-Icx "  Check: $(Test-IcxMendixPat $Cfg $script:MendixPat)" Green; return }
        if ($c -eq 'R') { Remove-Item -LiteralPath $script:PatFile -Force; $script:MendixPat = $null; Write-Icx 'Token removed. The agent now uses only .mpk files from requirements\10-marketplace.' Green; return }
    }
    while ($true) {
        $s = Read-Host 'Paste the Mendix Personal Access Token (input is hidden; empty = cancel)' -AsSecureString
        if ($s.Length -eq 0) { return }
        $check = Test-IcxMendixPat $Cfg $s
        if ($check -eq 'invalid') { Write-Icx '  Mendix rejected this token (401/403). Check the scope mx:marketplace-content:read.' Red; continue }
        if ($check -eq 'unknown') { Write-Icx '  Could not validate it now (network?). Saving it anyway.' Yellow } else { Write-Icx '  Token accepted by the Mendix Marketplace API.' Green }
        Write-IcxFile $script:PatFile ($s | ConvertFrom-SecureString)
        $script:MendixPat = $s
        Write-Icx "  Saved (encrypted): $($script:PatFile)" DarkGray
        return
    }
}

# Variables that point Claude Code at the configured endpoint with the key (child processes only).
function Get-IcxLlmEnv($State) {
    $plain = ConvertFrom-IcxSecure $script:ApiKey
    $v = @{ ANTHROPIC_API_KEY = $null; ANTHROPIC_AUTH_TOKEN = $null }
    if ((Get-IcxAuthMode) -eq 'bearer') { $v['ANTHROPIC_AUTH_TOKEN'] = $plain } else { $v['ANTHROPIC_API_KEY'] = $plain }
    $base = Get-IcxBaseUrl
    if ($base -ne 'https://api.anthropic.com') {
        $v['ANTHROPIC_BASE_URL'] = $base
        # A gateway usually serves only the listed models and no Anthropic telemetry: keep
        # Claude Code's background calls on the same model and off other hosts.
        $v['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'] = '1'
        if ($State -and $State.model) {
            $v['ANTHROPIC_DEFAULT_HAIKU_MODEL'] = [string]$State.model
            $v['ANTHROPIC_SMALL_FAST_MODEL'] = [string]$State.model
        }
    }
    return $v
}

# ---------------------------------------------------------------- child-process environment
function Get-IcxChildEnv($Cfg, $State) {
    $envs = [ordered]@{
        CLAUDE_CODE_GIT_BASH_PATH = [string]$Cfg.bash
        MXTK_NO_GUIDE = '1'; MXTK_NO_FETCH = '1'; MXTK_NO_INSTALL = '1'
        MXTK_SKIP_GATES = '0'; ALLOW_UNVERIFIED = '0'; MXTK_ACK_STALE = '0'
        MXTK_LINT_GATE = 'hard'
        MXBUILD_PATH = (ConvertTo-BashPath $Cfg.mxbuild)
        MXCLI_MXBUILD_PATH = [string]$Cfg.mxbuild
        MENDIX_APP = (ConvertTo-BashPath (Split-Path (Split-Path $Cfg.mxbuild)))
        JAVA_HOME = [string]$Cfg.java_home
        PYTHONUTF8 = '1'; GIT_TERMINAL_PROMPT = '0'; NO_COLOR = '1'; ENABLE_CLAUDEAI_MCP_SERVERS = 'false'
    }
    if ($State) {
        $envs['CLAUDE_INTERVIEW_MODE'] = (Get-IcxInterviewMode $State)
        $envs['PROJECT_ROOT'] = (ConvertTo-BashPath $State.project)
        if ($State.effort) { $envs['CLAUDE_CODE_EFFORT_LEVEL'] = [string]$State.effort }
        # Mendix Marketplace: mxcli reads MENDIX_PAT (no ~/.mxcli/auth.json file is written).
        if ((-not $State.PSObject.Properties['allow_marketplace'] -or $State.allow_marketplace) -and (Get-IcxMendixPat)) {
            $envs['MENDIX_PAT'] = ConvertFrom-IcxSecure $script:MendixPat
        }
    }
    $paths = @((Split-Path $Cfg.mxcli))
    if ($Cfg.python_dir) { $paths = @($Cfg.python_dir, (Join-Path $Cfg.python_dir 'Scripts')) + $paths }
    if ($Cfg.node_dir)   { $paths = @($Cfg.node_dir) + $paths }
    $envs['PATH'] = (($paths | Where-Object { $_ }) -join ';') + ';' + $env:PATH
    return $envs
}

function Invoke-IcxWithEnv([hashtable]$Vars, [scriptblock]$Body) {
    $saved = @{}
    foreach ($k in @($Vars.Keys)) {
        $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process')
        [Environment]::SetEnvironmentVariable($k, [string]$Vars[$k], 'Process')
    }
    try { & $Body }
    finally {
        foreach ($k in @($saved.Keys)) { [Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process') }
    }
}

function Invoke-IcxBash($Cfg, $State, [string[]]$Arguments, [string]$WorkDir, [string]$LogFile) {
    $vars = @{}; foreach ($e in (Get-IcxChildEnv $Cfg $State).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    $out = $null; $code = 0
    Push-Location $WorkDir
    try {
        Invoke-IcxWithEnv $vars {
            $ErrorActionPreference = 'Continue'
            $script:__out = & $Cfg.bash @Arguments 2>&1 | ForEach-Object { ConvertTo-IcxLine $_ }
            $script:__code = $LASTEXITCODE
        }
        $out = ($script:__out -join "`n"); $code = $script:__code
    } finally { Pop-Location }
    if ($LogFile) { Write-IcxFile $LogFile $out }
    return [pscustomobject]@{ ExitCode = $code; Output = $out }
}

# ---------------------------------------------------------------- app state
# app_in_apps_dir = true (MendixAppTemplate): the project lives directly in apps_dir (.\mxapps\<App>.mpr),
# one app per template copy. Otherwise every app gets its own subfolder apps_dir\<App>.
function Test-IcxFlatApps($Cfg) { return [bool]($Cfg.PSObject.Properties['app_in_apps_dir'] -and $Cfg.app_in_apps_dir) }
function Get-IcxAppDir($Cfg, [string]$App) { if (Test-IcxFlatApps $Cfg) { return [string]$Cfg.apps_dir }; return (Join-Path $Cfg.apps_dir $App) }
function Get-IcxStatePath([string]$Project) { return (Join-Path $Project '.icx\state.json') }

function Read-IcxState([string]$Project) {
    $path = Get-IcxStatePath $Project
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    $s = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    # A window closed mid-run leaves 'running': treat it as paused, nothing is lost.
    foreach ($st in $s.stages) {
        if ($st.status -eq 'running') { $st.status = 'paused'; $st.pause_reason = 'The previous PowerShell window closed while this step was running.' }
    }
    $c = $script:Cfg; if (-not $c) { $c = Get-IcxConfig }
    Initialize-IcxStateFields $s $c
    return $s
}
function Save-IcxState($State) {
    $State.updated = Get-IcxUtc
    Write-IcxFile (Get-IcxStatePath $State.project) ($State | ConvertTo-Json -Depth 10)
}
function Get-IcxStageRecord($State, [string]$Id) { return @($State.stages | Where-Object { $_.id -eq $Id })[0] }
function Get-IcxStageInfo([string]$Id) { return @(@($script:Stages) + @($script:ExtraStages) | Where-Object { $_.Id -eq $Id })[0] }
function Get-IcxNextStage($State) {
    foreach ($st in $State.stages) { if ($st.status -ne 'approved') { return $st } }
    return $null
}
function Get-IcxApps($Cfg) {
    if (-not (Test-Path -LiteralPath $Cfg.apps_dir)) { return @() }
    if (Test-IcxFlatApps $Cfg) { $st = Read-IcxState $Cfg.apps_dir; if ($st) { return @([string]$st.app) }; return @() }
    return @(Get-ChildItem -LiteralPath $Cfg.apps_dir -Directory | Where-Object { Test-Path (Join-Path $_.FullName '.icx\state.json') } | ForEach-Object { $_.Name })
}

# ---------------------------------------------------------------- requirement intake
function Get-IcxZipText([IO.Compression.ZipArchive]$Zip, [string]$Entry) {
    $e = $Zip.GetEntry($Entry)
    if (-not $e) { return $null }
    $r = New-Object IO.StreamReader($e.Open(), [Text.Encoding]::UTF8)
    try { return $r.ReadToEnd() } finally { $r.Dispose() }
}

function ConvertFrom-IcxDocx([string]$Path) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($Path)
    try {
        $sb = New-Object Text.StringBuilder
        $parts = @('word/document.xml') + @($zip.Entries | Where-Object { $_.FullName -match '^word/(header|footer|footnotes|endnotes|comments)\d*\.xml$' } | ForEach-Object { $_.FullName })
        foreach ($part in $parts) {
            $xmlText = Get-IcxZipText $zip $part
            if (-not $xmlText) { continue }
            $xml = New-Object Xml.XmlDocument; $xml.XmlResolver = $null; $xml.LoadXml($xmlText)
            $ns = New-Object Xml.XmlNamespaceManager($xml.NameTable)
            $ns.AddNamespace('w', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main')
            if ($part -ne 'word/document.xml') { [void]$sb.AppendLine("`n[$part]") }
            foreach ($node in $xml.SelectNodes('//w:body/* | /*/w:p | /*/w:tbl | /*/*/w:p', $ns)) {
                if ($node.LocalName -eq 'tbl') {
                    foreach ($row in $node.SelectNodes('.//w:tr', $ns)) {
                        $cells = @($row.SelectNodes('./w:tc', $ns) | ForEach-Object { (@($_.SelectNodes('.//w:t', $ns) | ForEach-Object { $_.InnerText }) -join '').Trim() })
                        [void]$sb.AppendLine('| ' + ($cells -join ' | ') + ' |')
                    }
                    [void]$sb.AppendLine()
                } elseif ($node.LocalName -eq 'p') {
                    $t = (@($node.SelectNodes('.//w:t', $ns) | ForEach-Object { $_.InnerText }) -join '')
                    $style = $node.SelectSingleNode('./w:pPr/w:pStyle/@w:val', $ns)
                    if ($style -and $style.Value -match '^Heading(\d)') { $t = ('#' * [int]$Matches[1]) + ' ' + $t }
                    [void]$sb.AppendLine($t)
                }
            }
        }
        return $sb.ToString()
    } finally { $zip.Dispose() }
}

function ConvertFrom-IcxXlsx([string]$Path) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($Path)
    try {
        $mainNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
        $shared = @()
        $ssText = Get-IcxZipText $zip 'xl/sharedStrings.xml'
        if ($ssText) {
            $ss = New-Object Xml.XmlDocument; $ss.XmlResolver = $null; $ss.LoadXml($ssText)
            $ns = New-Object Xml.XmlNamespaceManager($ss.NameTable); $ns.AddNamespace('m', $mainNs)
            $shared = @($ss.SelectNodes('//m:si', $ns) | ForEach-Object { (@($_.SelectNodes('.//m:t', $ns) | ForEach-Object { $_.InnerText }) -join '') })
        }
        $wb = New-Object Xml.XmlDocument; $wb.XmlResolver = $null; $wb.LoadXml((Get-IcxZipText $zip 'xl/workbook.xml'))
        $rels = New-Object Xml.XmlDocument; $rels.XmlResolver = $null; $rels.LoadXml((Get-IcxZipText $zip 'xl/_rels/workbook.xml.rels'))
        $relMap = @{}
        foreach ($r in $rels.DocumentElement.ChildNodes) { $relMap[$r.GetAttribute('Id')] = $r.GetAttribute('Target') }
        $sb = New-Object Text.StringBuilder
        $wns = New-Object Xml.XmlNamespaceManager($wb.NameTable); $wns.AddNamespace('m', $mainNs)
        foreach ($sheet in $wb.SelectNodes('//m:sheets/m:sheet', $wns)) {
            $rid = $sheet.GetAttribute('id', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships')
            $target = [string]$relMap[$rid]
            if ($target.StartsWith('/')) { $target = $target.TrimStart('/') } else { $target = 'xl/' + $target }
            $state = $sheet.GetAttribute('state')
            $label = $sheet.GetAttribute('name'); if ($state) { $label += " ($state)" }
            [void]$sb.AppendLine("`n### Sheet: $label")
            $sx = Get-IcxZipText $zip $target
            if (-not $sx) { [void]$sb.AppendLine('(sheet part missing)'); continue }
            $doc = New-Object Xml.XmlDocument; $doc.XmlResolver = $null; $doc.LoadXml($sx)
            $ns = New-Object Xml.XmlNamespaceManager($doc.NameTable); $ns.AddNamespace('m', $mainNs)
            foreach ($row in $doc.SelectNodes('//m:sheetData/m:row', $ns)) {
                $cells = @()
                foreach ($c in $row.SelectNodes('./m:c', $ns)) {
                    $t = $c.GetAttribute('t'); $v = $c.SelectSingleNode('./m:v', $ns); $f = $c.SelectSingleNode('./m:f', $ns)
                    $val = ''
                    if ($t -eq 's' -and $v) { $val = $shared[[int]$v.InnerText] }
                    elseif ($t -eq 'inlineStr') { $val = (@($c.SelectNodes('.//m:t', $ns) | ForEach-Object { $_.InnerText }) -join '') }
                    elseif ($v) { $val = $v.InnerText }
                    if ($f) { $val = "$val  [formula: =$($f.InnerText)]" }
                    if ($val -ne '') { $cells += ($c.GetAttribute('r') + '=' + ($val -replace "\r?\n", ' ')) }
                }
                if ($cells.Count) { [void]$sb.AppendLine(($cells -join ' | ')) }
            }
        }
        return $sb.ToString()
    } finally { $zip.Dispose() }
}

function Install-IcxAgentSkills([string]$RequirementDir, [string]$Project) {
    # <package>\*agent-skills\skills\<name>\SKILL.md -> <project>\.claude\skills\<name>\
    # <package>\*agent-skills\agents\<name>.md        -> <project>\.claude\agents\<name>.md
    # Toolkit-owned names are never overwritten: package items must start with "app-".
    $done = New-Object System.Collections.Generic.List[string]
    foreach ($root in @(Get-ChildItem -LiteralPath $RequirementDir -Directory -Recurse | Where-Object { $_.Name -match 'agent-skills$' })) {
        $sk = Join-Path $root.FullName 'skills'
        if (Test-Path -LiteralPath $sk) {
            foreach ($d in @(Get-ChildItem -LiteralPath $sk -Directory)) {
                if (-not (Test-Path -LiteralPath (Join-Path $d.FullName 'SKILL.md'))) { continue }
                if ($d.Name -notmatch '^app-') { Write-Icx "  skill '$($d.Name)' skipped: package skills must be named app-<something>" Yellow; continue }
                $dest = Join-Path $Project ".claude\skills\$($d.Name)"
                if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
                New-Item -ItemType Directory -Path (Split-Path $dest) -Force | Out-Null
                Copy-Item -LiteralPath $d.FullName -Destination $dest -Recurse
                $done.Add("skill .claude/skills/$($d.Name)"); Write-Icx "  skill  $($d.Name) -> .claude\skills" DarkGray
            }
        }
        $ag = Join-Path $root.FullName 'agents'
        if (Test-Path -LiteralPath $ag) {
            foreach ($f in @(Get-ChildItem -LiteralPath $ag -File -Filter '*.md')) {
                if ($f.Name -notmatch '^app-') { Write-Icx "  agent '$($f.Name)' skipped: package agents must be named app-<something>.md" Yellow; continue }
                New-Item -ItemType Directory -Path (Join-Path $Project '.claude\agents') -Force | Out-Null
                Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $Project ".claude\agents\$($f.Name)") -Force
                $done.Add("subagent .claude/agents/$($f.Name)"); Write-Icx "  agent  $($f.Name) -> .claude\agents" DarkGray
            }
        }
    }
    return ,$done
}

# ICX's own skills and subagents (script\agent-skills\skills\icx-*, agents\icx-*.md), installed
# into every project and refreshed before each stage start, so older apps get updates too.
function Install-IcxBuiltinSkills([string]$Project) {
    $src = Join-Path $script:ScriptDir 'agent-skills'
    if (-not (Test-Path -LiteralPath $src) -or -not (Test-Path -LiteralPath $Project)) { return }
    foreach ($d in @(Get-ChildItem -LiteralPath (Join-Path $src 'skills') -Directory -Filter 'icx-*' -ErrorAction SilentlyContinue)) {
        $dest = Join-Path $Project ".claude\skills\$($d.Name)"
        if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
        New-Item -ItemType Directory -Path (Split-Path $dest) -Force | Out-Null
        Copy-Item -LiteralPath $d.FullName -Destination $dest -Recurse
    }
    foreach ($f in @(Get-ChildItem -LiteralPath (Join-Path $src 'agents') -File -Filter 'icx-*.md' -ErrorAction SilentlyContinue)) {
        New-Item -ItemType Directory -Path (Join-Path $Project '.claude\agents') -Force | Out-Null
        Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $Project ".claude\agents\$($f.Name)") -Force
    }
}

function New-IcxRequirementPackage($Cfg, [string]$Name) {
    # Copies the package template to requirements\<Name> (no tokens, no app is created yet).
    if ($Name -notmatch '^[A-Za-z][A-Za-z0-9]{1,39}$') { throw "Invalid app name '$Name': letters/digits, starting with a letter." }
    $tpl = Join-Path (Split-Path $script:ScriptDir) 'template\app-package'
    $dest = Join-Path (Split-Path $script:ScriptDir) "requirements\$Name"
    if (-not (Test-Path -LiteralPath $tpl)) { throw "Template not found: $tpl" }
    if (Test-Path -LiteralPath $dest) { throw "Requirement package already exists: $dest" }
    New-Item -ItemType Directory -Path (Split-Path $dest) -Force | Out-Null
    Copy-Item -LiteralPath $tpl -Destination $dest -Recurse
    $pj = Join-Path $dest 'app.json'
    $o = Get-Content -LiteralPath $pj -Raw | ConvertFrom-Json
    $o.app_name = $Name
    Write-IcxFile $pj ($o | ConvertTo-Json -Depth 5)
    Write-Icx "Requirement package created: $dest" Green
    Write-Icx 'Fill it in (start with 00-START-HERE.md), then run:' White
    Write-Icx "  .\ICX.ps1 -From .\requirements\$Name" Cyan
    return $dest
}

function Test-IcxPackageFilled([string]$Folder) {
    # Heuristic: placeholders of the shipped template still present -> list them as warnings.
    $w = @()
    $start = Join-Path $Folder '00-START-HERE.md'
    if ((Test-Path -LiteralPath $start) -and (Get-Content -LiteralPath $start -Raw) -match '\| One-sentence purpose \| \.\.\. \|') { $w += '00-START-HERE.md: package facts not filled in' }
    foreach ($f in @(Get-ChildItem -LiteralPath $Folder -Recurse -File -Include '*.md' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch '^_' -and $_.FullName -notmatch 'agent-skills' })) {
        if ((Get-Content -LiteralPath $f.FullName -Raw) -match 'MYAPP-(BRD|FDS|TRS)-001|: MyApp') { $w += "$($f.FullName.Substring($Folder.Length).TrimStart('\')): still the template text (MyApp)" }
    }
    $docs = @(Get-ChildItem -LiteralPath $Folder -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch '^(_|\.)' -and $_.FullName -notmatch 'agent-skills' })
    if (-not $docs.Count) { $w += 'no documents at all' }
    return $w
}

function Read-IcxPackage([string]$Folder, [string]$JsonPath = '') {
    $pj = Join-Path $Folder 'app.json'
    if ($JsonPath) { $pj = $JsonPath }
    if (-not (Test-Path -LiteralPath $pj)) { throw "No app.json in $Folder. Create the package with .\ICX.ps1 -New <AppName>." }
    $o = Get-Content -LiteralPath $pj -Raw | ConvertFrom-Json
    $d = [ordered]@{ app_name = ''; mode = 'guided'; interview_mode = 'assist'; auto_start_stages = $true; approve = 'hard-gates'
        max_euro = 0; through = '6'; package = $true; run_app = $true; model = ''; marketplace = $true; custom_widgets = $true }
    foreach ($p in $o.PSObject.Properties) { if ($d.Contains($p.Name)) { $d[$p.Name] = $p.Value } }
    if ([string]$d.app_name -notmatch '^[A-Za-z][A-Za-z0-9]{1,39}$') { throw "app.json: app_name '$($d.app_name)' must be letters/digits starting with a letter." }
    if ($d.mode -notin 'guided', 'headless') { throw "app.json: mode must be guided or headless." }
    if ($d.interview_mode -notin 'steering', 'assist', 'auto') { throw "app.json: interview_mode must be steering, assist or auto." }
    if ($d.approve -notin 'all', 'hard-gates') { throw "app.json: approve must be all or hard-gates." }
    if ([string]$d.through -notin 'P','0','1','2','3','4','5','6') { throw "app.json: through must be one of P,0..6." }
    return [pscustomobject]$d
}

function Import-IcxRequirements($Cfg, [string]$RequirementDir, [string]$Project) {
    # Copies every file (originals preserved) and builds one combined requirements.md.
    $req = (Resolve-Path -LiteralPath $RequirementDir).Path
    # Skipped: temp/hidden files, "_*" help files of the package template, and agent-skills
    # folders (those are installed into the project's .claude\ instead of being read as requirements).
    $files = @(Get-ChildItem -LiteralPath $req -File -Recurse | Where-Object {
            $_.Name -notmatch '^(~\$|\.|_)' -and $_.FullName.Substring($req.Length) -notmatch '\\[^\\]*agent-skills\\' } | Sort-Object FullName)
    if (-not $files.Count) { throw "The requirement folder is empty: $req . Put your requirement documents there first." }
    $installed = Install-IcxAgentSkills $req $Project
    $srcDir = Join-Path $Project 'source'
    $docDir = Join-Path $srcDir 'documents'
    if (Test-Path -LiteralPath $docDir) { Remove-Item -LiteralPath $docDir -Recurse -Force }
    New-Item -ItemType Directory -Path $docDir -Force | Out-Null
    $sb = New-Object Text.StringBuilder
    [void]$sb.AppendLine('# Combined requirements (all documents describe ONE application)')
    [void]$sb.AppendLine("Imported: $(Get-IcxUtc). Originals are in source/documents. Cite the DOC ids below.")
    $manifest = @(); $i = 0
    foreach ($f in $files) {
        $i++
        $id = 'DOC-{0:000}' -f $i
        $rel = $f.FullName.Substring($req.Length).TrimStart('\')
        $dest = Join-Path $docDir $rel
        New-Item -ItemType Directory -Path (Split-Path $dest) -Force | Out-Null
        Copy-Item -LiteralPath $f.FullName -Destination $dest
        $ext = $f.Extension.ToLowerInvariant()
        $note = ''; $text = $null
        try {
            $isData = ($rel -match '(^|\\)data\\') -or ($ext -in '.csv', '.tsv', '.json' -and $f.Length -gt 20KB)
            $isCode = $ext -match '^\.(tsx?|jsx?|mjs|css|scss|java|py|cs|sql)$' -or $rel -match '(^|\\)reference-ui\\'
            if ($isData -and $ext -in '.csv', '.tsv', '.json') {
                # Data files are imported by the app, not read as requirements: summarize, never inline.
                $head = @(Get-Content -LiteralPath $f.FullName -TotalCount 2 -Encoding UTF8)
                $rows = 0; if ($ext -ne '.json') { $rows = [math]::Max(0, @(Get-Content -LiteralPath $f.FullName -Encoding UTF8).Count - 1) }
                $first = ($head -join ' / '); if ($first.Length -gt 300) { $first = $first.Substring(0, 300) + '...' }
                $note = "Data file ($([math]::Round($f.Length / 1KB)) KB$(if ($rows) { ", $rows data rows" })). Not inlined; read the original only when building the import. Starts with: $first"
                $ext = '.__data'
            } elseif ($isCode -and $ext -ne '.md') {
                $note = "Reference source code ($([math]::Round($f.Length / 1KB)) KB). Not inlined; read the original when designing/building the matching behaviour or look."
                $ext = '.__code'
            } elseif ($f.Length -gt 200KB -and $ext -match '^\.(md|txt|xml|html?|ya?ml)$') {
                $note = "Large text file ($([math]::Round($f.Length / 1KB)) KB). Not inlined; read the original."
                $ext = '.__large'
            }
            switch -Regex ($ext) {
                '^\.__' { }
                '^\.(md|txt|csv|tsv|json|xml|html?|ya?ml)$' { $text = [IO.File]::ReadAllText($f.FullName) }
                '^\.docx$'          { $text = ConvertFrom-IcxDocx $f.FullName }
                '^\.(xlsx|xlsm)$'   { $text = ConvertFrom-IcxXlsx $f.FullName }
                '^\.(pdf|png|jpe?g|gif|webp)$' { $note = 'Not converted here. Read the original file directly (Claude reads PDF and images natively).' }
                '^\.mpk$'           { $note = 'Mendix package (module or widget) supplied by the operator. Install it with ./mxcli.exe marketplace install --file <this file> -p <app>.mpr when the design needs it (skill icx-marketplace).' }
                default             { $note = "Format $ext is not converted. Read the original; if unreadable, report needs_input asking for a .docx/.xlsx/.pdf/.md version." }
            }
        } catch { $note = "Text extraction failed ($($_.Exception.Message)). Read the original file." }
        [void]$sb.AppendLine("`n---`n## $id : $rel")
        if ($note) { [void]$sb.AppendLine("> $note") }
        if ($text) { [void]$sb.AppendLine($text.Trim()) }
        $manifest += [pscustomobject]@{ id = $id; path = "source/documents/$($rel -replace '\\','/')"; bytes = $f.Length
            sha256 = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant(); note = $note }
        $status = 'text extracted'; if ($note) { $status = 'original only' }
        Write-Icx ("  {0}  {1}  ({2})" -f $id, $rel, $status) DarkGray
    }
    if ($installed.Count) {
        [void]$sb.AppendLine("`n---`n## Project-specific agent skills and subagents (installed from the requirement package)")
        [void]$sb.AppendLine('These are the customer''s own standards. Load and follow them whenever their description applies; they win over generic defaults, never over the toolkit''s gates.')
        foreach ($s in $installed) { [void]$sb.AppendLine("- $s") }
    }
    Write-IcxFile (Join-Path $srcDir 'requirements.md') $sb.ToString()
    Write-IcxFile (Join-Path $srcDir 'upload-manifest.json') (ConvertTo-Json -Depth 5 @{ imported = (Get-IcxUtc); source_folder = $req; documents = $manifest })
    return $manifest.Count
}

# ---------------------------------------------------------------- create app (no LLM call)
function New-IcxApp($Cfg, [string]$Name = '', [string]$Mode = '', [string]$RequirementDir = '') {
    $ErrorActionPreference = 'Continue'
    Write-IcxTitle 'Create a new application workspace (no AI tokens are used in this step)'
    $req = $Cfg.requirement_dir
    if ($RequirementDir) { $req = (Resolve-Path -LiteralPath $RequirementDir).Path }
    $count = @(Get-ChildItem -LiteralPath $req -File -Recurse -ErrorAction SilentlyContinue).Count
    Write-Icx "Requirement folder: $req  ($count file(s))" White
    if (-not $count) { Write-Icx 'Put your requirement documents in that folder first (template: instruction\templates\Requirement-Template.md).' Yellow; return $null }
    $name = $Name
    while ($name -notmatch '^[A-Za-z][A-Za-z0-9]{1,39}$') {
        if ($Name) { throw "Invalid app name '$Name': letters/digits, starting with a letter." }
        $name = (Read-Host 'Application name (letters/digits, starts with a letter, e.g. ITSupport)').Trim()
    }
    $project = Get-IcxAppDir $Cfg $name
    if (Test-Path -LiteralPath (Get-IcxStatePath $project)) { Write-Icx "App '$name' already exists. Open it from the app list instead." Yellow; return $name }
    if ((Test-Path -LiteralPath $project) -and @(Get-ChildItem -LiteralPath $project -Force).Count) { Write-Icx "Folder $project exists and is not empty. Choose another name or empty it." Red; return $null }
    $mode = $Mode
    if (-not $mode) {
        Write-Icx 'Interview mode (how much the agent asks you):' White
        Write-Icx '  steering = every consequential question comes back to you (recommended)' Gray
        Write-Icx '  assist   = questions batched at gates; low-stakes ones assumed and reported' Gray
        Write-Icx '  auto     = nothing blocks; every assumption is recorded for your review' Gray
        $mode = Read-IcxChoice "Interview mode [steering]" @('steering','assist','auto') ([string]$Cfg.interview_mode)
    }

    New-Item -ItemType Directory -Path (Split-Path $project) -Force | Out-Null
    # mxcli new builds in a temp folder and moves it into place: the target must not exist yet.
    if ((Test-Path -LiteralPath $project) -and -not @(Get-ChildItem -LiteralPath $project -Force).Count) { Remove-Item -LiteralPath $project -Force }
    Write-Icx "`n[1/5] Creating Mendix $($Cfg.mendix_version) project with mxcli (this can take several minutes)..." Cyan
    $vars = @{}; foreach ($e in (Get-IcxChildEnv $Cfg $null).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    Invoke-IcxWithEnv $vars {
        $ErrorActionPreference = 'Continue'
        & $Cfg.mxcli new $name --version $Cfg.mendix_version --output-dir $project 2>&1 | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
        $script:__code = $LASTEXITCODE
    }
    if ($script:__code -ne 0) { throw "mxcli new failed (exit $($script:__code)). Fix the message above and try again." }
    if (-not (Test-Path -LiteralPath (Join-Path $project "$name.mpr"))) { throw "mxcli did not create $name.mpr in $project." }
    # mxcli new may link a Linux build on Windows; the toolkit's ./mxcli must be this host's binary.
    $linux = Join-Path $project 'mxcli'
    if (Test-Path -LiteralPath $linux) { Remove-Item -LiteralPath $linux -Force }
    Copy-Item -LiteralPath $Cfg.mxcli -Destination (Join-Path $project 'mxcli.exe') -Force

    Write-Icx '[2/5] Git checkpoint repository...' Cyan
    if (-not (Test-Path -LiteralPath (Join-Path $project '.git'))) { & $Cfg.git -C $project init -q | Out-Null }
    Add-Content -LiteralPath (Join-Path $project '.gitignore') -Value "`n.icx/logs/`nwidgets-src/*/node_modules/`nwidgets-src/*/dist/`n.mxcli/ref/`n.icx/sessions/`n" -Encoding UTF8

    Write-Icx '[3/5] Installing the project toolkit (bin/, skills routing, PROJECT.md)...' Cyan
    $init = Invoke-IcxBash $Cfg $null @((ConvertTo-BashPath (Join-Path $Cfg.toolkit_dir 'bin/init-project.sh')), (ConvertTo-BashPath $project), '--ignore-sources') $project (Join-Path $project '.icx\logs\toolkit-init.log')
    if ($init.ExitCode -ne 0) { Write-Host $init.Output; throw 'Toolkit init-project.sh failed (log: .icx\logs\toolkit-init.log).' }

    Write-Icx '[4/5] Importing requirement documents...' Cyan
    Install-IcxBuiltinSkills $project
    $n = Import-IcxRequirements $Cfg $req $project

    Write-Icx '[5/5] Writing run policy and state...' Cyan
    $policy = @"


## ICX console run policy
Interview mode: $mode
The operator drives this project one stage at a time from the ICX PowerShell console.
Questions for the human are returned to the console (status needs_input) and the
answers come back in the same session; human answers and stage approvals are logged in
.icx/decisions.md and are real human confirmations. Never fabricate a confirmation.
No deployment, Git push, external messages or production data access is authorized.
"@
    Add-Content -LiteralPath (Join-Path $project 'PROJECT.md') -Value $policy -Encoding UTF8
    Write-IcxFile (Join-Path $project '.icx\decisions.md') "# Human decisions recorded by the ICX console`n`n"
    $state = [pscustomobject]@{
        app = $name; project = $project; mpr = (Join-Path $project "$name.mpr")
        created = (Get-IcxUtc); updated = (Get-IcxUtc)
        model = [string]$Cfg.model; effort = [string]$Cfg.effort; interview_mode = $mode
        documents = $n; total_cost_usd = 0.0; requirement_dir = $req
        stages = @($script:Stages | ForEach-Object { [pscustomobject]@{ id = $_.Id; name = $_.Name; status = 'not_started'
            session_id = ''; runs = 0; cost_usd = 0.0; gate = ''; pause_reason = ''; summary = ''; questions = @() } })
    }
    Initialize-IcxStateFields $state $Cfg
    Save-IcxState $state
    [void](Save-IcxCheckpoint $Cfg $state 'ICX: starter project, toolkit and requirements')
    Write-Icx "`nWorkspace ready: $project" Green
    Write-Icx 'Next: choose "Run next stage" to start stage P. Each stage runs only when you choose it.' Green
    return $name
}

function Update-IcxRequirements($Cfg, $State) {
    Write-IcxTitle 'Re-import requirement documents'
    $req = $Cfg.requirement_dir
    if ($State.PSObject.Properties['requirement_dir'] -and $State.requirement_dir) { $req = [string]$State.requirement_dir }
    Write-Icx "From: $req" Gray
    $n = Import-IcxRequirements $Cfg $req $State.project
    $State.documents = $n; Save-IcxState $State
    Add-Content -LiteralPath (Join-Path $State.project '.icx\decisions.md') -Value "- $(Get-IcxUtc) Requirements re-imported ($n documents). Re-check earlier stage outputs against the changes." -Encoding UTF8
    Write-Icx "Imported $n document(s). The next agent step is told that requirements changed." Green
}

# ---------------------------------------------------------------- prompts
function Get-IcxInterviewMode($State) {
    if ($script:Headless) { return 'auto' }
    return [string]$State.interview_mode
}

# What the agent may download. Shown in every stage prompt, so "no external contact" never
# blocks Marketplace modules or widget builds the operator has allowed.
function Get-IcxExternalPolicy($State) {
    $mx = (-not $State.PSObject.Properties['allow_marketplace']) -or [bool]$State.allow_marketplace
    $npm = (-not $State.PSObject.Properties['allow_npm']) -or [bool]$State.allow_npm
    $sb = New-Object Text.StringBuilder
    [void]$sb.AppendLine('## Allowed downloads (authorized by the operator in app.json)')
    [void]$sb.AppendLine('Order of preference for any UI or integration need: built-in Mendix / Atlas widgets ->')
    [void]$sb.AppendLine('modules and widgets already in the project -> Mendix Marketplace -> a custom pluggable widget.')
    [void]$sb.AppendLine('Skills: `icx-marketplace` (find, install, verify Marketplace content) and `icx-widget-development`')
    [void]$sb.AppendLine('(build a pluggable widget when nothing fits). Load them before deciding.')
    [void]$sb.AppendLine('- Local packages: every `.mpk` under source/documents (from the requirement folder 10-marketplace) may be installed with')
    [void]$sb.AppendLine('  `./mxcli.exe marketplace install --file <file.mpk> -p <app>.mpr` (no token needed).')
    if ($mx -and (Get-IcxMendixPat)) {
        [void]$sb.AppendLine('- Mendix Marketplace: AUTHORIZED. A Personal Access Token is set in the environment (MENDIX_PAT).')
        [void]$sb.AppendLine('  Use `./mxcli.exe marketplace search|info|versions|install`; pick the newest version whose MIN MENDIX')
        [void]$sb.AppendLine('  fits this project. Never print, log or copy the token; never run `mxcli auth login` (no token files).')
        [void]$sb.AppendLine('  Record each installed item (content id, version, why) in docs/marketplace.md.')
    } elseif ($mx) {
        [void]$sb.AppendLine('- Mendix Marketplace: allowed, but NO token is configured on this PC, so online search/install fails.')
        [void]$sb.AppendLine('  Do not try workarounds. For each item you need, add a row to docs/marketplace.md (name, content id,')
        [void]$sb.AppendLine('  version, why) and list it in your result summary as "MANUAL: operator runs .\ICX.ps1 -SetupMarketplace')
        [void]$sb.AppendLine('  or drops the .mpk into requirements\10-marketplace". Build everything that does not depend on it.')
    } else {
        [void]$sb.AppendLine('- Mendix Marketplace online access: NOT authorized for this app (app.json marketplace=false).')
    }
    if ($npm) {
        [void]$sb.AppendLine('- npm registry: AUTHORIZED for building pluggable widgets (`npm install` in widgets-src/<Name>) and for')
        [void]$sb.AppendLine('  test tooling (playwright-core under .mxcli/). Only packages with MIT, Apache-2.0, BSD or ISC licences.')
        [void]$sb.AppendLine('- Reading docs.mendix.com and github.com/mendix (WebFetch, or a shallow sparse `git clone` into')
        [void]$sb.AppendLine('  .mxcli/ref/, never committed) to learn widget and module APIs: AUTHORIZED.')
    } else {
        [void]$sb.AppendLine('- npm registry: NOT authorized (app.json custom_widgets=false). No custom widget builds.')
    }
    [void]$sb.AppendLine('Nothing else leaves this PC: no deployment, git push, uploads or messages.')
    return $sb.ToString()
}

function New-IcxStagePrompt($Cfg, $State, [string]$Stage) {
    $file = switch ($Stage) { 'D' { 'prompts\defects.md' } 'E' { 'prompts\enhance.md' } 'M' { 'prompts\memory.md' } 'U' { 'prompts\manual.md' } default { 'prompts\stage.md' } }
    $tpl = [IO.File]::ReadAllText((Join-Path $script:ScriptDir $file))
    $info = Get-IcxStageInfo $Stage
    $counter = 'defect_round'; $sub = 'qa/defects'; if ($Stage -eq 'E') { $counter = 'enhance_round'; $sub = 'qa/changes' }
    $round = 0; if ($State.PSObject.Properties[$counter]) { $round = [int]$State.$counter }
    $values = @{
        STAGE = $Stage; STAGE_NAME = $info.Name; PROJECT_NAME = $State.app; MENDIX_VERSION = [string]$Cfg.mendix_version
        TOOLKIT = (ConvertTo-BashPath $Cfg.toolkit_dir); BASH = [string]$Cfg.bash; INTERVIEW_MODE = (Get-IcxInterviewMode $State)
        MIN_TESTS = [string]$Cfg.minimum_acceptance_tests; EXTERNAL = (Get-IcxExternalPolicy $State)
        ROUND = [string]$round; DEFECTS_DIR = "$sub/round-$round"; ROUND_DIR = "$sub/round-$round"
    }
    foreach ($k in $values.Keys) { $tpl = $tpl.Replace('{{' + $k + '}}', $values[$k]) }
    if ($script:Headless) { $tpl += "`n" + (Get-IcxHeadlessPolicy) }
    return $tpl
}

function Get-IcxHeadlessPolicy {
    return @"
## Headless run (no human is watching)
The operator ($($env:USERNAME)) started an unattended headless run at $(Get-IcxUtc) and authorized
interview mode auto for it. Do not wait for answers. Take a documented position on every
question: record it as ASSUMED with consentBy: auto-mode (headless run started by the
operator), consentAt, the rejected alternative, the cost if wrong and how to reverse it.
Where a hard gate needs a sign-off line, record that auto-mode consent and say plainly that
no human has reviewed it yet. Never write that a human confirmed something.
Return "needs_input" ONLY for blockers no assumption can solve (missing tool or licence,
missing credential, requirements that contradict each other).
"@
}

function New-IcxMessage($State, [string]$Stage, [string]$Kind, [string]$Body) {
    $result = ".icx/results/stage-$Stage.json"
    switch ($Kind) {
        'resume'   { $head = "The previous run of stage $Stage stopped before it finished (reason: $Body). Continue stage $Stage exactly where you left off. First check what already exists on disk (files, git log, docs/progress/RESUME.md); do not redo or re-apply finished work, especially model changes." }
        'answers'  { $head = "The human operator answered your questions in the ICX console. These are real human confirmations: record them in PROJECT.md as CONFIRMED (consentBy: operator via ICX console, consentAt: $(Get-IcxUtc)). Then continue stage $Stage.`n`nANSWERS:`n$Body" }
        'feedback' { $head = "The human operator reviewed your stage $Stage output and asks for these changes. Apply them within stage $Stage only, then re-run the stage gate.`n`nFEEDBACK:`n$Body" }
        'approve'  { $head = "The human operator APPROVED stage $Stage in the ICX console at $(Get-IcxUtc). Record this sign-off as CONFIRMED (consentBy: operator via ICX console) exactly where the toolkit's interview protocol / gate expects it. Do not start the next stage. Re-run bin/gate-check.sh for stage $Stage." }
        'gatefix'  { $head = "The toolkit gate for stage $Stage did not pass. Repair what belongs to stage $Stage only (do not start the next stage), then re-run bin/gate-check.sh for stage $Stage.`n`nGATE OUTPUT (stage lines):`n$Body" }
        'fresh'    { $head = "A previous attempt of stage $Stage was interrupted and its conversation could not be restored. Inspect existing artifacts first and continue the stage from where the files show it stopped. Original stage instructions follow.`n`n$Body" }
    }
    if ($script:Headless -and $Kind -ne 'fresh') { $head += "`n`n" + (Get-IcxHeadlessPolicy) }
    return "$head`n`nWhen you stop, ALWAYS write $result as JSON {""status"": ""ready""|""needs_input""|""failed"", ""summary"": ""..."", ""questions"": [""...""]} and end your reply with the same JSON."
}

# ---------------------------------------------------------------- cost, tokens, budget
function Initialize-IcxStateFields($State, $Cfg) {
    $defaults = @{ max_total_eur = [double]$Cfg.max_total_eur; budget_warned = 0; total_cost_usd = 0.0
        tokens = [pscustomobject]@{ input = 0; output = 0; cache_read = 0; cache_write = 0 }
        allow_marketplace = $true; allow_npm = $true; defect_round = 0; enhance_round = 0 }
    foreach ($k in $defaults.Keys) { if (-not $State.PSObject.Properties[$k]) { $State | Add-Member -NotePropertyName $k -NotePropertyValue $defaults[$k] } }
    foreach ($st in $State.stages) {
        if (-not $st.PSObject.Properties['tokens']) { $st | Add-Member -NotePropertyName tokens -NotePropertyValue ([pscustomobject]@{ input = 0; output = 0; cache_read = 0; cache_write = 0 }) }
    }
}

function Get-IcxRate($Cfg) { $r = [double]$Cfg.usd_to_eur; if ($r -le 0) { $r = 0.87 }; return $r }
function Get-IcxSpentEur($Cfg, $State) { return [math]::Round([double]$State.total_cost_usd * (Get-IcxRate $Cfg), 2) }

function Get-IcxRunModelUsage($Result) {
    # Usage of THIS run only, all models incl. subagents. (total_cost_usd is cumulative for a
    # resumed session, so adding it per run over-counts: stage 5 of PredictiveMaintenance showed
    # USD 68 instead of the real 20.)
    if (-not $Result) { return $null }
    foreach ($p in 'model_usage_since_last_result', 'modelUsage') {
        if ($Result.PSObject.Properties[$p] -and $Result.$p) {
            $u = [pscustomobject]@{ input = 0; output = 0; cache_read = 0; cache_write = 0; cost = 0.0 }
            foreach ($m in $Result.$p.PSObject.Properties) {
                $v = $m.Value
                if ($v.PSObject.Properties['inputTokens'])              { $u.input += [long]$v.inputTokens }
                if ($v.PSObject.Properties['outputTokens'])             { $u.output += [long]$v.outputTokens }
                if ($v.PSObject.Properties['cacheReadInputTokens'])     { $u.cache_read += [long]$v.cacheReadInputTokens }
                if ($v.PSObject.Properties['cacheCreationInputTokens']) { $u.cache_write += [long]$v.cacheCreationInputTokens }
                if ($v.PSObject.Properties['costUSD'])                  { $u.cost += [double]$v.costUSD }
            }
            if ($p -eq 'model_usage_since_last_result') { return $u }
            return $null   # modelUsage is cumulative for the session: only usable via the delta below
        }
    }
    return $null
}

function Get-IcxUsage($Result) {
    $u = [pscustomobject]@{ input = 0; output = 0; cache_read = 0; cache_write = 0 }
    $mu = Get-IcxRunModelUsage $Result
    if ($mu) { foreach ($k in 'input','output','cache_read','cache_write') { $u.$k = $mu.$k }; return $u }
    if (-not $Result -or -not $Result.PSObject.Properties['usage'] -or -not $Result.usage) { return $u }
    $x = $Result.usage
    if ($x.PSObject.Properties['input_tokens'])                { $u.input = [long]$x.input_tokens }
    if ($x.PSObject.Properties['output_tokens'])               { $u.output = [long]$x.output_tokens }
    if ($x.PSObject.Properties['cache_read_input_tokens'])     { $u.cache_read = [long]$x.cache_read_input_tokens }
    if ($x.PSObject.Properties['cache_creation_input_tokens']) { $u.cache_write = [long]$x.cache_creation_input_tokens }
    return $u
}

function Get-IcxUsageCostUsd($Cfg, $Usage) {
    $p = $Cfg.price_usd_per_mtok
    if (-not $p) { return 0.0 }
    return ($Usage.input * [double]$p.input + $Usage.output * [double]$p.output +
            $Usage.cache_read * [double]$p.cache_read + $Usage.cache_write * [double]$p.cache_write) / 1e6
}

function Add-IcxTokens($Target, $Usage) {
    foreach ($k in 'input','output','cache_read','cache_write') { $Target.tokens.$k = [long]$Target.tokens.$k + [long]$Usage.$k }
}

function Format-IcxTokens($T) {
    $sum = [long]$T.input + [long]$T.output + [long]$T.cache_read + [long]$T.cache_write
    return ('{0:N1}M tokens (in {1:N2}M, cache-read {2:N1}M, cache-write {3:N2}M, out {4:N2}M)' -f ($sum / 1e6), ($T.input / 1e6), ($T.cache_read / 1e6), ($T.cache_write / 1e6), ($T.output / 1e6))
}

# Spending cap for the next run segment, in USD for Claude Code's --max-budget-usd.
function Get-IcxSegmentBudgetUsd($Cfg, $State) {
    $rate = Get-IcxRate $Cfg
    $eur = [double]$Cfg.step_budget_eur
    $cap = [double]$State.max_total_eur
    if ($cap -gt 0) {
        $left = $cap - (Get-IcxSpentEur $Cfg $State)
        if ($eur -le 0 -or $left -lt $eur) { $eur = $left }
    }
    if ($eur -le 0) { return 0 }
    return [math]::Max(0.25, [math]::Round($eur / $rate, 2))
}

function Test-IcxBudgetWarnings($Cfg, $State) {
    $cap = [double]$State.max_total_eur
    if ($cap -le 0) { return }
    $pct = 100 * (Get-IcxSpentEur $Cfg $State) / $cap
    foreach ($t in 50, 80) {
        if ($pct -ge $t -and [int]$State.budget_warned -lt $t) {
            $State.budget_warned = $t
            Send-IcxNotify $State ("Budget {0}% used: EUR {1:N2} of EUR {2:N0}." -f [int]$pct, (Get-IcxSpentEur $Cfg $State), $cap)
        }
    }
}

# ---------------------------------------------------------------- Claude runner
function Get-IcxFailureKind([string]$Text, [string]$Subtype) {
    $t = "$Subtype $Text"
    if ($t -match 'No conversation found|session.{0,20}not found') { return 'nosession' }
    if ($t -match 'max_budget|budget') { return 'budget' }
    if ($t -match 'max_turns') { return 'maxturns' }
    if ($t -match '(?i)credit balance|billing|insufficient|quota|usage limit|usage_limit|spend(ing)? limit|purchase credits|plan limit|budget_exceeded|exceeded.{0,20}budget') { return 'credit' }
    if ($t -match '(?i)\b429\b|rate.?limit|too many requests') { return 'ratelimit' }
    if ($t -match '(?i)\b40[13]\b|invalid x-api-key|authentication_error|invalid api key|permission_error|not.allowed') { return 'auth' }
    if ($t -match '(?i)not_found_error|model.{0,40}(not found|does not exist|invalid|not available)') { return 'model' }
    if ($t -match '(?i)\b529\b|overloaded|\b50[0-4]\b|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network|fetch failed|connection error|timed? ?out') { return 'transient' }
    return 'unknown'
}

function Format-IcxToolUse($Item) {
    $in = $Item.input; $detail = ''
    foreach ($p in 'command','file_path','pattern','path','description') {
        if ($in -and $in.PSObject.Properties[$p] -and $in.$p) { $detail = [string]$in.$p; break }
    }
    $detail = ($detail -replace '\s+', ' ')
    if ($detail.Length -gt 140) { $detail = $detail.Substring(0, 140) + '...' }
    return "  > $($Item.name) $detail"
}

function Invoke-IcxClaude($Cfg, $State, [string]$Stage, [string]$PromptFile, [string]$SessionId, [bool]$Resume) {
    $claude = Resolve-IcxExe $Cfg.claude
    if (-not $claude) { throw 'Claude Code (claude.exe) was not found. Run script\Setup.ps1.' }
    $rel = $PromptFile.Substring($State.project.Length).TrimStart('\') -replace '\\', '/'
    $cliArgs = @('-p', "Read the file $rel and carry out its instructions exactly.")
    if ($Resume) { $cliArgs += @('--resume', $SessionId) } else { $cliArgs += @('--session-id', $SessionId) }
    $cliArgs += @('--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits')
    if ($State.model)  { $cliArgs += @('--model', [string]$State.model) }
    if ($State.effort) { $cliArgs += @('--effort', [string]$State.effort) }
    $budget = Get-IcxSegmentBudgetUsd $Cfg $State
    if ($budget -gt 0) { $cliArgs += @('--max-budget-usd', ([string]$budget)) }
    if ([int]$Cfg.max_turns -gt 0) { $cliArgs += @('--max-turns', ([string]$Cfg.max_turns)) }
    $tools = 'Read,Edit,Write,MultiEdit,Glob,Grep,Bash,TodoWrite,Skill,Agent'
    # Reading Mendix docs and the official widget sources is allowed only together with widget builds.
    if ((-not $State.PSObject.Properties['allow_npm']) -or $State.allow_npm) { $tools += ',WebFetch(domain:docs.mendix.com),WebFetch(domain:github.com),WebFetch(domain:raw.githubusercontent.com)' }
    $cliArgs += @('--allowedTools', $tools)

    $logDir = Join-Path $State.project '.icx\logs'
    New-Item -ItemType Directory -Path $logDir -Force | Out-Null
    $log = Join-Path $logDir ("stage-$Stage-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.jsonl')
    $beatMin = [double]$Cfg.notify_heartbeat_minutes
    $acc = @{ result = $null; raw = New-Object Text.StringBuilder; session = $SessionId; last = ''; turns = 0; beat = [DateTime]::UtcNow }

    $vars = @{}; foreach ($e in (Get-IcxChildEnv $Cfg $State).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    foreach ($e in (Get-IcxLlmEnv $State).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    $prevEnc = [Console]::OutputEncoding
    Push-Location $State.project
    try {
        [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
        Invoke-IcxWithEnv $vars {
            $ErrorActionPreference = 'Continue'
            & $claude @cliArgs 2>&1 | ForEach-Object {
                $line = if ($_ -is [Management.Automation.ErrorRecord]) { $_.Exception.Message } else { [string]$_ }
                [IO.File]::AppendAllText($log, $line + "`n")
                $o = $null
                if ($line.StartsWith('{')) { try { $o = $line | ConvertFrom-Json } catch { $o = $null } }
                if (-not $o) { if ($line -match 'claude.ai connectors are disabled') { return }; if ($line.Trim()) { [void]$acc.raw.AppendLine($line); Write-Host "  ! $line" -ForegroundColor DarkYellow }; return }
                switch ([string]$o.type) {
                    'system' { if ($o.subtype -eq 'init') { Write-Host "  session $($o.session_id)  model $($o.model)" -ForegroundColor DarkGray; $acc.session = [string]$o.session_id } }
                    'assistant' {
                        $acc.turns++
                        foreach ($item in @($o.message.content)) {
                            if ($item.type -eq 'text' -and $item.text) {
                                $t = ($item.text -replace '\s+', ' ').Trim(); if ($t.Length -gt 300) { $t = $t.Substring(0, 300) + '...' }
                                Write-Host "  $t" -ForegroundColor White
                            } elseif ($item.type -eq 'tool_use') {
                                $f = Format-IcxToolUse $item; $acc.last = $f.Trim()
                                Write-Host $f -ForegroundColor DarkCyan
                            }
                        }
                    }
                    'result' { $acc.result = $o }
                    default { }
                }
                if ($beatMin -gt 0 -and ([DateTime]::UtcNow - $acc.beat).TotalMinutes -ge $beatMin) {
                    $acc.beat = [DateTime]::UtcNow
                    $l = $acc.last; if ($l.Length -gt 90) { $l = $l.Substring(0, 90) + '...' }
                    Send-IcxNotify $State "Stage $Stage still working ($($acc.turns) turns). Last: $l"
                }
            }
            $acc.exit = $LASTEXITCODE
        }
    } finally {
        [Console]::OutputEncoding = $prevEnc
        Pop-Location
        $vars.Clear()
    }
    $r = $acc.result
    $cost = 0.0; $subtype = ''; $text = $acc.raw.ToString(); $isError = $true
    $usage = Get-IcxUsage $r
    $sessionTotal = 0.0
    if ($r) {
        $mu = Get-IcxRunModelUsage $r
        if ($r.PSObject.Properties['total_cost_usd'] -and $r.total_cost_usd) { $sessionTotal = [double]$r.total_cost_usd }
        if ($mu -and $mu.cost -gt 0) { $cost = $mu.cost }
        elseif ($sessionTotal -gt 0) {
            # cumulative for the session: subtract what earlier runs of this session already reported
            $prev = 0.0
            if ($Resume) { $rec0 = $State.stages | Where-Object { $_.id -eq $Stage }; if ($rec0 -and $rec0.PSObject.Properties['session_total_usd']) { $prev = [double]$rec0.session_total_usd } }
            $cost = $sessionTotal; if ($prev -gt 0 -and $prev -le $sessionTotal) { $cost = $sessionTotal - $prev }
        }
        $subtype = [string]$r.subtype
        if ($r.PSObject.Properties['result']) { $text = [string]$r.result + "`n" + $text }
        if ($r.PSObject.Properties['session_id'] -and $r.session_id) { $acc.session = [string]$r.session_id }
        $isError = ($r.is_error -eq $true) -or ($subtype -ne 'success')
    }
    if ($cost -le 0) { $cost = Get-IcxUsageCostUsd $Cfg $usage }
    if ($acc.exit -ne 0 -and -not $r) { $isError = $true }
    $kind = 'ok'; if ($isError) { $kind = Get-IcxFailureKind $text $subtype }
    return [pscustomobject]@{ Ok = (-not $isError); Kind = $kind; Subtype = $subtype; Text = $text.Trim(); Cost = $cost
        SessionTotal = $sessionTotal; Usage = $usage; SessionId = $acc.session; Log = $log; ExitCode = $acc.exit }
}

$script:PauseText = @{
    credit    = 'The LLM credit / usage quota is exhausted.'
    ratelimit = 'LLM rate limit reached (too many tokens or requests per minute).'
    auth      = 'The API key was rejected (401/403).'
    model     = 'The selected model is not available on this endpoint.'
    transient = 'Temporary network or LLM service problem.'
    budget    = 'The per-step spending cap (step_budget_eur) was reached.'
    maxturns  = 'The per-step turn limit (max_turns) was reached.'
    totalcap  = 'The total budget for this app (max_total_eur) is used up.'
    nosession = 'The saved conversation could not be found.'
    unknown   = 'The agent run stopped with an error.'
    interrupted = 'The run was interrupted (Ctrl+C or window closed).'
}

function Wait-IcxMinutes([double]$Minutes, [string]$Why) {
    for ($s = [int]($Minutes * 60); $s -gt 0; $s--) {
        Write-Progress -Activity $Why -Status "$s s left (Ctrl+C to stop; work stays saved)" -SecondsRemaining $s
        Start-Sleep -Seconds 1
    }
    Write-Progress -Activity $Why -Completed
}

function Read-IcxPauseDecision($Cfg, $State, $Rec, [string]$Kind, [string]$Detail) {
    Write-Host ''
    Write-Host "=== PAUSED - stage $($Rec.id) ($($Rec.name)) ===" -ForegroundColor Yellow
    Write-Host "  $($script:PauseText[$Kind])" -ForegroundColor Yellow
    if ($Detail) { $d = $Detail; if ($d.Length -gt 600) { $d = $d.Substring(0, 600) + '...' }; Write-Host "  Detail: $d" -ForegroundColor DarkYellow }
    Write-Host ("  Spent so far: EUR {0:N2} of EUR {1:N0}." -f (Get-IcxSpentEur $Cfg $State), [double]$State.max_total_eur) -ForegroundColor Gray
    Write-Host "  Your work is saved (session $($Rec.session_id)). Continuing resumes the SAME conversation, so tokens already spent are not wasted." -ForegroundColor Green
    if ($Kind -eq 'credit') { Write-Host '  Ask your LLM gateway owner to top up / raise the quota, then press C.' -ForegroundColor White }
    Write-Host '  [C] Continue now (after top-up / fix)      [K] Enter a different API key and continue'
    Write-Host '  [M] Change model and continue              [W] Wait N minutes, then continue automatically'
    Write-Host '  [R] Raise the total budget for this app    [L] Leave paused - resume later from the menu'
    $phone = ("PAUSED stage {0} ({1}): {2} Spent EUR {3:N2} of {4:N0}. Work is saved." -f $Rec.id, $Rec.name, $script:PauseText[$Kind], (Get-IcxSpentEur $Cfg $State), [double]$State.max_total_eur)
    $remote = Wait-IcxOperator $State $phone { [pscustomobject]@{ c = (Read-IcxChoice 'Choice [C]' @('C','K','M','W','R','L') 'C'); n = '' } } {
        param($t)
        if ($t -match '^(c|continue|go)$') { return [pscustomobject]@{ c = 'C'; n = '' } }
        if ($t -match '^(w|wait)\s+(\d+)$') { return [pscustomobject]@{ c = 'W'; n = $Matches[2] } }
        if ($t -match '^(r|budget)\s+(\d+([.,]\d+)?)$') { return [pscustomobject]@{ c = 'R'; n = $Matches[2] } }
        if ($t -match '^(l|leave|stop)$') { return [pscustomobject]@{ c = 'L'; n = '' } }
        return $null
    } "Reply: continue | wait <minutes> | budget <EUR> | stop"
    $c = $remote.c
    if ($remote.n -and $c -eq 'W') { Wait-IcxMinutes ([double]$remote.n) 'Waiting before resuming (from LINE)'; return 'continue' }
    if ($remote.n -and $c -eq 'R') { $State.max_total_eur = [double]($remote.n -replace ',', '.'); Save-IcxState $State; return 'continue' }
    switch ($c) {
        'K' { [void](Request-IcxApiKey $State.model -ForceNew); return 'continue' }
        'M' { Select-IcxModel $State; return 'continue' }
        'W' { $m = Read-Host 'Minutes to wait [5]'; if (-not ($m -match '^\d+$')) { $m = 5 }; Wait-IcxMinutes ([double]$m) 'Waiting before resuming'; return 'continue' }
        'R' {
            $n = Read-Host ("New total budget in EUR (now {0:N0})" -f [double]$State.max_total_eur)
            if ($n -match '^\d+([.,]\d+)?$') { $State.max_total_eur = [double]($n -replace ',', '.'); Save-IcxState $State }
            return 'continue'
        }
        'L' { return 'leave' }
        default { return 'continue' }
    }
}

# Headless: never ask. Wait out credit/rate limits (with notifications) and continue; stop
# only for things a person must fix (key, model, total budget) or after waiting too long.
function Get-IcxHeadlessDecision($Cfg, $State, $Rec, [string]$Kind, [string]$Detail) {
    $key = "$($Rec.id)"
    if (-not $script:HeadlessWaits) { $script:HeadlessWaits = @{} }
    if (-not $script:HeadlessWaits.ContainsKey($key)) { $script:HeadlessWaits[$key] = @{ minutes = 0.0; unknown = 0 } }
    $w = $script:HeadlessWaits[$key]
    $maxMin = 60 * [double]$Cfg.headless_max_wait_hours
    switch ($Kind) {
        { $_ -in 'budget', 'maxturns' } { return 'continue' }   # segment caps; the total budget still applies
        { $_ -in 'auth', 'model', 'totalcap' } {
            Send-IcxNotify $State "STOPPED at stage $($Rec.id): $($script:PauseText[$Kind]) Fix it, then run ICX again; the step resumes where it stopped."
            return 'leave'
        }
        default {
            if ($Kind -eq 'unknown') { $w.unknown++; if ($w.unknown -gt 3) { Send-IcxNotify $State "STOPPED at stage $($Rec.id) after repeated errors. Check .icx\logs. Resume with ICX."; return 'leave' } }
            $wait = [double]$Cfg.headless_wait_minutes; if ($Kind -eq 'ratelimit') { $wait = [math]::Min(2, $wait) }
            if ($w.minutes + $wait -gt $maxMin) { Send-IcxNotify $State "STOPPED at stage $($Rec.id): still '$Kind' after $([int]$w.minutes) min. Resume with ICX after fixing."; return 'leave' }
            $w.minutes += $wait
            Send-IcxNotify $State "PAUSED stage $($Rec.id): $($script:PauseText[$Kind]) Retrying in $wait min (work is saved)."
            Wait-IcxMinutes $wait "Headless: waiting ($Kind)"
            return 'continue'
        }
    }
}

function Select-IcxModel($State) {
    $list = @('claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5')
    if ($script:AvailableModels) { $list = @($script:AvailableModels) }
    for ($i = 0; $i -lt $list.Count; $i++) { Write-Host ("  {0}. {1}" -f ($i + 1), $list[$i]) }
    $a = (Read-Host "Model number or id [keep $($State.model)]").Trim()
    if ($a -match '^\d+$' -and [int]$a -ge 1 -and [int]$a -le $list.Count) { $State.model = $list[[int]$a - 1] }
    elseif ($a) { $State.model = $a }
    if ($State.model -notmatch '^claude') { Write-Icx "  Warning: '$($State.model)' is not a Claude model. Claude Code and the toolkit are built for Claude; other models work only if the gateway translates them, and results are untested." Yellow }
    Save-IcxState $State
    Write-Icx "Model: $($State.model)" Green
}

function Read-IcxStageResult($State, [string]$Stage, [string]$FinalText) {
    $file = Join-Path $State.project ".icx\results\stage-$Stage.json"
    $obj = $null
    if (Test-Path -LiteralPath $file) { try { $obj = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json } catch { } }
    if (-not $obj -and $FinalText -match '(?s)\{\s*"status".*\}') { try { $obj = $Matches[0] | ConvertFrom-Json } catch { } }
    if (-not $obj) { $obj = [pscustomobject]@{ status = 'unknown'; summary = $FinalText; questions = @() } }
    return $obj
}

# Runs one agent step for a stage and keeps going through pauses until it finishes or is left paused.
function Invoke-IcxStep($Cfg, $State, [string]$Stage, [string]$Kind, [string]$Body = '') {
    Initialize-IcxStateFields $State $Cfg
    $rec = Get-IcxStageRecord $State $Stage
    if (-not $script:ApiKey) { [void](Request-IcxApiKey $State.model) }
    $promptDir = Join-Path $State.project '.icx\prompts'
    $resume = $true
    if ($Kind -eq 'start') {
        $rec.session_id = [guid]::NewGuid().ToString(); $resume = $false
        Install-IcxBuiltinSkills $State.project
        $text = New-IcxStagePrompt $Cfg $State $Stage
        Send-IcxNotify $State "Stage $Stage ($($rec.name)) started."
    } else {
        if (-not $rec.session_id) { throw "Stage $Stage has no saved session to continue. Run it first." }
        $text = New-IcxMessage $State $Stage $Kind $Body
    }
    $retries = 0; $label = $Kind
    while ($true) {
        # ---- total budget guard (before spending anything)
        $failKind = $null; $outcome = $null
        if ([double]$State.max_total_eur -gt 0 -and (Get-IcxSpentEur $Cfg $State) -ge [double]$State.max_total_eur) { $failKind = 'totalcap' }
        if (-not $failKind) {
            $pf = Join-Path $promptDir ("stage-$Stage-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + "-$label.md")
            Write-IcxFile $pf $text
            $resultFile = Join-Path $State.project ".icx\results\stage-$Stage.json"
            if (Test-Path -LiteralPath $resultFile) { Remove-Item -LiteralPath $resultFile -Force }
            $rec.status = 'running'; $rec.runs = [int]$rec.runs + 1; $rec.pause_reason = ''
            Save-IcxState $State
            Write-IcxTitle "Stage $Stage - $($rec.name) ($label) | model $($State.model) | Ctrl+C pauses safely"
            try {
                if ($resume) { [void](Restore-IcxSession $State $rec.session_id) }
                $outcome = Invoke-IcxClaude $Cfg $State $Stage $pf $rec.session_id $resume
            } finally {
                try { $sidA = $rec.session_id; if ($outcome -and $outcome.SessionId) { $sidA = $outcome.SessionId }; Save-IcxSessionArchive $State $sidA } catch { }
                if (-not $outcome) {
                    $rec.status = 'paused'; $rec.pause_reason = $script:PauseText['interrupted']; Save-IcxState $State
                    Write-Host "`nPaused. Your work is saved; choose 'Continue paused step' later." -ForegroundColor Yellow
                }
            }
            $rec.cost_usd = [math]::Round([double]$rec.cost_usd + $outcome.Cost, 4)
            $State.total_cost_usd = [math]::Round([double]$State.total_cost_usd + $outcome.Cost, 4)
            Add-IcxTokens $rec $outcome.Usage; Add-IcxTokens $State $outcome.Usage
            if ($outcome.SessionId) { $rec.session_id = $outcome.SessionId }
            if ($outcome.SessionTotal -gt 0) { $rec | Add-Member -NotePropertyName session_total_usd -NotePropertyValue $outcome.SessionTotal -Force }
            $rate = Get-IcxRate $Cfg
            Write-Icx ("  this run: EUR {0:N2}   stage: EUR {1:N2}   app: EUR {2:N2} of {3:N0}   {4}" -f ($outcome.Cost * $rate), ($rec.cost_usd * $rate), (Get-IcxSpentEur $Cfg $State), [double]$State.max_total_eur, (Format-IcxTokens $State.tokens)) DarkGray
            Save-IcxState $State
            try { [void](Write-IcxCostReport $Cfg $State -Quiet) } catch { Write-Icx "  (cost report not updated: $($_.Exception.Message))" DarkYellow }
            Test-IcxBudgetWarnings $Cfg $State

            if ($outcome.Ok) {
                $res = Read-IcxStageResult $State $Stage $outcome.Text
                $rec.summary = [string]$res.summary
                $rec.questions = @($res.questions | Where-Object { $_ })
                switch ([string]$res.status) {
                    'needs_input' { $rec.status = 'needs_input' }
                    'failed'      { $rec.status = 'review'; $rec.summary = "AGENT REPORTS FAILURE: $($res.summary)" }
                    default       { $rec.status = 'review' }
                }
                Save-IcxState $State
                Show-IcxStageOutcome $State $rec
                if ($rec.status -eq 'review') {
                    if ($Stage -in @('D', 'E', 'M', 'U')) {
                        # No toolkit gate for rounds and the memory hand-over: the agent's own checks are in its report; you review it.
                        $v = 'PASS'; if ([string]$res.status -eq 'failed') { $v = 'FAIL' }
                        $rec.gate = $v; Save-IcxState $State
                    } else { $v = Invoke-IcxGate $Cfg $State $Stage }
                    Send-IcxNotify $State ("Stage {0} ({1}) finished: gate {2}. Stage EUR {3:N2}, app EUR {4:N2}." -f $Stage, $rec.name, $v, ($rec.cost_usd * $rate), (Get-IcxSpentEur $Cfg $State))
                } else {
                    if (-not (Test-IcxRemoteEnabled)) { Send-IcxNotify $State "Stage $Stage needs your answers ($(@($rec.questions).Count) question(s)). Open ICX: Answer agent questions." }
                }
                return
            }
            $failKind = $outcome.Kind
        }

        # ---- failure: never discard the session; pause, then continue or leave.
        if ($failKind -eq 'nosession') {
            Write-Icx '  Saved conversation not found; starting a fresh conversation that continues from the files on disk.' Yellow
            $rec.session_id = [guid]::NewGuid().ToString(); $resume = $false
            $text = New-IcxMessage $State $Stage 'fresh' (New-IcxStagePrompt $Cfg $State $Stage); $label = 'fresh'
            continue
        }
        $detail = ''; if ($outcome) { $detail = $outcome.Text }
        $rec.status = 'paused'; $rec.pause_reason = $script:PauseText[$failKind]; Save-IcxState $State
        if ($failKind -eq 'transient' -and $retries -lt [int]$Cfg.transient_retries) {
            $retries++; $wait = 30 * [math]::Pow(2, $retries - 1)
            Write-Icx "  $($script:PauseText[$failKind]) Automatic retry $retries/$($Cfg.transient_retries) in $wait s (Ctrl+C to stop; work stays saved)..." Yellow
            Start-Sleep -Seconds $wait
        } else {
            if ($script:Headless) { $decision = Get-IcxHeadlessDecision $Cfg $State $rec $failKind $detail }
            else {
                if (-not (Test-IcxRemoteEnabled)) { Send-IcxNotify $State "PAUSED stage ${Stage}: $($script:PauseText[$failKind]) Waiting for you in the ICX window." }
                $decision = Read-IcxPauseDecision $Cfg $State $rec $failKind $detail
            }
            if ($decision -eq 'leave') { Write-Icx 'Left paused. Nothing is lost.' Yellow; return }
            $retries = 0
        }
        $resume = $true
        $text = New-IcxMessage $State $Stage 'resume' $script:PauseText[$failKind]; $label = 'resume'
    }
}

function Show-IcxStageOutcome($State, $Rec) {
    Write-IcxTitle "Stage $($Rec.id) - $($Rec.name): $($Rec.status)"
    if ($Rec.summary) { Write-Host $Rec.summary -ForegroundColor White }
    if (@($Rec.questions).Count) {
        Write-Host "`nQuestions from the agent:" -ForegroundColor Yellow
        $i = 0; foreach ($q in $Rec.questions) { $i++; Write-Host "  Q$i. $q" -ForegroundColor Yellow }
        Write-Host "`nChoose 'Answer agent questions' in the menu. The answers continue the same conversation." -ForegroundColor Green
    }
}

# ---------------------------------------------------------------- gate, approval, build
function Invoke-IcxGate($Cfg, $State, [string]$Stage) {
    if ($script:DemoMode) { (Get-IcxStageRecord $State $Stage).gate = 'PASS'; Save-IcxState $State; Write-Icx "  Gate stage ${Stage}: PASS (rehearsal)" DarkGray; return 'PASS' }
    Write-Icx "`nRunning toolkit gate check for stage $Stage (local script, no AI tokens)..." Cyan
    $r = Invoke-IcxBash $Cfg $State @((ConvertTo-BashPath (Join-Path $Cfg.toolkit_dir 'bin/gate-check.sh')), (ConvertTo-BashPath $State.project), $Stage) $State.project (Join-Path $State.project ".icx\logs\gate-$Stage.log")
    $clean = $r.Output -replace "\x1b\[[0-9;]*m", ''
    $verdict = 'UNKNOWN'
    if ($clean -match "(?m)^\s*Stage $([regex]::Escape($Stage))(?: \([^)\r\n]+\))?:\s*(PASS|PENDING|FAIL|WAIVED|MANUAL)") { $verdict = $Matches[1] }
    $lines = @($clean -split "`n" | Where-Object { $_.Trim() })
    $lines | Where-Object { $_ -match '^\s*(Stage [P0-9]|Summary:|Next up:)' } | ForEach-Object { $t = $_.Trim(); if ($t.Length -gt 240) { $t = $t.Substring(0, 240) + '...' }; Write-Host "  $t" -ForegroundColor DarkGray }
    $color = 'Yellow'; if ($verdict -eq 'PASS') { $color = 'Green' } elseif ($verdict -eq 'FAIL') { $color = 'Red' }
    Write-Host "Gate verdict for stage ${Stage}: $verdict  (full log: .icx\logs\gate-$Stage.log)" -ForegroundColor $color
    $rec = Get-IcxStageRecord $State $Stage
    $rec.gate = $verdict; Save-IcxState $State
    return $verdict
}

function Approve-IcxStage($Cfg, $State, $Rec, [switch]$Remote) {
    $ErrorActionPreference = 'Continue'
    Write-IcxTitle "Approve stage $($Rec.id) - $($Rec.name)"
    $via = ''; if ($Remote) { $via = ' via LINE' }
    if ($Rec.gate -ne 'PASS') {
        Write-Icx "The gate verdict is '$($Rec.gate)'. Hard-gate stages need your sign-off recorded before the gate can PASS." Yellow
        if ($Remote -or (Read-IcxYesNo 'Ask the agent to record your sign-off and re-check the gate (small token cost)?' $true)) {
            Add-Content -LiteralPath (Join-Path $State.project '.icx\decisions.md') -Value "- $(Get-IcxUtc) Stage $($Rec.id) ($($Rec.name)) APPROVED by operator $($env:USERNAME)$via." -Encoding UTF8
            Invoke-IcxStep $Cfg $State $Rec.id 'approve'
            if ($Rec.status -ne 'review') { return }
            if ($Rec.gate -ne 'PASS') {
                $anyway = Wait-IcxOperator $State "Stage $($Rec.id): your sign-off is recorded, but the gate is still '$($Rec.gate)'." { Read-IcxYesNo "Gate is still '$($Rec.gate)'. Approve anyway and move on?" $false } {
                    param($t) if ($t -match '^(approve anyway|yes|y)$') { $true } elseif ($t -match '^(no|n|stop)$') { $false } else { $null } } 'Reply: approve anyway | no'
                if (-not $anyway) { return }
            }
        } elseif (-not (Read-IcxYesNo 'Approve without a passing gate?' $false)) { return }
    } else {
        Add-Content -LiteralPath (Join-Path $State.project '.icx\decisions.md') -Value "- $(Get-IcxUtc) Stage $($Rec.id) ($($Rec.name)) APPROVED by operator $($env:USERNAME)$via (gate PASS)." -Encoding UTF8
    }
    $Rec.status = 'approved'; Save-IcxState $State
    Write-Icx "Stage $($Rec.id) approved." Green
    [void](Save-IcxCheckpoint $Cfg $State "ICX: stage $($Rec.id) approved")
}

function Invoke-IcxGitCommit($Cfg, $State, [string]$Message) {
    $vars = @{}; foreach ($e in (Get-IcxChildEnv $Cfg $State).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    Invoke-IcxWithEnv $vars {
        $ErrorActionPreference = 'Continue'
        & $Cfg.git -C $State.project add -A 2>&1 | Out-Null
        $script:__out = (& $Cfg.git -C $State.project -c user.name=ICX -c user.email=icx@localhost commit -q -m $Message 2>&1 | ForEach-Object { ConvertTo-IcxLine $_ }) -join "`n"
        $script:__code = $LASTEXITCODE
    }
    return [pscustomobject]@{ ExitCode = $script:__code; Output = $script:__out }
}

# Local git checkpoint (never pushed). The toolkit's pre-commit hook refuses a model that
# has not passed its mxbuild gate; run bin/verify-model.sh once (no tokens) and retry.
function Save-IcxCheckpoint($Cfg, $State, [string]$Message) {
    if ($script:DemoMode) { return $true }
    $ErrorActionPreference = 'Continue'
    $r = Invoke-IcxGitCommit $Cfg $State $Message
    if ($r.ExitCode -ne 0 -and $r.Output -match 'nothing to commit') { return $true }
    if ($r.ExitCode -ne 0 -and $r.Output -match 'UNVERIFIED|verify-model') {
        Write-Icx '  Verifying the model with MxBuild (bin/verify-model.sh, no tokens, ~1-3 min)...' Cyan
        $v = Invoke-IcxBash $Cfg $State @('bin/verify-model.sh') $State.project (Join-Path $State.project '.icx\logs\verify-model.log')
        if ($v.ExitCode -ne 0) { ($v.Output -split "`n" | Select-Object -Last 8) | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkYellow } }
        $r = Invoke-IcxGitCommit $Cfg $State $Message
    }
    if ($r.ExitCode -eq 0) { Write-Icx "  Git checkpoint saved: $Message" DarkGray; return $true }
    Write-Icx '  WARNING: git checkpoint not saved (work on disk is intact):' Yellow
    ($r.Output -split "`n" | Select-Object -Last 6) | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkYellow }
    return $false
}

function Invoke-IcxPackage($Cfg, $State) {
    $ErrorActionPreference = 'Continue'
    Write-IcxTitle 'Build deployment package (.mda) with MxBuild (no AI tokens)'
    $out = Join-Path $State.project ("deployment\" + $State.app + '.mda')
    New-Item -ItemType Directory -Path (Split-Path $out) -Force | Out-Null
    $java = Join-Path $Cfg.java_home 'bin\java.exe'
    & $Cfg.mxbuild --target=package "--output=$out" "--java-home=$($Cfg.java_home)" "--java-exe-path=$java" $State.mpr 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
    if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $out)) { Write-Icx "Package: $out" Green } else { Write-Icx "MxBuild failed (exit $LASTEXITCODE)." Red }
}

function Start-IcxInteractive($Cfg, $State, $Rec) {
    $ErrorActionPreference = 'Continue'
    $claude = Resolve-IcxExe $Cfg.claude
    if (-not $script:ApiKey) { [void](Request-IcxApiKey $State.model) }
    $vars = @{}; foreach ($e in (Get-IcxChildEnv $Cfg $State).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    foreach ($e in (Get-IcxLlmEnv $State).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    $a = @()
    if ($Rec -and $Rec.session_id -and (Read-IcxYesNo "Open stage $($Rec.id)'s conversation (session $($Rec.session_id))?" $true)) {
        if (Restore-IcxSession $State $Rec.session_id) { $a += @('--resume', $Rec.session_id) }
        else { Write-Icx '  That conversation no longer exists; opening a new one (the project files hold the memory).' Yellow }
    }
    if ($State.model) { $a += @('--model', $State.model) }
    Write-Icx 'Opening interactive Claude Code in the project. Type /exit to return to ICX. (Spend here is not counted by ICX.)' Cyan
    Push-Location $State.project
    try { Invoke-IcxWithEnv $vars { & $claude @a } } finally { Pop-Location; $vars.Clear() }
    if ($Rec -and $Rec.session_id) { try { Save-IcxSessionArchive $State $Rec.session_id } catch { } }
    Write-Icx 'Tip: if you changed the app here, run .\ICX.ps1 -RefreshMemory so docs/APP-MEMORY.md stays correct.' DarkGray
    if ($Rec -and $Rec.status -in @('paused','needs_input')) { Write-Icx 'If you finished the step interactively, use "Run gate check" then "Approve".' DarkGray }
}

function Show-IcxStatus($State) {
    $cfg = $script:Cfg
    Initialize-IcxStateFields $State $cfg
    $rate = Get-IcxRate $cfg
    Write-IcxTitle "$($State.app)  |  $($State.project)"
    Write-Icx ("Endpoint: {0}  Model: {1}  Effort: {2}  Interview: {3}  Documents: {4}" -f (Get-IcxBaseUrl), $State.model, $State.effort, $State.interview_mode, $State.documents) Gray
    Write-Icx ("Spent: EUR {0:N2} of EUR {1:N0} budget   {2}" -f (Get-IcxSpentEur $cfg $State), [double]$State.max_total_eur, (Format-IcxTokens $State.tokens)) Gray
    foreach ($st in $State.stages) {
        $info = Get-IcxStageInfo $st.id
        $gate = ''; if ($st.gate) { $gate = "gate $($st.gate)" }
        $color = switch ($st.status) { 'approved' { 'Green' } 'review' { 'Cyan' } 'needs_input' { 'Yellow' } 'paused' { 'Yellow' } default { 'Gray' } }
        $hg = ' '; if ($info.HardGate) { $hg = '*' }
        $tok = [long]$st.tokens.input + [long]$st.tokens.output + [long]$st.tokens.cache_read + [long]$st.tokens.cache_write
        Write-Host ("  {0}{1} {2,-26} {3,-12} {4,-14} EUR {5,7:N2}  {6,6:N1}M tok" -f $st.id, $hg, $st.name, $st.status, $gate, ([double]$st.cost_usd * $rate), ($tok / 1e6)) -ForegroundColor $color
        if ($st.status -eq 'paused' -and $st.pause_reason) { Write-Host "       paused: $($st.pause_reason)" -ForegroundColor DarkYellow }
    }
    Write-Icx '  (* = hard gate: your explicit approval is required)' DarkGray
}

# ---------------------------------------------------------------- notifications (LINE, WhatsApp, Teams)
# Settings incl. tokens are stored DPAPI-encrypted for this Windows user only. Messages carry
# only status text (app, stage, verdict, cost), never requirement content or keys.
function Get-IcxNotifySettings {
    if ($script:NotifySettings) { return $script:NotifySettings }
    if (-not (Test-Path -LiteralPath $script:NotifyFile)) { return $null }
    try {
        $sec = Get-Content -LiteralPath $script:NotifyFile -Raw | ConvertTo-SecureString
        $script:NotifySettings = (ConvertFrom-IcxSecure $sec) | ConvertFrom-Json
    } catch { return $null }
    return $script:NotifySettings
}

function Save-IcxNotifySettings($Settings) {
    $json = $Settings | ConvertTo-Json -Compress
    Write-IcxFile $script:NotifyFile (ConvertTo-SecureString $json -AsPlainText -Force | ConvertFrom-SecureString)
    $script:NotifySettings = $Settings
}

function Invoke-IcxNotifyHttp([string]$Method, [string]$Uri, [hashtable]$Headers, $BodyObject) {
    $p = @{ Uri = $Uri; Method = $Method; TimeoutSec = 15; UseBasicParsing = $true }
    if ($Headers) { $p['Headers'] = $Headers }
    if ($null -ne $BodyObject) {
        $p['Body'] = [Text.Encoding]::UTF8.GetBytes(($BodyObject | ConvertTo-Json -Depth 10 -Compress))
        $p['ContentType'] = 'application/json; charset=utf-8'
    }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest @p | Out-Null
}

function Send-IcxNotify($State, [string]$Text) {
    if ($env:MXA_NOTIFY -eq 'hub') { return }   # MxAgentic is the only LINE client
    $s = Get-IcxNotifySettings
    if (-not $s -or -not $s.provider -or $s.provider -eq 'none') { return }
    $app = ''; if ($State) { $app = " $($State.app)" }
    $msg = "[ICX$app] $Text"
    if ($msg.Length -gt 4900) { $msg = $msg.Substring(0, 4900) + ' ...' }
    try {
        switch ([string]$s.provider) {
            { $_ -in @('line', 'line2') } {
                Invoke-IcxNotifyHttp 'Post' 'https://api.line.me/v2/bot/message/push' @{ Authorization = "Bearer $($s.token)" } @{ to = $s.to; messages = @(@{ type = 'text'; text = $msg }) }
            }
            'whatsapp' {
                $ver = 'v21.0'; if ($s.graph_version) { $ver = $s.graph_version }
                Invoke-IcxNotifyHttp 'Post' "https://graph.facebook.com/$ver/$($s.phone_number_id)/messages" @{ Authorization = "Bearer $($s.token)" } @{ messaging_product = 'whatsapp'; to = $s.to; type = 'text'; text = @{ body = $msg } }
            }
            'callmebot' {
                $q = 'phone=' + [Uri]::EscapeDataString($s.to) + '&text=' + [Uri]::EscapeDataString($msg) + '&apikey=' + [Uri]::EscapeDataString($s.token)
                Invoke-IcxNotifyHttp 'Get' "https://api.callmebot.com/whatsapp.php?$q" $null $null
            }
            'teams' {
                $card = @{ type = 'message'; attachments = @(@{ contentType = 'application/vnd.microsoft.card.adaptive'
                    content = @{ type = 'AdaptiveCard'; version = '1.4'; body = @(@{ type = 'TextBlock'; text = $msg; wrap = $true }) } }) }
                Invoke-IcxNotifyHttp 'Post' ([string]$s.webhook) $null $card
            }
        }
    } catch {
        # A failed notification must never stop generation. Log without secrets.
        try { Add-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'ICX\notify-errors.log') -Value "$(Get-IcxUtc) $($s.provider): $($_.Exception.Message)" } catch { }
    }
}

function Set-IcxNotify {
    Write-IcxTitle 'Phone / chat notifications'
    Write-Icx '  1. LINE        (LINE Official Account + Messaging API: channel access token + your user ID)' Gray
    Write-Icx '  2. WhatsApp    (Meta WhatsApp Cloud API: access token + phone number ID + your number)' Gray
    Write-Icx '  3. WhatsApp    (CallMeBot, free personal use: your number + CallMeBot API key)' Gray
    Write-Icx '  4. MS Teams    (Workflows "post to a channel when a webhook request is received" URL)' Gray
    Write-Icx '  5. LINE two-way (answer questions and approve stages from LINE; needs the relay, see docs\LINE-Setup.md)' Gray
    Write-Icx '  0. Off' Gray
    $c = Read-IcxChoice 'Provider' @('0','1','2','3','4','5')
    if ($c -eq '5') { Set-IcxLineTwoWay; return }
    $plain = { param($p) ConvertFrom-IcxSecure (Read-Host $p -AsSecureString) }
    switch ($c) {
        '0' { $s = [pscustomobject]@{ provider = 'none' } }
        '1' { $s = [pscustomobject]@{ provider = 'line'; token = (& $plain 'Channel access token (hidden)'); to = (Read-Host 'Your LINE user ID (U...)').Trim() } }
        '2' { $s = [pscustomobject]@{ provider = 'whatsapp'; token = (& $plain 'Access token (hidden)'); phone_number_id = (Read-Host 'Phone number ID').Trim()
                  to = (Read-Host 'Your WhatsApp number, digits with country code (e.g. 66812345678)').Trim(); graph_version = 'v21.0' } }
        '3' { $s = [pscustomobject]@{ provider = 'callmebot'; to = (Read-Host 'Your WhatsApp number with + and country code (e.g. +66812345678)').Trim(); token = (& $plain 'CallMeBot API key (hidden)') } }
        '4' { $s = [pscustomobject]@{ provider = 'teams'; webhook = (& $plain 'Workflow webhook URL (hidden)') } }
    }
    Save-IcxNotifySettings $s
    Write-Icx "Saved (encrypted for this Windows user): $($script:NotifyFile)" Green
    if ($s.provider -ne 'none' -and (Read-IcxYesNo 'Send a test message now?' $true)) {
        Remove-Item -LiteralPath (Join-Path $env:LOCALAPPDATA 'ICX\notify-errors.log') -ErrorAction SilentlyContinue
        Send-IcxNotify $null 'Test message: notifications are working.'
        $err = Join-Path $env:LOCALAPPDATA 'ICX\notify-errors.log'
        if (Test-Path -LiteralPath $err) { Write-Icx "Sending failed: $(Get-Content -LiteralPath $err -Tail 1)" Red } else { Write-Icx 'Sent. Check your phone.' Green }
    }
}

# ---------------------------------------------------------------- LINE two-way (answer the pipeline from your phone)
# Outbound only: ICX pushes messages with the LINE Messaging API and collects your replies from a
# small relay (line-relay\worker.js on Cloudflare Workers) that receives LINE's webhook. Replies are
# accepted only from the LINE user id saved during setup. Settings are DPAPI-encrypted (notify.dat).
$script:DemoMode = $false
function Test-IcxRemoteEnabled { if ($env:MXA_NOTIFY -eq 'hub') { return $false }; $s = Get-IcxNotifySettings; return [bool]($s -and $s.provider -eq 'line2' -and $s.relay -and $s.to) }
function Get-IcxEpochMs { return [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }

function Receive-IcxRemote([long]$SinceMs, [switch]$AnySender) {
    # Returns @({from; text; at}) newer than SinceMs. The relay deletes what it returns.
    $s = Get-IcxNotifySettings
    if (-not $s -or -not $s.relay) { return @() }
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $r = Invoke-RestMethod -Uri ($s.relay.TrimEnd('/') + '/poll') -Headers @{ Authorization = "Bearer $($s.relay_token)" } -TimeoutSec 15 -UseBasicParsing
    } catch {
        try { Add-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'ICX\notify-errors.log') -Value "$(Get-IcxUtc) relay poll: $($_.Exception.Message)" } catch { }
        return @()
    }
    $out = @()
    foreach ($m in @($r)) {
        if (-not $m -or -not $m.PSObject.Properties['text']) { continue }
        if ([long]$m.at -lt $SinceMs) { continue }
        if (-not $AnySender -and [string]$m.from -ne ('line:' + $s.to)) { continue }   # allow-list: only you
        $out += $m
    }
    return $out
}

function Get-IcxStatusLine($State) {
    if (-not $State) { return 'ICX is waiting for your reply.' }
    $cur = @($State.stages | Where-Object { $_.status -ne 'approved' })[0]
    $where = 'all stages approved'; if ($cur) { $where = "stage $($cur.id) $($cur.name): $($cur.status)" }
    $spent = 0.0; if ($script:Cfg) { $spent = Get-IcxSpentEur $script:Cfg $State }
    return ("Status: {0}. Spent EUR {1:N2} of {2:N0}. Waiting for your reply." -f $where, $spent, [double]$State.max_total_eur)
}

# Waits for the operator at the PC keyboard OR in LINE, whichever answers first.
#  $LocalRead   : scriptblock that reads the answer at the console (the normal prompt)
#  $ParseRemote : scriptblock(text) -> result, or $null when the text is not a valid reply
function Wait-IcxOperator($State, [string]$PhoneText, [scriptblock]$LocalRead, [scriptblock]$ParseRemote, [string]$Hint) {
    if (-not (Test-IcxRemoteEnabled)) { return (& $LocalRead) }
    $s = Get-IcxNotifySettings
    $poll = 5; if ($s -and $s.PSObject.Properties['poll_seconds'] -and [double]$s.poll_seconds -ge 2) { $poll = [double]$s.poll_seconds }
    $since = (Get-IcxEpochMs) - 15000
    Send-IcxNotify $State "$PhoneText`n`n$Hint"
    Write-Icx "  Waiting for your answer here OR in LINE ($Hint). Start typing here to answer at the PC." DarkCyan
    $next = Get-Date
    while ($true) {
        $key = $false
        try { $key = [Console]::KeyAvailable } catch { $key = $false }
        if ($key) {
            $r = & $LocalRead
            Send-IcxNotify $State 'Answered at the PC. Continuing.'
            return $r
        }
        if ((Get-Date) -ge $next) {
            $next = (Get-Date).AddSeconds($poll)
            foreach ($m in @(Receive-IcxRemote $since)) {
                $t = ([string]$m.text).Trim()
                if ($t -match '^(status|\?)$') { Send-IcxNotify $State (Get-IcxStatusLine $State); continue }
                $r = & $ParseRemote $t
                if ($null -ne $r) {
                    $show = $t; if ($show.Length -gt 120) { $show = $show.Substring(0, 120) + '...' }
                    Write-Icx "  Answer received from LINE: $show" Green
                    Send-IcxNotify $State 'Received. Continuing.'
                    return $r
                }
                Send-IcxNotify $State "Not understood: '$t'. $Hint"
            }
        }
        Start-Sleep -Milliseconds 250
    }
}

function Set-IcxLineTwoWay {
    Write-IcxTitle 'LINE two-way setup (do docs\LINE-Setup.md parts A-C first: LINE channel + Cloudflare relay)'
    $plain = { param($p) ConvertFrom-IcxSecure (Read-Host $p -AsSecureString) }
    $token = & $plain 'LINE channel access token (long-lived, hidden)'
    $relay = (Read-Host 'Relay URL (e.g. https://icx-line.<your-subdomain>.workers.dev)').Trim().TrimEnd('/')
    if ($relay -notmatch '^https://') { throw 'The relay URL must start with https://' }
    $rt = ConvertFrom-IcxSecure (Read-Host 'Relay token = the RELAY_TOKEN secret you set in Cloudflare (hidden)' -AsSecureString)
    if ($rt.Length -lt 20) { throw 'The relay token must be at least 20 characters (generate one with docs\LINE-Setup.md step C3).' }
    $s = [pscustomobject]@{ provider = 'line2'; token = $token; relay = $relay; relay_token = $rt; to = ''; poll_seconds = 5 }
    $script:NotifySettings = $s
    Write-Icx 'Checking the relay...' Cyan
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-RestMethod -Uri "$relay/poll" -Headers @{ Authorization = "Bearer $rt" } -TimeoutSec 15 -UseBasicParsing | Out-Null
        Write-Icx '  Relay reachable and the token is accepted.' Green
    } catch {
        $script:NotifySettings = $null
        throw "Relay check failed: $($_.Exception.Message). Check the URL, the RELAY_TOKEN secret and the KV binding Q (docs\LINE-Setup.md part C)."
    }
    Write-Icx "`nNow open LINE on your phone and send the message  hello  to your bot (waiting up to 3 minutes)..." White
    $since = (Get-IcxEpochMs) - 120000; $deadline = (Get-Date).AddMinutes(3); $from = $null
    while (-not $from -and (Get-Date) -lt $deadline) {
        foreach ($m in @(Receive-IcxRemote $since -AnySender)) { if ([string]$m.from -like 'line:U*') { $from = ([string]$m.from).Substring(5); break } }
        if (-not $from) { Start-Sleep -Seconds 4 }
    }
    if (-not $from) { $script:NotifySettings = $null; throw 'No message arrived. Check: webhook URL ends with /line, "Use webhook" is ON, you added the bot as a friend. Then run -SetupLine again.' }
    Write-Icx ("  Message received from LINE user {0}...{1}. Only this user can answer ICX." -f $from.Substring(0, 5), $from.Substring($from.Length - 4)) Green
    $s.to = $from
    Save-IcxNotifySettings $s
    Write-Icx "Saved (encrypted for this Windows user): $($script:NotifyFile)" Green
    Test-IcxLine
}

function Test-IcxLine {
    if (-not (Test-IcxRemoteEnabled)) { Write-Icx 'LINE two-way is not set up yet. Run .\ICX.ps1 -SetupLine first.' Yellow; return }
    Write-IcxTitle 'LINE round trip test (no AI tokens)'
    $r = Wait-IcxOperator $null 'ICX test: please reply to this message.' { Read-Host 'Type a reply here (or answer in LINE)' } { param($t) $t } 'Reply with any text, e.g.: hello ICX'
    Write-Icx "Round trip OK. Reply: $r" Green
    Send-IcxNotify $null "Round trip OK. ICX received: $r"
}

# Zero-cost rehearsal of a real stage: a stand-in agent asks two questions, you answer in LINE,
# the same session continues, then you approve in LINE. Proves the command line keeps running.
function Invoke-IcxLineAgentDemo($Cfg, [string]$Dir = '') {
    Write-IcxTitle 'LINE + agent rehearsal (stand-in agent, NO tokens, no Mendix project)'
    if (-not (Test-IcxRemoteEnabled)) { Write-Icx 'LINE two-way is not set up: the demo uses keyboard answers only. Run -SetupLine for the phone test.' Yellow }
    $fake = Join-Path $script:ScriptDir 'tests\fake-claude.ps1'
    $proj = $Dir; if (-not $proj) { $proj = Join-Path ([IO.Path]::GetTempPath()) 'icx-line-demo' }   # never inside mxapps
    if (Test-Path -LiteralPath $proj) { Remove-Item -LiteralPath $proj -Recurse -Force }
    New-Item -ItemType Directory -Path (Join-Path $proj '.icx') -Force | Out-Null
    Write-IcxFile (Join-Path $proj '.icx\decisions.md') "# Demo decisions`n"
    $cmd = Join-Path $proj '.icx\fake-claude.cmd'
    Set-Content -LiteralPath $cmd -Value "@powershell -NoProfile -ExecutionPolicy Bypass -File `"$fake`" %*" -Encoding ASCII
    $c = $Cfg.PSObject.Copy(); $c.claude = $cmd; $c.transient_retries = 1
    $state = [pscustomobject]@{ app = 'LineDemo'; project = $proj; mpr = (Join-Path $proj 'LineDemo.mpr'); created = (Get-IcxUtc); updated = (Get-IcxUtc)
        model = 'stand-in-agent'; effort = 'low'; interview_mode = 'steering'; documents = 0; total_cost_usd = 0.0; max_total_eur = 1
        stages = @([pscustomobject]@{ id = 'P'; name = 'Kickoff (demo)'; status = 'not_started'; session_id = ''; runs = 0; cost_usd = 0.0; gate = ''; pause_reason = ''; summary = ''; questions = @() }) }
    $savedKey = $script:ApiKey; $savedPol = @($script:AutoStart, $script:AutoApproveSoft, $script:AutoFinish)
    $env:ICX_FAKE_LOG = Join-Path $proj '.icx\fake.log'; $env:ICX_FAKE_PLAN = 'needs,ok'
    $script:ApiKey = ConvertTo-SecureString 'sk-ant-test-demo-not-a-real-key' -AsPlainText -Force
    $script:DemoMode = $true; $script:AutoStart = $true; $script:AutoApproveSoft = $false; $script:AutoFinish = $false
    try {
        $result = Invoke-IcxGuided $c $state 'P'
        if ($state.stages[0].status -eq 'approved') {
            Write-Icx "`nDEMO PASSED: the agent asked, your answer went into the same session, and your approval let the pipeline continue." Green
            Send-IcxNotify $state 'DEMO PASSED: your LINE answers kept the command line running. You are ready for a real app.'
        } else { Write-Icx "Demo ended: $result (stage status $($state.stages[0].status))." Yellow }
    } finally {
        $script:ApiKey = $savedKey; $script:DemoMode = $false
        $script:AutoStart, $script:AutoApproveSoft, $script:AutoFinish = $savedPol
        Remove-Item Env:ICX_FAKE_LOG, Env:ICX_FAKE_PLAN -ErrorAction SilentlyContinue
    }
}

# ---------------------------------------------------------------- endpoint check (run by the operator)
# Two tiny requests (~5k input tokens each, max 8 output tokens; well under EUR 0.05) prove that
# the endpoint speaks the Anthropic Messages API for the model and whether prompt caching works.
# Caching decides the cost of a full app by roughly 5x (see instruction\Token-and-Cost-Estimate.md).
function Test-IcxEndpoint($Cfg, [string]$Model) {
    Write-IcxTitle "Endpoint test: $(Get-IcxBaseUrl)  model $Model"
    if (-not $script:ApiKey) { [void](Request-IcxApiKey $Model) }
    $plain = ConvertFrom-IcxSecure $script:ApiKey
    $headers = Get-IcxAuthHeaders $plain (Get-IcxAuthMode)
    $filler = ('ICX caching probe. This sentence repeats to build a stable prefix of a few thousand tokens. ' * 260)
    $body = @{ model = $Model; max_tokens = 8
        system = @(@{ type = 'text'; text = $filler; cache_control = @{ type = 'ephemeral' } })
        messages = @(@{ role = 'user'; content = 'Reply with OK.' }) }
    $bytes = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 10 -Compress))
    $results = @()
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        foreach ($i in 1, 2) {
            $r = Invoke-RestMethod -Uri "$(Get-IcxBaseUrl)/v1/messages" -Method Post -Headers $headers -Body $bytes -ContentType 'application/json; charset=utf-8' -TimeoutSec 60
            $u = $r.usage
            $results += $u
            Write-Icx ("  call {0}: input {1}, cache write {2}, cache read {3}, output {4}" -f $i, $u.input_tokens, $u.cache_creation_input_tokens, $u.cache_read_input_tokens, $u.output_tokens) Gray
        }
    } catch {
        $st = Get-IcxHttpStatus $_
        Write-Icx "  FAILED (HTTP $st): $($_.Exception.Message)" Red
        Write-Icx '  The endpoint did not accept an Anthropic Messages API request for this model. Claude Code needs /v1/messages.' Yellow
        Write-Icx '  Try auth_header "bearer" or "x-api-key" in script\config.local.json, or ask the gateway owner for the Anthropic-compatible path.' Yellow
        return $false
    } finally { $plain = $null }
    Write-Icx "  PASS: /v1/messages works with $Model (auth: $(Get-IcxAuthMode))." Green
    if ([long]$results[1].cache_read_input_tokens -gt 0) { Write-Icx '  PASS: prompt caching works through this endpoint (use the "with caching" cost estimate).' Green }
    else { Write-Icx '  WARNING: no cache reads on the 2nd call. Without caching a full app costs roughly 5x more; use the "no caching" estimate and budget.' Yellow }
    return $true
}

# ---------------------------------------------------------------- headless pipeline
# Runs stages one after another without questions. Each stage must reach an acceptable gate
# (PASS / WAIVED, or MANUAL for stage 5 whose toolkit gate is manual by design); otherwise the
# agent gets up to stage_attempts repair rounds. Stops (resumable) for anything a person must decide.
function Invoke-IcxHeadless($Cfg, $State, [string]$Through = '6', [switch]$Package) {
    Initialize-IcxStateFields $State $Cfg
    $script:Headless = $true; $script:HeadlessWaits = @{}
    $rate = Get-IcxRate $Cfg
    try {
        Send-IcxNotify $State ("Headless run started (stages up to {0}, budget EUR {1:N0}, spent EUR {2:N2})." -f $Through, [double]$State.max_total_eur, (Get-IcxSpentEur $Cfg $State))
        foreach ($rec in $State.stages) {
            if ($rec.status -eq 'approved') { if ($rec.id -eq $Through) { break } else { continue } }
            if ($rec.status -eq 'needs_input') {
                Send-IcxNotify $State "STOPPED: stage $($rec.id) has open questions a person must answer. Open ICX and choose 'Answer agent questions'."
                return 'needs_input'
            }
            if ($rec.status -eq 'paused') { Invoke-IcxStep $Cfg $State $rec.id 'resume' $rec.pause_reason }
            elseif ($rec.status -ne 'review') { Invoke-IcxStep $Cfg $State $rec.id 'start' }
            $attempt = 0
            while ($true) {
                if ($rec.status -eq 'paused') { return 'paused' }
                if ($rec.status -eq 'needs_input') {
                    Send-IcxNotify $State "STOPPED: stage $($rec.id) needs a human answer: $(@($rec.questions) -join ' | ')"
                    return 'needs_input'
                }
                $ok = ($rec.gate -in @('PASS', 'WAIVED')) -or ($rec.id -eq '5' -and $rec.gate -eq 'MANUAL')
                if ($ok) { break }
                if ($attempt -ge [int]$Cfg.stage_attempts) {
                    Send-IcxNotify $State "STOPPED: stage $($rec.id) gate is still $($rec.gate) after $attempt repair round(s). A person must review (.icx\logs\gate-$($rec.id).log)."
                    return 'gate'
                }
                $attempt++
                $log = Join-Path $State.project ".icx\logs\gate-$($rec.id).log"
                $excerpt = ''
                if (Test-Path -LiteralPath $log) { $excerpt = (@(Get-Content -LiteralPath $log | Where-Object { $_ -match '^\s*(Stage |Needs attention|Next up)' }) -join "`n") }
                Invoke-IcxStep $Cfg $State $rec.id 'gatefix' $excerpt
            }
            Add-Content -LiteralPath (Join-Path $State.project '.icx\decisions.md') -Encoding UTF8 -Value "- $(Get-IcxUtc) Stage $($rec.id) ($($rec.name)) accepted by the HEADLESS policy (gate $($rec.gate)). Not a human review; review before release."
            $rec.status = 'approved'; Save-IcxState $State
            [void](Save-IcxCheckpoint $Cfg $State "ICX headless: stage $($rec.id) accepted (gate $($rec.gate))")
            if ($rec.id -eq $Through) { break }
        }
        if ($Through -eq '6') { try { [void](Invoke-IcxUserManual $Cfg $State) } catch { }; try { [void](Invoke-IcxMemoryRefresh $Cfg $State) } catch { } }
        $msg = "Headless run finished through stage $Through. Spent EUR {0:N2}; {1}." -f (Get-IcxSpentEur $Cfg $State), (Format-IcxTokens $State.tokens)
        if ($Package) { Invoke-IcxPackage $Cfg $State; $msg += ' Package build attempted (see deployment\).' }
        Send-IcxNotify $State $msg
        Write-Icx $msg Green
        return 'done'
    } finally { $script:Headless = $false }
}

# ---------------------------------------------------------------- guided pipeline (interactive)
# Runs the stages in order and stops to ask the operator only when something is needed:
# answers to agent questions, review/approval of each stage, a pause (limit, error, budget).
function Invoke-IcxGuided($Cfg, $State, [string]$Through = '6', [string]$Only = '') {
    Initialize-IcxStateFields $State $Cfg
    if ($Only) { Write-IcxTitle "Guided step $Only for $($State.app)" }
    else { Write-IcxTitle "Guided pipeline for $($State.app): stages up to $Through. You approve every stage." }
    foreach ($rec in $State.stages) {
        if ($Only -and $rec.id -ne $Only) { continue }
        if ($rec.status -eq 'approved') { if ($rec.id -eq $Through) { break } else { continue } }
        while ($rec.status -ne 'approved') {
            switch ($rec.status) {
                'not_started' {
                    Write-Host ''
                    Write-Host ("Next: stage {0} - {1}   (spent so far EUR {2:N2} of {3:N0})" -f $rec.id, $rec.name, (Get-IcxSpentEur $Cfg $State), [double]$State.max_total_eur) -ForegroundColor Cyan
                    if ($script:AutoStart) { Write-Icx '  Starting automatically (package setting auto_start_stages). Ctrl+C pauses safely.' DarkGray }
                    elseif ((Wait-IcxOperator $State ("Next: stage {0} - {1}. Spent EUR {2:N2} of {3:N0}." -f $rec.id, $rec.name, (Get-IcxSpentEur $Cfg $State), [double]$State.max_total_eur) { Read-IcxChoice '  [Enter] start this stage   [S] stop here (resume later)' @('', 'S') '' } { param($t) if ($t -match '^(start|go|yes|y)$') { '' } elseif ($t -match '^(s|stop)$') { 'S' } else { $null } } 'Reply: start | stop') -eq 'S') { return 'stopped' }
                    Invoke-IcxStep $Cfg $State $rec.id 'start'
                }
                'paused' {
                    Write-Host "`nStage $($rec.id) is paused: $($rec.pause_reason)" -ForegroundColor Yellow
                    if ((Wait-IcxOperator $State "Stage $($rec.id) is paused: $($rec.pause_reason)" { Read-IcxChoice '  [Enter] continue it now   [S] stop here (resume later)' @('', 'S') '' } { param($t) if ($t -match '^(c|continue|go)$') { '' } elseif ($t -match '^(s|stop)$') { 'S' } else { $null } } 'Reply: continue | stop') -eq 'S') { return 'stopped' }
                    Invoke-IcxStep $Cfg $State $rec.id 'resume' $rec.pause_reason
                }
                'needs_input' {
                    Show-IcxStageOutcome $State $rec
                    $qs = ''; $i = 0; foreach ($q in @($rec.questions)) { $i++; $qs += "`nQ$i. $q" }
                    $script:LastAnswerVia = 'ICX console'
                    $ans = Wait-IcxOperator $State "Stage $($rec.id) $($rec.name) has questions:$qs" { Read-IcxMultiline 'Your answers (Q1, Q2, ...). Leave empty to stop here and answer later:' } {
                        param($t)
                        $a = $null
                        if ($t -match '^(s|stop)$') { $a = '' }
                        elseif ($t -match '(?s)^(answer|ans)\s*[:\s]\s*(.+)$') { $a = $Matches[2] }
                        elseif ($t -match '(?s)^Q\s*1\b') { $a = $t }
                        if ($null -ne $a) { $script:LastAnswerVia = 'LINE' }
                        $a } 'Reply with ALL answers in ONE message that starts with Q1 (Q1 ... new line Q2 ...), or "answer <text>", or: stop'
                    if (-not $ans) { return 'stopped' }
                    Add-Content -LiteralPath (Join-Path $State.project '.icx\decisions.md') -Value "- $(Get-IcxUtc) Stage $($rec.id) answers from operator $($env:USERNAME) via $($script:LastAnswerVia):`n$ans`n" -Encoding UTF8
                    Invoke-IcxStep $Cfg $State $rec.id 'answers' $ans
                }
                'review' {
                    $hard = [bool](Get-IcxStageInfo $rec.id).HardGate
                    if ($script:AutoApproveSoft -and -not $hard -and $rec.gate -in @('PASS', 'WAIVED')) {
                        # Package setting approve = "hard-gates": soft stages with a passing gate continue without a stop.
                        Add-Content -LiteralPath (Join-Path $State.project '.icx\decisions.md') -Encoding UTF8 -Value "- $(Get-IcxUtc) Stage $($rec.id) ($($rec.name)) accepted by package policy approve=hard-gates (gate $($rec.gate)). Not a human review of this stage."
                        $rec.status = 'approved'; Save-IcxState $State
                        [void](Save-IcxCheckpoint $Cfg $State "ICX: stage $($rec.id) accepted by package policy (gate $($rec.gate))")
                        Write-Icx "Stage $($rec.id) gate $($rec.gate): accepted automatically (soft stage). Hard gates 0, 3, 4 still wait for you." Green
                        continue
                    }
                    Write-Host ''
                    Write-Host "Stage $($rec.id) - $($rec.name) is ready for your review. Gate: $($rec.gate)" -ForegroundColor Cyan
                    if ($rec.summary) { Write-Host "  $($rec.summary)" -ForegroundColor White }
                    Write-Host "  Files: $($State.project)  (dashboard: index.html, decisions: PROJECT.md)" -ForegroundColor Gray
                    Write-Host '  [A] approve and continue   [F] feedback: agent revises this stage   [G] run the gate check again'
                    Write-Host '  [I] open interactive Claude Code here   [S] stop here (resume later)'
                    $sum = [string]$rec.summary; if ($sum.Length -gt 1500) { $sum = $sum.Substring(0, 1500) + '...' }
                    $dec = Wait-IcxOperator $State "Stage $($rec.id) $($rec.name) is ready for review. Gate: $($rec.gate)`n$sum" { [pscustomobject]@{ c = (Read-IcxChoice '  Choice' @('A', 'F', 'G', 'I', 'S')); text = ''; via = '' } } {
                        param($t)
                        if ($t -match '^(a|approve|ok|yes)$') { return [pscustomobject]@{ c = 'A'; text = ''; via = 'LINE' } }
                        if ($t -match '(?s)^(f|feedback)\s+(.+)$') { return [pscustomobject]@{ c = 'F'; text = $Matches[2]; via = 'LINE' } }
                        if ($t -match '^(s|stop)$') { return [pscustomobject]@{ c = 'S'; text = ''; via = 'LINE' } }
                        return $null
                    } 'Reply: approve | feedback <what to change> | stop'
                    switch ($dec.c) {
                        'A' { Approve-IcxStage $Cfg $State $rec -Remote:($dec.via -eq 'LINE') }
                        'F' {
                            $fb = $dec.text
                            if (-not $fb) { $fb = Read-IcxMultiline "What should change in stage $($rec.id)?" }
                            if ($fb) {
                                Add-Content -LiteralPath (Join-Path $State.project '.icx\decisions.md') -Value "- $(Get-IcxUtc) Stage $($rec.id) feedback from operator $($env:USERNAME):`n$fb`n" -Encoding UTF8
                                Invoke-IcxStep $Cfg $State $rec.id 'feedback' $fb
                            }
                        }
                        'G' { [void](Invoke-IcxGate $Cfg $State $rec.id) }
                        'I' { Start-IcxInteractive $Cfg $State $rec }
                        'S' { return 'stopped' }
                    }
                }
                default { $rec.status = 'paused'; $rec.pause_reason = 'Unknown state; continue to resume.' }
            }
        }
        if ($rec.id -eq $Through) { break }
    }
    Write-Icx ("`nGuided pipeline finished through stage {0}. Spent EUR {1:N2}; {2}." -f $Through, (Get-IcxSpentEur $Cfg $State), (Format-IcxTokens $State.tokens)) Green
    if ($Through -eq '6') {
        $um = Get-IcxStageRecord $State 'U'
        if (-not $um -or $um.status -ne 'approved') { try { [void](Invoke-IcxUserManual $Cfg $State) } catch { Write-Icx "User manual skipped: $($_.Exception.Message)" Yellow } }
        $m = Get-IcxStageRecord $State 'M'
        if (-not $m -or $m.status -ne 'approved') { try { [void](Invoke-IcxMemoryRefresh $Cfg $State) } catch { Write-Icx "Memory hand-over skipped: $($_.Exception.Message)" Yellow } }
        if ($script:AutoFinish) {
            if ($script:FinishPackage) { Invoke-IcxPackage $Cfg $State }
            if ($script:FinishRun) { Start-IcxApp $Cfg $State }
        } else {
            if (Read-IcxYesNo 'Build the .mda deployment package now (MxBuild, no tokens)?' $true) { Invoke-IcxPackage $Cfg $State }
            if (Read-IcxYesNo 'Start the app locally and open it in the browser?' $true) { Start-IcxApp $Cfg $State }
        }
    }
    return 'done'
}

# Settings from a requirement package's app.json (.\ICX.ps1 -From <folder>).
$script:AutoStart = $false; $script:AutoApproveSoft = $false; $script:AutoFinish = $false
$script:FinishPackage = $true; $script:FinishRun = $true
function Set-IcxPackagePolicy([bool]$AutoStart, [bool]$AutoApproveSoft, [bool]$AutoFinish, [bool]$Package = $true, [bool]$Run = $true) {
    $script:AutoStart = $AutoStart; $script:AutoApproveSoft = $AutoApproveSoft; $script:AutoFinish = $AutoFinish
    $script:FinishPackage = $Package; $script:FinishRun = $Run
}

# ---------------------------------------------------------------- cost report per stage
# The folder the operator works in: the template copy root (C:\Apps\<Name>) when the app lives
# directly in its mxapps folder, otherwise the app's own folder.
function Get-IcxCopyRoot($Cfg, $State) {
    if ((Test-IcxFlatApps $Cfg) -and ([IO.Path]::GetFullPath([string]$State.project).TrimEnd('\') -ieq [IO.Path]::GetFullPath([string]$Cfg.apps_dir).TrimEnd('\'))) {
        return (Split-Path -Parent ([IO.Path]::GetFullPath([string]$State.project).TrimEnd('\')))
    }
    return [string]$State.project
}

# One record per agent run, read from .icx\logs\stage-<id>-<yyyyMMdd-HHmmss>.jsonl (the run's
# final "result" event). Works for apps generated before this report existed.
function Get-IcxRunHistory($Cfg, $State) {
    $dir = Join-Path $State.project '.icx\logs'
    $prompts = @(Get-ChildItem -LiteralPath (Join-Path $State.project '.icx\prompts') -File -Filter 'stage-*.md' -ErrorAction SilentlyContinue)
    $runs = New-Object System.Collections.Generic.List[object]
    $sessionTotals = @{}
    $files = @(Get-ChildItem -LiteralPath $dir -File -Filter 'stage-*.jsonl' -ErrorAction SilentlyContinue | ForEach-Object {
            if ($_.Name -match '^stage-([A-Za-z0-9]+)-(\d{8})-(\d{6})\.jsonl$') {
                [pscustomobject]@{ File = $_; Stage = $Matches[1]; At = [datetime]::ParseExact($Matches[2] + $Matches[3], 'yyyyMMddHHmmss', [Globalization.CultureInfo]::InvariantCulture) }
            } } | Sort-Object At)
    foreach ($f in $files) {
        $res = $null
        foreach ($line in [IO.File]::ReadLines($f.File.FullName)) {
            if ($line.Length -gt 1 -and $line[0] -eq '{' -and $line.Contains('"type":"result"')) {
                try { $o = $line | ConvertFrom-Json; if ($o.type -eq 'result') { $res = $o } } catch { }
            }
        }
        $u = Get-IcxRunModelUsage $res
        $tok = Get-IcxUsage $res
        $cost = 0.0; $status = 'interrupted (no usage reported)'; $min = 0.0; $turns = 0
        if ($res) {
            $status = [string]$res.subtype; if ($res.is_error -eq $true -and $status -eq 'success') { $status = 'error' }
            if ($res.PSObject.Properties['duration_ms']) { $min = [double]$res.duration_ms / 60000 }
            if ($res.PSObject.Properties['num_turns']) { $turns = [int]$res.num_turns }
            $sid = [string]$res.session_id; $total = 0.0
            if ($res.PSObject.Properties['total_cost_usd']) { $total = [double]$res.total_cost_usd }
            if ($u -and $u.cost -gt 0) { $cost = $u.cost }
            elseif ($total -gt 0) {
                $prev = 0.0; if ($sid -and $sessionTotals.ContainsKey($sid)) { $prev = [double]$sessionTotals[$sid] }
                $cost = $total; if ($prev -gt 0 -and $prev -le $total) { $cost = $total - $prev }
            } else { $cost = Get-IcxUsageCostUsd $Cfg $tok }
            if ($sid -and $total -gt 0) { $sessionTotals[$sid] = $total }
        } else {
            $min = [math]::Max(0, ($f.File.LastWriteTime - $f.At).TotalMinutes)
        }
        $kind = ''
        foreach ($p in $prompts) {
            if ($p.Name -match "^stage-$([regex]::Escape($f.Stage))-(\d{8})-(\d{6})-([a-z]+)\.md$") {
                $pt = [datetime]::ParseExact($Matches[1] + $Matches[2], 'yyyyMMddHHmmss', [Globalization.CultureInfo]::InvariantCulture)
                $d = ($f.At - $pt).TotalSeconds
                if ($d -ge 0 -and $d -le 15) { $kind = $Matches[3] }
            }
        }
        $runs.Add([pscustomobject]@{ Stage = $f.Stage; At = $f.At; Kind = $kind; Minutes = $min; Turns = $turns
                Input = [long]$tok.input; CacheWrite = [long]$tok.cache_write; CacheRead = [long]$tok.cache_read; Output = [long]$tok.output
                Usd = [double]$cost; Status = $status; Log = $f.File.Name })
    }
    return ,$runs
}

function Write-IcxCostReport($Cfg, $State, [switch]$Quiet) {
    $runs = Get-IcxRunHistory $Cfg $State
    $rate = Get-IcxRate $Cfg
    $order = @(@($script:Stages) + @($script:ExtraStages) | ForEach-Object { $_.Id })
    $root = Get-IcxCopyRoot $Cfg $State
    $out = Join-Path $root 'COST-REPORT.md'
    $n0 = { param($v) ([long]$v).ToString('N0', [Globalization.CultureInfo]::InvariantCulture) }
    $n2 = { param($v) ([double]$v).ToString('N2', [Globalization.CultureInfo]::InvariantCulture) }
    $m1 = { param($v) (([double]$v) / 1e6).ToString('N2', [Globalization.CultureInfo]::InvariantCulture) }
    $tot = [pscustomobject]@{ Runs = 0; Minutes = 0.0; Turns = 0; Input = 0L; CacheWrite = 0L; CacheRead = 0L; Output = 0L; Usd = 0.0 }
    foreach ($r in $runs) { $tot.Runs++; $tot.Minutes += $r.Minutes; $tot.Turns += $r.Turns; $tot.Input += $r.Input; $tot.CacheWrite += $r.CacheWrite; $tot.CacheRead += $r.CacheRead; $tot.Output += $r.Output; $tot.Usd += $r.Usd }
    $allTok = $tot.Input + $tot.CacheWrite + $tot.CacheRead + $tot.Output
    $p = $Cfg.price_usd_per_mtok
    $noCache = 0.0
    if ($p) { $noCache = (($tot.Input + $tot.CacheWrite + $tot.CacheRead) * [double]$p.input + $tot.Output * [double]$p.output) / 1e6 }

    $sb = New-Object Text.StringBuilder
    [void]$sb.AppendLine("# Generation cost report: $($State.app)")
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine("Updated $(Get-Date -Format 'yyyy-MM-dd HH:mm') from ``mxapps\.icx\logs`` ($($tot.Runs) agent runs). Model $($State.model). EUR = USD x $rate (``usd_to_eur``).")
    [void]$sb.AppendLine('ICX rewrites this file after every agent run. Spend in interactive Claude Code sessions (menu 8) is not included.')
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('## Summary')
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('| Item | Value |')
    [void]$sb.AppendLine('|---|---|')
    [void]$sb.AppendLine("| Total cost | **EUR $(& $n2 ($tot.Usd * $rate))** (USD $(& $n2 $tot.Usd)) |")
    [void]$sb.AppendLine("| Budget | EUR $(& $n2 ([double]$State.max_total_eur)) |")
    [void]$sb.AppendLine("| Agent time | $(& $n2 ($tot.Minutes / 60)) h in $($tot.Runs) runs, $($tot.Turns) turns |")
    [void]$sb.AppendLine("| Tokens | $(& $m1 $allTok) M: cache read $(& $m1 $tot.CacheRead) M, cache write $(& $m1 $tot.CacheWrite) M, output $(& $m1 $tot.Output) M, input $(& $n0 $tot.Input) |")
    if ($noCache -gt 0) { [void]$sb.AppendLine("| Without prompt caching (list price estimate) | about EUR $(& $n2 ($noCache * $rate)) |") }
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('## Per stage')
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('| Stage | Name | Runs | Agent min | Turns | Input | Cache write | Cache read | Output | Total tokens | USD | EUR | Share |')
    [void]$sb.AppendLine('|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|')
    $ids = @($order | Where-Object { $id = $_; @($runs | Where-Object { $_.Stage -eq $id }).Count })
    $ids += @($runs | ForEach-Object { $_.Stage } | Select-Object -Unique | Where-Object { $order -notcontains $_ })
    foreach ($id in $ids) {
        $rs = @($runs | Where-Object { $_.Stage -eq $id })
        $s = [pscustomobject]@{ Minutes = 0.0; Turns = 0; Input = 0L; CacheWrite = 0L; CacheRead = 0L; Output = 0L; Usd = 0.0 }
        foreach ($r in $rs) { $s.Minutes += $r.Minutes; $s.Turns += $r.Turns; $s.Input += $r.Input; $s.CacheWrite += $r.CacheWrite; $s.CacheRead += $r.CacheRead; $s.Output += $r.Output; $s.Usd += $r.Usd }
        $name = ''; $info = Get-IcxStageInfo $id; if ($info) { $name = $info.Name }
        if ($id -eq 'D' -and [int]$State.defect_round -gt 0) { $name += " ($($State.defect_round) round(s))" }
        $share = 0.0; if ($tot.Usd -gt 0) { $share = 100 * $s.Usd / $tot.Usd }
        $t = $s.Input + $s.CacheWrite + $s.CacheRead + $s.Output
        [void]$sb.AppendLine("| $id | $name | $($rs.Count) | $(& $n2 $s.Minutes) | $($s.Turns) | $(& $n0 $s.Input) | $(& $n0 $s.CacheWrite) | $(& $n0 $s.CacheRead) | $(& $n0 $s.Output) | $(& $n0 $t) | $(& $n2 $s.Usd) | $(& $n2 ($s.Usd * $rate)) | $(& $n2 $share)% |")
    }
    [void]$sb.AppendLine("| **All** | | **$($tot.Runs)** | **$(& $n2 $tot.Minutes)** | **$($tot.Turns)** | **$(& $n0 $tot.Input)** | **$(& $n0 $tot.CacheWrite)** | **$(& $n0 $tot.CacheRead)** | **$(& $n0 $tot.Output)** | **$(& $n0 $allTok)** | **$(& $n2 $tot.Usd)** | **$(& $n2 ($tot.Usd * $rate))** | 100% |")
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('## Every agent run')
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('| # | Started | Stage | Step | Minutes | Turns | Tokens | USD | EUR | Result |')
    [void]$sb.AppendLine('|--:|---|---|---|--:|--:|--:|--:|--:|---|')
    $i = 0
    foreach ($r in $runs) {
        $i++
        $t = $r.Input + $r.CacheWrite + $r.CacheRead + $r.Output
        [void]$sb.AppendLine("| $i | $($r.At.ToString('yyyy-MM-dd HH:mm')) | $($r.Stage) | $($r.Kind) | $(& $n2 $r.Minutes) | $($r.Turns) | $(& $n0 $t) | $(& $n2 $r.Usd) | $(& $n2 ($r.Usd * $rate)) | $($r.Status) |")
    }
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('Step: start = first run of the stage; answers = your answers; feedback = your change request; resume = continued after a pause or limit; approve = recording your sign-off; gatefix = repairing a failed gate.')
    [void]$sb.AppendLine('Token columns: input = new prompt text; cache write = text stored in the prompt cache (1.25x price); cache read = text re-read from the cache (0.1x price); output = text the agent wrote.')
    Write-IcxFile $out $sb.ToString()
    $csv = Join-Path $State.project '.icx\cost-runs.csv'
    @($runs | Select-Object @{ n = 'started'; e = { $_.At.ToString('yyyy-MM-dd HH:mm:ss') } }, Stage, Kind, @{ n = 'minutes'; e = { [math]::Round($_.Minutes, 2) } }, Turns, Input, CacheWrite, CacheRead, Output, @{ n = 'usd'; e = { [math]::Round($_.Usd, 4) } }, @{ n = 'eur'; e = { [math]::Round($_.Usd * $rate, 4) } }, Status, Log) |
        ConvertTo-Csv -NoTypeInformation | Set-Content -LiteralPath $csv -Encoding UTF8
    if (-not $Quiet) {
        Write-Icx ("Cost report: {0}  (EUR {1:N2}, {2:N1} M tokens, {3} runs)" -f $out, ($tot.Usd * $rate), ($allTok / 1e6), $tot.Runs) Green
        Write-Icx "Per run (CSV): $csv" DarkGray
    }
    return $out
}

# ---------------------------------------------------------------- rounds after generation: QA defects (D) and enhancements (E)
# People put files in <copy>\defects or <copy>\enhancements (any format). Each round copies them into
# the project (qa\defects\round-N or qa\changes\round-N, committed), runs stage D/E with its prompt,
# then moves what the agent finished to <folder>\fixed|done\round-N and writes <folder>\_report-round-N.md.
$script:RoundKinds = @{
    D = [pscustomobject]@{ Id = 'D'; Folder = 'defects'; Sub = 'qa\defects'; SubUnix = 'qa/defects'; Counter = 'defect_round'; Name = 'Defect fixing'
        ListKey = 'defects'; DoneStatus = 'fixed'; DoneDir = 'fixed'; Noun = 'defect'; Command = '-FixDefects'
        Example = 'DEF-001-login-fails.md + DEF-001-screenshot.png, or one defects.xlsx' }
    E = [pscustomobject]@{ Id = 'E'; Folder = 'enhancements'; Sub = 'qa\changes'; SubUnix = 'qa/changes'; Counter = 'enhance_round'; Name = 'Enhancement'
        ListKey = 'changes'; DoneStatus = 'done'; DoneDir = 'done'; Noun = 'change request'; Command = '-Enhance'
        Example = 'CR-001-export-to-excel.md (+ mockup CR-001-mockup.png), or one changes.xlsx' }
}

function Get-IcxRoundDir($Cfg, $State, [string]$Kind) { return (Join-Path (Get-IcxCopyRoot $Cfg $State) $script:RoundKinds[$Kind].Folder) }
function Get-IcxDefectsDir($Cfg, $State) { return (Get-IcxRoundDir $Cfg $State 'D') }

function Get-IcxOpenItems([string]$Dir) {
    if (-not (Test-Path -LiteralPath $Dir)) { return @() }
    $root = (Resolve-Path -LiteralPath $Dir).Path.TrimEnd('\')
    return @(Get-ChildItem -LiteralPath $root -File -Recurse | Where-Object {
            $rel = $_.FullName.Substring($root.Length).TrimStart('\')
            $_.Name -notmatch '^(~\$|\.|_)' -and $rel -notmatch '^(fixed|done|closed)\\' } | Sort-Object FullName)
}
function Get-IcxOpenDefects([string]$Dir) { return (Get-IcxOpenItems $Dir) }

# A one-line request typed on the command line becomes a file, so it is kept like any other request.
function New-IcxRequestFile($Cfg, $State, [string]$Kind, [string]$Text) {
    $k = $script:RoundKinds[$Kind]
    $dir = Get-IcxRoundDir $Cfg $State $Kind
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    $prefix = 'CR'; if ($Kind -eq 'D') { $prefix = 'DEF' }
    $id = '{0}-{1}' -f $prefix, (Get-Date -Format 'yyyyMMdd-HHmmss')
    $f = Join-Path $dir "$id.md"
    Write-IcxFile $f "# ${id}: request from the command line`n`nRequested by $($env:USERNAME) on $(Get-Date -Format 'yyyy-MM-dd HH:mm').`n`n$Text`n"
    Write-Icx "Saved your request as $f" DarkGray
    return $f
}

function New-IcxRound($Cfg, $State, [string]$Kind, [object[]]$Files) {
    $k = $script:RoundKinds[$Kind]
    $dir = (Resolve-Path -LiteralPath (Get-IcxRoundDir $Cfg $State $Kind)).Path.TrimEnd('\')
    $n = [int]$State.($k.Counter) + 1
    $dest = Join-Path $State.project "$($k.Sub)\round-$n"
    if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
    New-Item -ItemType Directory -Path $dest -Force | Out-Null
    $sb = New-Object Text.StringBuilder
    [void]$sb.AppendLine("# $($k.Name) round $n for $($State.app)")
    [void]$sb.AppendLine("Received $(Get-IcxUtc) from the $($k.Folder) folder. Originals are next to this file. Text below is extracted; read images and PDFs directly.")
    foreach ($f in $Files) {
        $rel = $f.FullName.Substring($dir.Length).TrimStart('\')
        $to = Join-Path $dest $rel
        New-Item -ItemType Directory -Path (Split-Path $to) -Force | Out-Null
        Copy-Item -LiteralPath $f.FullName -Destination $to -Force
        $ext = $f.Extension.ToLowerInvariant(); $text = $null; $note = ''
        try {
            switch -Regex ($ext) {
                '^\.(md|txt|csv|tsv|json|xml|html?|ya?ml|log)$' { $text = [IO.File]::ReadAllText($f.FullName) }
                '^\.docx$' { $text = ConvertFrom-IcxDocx $f.FullName }
                '^\.(xlsx|xlsm)$' { $text = ConvertFrom-IcxXlsx $f.FullName }
                '^\.(pdf|png|jpe?g|gif|webp)$' { $note = 'Screenshot / mockup / document: open the original file.' }
                default { $note = "Format $ext not converted; open the original file." }
            }
        } catch { $note = "Text extraction failed ($($_.Exception.Message)); open the original file." }
        if ($text -and $text.Length -gt 60000) { $text = $text.Substring(0, 60000) + "`n... (truncated; open the original)" }
        [void]$sb.AppendLine("`n---`n## File: $($rel -replace '\\','/')")
        if ($note) { [void]$sb.AppendLine("> $note") }
        if ($text) { [void]$sb.AppendLine($text.Trim()) }
    }
    $inFile = 'DEFECTS.md'; if ($Kind -eq 'E') { $inFile = 'CHANGES.md' }
    Write-IcxFile (Join-Path $dest $inFile) $sb.ToString()
    $State | Add-Member -NotePropertyName $k.Counter -NotePropertyValue $n -Force
    $rec = Get-IcxStageRecord $State $Kind
    if (-not $rec) {
        $rec = [pscustomobject]@{ id = $Kind; name = $k.Name; status = 'not_started'; session_id = ''; runs = 0; cost_usd = 0.0; gate = ''; pause_reason = ''; summary = ''; questions = @()
            tokens = [pscustomobject]@{ input = 0; output = 0; cache_read = 0; cache_write = 0 } }
        $State.stages = @($State.stages) + $rec
    }
    $rec.status = 'not_started'; $rec.session_id = ''; $rec.gate = ''; $rec.pause_reason = ''; $rec.summary = ''; $rec.questions = @()
    if ($rec.PSObject.Properties['session_total_usd']) { $rec.session_total_usd = 0.0 }
    $rec.name = "$($k.Name) (round $n)"
    Save-IcxState $State
    Add-Content -LiteralPath (Join-Path $State.project '.icx\decisions.md') -Encoding UTF8 -Value "- $(Get-IcxUtc) $($k.Name) round $n started by operator $($env:USERNAME): $($Files.Count) file(s) from the $($k.Folder) folder."
    return $n
}
function New-IcxDefectRound($Cfg, $State, [object[]]$Files) { return (New-IcxRound $Cfg $State 'D' $Files) }

function Complete-IcxRound($Cfg, $State, [string]$Kind) {
    $k = $script:RoundKinds[$Kind]
    $n = [int]$State.($k.Counter)
    $dir = Get-IcxRoundDir $Cfg $State $Kind
    $res = $null
    $rf = Join-Path $State.project ".icx\results\stage-$Kind.json"
    if (Test-Path -LiteralPath $rf) { try { $res = Get-Content -LiteralPath $rf -Raw | ConvertFrom-Json } catch { } }
    $items = @(); if ($res -and $res.PSObject.Properties[$k.ListKey]) { $items = @($res.($k.ListKey)) }
    $doneDir = Join-Path $dir "$($k.DoneDir)\round-$n"
    $moved = 0
    foreach ($d in $items) {
        if ([string]$d.status -ne $k.DoneStatus -or -not $d.id) { continue }
        foreach ($f in @(Get-IcxOpenItems $dir | Where-Object { $_.Name -like "$($d.id)*" })) {
            New-Item -ItemType Directory -Path $doneDir -Force | Out-Null
            Move-Item -LiteralPath $f.FullName -Destination (Join-Path $doneDir $f.Name) -Force; $moved++
        }
    }
    $sb = New-Object Text.StringBuilder
    [void]$sb.AppendLine("# $($k.Name) round ${n}: result ($(Get-Date -Format 'yyyy-MM-dd HH:mm'))")
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine("| Item | Status | What was done |")
    [void]$sb.AppendLine('|---|---|---|')
    foreach ($d in $items) { [void]$sb.AppendLine("| $($d.id) | $($d.status) | $(([string]$d.summary) -replace '\|', '/' -replace '\r?\n', ' ') |") }
    if (-not $items.Count) { [void]$sb.AppendLine('| (no per-item list returned) | | see the agent report below |') }
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine("Finished items moved to ``$($k.Folder)\$($k.DoneDir)\round-$n`` ($moved file(s)). Everything still in ``$($k.Folder)\`` is open: update the files and run ``.\ICX.ps1 $($k.Command)`` again.")
    $agentReport = Join-Path $State.project "$($k.Sub)\round-$n\RESULTS.md"
    if (Test-Path -LiteralPath $agentReport) { [void]$sb.AppendLine("`n---`n"); [void]$sb.AppendLine([IO.File]::ReadAllText($agentReport)) }
    $out = Join-Path $dir "_report-round-$n.md"
    Write-IcxFile $out $sb.ToString()
    Write-Icx "Round $n report: $out" Green
    $open = @(Get-IcxOpenItems $dir).Count
    Send-IcxNotify $State ("{0} round {1} approved: {2} {3}, {4} file(s) still open. Spent EUR {5:N2}." -f $k.Name, $n, @($items | Where-Object { $_.status -eq $k.DoneStatus }).Count, $k.DoneStatus, $open, (Get-IcxSpentEur $Cfg $State))
}
function Complete-IcxDefectRound($Cfg, $State) { Complete-IcxRound $Cfg $State 'D' }

function Invoke-IcxRound($Cfg, $State, [string]$Kind, [string]$Request = '') {
    Initialize-IcxStateFields $State $Cfg
    $k = $script:RoundKinds[$Kind]
    $dir = Get-IcxRoundDir $Cfg $State $Kind
    Write-IcxTitle "$($k.Name) for $($State.app)  ($($k.Folder) folder: $dir)"
    $build = Get-IcxStageRecord $State '5'
    if (-not $build -or $build.status -ne 'approved') { Write-Icx 'Stage 5 (Build) is not approved yet: finish the generation first (.\ICX.ps1 -Project <Name>).' Yellow; return 'not_ready' }
    $rec = Get-IcxStageRecord $State $Kind
    if ($rec -and $rec.status -notin @('approved', 'not_started')) {
        Write-Icx "Continuing $($k.Noun) round $($State.($k.Counter)) (status $($rec.status))." Cyan
        if ($Request) { Write-Icx 'Your new request is saved for the NEXT round (finish this one first).' Yellow; [void](New-IcxRequestFile $Cfg $State $Kind $Request) }
    } else {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        if ($Request) { [void](New-IcxRequestFile $Cfg $State $Kind $Request) }
        $files = @(Get-IcxOpenItems $dir)
        if (-not $files.Count) {
            Write-Icx "Nothing open in $dir." Yellow
            Write-Icx "Put one file per $($k.Noun) there (e.g. $($k.Example)), or pass it as text: .\ICX.ps1 $($k.Command) -Request ""...""  See $($k.Folder)\_HOW-TO.md." Gray
            return 'none'
        }
        Write-Icx "$($files.Count) open file(s):" White
        $files | ForEach-Object { Write-Icx "  $($_.FullName.Substring($dir.Length).TrimStart('\'))" Gray }
        $n = New-IcxRound $Cfg $State $Kind $files
        Write-Icx "Round $n prepared: copied to $($State.project)\$($k.Sub)\round-$n (no tokens yet)." Green
    }
    $r = Invoke-IcxGuided $Cfg $State $Kind $Kind
    try { [void](Write-IcxCostReport $Cfg $State) } catch { }
    $rec = Get-IcxStageRecord $State $Kind
    if ($rec.status -ne 'approved') { Write-Icx "Round not finished yet. Run .\ICX.ps1 $($k.Command) again to continue it." Cyan; return $r }
    Complete-IcxRound $Cfg $State $Kind
    $man = Copy-IcxUserManual $Cfg $State; if ($man) { Write-Icx "User manual (updated by the agent): $man\USER-MANUAL.md" Green }
    $pkg = $script:FinishPackage; $run = $script:FinishRun
    if (-not $script:AutoFinish) {
        $pkg = Read-IcxYesNo 'Rebuild the .mda package now (MxBuild, no tokens)?' $true
        $run = Read-IcxYesNo 'Restart the app locally for testing?' $true
    }
    if ($pkg) { Invoke-IcxPackage $Cfg $State }
    if ($run) { Stop-IcxApp $Cfg $State; Start-IcxApp $Cfg $State }
    return 'done'
}
function Invoke-IcxDefectFix($Cfg, $State, [string]$Request = '') { return (Invoke-IcxRound $Cfg $State 'D' $Request) }
function Invoke-IcxEnhance($Cfg, $State, [string]$Request = '') { return (Invoke-IcxRound $Cfg $State 'E' $Request) }

# ---------------------------------------------------------------- memory hand-over (M)
# A short agent run that rewrites docs/APP-MEMORY.md and brings docs/progress/RESUME.md up to date,
# so anyone (or any agent) coming back months later starts from a correct summary. Runs automatically
# after the pipeline finishes stage 6; defect and enhancement rounds update the memory themselves.
# Documentation steps after generation: M = memory hand-over, U = user manual. They never stop for
# questions (open points go into the document) and need no human review: documentation only.
function Invoke-IcxDocStep($Cfg, $State, [string]$Id, [string]$Name, [string]$Title, [string]$OpenNote, [string]$Done, [string]$Again) {
    Initialize-IcxStateFields $State $Cfg
    $rec = Get-IcxStageRecord $State $Id
    if (-not $rec) {
        $rec = [pscustomobject]@{ id = $Id; name = $Name; status = 'not_started'; session_id = ''; runs = 0; cost_usd = 0.0; gate = ''; pause_reason = ''; summary = ''; questions = @()
            tokens = [pscustomobject]@{ input = 0; output = 0; cache_read = 0; cache_write = 0 } }
        $State.stages = @($State.stages) + $rec
        Save-IcxState $State
    }
    Write-IcxTitle $Title
    if ($rec.status -eq 'paused') { Invoke-IcxStep $Cfg $State $Id 'resume' $rec.pause_reason }
    else { $rec.status = 'not_started'; Invoke-IcxStep $Cfg $State $Id 'start' }
    if ($rec.status -eq 'needs_input') {
        Invoke-IcxStep $Cfg $State $Id 'answers' "No human answers now. $OpenNote and finish."
    }
    if ($rec.status -eq 'review') {
        $rec.status = 'approved'; Save-IcxState $State
        Add-Content -LiteralPath (Join-Path $State.project '.icx\decisions.md') -Encoding UTF8 -Value "- $(Get-IcxUtc) $Done Documentation only; no model change."
        [void](Save-IcxCheckpoint $Cfg $State "ICX: $Done")
        return 'done'
    }
    Write-Icx "$Name not finished (paused). Run $Again later; the generated app is not affected." Yellow
    return 'paused'
}

function Invoke-IcxMemoryRefresh($Cfg, $State) {
    $r = Invoke-IcxDocStep $Cfg $State 'M' 'Memory hand-over' "Memory hand-over for $($State.app): docs/APP-MEMORY.md + RESUME.md (small token cost)" `
        'Record your questions under "Open questions" in docs/APP-MEMORY.md' 'Memory hand-over written (docs/APP-MEMORY.md, RESUME.md).' '.\ICX.ps1 -RefreshMemory'
    if ($r -eq 'done') { Write-Icx "Memory written: $($State.project)\docs\APP-MEMORY.md" Green }
    return $r
}

# The user manual lives in the project (docs\manual, in git) and is copied to <copy>\manual for QA
# and users, so they do not need to look inside mxapps.
function Copy-IcxUserManual($Cfg, $State) {
    $src = Join-Path $State.project 'docs\manual'
    if (-not (Test-Path -LiteralPath (Join-Path $src 'USER-MANUAL.md'))) { return $null }
    $root = Get-IcxCopyRoot $Cfg $State
    if ($root -eq $State.project) { return $src }
    $dst = Join-Path $root 'manual'
    if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Recurse -Force }
    Copy-Item -LiteralPath $src -Destination $dst -Recurse
    return $dst
}

function Invoke-IcxUserManual($Cfg, $State) {
    $r = Invoke-IcxDocStep $Cfg $State 'U' 'User manual' "User manual for $($State.app): login, data entry, every feature, QA test guide (moderate token cost)" `
        'Record your questions under "Open points" in docs/manual/USER-MANUAL.md' 'User manual written (docs/manual).' '.\ICX.ps1 -UserManual'
    if ($r -eq 'done') {
        $where = Copy-IcxUserManual $Cfg $State
        if ($where) { Write-Icx "User manual: $where\USER-MANUAL.md (printable: USER-MANUAL.html)" Green; Send-IcxNotify $State "User manual ready: $where" }
        else { Write-Icx 'The agent finished but docs/manual/USER-MANUAL.md was not found. Run .\ICX.ps1 -UserManual again.' Yellow }
    }
    return $r
}
# ---------------------------------------------------------------- conversation archive
# Claude Code keeps conversations in %USERPROFILE%\.claude\projects\<project path with - >\<id>.jsonl
# and deletes them after about 30 days (cleanupPeriodDays). ICX copies each one into
# <project>\.icx\sessions (not in git) and puts it back before resuming, also after a move to another PC.
function Get-IcxClaudeSessionDir([string]$Project) {
    $home0 = $env:CLAUDE_CONFIG_DIR; if (-not $home0) { $home0 = Join-Path $env:USERPROFILE '.claude' }
    return (Join-Path $home0 ('projects\' + ([IO.Path]::GetFullPath($Project).TrimEnd('\') -replace '[^A-Za-z0-9]', '-')))
}

function Save-IcxSessionArchive($State, [string]$SessionId) {
    if (-not $SessionId -or $script:DemoMode) { return }
    $src = Get-IcxClaudeSessionDir $State.project
    $f = Join-Path $src "$SessionId.jsonl"
    if (-not (Test-Path -LiteralPath $f)) { return }
    $arch = Join-Path $State.project '.icx\sessions'
    New-Item -ItemType Directory -Path $arch -Force | Out-Null
    Copy-Item -LiteralPath $f -Destination $arch -Force
    $sub = Join-Path $src $SessionId
    if (Test-Path -LiteralPath $sub) { Copy-Item -LiteralPath $sub -Destination $arch -Recurse -Force }
    $gi = Join-Path $State.project '.gitignore'
    if ((Test-Path -LiteralPath $gi) -and -not (Select-String -LiteralPath $gi -SimpleMatch '.icx/sessions/' -Quiet)) {
        Add-Content -LiteralPath $gi -Value "`n.icx/sessions/`n" -Encoding UTF8
    }
}

function Restore-IcxSession($State, [string]$SessionId) {
    if (-not $SessionId) { return $false }
    $dst = Get-IcxClaudeSessionDir $State.project
    if (Test-Path -LiteralPath (Join-Path $dst "$SessionId.jsonl")) { return $true }
    $arch = Join-Path $State.project ".icx\sessions\$SessionId.jsonl"
    if (-not (Test-Path -LiteralPath $arch)) { return $false }
    New-Item -ItemType Directory -Path $dst -Force | Out-Null
    Copy-Item -LiteralPath $arch -Destination $dst -Force
    $sub = Join-Path $State.project ".icx\sessions\$SessionId"
    if (Test-Path -LiteralPath $sub) { Copy-Item -LiteralPath $sub -Destination $dst -Recurse -Force }
    Write-Icx "  Restored the archived conversation $SessionId (Claude Code had removed it)." DarkGray
    return $true
}

# ---------------------------------------------------------------- run the generated app locally
function Invoke-IcxMxcli($Cfg, $State, [string[]]$Arguments) {
    $vars = @{}; foreach ($e in (Get-IcxChildEnv $Cfg $State).GetEnumerator()) { $vars[$e.Key] = $e.Value }
    Push-Location $State.project
    try {
        Invoke-IcxWithEnv $vars {
            $ErrorActionPreference = 'Continue'
            & $Cfg.mxcli @Arguments 2>&1 | ForEach-Object { Write-Host "  $(ConvertTo-IcxLine $_)" -ForegroundColor DarkGray }
            $script:__code = $LASTEXITCODE
        }
    } finally { Pop-Location }
    return $script:__code
}

function Start-IcxApp($Cfg, $State, [int]$Port = 8080) {
    Write-IcxTitle "Start $($State.app) locally (mxcli run, built-in HSQLDB, http://localhost:$Port)"
    Write-Icx 'Close Studio Pro on this project first. The first start builds the app (1-3 min).' Gray
    $rc = Invoke-IcxMxcli $Cfg $State @('run', '--local', '--db-type', 'hsqldb', '--app-port', [string]$Port, '--detach', '-p', $State.mpr)
    if ($rc -ne 0) { Write-Icx "The app did not start (exit $rc). Log: $($State.project)\.mxcli\run.log" Red; return }
    $url = "http://localhost:$Port"
    Write-Icx "Running: $url   (stop it with menu X, or: .\ICX.ps1 -App $($State.app) -StopApp)" Green
    $handoff = Join-Path $State.project 'docs\HANDOFF.md'
    if (Test-Path -LiteralPath $handoff) { Write-Icx "Sign-in details for the demo users: $handoff" Gray }
    Start-Process $url
}

function Stop-IcxApp($Cfg, $State) {
    [void](Invoke-IcxMxcli $Cfg $State @('run', 'stop', '-p', $State.mpr))
    Write-Icx 'Stopped.' Green
}

Export-ModuleMember -Function * -Variable Stages
