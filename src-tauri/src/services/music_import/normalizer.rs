//! PlaylistNormalizer + PlaylistValidator: turns provider output into library records.
//! Cleans text, drops artwork from unapproved hosts, removes duplicate entries, and computes
//! availability statistics. Missing metadata stays missing — nothing is invented.

use std::collections::HashSet;

use super::error::{ImportError, ImportErrorCode, ImportResult};
use super::model::{
    ImportStats, ImportedPlaylist, ImportedTrack, PlaylistMetadata, ProviderKind, TrackAvailability,
    TrackFetchResult,
};
use super::url::is_allowed_cdn;

pub const MAX_TITLE: usize = 300;
const MAX_DESCRIPTION: usize = 4_000;

pub struct NormalizedImport {
    pub playlist: ImportedPlaylist,
    pub tracks: Vec<ImportedTrack>,
    pub stats: ImportStats,
}

/// Collapses whitespace/control characters and caps length on a char boundary.
pub fn clean_text(input: &str, max_chars: usize) -> String {
    let mut out = String::with_capacity(input.len().min(max_chars * 4));
    let mut last_space = true;
    for c in input.chars() {
        let c = if c.is_control() || c.is_whitespace() { ' ' } else { c };
        if c == ' ' {
            if last_space {
                continue;
            }
            last_space = true;
        } else {
            last_space = false;
        }
        out.push(c);
        if out.chars().count() >= max_chars {
            break;
        }
    }
    out.trim_end().to_string()
}

/// Multi-line variant for descriptions (keeps line breaks, strips other controls).
fn clean_multiline(input: &str, max_chars: usize) -> String {
    let filtered: String = input
        .chars()
        .filter(|c| *c == '\n' || !c.is_control())
        .take(max_chars)
        .collect();
    filtered.trim().to_string()
}

/// YouTube substitutes these titles for private/deleted videos; they are not real metadata.
fn is_placeholder_title(title: &str) -> bool {
    matches!(title, "Private video" | "Deleted video" | "[Private video]" | "[Deleted video]")
}

fn non_empty(s: String) -> Option<String> {
    (!s.is_empty()).then_some(s)
}

pub fn normalize(
    provider: ProviderKind,
    artwork_hosts: &[&str],
    meta: &PlaylistMetadata,
    fetched: TrackFetchResult,
    playlist_id: String,
    now_rfc3339: &str,
) -> NormalizedImport {
    let mut seen: HashSet<String> = HashSet::with_capacity(fetched.tracks.len());
    let mut tracks = Vec::with_capacity(fetched.tracks.len());
    let mut stats = ImportStats {
        skipped_without_id: fetched.skipped_without_id,
        truncated: fetched.truncated,
        ..ImportStats::default()
    };
    for raw in fetched.tracks {
        stats.fetched += 1;
        if raw.resource_id.is_empty() {
            stats.skipped_without_id += 1;
            continue;
        }
        if !seen.insert(raw.resource_id.clone()) {
            stats.duplicates_skipped += 1;
            continue;
        }
        let mut title = clean_text(&raw.title, MAX_TITLE);
        if matches!(raw.availability, TrackAvailability::Private | TrackAvailability::Deleted)
            && is_placeholder_title(&title)
        {
            title.clear();
        }
        if raw.availability.is_playable() {
            stats.available += 1;
        } else {
            stats.unavailable += 1;
        }
        tracks.push(ImportedTrack {
            id: format!("{}:{}", provider.as_str(), raw.resource_id),
            provider,
            source_url: if raw.source_url.starts_with("https://") { raw.source_url } else { String::new() },
            provider_resource_id: raw.resource_id,
            title,
            artist: clean_text(&raw.artist, MAX_TITLE),
            album: raw.album.map(|a| clean_text(&a, MAX_TITLE)).and_then(non_empty),
            artwork_url: raw.artwork_url.filter(|u| is_allowed_cdn(u, artwork_hosts)),
            duration_ms: raw.duration_ms,
            availability: raw.availability,
            position: tracks.len() as u32,
        });
    }

    let playlist = ImportedPlaylist {
        id: playlist_id,
        provider,
        provider_resource_id: meta.resource_id.clone(),
        source_url: meta.source_url.clone(),
        title: clean_text(&meta.title, MAX_TITLE),
        description: meta
            .description
            .as_deref()
            .map(|d| clean_multiline(d, MAX_DESCRIPTION))
            .and_then(non_empty),
        artwork_url: meta
            .artwork_url
            .clone()
            .filter(|u| is_allowed_cdn(u, artwork_hosts))
            .or_else(|| tracks.iter().find_map(|t| t.artwork_url.clone())),
        owner: meta.owner.as_deref().map(|o| clean_text(o, MAX_TITLE)).and_then(non_empty),
        total_tracks: tracks.len() as u32,
        available_tracks: stats.available,
        imported_at: now_rfc3339.to_string(),
        last_synced_at: now_rfc3339.to_string(),
    };
    NormalizedImport { playlist, tracks, stats }
}

/// Rejects imports with nothing to save; returns warning codes for partial imports.
pub fn validate(import: &NormalizedImport, reported_total: Option<u32>) -> ImportResult<Vec<String>> {
    if import.playlist.provider_resource_id.is_empty() {
        return Err(ImportError::new(ImportErrorCode::Provider, "The provider returned a playlist without an id"));
    }
    if import.tracks.is_empty() {
        return Err(ImportError::new(
            ImportErrorCode::EmptyPlaylist,
            if reported_total.unwrap_or(0) > 0 {
                "None of this playlist's tracks are available to import."
            } else {
                "This playlist is empty."
            },
        )
        .for_provider(import.playlist.provider));
    }
    let mut warnings = Vec::new();
    if import.stats.unavailable > 0 || import.stats.skipped_without_id > 0 {
        warnings.push("partial".into());
    }
    if import.stats.duplicates_skipped > 0 {
        warnings.push("duplicates".into());
    }
    if import.stats.truncated {
        warnings.push("truncated".into());
    }
    if let Some(total) = reported_total {
        let accounted = import.stats.fetched + import.stats.skipped_without_id;
        if !import.stats.truncated && accounted < total {
            warnings.push("count_mismatch".into());
        }
    }
    Ok(warnings)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::music_import::model::RawTrack;

    fn raw(id: &str, title: &str, availability: TrackAvailability) -> RawTrack {
        RawTrack {
            resource_id: id.into(),
            source_url: format!("https://www.youtube.com/watch?v={id}"),
            title: title.into(),
            artist: "  Some\tArtist \n".into(),
            album: Some("".into()),
            artwork_url: Some("https://i.ytimg.com/vi/x/mq.jpg".into()),
            duration_ms: Some(1000),
            availability,
        }
    }

    fn meta() -> PlaylistMetadata {
        PlaylistMetadata {
            resource_id: "PL1".into(),
            title: "  My\u{0007}  List ".into(),
            description: Some("line1\nline2\u{0000}".into()),
            artwork_url: Some("https://evil.example.com/a.jpg".into()),
            owner: Some("".into()),
            source_url: "https://www.youtube.com/playlist?list=PL1".into(),
            reported_total: Some(5),
        }
    }

    #[test]
    fn normalizes_dedupes_and_counts() {
        let fetched = TrackFetchResult {
            tracks: vec![
                raw("a", "Song A", TrackAvailability::Available),
                raw("b", "Private video", TrackAvailability::Private),
                raw("a", "Song A again", TrackAvailability::Available),
                raw("c", "Real title", TrackAvailability::Deleted),
            ],
            skipped_without_id: 1,
            truncated: false,
        };
        let n = normalize(ProviderKind::Youtube, &["ytimg.com"], &meta(), fetched, "pid".into(), "2026-12-15T00:00:00Z");
        assert_eq!(n.playlist.title, "My List");
        assert_eq!(n.playlist.description.as_deref(), Some("line1\nline2"));
        assert_eq!(n.playlist.owner, None);
        // Disallowed playlist artwork replaced by the first track's (allowed) artwork.
        assert_eq!(n.playlist.artwork_url.as_deref(), Some("https://i.ytimg.com/vi/x/mq.jpg"));
        assert_eq!(n.tracks.len(), 3);
        assert_eq!(n.tracks.iter().map(|t| t.position).collect::<Vec<_>>(), vec![0, 1, 2]);
        assert_eq!(n.tracks[0].id, "youtube:a");
        assert_eq!(n.tracks[0].artist, "Some Artist");
        assert_eq!(n.tracks[0].album, None);
        assert_eq!(n.tracks[1].title, "", "placeholder title is not real metadata");
        assert_eq!(n.tracks[2].title, "Real title");
        assert_eq!(n.stats.duplicates_skipped, 1);
        assert_eq!(n.stats.available, 1);
        assert_eq!(n.stats.unavailable, 2);
        assert_eq!(n.playlist.total_tracks, 3);
        assert_eq!(n.playlist.available_tracks, 1);

        let warnings = validate(&n, Some(5)).unwrap();
        assert_eq!(warnings, vec!["partial", "duplicates"]);
    }

    #[test]
    fn empty_and_all_unavailable_playlists_are_rejected() {
        let n = normalize(ProviderKind::Spotify, &[], &meta(), TrackFetchResult::default(), "x".into(), "t");
        assert_eq!(validate(&n, Some(0)).unwrap_err().code, ImportErrorCode::EmptyPlaylist);
        let n = normalize(
            ProviderKind::Spotify,
            &[],
            &meta(),
            TrackFetchResult { tracks: vec![], skipped_without_id: 4, truncated: false },
            "x".into(),
            "t",
        );
        let e = validate(&n, Some(4)).unwrap_err();
        assert!(e.message.contains("None of this playlist"));
    }

    #[test]
    fn truncation_and_count_mismatch_warnings() {
        let one = TrackFetchResult {
            tracks: vec![raw("a", "A", TrackAvailability::Available)],
            skipped_without_id: 0,
            truncated: true,
        };
        let n = normalize(ProviderKind::Youtube, &["ytimg.com"], &meta(), one.clone(), "x".into(), "t");
        assert_eq!(validate(&n, Some(20_000)).unwrap(), vec!["truncated"]);
        let n = normalize(
            ProviderKind::Youtube,
            &["ytimg.com"],
            &meta(),
            TrackFetchResult { truncated: false, ..one },
            "x".into(),
            "t",
        );
        assert_eq!(validate(&n, Some(3)).unwrap(), vec!["count_mismatch"]);
    }

    #[test]
    fn clean_text_caps_on_char_boundary() {
        let s = "é".repeat(400);
        assert_eq!(clean_text(&s, 300).chars().count(), 300);
    }
}
