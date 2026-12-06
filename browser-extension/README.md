# WinTheme Studio Browser Media Bridge (Chrome / Edge MV3)

Optional companion extension providing rich web player metadata (`<video>` dimensions, seekable ranges, explicit livestream badges) to `MediaTypeClassifier`. Without this extension installed, WinTheme Studio cleanly falls back to native Windows SMTC classification.

## Supported Sources
- **Native Desktop Apps (No Extension Needed)**: Spotify, Apple Music, TIDAL, foobar2000, MusicBee, VLC, PotPlayer, mpv, Windows Media Player.
- **Web Players (With Optional Extension + Native Host)**: YouTube (`watch` & explicit `.ytp-live-badge` livestreams), YouTube Music, Twitch (live vs VOD duration), Kick, Spotify Web, Apple Music Web, and generic HTML5 `<video>` / `<audio>` elements.
- **Limitations**: Livestreams on arbitrary sites without an adapter or accessible DOM indicator are NOT guessed and safely classify as `unknown` unless manually overridden by the user. DRM/EME internals are never inspected or bypassed.

## Windows 11 Installation (Optional)
1. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, and click **Load unpacked** selecting this `browser-extension/` directory.
2. Copy the assigned Extension ID and update `allowed_origins` inside `native-host/com.wintheme.studio.media_bridge.json` (plus set `"path"` to the full path of `host.cmd`, requiring Node.js in `PATH`).
3. Register the Native Messaging manifest under HKCU:
   - Chrome: `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.wintheme.studio.media_bridge`
   - Edge: `HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.wintheme.studio.media_bridge`
   with the default string value pointing to `...\com.wintheme.studio.media_bridge.json`.
4. The host writes fresh snapshots atomically to `%LOCALAPPDATA%\WinThemeStudio\browser-media.json`, which WinTheme Studio reads automatically.
