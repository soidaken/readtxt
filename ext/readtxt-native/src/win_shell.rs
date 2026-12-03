//! Current-user (HKCU) Windows Explorer context menu ("Open with readtxt")
//! and text file association registration without requiring admin/UAC privileges.

use nsh_core::prelude::*;

const CONTEXT_EXTENSIONS: &[&str] = &[
    "txt", "md", "markdown", "log", "json", "jsonc", "toml", "yaml", "yml", "ini", "cfg", "conf",
    "csv", "tsv", "rs", "ts", "tsx", "js", "jsx", "py", "xml", "html", "css",
];

/// Windows Explorer HKCU shell integration helpers exported to TSX.
#[module]
pub struct WinShell;

#[module]
impl WinShell {
    /// Registers HKCU context menu (`用 readtxt 打开`) and OpenWith/Capabilities file associations.
    pub fn register_integration(exe_path: Option<String>) -> Result<String, String> {
        register_hkcu_impl(
            r"Software\Classes",
            r"Software\readtxt",
            r"Software\RegisteredApplications",
            exe_path.as_deref(),
            true,
        )
    }

    /// Removes HKCU context menu, Capabilities, and OpenWithProgids entries created by `readtxt`.
    pub fn unregister_integration() -> Result<String, String> {
        unregister_hkcu_impl(
            r"Software\Classes",
            r"Software\readtxt",
            r"Software\RegisteredApplications",
            true,
        )
    }

    /// Returns `true` if `HKCU\Software\Classes\*\shell\OpenWithReadtxt` is currently registered.
    pub fn is_registered() -> bool {
        is_registered_impl(r"Software\Classes")
    }
}

#[cfg(windows)]
fn resolve_exe_path(override_path: Option<&str>) -> Result<String, String> {
    if let Some(p) = override_path.map(str::trim).filter(|s| !s.is_empty()) {
        return Ok(p.to_owned());
    }
    std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| format!("无法获取可执行文件路径: {e}"))
}

#[cfg(windows)]
fn to_wide_null(s: &str) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    std::ffi::OsStr::new(s).encode_wide().chain(Some(0)).collect()
}

#[cfg(windows)]
fn write_hkcu_sz(subkey: &str, value_name: Option<&str>, data: &str) -> Result<(), String> {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ, RegCloseKey,
        RegCreateKeyExW, RegSetValueExW,
    };

    let wide_subkey = to_wide_null(subkey);
    let mut hkey: HKEY = std::ptr::null_mut();
    let status = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            wide_subkey.as_ptr(),
            0,
            std::ptr::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            std::ptr::null(),
            &mut hkey,
            std::ptr::null_mut(),
        )
    };
    if status != ERROR_SUCCESS {
        return Err(format!("写入注册表键失败 ({subkey}): {status}"));
    }

    let wide_name = value_name.map(to_wide_null);
    let wide_data = to_wide_null(data);
    let byte_len = (wide_data.len() * std::mem::size_of::<u16>()) as u32;
    let set_status = unsafe {
        RegSetValueExW(
            hkey,
            wide_name.as_ref().map_or(std::ptr::null(), |v| v.as_ptr()),
            0,
            REG_SZ,
            wide_data.as_ptr() as *const u8,
            byte_len,
        )
    };
    unsafe {
        RegCloseKey(hkey);
    }

    if set_status != ERROR_SUCCESS {
        return Err(format!("设置注册表值失败 ({subkey}): {set_status}"));
    }
    Ok(())
}

#[cfg(windows)]
fn delete_hkcu_tree(subkey: &str) {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, RegDeleteTreeW};
    let wide = to_wide_null(subkey);
    unsafe {
        RegDeleteTreeW(HKEY_CURRENT_USER, wide.as_ptr());
    }
}

#[cfg(windows)]
fn hkcu_key_exists(subkey: &str) -> bool {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_READ, RegCloseKey, RegOpenKeyExW,
    };
    let wide = to_wide_null(subkey);
    let mut hkey: HKEY = std::ptr::null_mut();
    let status = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, wide.as_ptr(), 0, KEY_READ, &mut hkey) };
    if status == ERROR_SUCCESS {
        unsafe {
            RegCloseKey(hkey);
        }
        true
    } else {
        false
    }
}

#[cfg(windows)]
fn notify_assoc_changed() {
    use windows_sys::Win32::UI::Shell::{SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify};
    unsafe {
        SHChangeNotify(
            SHCNE_ASSOCCHANGED as i32,
            SHCNF_IDLIST,
            std::ptr::null(),
            std::ptr::null(),
        );
    }
}

#[cfg(windows)]
fn register_hkcu_impl(
    classes_root: &str,
    app_root: &str,
    reg_apps_key: &str,
    exe_override: Option<&str>,
    notify_shell: bool,
) -> Result<String, String> {
    let exe = resolve_exe_path(exe_override)?;
    let open_cmd = format!("\"{exe}\" \"%1\"");
    let icon_val = format!("{exe},0");

    // 1. All-files right-click menu ("用 readtxt 打开")
    let shell_key = format!(r"{classes_root}\*\shell\OpenWithReadtxt");
    write_hkcu_sz(&shell_key, None, "用 readtxt 打开")?;
    write_hkcu_sz(&shell_key, Some("Icon"), &icon_val)?;
    write_hkcu_sz(&format!(r"{shell_key}\command"), None, &open_cmd)?;

    // 2. ProgID (`readtxt.Document`)
    let prog_id_key = format!(r"{classes_root}\readtxt.Document");
    write_hkcu_sz(&prog_id_key, None, "readtxt Text Document")?;
    write_hkcu_sz(&format!(r"{prog_id_key}\DefaultIcon"), None, &icon_val)?;
    write_hkcu_sz(&format!(r"{prog_id_key}\shell\open\command"), None, &open_cmd)?;

    // 3. Applications\readtxt.exe SupportedTypes + per-extension OpenWithProgids
    let app_key = format!(r"{classes_root}\Applications\readtxt.exe");
    write_hkcu_sz(&app_key, Some("FriendlyAppName"), "readtxt")?;
    write_hkcu_sz(&format!(r"{app_key}\DefaultIcon"), None, &icon_val)?;
    write_hkcu_sz(&format!(r"{app_key}\shell\open\command"), None, &open_cmd)?;
    let supported_key = format!(r"{app_key}\SupportedTypes");

    // 4. Windows Default Apps Capabilities + RegisteredApplications
    let cap_key = format!(r"{app_root}\Capabilities");
    write_hkcu_sz(&cap_key, Some("ApplicationName"), "readtxt")?;
    write_hkcu_sz(
        &cap_key,
        Some("ApplicationDescription"),
        "极简高速现代轻量文本与代码查看编辑器",
    )?;
    let assoc_key = format!(r"{cap_key}\FileAssociations");

    for ext in CONTEXT_EXTENSIONS {
        let dot_ext = format!(".{ext}");
        write_hkcu_sz(&supported_key, Some(&dot_ext), "")?;
        write_hkcu_sz(&assoc_key, Some(&dot_ext), "readtxt.Document")?;
        write_hkcu_sz(
            &format!(r"{classes_root}\{dot_ext}\OpenWithProgids"),
            Some("readtxt.Document"),
            "",
        )?;
    }

    write_hkcu_sz(reg_apps_key, Some("readtxt"), &cap_key)?;

    if notify_shell {
        notify_assoc_changed();
    }

    Ok("已注册 Windows 右键菜单“用 readtxt 打开”及 23 种文本文件关联".to_owned())
}

#[cfg(windows)]
fn delete_hkcu_value(subkey: &str, value_name: &str) {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE, RegCloseKey, RegDeleteValueW, RegOpenKeyExW,
    };
    let wide_key = to_wide_null(subkey);
    let wide_val = to_wide_null(value_name);
    let mut hkey: HKEY = std::ptr::null_mut();
    if unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, wide_key.as_ptr(), 0, KEY_SET_VALUE, &mut hkey) }
        == ERROR_SUCCESS
    {
        unsafe {
            RegDeleteValueW(hkey, wide_val.as_ptr());
            RegCloseKey(hkey);
        }
    }
}

#[cfg(windows)]
fn unregister_hkcu_impl(
    classes_root: &str,
    app_root: &str,
    reg_apps_key: &str,
    notify_shell: bool,
) -> Result<String, String> {
    delete_hkcu_tree(&format!(r"{classes_root}\*\shell\OpenWithReadtxt"));
    delete_hkcu_tree(&format!(r"{classes_root}\readtxt.Document"));
    delete_hkcu_tree(&format!(r"{classes_root}\Applications\readtxt.exe"));
    delete_hkcu_tree(app_root);
    delete_hkcu_value(reg_apps_key, "readtxt");

    for ext in CONTEXT_EXTENSIONS {
        delete_hkcu_value(
            &format!(r"{classes_root}\.{ext}\OpenWithProgids"),
            "readtxt.Document",
        );
    }

    if notify_shell {
        notify_assoc_changed();
    }

    Ok("已移除 readtxt 右键菜单与文件关联".to_owned())
}

#[cfg(windows)]
fn is_registered_impl(classes_root: &str) -> bool {
    hkcu_key_exists(&format!(r"{classes_root}\*\shell\OpenWithReadtxt\command"))
}

#[cfg(not(windows))]
fn register_hkcu_impl(
    _classes_root: &str,
    _app_root: &str,
    _reg_apps_key: &str,
    _exe_override: Option<&str>,
    _notify_shell: bool,
) -> Result<String, String> {
    Err("仅支持在 Windows 平台注册资源管理器右键菜单".to_owned())
}

#[cfg(not(windows))]
fn unregister_hkcu_impl(
    _classes_root: &str,
    _app_root: &str,
    _reg_apps_key: &str,
    _notify_shell: bool,
) -> Result<String, String> {
    Err("仅支持在 Windows 平台移除右键菜单".to_owned())
}

#[cfg(not(windows))]
fn is_registered_impl(_classes_root: &str) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn hkcu_shell_register_and_unregister_roundtrip_on_isolated_subkey() {
        let base = format!(r"Software\readtxt_unit_test_{}", std::process::id());
        let classes_root = format!(r"{base}\Classes");
        let app_root = format!(r"{base}\App");
        let reg_apps = format!(r"{base}\RegisteredApplications");
        assert!(!is_registered_impl(&classes_root));

        register_hkcu_impl(
            &classes_root,
            &app_root,
            &reg_apps,
            Some(r"C:\Program Files\readtxt\readtxt.exe"),
            false,
        )
        .expect("register should succeed in HKCU");
        assert!(is_registered_impl(&classes_root));
        assert!(hkcu_key_exists(&format!(r"{app_root}\Capabilities\FileAssociations")));

        unregister_hkcu_impl(&classes_root, &app_root, &reg_apps, false)
            .expect("unregister should succeed");
        assert!(!is_registered_impl(&classes_root));

        delete_hkcu_tree(&base);
    }
}
