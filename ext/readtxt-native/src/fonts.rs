//! System font family enumeration for Windows registry font tables
//! with clean deduplication, `@` vertical-font filtering, and cross-platform defaults.

use std::collections::BTreeMap;

use nsh_core::prelude::*;

/// Curated fallback fonts returned on non-Windows platforms or when registry access is empty.
const DEFAULT_FONT_LIST: &[&str] = &[
    "Cascadia Mono",
    "Consolas",
    "Courier New",
    "Fira Code",
    "HarmonyOS Sans SC",
    "JetBrains Mono",
    "KaiTi",
    "LXGW WenKai",
    "Microsoft YaHei UI",
    "Segoe UI",
    "Segoe UI Variable",
    "SimHei",
    "SimSun",
    "Source Han Sans SC",
];

/// Native system font enumeration helpers exported to TSX.
#[module]
pub struct SystemFonts;

#[module]
impl SystemFonts {
    /// Returns a sorted, deduplicated list of installed font family names.
    pub fn list_families() -> Vec<String> {
        list_system_font_families()
    }
}

/// Normalizes a single Windows font registry entry name (e.g. `"Microsoft YaHei & Microsoft YaHei UI (TrueType)"`)
/// into zero or more clean base font family names.
pub fn extract_font_family_names(raw_value_name: &str) -> Vec<String> {
    let mut trimmed = raw_value_name.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    // Strip trailing type annotation like ` (TrueType)`, ` (OpenType)`, ` (All res)`.
    if trimmed.ends_with(')') {
        if let Some(open_idx) = trimmed.rfind(" (") {
            trimmed = trimmed[..open_idx].trim();
        }
    }

    let mut families = Vec::new();
    for part in trimmed.split('&') {
        let mut name = part.trim();
        // Skip Windows `@`-prefixed vertical writing duplicates (e.g. `@Microsoft YaHei UI`).
        if name.is_empty() || name.starts_with('@') {
            continue;
        }
        name = strip_style_suffixes(name);
        if !name.is_empty() && !name.starts_with('@') {
            families.push(name.to_owned());
        }
    }
    families
}

fn strip_style_suffixes(mut name: &str) -> &str {
    const SUFFIXES: &[&str] = &[
        " Bold Italic",
        " Bold Oblique",
        " SemiBold Italic",
        " Semibold Italic",
        " DemiBold Italic",
        " Medium Italic",
        " Light Italic",
        " ExtraLight Italic",
        " ExtraBold Italic",
        " Black Italic",
        " Regular",
        " Bold",
        " Italic",
        " Oblique",
        " SemiBold",
        " Semibold",
        " DemiBold",
        " Medium",
        " Light",
        " ExtraLight",
        " ExtraBold",
        " UltraLight",
        " UltraBold",
        " Heavy",
        " Thin",
        " Black",
        " Condensed",
        " Narrow",
    ];

    loop {
        let mut changed = false;
        for suffix in SUFFIXES {
            if let Some(prefix) = name.strip_suffix(suffix) {
                let candidate = prefix.trim_end();
                if !candidate.is_empty() {
                    name = candidate;
                    changed = true;
                    break;
                }
            }
        }
        if !changed {
            break;
        }
    }
    name
}

#[cfg(windows)]
fn collect_registry_fonts(root_is_hkcu: bool, map: &mut BTreeMap<String, String>) {
    use windows_sys::Win32::Foundation::{ERROR_MORE_DATA, ERROR_NO_MORE_ITEMS, ERROR_SUCCESS};
    use windows_sys::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, RegCloseKey, RegEnumValueW,
        RegOpenKeyExW,
    };

    let subkey: Vec<u16> = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts"
        .encode_utf16()
        .chain(Some(0))
        .collect();
    let root = if root_is_hkcu {
        HKEY_CURRENT_USER
    } else {
        HKEY_LOCAL_MACHINE
    };

    let mut hkey: HKEY = std::ptr::null_mut();
    let open_status = unsafe { RegOpenKeyExW(root, subkey.as_ptr(), 0, KEY_READ, &mut hkey) };
    if open_status != ERROR_SUCCESS {
        return;
    }

    let mut index = 0u32;
    let mut name_buf = vec![0u16; 512];
    loop {
        let mut name_len = name_buf.len() as u32;
        let status = unsafe {
            RegEnumValueW(
                hkey,
                index,
                name_buf.as_mut_ptr(),
                &mut name_len,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if status == ERROR_NO_MORE_ITEMS {
            break;
        }
        if status == ERROR_MORE_DATA {
            name_buf.resize(name_buf.len() * 2, 0);
            continue;
        }
        if status != ERROR_SUCCESS {
            break;
        }
        let raw_name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
        for family in extract_font_family_names(&raw_name) {
            let key = family.to_ascii_lowercase();
            map.entry(key).or_insert(family);
        }
        index += 1;
    }

    unsafe {
        RegCloseKey(hkey);
    }
}

pub fn list_system_font_families() -> Vec<String> {
    let mut map: BTreeMap<String, String> = BTreeMap::new();

    #[cfg(windows)]
    {
        collect_registry_fonts(false, &mut map);
        collect_registry_fonts(true, &mut map);
    }

    if map.is_empty() {
        for &name in DEFAULT_FONT_LIST {
            map.insert(name.to_ascii_lowercase(), name.to_owned());
        }
    }

    let mut out: Vec<String> = map.into_values().collect();
    out.sort_by_key(|a| a.to_ascii_lowercase());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_windows_registry_font_names_and_skips_vertical_at_fonts() {
        assert_eq!(
            extract_font_family_names("Cascadia Mono Bold (TrueType)"),
            vec!["Cascadia Mono"]
        );
        assert_eq!(
            extract_font_family_names("Microsoft YaHei & Microsoft YaHei UI (TrueType)"),
            vec!["Microsoft YaHei", "Microsoft YaHei UI"]
        );
        assert_eq!(
            extract_font_family_names("JetBrains Mono SemiBold Italic (OpenType)"),
            vec!["JetBrains Mono"]
        );
        assert!(extract_font_family_names("@Microsoft YaHei UI (TrueType)").is_empty());
        assert_eq!(
            extract_font_family_names("Segoe UI Variable (TrueType)"),
            vec!["Segoe UI Variable"]
        );
    }

    #[test]
    fn lists_non_empty_sorted_system_fonts() {
        let fonts = list_system_font_families();
        assert!(!fonts.is_empty());
        assert!(fonts.iter().all(|f| !f.starts_with('@')));
    }
}
