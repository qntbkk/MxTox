[CmdletBinding()]
param(
    [string]$Destination = '',
    [string]$Commit = 'dbd9b3e5e348dd851647b4cee19263401f9c5390'
)
$ErrorActionPreference = 'Stop'
if (-not $Destination) { $Destination = Join-Path (Split-Path $PSScriptRoot) 'customcli\mxcli-project-toolkit' }
if ($Commit -notmatch '^[a-f0-9]{40}$') { throw 'Specify the full reviewed toolkit commit SHA.' }
if (Test-Path -LiteralPath $Destination) {
    $current = & git -C $Destination rev-parse HEAD
    if ($LASTEXITCODE -ne 0 -or $current -ne $Commit) {
        throw 'Destination exists at another revision. Use a new directory or review the upgrade manually.'
    }
    $dirty = @(& git -C $Destination status --porcelain)
    if ($LASTEXITCODE -ne 0 -or $dirty.Count) { throw 'Toolkit checkout has uncommitted changes. Review and commit a customization before changing its pin.' }
    Write-Host "Already pinned to $Commit"
    return
}
& git -c core.autocrlf=false clone --no-checkout https://github.com/MendixMau/mxcli-project-toolkit.git $Destination
if ($LASTEXITCODE -ne 0) { throw 'Toolkit clone failed.' }
& git -C $Destination config core.autocrlf false
& git -C $Destination checkout --detach $Commit
if ($LASTEXITCODE -ne 0) { throw 'Pinned commit could not be checked out.' }
Write-Host "Toolkit installed at $Destination"
