//! App profiles: built-in catalog, user customisation (stored in `IslandSmartPositioning`),
//! matching by executable, and the fallback protected-region templates used when UI Automation
//! is unavailable or uninformative (custom-rendered apps, games, timeouts).

use crate::models::liquid_glass::{
    SmartAppKind, SmartAppProfile, SmartCollisionFallback, SmartFullscreenBehavior,
    SmartProtectedRegion,
};

use super::collision::{ProtectedRegion, RegionSource};
use super::geometry::Rect;

struct Builtin {
    id: &'static str,
    name: &'static str,
    kind: SmartAppKind,
    processes: &'static [&'static str],
    fullscreen: Option<SmartFullscreenBehavior>,
    fallback: Option<SmartCollisionFallback>,
}

const CATALOG: &[Builtin] = &[
    Builtin {
        id: "browsers",
        name: "Browsers",
        kind: SmartAppKind::Browser,
        processes: &[
            "chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "arc",
        ],
        fullscreen: None,
        fallback: None,
    },
    Builtin {
        id: "code-editors",
        name: "VS Code / Visual Studio",
        kind: SmartAppKind::Ide,
        processes: &["code", "code - insiders", "cursor", "windsurf", "devenv"],
        fullscreen: None,
        fallback: None,
    },
    Builtin {
        id: "jetbrains",
        name: "IntelliJ / WebStorm",
        kind: SmartAppKind::Ide,
        processes: &[
            "idea64",
            "webstorm64",
            "pycharm64",
            "rider64",
            "clion64",
            "goland64",
            "phpstorm64",
            "studio64",
        ],
        fullscreen: None,
        fallback: None,
    },
    Builtin {
        id: "design-tools",
        name: "Figma / Photoshop",
        kind: SmartAppKind::Design,
        processes: &[
            "figma",
            "photoshop",
            "illustrator",
            "afterfx",
            "adobe premiere pro",
            "blender",
        ],
        fullscreen: None,
        fallback: None,
    },
    Builtin {
        id: "music-players",
        name: "Spotify",
        kind: SmartAppKind::MusicPlayer,
        processes: &["spotify", "applemusic", "tidal", "deezer"],
        fullscreen: None,
        fallback: None,
    },
    Builtin {
        id: "video-players",
        name: "Video players",
        kind: SmartAppKind::VideoPlayer,
        processes: &[
            "vlc",
            "mpc-hc64",
            "mpc-hc",
            "mpc-be64",
            "potplayermini64",
            "potplayer",
            "mpv",
            "microsoft.media.player",
            "netflix",
            "kmplayer",
        ],
        fullscreen: None,
        fallback: None,
    },
    Builtin {
        id: "games",
        name: "Games",
        kind: SmartAppKind::Game,
        processes: &[
            "league of legends",
            "valorant-win64-shipping",
            "cs2",
            "dota2",
            "r5apex",
            "fortniteclient-win64-shipping",
            "genshinimpact",
            "overwatch",
            "eldenring",
            "gta5",
            "minecraft",
            "javaw",
        ],
        // Games always step aside unless the user edits this profile.
        fullscreen: Some(SmartFullscreenBehavior::AutoHide),
        fallback: Some(SmartCollisionFallback::AutoHide),
    },
];

fn builtin_profile(b: &Builtin) -> SmartAppProfile {
    SmartAppProfile {
        id: b.id.into(),
        name: b.name.into(),
        kind: b.kind,
        process_names: b.processes.iter().map(|p| (*p).to_string()).collect(),
        enabled: true,
        builtin: true,
        fullscreen_behavior: b.fullscreen,
        collision_fallback: b.fallback,
    }
}

/// Normalises a process name for matching: file name only, lowercase, no `.exe`.
pub fn normalize_process(name: &str) -> String {
    let file = name
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(name)
        .trim()
        .to_lowercase();
    file.strip_suffix(".exe")
        .map(str::to_string)
        .unwrap_or(file)
}

/// Seeds missing built-ins (new catalog entries reach existing users), keeps the user's edits,
/// drops duplicates/empty ids, and normalises process names.
pub fn normalize_profiles(list: &mut Vec<SmartAppProfile>) {
    let mut seen = std::collections::HashSet::new();
    list.retain(|p| !p.id.trim().is_empty() && seen.insert(p.id.clone()));
    for p in list.iter_mut() {
        let mut names: Vec<String> = p
            .process_names
            .iter()
            .map(|n| normalize_process(n))
            .filter(|n| !n.is_empty())
            .collect();
        names.dedup();
        p.process_names = names;
        if let Some(b) = CATALOG.iter().find(|b| b.id == p.id) {
            p.builtin = true;
            p.kind = b.kind;
        } else {
            p.builtin = false;
        }
    }
    for (i, b) in CATALOG.iter().enumerate() {
        if !list.iter().any(|p| p.id == b.id) {
            list.insert(i.min(list.len()), builtin_profile(b));
        }
    }
}

pub fn match_profile<'a>(
    profiles: &'a [SmartAppProfile],
    process: &str,
) -> Option<&'a SmartAppProfile> {
    let needle = normalize_process(process);
    if needle.is_empty() {
        return None;
    }
    profiles.iter().find(|p| {
        p.enabled
            && p.process_names
                .iter()
                .any(|n| normalize_process(n) == needle)
    })
}

/// Physical px for a DIP length on the foreground window's monitor.
fn px(dip: f32, scale: f32) -> i32 {
    (dip * scale).round() as i32
}

/// Fallback regions for a window of `kind`. Coordinates follow the window's visible frame; the
/// title/tool rows sit at its top. Estimates carry lower persistence than UIA results.
pub fn template_regions(kind: SmartAppKind, frame: Rect, scale: f32) -> Vec<ProtectedRegion> {
    let s = scale.max(0.5);
    let l = frame.left;
    let r = frame.right;
    let t = frame.top;
    let w = frame.width();
    let row = |y0: f32, y1: f32| (t + px(y0, s), t + px(y1, s));
    let mut out = Vec::new();
    let src = if kind == SmartAppKind::Generic {
        RegionSource::Generic
    } else {
        RegionSource::Profile
    };
    let mut push =
        |x0: i32, x1: i32, (y0, y1): (i32, i32), imp: f32, inter: f32, pers: f32, label: &str| {
            let rect = Rect::new(x0.max(l), y0, x1.min(r), y1);
            if !rect.is_empty() {
                out.push(ProtectedRegion::new(rect, imp, inter, pers, label, src));
            }
        };
    let centre = frame.center_x();
    match kind {
        SmartAppKind::Browser => {
            push(
                r - px(140.0, s),
                r,
                row(0.0, 34.0),
                1.0,
                1.0,
                1.0,
                "caption_buttons",
            );
            // Tabs grow from the left; their real extent is unknown without UIA.
            push(
                l + px(8.0, s),
                l + (w as f32 * 0.45) as i32,
                row(0.0, 34.0),
                0.45,
                0.9,
                0.5,
                "tab_strip_estimate",
            );
            push(
                l,
                l + px(130.0, s),
                row(36.0, 76.0),
                0.8,
                1.0,
                1.0,
                "navigation_buttons",
            );
            push(
                l + px(130.0, s),
                r - px(220.0, s),
                row(40.0, 72.0),
                0.85,
                1.0,
                1.0,
                "address_bar",
            );
            push(
                r - px(220.0, s),
                r,
                row(36.0, 76.0),
                0.75,
                1.0,
                1.0,
                "toolbar_actions",
            );
        }
        SmartAppKind::Ide => {
            push(
                l,
                l + px(420.0, s).min(w * 3 / 10),
                row(0.0, 34.0),
                0.8,
                1.0,
                1.0,
                "menu_bar",
            );
            let half = px(300.0, s).min(w * 18 / 100);
            push(
                centre - half,
                centre + half,
                row(4.0, 30.0),
                0.75,
                1.0,
                0.9,
                "command_center",
            );
            push(
                r - px(260.0, s),
                r,
                row(0.0, 34.0),
                1.0,
                1.0,
                1.0,
                "layout_and_caption",
            );
            push(l, r, row(34.0, 70.0), 0.5, 0.9, 0.8, "editor_tabs");
        }
        SmartAppKind::Design => {
            push(
                l,
                r - px(150.0, s),
                row(0.0, 40.0),
                0.55,
                0.9,
                0.7,
                "menu_and_file_tabs",
            );
            push(
                r - px(150.0, s),
                r,
                row(0.0, 40.0),
                1.0,
                1.0,
                1.0,
                "caption_buttons",
            );
            let half = px(360.0, s).min(w / 4);
            push(
                centre - half,
                centre + half,
                row(40.0, 88.0),
                0.85,
                1.0,
                1.0,
                "toolbar",
            );
        }
        SmartAppKind::MusicPlayer => {
            push(
                l,
                l + px(260.0, s),
                row(0.0, 64.0),
                0.7,
                1.0,
                1.0,
                "navigation",
            );
            let half = px(240.0, s).min(w * 18 / 100);
            push(
                centre - half,
                centre + half,
                row(8.0, 56.0),
                0.8,
                1.0,
                1.0,
                "search",
            );
            push(
                r - px(280.0, s),
                r,
                row(0.0, 64.0),
                0.9,
                1.0,
                1.0,
                "account_and_caption",
            );
        }
        SmartAppKind::VideoPlayer | SmartAppKind::Game | SmartAppKind::Generic => {
            push(
                r - px(140.0, s),
                r,
                row(0.0, 32.0),
                1.0,
                1.0,
                1.0,
                "caption_buttons",
            );
            push(
                l,
                l + px(48.0, s),
                row(0.0, 32.0),
                0.35,
                0.8,
                1.0,
                "system_menu",
            );
        }
    }
    out
}

/// The user's regions that apply to `process`, mapped onto the window frame.
/// Manual regions protect the window's top bar area; anything taller is clamped (a stored value
/// out of range must not overflow the rectangle maths).
const MAX_MANUAL_REGION_DIP: u32 = 400;

pub fn manual_regions(
    regions: &[SmartProtectedRegion],
    process: &str,
    frame: Rect,
    scale: f32,
) -> Vec<ProtectedRegion> {
    let proc = normalize_process(process);
    regions
        .iter()
        .filter(|m| m.enabled)
        .filter(|m| match &m.process_name {
            Some(p) if !p.trim().is_empty() => normalize_process(p) == proc,
            _ => true,
        })
        .filter_map(|m| {
            let (a, b) = (m.x_start.clamp(0.0, 1.0), m.x_end.clamp(0.0, 1.0));
            let (a, b) = if a <= b { (a, b) } else { (b, a) };
            let w = frame.width() as f32;
            let rect = Rect::new(
                frame.left + (w * a) as i32,
                frame.top,
                frame.left + (w * b) as i32,
                frame.top
                    + px(
                        m.height_dip.clamp(4, MAX_MANUAL_REGION_DIP) as f32,
                        scale.max(0.5),
                    ),
            );
            (!rect.is_empty()).then(|| {
                let label = if m.label.trim().is_empty() {
                    "manual_region"
                } else {
                    m.label.as_str()
                };
                ProtectedRegion::new(rect, 1.0, 1.0, 1.0, label, RegionSource::Manual)
            })
        })
        .collect()
}

/// UI Automation control categories the probe reports.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UiaControl {
    TextField,
    Button,
    MenuItem,
    Tab,
    Link,
    Toggle,
    Slider,
    ListItem,
}

/// Region for a UIA element. Huge "controls" (a clickable canvas, a web page exposed as one
/// button) are not toolbar UI and are skipped.
pub fn uia_region(
    control: UiaControl,
    rect: Rect,
    frame: Rect,
    scale: f32,
) -> Option<ProtectedRegion> {
    if rect.is_empty() {
        return None;
    }
    let max_h = px(96.0, scale.max(0.5));
    if rect.height() > max_h || rect.area() * 4 > frame.area().max(1) {
        return None;
    }
    let (importance, label) = match control {
        UiaControl::TextField => (0.85, "text_field"),
        UiaControl::Button => (0.75, "button"),
        UiaControl::MenuItem => (0.75, "menu_item"),
        UiaControl::Tab => (0.6, "tab"),
        UiaControl::Link => (0.55, "link"),
        UiaControl::Toggle => (0.6, "toggle"),
        UiaControl::Slider => (0.5, "slider"),
        UiaControl::ListItem => (0.45, "list_item"),
    };
    Some(ProtectedRegion::new(
        rect,
        importance,
        1.0,
        1.0,
        label,
        RegionSource::UiAutomation,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_seeded_and_user_edits_kept() {
        let mut list = vec![SmartAppProfile {
            id: "games".into(),
            name: "My games".into(),
            process_names: vec!["C:\\Games\\Foo.EXE".into()],
            enabled: false,
            ..Default::default()
        }];
        normalize_profiles(&mut list);
        let games = list.iter().find(|p| p.id == "games").unwrap();
        assert_eq!(games.name, "My games");
        assert_eq!(games.process_names, vec!["foo".to_string()]);
        assert!(games.builtin && !games.enabled && games.kind == SmartAppKind::Game);
        for b in CATALOG {
            assert!(list.iter().any(|p| p.id == b.id), "missing {}", b.id);
        }
        let len = list.len();
        normalize_profiles(&mut list);
        assert_eq!(list.len(), len, "idempotent");
    }

    #[test]
    fn matches_case_insensitive_with_or_without_exe() {
        let mut list = Vec::new();
        normalize_profiles(&mut list);
        assert_eq!(
            match_profile(&list, "Chrome.exe").map(|p| p.kind),
            Some(SmartAppKind::Browser)
        );
        assert_eq!(
            match_profile(&list, "C:\\x\\Code.exe").map(|p| p.kind),
            Some(SmartAppKind::Ide)
        );
        assert_eq!(
            match_profile(&list, "VALORANT-Win64-Shipping.exe").map(|p| p.kind),
            Some(SmartAppKind::Game)
        );
        assert!(
            match_profile(&list, "notepad.exe").is_none(),
            "unknown apps use the generic fallback"
        );
        list.iter_mut()
            .find(|p| p.id == "browsers")
            .unwrap()
            .enabled = false;
        assert!(
            match_profile(&list, "chrome.exe").is_none(),
            "disabled profile does not match"
        );
        list.push(SmartAppProfile {
            id: "custom-1".into(),
            kind: SmartAppKind::Game,
            process_names: vec!["mygame".into()],
            ..Default::default()
        });
        assert_eq!(
            match_profile(&list, "MyGame.exe").map(|p| p.id.as_str()),
            Some("custom-1")
        );
    }

    #[test]
    fn templates_stay_inside_frame_and_generic_center_is_free() {
        let frame = Rect::new(0, 0, 1920, 1032);
        for kind in [
            SmartAppKind::Browser,
            SmartAppKind::Ide,
            SmartAppKind::Design,
            SmartAppKind::MusicPlayer,
            SmartAppKind::Generic,
        ] {
            for r in template_regions(kind, frame, 1.25) {
                assert!(
                    r.rect.left >= frame.left && r.rect.right <= frame.right,
                    "{kind:?} {r:?}"
                );
            }
        }
        let center = Rect::from_xywh(828, 12, 264, 42);
        assert!(template_regions(SmartAppKind::Generic, frame, 1.0)
            .iter()
            .all(|r| !r.rect.intersects(&center)));
    }

    #[test]
    fn manual_regions_filter_by_process_and_map_to_frame() {
        let regions = vec![
            SmartProtectedRegion {
                id: "a".into(),
                x_start: 0.4,
                x_end: 0.6,
                height_dip: 40,
                ..Default::default()
            },
            SmartProtectedRegion {
                id: "b".into(),
                process_name: Some("figma.exe".into()),
                ..Default::default()
            },
            SmartProtectedRegion {
                id: "c".into(),
                enabled: false,
                ..Default::default()
            },
        ];
        let frame = Rect::new(0, 0, 2000, 1000);
        let chrome = manual_regions(&regions, "chrome.exe", frame, 1.5);
        assert_eq!(chrome.len(), 1);
        assert_eq!(chrome[0].rect, Rect::new(800, 0, 1200, 60));
        assert_eq!(manual_regions(&regions, "Figma.exe", frame, 1.0).len(), 2);
    }

    #[test]
    fn manual_region_with_out_of_range_values_is_clamped() {
        let regions = vec![SmartProtectedRegion {
            id: "x".into(),
            x_start: 1.7,
            x_end: -3.0,
            height_dip: u32::MAX,
            ..Default::default()
        }];
        let frame = Rect::new(-1920, 0, 0, 1080);
        let out = manual_regions(&regions, "app.exe", frame, 2.0);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].rect, Rect::new(-1920, 0, 0, 800));
    }

    #[test]
    fn uia_skips_huge_elements() {
        let frame = Rect::new(0, 0, 1920, 1040);
        assert!(uia_region(
            UiaControl::Button,
            Rect::from_xywh(10, 4, 32, 28),
            frame,
            1.0
        )
        .is_some());
        assert!(uia_region(UiaControl::Button, Rect::new(0, 80, 1920, 1040), frame, 1.0).is_none());
    }
}
