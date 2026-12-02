# Theme Package Schema Specification (`v1.0.0`)

## 1. Directory Package Layout

Themes are self-contained, portable directories (or `.wtheme` / `.zip` archives unpacked after validation) following this structure:

```text
themes/
  cyberpunk/
    theme.json        # Required manifest matching schemas/theme.schema.json
    preview.png       # Optional preview screenshot (recommended 1280x720 PNG/JPG/WebP)
    wallpaper/        # Optional wallpaper assets (relative paths only)
      main.jpg
    icons/            # Optional .ico files for desktop CLSID overrides
      this-pc.ico
      recycle-bin-empty.ico
      recycle-bin-full.ico
    assets/           # Optional supplementary metadata/thumbnails
```

---

## 2. Manifest Structure (`theme.json`)

```json
{
  "schema_version": "1.0.0",
  "id": "cyberpunk-neon",
  "name": "Cyberpunk Neon",
  "version": "1.0.0",
  "author": "WinTheme Studio",
  "description": "High-contrast dark obsidian shell with electric cyan accents.",
  "category": "Cyberpunk",
  "tags": ["dark", "neon", "cyan", "glass"],
  "compatibility": {
    "min_windows_build": 22000,
    "recommended_third_party": ["windhawk-taskbar-styler"]
  },
  "appearance": {
    "mode": "dark",
    "system_mode": "dark",
    "accent_color": "#00E5FF",
    "colorize_titlebars": true,
    "colorize_taskbar": false,
    "transparency": true,
    "window_corners": "rounded",
    "wallpaper": "wallpaper/main.jpg",
    "wallpaper_mode": "fill"
  },
  "taskbar": {
    "alignment": "center",
    "transparency": true,
    "auto_hide": false,
    "search_mode": "icon_only",
    "show_widgets": false,
    "show_task_view": true,
    "multi_monitor_mode": "all"
  },
  "start_menu": {
    "layout": "more_pins",
    "show_recommendations": false
  },
  "icons": {
    "show_this_pc": true,
    "show_recycle_bin": true,
    "show_user_files": false,
    "show_network": false,
    "show_control_panel": false,
    "overrides": {}
  },
  "preview": "preview.png"
}
```

---

## 3. Security & Package Validation Rules

Every theme package is validated by `filesystem::validate_theme_package()` before registration or application:

1. **No Path Traversal:** All relative asset paths (`wallpaper`, `preview`, `icons.overrides.*`) must be relative, contain zero `..` segments, no drive letters (`C:`), no UNC prefixes (`\\`), and must canonicalize strictly inside the package root directory.
2. **Strict File Type Allowlist:**
   - Wallpapers & previews: `.png`, `.jpg`, `.jpeg`, `.webp`, `.bmp` (max 32 MB per image).
   - Icons: `.ico` (max 4 MB per icon).
   - **Forbidden:** `.exe`, `.dll`, `.bat`, `.cmd`, `.ps1`, `.vbs`, `.reg`, `.msi`, `.scr`, `.lnk` — any presence of executable/script files inside a theme package causes immediate rejection during import.
3. **Strict Value Validation:**
   - `accent_color` must match `^#[0-9A-Fa-f]{6}$`.
   - `version` and `schema_version` must match SemVer (`MAJOR.MINOR.PATCH`).
   - `id` must match `^[a-z0-9][a-z0-9-_]{1,63}$`.
4. **No Arbitrary Registry or Command Payloads:** `theme.json` contains **zero** shell commands and **zero** raw registry keys.
5. **Zip-Slip & Archive Bomb Protection:** Archive imports verify uncompressed file count (`<= 256` files), total extracted size (`<= 150 MB`), and normalized entry paths before extracting to staging.
