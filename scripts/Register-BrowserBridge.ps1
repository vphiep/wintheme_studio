<#
.SYNOPSIS
Registers the WinTheme Studio Browser Media Bridge native messaging host for Brave, Chrome, and Edge.

.PARAMETER ExtensionId
The unpacked extension ID shown on brave://extensions, chrome://extensions, or edge://extensions.
#>
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-p]{32}$')]
    [string]$ExtensionId
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$hostCmd = Join-Path $repoRoot 'browser-extension\native-host\host.cmd'
if (-not (Test-Path $hostCmd)) {
    throw "Missing native host script at $hostCmd"
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Write-Warning 'Node.js was not found in PATH. Install Node.js before using the browser media bridge.'
}

$manifestDir = Join-Path $env:LOCALAPPDATA 'WinThemeStudio\native-host'
New-Item -ItemType Directory -Path $manifestDir -Force | Out-Null
$manifestPath = Join-Path $manifestDir 'com.wintheme.studio.media_bridge.json'

$manifestObj = [ordered]@{
    name = 'com.wintheme.studio.media_bridge'
    description = 'WinTheme Studio Native Messaging Media Bridge'
    path = $hostCmd
    type = 'stdio'
    allowed_origins = @(
        "chrome-extension://$ExtensionId/"
    )
}
$manifestObj | ConvertTo-Json -Depth 4 | Set-Content -Path $manifestPath -Encoding UTF8

$registryRoots = @(
    'HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.wintheme.studio.media_bridge',
    'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.wintheme.studio.media_bridge',
    'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.wintheme.studio.media_bridge'
)

foreach ($regKey in $registryRoots) {
    New-Item -Path $regKey -Force | Out-Null
    Set-ItemProperty -Path $regKey -Name '(Default)' -Value $manifestPath
}

Write-Host "Registered com.wintheme.studio.media_bridge -> $manifestPath" -ForegroundColor Green
Write-Host "Allowed origin: chrome-extension://$ExtensionId/" -ForegroundColor Cyan
