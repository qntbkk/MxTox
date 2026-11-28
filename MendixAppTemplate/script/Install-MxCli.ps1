[CmdletBinding()]
param(
    [string]$Version = 'v0.30.0',
    [string]$InstallRoot = '',
    [switch]$AddToUserPath
)
$ErrorActionPreference = 'Stop'
if (-not $InstallRoot) { $InstallRoot = Join-Path (Split-Path $PSScriptRoot) 'customcli\mxcli' }
if ($Version -notmatch '^v\d+\.\d+\.\d+$') { throw 'Use an explicit version tag, for example v0.30.0.' }
$architecture = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
$assetName = switch ($architecture) {
    'x64' { 'mxcli-windows-amd64.exe' }
    'arm64' { 'mxcli-windows-arm64.exe' }
    default { throw "Unsupported Windows architecture: $architecture" }
}
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/mendixlabs/mxcli/releases/tags/$Version"
$asset = @($release.assets | Where-Object name -eq $assetName)
if ($asset.Count -ne 1) { throw "Release $Version does not contain $assetName." }
if ($asset[0].digest -notmatch '^sha256:([a-fA-F0-9]{64})$') {
    throw 'Release has no SHA256 digest. Verify the release manually; this installer will not skip verification.'
}
$expectedHash = $Matches[1]
$destination = Join-Path (Join-Path $InstallRoot $Version) 'mxcli.exe'
New-Item -ItemType Directory -Path (Split-Path $destination) -Force | Out-Null
if (Test-Path -LiteralPath $destination) {
    if ((Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash -ine $expectedHash) {
        throw "An existing binary at $destination differs from the release. It was not overwritten."
    }
} else {
    $download = "$destination.download"
    Invoke-WebRequest -Uri $asset[0].browser_download_url -OutFile $download -UseBasicParsing
    if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ine $expectedHash) {
        Remove-Item -LiteralPath $download
        throw 'SHA256 mismatch; download rejected.'
    }
    Move-Item -LiteralPath $download -Destination $destination
}
$toolDirectory = Split-Path $destination
$env:Path = "$toolDirectory;$env:Path"
if ($AddToUserPath) {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if ($toolDirectory -notin @($userPath -split ';')) {
        [Environment]::SetEnvironmentVariable('Path', "$toolDirectory;$userPath", 'User')
    }
}
& $destination --version
if ($LASTEXITCODE -ne 0) { throw "mxcli could not run (exit $LASTEXITCODE)." }
Write-Host "Installed and SHA256-verified: $destination"
Write-Host 'Restart terminals after a persistent PATH change. Existing mxcli installations were not replaced.'
