<#
.SYNOPSIS
  Builds and runs WinTheme Studio: debug (Vite dev server + debug exe) or release (standalone exe).

.DESCRIPTION
  Debug (default):
    1. Installs frontend packages if frontend\node_modules is missing.
    2. Starts the Vite dev server (http://localhost:1420) in its own window, unless one is already running.
    3. Stops a running debug exe of this repo (otherwise cargo cannot overwrite it), then `cargo build`.
    4. Runs src-tauri\target\debug\wintheme-studio.exe and waits for it to exit.
    5. On exit, stops the dev server this script started (one that was already running is left alone).

  Release (-Release):
    1. Installs frontend packages if needed.
    2. Builds the frontend (`pnpm build` -> frontend\dist).
    3. Stops a running release exe of this repo, then
       `cargo build --release --features tauri/custom-protocol`: the frontend is embedded in the exe,
       which needs no dev server (the same build `cargo tauri build` makes, without the installer).
    4. Ensures Sparse MSIX Package Identity is packed, trusted, and registered to src-tauri\target\release
       (for native Windows Notification Listener), unless -SkipIdentity is passed.
    5. Runs src-tauri\target\release\wintheme-studio.exe (unless -NoRun) and waits for it to exit.

.PARAMETER Release
  Build and run the standalone release exe instead of the debug setup.

.PARAMETER SkipBuild
  Run the existing exe without rebuilding.

.PARAMETER NoRun
  Build only, do not start the app.

.PARAMETER KeepFrontend
  Debug only: leave the dev server running after the app exits.

.PARAMETER RegisterIdentity
  Also register Sparse MSIX Package Identity in debug mode. (Enabled automatically for -Release.)

.PARAMETER SkipIdentity
  Skip Sparse MSIX Package Identity registration even when -Release is used.

.EXAMPLE
  .\start.ps1                    # debug: dev server + debug exe
  .\start.ps1 -Release           # build, register Sparse MSIX identity, and run release exe
  .\start.ps1 -Release -NoRun    # only build the release exe
  .\start.ps1 -SkipBuild         # run the existing debug exe
#>
[CmdletBinding()]
param(
    [switch]$Release,
    [switch]$SkipBuild,
    [switch]$NoRun,
    [switch]$KeepFrontend,
    [switch]$RegisterIdentity,
    [switch]$SkipIdentity
)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
$Frontend = Join-Path $Root 'frontend'
$TauriDir = Join-Path $Root 'src-tauri'
$Manifest = Join-Path $TauriDir 'Cargo.toml'
$BuildProfile = if ($Release) { 'release' } else { 'debug' }
$Exe = Join-Path $TauriDir "target\$BuildProfile\wintheme-studio.exe"
$DevUrl = 'http://localhost:1420'

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }

function Test-DevServer {
    try {
        $null = Invoke-WebRequest -Uri $DevUrl -UseBasicParsing -TimeoutSec 2
        return $true
    } catch {
        return $false
    }
}

# A running exe locks the file and cargo fails with "Access is denied".
function Stop-RunningExe {
    $running = Get-Process -Name 'wintheme-studio' -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and ($_.Path -ieq $Exe -or -not $NoRun) }
    if ($running) {
        Write-Step "Dung tien trinh wintheme-studio dang chay de tranh xung dot single-instance / khoa file..."
        $running | Stop-Process -Force
        Start-Sleep -Milliseconds 800
    }
}

function Test-SparseIdentityNeedsPack {
    param(
        [Parameter(Mandatory)][string]$MsixPath,
        [Parameter(Mandatory)][string]$ManifestTemplate,
        [Parameter(Mandatory)][string]$CargoManifest
    )

    if (-not (Test-Path $MsixPath)) { return $true }

    $msixTime = (Get-Item $MsixPath).LastWriteTimeUtc
    foreach ($dep in @($ManifestTemplate, $CargoManifest)) {
        if ((Test-Path $dep) -and ((Get-Item $dep).LastWriteTimeUtc -gt $msixTime)) {
            return $true
        }
    }

    $sig = Get-AuthenticodeSignature -FilePath $MsixPath
    if (-not $sig -or -not $sig.SignerCertificate) { return $true }
    if ($sig.SignerCertificate.NotAfter -le (Get-Date).AddDays(1)) { return $true }

    $expectedPublisher = if ($env:WINTHEME_MSIX_PUBLISHER) { $env:WINTHEME_MSIX_PUBLISHER.Trim() } else { 'CN=WinThemeStudioDev' }
    if ($sig.SignerCertificate.Subject -ne $expectedPublisher) { return $true }

    $tp = $sig.SignerCertificate.Thumbprint
    $trusted = [bool](
        (Get-ChildItem 'Cert:\LocalMachine\TrustedPeople' -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $tp }) -or
        (Get-ChildItem 'Cert:\LocalMachine\Root' -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $tp })
    )
    return (-not $trusted -and $sig.Status -ne 'Valid')
}

function Ensure-SparsePackageIdentity {
    param([Parameter(Mandatory)][string]$TargetExe)

    if ([System.Environment]::OSVersion.Version.Build -lt 19041) {
        Write-Warning 'Windows build duoi 19041: bo qua dang ky Sparse Package Identity (Native Notifications bi tat).'
        return
    }

    $sparseScript = Join-Path $Root 'scripts\SparsePackage.ps1'
    if (-not (Test-Path $sparseScript)) {
        throw "Khong tim thay $sparseScript."
    }

    $packagingDir = Join-Path $TauriDir 'packaging'
    $manifestTpl = Join-Path $packagingDir 'sparse-package\AppxManifest.xml'
    $msixPath = Join-Path $packagingDir 'out\WinThemeStudio.Identity.msix'
    $exeDir = Split-Path -Parent $TargetExe

    $repacked = $false
    if (Test-SparseIdentityNeedsPack -MsixPath $msixPath -ManifestTemplate $manifestTpl -CargoManifest $Manifest) {
        Write-Step 'Tao dev cert & dong goi Sparse MSIX cho Windows Notification Listener...'
        & $sparseScript -Action dev-cert -TrustDevCert
        & $sparseScript -Action pack -SigningMode dev
        $repacked = $true
    }

    $registerArgs = @{
        Action           = 'register'
        ExternalLocation = $exeDir
        StopRunningApp   = $true
    }
    if ($repacked) {
        $registerArgs['Repair'] = $true
    }
    & $sparseScript @registerArgs
}

foreach ($tool in 'pnpm', 'cargo') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        throw "Khong tim thay '$tool' trong PATH."
    }
}
# pnpm may be pnpm.exe (Chocolatey), pnpm.cmd (npm/corepack) or pnpm.ps1: start it through cmd.exe,
# which resolves any of them the same way a terminal does.
$PnpmLauncher = 'cmd.exe'

# Frontend packages (cai lai neu chua co node_modules hoac pnpm-lock.yaml/package.json moi hon)
$nodeModulesDir = Join-Path $Frontend 'node_modules'
$modulesMarker  = Join-Path $nodeModulesDir '.modules.yaml'
$lockFile       = Join-Path $Frontend 'pnpm-lock.yaml'
$pkgFile        = Join-Path $Frontend 'package.json'
$needInstall = -not (Test-Path $nodeModulesDir) -or -not (Test-Path $modulesMarker)
if (-not $needInstall) {
    $markerTime = (Get-Item $modulesMarker).LastWriteTimeUtc
    if ((Test-Path $lockFile) -and (Get-Item $lockFile).LastWriteTimeUtc -gt $markerTime) {
        $needInstall = $true
    } elseif ((Test-Path $pkgFile) -and (Get-Item $pkgFile).LastWriteTimeUtc -gt $markerTime) {
        $needInstall = $true
    }
}
if ($needInstall) {
    Write-Step 'Cai dat package frontend (pnpm install)...'
    & pnpm --dir $Frontend install
    if ($LASTEXITCODE -ne 0) { throw 'pnpm install that bai.' }
}

$viteProc = $null
try {
    if ($Release) {
        if (-not $SkipBuild) {
            Write-Step 'Build frontend (pnpm build -> frontend\dist)...'
            & pnpm --dir $Frontend build
            if ($LASTEXITCODE -ne 0) { throw 'pnpm build that bai.' }

            Stop-RunningExe
            Write-Step 'Build release exe (cargo build --release, nhung frontend vao exe)...'
            & cargo build --release --features tauri/custom-protocol --manifest-path $Manifest
            if ($LASTEXITCODE -ne 0) { throw 'cargo build --release that bai.' }
            $size = [math]::Round((Get-Item $Exe).Length / 1MB, 1)
            Write-Step "Da build: $Exe ($size MB)"
        }
    } else {
        # Vite dev server: the debug exe loads the UI from it.
        if (Test-DevServer) {
            Write-Step "Dev server da chay san tai $DevUrl, dung lai server do."
        } elseif (-not $NoRun) {
            Write-Step "Khoi dong Vite dev server ($DevUrl)..."
            $viteProc = Start-Process -FilePath $PnpmLauncher -ArgumentList '/c', 'pnpm', '--dir', "`"$Frontend`"", 'dev' `
                -WorkingDirectory $Root -PassThru -WindowStyle Minimized
            $deadline = (Get-Date).AddSeconds(60)
            while (-not (Test-DevServer)) {
                if ($viteProc.HasExited) { throw 'Vite dev server da thoat ngay khi khoi dong (xem cua so pnpm).' }
                if ((Get-Date) -gt $deadline) { throw "Vite dev server khong phan hoi sau 60 giay." }
                Start-Sleep -Milliseconds 500
            }
            Write-Step 'Dev server da san sang.'
        }

        if (-not $SkipBuild) {
            Stop-RunningExe
            Write-Step 'Build exe (cargo build)...'
            & cargo build --manifest-path $Manifest
            if ($LASTEXITCODE -ne 0) { throw 'cargo build that bai.' }
        }
    }

    if (-not (Test-Path $Exe)) { throw "Khong tim thay $Exe. Chay lai khong kem -SkipBuild." }
    if ($NoRun) {
        Write-Step 'Xong (-NoRun: khong chay app).'
        return
    }

    if (($Release -or $RegisterIdentity) -and (-not $SkipIdentity)) {
        Write-Step "Dang ky Windows Package Identity (Sparse MSIX) cho thu muc $BuildProfile..."
        Ensure-SparsePackageIdentity -TargetExe $Exe
    }

    Write-Step "Chay WinTheme Studio ($BuildProfile, dong app de ket thuc script)..."
    if (-not $env:RUST_LOG) { $env:RUST_LOG = 'wintheme_studio=info' }
    $app = Start-Process -FilePath $Exe -WorkingDirectory $TauriDir -NoNewWindow -PassThru
    $null = $app.Handle # keep the handle so ExitCode is readable after exit (PowerShell 5.1)
    $app.WaitForExit()
    Write-Step "App da thoat (ma $($app.ExitCode))."
}
finally {
    # Stop the dev server we started (pnpm -> node: kill the whole tree).
    if ($viteProc -and -not $viteProc.HasExited -and -not $KeepFrontend) {
        Write-Step 'Dung Vite dev server...'
        & taskkill.exe /PID $viteProc.Id /T /F | Out-Null
    }
}
