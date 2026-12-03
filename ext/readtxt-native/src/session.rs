//! Crash-safe atomic session manifest & per-tab dirty backup storage.
//! Stores lightweight metadata in `session.json` and writes unsaved text buffers
//! individually under `backups/<tab_id>.txt` via `.tmp` + `rename`.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use nsh_core::prelude::*;
use serde::{Deserialize, Serialize};

/// Current on-disk session manifest schema version.
const SESSION_SCHEMA_VERSION: u32 = 1;

/// Per-tab payload exchanged between TSX and Rust `SessionStore`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsObject)]
pub struct SessionTabPayload {
    pub id: String,
    pub title: String,
    pub path: Option<String>,
    pub ext: String,
    pub kind: String,
    pub editor_language: Option<String>,
    pub badge: String,
    pub format_label: String,
    pub view_mode: String,
    pub encoding: String,
    pub line_ending: String,
    pub indent: String,
    pub soft_wrap_override: Option<bool>,
    pub cursor_line: u32,
    pub cursor_col: u32,
    pub large_top_line: u32,
    pub dirty: bool,
    pub backup_file: Option<String>,
    /// Unsaved editor buffer text; stored in `backups/<tab_id>.txt`, never embedded in `session.json`.
    #[serde(skip)]
    pub backup_content: Option<String>,
}

/// Complete session snapshot persisted across restarts and Hot Exit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsObject)]
pub struct SessionPayload {
    pub version: u32,
    pub active_tab_id: Option<String>,
    pub next_untitled_seq: u32,
    pub tabs: Vec<SessionTabPayload>,
}

/// Native crash-safe session store exported to TSX.
#[module]
pub struct SessionStore;

#[module]
impl SessionStore {
    /// Atomically writes `session.json` and dirty/draft backup files, cleaning up stale backups.
    pub fn save_session(
        payload: SessionPayload,
        dir_override: Option<String>,
    ) -> Result<(), String> {
        let root = resolve_session_dir(dir_override.as_deref());
        save_session_to_dir(&root, payload)
    }

    /// Loads `session.json` and restores per-tab backup text from `backups/`. Returns `null` if absent.
    pub fn load_session(dir_override: Option<String>) -> Option<SessionPayload> {
        let root = resolve_session_dir(dir_override.as_deref());
        load_session_from_dir(&root).ok().flatten()
    }

    /// Removes `session.json` and all files under `backups/`.
    pub fn clear_session(dir_override: Option<String>) -> Result<(), String> {
        let root = resolve_session_dir(dir_override.as_deref());
        clear_session_dir(&root)
    }
}

pub fn default_session_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
            return PathBuf::from(local_app_data).join("readtxt").join("session");
        }
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            return PathBuf::from(profile)
                .join("AppData")
                .join("Local")
                .join("readtxt")
                .join("session");
        }
    }
    #[cfg(not(windows))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME") {
            return PathBuf::from(xdg).join("readtxt").join("session");
        }
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("readtxt")
                .join("session");
        }
    }
    std::env::temp_dir().join("readtxt").join("session")
}

fn resolve_session_dir(dir_override: Option<&str>) -> PathBuf {
    match dir_override.map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom) => PathBuf::from(custom),
        None => default_session_dir(),
    }
}

fn sanitize_tab_id(id: &str) -> String {
    let clean: String = id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    if clean.is_empty() {
        "tab".to_owned()
    } else {
        clean
    }
}

fn is_safe_backup_filename(name: &str) -> bool {
    !name.is_empty()
        && !name.contains("..")
        && !name.contains('/')
        && !name.contains('\\')
        && !name.starts_with('.')
}

fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建会话目录失败: {e}"))?;
    }
    let tmp_name = format!(
        "{}.tmp.{}",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("session"),
        std::process::id()
    );
    let tmp_path = target.with_file_name(tmp_name);
    fs::write(&tmp_path, bytes).map_err(|e| format!("写入临时会话文件失败: {e}"))?;
    if let Err(err) = fs::rename(&tmp_path, target) {
        // Fallback if target is temporarily locked on Windows before retry/overwrite.
        let _ = fs::remove_file(target);
        if let Err(err2) = fs::rename(&tmp_path, target) {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("原子替换会话文件失败: {err}; {err2}"));
        }
    }
    Ok(())
}

pub fn save_session_to_dir(root: &Path, mut payload: SessionPayload) -> Result<(), String> {
    let backups_dir = root.join("backups");
    fs::create_dir_all(&backups_dir).map_err(|e| format!("创建备份目录失败: {e}"))?;

    let mut active_backup_files: HashSet<String> = HashSet::new();

    for tab in &mut payload.tabs {
        let should_backup = tab.dirty
            || (tab.path.is_none()
                && tab
                    .backup_content
                    .as_deref()
                    .is_some_and(|s| !s.is_empty()));

        if should_backup {
            if let Some(content) = tab.backup_content.as_deref() {
                let filename = format!("{}.txt", sanitize_tab_id(&tab.id));
                let backup_path = backups_dir.join(&filename);
                atomic_write(&backup_path, content.as_bytes())?;
                tab.backup_file = Some(filename.clone());
                active_backup_files.insert(filename);
                continue;
            }
        }
        tab.backup_file = None;
    }

    payload.version = SESSION_SCHEMA_VERSION;
    let json = serde_json::to_vec_pretty(&payload)
        .map_err(|e| format!("序列化会话清单失败: {e}"))?;
    atomic_write(&root.join("session.json"), &json)?;

    // Prune orphan backups and any stale `.tmp` artifacts.
    if let Ok(entries) = fs::read_dir(&backups_dir) {
        for entry in entries.flatten() {
            let file_name = entry.file_name();
            let name = file_name.to_string_lossy();
            if !active_backup_files.contains(name.as_ref()) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }

    Ok(())
}

pub fn load_session_from_dir(root: &Path) -> Result<Option<SessionPayload>, String> {
    let manifest_path = root.join("session.json");
    if !manifest_path.is_file() {
        return Ok(None);
    }

    let raw = fs::read(&manifest_path).map_err(|e| format!("读取会话清单失败: {e}"))?;
    let mut payload: SessionPayload = match serde_json::from_slice(&raw) {
        Ok(parsed) => parsed,
        Err(_) => return Ok(None),
    };

    let backups_dir = root.join("backups");
    for tab in &mut payload.tabs {
        if let Some(ref rel) = tab.backup_file {
            if is_safe_backup_filename(rel) {
                let path = backups_dir.join(rel);
                if let Ok(text) = fs::read_to_string(&path) {
                    tab.backup_content = Some(text);
                }
            }
        }
    }

    Ok(Some(payload))
}

pub fn clear_session_dir(root: &Path) -> Result<(), String> {
    let manifest_path = root.join("session.json");
    if manifest_path.exists() {
        fs::remove_file(&manifest_path).map_err(|e| format!("清理会话清单失败: {e}"))?;
    }
    let backups_dir = root.join("backups");
    if backups_dir.exists() {
        fs::remove_dir_all(&backups_dir).map_err(|e| format!("清理备份目录失败: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_tab(id: &str, path: Option<&str>, dirty: bool, text: Option<&str>) -> SessionTabPayload {
        SessionTabPayload {
            id: id.to_owned(),
            title: path
                .and_then(|p| p.rsplit(['/', '\\']).next())
                .unwrap_or("Untitled-1")
                .to_owned(),
            path: path.map(str::to_owned),
            ext: "txt".to_owned(),
            kind: "text".to_owned(),
            editor_language: None,
            badge: "txt".to_owned(),
            format_label: "Plain Text".to_owned(),
            view_mode: "edit".to_owned(),
            encoding: "UTF-8".to_owned(),
            line_ending: "LF".to_owned(),
            indent: "2 Spaces".to_owned(),
            soft_wrap_override: None,
            cursor_line: 3,
            cursor_col: 7,
            large_top_line: 0,
            dirty,
            backup_file: None,
            backup_content: text.map(str::to_owned),
        }
    }

    #[test]
    fn saves_only_dirty_and_draft_backups_restores_atomically_and_prunes_orphans() {
        let dir = std::env::temp_dir().join(format!("readtxt_session_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);

        let payload = SessionPayload {
            version: 1,
            active_tab_id: Some("tab-2".to_owned()),
            next_untitled_seq: 4,
            tabs: vec![
                sample_tab("tab-1", Some(r"e:\docs\clean.txt"), false, Some("should not write backup")),
                sample_tab("tab-2", Some(r"e:\docs\edited.txt"), true, Some("unsaved disk edit")),
                sample_tab("tab-3", None, true, Some("draft untitled body")),
            ],
        };

        save_session_to_dir(&dir, payload).expect("save session");

        // Clean disk tab must NOT create a backup file; dirty/draft tabs MUST.
        assert!(!dir.join("backups").join("tab-1.txt").exists());
        assert!(dir.join("backups").join("tab-2.txt").is_file());
        assert!(dir.join("backups").join("tab-3.txt").is_file());

        // `session.json` must not embed raw buffer content.
        let manifest_raw = fs::read_to_string(dir.join("session.json")).expect("read manifest");
        assert!(!manifest_raw.contains("unsaved disk edit"));
        assert!(!manifest_raw.contains("draft untitled body"));

        let loaded = load_session_from_dir(&dir)
            .expect("load ok")
            .expect("session present");
        assert_eq!(loaded.active_tab_id.as_deref(), Some("tab-2"));
        assert_eq!(loaded.next_untitled_seq, 4);
        assert_eq!(loaded.tabs.len(), 3);
        assert_eq!(loaded.tabs[0].backup_file, None);
        assert_eq!(loaded.tabs[0].backup_content, None);
        assert_eq!(loaded.tabs[1].backup_content.as_deref(), Some("unsaved disk edit"));
        assert_eq!(loaded.tabs[2].backup_content.as_deref(), Some("draft untitled body"));

        // Mark tab-2 clean and close tab-3 -> both orphan backups must be pruned automatically.
        let next_payload = SessionPayload {
            version: 1,
            active_tab_id: Some("tab-2".to_owned()),
            next_untitled_seq: 4,
            tabs: vec![
                sample_tab("tab-1", Some(r"e:\docs\clean.txt"), false, None),
                sample_tab("tab-2", Some(r"e:\docs\edited.txt"), false, Some("clean now")),
            ],
        };
        save_session_to_dir(&dir, next_payload).expect("save pruned session");
        assert!(!dir.join("backups").join("tab-2.txt").exists());
        assert!(!dir.join("backups").join("tab-3.txt").exists());

        clear_session_dir(&dir).expect("clear session");
        assert!(load_session_from_dir(&dir).expect("load empty").is_none());
        let _ = fs::remove_dir_all(&dir);
    }
}
