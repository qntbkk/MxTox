<#
.SYNOPSIS
  Checks (and, only with your consent, installs) everything ICX needs, then writes
  script\config.local.json. Safe to run again at any time.
#>
[CmdletBinding()]
param([switch]$NoInstall)

$ErrorActionPreference = 'Continue'   # native tools write progress to stderr
# Pick up tools installed since this window opened (user/machine PATH from the registry).
$env:Path = (@([Environment]::GetEnvironmentVariable('Path', 'User'), [Environment]::GetEnvironmentVariable('Path', 'Machine'), $env:Path) | Where-Object { $_ }) -join ';'
Import-Module (Join-Path $PSScriptRoot 'ICX.psm1') -Force -DisableNameChecking
$cfg = Get-IcxConfig
$localPath = Join-Path $PSScriptRoot 'config.local.json'
$local = [ordered]@{}
if (Test-Path -LiteralPath $localPath) {
    (Get-Content -LiteralPath $localPath -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $local[$_.Name] = $_.Value }
}
$problems = New-Object System.Collections.Generic.List[string]

function Report([string]$Name, [bool]$Ok, [string]$Detail, [bool]$Required = $true) {
    if ($Ok) { Write-Host ("  [OK]   {0,-22} {1}" -f $Name, $Detail) -ForegroundColor Green }
    elseif ($Required) { Write-Host ("  [MISS] {0,-22} {1}" -f $Name, $Detail) -ForegroundColor Red; $problems.Add($Name) }
    else { Write-Host ("  [WARN] {0,-22} {1}" -f $Name, $Detail) -ForegroundColor Yellow }
}
function Offer-Winget([string]$What, [string]$Id) {
    if ($NoInstall -or -not (Get-Command winget.exe -ErrorAction SilentlyContinue)) { return $false }
    if (-not (Read-IcxYesNo "  Install $What now with winget ($Id)?" $true)) { return $false }
    & winget.exe install -e --id $Id --accept-package-agreements --accept-source-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    return $true
}
function Find-RealPython {
    $candidates = @()
    if ($local['python_dir']) { $candidates += (Join-Path $local['python_dir'] 'python.exe') }
    $candidates += @(Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe", "$env:ProgramFiles\Python3*\python.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | ForEach-Object { $_.FullName })
    foreach ($n in 'py.exe', 'python.exe', 'python3.exe') { $c = Get-Command $n -ErrorAction SilentlyContinue; if ($c) { $candidates += $c.Source } }
    foreach ($c in $candidates) {
        if ($c -like '*\WindowsApps\*') { continue }   # Microsoft Store alias stub
        $ErrorActionPreference = 'Continue'
        $exe = & $c -3 -c 'import sys; print(sys.executable) if sys.version_info >= (3, 9) else exit(1)' 2>$null
        if ($LASTEXITCODE -ne 0) { $exe = & $c -c 'import sys; print(sys.executable) if sys.version_info >= (3, 9) else exit(1)' 2>$null }
        if ($LASTEXITCODE -eq 0 -and $exe) { return ([string]$exe).Trim() }
    }
    return $null
}

Write-Host "`nICX prerequisite check" -ForegroundColor Cyan

# Git and Git Bash (required by Claude Code on Windows and by the toolkit)
$git = Resolve-IcxExe 'git'
if (-not $git -and (Offer-Winget 'Git for Windows' 'Git.Git')) { $git = Resolve-IcxExe 'git' }
Report 'Git' ([bool]$git) $git
$bash = [string]$cfg.bash
if (-not (Test-Path -LiteralPath $bash) -and $git) { $bash = Join-Path (Split-Path (Split-Path $git)) 'bin\bash.exe' }
Report 'Git Bash' (Test-Path -LiteralPath $bash) $bash
$local['bash'] = $bash

# mxcli (customcli) and the pinned toolkit
# Configured path first; otherwise this folder's own .\customcli (installed on request, verified by SHA256).
$mxOwn = Join-Path (Split-Path $PSScriptRoot) 'customcli\mxcli\v0.30.0\mxcli.exe'
if (-not (Test-Path -LiteralPath $cfg.mxcli)) {
    if (-not (Test-Path -LiteralPath $mxOwn) -and -not $NoInstall -and (Read-IcxYesNo "  mxcli not found at $($cfg.mxcli). Download mxcli v0.30.0 into .\customcli now?" $true)) { & (Join-Path $PSScriptRoot 'Install-MxCli.ps1') | Out-Host }
    if (Test-Path -LiteralPath $mxOwn) { $cfg.mxcli = $mxOwn; $local['mxcli'] = $mxOwn }
}
$mxOk = Test-Path -LiteralPath $cfg.mxcli
$mxVer = ''; if ($mxOk) { $mxVer = (& $cfg.mxcli --version 2>&1 | Select-Object -First 1) }
Report 'mxcli' $mxOk "$($cfg.mxcli) $mxVer"
$tkOwn = Join-Path (Split-Path $PSScriptRoot) 'customcli\mxcli-project-toolkit'
if (-not (Test-Path -LiteralPath (Join-Path $cfg.toolkit_dir 'bin\gate-check.sh'))) {
    if (-not (Test-Path -LiteralPath (Join-Path $tkOwn 'bin\gate-check.sh')) -and -not $NoInstall -and (Read-IcxYesNo "  Project toolkit not found at $($cfg.toolkit_dir). Clone the pinned toolkit into .\customcli now?" $true)) { & (Join-Path $PSScriptRoot 'Install-Toolkit.ps1') | Out-Host }
    if (Test-Path -LiteralPath (Join-Path $tkOwn 'bin\gate-check.sh')) { $cfg.toolkit_dir = $tkOwn; $local['toolkit_dir'] = $tkOwn }
}
Report 'Project toolkit' (Test-Path -LiteralPath (Join-Path $cfg.toolkit_dir 'bin\gate-check.sh')) $cfg.toolkit_dir

# Mendix MxBuild + Java
$mxbuild = [string]$cfg.mxbuild
if (-not (Test-Path -LiteralPath $mxbuild)) {
    $found = Get-ChildItem "$env:ProgramFiles\Mendix\*\modeler\mxbuild.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
    if ($found) { $mxbuild = $found.FullName; $local['mendix_version'] = $found.Directory.Parent.Name }
}
Report 'Mendix MxBuild' (Test-Path -LiteralPath $mxbuild) "$mxbuild  (install Mendix Studio Pro $($cfg.mendix_version) if missing)"
$local['mxbuild'] = $mxbuild
$java = [string]$cfg.java_home
if (-not (Test-Path -LiteralPath (Join-Path $java 'bin\java.exe'))) {
    $j = Get-ChildItem "$env:ProgramFiles\Eclipse Adoptium\jdk-21*", "$env:ProgramFiles\Java\jdk-21*" -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
    if ($j) { $java = $j.FullName }
}
Report 'Java 21 JDK' (Test-Path -LiteralPath (Join-Path $java 'bin\java.exe')) $java
$local['java_home'] = $java

# Python 3 (the toolkit's Bash scripts need a REAL python, not the Store alias)
$py = Find-RealPython
if (-not $py -and (Offer-Winget 'Python 3.12' 'Python.Python.3.12')) { $py = Find-RealPython }
Report 'Python 3' ([bool]$py) $(if ($py) { $py } else { 'needed by toolkit scripts. winget blocked / no admin: instruction\Install-Without-Admin.md' })
if ($py) { $local['python_dir'] = (Split-Path $py) }

# Node.js (stage 6 browser tests, some page checks) - optional until stage 6
$node = Resolve-IcxExe 'node'
$nvmHome = [Environment]::GetEnvironmentVariable('NVM_HOME', 'User')
$nodeCandidates = @($local['node_dir'])
if ($nvmHome) { $nodeCandidates += @((Join-Path $nvmHome '.nodejs'), (Join-Path $nvmHome '.shim')) }   # nvm-windows 2.x
$nodeCandidates += @(Get-ChildItem "$env:LOCALAPPDATA\Programs" -Directory -Filter 'node-v*-win-x64' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { $_.FullName })
foreach ($c in $nodeCandidates) { if (-not $node -and $c) { $node = Resolve-IcxExe (Join-Path $c 'node.exe') } }
if (-not $node -and (Offer-Winget 'Node.js LTS (needed for stage 6 tests)' 'OpenJS.NodeJS.LTS')) { $node = Resolve-IcxExe 'node' }
Report 'Node.js' ([bool]$node) $(if ($node) { $node } else { 'optional now, required for stage 6 tests (nvm: instruction\Install-Without-Admin.md)' }) $false
if ($node) { $local['node_dir'] = (Split-Path $node) }

# Claude Code CLI
$claude = Resolve-IcxExe ([string]$cfg.claude)
if (-not $claude) { $claude = Resolve-IcxExe (Join-Path $env:USERPROFILE '.local\bin\claude.exe') }
if (-not $claude -and -not $NoInstall) {
    if (Read-IcxYesNo '  Claude Code is not installed. Run the official installer (irm https://claude.ai/install.ps1 | iex) now?' $true) {
        Invoke-RestMethod 'https://claude.ai/install.ps1' | Invoke-Expression
        $claude = Resolve-IcxExe (Join-Path $env:USERPROFILE '.local\bin\claude.exe')
        if (-not $claude) { $claude = Resolve-IcxExe 'claude' }
    }
}
$cv = ''; if ($claude) { $cv = (& $claude --version 2>&1 | Select-Object -First 1) }
Report 'Claude Code' ([bool]$claude) "$claude $cv"
if ($claude) { $local['claude'] = $claude }

# Apps folder: short path on purpose (Mendix tooling refuses paths over 259 characters)
# A relative apps_dir in config.example.json (template copies: ..\mxapps) stays relative, so a
# copied template folder keeps generating into its OWN mxapps folder.
$exampleApps = [string]((Get-Content -LiteralPath (Join-Path $PSScriptRoot 'config.example.json') -Raw | ConvertFrom-Json).apps_dir)
if (-not $local['apps_dir'] -and [IO.Path]::IsPathRooted($exampleApps)) { $local['apps_dir'] = $cfg.apps_dir }
$appsDir = $cfg.apps_dir; if ($local['apps_dir']) { $appsDir = $local['apps_dir'] }
New-Item -ItemType Directory -Path $appsDir -Force | Out-Null
Report 'Apps folder' $true $appsDir

$local['setup_complete'] = ($problems.Count -eq 0)
($local | ConvertTo-Json -Depth 5) | Set-Content -LiteralPath $localPath -Encoding UTF8
Write-Host "`nDetected paths saved to $localPath" -ForegroundColor Gray
if ($problems.Count) {
    Write-Host "Fix these and run .\script\Setup.ps1 again: $($problems -join ', ')" -ForegroundColor Red
} else {
    Write-Host 'All required tools are ready. Next: put your documents in the requirement folder and run .\ICX.ps1' -ForegroundColor Green
}
