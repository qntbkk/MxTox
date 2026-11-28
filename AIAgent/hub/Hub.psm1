# Template hub: create task folders, harvest lessons, benchmark the template, commit improvements.
# Windows PowerShell 5.1 compatible. ASCII only.

$script:HubRoot = Split-Path -Parent $PSScriptRoot
$script:TemplateRoot = Join-Path $script:HubRoot 'AgentTemplate'
$script:StateDir = Join-Path $script:HubRoot '.hub'
$script:BenchDir = Join-Path $script:HubRoot 'benchmarks'

function Set-HubRoot([string]$Path) {   # tests run against a scratch copy of the hub
    $script:HubRoot = [IO.Path]::GetFullPath($Path)
    $script:TemplateRoot = Join-Path $script:HubRoot 'AgentTemplate'
    $script:StateDir = Join-Path $script:HubRoot '.hub'
    $script:BenchDir = Join-Path $script:HubRoot 'benchmarks'
}
function Get-HubRoot { return $script:HubRoot }
function Get-HubTemplateRoot { return $script:TemplateRoot }

function Write-HubFile([string]$Path, [string]$Text) {
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding($false)))
}
function Get-HubUtc { return (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
function Write-HubLog([string]$Text, [string]$Color = 'Gray') {
    Write-Host $Text -ForegroundColor $Color
    try { New-Item -ItemType Directory -Path $script:StateDir -Force | Out-Null; Add-Content -LiteralPath (Join-Path $script:StateDir 'learn.log') -Value "$(Get-HubUtc) $Text" -Encoding UTF8 } catch { }
}

function Import-HubAgentModule {
    Import-Module (Join-Path $script:TemplateRoot 'script\Agent.psm1') -Force -DisableNameChecking -Global
}

function Invoke-HubGit([string[]]$Arguments) {
    $ErrorActionPreference = 'Continue'
    $out = & git -C $script:HubRoot @Arguments 2>&1 | ForEach-Object { [string]$_ }
    return [pscustomobject]@{ Code = $LASTEXITCODE; Out = ($out -join "`n") }
}
function Get-HubCommit { $r = Invoke-HubGit @('rev-parse', '--short', 'HEAD'); if ($r.Code -eq 0) { return $r.Out.Trim() }; return '' }

# ---------------------------------------------------------------- registry of task folders
function Get-HubRegistry {
    $p = Join-Path $script:StateDir 'registry.json'
    if (-not (Test-Path -LiteralPath $p)) { return @() }
    $arr = Get-Content -LiteralPath $p -Raw | ConvertFrom-Json
    return @($arr)
}
function Add-HubRegistry([string]$Path, [string]$Name, [string]$Domain) {
    $list = @(Get-HubRegistry | Where-Object { $_.path -ne $Path })
    $list += [pscustomobject]@{ name = $Name; path = $Path; domain = $Domain; created = (Get-HubUtc); template_commit = (Get-HubCommit) }
    Write-HubFile (Join-Path $script:StateDir 'registry.json') (ConvertTo-Json @($list) -Depth 4)
}

# ---------------------------------------------------------------- new task folder from the template
function New-HubTask([string]$Name, [string]$Destination, [string]$Domain = 'auto') {
    if (-not $Name -or $Name -match '[\\/:*?"<>|]' -or $Name -in @('.', '..')) { throw 'Name must be a plain folder name, e.g. ChurnModel.' }
    $target = [IO.Path]::GetFullPath((Join-Path $Destination $Name))
    if ($target.StartsWith($script:HubRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Create task folders outside the template hub (e.g. C:\AgentTasks\<Name>).' }
    if (Test-Path -LiteralPath $target) { throw "Destination already exists: $target" }
    if ($target.Length -gt 80) { Write-Host "  Note: $target is long; some tools (Altair, npm, Mendix) fail on paths over 259 characters." -ForegroundColor Yellow }
    New-Item -ItemType Directory -Path $target -Force | Out-Null
    # Copy everything except per-PC/per-run state. config.local.json is PC-specific but has no secrets: keep it.
    $skip = @('\.agent\', '\memory\lessons\LL-', '\memory\RELEVANT-LESSONS.md', '\COST-REPORT.md', '\node_modules\', '\.venv\', '\__pycache__\')
    foreach ($f in (Get-ChildItem -LiteralPath $script:TemplateRoot -Recurse -File -Force)) {
        $rel = $f.FullName.Substring($script:TemplateRoot.Length)
        if (@($skip | Where-Object { $rel -like "*$_*" }).Count) { continue }
        $dst = Join-Path $target $rel.TrimStart('\')
        $dir = Split-Path -Parent $dst
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        Copy-Item -LiteralPath $f.FullName -Destination $dst
    }
    foreach ($d in 'task\inputs', 'workspace', 'memory\lessons', 'defects', 'enhancements', '.agent') { New-Item -ItemType Directory -Path (Join-Path $target $d) -Force | Out-Null }
    Get-ChildItem -LiteralPath $target -Recurse -File | Unblock-File -ErrorAction SilentlyContinue
    $tp = Join-Path $target 'task.json'
    $t = Get-Content -LiteralPath $tp -Raw | ConvertFrom-Json
    $t.task_name = $Name; if ($Domain) { $t.domain = $Domain }
    Write-HubFile $tp ($t | ConvertTo-Json -Depth 5)
    $commit = Get-HubCommit
    Write-HubFile (Join-Path $target '.agent\hub.json') ((@{ hub = $script:HubRoot; template_commit = $commit; created = (Get-HubUtc) }) | ConvertTo-Json)
    Add-HubRegistry $target $Name $Domain
    return $target
}

# ---------------------------------------------------------------- benchmark
function Get-HubTerms([string]$Text) { return @(Get-AgTerms $Text) }

function Get-HubSimilarity([string]$A, [string]$B) {
    $x = @{}; foreach ($t in (Get-HubTerms $A)) { $x[$t] = $true }
    $y = @{}; foreach ($t in (Get-HubTerms $B)) { $y[$t] = $true }
    if (-not $x.PSBase.Count -or -not $y.PSBase.Count) { return 0.0 }
    $inter = @(@($x.PSBase.Keys) | Where-Object { $y.ContainsKey($_) }).Count
    $union = @(@($x.PSBase.Keys) + @($y.PSBase.Keys) | Select-Object -Unique).Count
    return [math]::Round($inter / $union, 3)
}

function Get-HubLessonKey($Lesson) {
    $do = ''; if ($Lesson.Body -match '(?s)\*\*Do instead:\*\*(.*?)(\*\*Check:|$)') { $do = $Matches[1] }
    return "$($Lesson.Title) $do"
}

function Test-HubLessonValid($Lesson) {
    $m = $Lesson.Meta; $why = @()
    foreach ($k in 'id', 'domain', 'probe_task') { if (-not [string]$m[$k]) { $why += "missing $k" } }
    if (-not @($m['tags']).Count -or @($m['tags']).Count -lt 3) { $why += 'needs at least 3 tags' }
    if (-not @($m['probe_expect']).Count) { $why += 'missing probe_expect' }
    foreach ($s in 'Trigger', 'Do instead', 'Check') { if ($Lesson.Body -notmatch ('\*\*' + $s + ':\*\*')) { $why += "missing **${s}:**" } }
    if ($Lesson.Body -match '(?i)(api[_-]?key|password|secret)\s*[:=]\s*\S{8,}') { $why += 'looks like it contains a secret' }
    foreach ($k in @($m['probe_expect'])) { if ($k -and $Lesson.Body -notlike "*$k*") { $why += "probe_expect word '$k' does not appear in the lesson text" } }
    return $why
}

function Get-HubCases {
    $cases = @()
    $dir = Join-Path $script:BenchDir 'cases'
    if (Test-Path -LiteralPath $dir) {
        foreach ($f in (Get-ChildItem -LiteralPath $dir -Filter '*.json' -File)) {
            $arr = Get-Content -LiteralPath $f.FullName -Raw | ConvertFrom-Json
            foreach ($c in @($arr)) {
                $cases += [pscustomobject]@{ id = [string]$c.id; kind = 'knowledge'; domain = [string]$c.domain; task = [string]$c.task; expect = @($c.expect); lesson = ''; weight = 2 }
            }
        }
    }
    foreach ($l in (Get-AgLessons $script:TemplateRoot | Where-Object { $_.Inherited -and $_.Meta['probe_task'] })) {
        $cases += [pscustomobject]@{ id = "lesson:$($l.Id)"; kind = 'lesson'; domain = $l.Domain; task = [string]$l.Meta['probe_task']; expect = @($l.Meta['probe_expect']); lesson = $l.Id; weight = 2 }
    }
    return $cases
}

function Get-HubContextText($Found) {
    $parts = @()
    foreach ($l in $Found.Lessons) { $parts += $l.Item.Body }
    foreach ($c in $Found.Chunks) { $parts += $c.Item.Body }
    return ($parts -join "`n")
}

function Invoke-HubStructureChecks {
    $out = @()
    $t = $script:TemplateRoot
    foreach ($f in @('AGENT.ps1', 'CLAUDE.md', 'task.json', 'script\Agent.psm1', 'script\Setup.ps1', 'script\prompts\plan.md', 'script\prompts\build.md', 'script\prompts\verify.md', 'script\prompts\defects.md', 'script\prompts\enhance.md', 'script\prompts\memory.md', 'script\prompts\ui-test.md', 'script\prompts\guide.md','line-relay\worker.js', 'script\tests\test-worker.mjs', 'docs\LINE-Setup.md')) {
        $out += [pscustomobject]@{ id = "structure:file:$f"; kind = 'structure'; pass = (Test-Path -LiteralPath (Join-Path $t $f)); detail = $f; weight = 1 }
    }
    foreach ($ps in (Get-ChildItem -LiteralPath $t -Recurse -File | Where-Object { $_.Extension -in @('.ps1', '.psm1') -and $_.FullName -notmatch '\\(workspace|\.agent)\\' })) {
        $errs = $null
        [void][Management.Automation.Language.Parser]::ParseFile($ps.FullName, [ref]$null, [ref]$errs)
        $nonAscii = [IO.File]::ReadAllBytes($ps.FullName) | Where-Object { $_ -gt 127 } | Select-Object -First 1
        $out += [pscustomobject]@{ id = "structure:parse:$($ps.Name)"; kind = 'structure'; pass = (-not $errs -and $null -eq $nonAscii); detail = (@($errs | ForEach-Object { $_.Message }) + @($(if ($null -ne $nonAscii) { 'non-ASCII bytes (PS 5.1 needs a BOM)' })) -join '; '); weight = 1 }
    }
    foreach ($s in (Get-ChildItem -LiteralPath (Join-Path $t '.claude\skills') -Directory)) {
        $p = Join-Path $s.FullName 'SKILL.md'
        $ok = $false; $d = 'missing SKILL.md'
        if (Test-Path -LiteralPath $p) {
            $fm = ConvertFrom-AgFrontMatter ([IO.File]::ReadAllText($p))
            $ok = ([string]$fm.Meta['name'] -eq $s.Name -and ([string]$fm.Meta['description']).Length -ge 40)
            $d = "name=$($fm.Meta['name'])"
        }
        $out += [pscustomobject]@{ id = "structure:skill:$($s.Name)"; kind = 'structure'; pass = $ok; detail = $d; weight = 1 }
    }
    foreach ($l in (Get-AgLessons $t | Where-Object { $_.Inherited })) {
        $why = @(Test-HubLessonValid $l)
        $out += [pscustomobject]@{ id = "structure:lesson:$($l.Id)"; kind = 'structure'; pass = (-not $why.Count); detail = ($why -join '; '); weight = 1 }
    }
    return $out
}

function Invoke-HubLiveCase($Case, [string]$Model, [double]$BudgetUsd) {
    # Asks the real agent (Claude Code in a scratch copy of the template) how it would start the probe
    # task, and grades the answer by the expected keywords. Costs tokens.
    $scratch = Join-Path ([IO.Path]::GetTempPath()) ('aiagent-bench-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    Copy-Item -LiteralPath $script:TemplateRoot -Destination $scratch -Recurse
    try {
        Import-HubAgentModule
        Set-AgRoot $scratch
        $cfg = Get-AgConfig
        Write-HubFile (Join-Path $scratch 'task\00-TASK.md') "# Task`n`n$($Case.task)`n"
        [void](Update-AgRelevantContext)
        [void](Request-AgApiKey $Model)
        $q = "BENCHMARK QUESTION (answer in text only, do not create files). A new task arrives: `"$($Case.task)`". " +
             'Read CLAUDE.md, memory/RELEVANT-LESSONS.md and the matching skill, then list the concrete rules, operators, functions and checks ' +
             'you will apply to do this task correctly. Max 200 words.'
        $vars = @{}
        foreach ($e in (Get-AgChildEnv $cfg $null).GetEnumerator()) { $vars[$e.Key] = $e.Value }
        foreach ($e in (Get-AgLlmEnv ([pscustomobject]@{ model = $Model })).GetEnumerator()) { $vars[$e.Key] = $e.Value }
        $claude = Resolve-AgExe $cfg.claude
        Push-Location $scratch
        try {
            $text = Invoke-AgWithEnv $vars { $ErrorActionPreference = 'Continue'; (& $claude -p $q --model $Model --output-format text --max-budget-usd ([string]$BudgetUsd) --allowedTools 'Read,Glob,Grep,Skill' 2>&1 | ForEach-Object { [string]$_ }) -join "`n" }
        } finally { Pop-Location }
        $missing = @($Case.expect | Where-Object { $text -notlike "*$_*" })
        return [pscustomobject]@{ id = "live:$($Case.id)"; kind = 'live'; pass = (-not $missing.Count); detail = ('missing: ' + ($missing -join ', ')); weight = 3; answer = $text }
    } finally {
        Set-AgRoot $script:TemplateRoot
        Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Invoke-HubBenchmark([switch]$Live, [int]$MaxLive = 5, [string]$Model = '', [double]$LiveBudgetUsd = 0.3) {
    Import-HubAgentModule
    Set-AgRoot $script:TemplateRoot
    $results = @()
    foreach ($c in (Get-HubCases)) {
        $found = Find-AgRelevant $c.task $c.domain 6 5 $script:TemplateRoot
        $ctx = Get-HubContextText $found
        $missing = @($c.expect | Where-Object { $ctx -notlike "*$_*" })
        $pass = (-not $missing.Count)
        $detail = ''
        if ($c.lesson) {
            $rank = 0; $i = 0
            foreach ($l in $found.Lessons) { $i++; if ($l.Item.Id -eq $c.lesson) { $rank = $i; break } }
            # Passing = the lesson reaches the agent (it is in memory\RELEVANT-LESSONS.md, max 6).
            if ($rank -lt 1) { $pass = $false; $detail = 'lesson not shown to the agent for its probe' } else { $detail = "lesson rank $rank" }
        }
        if ($missing.Count) { $detail = ($detail + ' missing: ' + ($missing -join ', ')).Trim() }
        $results += [pscustomobject]@{ id = $c.id; kind = $c.kind; pass = $pass; detail = $detail; weight = $c.weight; rank = $(if ($c.lesson) { $rank } else { 0 }) }
    }
    $results += @(Invoke-HubStructureChecks)
    if ($Live) {
        if (-not $Model) { $Model = [string](Get-AgConfig).model }
        foreach ($c in @(Get-HubCases | Sort-Object { Get-Random } | Select-Object -First $MaxLive)) { $results += Invoke-HubLiveCase $c $Model $LiveBudgetUsd }
    }
    $w = ($results | Measure-Object weight -Sum).Sum
    $pw = ($results | Where-Object { $_.pass } | Measure-Object weight -Sum).Sum
    $liveRes = @($results | Where-Object { $_.kind -eq 'live' })
    $summary = [pscustomobject]@{
        utc = (Get-HubUtc); commit = (Get-HubCommit); mode = $(if ($Live) { 'offline+live' } else { 'offline' })
        cases = $results.Count; passed = @($results | Where-Object { $_.pass }).Count
        index = [math]::Round(100.0 * $pw / [math]::Max(1, $w), 2)
        lessons = @(Get-AgLessons $script:TemplateRoot | Where-Object { $_.Inherited }).Count
        knowledge_sections = @(Get-AgKnowledgeChunks $script:TemplateRoot).Count
        skills = @(Get-ChildItem -LiteralPath (Join-Path $script:TemplateRoot '.claude\skills') -Directory).Count
        live_cases = $liveRes.Count; live_passed = @($liveRes | Where-Object { $_.pass }).Count
    }
    return [pscustomobject]@{ Summary = $summary; Results = $results }
}

function Get-HubBaseline {
    $p = Join-Path $script:BenchDir 'results\latest.json'
    if (-not (Test-Path -LiteralPath $p)) { return $null }
    return (Get-Content -LiteralPath $p -Raw | ConvertFrom-Json)
}

# Gate: an improvement may add capability but must never lose any.
function Test-HubGate($Run, $Baseline, [string[]]$MustPass = @()) {
    $why = @()
    foreach ($id in $MustPass) {
        $r = @($Run.Results | Where-Object { $_.id -eq $id })[0]
        if (-not $r) { $why += "$id not found" } elseif (-not $r.pass) { $why += "$id fails ($($r.detail))" }
        elseif ($id -like 'lesson:*' -and ([int]$r.rank -lt 1 -or [int]$r.rank -gt 3)) { $why += "$id is a NEW lesson and must rank in the top 3 for its own probe (rank $($r.rank))" }
    }
    if ($Baseline) {
        $prevPass = @{}; foreach ($r in @($Baseline.Results)) { if ($r.pass -and $r.kind -ne 'live') { $prevPass[$r.id] = $true } }
        foreach ($r in $Run.Results) { if ($prevPass.ContainsKey($r.id) -and -not $r.pass) { $why += "REGRESSION $($r.id): $($r.detail)" } }
        if ([double]$Run.Summary.index -lt [double]$Baseline.Summary.index) { $why += ("index dropped {0} -> {1}" -f $Baseline.Summary.index, $Run.Summary.index) }
        if ([int]$Run.Summary.passed -lt [int]$Baseline.Summary.passed) { $why += ("passed cases dropped {0} -> {1}" -f $Baseline.Summary.passed, $Run.Summary.passed) }
    }
    return $why
}

function Save-HubBenchmark($Run, [string]$Note) {
    $dir = Join-Path $script:BenchDir 'results'
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    $json = $Run | ConvertTo-Json -Depth 6
    Write-HubFile (Join-Path $dir 'latest.json') $json
    $s = $Run.Summary
    $hist = Join-Path $script:BenchDir 'history.csv'
    if (-not (Test-Path -LiteralPath $hist)) { Write-HubFile $hist "utc,commit_before,mode,cases,passed,index,lessons,knowledge_sections,skills,live_cases,live_passed,note`n" }
    $n = ($Note -replace '[,\r\n]', ';')
    Add-Content -LiteralPath $hist -Value ("{0},{1},{2},{3},{4},{5},{6},{7},{8},{9},{10},{11}" -f $s.utc, $s.commit, $s.mode, $s.cases, $s.passed, $s.index, $s.lessons, $s.knowledge_sections, $s.skills, $s.live_cases, $s.live_passed, $n) -Encoding UTF8
    Write-HubReport $Run
}

function Write-HubReport($Run) {
    $hist = @(Import-Csv -LiteralPath (Join-Path $script:BenchDir 'history.csv'))
    $sb = New-Object Text.StringBuilder
    [void]$sb.AppendLine('# Template benchmark report')
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('Generated by Benchmark.ps1 / Learn.ps1. The index is the weighted pass rate of all cases; "passed" is')
    [void]$sb.AppendLine('the number of capabilities the template has proven. Every accepted change must keep every')
    [void]$sb.AppendLine('previously passing case passing and must not lower the index.')
    [void]$sb.AppendLine('')
    $s = $Run.Summary
    [void]$sb.AppendLine(("Latest: **index {0}**, {1}/{2} cases passed, {3} lessons, {4} knowledge sections, {5} skills ({6})." -f $s.index, $s.passed, $s.cases, $s.lessons, $s.knowledge_sections, $s.skills, $s.utc))
    if ([int]$s.live_cases -gt 0) { [void]$sb.AppendLine(("Live agent check: {0}/{1} answers contained the expected practices." -f $s.live_passed, $s.live_cases)) }
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('## Trend (most recent last)')
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('| When (UTC) | Mode | Passed | Index | Lessons | Note |')
    [void]$sb.AppendLine('|---|---|---|---|---|---|')
    foreach ($h in ($hist | Select-Object -Last 25)) { [void]$sb.AppendLine("| $($h.utc) | $($h.mode) | $($h.passed)/$($h.cases) | $($h.index) | $($h.lessons) | $($h.note) |") }
    [void]$sb.AppendLine('')
    $fails = @($Run.Results | Where-Object { -not $_.pass })
    [void]$sb.AppendLine("## Failing cases ($($fails.Count))")
    [void]$sb.AppendLine('')
    if (-not $fails.Count) { [void]$sb.AppendLine('None.') }
    foreach ($f in $fails) { [void]$sb.AppendLine("- ``$($f.id)``: $($f.detail)") }
    Write-HubFile (Join-Path $script:HubRoot 'BENCHMARK-REPORT.md') $sb.ToString()
}

# ---------------------------------------------------------------- harvesting lessons from task folders
function Get-HubHarvested {
    $p = Join-Path $script:StateDir 'harvested.json'
    if (-not (Test-Path -LiteralPath $p)) { return @{} }
    $h = @{}
    $arr = Get-Content -LiteralPath $p -Raw | ConvertFrom-Json
    foreach ($e in @($arr)) { $h[[string]$e.key] = $e }
    return $h
}
function Save-HubHarvested([hashtable]$H) { Write-HubFile (Join-Path $script:StateDir 'harvested.json') (ConvertTo-Json @($H.Values) -Depth 4) }

function Get-HubFileHash([string]$Path) { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.Substring(0, 16) }

function Get-HubCandidateLessons([string[]]$Projects) {
    $harvested = Get-HubHarvested
    $out = @()
    foreach ($p in $Projects) {
        if (-not (Test-Path -LiteralPath (Join-Path $p 'memory\lessons'))) { continue }
        foreach ($l in (Get-AgLessons $p | Where-Object { -not $_.Inherited -and $_.Status -eq 'approved' })) {
            $key = "$p|$($l.Id)|$(Get-HubFileHash $l.Path)"
            if ($harvested.ContainsKey($key)) { continue }
            $out += [pscustomobject]@{ Lesson = $l; Project = $p; Key = $key }
        }
    }
    return $out
}

function Test-HubTreeClean {
    $r = Invoke-HubGit @('status', '--porcelain', '--', 'AgentTemplate/knowledge', 'benchmarks')
    if ($r.Code -ne 0) { return "git status failed: $($r.Out)" }
    if ($r.Out.Trim()) { return "uncommitted changes in AgentTemplate/knowledge or benchmarks:`n$($r.Out)" }
    return ''
}

function Add-HubLessonToTemplate($Cand) {
    # Returns @{ Action = added|merged; Path; Backup; Id }
    $l = $Cand.Lesson
    $existing = @(Get-AgLessons $script:TemplateRoot | Where-Object { $_.Inherited })
    $key = Get-HubLessonKey $l
    $dup = $null; $best = 0.0
    foreach ($e in $existing) {
        if ($e.Id -eq $l.Id) { $dup = $e; break }
        if ($e.Domain -ne $l.Domain) { continue }
        $sim = Get-HubSimilarity $key (Get-HubLessonKey $e)
        if ($sim -gt $best) { $best = $sim; if ($sim -ge 0.6) { $dup = $e } }
    }
    $src = "$([IO.Path]::GetFileName($Cand.Project))"
    if ($dup) {
        # Same lesson seen again in another task: reinforce it (count + source), keep one copy.
        $text = [IO.File]::ReadAllText($dup.Path)
        $seen = 1; if ($text -match '(?m)^seen:\s*(\d+)') { $seen = [int]$Matches[1] }
        $seen++
        $backup = $text
        if ($text -match '(?m)^seen:') { $text = [regex]::Replace($text, '(?m)^seen:.*$', "seen: $seen", 1) } else { $text = [regex]::Replace($text, '(?m)^status:.*$', "`$0`nseen: $seen", 1) }
        if ($text -match '(?m)^also_seen_in:\s*\[(.*)\]') { $text = [regex]::Replace($text, '(?m)^also_seen_in:.*$', "also_seen_in: [$($Matches[1]), $src]", 1) }
        else { $text = [regex]::Replace($text, '(?m)^seen:.*$', "`$0`nalso_seen_in: [$src]", 1) }
        Write-HubFile $dup.Path $text
        return [pscustomobject]@{ Action = 'merged'; Path = $dup.Path; Backup = $backup; Id = $dup.Id; Similarity = $best }
    }
    $domain = ($l.Domain -replace '[^A-Za-z0-9_-]', ''); if (-not $domain) { $domain = 'general' }
    $dst = Join-Path $script:TemplateRoot "knowledge\lessons\$domain\$($l.Id).md"
    $text = [IO.File]::ReadAllText($l.Path)
    $text = [regex]::Replace($text, '(?m)^source_task:.*$', "source_task: $src`nharvested: $(Get-HubUtc)", 1)
    Write-HubFile $dst $text
    return [pscustomobject]@{ Action = 'added'; Path = $dst; Backup = $null; Id = $l.Id; Similarity = $best }
}

function Undo-HubLesson($Change) {
    if ($Change.Action -eq 'added') { Remove-Item -LiteralPath $Change.Path -Force -ErrorAction SilentlyContinue }
    else { Write-HubFile $Change.Path $Change.Backup }
}

function Write-HubProjectReport([string]$Project, [string[]]$Lines) {
    $p = Join-Path $Project '.agent\learn-report.md'
    if (-not (Test-Path -LiteralPath $p)) { Write-HubFile $p "# Lessons sent to the template`n`n" }
    Add-Content -LiteralPath $p -Value ($Lines | ForEach-Object { "- $(Get-HubUtc) $_" }) -Encoding UTF8
}

function Invoke-HubLearn([string[]]$Projects, [switch]$DryRun, [switch]$Live) {
    Import-HubAgentModule
    Set-AgRoot $script:TemplateRoot
    $summary = [pscustomobject]@{ added = 0; merged = 0; rejected = 0; candidates = 0; committed = $false; index_before = $null; index_after = $null; messages = @() }
    $cands = @(Get-HubCandidateLessons $Projects)
    $summary.candidates = $cands.Count
    if (-not $cands.Count) { Write-HubLog 'No new approved lessons.'; return $summary }
    $dirty = Test-HubTreeClean
    if ($dirty) { throw "Template knowledge has uncommitted changes; commit or discard them first.`n$dirty" }
    $baseline = Get-HubBaseline
    if (-not $baseline) {
        Write-HubLog 'No benchmark baseline yet: measuring the current template first.' Cyan
        $baseline = Invoke-HubBenchmark
        if (-not $DryRun) { Save-HubBenchmark $baseline 'baseline'; [void](Invoke-HubGit @('add', '--', 'benchmarks', 'BENCHMARK-REPORT.md')); [void](Invoke-HubGit @('commit', '-m', 'benchmark: baseline', '--', 'benchmarks', 'BENCHMARK-REPORT.md')) }
    }
    $summary.index_before = $baseline.Summary.index
    $harvested = Get-HubHarvested
    $accepted = @(); $current = $baseline
    foreach ($c in $cands) {
        $l = $c.Lesson
        $why = @(Test-HubLessonValid $l)
        if ($why.Count) {
            $summary.rejected++; $msg = "REJECTED $($l.Id) from $($c.Project): $($why -join '; ')"
            Write-HubLog $msg Yellow; $summary.messages += $msg; Write-HubProjectReport $c.Project @($msg)
            $harvested[$c.Key] = [pscustomobject]@{ key = $c.Key; result = 'rejected'; reason = ($why -join '; '); utc = (Get-HubUtc) }
            continue
        }
        $change = Add-HubLessonToTemplate $c
        $run = Invoke-HubBenchmark
        $must = @(); if ($change.Action -eq 'added') { $must = @("lesson:$($change.Id)") }
        $gate = @(Test-HubGate $run $current $must)
        if ($gate.Count) {
            Undo-HubLesson $change
            $summary.rejected++; $msg = "REJECTED $($l.Id) from $($c.Project) by the benchmark gate: $($gate -join '; ')"
            Write-HubLog $msg Yellow; $summary.messages += $msg; Write-HubProjectReport $c.Project @($msg, 'Fix: edit the lesson (tags/probe/text; probe_expect words must appear in the text) and run .\AGENT.ps1 -Learn again.')
            $harvested[$c.Key] = [pscustomobject]@{ key = $c.Key; result = 'rejected'; reason = ($gate -join '; '); utc = (Get-HubUtc) }
            continue
        }
        $current = $run
        if ($change.Action -eq 'added') { $summary.added++ } else { $summary.merged++ }
        $msg = "ACCEPTED $($l.Id) from $([IO.Path]::GetFileName($c.Project)) ($($change.Action)$(if ($change.Action -eq 'merged') { " into $($change.Id)" })); index $($run.Summary.index), passed $($run.Summary.passed)/$($run.Summary.cases)"
        Write-HubLog $msg Green; $summary.messages += $msg; Write-HubProjectReport $c.Project @($msg)
        $accepted += $change
        $harvested[$c.Key] = [pscustomobject]@{ key = $c.Key; result = $change.Action; reason = ''; utc = (Get-HubUtc) }
    }
    if ($accepted.Count -and $Live) {
        $liveRun = Invoke-HubBenchmark -Live
        $current = $liveRun
    }
    $summary.index_after = $current.Summary.index
    if ($DryRun) {
        foreach ($a in $accepted) { Undo-HubLesson $a }
        Write-HubLog "Dry run: $($accepted.Count) change(s) would be committed; nothing kept." Cyan
        return $summary
    }
    Save-HubHarvested $harvested
    if ($accepted.Count) {
        $note = "learn +$($summary.added) new, $($summary.merged) reinforced"
        Save-HubBenchmark $current $note
        [void](Invoke-HubGit @('add', '--', 'AgentTemplate/knowledge/lessons', 'benchmarks', 'BENCHMARK-REPORT.md'))
        $names = (@($accepted | ForEach-Object { $_.Id }) | Select-Object -Unique) -join ', '
        $r = Invoke-HubGit @('commit', '-m', ("{0} (index {1} -> {2})`n`nLessons: {3}" -f $note, $summary.index_before, $summary.index_after, $names), '--', 'AgentTemplate/knowledge/lessons', 'benchmarks', 'BENCHMARK-REPORT.md')
        $summary.committed = ($r.Code -eq 0)
        if ($r.Code -ne 0) { Write-HubLog "git commit failed: $($r.Out)" Red } else { Write-HubLog "Committed: $(Get-HubCommit) $note" Green }
    }
    return $summary
}

Export-ModuleMember -Function *
