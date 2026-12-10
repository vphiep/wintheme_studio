<#
.SYNOPSIS
  Runs an already-built WinTheme Studio executable without building.
.EXAMPLE
  .\scripts\Run-App.ps1
  .\scripts\Run-App.ps1 -Release
#>
[CmdletBinding()]
param(
    [switch]$Release
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')

$profile = if ($Release) { 'release' } else { 'debug' }
$exe = Get-AppExePath -Profile $profile

if (-not (Test-Path $exe)) {
    throw "Khong tim thay $exe. Hay build truoc."
}

Write-Step "Chay WinTheme Studio ($profile)..."
if (($profile -eq 'debug') -and (-not (Test-DevServer))) {
    Write-Warning "Vite dev server chua chay tai $script:DevUrl. Debug app co the khong hien thi giao dien."
}

$app = Start-Process -FilePath $exe -WorkingDirectory $script:TauriDir -PassThru
$null = $app.Handle
$app.WaitForExit()
Write-Step "App da thoat (ma $($app.ExitCode))."
