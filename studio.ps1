<#
.SYNOPSIS
  Build the WinTheme Studio desktop exe and/or run the frontend dev server.

.DESCRIPTION
  Tasks:
    build  Build the frontend (tsc + vite) and the release exe with the frontend embedded.
    fe     Run the Vite dev server on http://localhost:1420 (browser preview, hot reload).
    dev    Run the Vite dev server in a new window, then the debug app against it (hot reload
           inside the real Tauri window).
    all    build, then fe. (default)

  The Tauri CLI is not required: the exe is built with
  `cargo build --release --features tauri/custom-protocol`, which embeds frontend/dist.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\studio.ps1 build -Launch
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\studio.ps1 fe
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('build', 'fe', 'dev', 'all')]
    [string]$Task = 'all',

    # Start the release exe once the build succeeds.
    [switch]$Launch,

    # Run `pnpm install` even if frontend/node_modules already exists.
    [switch]$Install
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$Root = $PSScriptRoot
$Frontend = Join-Path $Root 'frontend'
$Manifest = Join-Path $Root 'src-tauri\Cargo.toml'
$ReleaseExe = Join-Path $Root 'src-tauri\target\release\wintheme-studio.exe'
$DevPort = 1420

function Write-Step([string]$Text) {
    Write-Host ''
    Write-Host "==> $Text" -ForegroundColor Cyan
}

# Runs a native command and stops the script when it fails.
function Invoke-Native([string]$Name, [scriptblock]$Command) {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    & $Command
    if ($LASTEXITCODE -ne 0) {
        throw "$Name failed (exit code $LASTEXITCODE)."
    }
    Write-Host ("    {0} done in {1:N1}s" -f $Name, $watch.Elapsed.TotalSeconds) -ForegroundColor DarkGray
}

function Assert-Tool([string]$Exe, [string]$Hint) {
    if (-not (Get-Command $Exe -ErrorAction SilentlyContinue)) {
        throw "'$Exe' was not found on PATH. $Hint"
    }
}

function Test-PortInUse([int]$Port) {
    return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

function Install-FrontendDeps {
    Assert-Tool 'pnpm.cmd' 'Install pnpm: npm install -g pnpm'
    if ($Install -or -not (Test-Path (Join-Path $Frontend 'node_modules'))) {
        Write-Step 'Installing frontend dependencies'
        Invoke-Native 'pnpm install' { pnpm.cmd --dir $Frontend install }
    }
}

# Only stops copies started from this repository, so the exe can be overwritten.
function Stop-RunningApp {
    $targetDir = Join-Path $Root 'src-tauri\target'
    $running = Get-Process -Name 'wintheme-studio' -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path.StartsWith($targetDir, [StringComparison]::OrdinalIgnoreCase) }
    if ($running) {
        Write-Step 'Stopping the running WinTheme Studio'
        $running | Stop-Process -Force
        Start-Sleep -Milliseconds 500
    }
}

function Invoke-Build {
    Assert-Tool 'cargo' 'Install Rust from https://rustup.rs'
    Install-FrontendDeps
    Stop-RunningApp

    Write-Step 'Building frontend (tsc + vite)'
    Invoke-Native 'Frontend build' { pnpm.cmd --dir $Frontend build }

    Write-Step 'Building release exe'
    Invoke-Native 'Cargo release build' {
        cargo build --release --features tauri/custom-protocol --manifest-path $Manifest
    }

    $exe = Get-Item $ReleaseExe
    Write-Host ''
    Write-Host ("Exe ready: {0} ({1:N1} MB)" -f $exe.FullName, ($exe.Length / 1MB)) -ForegroundColor Green

    if ($Launch) {
        Write-Step 'Launching WinTheme Studio'
        Start-Process -FilePath $exe.FullName -WorkingDirectory $exe.DirectoryName
    }
}

function Invoke-FrontendDev {
    Install-FrontendDeps
    if (Test-PortInUse $DevPort) {
        throw "Port $DevPort is already in use - a dev server is probably running already (http://localhost:$DevPort)."
    }
    Write-Step "Starting Vite dev server on http://localhost:$DevPort (Ctrl+C to stop)"
    Write-Host '    Browser preview uses mock data; run "studio.ps1 dev" for the real app with hot reload.' -ForegroundColor DarkGray
    pnpm.cmd --dir $Frontend dev
}

function Invoke-AppDev {
    Assert-Tool 'cargo' 'Install Rust from https://rustup.rs'
    Install-FrontendDeps

    if (Test-PortInUse $DevPort) {
        Write-Host "    Reusing the dev server already listening on port $DevPort." -ForegroundColor DarkGray
    } else {
        Write-Step "Starting Vite dev server in a new window (port $DevPort)"
        Start-Process -FilePath 'powershell.exe' -WorkingDirectory $Root -ArgumentList @(
            '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', "pnpm.cmd --dir '$Frontend' dev"
        )
        $deadline = (Get-Date).AddSeconds(60)
        while (-not (Test-PortInUse $DevPort)) {
            if ((Get-Date) -gt $deadline) { throw "Vite did not start on port $DevPort within 60 s." }
            Start-Sleep -Milliseconds 500
        }
    }

    Write-Step 'Running the debug app against the dev server (close the app to stop)'
    Invoke-Native 'cargo run' { cargo run --manifest-path $Manifest }
}

Push-Location $Root
try {
    switch ($Task) {
        'build' { Invoke-Build }
        'fe'    { Invoke-FrontendDev }
        'dev'   { Invoke-AppDev }
        'all'   { Invoke-Build; Invoke-FrontendDev }
    }
} catch {
    Write-Host ''
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
} finally {
    Pop-Location
}
