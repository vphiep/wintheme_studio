# Shared paths and helper functions for WinTheme Studio scripts.
$ErrorActionPreference = 'Stop'

$script:ProjectRoot = Split-Path -Parent $PSScriptRoot
$script:FrontendDir = Join-Path $script:ProjectRoot 'frontend'
$script:TauriDir = Join-Path $script:ProjectRoot 'src-tauri'
$script:CargoManifest = Join-Path $script:TauriDir 'Cargo.toml'
$script:DevUrl = 'http://localhost:1420'

function Write-Step {
    param([Parameter(Mandatory)][string]$Message)
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Assert-RequiredTools {
    foreach ($tool in @('pnpm', 'cargo')) {
        if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
            throw "Khong tim thay '$tool' trong PATH."
        }
    }
}

# Invoke pnpm through cmd.exe so pnpm.exe, pnpm.cmd and pnpm.ps1 installations work.
function Invoke-Pnpm {
    param(
        [Parameter(Mandatory)][string]$Arguments
    )
    $command = "pnpm $Arguments"
    & $env:ComSpec /d /s /c "`"$command`""
    if ($LASTEXITCODE -ne 0) {
        throw "Lenh pnpm that bai (exit code $LASTEXITCODE): $command"
    }
}

function Install-FrontendDependencies {
    $nodeModules = Join-Path $script:FrontendDir 'node_modules'
    if (-not (Test-Path $nodeModules)) {
        Write-Step 'Cai dat package frontend (pnpm install)...'
        Invoke-Pnpm "--dir `"$script:FrontendDir`" install"
    }
}

function Test-DevServer {
    try {
        $null = Invoke-WebRequest -Uri $script:DevUrl -UseBasicParsing -TimeoutSec 2
        return $true
    } catch {
        return $false
    }
}

function Stop-RunningExe {
    param(
        [Parameter(Mandatory)][ValidateSet('debug', 'release')][string]$Profile
    )
    $exePath = Join-Path $script:TauriDir "target\$Profile\wintheme-studio.exe"
    $running = Get-Process -Name 'wintheme-studio' -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and ($_.Path -ieq $exePath) }

    if ($running) {
        Write-Step "Dung ban $Profile dang chay de build lai..."
        $running | Stop-Process -Force
        Start-Sleep -Milliseconds 800
    }
}

function Get-AppExePath {
    param(
        [Parameter(Mandatory)][ValidateSet('debug', 'release')][string]$Profile
    )
    return Join-Path $script:TauriDir "target\$Profile\wintheme-studio.exe"
}

function Start-ViteDevServer {
    if (Test-DevServer) {
        Write-Step "Dev server da chay san tai $script:DevUrl, dung lai server do."
        return $null
    }

    Write-Step "Khoi dong Vite dev server ($script:DevUrl)..."
    $pnpmCommand = "pnpm --dir `"$script:FrontendDir`" dev"
    $proc = Start-Process -FilePath $env:ComSpec `
        -ArgumentList @('/d', '/s', '/c', "`"$pnpmCommand`"") `
        -WorkingDirectory $script:ProjectRoot -PassThru -WindowStyle Minimized

    $deadline = (Get-Date).AddSeconds(60)
    while (-not (Test-DevServer)) {
        if ($proc.HasExited) {
            throw 'Vite dev server da thoat ngay khi khoi dong (kiem tra cua so pnpm).'
        }
        if ((Get-Date) -gt $deadline) {
            throw 'Vite dev server khong phan hoi sau 60 giay.'
        }
        Start-Sleep -Milliseconds 500
    }

    Write-Step 'Dev server da san sang.'
    return $proc
}

function Stop-ViteDevServer {
    param(
        [System.Diagnostics.Process]$Process,
        [switch]$KeepFrontend
    )
    if ($Process -and -not $Process.HasExited -and -not $KeepFrontend) {
        Write-Step 'Dung Vite dev server...'
        & taskkill.exe /PID $Process.Id /T /F | Out-Null
    }
}
