<#
.SYNOPSIS
  Measure how "intelligent" the template is. Offline (free): for every benchmark case and every
  lesson probe, does the agent's own retrieval put the right lesson and knowledge in front of
  it? Plus structure checks (scripts parse, skills valid, lessons complete). -Live also asks the
  real agent and grades its answers (costs tokens).

.EXAMPLE
  .\Benchmark.ps1                  # show the score, compare with the last accepted run
  .\Benchmark.ps1 -Record          # save to benchmarks\history.csv if it does not regress
  .\Benchmark.ps1 -Gate            # exit 1 on regression (used by the git pre-commit hook)
  .\Benchmark.ps1 -Live -MaxLive 5 # plus 5 real agent answers (~EUR 0.5-1.5)
  .\Benchmark.ps1 -SelfTest        # also run the template's offline self-test
#>
[CmdletBinding()]
param([switch]$Record, [switch]$Gate, [switch]$Live, [int]$MaxLive = 5, [switch]$SelfTest, [string]$Note = 'manual')
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'hub\Hub.psm1') -Force -DisableNameChecking
$run = Invoke-HubBenchmark -Live:$Live -MaxLive $MaxLive
if ($SelfTest) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'AgentTemplate\script\tests\Test-Agent.ps1') | Out-Host
    $run.Results += [pscustomobject]@{ id = 'structure:selftest'; kind = 'structure'; pass = ($LASTEXITCODE -eq 0); detail = "exit $LASTEXITCODE"; weight = 5 }
}
$s = $run.Summary
$base = Get-HubBaseline
Write-Host ''
Write-Host ("Benchmark: index {0}, {1}/{2} cases passed, {3} lessons, {4} knowledge sections, {5} skills" -f $s.index, $s.passed, $s.cases, $s.lessons, $s.knowledge_sections, $s.skills) -ForegroundColor Cyan
if ($Live) { Write-Host ("Live: {0}/{1} agent answers contained the expected practices" -f $s.live_passed, $s.live_cases) -ForegroundColor Cyan }
foreach ($f in @($run.Results | Where-Object { -not $_.pass })) { Write-Host "  FAIL $($f.id): $($f.detail)" -ForegroundColor Yellow }
$why = @(Test-HubGate $run $base)
if ($base) { Write-Host ("Last accepted: index {0}, {1}/{2} ({3})" -f $base.Summary.index, $base.Summary.passed, $base.Summary.cases, $base.Summary.utc) -ForegroundColor Gray }
if ($why.Count) { Write-Host 'GATE: REGRESSION' -ForegroundColor Red; $why | ForEach-Object { Write-Host "  $_" -ForegroundColor Red } }
else { Write-Host 'GATE: OK (nothing that passed before fails now; index not lower)' -ForegroundColor Green }
if ($Record) {
    if ($why.Count) { Write-Host 'Not recorded: fix the regression first.' -ForegroundColor Red; exit 1 }
    Save-HubBenchmark $run $Note
    Write-Host 'Recorded in benchmarks\history.csv and BENCHMARK-REPORT.md.' -ForegroundColor Green
}
if ($Gate -and $why.Count) { exit 1 }
exit 0
