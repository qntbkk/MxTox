<#
.SYNOPSIS
  ICX console: generate a Mendix application from the documents in .\requirement,
  one stage at a time, using mxcli + the project toolkit + Claude Code (API key).

.EXAMPLE
  .\ICX.ps1                                   # menu: step by step, you start every stage
  .\ICX.ps1 -App ITSupport                    # open an existing app directly
  .\ICX.ps1 -TestEndpoint                     # check gateway, model and prompt caching (< EUR 0.05)
  .\ICX.ps1 -SetupNotify                      # LINE / WhatsApp / Teams notifications
  .\ICX.ps1 -App ITSupport -Headless -MaxEuro 120 -Package
                                              # unattended: all stages, then the .mda
  .\ICX.ps1 -App ITSupport -Headless -Through 2   # unattended up to stage 2 only
  .\ICX.ps1 -App PredictiveMaintenance -Requirements .\requirement-PredictiveMaintenance -Guided
                                              # pipeline that runs stage after stage and asks you when needed
  .\ICX.ps1 -App PredictiveMaintenance -RunApp     # start the generated app and open it
  .\ICX.ps1 -New AssetRegister                # create requirements\AssetRegister from the template (no tokens)
  .\ICX.ps1 -From .\requirements\AssetRegister    # ONE command: everything app.json asks for
                                              # (create app, all stages, package, start the app)
  .\ICX.ps1 -SetupMarketplace                 # Mendix token so the agent can install Marketplace content
  .\ICX.ps1 -FixDefects                       # QA defects in .\defects -> agent fixes them (template copy)
  .\ICX.ps1 -Enhance                          # change requests in .\enhancements -> agent builds them
  .\ICX.ps1 -Enhance -Request "Add Excel export to the findings list"
  .\ICX.ps1 -RefreshMemory                    # rewrite docs\APP-MEMORY.md + RESUME.md (small token cost)
  .\ICX.ps1 -UserManual                       # (re)write the user manual + QA test guide -> .\manual
  .\ICX.ps1 -CostReport                       # write COST-REPORT.md (tokens and EUR per stage, no tokens)
#>
[CmdletBinding()]
param(
    [string]$App = '',
    [string]$Requirements = '',
    [switch]$Guided,
    [switch]$RunApp,
    [switch]$StopApp,
    [switch]$Headless,
    [ValidateSet('P','0','1','2','3','4','5','6')][string]$Through = '6',
    [double]$MaxEuro = 0,
    [switch]$Package,
    [switch]$SetupNotify,
    [switch]$TestEndpoint,
    [string]$New = '',
    [string]$From = '',
    [string]$Project = '',
    [switch]$SetupLine,
    [switch]$TestLine,
    [switch]$TestLineAgent,
    [switch]$SetupMarketplace,
    [switch]$FixDefects,
    [switch]$Enhance,
    [string]$Request = '',
    [switch]$RefreshMemory,
    [switch]$UserManual,
    [switch]$CostReport
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'script\ICX.psm1') -Force -DisableNameChecking

$cfgPath = Join-Path $PSScriptRoot 'script\config.local.json'
$cfg = $null
if (Test-Path -LiteralPath $cfgPath) { $cfg = Get-IcxConfig }
if (-not $cfg -or $cfg.setup_complete -ne $true) {
    Write-Host 'Checking prerequisites (script\Setup.ps1)...' -ForegroundColor Cyan
    & (Join-Path $PSScriptRoot 'script\Setup.ps1')
    $cfg = Get-IcxConfig
    if ($cfg.setup_complete -ne $true) { Write-Host 'Setup is not complete yet; fix the items above and run .\ICX.ps1 again.' -ForegroundColor Red; return }
}

Write-Host ''
Write-Host '  ICX - Mendix app generation with mxcli + toolkit + Claude Code' -ForegroundColor Cyan
Write-Host "  LLM endpoint:        $(Get-IcxBaseUrl)  (model $($cfg.model))" -ForegroundColor Gray
Write-Host "  Requirements folder: $($cfg.requirement_dir)" -ForegroundColor Gray
Write-Host "  Apps folder:         $($cfg.apps_dir)" -ForegroundColor Gray

if ($SetupNotify) { Set-IcxNotify; return }
if ($SetupLine) { Set-IcxLineTwoWay; return }
if ($TestLine) { Test-IcxLine; return }
if ($TestLineAgent) { Invoke-IcxLineAgentDemo $cfg; return }
if ($New) { [void](New-IcxRequirementPackage $cfg $New); return }
if ($SetupMarketplace) { Set-IcxMendixPat $cfg; return }

# Template copy (MendixAppTemplate): app.json next to ICX.ps1, documents in .\requirements,
# the generated app in .\mxapps\<Project>. One template copy = one app.
$rootPkg = Join-Path $PSScriptRoot 'app.json'
if ((Test-Path -LiteralPath $rootPkg) -and -not $App -and -not $Project -and -not $From) {
    $an = [string](Get-Content -LiteralPath $rootPkg -Raw | ConvertFrom-Json).app_name
    if ($an -and $an -ne 'MyApp' -and (Read-IcxState (Get-IcxAppDir $cfg $an))) { $App = $an }
}
$pkgJson = ''
if ($Project) {
    if (-not (Test-Path -LiteralPath $rootPkg)) { throw "-Project is for a MendixAppTemplate copy (app.json next to ICX.ps1). Here use -New / -From." }
    $o = Get-Content -LiteralPath $rootPkg -Raw | ConvertFrom-Json
    $old = [string]$o.app_name
    $existing = Read-IcxState (Get-IcxAppDir $cfg $Project)
    if ($existing -and [string]$existing.app -ne $Project) {
        throw "This template copy already holds app '$($existing.app)' ($($existing.project)). Copy the clean template again for a new app."
    }
    if (-not (Test-IcxFlatApps $cfg) -and $old -and $old -ne 'MyApp' -and $old -ne $Project -and (Read-IcxState (Get-IcxAppDir $cfg $old))) {
        throw "This template copy already holds app '$old'. Copy the clean template again for a new app."
    }
    if ($old -ne $Project) { $o.app_name = $Project; Write-IcxFile $rootPkg ($o | ConvertTo-Json -Depth 5) }
    $From = $cfg.requirement_dir; $pkgJson = $rootPkg
    if ($cfg.apps_dir.Length -gt 70) { Write-Host "  WARNING: $($cfg.apps_dir) is long. Mendix fails on paths over 259 characters; prefer a short folder such as C:\Apps\$Project." -ForegroundColor Yellow }
    if (-not (Read-IcxState (Get-IcxAppDir $cfg $Project))) {
        $warn = @(Test-IcxPackageFilled $From)
        if ($warn.Count) {
            Write-Host "`nThe requirement folder still looks like the empty template:" -ForegroundColor Yellow
            $warn | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
            if (-not (Read-IcxYesNo 'Start anyway?' $false)) { Write-Host "Fill in .\requirements (see README.md), then run .\ICX.ps1 -Project $Project again." -ForegroundColor Cyan; return }
        }
    }
}

$pkgMode = ''; $runAfter = $false
if ($From) {
    if (-not (Test-Path -LiteralPath $From -PathType Container)) { throw "Requirement package not found: $From" }
    $pkg = Read-IcxPackage $From $pkgJson
    $App = $pkg.app_name; $Requirements = $From; $pkgMode = [string]$pkg.interview_mode
    if (-not $PSBoundParameters.ContainsKey('MaxEuro') -and [double]$pkg.max_euro -gt 0) { $MaxEuro = [double]$pkg.max_euro }
    if (-not $PSBoundParameters.ContainsKey('Through')) { $Through = [string]$pkg.through }
    if ($pkg.mode -eq 'headless') { $Headless = $true } else { $Guided = $true }
    $Package = [bool]$pkg.package; $runAfter = [bool]$pkg.run_app
    Set-IcxPackagePolicy -AutoStart ([bool]$pkg.auto_start_stages) -AutoApproveSoft ($pkg.approve -eq 'hard-gates') -AutoFinish $true -Package $Package -Run $runAfter
    Write-Host ("  Package:             {0}  (app {1}, mode {2}, interview {3}, approve {4}, budget EUR {5:N0})" -f $From, $App, $pkg.mode, $pkgMode, $pkg.approve, $MaxEuro) -ForegroundColor Gray
}

# app.json switches for downloads (marketplace, custom_widgets) are kept in the app state.
function Set-StateDownloads($s) {
    if (-not ($From -and $pkg)) { return }
    $s | Add-Member -NotePropertyName allow_marketplace -NotePropertyValue ([bool]$pkg.marketplace) -Force
    $s | Add-Member -NotePropertyName allow_npm -NotePropertyValue ([bool]$pkg.custom_widgets) -Force
    Save-IcxState $s
}

if ($CostReport -or $FixDefects -or $Enhance -or $RefreshMemory -or $UserManual) {
    $st = $null; if ($App) { $st = Read-IcxState (Get-IcxAppDir $cfg $App) }
    if (-not $st) { throw 'No generated app found. In a template copy run it from the copy folder after generation; otherwise add -App <Name>.' }
    if ($CostReport) { [void](Write-IcxCostReport $cfg $st); return }
    $pj = ''
    if (Test-Path -LiteralPath $rootPkg) { $pj = $rootPkg }
    elseif ($st.requirement_dir -and (Test-Path -LiteralPath (Join-Path $st.requirement_dir 'app.json'))) { $pj = Join-Path $st.requirement_dir 'app.json' }
    if ($pj) {
        $pkg = Read-IcxPackage (Split-Path $pj) $pj; $From = Split-Path $pj
        Set-IcxPackagePolicy -AutoStart $true -AutoApproveSoft $false -AutoFinish $true -Package ([bool]$pkg.package) -Run ([bool]$pkg.run_app)
        Set-StateDownloads $st
    } else { Set-IcxPackagePolicy -AutoStart $true -AutoApproveSoft $false -AutoFinish $false }
    if ($MaxEuro -gt 0) { $st.max_total_eur = $MaxEuro; Save-IcxState $st }
    [void](Request-IcxApiKey $cfg.model)
    if ($UserManual) { $r = Invoke-IcxUserManual $cfg $st; try { [void](Write-IcxCostReport $cfg $st) } catch { }; Write-Host "User manual: $r" -ForegroundColor Cyan; return }
    if ($RefreshMemory) { $r = Invoke-IcxMemoryRefresh $cfg $st; try { [void](Write-IcxCostReport $cfg $st) } catch { }; Write-Host "Memory hand-over: $r" -ForegroundColor Cyan; return }
    if ($Enhance) {
        $r = Invoke-IcxEnhance $cfg $st $Request
        Show-IcxStatus $st
        Write-Host "Enhancement: $r. Run .\ICX.ps1 -Enhance again for the next round." -ForegroundColor Cyan
        return
    }
    $r = Invoke-IcxDefectFix $cfg $st $Request
    Show-IcxStatus $st
    Write-Host "Defect fixing: $r. Run .\ICX.ps1 -FixDefects again for the next QA round." -ForegroundColor Cyan
    return
}

if ($RunApp -or $StopApp) {
    $st = $null; if ($App) { $st = Read-IcxState (Get-IcxAppDir $cfg $App) }
    if (-not $st) { throw "Use -App <Name> of an existing app with -RunApp / -StopApp." }
    if ($StopApp) { Stop-IcxApp $cfg $st } else { Start-IcxApp $cfg $st }
    return
}
if ($Requirements -and -not (Test-Path -LiteralPath $Requirements -PathType Container)) { throw "Requirement folder not found: $Requirements" }

# Ask for the LLM API key up front (checked against the endpoint without spending tokens).
[void](Request-IcxApiKey $cfg.model)

if ($TestEndpoint) { [void](Test-IcxEndpoint $cfg $cfg.model); return }

if ($Guided) {
    if (-not $App) { throw 'Guided needs -App <Name> (it is created from -Requirements, or the requirement folder, if it does not exist).' }
    if (-not (Read-IcxState (Get-IcxAppDir $cfg $App))) {
        Write-Host "App '$App' does not exist yet; it is created first (no tokens)." -ForegroundColor Cyan
        if (-not (New-IcxApp $cfg $App $pkgMode $Requirements)) { throw "Could not create app '$App'." }
        if ($From -and $pkg.model) { $st0 = Read-IcxState (Get-IcxAppDir $cfg $App); $st0.model = [string]$pkg.model; Save-IcxState $st0 }
    }
    $state = Read-IcxState (Get-IcxAppDir $cfg $App)
    if ($MaxEuro -gt 0) { $state.max_total_eur = $MaxEuro; Save-IcxState $state }
    Set-StateDownloads $state
    Show-IcxStatus $state
    $result = Invoke-IcxGuided $cfg $state $Through
    Show-IcxStatus $state
    try { [void](Write-IcxCostReport $cfg $state) } catch { }
    Write-Host "Guided pipeline: $result. Run the same command again to continue." -ForegroundColor Cyan
    return
}

if ($Headless) {
    if (-not $App) { throw 'Headless needs -App <Name> (it is created from the requirement folder if it does not exist).' }
    if (-not (Read-IcxState (Get-IcxAppDir $cfg $App))) {
        if (-not (New-IcxApp $cfg $App 'auto' $Requirements)) { throw "Could not create app '$App'." }
        if ($From -and $pkg.model) { $st0 = Read-IcxState (Get-IcxAppDir $cfg $App); $st0.model = [string]$pkg.model; Save-IcxState $st0 }
    }
    $state = Read-IcxState (Get-IcxAppDir $cfg $App)
    if ($MaxEuro -gt 0) { $state.max_total_eur = $MaxEuro; Save-IcxState $state }
    Set-StateDownloads $state
    Show-IcxStatus $state
    Write-Host ''
    Write-Host ("HEADLESS: stages up to {0} run without questions (interview mode auto). Budget EUR {1:N0}." -f $Through, [double]$state.max_total_eur) -ForegroundColor Yellow
    Write-Host 'Limits pause and retry automatically; you are notified. Ctrl+C stops safely; run the same command to resume.' -ForegroundColor Yellow
    if (-not (Read-IcxYesNo 'Start the headless run now? It spends LLM tokens' $false)) { return }
    $result = Invoke-IcxHeadless $cfg $state $Through -Package:$Package
    Show-IcxStatus $state
    try { [void](Write-IcxCostReport $cfg $state) } catch { }
    Write-Host "Headless result: $result" -ForegroundColor Cyan
    if ($runAfter -and $result -eq 'done' -and $Through -eq '6') { Start-IcxApp $cfg $state }
    return
}

function Select-App {
    $apps = @(Get-IcxApps $cfg)
    Write-IcxTitle 'Applications'
    for ($i = 0; $i -lt $apps.Count; $i++) { Write-Host ("  {0}. {1}" -f ($i + 1), $apps[$i]) }
    Write-Host '  N. Create a NEW app from the requirement folder'
    Write-Host '  Q. Quit'
    while ($true) {
        $a = (Read-Host 'Choice').Trim()
        if ($a -ieq 'Q') { return $null }
        if ($a -ieq 'N') { return (New-IcxApp $cfg '' '' $Requirements) }
        if ($a -match '^\d+$' -and [int]$a -ge 1 -and [int]$a -le $apps.Count) { return $apps[[int]$a - 1] }
    }
}

if (-not $App) { $App = Select-App }
while ($App) {
    $state = Read-IcxState (Get-IcxAppDir $cfg $App)
    if (-not $state) { Write-Host "App '$App' not found in $($cfg.apps_dir)." -ForegroundColor Red; $App = Select-App; continue }
    Save-IcxState $state
    Show-IcxStatus $state
    $next = Get-IcxNextStage $state
    $paused = @($state.stages | Where-Object { $_.status -eq 'paused' })[0]
    $asking = @($state.stages | Where-Object { $_.status -eq 'needs_input' })[0]
    $review = @($state.stages | Where-Object { $_.status -eq 'review' })[0]

    Write-IcxTitle 'What next? (nothing runs until you choose)'
    $menu = [ordered]@{}
    if ($paused) { $menu['1'] = "Continue paused step   (stage $($paused.id): $($paused.pause_reason))" }
    if ($asking) { $menu['2'] = "Answer agent questions (stage $($asking.id))" }
    if ($review) {
        $menu['3'] = "Approve stage $($review.id) and unlock the next stage"
        $menu['4'] = "Give feedback - agent revises stage $($review.id)"
        $menu['5'] = "Run gate check for stage $($review.id) again (no tokens)"
    }
    if ($next -and $next.status -eq 'not_started' -and -not $paused -and -not $asking -and -not $review) {
        $menu['6'] = "Run next stage: $($next.id) - $($next.name)"
    }
    if ($next -and $next.status -eq 'not_started' -and ($paused -or $asking -or $review)) {
        Write-Host "  (Stage $($next.id) unlocks after the current stage is approved.)" -ForegroundColor DarkGray
    }
    $menu['7'] = 'Redo a stage from scratch (choose stage)'
    $menu['8'] = 'Open interactive Claude Code in the project'
    $menu['9'] = 'Re-import requirement documents'
    $menu['B'] = 'Build .mda deployment package (MxBuild)'
    $menu['G'] = 'Run the remaining stages GUIDED (stage after stage, asks you when needed)'
    $menu['R'] = 'Run the app locally and open it (http://localhost:8080)'
    $menu['X'] = 'Stop the locally running app'
    $menu['H'] = 'Run the remaining stages HEADLESS (unattended, auto mode)'
    $menu['D'] = 'Fix QA defects (files in the defects folder)'
    $menu['U'] = 'Enhance: build change requests (files in the enhancements folder, or type one)'
    $menu['Y'] = 'Refresh the project memory (docs\APP-MEMORY.md, RESUME.md)'
    $menu['O'] = 'Write / update the user manual and QA test guide (.\manual)'
    $menu['C'] = 'Write the cost report (tokens and EUR per stage, no tokens)'
    $menu['P'] = 'Mendix Marketplace token (lets the agent install modules/widgets)'
    $menu['E'] = ('Change total budget (now EUR {0:N0})' -f [double]$state.max_total_eur)
    $menu['N'] = 'Set up phone notifications (LINE / WhatsApp / Teams)'
    $menu['T'] = 'Test LLM endpoint and caching (< EUR 0.05)'
    $menu['M'] = "Change model (now $($state.model))"
    $menu['K'] = 'Change API key'
    $menu['A'] = 'Switch / create app'
    $menu['Q'] = 'Quit (everything is saved)'
    foreach ($k in $menu.Keys) { Write-Host ("  {0}. {1}" -f $k, $menu[$k]) }
    $choice = Read-IcxChoice 'Choice' @($menu.Keys)

    try {
        switch ($choice) {
            '1' { Invoke-IcxStep $cfg $state $paused.id 'resume' $paused.pause_reason }
            '2' {
                Show-IcxStageOutcome $state $asking
                $ans = Read-IcxMultiline 'Your answers (refer to Q1, Q2, ...):'
                if ($ans) {
                    Add-Content -LiteralPath (Join-Path $state.project '.icx\decisions.md') -Value "- $(Get-IcxUtc) Stage $($asking.id) answers from operator $($env:USERNAME):`n$ans`n" -Encoding UTF8
                    Invoke-IcxStep $cfg $state $asking.id 'answers' $ans
                }
            }
            '3' { Approve-IcxStage $cfg $state $review }
            '4' {
                $fb = Read-IcxMultiline "What should change in stage $($review.id)?"
                if ($fb) {
                    Add-Content -LiteralPath (Join-Path $state.project '.icx\decisions.md') -Value "- $(Get-IcxUtc) Stage $($review.id) feedback from operator $($env:USERNAME):`n$fb`n" -Encoding UTF8
                    Invoke-IcxStep $cfg $state $review.id 'feedback' $fb
                }
            }
            '5' { [void](Invoke-IcxGate $cfg $state $review.id) }
            '6' {
                if (Read-IcxYesNo "Start stage $($next.id) - $($next.name) now? It uses AI tokens" $true) { Invoke-IcxStep $cfg $state $next.id 'start' }
            }
            '7' {
                $ids = @($state.stages | ForEach-Object { $_.id })
                $s = Read-IcxChoice "Stage to redo ($($ids -join ', '))" $ids
                Write-Host "Stage $s and every later stage will be marked not started (files on disk are kept)." -ForegroundColor Yellow
                if (Read-IcxYesNo 'Continue?' $false) {
                    $hit = $false
                    foreach ($st in $state.stages) { if ($st.id -eq $s) { $hit = $true }; if ($hit) { $st.status = 'not_started'; $st.gate = ''; $st.pause_reason = ''; $st.questions = @() } }
                    Save-IcxState $state
                    if (Read-IcxYesNo "Start stage $s now?" $true) { Invoke-IcxStep $cfg $state $s 'start' }
                }
            }
            '8' { Start-IcxInteractive $cfg $state $(if ($paused) { $paused } elseif ($asking) { $asking } elseif ($review) { $review } else { $null }) }
            '9' { Update-IcxRequirements $cfg $state }
            'B' { Invoke-IcxPackage $cfg $state }
            'H' {
                $t = Read-IcxChoice 'Run headless through which stage? [6]' @('P','0','1','2','3','4','5','6') '6'
                Write-Host 'Stages run without questions (auto mode); a stage is accepted when its gate passes. Pauses retry automatically.' -ForegroundColor Yellow
                if (Read-IcxYesNo 'Start now? It spends LLM tokens' $false) { [void](Invoke-IcxHeadless $cfg $state $t -Package:($t -eq '6')) }
            }
            'E' {
                $n = Read-Host 'New total budget in EUR'
                if ($n -match '^\d+([.,]\d+)?$') { $state.max_total_eur = [double]($n -replace ',', '.'); Save-IcxState $state }
            }
            'G' { [void](Invoke-IcxGuided $cfg $state '6') }
            'D' { [void](Invoke-IcxDefectFix $cfg $state) }
            'U' {
                $req = Read-IcxMultiline 'Describe the change (or leave empty to use the files in the enhancements folder):'
                [void](Invoke-IcxEnhance $cfg $state $req)
            }
            'Y' { [void](Invoke-IcxMemoryRefresh $cfg $state) }
            'O' { [void](Invoke-IcxUserManual $cfg $state) }
            'C' { [void](Write-IcxCostReport $cfg $state) }
            'P' { Set-IcxMendixPat $cfg }
            'R' { Start-IcxApp $cfg $state }
            'X' { Stop-IcxApp $cfg $state }
            'N' { Set-IcxNotify }
            'T' { [void](Test-IcxEndpoint $cfg $state.model) }
            'M' { Select-IcxModel $state }
            'K' { [void](Request-IcxApiKey $state.model -ForceNew) }
            'A' { $App = Select-App }
            'Q' { $App = $null }
        }
    } catch {
        Write-Host "Error: $($_.Exception.Message)" -ForegroundColor Red
        Write-Host 'Nothing was discarded. Fix the problem and choose the step again.' -ForegroundColor Yellow
    }
}
Write-Host 'Bye. Run .\ICX.ps1 again any time; paused work continues where it stopped.' -ForegroundColor Cyan
