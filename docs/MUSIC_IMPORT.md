# Universal Music Importer & Music Library

Imports playlist **metadata** from YouTube / YouTube Music, Spotify and SoundCloud into a local
Music Library. WinTheme never downloads, streams or extracts audio: library items open in the
provider's own app or site, and the Dynamic Island follows that playback through Windows media
controls (GSMTC), exactly as it does for any other media app.

## Architecture

```
Library page (React)                       Rust (src-tauri)
─────────────────────                      ─────────────────────────────────────────────
ImportPanel / LibraryBrowser  ──IPC──▶ commands/music_library.rs
useMusicLibraryStore (zustand)             │
                                           ▼
                             services/music_import/  UniversalMusicImporter
                               url.rs          URL parsing, candidate extraction, host allowlists
                               providers/      MusicProviderRegistry + MusicProvider trait
                                 youtube.rs    YouTube Data API v3 (API key)
                                 spotify.rs    Spotify Web API (shared PKCE session)
                                 soundcloud.rs SoundCloud API (user app credentials)
                               http.rs         ApiClient: retries, backoff, Retry-After, pacing,
                                               manual redirect validation, cancellation
                               normalizer.rs   dedupe, availability, stats, warnings
                               jobs.rs         prepare → preview → commit job lifecycle
                               credentials.rs  ProviderCredentialManager (DPAPI)
                                           │
                                           ▼
                             storage/music_library.rs  imported_playlists / imported_tracks
```

* **Two-phase import.** `music_import_prepare` fetches and normalises everything and returns a
  preview (with `music-import:progress` events); nothing is written until the user confirms
  with `music_import_commit`. Jobs can be cancelled at any point. Prepared previews expire after
  15 minutes.
* **No duplicates.** Playlists are unique on `(provider, provider_resource_id)`. Re-importing
  (or *Re-sync*) updates the existing entry in place, keeping its id and import date, and
  replaces its track list. Tracks are de-duplicated by provider id within a playlist.
* **Partial imports.** Private, deleted, region-restricted, preview-only and blocked tracks
  are kept and marked, never dropped and never filled with invented metadata.
* **Playback stays separate.** Imported tracks are not added to the local-file playback queue,
  and the playback engine is untouched. `music_library_open` re-validates the stored URL
  against the provider's web hosts and then opens it with the system browser or app.

## Security

* Outbound requests go only to exact, allowlisted API hosts over HTTPS. User-supplied URLs are
  parsed and re-built, never fetched directly. Redirects are disabled in WinHTTP and every
  `Location` is checked against the same allowlist (preventing SSRF and open redirects).
* Artwork URLs are accepted only from provider CDNs, and the CSP `img-src` allows only those
  CDNs.
* Requests have timeouts, client-side pacing, bounded retries with exponential backoff and
  jitter (on network errors, 408 and 5xx), and honour `Retry-After`.
* User tokens and keys are encrypted with Windows DPAPI in SQLite. They never reach the
  frontend, and error messages and logs never contain them (logged URLs have their query
  string removed).
* No client secret is compiled into the app.

## Credentials

| Provider   | What it needs | How WinTheme gets it |
|------------|---------------|----------------------|
| YouTube    | Data API v3 key | Build-time `WINTHEME_YOUTUBE_API_KEY`, or the user's own key (Library → Services & credentials). |
| Spotify    | Public Client ID + the user's sign-in (OAuth Authorization Code + PKCE, scope `playlist-read-private`) | Build-time `WINTHEME_SPOTIFY_CLIENT_ID` (developer-owned app), or a user-entered Client ID. Redirect URI `http://127.0.0.1:43821/callback`. |
| SoundCloud | Client ID **and** Client Secret | The user's own SoundCloud app only. SoundCloud treats every client as confidential, so a secret cannot be shipped safely in a desktop app. |

Set build-time values in the environment of the `cargo build` / `tauri build` process:

```powershell
$env:WINTHEME_SPOTIFY_CLIENT_ID = '<client id>'
$env:WINTHEME_YOUTUBE_API_KEY = '<restricted api key>'
```

A YouTube key compiled into a binary can be extracted from it. Restrict it to the YouTube Data
API v3 only, and set a quota alert in Google Cloud. Users can always supply their own key.

## Provider limitations (as of the 2026 API terms)

* **YouTube.** Public and unlisted playlists only. Mixes (`RD…`), Watch Later, Liked videos and
  `LM` are not available through the API. Each import costs quota (about one unit per 50
  items for listing, plus enrichment calls).
* **Spotify.**
  * Since February 2026, `/playlists/{id}/items` only returns track lists for playlists the
    signed-in user owns or collaborates on. Spotify-made editorial and algorithmic playlists
    return 404.
  * While the app is in Development Mode, only the developer plus up to 5 allowlisted users
    can sign in. Wider access needs Spotify's extended-quota approval.
  * `spotify.link` short links aren't resolved; users should paste the full `open.spotify.com`
    link.
* **SoundCloud.**
  * Registering an app needs an eligible account.
  * Client-credentials tokens are rate-limited (50 per 12 h per app), so WinTheme caches
    them in memory.
  * Only public sets, or private sets opened through their secret link, can be read.
    `on.soundcloud.com` short links aren't resolved.

If an official API cannot provide something, WinTheme reports the limitation and does not
scrape pages or call undocumented endpoints.

## Import UX

* Paste a link or a whole clipboard snippet (the first link in it is used), drop a browser
  link or an Internet shortcut (`.url`), or scan a QR code with the camera. When there is no
  camera or access is denied, a QR image can be chosen instead. Frames are decoded locally:
  `BarcodeDetector` where the WebView has it, otherwise `jsQR`, which is loaded on demand.
* The provider is detected automatically. Tracks, albums, profiles, mixes and personal lists
  are recognised and explained rather than imported.
* Errors carry a code, and the UI offers the one useful action for each: sign in, set up
  credentials, retry, or fix the link.

## Tests

* Rust: `cargo test --lib` covers URL detection and parsing, provider selection, pagination,
  YouTube, Spotify and SoundCloud response mapping, OAuth state and PKCE callback validation,
  token expiry and rotation, normalisation and duplicates, partial failures, cancellation,
  rate limits, `Retry-After`, redirect and host blocking, credential storage, persistence and
  re-import. Every test uses mocked transports; CI never needs real credentials.
* Frontend: `node --test` on `src/media/musicLibraryHelpers.test.ts`.
