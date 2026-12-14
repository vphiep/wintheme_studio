<#
.SYNOPSIS
  Manages WinTheme Studio's Sparse MSIX Package Identity lifecycle:
  - Local dev self-signed certificate generation (never commits private keys/PFX)
  - Packing + dev or external production code signing (MakeAppx + SignTool)
  - Windows version gated (>= 19041), idempotent registration, upgrade, repair & unregister
  - Actionable diagnostics for cert trust, package family, and unvirtualized storage

.EXAMPLE
  .\scripts\SparsePackage.ps1 -Action dev-cert -TrustDevCert
  .\scripts\SparsePackage.ps1 -Action pack -SigningMode dev
  .\scripts\SparsePackage.ps1 -Action register -ExternalLocation "D:\Projects\WinTheme Studio\src-tauri\target\debug"
  .\scripts\SparsePackage.ps1 -Action status
  .\scripts\SparsePackage.ps1 -Action unregister
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('dev-cert', 'pack', 'register', 'unregister', 'status')]
    [string]$Action,

    [string]$ExternalLocation = '',
    [ValidateSet('dev', 'prod', 'unsigned')]
    [string]$SigningMode = 'dev',
    [string]$Publisher = '',
    [string]$PackageVersion = '',
    [string]$CertThumbprint = '',
    [string]$ExternalSignScript = '',
    [string]$MsixPath = '',
    [switch]$TrustDevCert,
    [switch]$Repair,
    [switch]$StopRunningApp
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')

$PackageName = 'studio.wintheme.app'
$AppId = 'WinThemeStudio'
$PackagingDir = Join-Path $script:TauriDir 'packaging'
$ManifestTemplate = Join-Path $PackagingDir 'sparse-package\AppxManifest.xml'
$OutDir = Join-Path $PackagingDir 'out'
$LocalCertDir = Join-Path $PackagingDir '.local\certs'
$DevCerPath = Join-Path $LocalCertDir 'WinThemeStudioDev.cer'

if (-not $MsixPath) {
    $MsixPath = Join-Path $OutDir 'WinThemeStudio.Identity.msix'
}
if (-not $Publisher) {
    $Publisher = if ($env:WINTHEME_MSIX_PUBLISHER) { $env:WINTHEME_MSIX_PUBLISHER.Trim() } else { 'CN=WinThemeStudioDev' }
}
if (-not $PackageVersion) {
    # Derive monotonic 4-part version from Cargo.toml (e.g. 0.2.0.0) unless overridden
    $cargoVer = '0.2.0'
    $verMatch = Select-String -Path $script:CargoManifest -Pattern '^\s*version\s*=\s*"([^"]+)"' | Select-Object -First 1
    if ($verMatch) {
        $cargoVer = $verMatch.Matches[0].Groups[1].Value
    }
    $parts = $cargoVer.Split('.')
    while ($parts.Count -lt 4) { $parts += '0' }
    $PackageVersion = ($parts[0..3] -join '.')
}
if (-not $ExternalLocation) {
    $ExternalLocation = Join-Path $script:TauriDir 'target\release'
}

function Find-WindowsSdkTool {
    param([Parameter(Mandatory)][string]$ExeName)
    $cmd = Get-Command $ExeName -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }

    $kitsRoot = 'C:\Program Files (x86)\Windows Kits\10\bin'
    if (Test-Path $kitsRoot) {
        $found = Get-ChildItem $kitsRoot -Filter $ExeName -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -like '*\x64\*' } |
            Sort-Object FullName -Descending |
            Select-Object -First 1
        if ($found) { return $found.FullName }
    }
    throw "Required Windows SDK tool not found: $ExeName. Install Windows 10/11 SDK."
}

function Test-SparseMsixOsSupport {
    $build = [System.Environment]::OSVersion.Version.Build
    return [pscustomobject]@{
        Build     = $build
        Supported = ($build -ge 19041)
    }
}

function Get-OrCreateDevCert {
    New-Item -ItemType Directory -Force -Path $LocalCertDir | Out-Null
    $existing = Get-ChildItem -Path 'Cert:\CurrentUser\My' |
        Where-Object { $_.Subject -eq $Publisher -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date).AddDays(7) } |
        Sort-Object NotAfter -Descending |
        Select-Object -First 1

    if (-not $existing) {
        Write-Step "Generating local self-signed dev certificate ($Publisher) in Cert:\CurrentUser\My..."
        $existing = New-SelfSignedCertificate `
            -Type Custom `
            -Subject $Publisher `
            -KeyUsage DigitalSignature `
            -KeyAlgorithm RSA `
            -KeyLength 2048 `
            -HashAlgorithm SHA256 `
            -FriendlyName 'WinTheme Studio Local Dev Sparse MSIX' `
            -CertStoreLocation 'Cert:\CurrentUser\My' `
            -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
    }

    # Export public certificate (.cer ONLY — never commit or export PFX passwords)
    $null = Export-Certificate -Cert $existing -FilePath $DevCerPath -Force
    Write-Step "Exported public dev certificate: $DevCerPath (Thumbprint: $($existing.Thumbprint))"

    if ($TrustDevCert) {
        # AppX Deployment Service (AppxSvc) runs as SYSTEM and validates trust against
        # LocalMachine\TrustedPeople or LocalMachine\Root (CurrentUser\Root alone fails 0x800B0109).
        # Using LocalMachine\TrustedPeople avoids adding a dev cert to the global TLS Root CA store.
        $alreadyTrusted = (Get-ChildItem 'Cert:\LocalMachine\TrustedPeople' -ErrorAction SilentlyContinue |
            Where-Object { $_.Thumbprint -eq $existing.Thumbprint }) -or
            (Get-ChildItem 'Cert:\LocalMachine\Root' -ErrorAction SilentlyContinue |
            Where-Object { $_.Thumbprint -eq $existing.Thumbprint })

        if (-not $alreadyTrusted) {
            $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
            if ($isAdmin) {
                Write-Step 'Trusting public dev certificate in Cert:\LocalMachine\TrustedPeople...'
                $null = Import-Certificate -FilePath $DevCerPath -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople'
            } else {
                Write-Step 'Requesting elevation (UAC) to trust public dev certificate in Cert:\LocalMachine\TrustedPeople (required by AppxSvc)...'
                $cmd = "Import-Certificate -FilePath '$DevCerPath' -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null"
                $proc = Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', $cmd) -Wait -PassThru
                if ($proc.ExitCode -ne 0) {
                    throw "Failed to trust dev certificate in LocalMachine\TrustedPeople (exit code $($proc.ExitCode))."
                }
            }
        }
    }
    return $existing
}

function Invoke-PackSparseMsix {
    if (-not (Test-Path $ManifestTemplate)) {
        throw "AppxManifest template missing: $ManifestTemplate"
    }
    $makeappx = Find-WindowsSdkTool 'makeappx.exe'
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

    $stageDir = Join-Path $env:TEMP ("WinThemeSparseStage_" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force -Path $stageDir | Out-Null
    try {
        [xml]$xml = Get-Content -Path $ManifestTemplate -Raw -Encoding UTF8
        $xml.Package.Identity.Name = $PackageName
        $xml.Package.Identity.Publisher = $Publisher
        $xml.Package.Identity.Version = $PackageVersion

        $stagedManifest = Join-Path $stageDir 'AppxManifest.xml'
        $xml.Save($stagedManifest)

        $iconsOut = Join-Path $stageDir 'icons'
        New-Item -ItemType Directory -Force -Path $iconsOut | Out-Null
        foreach ($iconName in @('32x32.png', '128x128.png')) {
            $srcIcon = Join-Path $script:TauriDir "icons\$iconName"
            if (-not (Test-Path $srcIcon)) {
                throw "Required icon missing for Sparse Package: $srcIcon"
            }
            Copy-Item -Path $srcIcon -Destination (Join-Path $iconsOut $iconName) -Force
        }

        Write-Step "Packing Sparse MSIX v$PackageVersion ($Publisher) -> $MsixPath"
        & $makeappx pack /o /nv /d $stageDir /p $MsixPath | Out-Host
        if ($LASTEXITCODE -ne 0) {
            throw "makeappx.exe pack failed with exit code $LASTEXITCODE"
        }
    } finally {
        Remove-Item -Path $stageDir -Recurse -Force -ErrorAction SilentlyContinue
    }

    if ($SigningMode -eq 'unsigned') {
        Write-Step "Packed unsigned Sparse MSIX (ready for external production signing): $MsixPath"
        return
    }

    if ($SigningMode -eq 'prod') {
        if ($ExternalSignScript) {
            Write-Step "Invoking external production signing hook: $ExternalSignScript"
            & $ExternalSignScript -MsixPath $MsixPath -ExpectedPublisher $Publisher
            if ($LASTEXITCODE -ne 0) {
                throw "External signing script failed (exit code $LASTEXITCODE)"
            }
        } elseif ($CertThumbprint) {
            $signtool = Find-WindowsSdkTool 'signtool.exe'
            Write-Step "Signing Sparse MSIX with production cert thumbprint $CertThumbprint..."
            & $signtool sign /fd SHA256 /sha1 $CertThumbprint /tr 'http://timestamp.digicert.com' /td SHA256 $MsixPath | Out-Host
            if ($LASTEXITCODE -ne 0) {
                throw "signtool.exe failed (exit code $LASTEXITCODE)"
            }
        } else {
            throw "Production signing requires -CertThumbprint or -ExternalSignScript (or use -SigningMode unsigned to sign externally)."
        }
    } elseif ($SigningMode -eq 'dev') {
        $signtool = Find-WindowsSdkTool 'signtool.exe'
        $cert = Get-OrCreateDevCert
        Write-Step "Signing Sparse MSIX with local dev cert ($($cert.Thumbprint))..."
        & $signtool sign /fd SHA256 /s My /sha1 $cert.Thumbprint $MsixPath | Out-Host
        if ($LASTEXITCODE -ne 0) {
            throw "signtool.exe dev signing failed (exit code $LASTEXITCODE)"
        }
    }

    $sig = Get-AuthenticodeSignature -FilePath $MsixPath
    if ($sig.SignerCertificate -and $sig.SignerCertificate.Subject -ne $Publisher) {
        throw "Publisher mismatch! Manifest Publisher '$Publisher' does not match certificate Subject '$($sig.SignerCertificate.Subject)'."
    }
    Write-Step "Signature status: $($sig.Status) | Subject: $($sig.SignerCertificate.Subject)"
}

function Get-RegisteredExternalLocation {
    param([string]$PackageFullName)
    if (-not $PackageFullName) { return $null }
    $regPath = "HKCU:\Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages\$PackageFullName"
    if (Test-Path $regPath) {
        $prop = Get-ItemProperty -Path $regPath -Name 'PackageRootFolder' -ErrorAction SilentlyContinue
        if ($prop -and $prop.PackageRootFolder) {
            return [System.IO.Path]::GetFullPath($prop.PackageRootFolder)
        }
    }
    return $null
}

function Invoke-RegisterSparseMsix {
    $os = Test-SparseMsixOsSupport
    if (-not $os.Supported) {
        Write-Warning "Windows build $($os.Build) is below 19041 (Windows 10 2004). Skipping Sparse MSIX registration gracefully; WinTheme Studio runs unpackaged."
        return
    }

    $resolvedExt = [System.IO.Path]::GetFullPath($ExternalLocation)
    $targetExe = Join-Path $resolvedExt 'wintheme-studio.exe'
    if (-not (Test-Path $resolvedExt)) {
        throw "ExternalLocation does not exist: $resolvedExt"
    }
    if (-not (Test-Path $targetExe)) {
        Write-Warning "wintheme-studio.exe not yet found at $targetExe — build the binary before launching."
    }
    if (-not (Test-Path $MsixPath)) {
        throw "Sparse MSIX package missing: $MsixPath. Run '-Action pack' first."
    }

    $sig = Get-AuthenticodeSignature -FilePath $MsixPath
    $signerTp = if ($sig.SignerCertificate) { $sig.SignerCertificate.Thumbprint } else { '' }
    $machineTrusted = $false
    if ($signerTp) {
        $machineTrusted = [bool](
            (Get-ChildItem 'Cert:\LocalMachine\TrustedPeople' -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $signerTp }) -or
            (Get-ChildItem 'Cert:\LocalMachine\Root' -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $signerTp })
        )
    }
    if ($sig.Status -ne 'Valid' -and -not $machineTrusted) {
        $msg = "Sparse MSIX signature is '$($sig.Status)' ($($sig.StatusMessage)). " +
               "AppxSvc requires machine-level trust in Cert:\LocalMachine\TrustedPeople or LocalMachine\Root. " +
               "Run in Admin PowerShell: Import-Certificate -FilePath `"$DevCerPath`" -CertStoreLocation `"Cert:\LocalMachine\TrustedPeople`""
        throw $msg
    }
    if (-not $machineTrusted -and $sig.SignerCertificate -and ($sig.SignerCertificate.Issuer -eq $sig.SignerCertificate.Subject)) {
        $msg = "Self-signed certificate ($signerTp) is only trusted in CurrentUser, not LocalMachine. " +
               "Windows AppX Deployment Service requires Cert:\LocalMachine\TrustedPeople (or LocalMachine\Root). " +
               "Run: .\scripts\SparsePackage.ps1 -Action dev-cert -TrustDevCert"
        throw $msg
    }

    [xml]$tplXml = Get-Content -Path $ManifestTemplate -Raw -Encoding UTF8
    $targetVersion = [version]$PackageVersion

    $existing = Get-AppxPackage -Name $PackageName -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($existing) {
        $existingVer = [version]$existing.Version
        if ($existingVer -gt $targetVersion) {
            throw "Installed identity package v$existingVer is newer than target v$targetVersion. Refusing silent downgrade; uninstall explicitly if downgrade is intended."
        }
        $regExtLoc = Get-RegisteredExternalLocation -PackageFullName $existing.PackageFullName
        $sameLocation = $regExtLoc -and ($regExtLoc -ieq $resolvedExt)
        if ($existingVer -eq $targetVersion -and $sameLocation -and -not $Repair) {
            Write-Step "Sparse Package already registered idempotently: $($existing.PackageFullName) -> $resolvedExt"
            return
        }
        $running = Get-Process -Name 'wintheme-studio' -ErrorAction SilentlyContinue |
            Where-Object {
                $_.Path -and (
                    ($_.Path -ilike "$resolvedExt\*") -or
                    ($regExtLoc -and ($_.Path -ilike "$regExtLoc\*"))
                )
            }
        if ($running -and $StopRunningApp) {
            Write-Step "Stopping running WinTheme Studio instance in target location (PID $($running.Id -join ', '))..."
            $running | Stop-Process -Force
            Start-Sleep -Milliseconds 600
            $running = $null
        }
        if ($running) {
            throw "WinTheme Studio is currently running from target ExternalLocation (PID $($running.Id -join ', ')). Close it or pass -StopRunningApp to upgrade/re-register cleanly."
        }
        if ($Repair -or -not $sameLocation) {
            Write-Step "Replacing existing registration ($($existing.PackageFullName) -> $regExtLoc) before registering $resolvedExt..."
            Remove-AppxPackage -Package $existing.PackageFullName
        }
    }

    Write-Step "Registering Sparse MSIX v$PackageVersion with ExternalLocation=$resolvedExt..."
    try {
        Add-AppxPackage -Path $MsixPath -ExternalLocation $resolvedExt
    } catch {
        $errMsg = $_.Exception.Message
        if ($errMsg -match '0x80073D02') {
            throw "Registration blocked (0x80073D02: package resources in use). Close WinTheme Studio and retry."
        }
        if ($errMsg -match '0x800B0109') {
            throw "Registration failed (0x800B0109: root/signing certificate not trusted by LocalSystem AppxSvc). Trust the public .cer in Cert:\LocalMachine\TrustedPeople or Cert:\LocalMachine\Root."
        }
        throw "Add-AppxPackage failed: $errMsg"
    }

    $after = Get-AppxPackage -Name $PackageName -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $after) {
        throw "Registration completed without reporting package '$PackageName'."
    }
    Write-Step "Registered: FullName=$($after.PackageFullName) | Family=$($after.PackageFamilyName) | Status=$($after.Status)"
}

function Invoke-UnregisterSparseMsix {
    $existing = Get-AppxPackage -Name $PackageName -ErrorAction SilentlyContinue
    if (-not $existing) {
        Write-Step "Package '$PackageName' is not currently registered (idempotent unregister)."
        return
    }
    foreach ($pkg in $existing) {
        Write-Step "Removing Sparse Package registration: $($pkg.PackageFullName) (preserving user data in %LOCALAPPDATA%\WinThemeStudio)..."
        Remove-AppxPackage -Package $pkg.PackageFullName
    }
}

function Show-SparsePackageStatus {
    $os = Test-SparseMsixOsSupport
    $pkg = Get-AppxPackage -Name $PackageName -ErrorAction SilentlyContinue | Select-Object -First 1
    $sig = if (Test-Path $MsixPath) { Get-AuthenticodeSignature -FilePath $MsixPath } else { $null }
    $dataDir = Join-Path $env:LOCALAPPDATA 'WinThemeStudio'
    $dbPath = Join-Path $dataDir 'wintheme.db'

    $extLoc = if ($pkg) { Get-RegisteredExternalLocation -PackageFullName $pkg.PackageFullName } else { $null }
    [pscustomobject]@{
        WindowsBuild          = $os.Build
        SparseMsixSupported   = $os.Supported
        MsixExists            = (Test-Path $MsixPath)
        MsixPath              = $MsixPath
        MsixSignatureStatus   = if ($sig) { "$($sig.Status)" } else { 'Missing' }
        MsixSignerSubject     = if ($sig -and $sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { $null }
        Registered            = [bool]$pkg
        PackageFullName       = if ($pkg) { $pkg.PackageFullName } else { $null }
        PackageFamilyName     = if ($pkg) { $pkg.PackageFamilyName } else { $null }
        RegisteredVersion     = if ($pkg) { "$($pkg.Version)" } else { $null }
        ExternalLocation      = $extLoc
        InstallLocation       = if ($pkg) { $pkg.InstallLocation } else { $null }
        LocalAppDataDir       = $dataDir
        SqliteDbExists        = (Test-Path $dbPath)
        SqliteDbBytes         = if (Test-Path $dbPath) { (Get-Item $dbPath).Length } else { 0 }
    } | Format-List
}

switch ($Action) {
    'dev-cert'   { $null = Get-OrCreateDevCert }
    'pack'       { Invoke-PackSparseMsix }
    'register'   { Invoke-RegisterSparseMsix }
    'unregister' { Invoke-UnregisterSparseMsix }
    'status'     { Show-SparsePackageStatus }
}
