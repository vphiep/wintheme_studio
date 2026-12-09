//! Selective UI Automation probe for Smart Island.
//!
//! Never a full-tree traversal: starting at the foreground window it only expands elements whose
//! bounds intersect the island's candidate band, fetches each level with one cached
//! `FindAllBuildCache` call (bounds, control type, off-screen), stops at interactive controls,
//! and gives up at a node/expansion budget or deadline. UIA transaction timeouts keep a hung app
//! from blocking the worker. Must run on a COM (MTA) thread; the probe is not `Send`.

use std::time::Duration;

use crate::services::smart_island::geometry::Rect;
use crate::services::smart_island::profiles::UiaControl;

#[derive(Debug, Clone, Copy)]
pub struct ProbeBudget {
    pub max_depth: u32,
    pub max_nodes: u32,
    pub max_expansions: u32,
    pub deadline: Duration,
}

impl Default for ProbeBudget {
    fn default() -> Self {
        Self {
            max_depth: 14,
            max_nodes: 600,
            max_expansions: 80,
            deadline: Duration::from_millis(140),
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct ProbeResult {
    pub elements: Vec<(UiaControl, Rect)>,
    pub nodes: u32,
    pub expansions: u32,
    pub elapsed_ms: u32,
    /// Budget or deadline hit before the band was fully explored.
    pub truncated: bool,
    /// The window could be reached at all.
    pub ok: bool,
}

#[cfg(target_os = "windows")]
mod imp {
    use std::collections::VecDeque;
    use std::time::Instant;

    use windows::core::Interface;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    };
    use windows::Win32::UI::Accessibility::*;

    use super::{ProbeBudget, ProbeResult};
    use crate::services::smart_island::geometry::Rect;
    use crate::services::smart_island::profiles::UiaControl;

    /// Balances a successful `CoInitializeEx`. Declared last in [`UiaProbe`], so it drops after
    /// every UIA interface has been released.
    struct ComApartment;

    impl Drop for ComApartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() };
        }
    }

    pub struct UiaProbe {
        automation: IUIAutomation,
        cache: IUIAutomationCacheRequest,
        condition: IUIAutomationCondition,
        _com: Option<ComApartment>,
    }

    fn classify(ct: UIA_CONTROLTYPE_ID) -> Option<UiaControl> {
        Some(match ct {
            x if x == UIA_EditControlTypeId || x == UIA_ComboBoxControlTypeId => {
                UiaControl::TextField
            }
            x if x == UIA_ButtonControlTypeId || x == UIA_SplitButtonControlTypeId => {
                UiaControl::Button
            }
            x if x == UIA_MenuItemControlTypeId => UiaControl::MenuItem,
            x if x == UIA_TabItemControlTypeId => UiaControl::Tab,
            x if x == UIA_HyperlinkControlTypeId => UiaControl::Link,
            x if x == UIA_CheckBoxControlTypeId || x == UIA_RadioButtonControlTypeId => {
                UiaControl::Toggle
            }
            x if x == UIA_SliderControlTypeId || x == UIA_SpinnerControlTypeId => {
                UiaControl::Slider
            }
            x if x == UIA_ListItemControlTypeId => UiaControl::ListItem,
            _ => return None,
        })
    }

    /// Leaves that are never worth expanding.
    fn is_dead_end(ct: UIA_CONTROLTYPE_ID) -> bool {
        ct == UIA_TextControlTypeId
            || ct == UIA_ImageControlTypeId
            || ct == UIA_ScrollBarControlTypeId
            || ct == UIA_ThumbControlTypeId
            || ct == UIA_StatusBarControlTypeId
            || ct == UIA_ToolTipControlTypeId
            || ct == UIA_SeparatorControlTypeId
            || ct == UIA_ProgressBarControlTypeId
    }

    impl UiaProbe {
        /// Initialises COM (MTA) on the calling thread and creates the UIA client.
        pub fn new() -> Option<Self> {
            unsafe {
                // S_OK / S_FALSE both need a matching CoUninitialize; RPC_E_CHANGED_MODE does not.
                // On any early return below the guard drops (after the interfaces created so far).
                let com = CoInitializeEx(None, COINIT_MULTITHREADED)
                    .is_ok()
                    .then_some(ComApartment);
                let automation: IUIAutomation =
                    CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)
                        .or_else(|_| CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER))
                        .ok()?;
                if let Ok(a2) = automation.cast::<IUIAutomation2>() {
                    let _ = a2.SetConnectionTimeout(600);
                    let _ = a2.SetTransactionTimeout(250);
                }
                let cache = automation.CreateCacheRequest().ok()?;
                cache.AddProperty(UIA_BoundingRectanglePropertyId).ok()?;
                cache.AddProperty(UIA_ControlTypePropertyId).ok()?;
                cache.AddProperty(UIA_IsOffscreenPropertyId).ok()?;
                let condition = automation.ControlViewCondition().ok()?;
                Some(Self {
                    automation,
                    cache,
                    condition,
                    _com: com,
                })
            }
        }

        pub fn probe(&self, hwnd: isize, band: Rect, budget: ProbeBudget) -> ProbeResult {
            let started = Instant::now();
            let mut out = ProbeResult::default();
            let root = unsafe {
                self.automation
                    .ElementFromHandleBuildCache(HWND(hwnd as *mut std::ffi::c_void), &self.cache)
            };
            let Ok(root) = root else {
                out.elapsed_ms = started.elapsed().as_millis() as u32;
                return out;
            };
            out.ok = true;
            let mut queue: VecDeque<(IUIAutomationElement, u32)> = VecDeque::new();
            queue.push_back((root, 0));
            while let Some((node, depth)) = queue.pop_front() {
                if out.expansions >= budget.max_expansions
                    || out.nodes >= budget.max_nodes
                    || started.elapsed() >= budget.deadline
                {
                    out.truncated = true;
                    break;
                }
                out.expansions += 1;
                let children = unsafe {
                    node.FindAllBuildCache(TreeScope_Children, &self.condition, &self.cache)
                };
                let Ok(children) = children else { continue };
                let len = unsafe { children.Length() }.unwrap_or(0);
                for i in 0..len {
                    out.nodes += 1;
                    let Ok(child) = (unsafe { children.GetElement(i) }) else {
                        continue;
                    };
                    let (Ok(r), Ok(ct)) = (unsafe { child.CachedBoundingRectangle() }, unsafe {
                        child.CachedControlType()
                    }) else {
                        continue;
                    };
                    if unsafe { child.CachedIsOffscreen() }
                        .map(|b| b.as_bool())
                        .unwrap_or(false)
                    {
                        continue;
                    }
                    let rect = Rect::new(r.left, r.top, r.right, r.bottom);
                    if rect.is_empty() || !rect.intersects(&band) {
                        continue;
                    }
                    if let Some(control) = classify(ct) {
                        out.elements.push((control, rect));
                        continue;
                    }
                    if !is_dead_end(ct) && depth + 1 < budget.max_depth {
                        queue.push_back((child, depth + 1));
                    }
                }
            }
            out.elapsed_ms = started.elapsed().as_millis() as u32;
            out
        }
    }
}

#[cfg(target_os = "windows")]
pub use imp::UiaProbe;

#[cfg(not(target_os = "windows"))]
pub struct UiaProbe;

#[cfg(not(target_os = "windows"))]
impl UiaProbe {
    pub fn new() -> Option<Self> {
        None
    }
    pub fn probe(&self, _hwnd: isize, _band: Rect, _budget: ProbeBudget) -> ProbeResult {
        ProbeResult::default()
    }
}
