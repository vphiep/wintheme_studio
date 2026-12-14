fn xml_escape_attr(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn main() {
    println!("cargo:rerun-if-env-changed=WINTHEME_MSIX_PUBLISHER");
    println!("cargo:rerun-if-env-changed=WINTHEME_MSIX_PACKAGE_NAME");
    println!("cargo:rerun-if-env-changed=WINTHEME_MSIX_APP_ID");

    let publisher = std::env::var("WINTHEME_MSIX_PUBLISHER")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "CN=WinThemeStudioDev".to_string());
    let package_name = std::env::var("WINTHEME_MSIX_PACKAGE_NAME")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "studio.wintheme.app".to_string());
    let app_id = std::env::var("WINTHEME_MSIX_APP_ID")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "WinThemeStudio".to_string());

    let manifest = format!(
        r#"<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity
        type="win32"
        name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0"
        processorArchitecture="*"
        publicKeyToken="6595b64144ccf1df"
        language="*" />
    </dependentAssembly>
  </dependency>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false" />
      </requestedPrivileges>
    </security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}}" />
    </application>
  </compatibility>
  <msix
    xmlns="urn:schemas-microsoft-com:msix.v1"
    publisher="{}"
    packageName="{}"
    applicationId="{}" />
</assembly>
"#,
        xml_escape_attr(&publisher),
        xml_escape_attr(&package_name),
        xml_escape_attr(&app_id),
    );

    let attrs = tauri_build::Attributes::new()
        .windows_attributes(tauri_build::WindowsAttributes::new().app_manifest(manifest));
    tauri_build::try_build(attrs).expect("failed to run tauri-build");
}
