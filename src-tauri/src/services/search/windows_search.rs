use crate::models::search::IndexedPathEntry;

/// Checks if the Windows Search (`WSearch`) service is installed and currently running.
#[cfg(target_os = "windows")]
pub fn is_windows_search_running() -> bool {
    imp::is_windows_search_running()
}

#[cfg(not(target_os = "windows"))]
pub fn is_windows_search_running() -> bool {
    false
}

/// Queries the Windows Search `SystemIndex` via `Search.CollatorDSO` (`ADODB.Connection` COM) when available.
/// Returns an empty vector gracefully when Windows Search is stopped, unavailable, or restricted.
#[cfg(target_os = "windows")]
pub fn query_windows_search_index(query: &str, limit: usize) -> Vec<IndexedPathEntry> {
    imp::query_windows_search_index(query, limit)
}

#[cfg(not(target_os = "windows"))]
pub fn query_windows_search_index(_query: &str, _limit: usize) -> Vec<IndexedPathEntry> {
    Vec::new()
}

/// Escapes SQL LIKE wildcards and quotes cleanly before building a SystemIndex query.
pub fn escape_search_sql_literal(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '\'' => out.push_str("''"),
            '%' | '_' | '[' => {}
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out.trim().to_string()
}

#[cfg(target_os = "windows")]
mod imp {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use std::time::UNIX_EPOCH;

    use windows::core::{w, BSTR, GUID, PCWSTR};
    use windows::Win32::System::Com::{
        CLSIDFromProgID, CoCreateInstance, CoInitializeEx, CoUninitialize, IDispatch,
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, DISPATCH_METHOD, DISPATCH_PROPERTYGET,
        DISPPARAMS,
    };
    use windows::Win32::System::Services::{
        CloseServiceHandle, OpenSCManagerW, OpenServiceW, QueryServiceStatus, SC_MANAGER_CONNECT,
        SERVICE_QUERY_STATUS, SERVICE_RUNNING, SERVICE_STATUS,
    };
    use windows::Win32::System::Variant::{VariantClear, VARIANT, VT_BOOL, VT_BSTR, VT_DISPATCH};

    use super::escape_search_sql_literal;
    use crate::models::search::IndexedPathEntry;

    struct CoGuard(bool);
    impl Drop for CoGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    struct OwnedVariant(VARIANT);
    impl Drop for OwnedVariant {
        fn drop(&mut self) {
            unsafe {
                let _ = VariantClear(&mut self.0);
            }
        }
    }

    pub fn is_windows_search_running() -> bool {
        unsafe {
            let Ok(scm) = OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT) else {
                return false;
            };
            let running = match OpenServiceW(scm, w!("WSearch"), SERVICE_QUERY_STATUS) {
                Ok(svc) => {
                    let mut status = SERVICE_STATUS::default();
                    let ok = QueryServiceStatus(svc, &mut status).is_ok()
                        && status.dwCurrentState == SERVICE_RUNNING;
                    let _ = CloseServiceHandle(svc);
                    ok
                }
                Err(_) => false,
            };
            let _ = CloseServiceHandle(scm);
            running
        }
    }

    pub fn query_windows_search_index(query: &str, limit: usize) -> Vec<IndexedPathEntry> {
        let escaped = escape_search_sql_literal(query);
        if escaped.len() < 2 || limit == 0 || !is_windows_search_running() {
            return Vec::new();
        }
        query_adodb_system_index(&escaped, limit.min(24)).unwrap_or_default()
    }

    unsafe fn get_dispid(disp: &IDispatch, name: &str) -> Option<i32> {
        let wname: Vec<u16> = OsStr::new(name).encode_wide().chain(Some(0)).collect();
        let ptr = PCWSTR(wname.as_ptr());
        let mut dispid = -1i32;
        disp.GetIDsOfNames(&GUID::zeroed(), &ptr, 1, 0x0409, &mut dispid)
            .ok()?;
        Some(dispid)
    }

    fn bstr_variant(s: &str) -> VARIANT {
        VARIANT::from(BSTR::from(s))
    }

    fn i32_variant(n: i32) -> VARIANT {
        VARIANT::from(n)
    }

    unsafe fn dispatch_call(
        disp: &IDispatch,
        name: &str,
        flags: u16,
        args_forward: &mut [VARIANT],
    ) -> Option<OwnedVariant> {
        let dispid = get_dispid(disp, name)?;
        // IDispatch expects rgvarg in reverse argument order.
        args_forward.reverse();
        let dp = DISPPARAMS {
            rgvarg: if args_forward.is_empty() {
                std::ptr::null_mut()
            } else {
                args_forward.as_mut_ptr()
            },
            cArgs: args_forward.len() as u32,
            ..Default::default()
        };
        let mut result = VARIANT::default();
        disp.Invoke(
            dispid,
            &GUID::zeroed(),
            0x0409,
            windows::Win32::System::Com::DISPATCH_FLAGS(flags),
            &dp,
            Some(&mut result),
            None,
            None,
        )
        .ok()?;
        Some(OwnedVariant(result))
    }

    unsafe fn variant_as_dispatch(v: &VARIANT) -> Option<IDispatch> {
        if v.Anonymous.Anonymous.vt != VT_DISPATCH {
            return None;
        }
        v.Anonymous.Anonymous.Anonymous.pdispVal.as_ref().cloned()
    }

    unsafe fn variant_as_bool(v: &VARIANT) -> Option<bool> {
        if v.Anonymous.Anonymous.vt == VT_BOOL {
            return Some(v.Anonymous.Anonymous.Anonymous.boolVal.as_bool());
        }
        None
    }

    unsafe fn variant_as_string(v: &VARIANT) -> Option<String> {
        if v.Anonymous.Anonymous.vt != VT_BSTR {
            return None;
        }
        let bstr = &*v.Anonymous.Anonymous.Anonymous.bstrVal;
        if bstr.is_empty() {
            return None;
        }
        Some(bstr.to_string())
    }

    fn query_adodb_system_index(escaped: &str, top_n: usize) -> Option<Vec<IndexedPathEntry>> {
        unsafe {
            let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let _guard = CoGuard(hr.is_ok());

            let prog_id: Vec<u16> = OsStr::new("ADODB.Connection")
                .encode_wide()
                .chain(Some(0))
                .collect();
            let clsid = CLSIDFromProgID(PCWSTR(prog_id.as_ptr())).ok()?;
            let conn: IDispatch = CoCreateInstance(&clsid, None, CLSCTX_INPROC_SERVER).ok()?;

            let mut conn_str = OwnedVariant(bstr_variant(
                "Provider=Search.CollatorDSO;Extended Properties='Application=Windows';",
            ));
            let _ = dispatch_call(
                &conn,
                "Open",
                DISPATCH_METHOD.0,
                std::slice::from_mut(&mut conn_str.0),
            )?;

            let sql = format!(
                "SELECT TOP {top_n} System.ItemPathDisplay FROM SystemIndex WHERE System.FileName LIKE '%{escaped}%'"
            );
            let mut sql_var = OwnedVariant(bstr_variant(&sql));
            let rs_var = dispatch_call(
                &conn,
                "Execute",
                DISPATCH_METHOD.0,
                std::slice::from_mut(&mut sql_var.0),
            )?;
            let Some(rs) = variant_as_dispatch(&rs_var.0) else {
                let _ = dispatch_call(&conn, "Close", DISPATCH_METHOD.0, &mut []);
                return None;
            };

            let mut entries = Vec::new();
            while entries.len() < top_n {
                let Some(eof_var) = dispatch_call(&rs, "EOF", DISPATCH_PROPERTYGET.0, &mut [])
                else {
                    break;
                };
                if variant_as_bool(&eof_var.0).unwrap_or(true) {
                    break;
                }

                if let Some(fields_var) =
                    dispatch_call(&rs, "Fields", DISPATCH_PROPERTYGET.0, &mut [])
                {
                    if let Some(fields) = variant_as_dispatch(&fields_var.0) {
                        let mut idx0 = OwnedVariant(i32_variant(0));
                        if let Some(item_var) = dispatch_call(
                            &fields,
                            "Item",
                            DISPATCH_PROPERTYGET.0,
                            std::slice::from_mut(&mut idx0.0),
                        ) {
                            if let Some(field0) = variant_as_dispatch(&item_var.0) {
                                if let Some(val_var) =
                                    dispatch_call(&field0, "Value", DISPATCH_PROPERTYGET.0, &mut [])
                                {
                                    if let Some(path_str) = variant_as_string(&val_var.0) {
                                        let p = Path::new(&path_str);
                                        if p.exists() {
                                            let name_opt = p
                                                .file_name()
                                                .and_then(|s| s.to_str())
                                                .map(str::to_string);
                                            if let Some(name) = name_opt {
                                                let meta = std::fs::metadata(p).ok();
                                                let is_dir = meta
                                                    .as_ref()
                                                    .map(|m| m.is_dir())
                                                    .unwrap_or_else(|| p.is_dir());
                                                let size_bytes = if is_dir {
                                                    0
                                                } else {
                                                    meta.as_ref().map(|m| m.len()).unwrap_or(0)
                                                };
                                                let modified_ts = meta
                                                    .as_ref()
                                                    .and_then(|m| m.modified().ok())
                                                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                                                    .map(|d| d.as_secs() as i64)
                                                    .unwrap_or(0);
                                                let extension = if is_dir {
                                                    None
                                                } else {
                                                    p.extension()
                                                        .and_then(|e| e.to_str())
                                                        .map(|e| e.to_ascii_lowercase())
                                                };
                                                entries.push(IndexedPathEntry {
                                                    path: path_str,
                                                    name,
                                                    is_dir,
                                                    root_path: "windows_search".to_string(),
                                                    extension,
                                                    size_bytes,
                                                    modified_ts,
                                                });
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if dispatch_call(&rs, "MoveNext", DISPATCH_METHOD.0, &mut []).is_none() {
                    break;
                }
            }

            let _ = dispatch_call(&rs, "Close", DISPATCH_METHOD.0, &mut []);
            let _ = dispatch_call(&conn, "Close", DISPATCH_METHOD.0, &mut []);
            Some(entries)
        }
    }
}
