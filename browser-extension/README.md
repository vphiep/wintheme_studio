# WinTheme Studio Browser Media Bridge (Chrome / Brave / Edge MV3)

Optional companion extension providing rich web player metadata (`<video>` dimensions, seekable ranges, explicit livestream badges, media artwork presence, and site favicons) to WinTheme Studio.

Without this extension installed, WinTheme Studio still detects popular platforms (Netflix, YouTube, YouTube Music, Twitch, Disney+, Prime Video, Spotify, SoundCloud) natively via Windows SMTC and browser window titles, and replaces browser-injected fallback icons with crisp built-in website logos. Installing the extension adds exact favicon support for **any** website and background tabs.

## Supported Sources
- **Native Desktop Apps (No Extension Needed)**: Spotify, Apple Music, TIDAL, foobar2000, MusicBee, VLC, PotPlayer, mpv, Windows Media Player.
- **Web Players (With Optional Extension + Native Host)**: Netflix, YouTube (`watch` & explicit `.ytp-live-badge` livestreams), YouTube Music, Twitch (live vs VOD duration), Disney+, Prime Video, Kick, Bilibili, Vimeo, Spotify Web, Apple Music Web, SoundCloud, and generic HTML5 `<video>` / `<audio>` elements.
- **Limitations**: Livestreams on arbitrary sites without an adapter or accessible DOM indicator are NOT guessed and safely classify as `unknown` unless manually overridden by the user. DRM/EME internals are never inspected or bypassed.

## Windows 11 Installation (Optional)
1. Open `brave://extensions`, `chrome://extensions`, or `edge://extensions`, enable **Developer mode**, and click **Load unpacked** selecting this `browser-extension/` directory.
2. Copy the assigned **Extension ID** (`32` lowercase letters `a-p`).
3. Run the registration helper from the project root (requires Node.js in `PATH`):
   ```powershell
   .\scripts\Register-BrowserBridge.ps1 -ExtensionId "<YOUR_EXTENSION_ID>"
   ```
   This generates `%LOCALAPPDATA%\WinThemeStudio\native-host\com.wintheme.studio.media_bridge.json` and registers `HKCU\Software\...\NativeMessagingHosts\com.wintheme.studio.media_bridge` for **Brave**, **Chrome**, and **Microsoft Edge**.
4. The native host writes fresh snapshots atomically to `%LOCALAPPDATA%\WinThemeStudio\browser-media.json`, which WinTheme Studio reads automatically.
