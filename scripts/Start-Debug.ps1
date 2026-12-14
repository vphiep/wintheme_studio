<#
.SYNOPSIS
  Debug workflow: optional Vite server, Cargo debug build, run debug EXE.
#>
[CmdletBinding()]
param(
    [switch]$SkipBuild,
    [switch]$NoRun,
    [switch]$KeepFrontend,
    [switch]$RegisterIdentity
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')

Assert-RequiredTools
Install-FrontendDependencies

$viteProcess = $null
try {
    # NoRun only builds; the Vite server is not required.
    if (-not $NoRun) {
        $viteProcess = Start-ViteDevServer
    }

    if (-not $SkipBuild) {
        Stop-RunningExe -Profile 'debug'
        Write-Step 'Build exe Debug (cargo build)...'
        & cargo build --manifest-path $script:CargoManifest
        if ($LASTEXITCODE -ne 0) {
            throw "cargo build that bai (exit code $LASTEXITCODE)."
        }
    }

    $exe = Get-AppExePath -Profile 'debug'
    if (-not (Test-Path $exe)) {
        throw "Khong tim thay $exe. Hay chay lai khong kem -SkipBuild."
    }

    if ($NoRun) {
        Write-Step 'Build Debug hoan tat (-NoRun).'
        return
    }

    if ($RegisterIdentity) {
        Write-Step 'Dang ky Sparse Package Identity (Dev) cho thu muc debug...'
        & (Join-Path $PSScriptRoot 'SparsePackage.ps1') -Action dev-cert -TrustDevCert
        & (Join-Path $PSScriptRoot 'SparsePackage.ps1') -Action pack -SigningMode dev
        & (Join-Path $PSScriptRoot 'SparsePackage.ps1') -Action register -ExternalLocation (Split-Path -Parent $exe) -Repair
    }

    Write-Step 'Chay WinTheme Studio (Debug)...'
    if (-not $env:RUST_LOG) {
        $env:RUST_LOG = 'wintheme_studio=info'
    }

    $app = Start-Process -FilePath $exe -WorkingDirectory $script:TauriDir -NoNewWindow -PassThru
    $null = $app.Handle
    $app.WaitForExit()
    Write-Step "App da thoat (ma $($app.ExitCode))."
} finally {
    Stop-ViteDevServer -Process $viteProcess -KeepFrontend:$KeepFrontend
}
