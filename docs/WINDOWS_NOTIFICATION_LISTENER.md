# Windows Notification Listener — Architecture & Packaging Decision (Phase 3)

## 1. Selected API
- **API**: `Windows.UI.Notifications.Management.UserNotificationListener` (`Windows.UI.Notifications.Management`, WinRT).
- **Capabilities inspected**:
  - `UserNotificationListener::Current()`
  - `GetAccessStatus()` / `RequestAccessAsync()` (`UserNotificationListenerAccessStatus::{Allowed, Denied, Unspecified}`)
  - `GetNotificationsAsync(NotificationKinds::Toast)`
  - `NotificationChanged` (`Added`, `Removed`)
  - `RemoveNotification(id)`
- **Metadata available cleanly from `UserNotification`**:
  - `Id` (`u32`), `CreationTime` (`DateTime`)
  - `AppInfo`: `AppUserModelId`, `PackageFamilyName`, `DisplayInfo.DisplayName` (resolved via Phase 1 `ApplicationIdentityService` + `ApplicationIconService`)
  - `Notification.Visual.GetBinding("ToastGeneric").GetTextElements()`: text lines (`title` + `body`)

## 2. Rejected Alternatives
- **UI Automation scraping of Windows Action Center**: Fragile across Windows 11 builds, requires opening the shell flyout, misses background arrival when flyout is closed, and violates non-intrusive system integration.
- **Undocumented shell notification COM hooks / private database reading**: Unsupported across Windows updates and breaks Windows privacy/security guarantees.
- **Tray / Toast sending APIs (`ToastNotifier`)**: Only sends notifications from this app; cannot listen to external applications.

## 3. Windows Version, Capability, and Package Identity Requirements
- **Minimum OS**: Windows 10 Anniversary Update (1607 / build 14393) and Windows 11 (primary target).
- **Hard OS Requirement**: Windows strictly requires **Package Identity** declaring the restricted capability:
  ```xml
  xmlns:uap3="http://schemas.microsoft.com/appx/manifest/uap/windows10/3"
  <Capabilities>
    <uap3:Capability Name="userNotificationListener" />
  </Capabilities>
  ```
- **Empirical Verification**: Calling `UserNotificationListener::Current()` from an unpackaged Win32 `.exe` on Windows 11 without package identity yields `UserNotificationListenerAccessStatus::Denied` and cannot prompt the user.
- **How WinTheme Studio handles this honestly**:
  - At runtime, `GetCurrentPackageFamilyName` verifies whether the running process has a Windows package identity.
  - When running unpackaged (`cargo tauri dev` or raw `.exe`), `WindowsNotificationListener` reports `package_identity_required` instead of claiming `Connected` / `Listening`, while internal notifications continue working seamlessly.
  - When launched with MSIX or Sparse Package identity, `RequestAccessAsync()` prompts the user and transitions to `listening` once allowed (`Settings > Privacy & security > Notifications`).

## 4. Development & Production Strategy (Sparse Package / MSIX)
- **Development (preserving fast `tauri dev` / Win32 `.exe` workflow)**:
  - A Sparse Package manifest template is provided at `src-tauri/packaging/sparse-package/AppxManifest.xml`.
  - Developers can generate a local dev certificate (never committed to Git), pack the sparse `.msix` with `makeappx.exe`, sign with `signtool.exe`, and register via PowerShell `Add-AppxPackage -Path ... -ExternalLocation "<exe-dir>"` on Windows 10 2004+ / Windows 11.
- **Production**:
  - Either distribute as a signed MSIX package OR install/register a signed Sparse Package signed by a trusted code-signing certificate (matching the `Identity Publisher` DN in `AppxManifest.xml`).
  - No private keys, `.pfx` files, or fake production publisher certificates are committed to the repository.

## 5. Known API Limitations
- Third-party listeners **cannot** execute private toast action buttons or inline-reply on behalf of other applications; only viewing metadata, dismissing from Windows Action Center (`RemoveNotification`), and launching the source app (when launchable) are supported and exposed in UI.
- Notifications arriving while permission is `Denied` or `PackageIdentityRequired` cannot be captured retroactively from Windows.
