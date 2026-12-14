; WinTheme Studio NSIS installer & uninstaller hooks for Sparse MSIX Package Identity.
; Preserves existing user data in %LOCALAPPDATA%\WinThemeStudio across install, upgrade, repair & uninstall.

!macro NSIS_HOOK_POSTINSTALL
  ; Attempt Sparse MSIX registration on Windows 10 build 19041+ when bundled WinThemeStudio.Identity.msix is present.
  ; Never aborts application installation if running on an unsupported Windows build or untrusted dev cert.
  IfFileExists "$INSTDIR\packaging\WinThemeStudio.Identity.msix" 0 _wt_skip_sparse
    nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$ErrorActionPreference=''SilentlyContinue''; if ([Environment]::OSVersion.Version.Build -ge 19041) { $$m = Join-Path ''$INSTDIR'' ''packaging\WinThemeStudio.Identity.msix''; $$s = Get-AuthenticodeSignature $$m; if ($$s.Status -eq ''Valid'') { Add-AppxPackage -Path $$m -ExternalLocation ''$INSTDIR'' } }"'
    Pop $0
  _wt_skip_sparse:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Remove Sparse Package identity registration cleanly while preserving user settings and SQLite database.
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$ErrorActionPreference=''SilentlyContinue''; Get-AppxPackage -Name ''studio.wintheme.app'' | Remove-AppxPackage"'
  Pop $0
!macroend
