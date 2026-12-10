<#
.SYNOPSIS
  Installs frontend dependencies when frontend/node_modules is missing.
#>
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')

Assert-RequiredTools
Install-FrontendDependencies
Write-Step 'Frontend dependencies da san sang.'
