<#
.SYNOPSIS
  Builds the standalone Release EXE. Optionally runs it after a successful build.
#>
[CmdletBinding()]
param(
    [switch]$SkipBuild,
    [switch]$NoRun,
    [switch]$RegisterIdentity
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')

Assert-RequiredTools
Install-FrontendDependencies

if (-not $SkipBuild) {
    Write-Step 'Build frontend (pnpm build -> frontend\dist)...'
    Invoke-Pnpm "--dir `"$script:FrontendDir`" build"

    Stop-RunningExe -Profile 'release'
    Write-Step 'Build Release EXE (frontend duoc nhung vao app)...'
    & cargo build --release --features tauri/custom-protocol --manifest-path $script:CargoManifest
    if ($LASTEXITCODE -ne 0) {
        throw "cargo build --release that bai (exit code $LASTEXITCODE)."
    }

    $exe = Get-AppExePath -Profile 'release'
    if (-not (Test-Path $exe)) {
        throw "Build bao thanh cong nhung khong tim thay EXE: $exe"
    }

    $size = [math]::Round((Get-Item $exe).Length / 1MB, 1)
    Write-Step "Da build: $exe ($size MB)"
}

$releaseExe = Get-AppExePath -Profile 'release'
if (-not (Test-Path $releaseExe)) {
    throw "Khong tim thay $releaseExe. Khong the chay Release khi chua co EXE."
}

if ($NoRun) {
    Write-Step 'Build Release hoan tat (-NoRun: khong chay app).'
    return
}

if ($RegisterIdentity) {
    Write-Step 'Dang ky Sparse Package Identity (Dev) cho thu muc release...'
    & (Join-Path $PSScriptRoot 'SparsePackage.ps1') -Action dev-cert -TrustDevCert
    & (Join-Path $PSScriptRoot 'SparsePackage.ps1') -Action pack -SigningMode dev
    & (Join-Path $PSScriptRoot 'SparsePackage.ps1') -Action register -ExternalLocation (Split-Path -Parent $releaseExe) -Repair
}

Write-Step 'Chay WinTheme Studio (Release)...'
$app = Start-Process -FilePath $releaseExe -WorkingDirectory $script:TauriDir -PassThru
$null = $app.Handle
$app.WaitForExit()
Write-Step "App da thoat (ma $($app.ExitCode))."
