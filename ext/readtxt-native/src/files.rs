//! Startup argument & file URI normalization helpers for `readtxt`.

use std::path::{Path, PathBuf};

use nsh_core::prelude::*;
use url::Url;

/// Native path and CLI argument helpers exported to TSX.
#[module]
pub struct FileUtils;

#[module]
impl FileUtils {
    /// Returns file paths passed on the current process command line (excluding flags).
    pub fn startup_paths() -> Vec<String> {
        let cwd = std::env::current_dir()
            .ok()
            .map(|p| p.to_string_lossy().into_owned());
        let raw_args: Vec<String> = std::env::args().skip(1).collect();
        resolve_path_list(&raw_args, cwd.as_deref())
    }

    /// Resolves raw CLI arguments or `file://` URIs against `cwd` into normalized local paths.
    pub fn resolve_paths(paths: Vec<String>, cwd: Option<String>) -> Vec<String> {
        resolve_path_list(&paths, cwd.as_deref())
    }
}

/// Normalizes CLI arguments or `file://` URIs, skipping flags like `--dev`.
pub fn resolve_path_list(inputs: &[String], cwd: Option<&str>) -> Vec<String> {
    let base_dir = cwd
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::current_dir().ok());

    let mut out = Vec::new();
    for raw in inputs {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        let resolved = if trimmed.starts_with("file://") {
            Url::parse(trimmed)
                .ok()
                .and_then(|u| u.to_file_path().ok())
                .map(|p| clean_path(&p))
                .unwrap_or_else(|| trimmed.to_owned())
        } else {
            let candidate = Path::new(trimmed);
            if candidate.is_absolute() {
                clean_path(candidate)
            } else if let Some(ref dir) = base_dir {
                clean_path(&dir.join(candidate))
            } else {
                trimmed.to_owned()
            }
        };

        if !out.iter().any(|existing: &String| existing.eq_ignore_ascii_case(&resolved)) {
            out.push(resolved);
        }
    }
    out
}

fn clean_path(path: &Path) -> String {
    match std::fs::canonicalize(path) {
        Ok(canon) => strip_verbatim_prefix(&canon.to_string_lossy()),
        Err(_) => strip_verbatim_prefix(&path.to_string_lossy()),
    }
}

fn strip_verbatim_prefix(path: &str) -> String {
    #[cfg(windows)]
    {
        if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{rest}");
        }
        if let Some(rest) = path.strip_prefix(r"\\?\") {
            return rest.to_owned();
        }
    }
    path.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_path_list_skips_flags_and_deduplicates() {
        let inputs = vec![
            "--dev".to_owned(),
            "DESIGN.md".to_owned(),
            r"e:\readtxt\DESIGN.md".to_owned(),
            "-v".to_owned(),
        ];
        let resolved = resolve_path_list(&inputs, Some(r"e:\readtxt"));
        assert_eq!(resolved.len(), 1);
        assert!(resolved[0].to_ascii_lowercase().ends_with("design.md"));
    }

    #[test]
    fn resolve_path_list_parses_file_uri() {
        let inputs = vec!["file:///e:/readtxt/DESIGN.md".to_owned()];
        let resolved = resolve_path_list(&inputs, None);
        assert_eq!(resolved.len(), 1);
        assert!(!resolved[0].starts_with("file://"));
        assert!(resolved[0].to_ascii_lowercase().ends_with("design.md"));
    }
}
