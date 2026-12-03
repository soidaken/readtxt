//! Native file loading, encoding sniffing (UTF-8 / UTF-16 BOM / GB18030 / Windows-1252),
//! CRLF/LF preservation, threshold routing, metadata statting, and OS file dialogs.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use encoding_rs::{Encoding, GB18030, UTF_8, UTF_16BE, UTF_16LE, WINDOWS_1252};
use nsh_core::element::{pick_paths, pick_save_path};
use nsh_core::file_dialog::{FileFilter, OpenDialog, SaveDialog};
use nsh_core::prelude::*;

/// `.log` threshold for streaming read-only mode (10 MB, DESIGN.md §3.2).
pub const LOG_LARGE_THRESHOLD_BYTES: u64 = 10 * 1024 * 1024;
/// General text threshold for streaming read-only mode (30 MB, DESIGN.md §3.2).
pub const TEXT_LARGE_THRESHOLD_BYTES: u64 = 30 * 1024 * 1024;
/// Maximum single physical line byte length allowed in the rich Editor without freezing text shaping.
pub const MAX_EDITOR_LINE_BYTES: usize = 8192;

/// Decoded document payload returned from Rust to TSX.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct LoadedDocument {
    /// Normalized absolute file path on disk.
    pub path: String,
    /// Document text with `\n` line endings (empty when `overThreshold` is `true`).
    pub content: String,
    /// Detected or requested canonical encoding name.
    pub encoding: String,
    /// Detected original line ending style (`CRLF` or `LF`).
    pub line_ending: String,
    /// Detected indentation label (`2 Spaces`, `4 Spaces`, or `Tab`).
    pub indent: String,
    /// File size on disk in bytes.
    pub size_bytes: f64,
    /// Last modification timestamp in milliseconds since Unix epoch.
    pub mtime_ms: f64,
    /// Whether the file exceeds the large-file threshold or single-line safety cap.
    pub over_threshold: bool,
    /// Why streaming mode was selected (`""`, `"size"`, or `"long_line"`).
    pub stream_reason: String,
}

/// Metadata returned after writing a document to disk.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct SavedDocument {
    /// Target file path written to disk.
    pub path: String,
    /// Resulting file size in bytes.
    pub size_bytes: f64,
    /// Updated modification timestamp in milliseconds since Unix epoch.
    pub mtime_ms: f64,
    /// Canonical encoding name used to encode bytes.
    pub encoding: String,
    /// Line ending style written (`CRLF` or `LF`).
    pub line_ending: String,
}

/// Non-locking filesystem stat entry for external file change polling.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct FileStatEntry {
    /// Path checked.
    pub path: String,
    /// Whether the file exists and metadata succeeded.
    pub exists: bool,
    /// File size in bytes.
    pub size_bytes: f64,
    /// Last modification timestamp in milliseconds since Unix epoch.
    pub mtime_ms: f64,
}

/// Native file I/O and encoding helpers exported to TSX.
#[module]
pub struct FileIo;

#[module]
impl FileIo {
    /// Opens the native multi-file picker dialog and returns selected local file paths.
    pub async fn pick_open_files() -> Vec<String> {
        let dialog = OpenDialog::files()
            .multiple(true)
            .title("打开文本文件")
            .filter(FileFilter::new(
                "文本与代码文件",
                [
                    "txt", "md", "markdown", "log", "json", "jsonc", "xml", "svg", "toml",
                    "yaml", "yml", "ini", "conf", "csv", "tsv", "rs", "ts", "tsx", "js", "jsx",
                    "py", "go", "c", "cpp", "h", "cs", "java", "sql", "sh", "ps1", "html", "css",
                ],
            ));
        let answer = pick_paths(dialog).await;
        match answer {
            Ok(Some(paths)) => paths
                .into_iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect(),
            Ok(None) | Err(_) => Vec::new(),
        }
    }

    /// Opens the native Save As dialog and returns the chosen path, or `null` if cancelled.
    pub async fn pick_save_file(
        suggested_name: Option<String>,
        directory: Option<String>,
    ) -> Option<String> {
        let mut dialog = SaveDialog::new().title("保存文件");
        if let Some(name) = suggested_name.filter(|s| !s.trim().is_empty()) {
            dialog = dialog.file_name(name);
        }
        if let Some(dir) = directory.filter(|s| !s.trim().is_empty()) {
            dialog = dialog.directory(PathBuf::from(dir));
        }
        match pick_save_path(dialog).await {
            Ok(Some(path)) => Some(path.to_string_lossy().into_owned()),
            _ => None,
        }
    }

    /// Reads a local file from disk (or only header metadata when exceeding the large-file threshold).
    pub fn read_document(
        path: String,
        preferred_encoding: Option<String>,
    ) -> Result<LoadedDocument, String> {
        read_document_from_disk(Path::new(&path), preferred_encoding.as_deref())
    }

    /// Writes `content` to `path` preserving `encoding` and `lineEnding` (`CRLF` or `LF`).
    pub fn save_document(
        path: String,
        content: String,
        encoding: String,
        line_ending: String,
    ) -> Result<SavedDocument, String> {
        write_document_to_disk(Path::new(&path), &content, &encoding, &line_ending)
    }

    /// Fast non-locking `fs::metadata` batch check for external file modifications.
    pub fn stat_files(paths: Vec<String>) -> Vec<FileStatEntry> {
        paths
            .into_iter()
            .map(|p| match std::fs::metadata(&p) {
                Ok(meta) => FileStatEntry {
                    path: p,
                    exists: true,
                    size_bytes: meta.len() as f64,
                    mtime_ms: metadata_mtime_ms(&meta),
                },
                Err(_) => FileStatEntry {
                    path: p,
                    exists: false,
                    size_bytes: 0.0,
                    mtime_ms: 0.0,
                },
            })
            .collect()
    }
}

pub fn metadata_mtime_ms(meta: &std::fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

/// Sniffs BOM / UTF-8 / GB18030 / Windows-1252 from a byte sample without decoding an entire huge file.
pub fn sniff_encoding_from_sample(sample: &[u8], forced_encoding: Option<&str>) -> &'static str {
    if let Some(requested) = forced_encoding {
        return canonical_encoding_name(requested);
    }

    if sample.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return "UTF-8 BOM";
    }
    if sample.starts_with(&[0xFF, 0xFE]) {
        return "UTF-16 LE";
    }
    if sample.starts_with(&[0xFE, 0xFF]) {
        return "UTF-16 BE";
    }

    let head = &sample[..sample.len().min(8192)];
    let head_maybe_utf8 = match std::str::from_utf8(head) {
        Ok(_) => true,
        Err(err) => err.error_len().is_none(),
    };
    if head_maybe_utf8 {
        return "UTF-8";
    }

    if GB18030
        .decode_without_bom_handling_and_without_replacement(head)
        .is_some()
    {
        return "GB18030";
    }

    let (_, gb_had_errors) = GB18030.decode_without_bom_handling(head);
    if !gb_had_errors || looks_like_cjk_multibyte(head) {
        return "GB18030";
    }

    "Windows-1252"
}

/// Decodes `bytes` into `(text, encoding_name)` using BOM / strict UTF-8 / GB18030 / Windows-1252 pipeline.
pub fn decode_bytes_with_sniff(
    bytes: &[u8],
    forced_encoding: Option<&str>,
) -> (String, &'static str) {
    if let Some(requested) = forced_encoding {
        let canonical = canonical_encoding_name(requested);
        return (decode_with_encoding(bytes, canonical), canonical);
    }

    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let (text, _, _) = UTF_8.decode(&bytes[3..]);
        return (text.into_owned(), "UTF-8 BOM");
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (text, _, _) = UTF_16LE.decode(&bytes[2..]);
        return (text.into_owned(), "UTF-16 LE");
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (text, _, _) = UTF_16BE.decode(&bytes[2..]);
        return (text.into_owned(), "UTF-16 BE");
    }

    let head = &bytes[..bytes.len().min(8192)];
    let head_maybe_utf8 = match std::str::from_utf8(head) {
        Ok(_) => true,
        Err(err) => err.error_len().is_none(),
    };
    if head_maybe_utf8 {
        if let Ok(text) = std::str::from_utf8(bytes) {
            return (text.to_owned(), "UTF-8");
        }
    }

    if let Some(decoded) = GB18030.decode_without_bom_handling_and_without_replacement(bytes) {
        return (decoded.into_owned(), "GB18030");
    }

    let (gb_text, gb_had_errors) = GB18030.decode_without_bom_handling(bytes);
    if !gb_had_errors || looks_like_cjk_multibyte(head) {
        return (gb_text.into_owned(), "GB18030");
    }

    let (win_text, _) = WINDOWS_1252.decode_without_bom_handling(bytes);
    (win_text.into_owned(), "Windows-1252")
}

fn looks_like_cjk_multibyte(sample: &[u8]) -> bool {
    let mut high_pairs = 0usize;
    let mut i = 0;
    while i + 1 < sample.len() {
        let b0 = sample[i];
        let b1 = sample[i + 1];
        if (0x81..=0xFE).contains(&b0) && ((0x40..=0x7E).contains(&b1) || (0x80..=0xFE).contains(&b1))
        {
            high_pairs += 1;
            i += 2;
        } else {
            i += 1;
        }
    }
    high_pairs >= 2
}

pub fn canonical_encoding_name(name: &str) -> &'static str {
    match name.trim().to_ascii_uppercase().as_str() {
        "UTF-8 BOM" | "UTF8 BOM" | "UTF-8-BOM" => "UTF-8 BOM",
        "UTF-16 LE" | "UTF-16LE" | "UTF16LE" => "UTF-16 LE",
        "UTF-16 BE" | "UTF-16BE" | "UTF16BE" => "UTF-16 BE",
        "GB18030" | "GBK" | "GB2312" => "GB18030",
        "WINDOWS-1252" | "CP1252" | "LATIN1" | "ISO-8859-1" => "Windows-1252",
        _ => "UTF-8",
    }
}

pub fn decode_with_encoding(bytes: &[u8], canonical: &str) -> String {
    let slice = match canonical {
        "UTF-8 BOM" if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) => &bytes[3..],
        "UTF-16 LE" if bytes.starts_with(&[0xFF, 0xFE]) => &bytes[2..],
        "UTF-16 BE" if bytes.starts_with(&[0xFE, 0xFF]) => &bytes[2..],
        _ => bytes,
    };
    let enc: &'static Encoding = match canonical {
        "UTF-16 LE" => UTF_16LE,
        "UTF-16 BE" => UTF_16BE,
        "GB18030" => GB18030,
        "Windows-1252" => WINDOWS_1252,
        _ => UTF_8,
    };
    let (cow, _) = enc.decode_without_bom_handling(slice);
    cow.into_owned()
}

/// Encodes `text` according to `encoding` and `line_ending` (`CRLF` or `LF`).
pub fn encode_text(text: &str, encoding: &str, line_ending: &str) -> Vec<u8> {
    let eol_text = apply_line_ending(text, line_ending);
    let canonical = canonical_encoding_name(encoding);

    match canonical {
        "UTF-8 BOM" => {
            let mut out = Vec::with_capacity(3 + eol_text.len());
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            out.extend_from_slice(eol_text.as_bytes());
            out
        }
        "UTF-16 LE" => {
            let mut out = Vec::with_capacity(2 + eol_text.len() * 2);
            out.extend_from_slice(&[0xFF, 0xFE]);
            for unit in eol_text.encode_utf16() {
                out.extend_from_slice(&unit.to_le_bytes());
            }
            out
        }
        "UTF-16 BE" => {
            let mut out = Vec::with_capacity(2 + eol_text.len() * 2);
            out.extend_from_slice(&[0xFE, 0xFF]);
            for unit in eol_text.encode_utf16() {
                out.extend_from_slice(&unit.to_be_bytes());
            }
            out
        }
        "GB18030" => {
            let (cow, _, _) = GB18030.encode(&eol_text);
            cow.into_owned()
        }
        "Windows-1252" => {
            let (cow, _, _) = WINDOWS_1252.encode(&eol_text);
            cow.into_owned()
        }
        _ => eol_text.into_bytes(),
    }
}

/// Normalizes text to `\n` for the editor and detects dominant `CRLF` vs `LF`.
pub fn detect_and_normalize_eol(raw: &str) -> (String, &'static str) {
    let crlf_count = raw.matches("\r\n").count();
    let total_lf = raw.bytes().filter(|&b| b == b'\n').count();
    let standalone_lf = total_lf.saturating_sub(crlf_count);

    let detected = if crlf_count > 0 && crlf_count >= standalone_lf {
        "CRLF"
    } else if total_lf == 0 {
        #[cfg(windows)]
        {
            "CRLF"
        }
        #[cfg(not(windows))]
        {
            "LF"
        }
    } else {
        "LF"
    };

    let normalized = if raw.contains('\r') {
        raw.replace("\r\n", "\n").replace('\r', "\n")
    } else {
        raw.to_owned()
    };
    (normalized, detected)
}

/// Normalizes `\r\n` / `\r` / `\n` in `text` to match target `line_ending`.
pub fn apply_line_ending(text: &str, line_ending: &str) -> String {
    let lf = if text.contains('\r') {
        std::borrow::Cow::Owned(text.replace("\r\n", "\n").replace('\r', "\n"))
    } else {
        std::borrow::Cow::Borrowed(text)
    };
    if line_ending.eq_ignore_ascii_case("CRLF") {
        lf.replace('\n', "\r\n")
    } else {
        lf.into_owned()
    }
}

pub fn detect_indent(text: &str, path: &Path) -> &'static str {
    let mut tab_lines = 0usize;
    let mut two_space_lines = 0usize;
    let mut four_space_lines = 0usize;

    for line in text.lines().take(200) {
        if line.starts_with('\t') {
            tab_lines += 1;
        } else if line.starts_with("    ") {
            four_space_lines += 1;
        } else if line.starts_with("  ") {
            let trimmed = line.trim_start_matches(' ');
            let spaces = line.len() - trimmed.len();
            if spaces == 2 || (spaces > 0 && spaces % 4 != 0) {
                two_space_lines += 1;
            }
        }
    }

    if tab_lines > two_space_lines && tab_lines > four_space_lines {
        return "Tab";
    }
    if two_space_lines > 0 && two_space_lines >= four_space_lines {
        return "2 Spaces";
    }
    if four_space_lines > 0 {
        return "4 Spaces";
    }

    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match ext.as_str() {
        "json" | "jsonc" | "xml" | "html" | "css" | "yaml" | "yml" | "ts" | "tsx" | "js" | "jsx" => {
            "2 Spaces"
        }
        "go" => "Tab",
        _ => "4 Spaces",
    }
}

pub fn threshold_for_path(path: &Path) -> u64 {
    let is_log = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("log"));
    if is_log {
        LOG_LARGE_THRESHOLD_BYTES
    } else {
        TEXT_LARGE_THRESHOLD_BYTES
    }
}

pub fn exceeds_max_line_bytes(bytes: &[u8], is_utf16_le: bool, is_utf16_be: bool, limit: usize) -> bool {
    if is_utf16_le {
        let mut run = 0usize;
        let mut i = 0usize;
        while i + 1 < bytes.len() {
            if bytes[i] == b'\n' && bytes[i + 1] == 0 {
                run = 0;
            } else {
                run += 2;
                if run > limit {
                    return true;
                }
            }
            i += 2;
        }
        return false;
    }
    if is_utf16_be {
        let mut run = 0usize;
        let mut i = 0usize;
        while i + 1 < bytes.len() {
            if bytes[i] == 0 && bytes[i + 1] == b'\n' {
                run = 0;
            } else {
                run += 2;
                if run > limit {
                    return true;
                }
            }
            i += 2;
        }
        return false;
    }

    let mut run = 0usize;
    for &b in bytes {
        if b == b'\n' {
            run = 0;
        } else {
            run += 1;
            if run > limit {
                return true;
            }
        }
    }
    false
}

pub fn read_document_from_disk(
    path: &Path,
    preferred_encoding: Option<&str>,
) -> Result<LoadedDocument, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("无法读取文件信息: {e}"))?;
    let size = meta.len();
    let mtime_ms = metadata_mtime_ms(&meta);
    let over_threshold = size > threshold_for_path(path);

    if over_threshold {
        // Only sniff the 64KB header; content will be streamed via `LargeFileSession` (`mmap`).
        let mut file = std::fs::File::open(path).map_err(|e| format!("打开大文件失败: {e}"))?;
        let mut sample = vec![0u8; (size as usize).min(65536)];
        let read_len = file
            .read(&mut sample)
            .map_err(|e| format!("读取文件头失败: {e}"))?;
        sample.truncate(read_len);
        let (decoded_head, encoding) = decode_bytes_with_sniff(&sample, preferred_encoding);
        let (norm_head, line_ending) = detect_and_normalize_eol(&decoded_head);
        let indent = detect_indent(&norm_head, path);

        return Ok(LoadedDocument {
            path: path.to_string_lossy().into_owned(),
            content: String::new(),
            encoding: encoding.to_owned(),
            line_ending: line_ending.to_owned(),
            indent: indent.to_owned(),
            size_bytes: size as f64,
            mtime_ms,
            over_threshold: true,
            stream_reason: "size".to_owned(),
        });
    }

    let bytes = std::fs::read(path).map_err(|e| format!("读取文件失败: {e}"))?;
    let sample = &bytes[..bytes.len().min(65536)];
    let sniffed_enc = sniff_encoding_from_sample(sample, preferred_encoding);
    let is_utf16_le = sniffed_enc == "UTF-16 LE";
    let is_utf16_be = sniffed_enc == "UTF-16 BE";
    let max_line_cap = if is_utf16_le || is_utf16_be {
        MAX_EDITOR_LINE_BYTES * 2
    } else {
        MAX_EDITOR_LINE_BYTES
    };

    if exceeds_max_line_bytes(&bytes, is_utf16_le, is_utf16_be, max_line_cap) {
        let (decoded_head, encoding) = decode_bytes_with_sniff(sample, preferred_encoding);
        let (norm_head, line_ending) = detect_and_normalize_eol(&decoded_head);
        let indent = detect_indent(&norm_head, path);
        return Ok(LoadedDocument {
            path: path.to_string_lossy().into_owned(),
            content: String::new(),
            encoding: encoding.to_owned(),
            line_ending: line_ending.to_owned(),
            indent: indent.to_owned(),
            size_bytes: size as f64,
            mtime_ms,
            over_threshold: true,
            stream_reason: "long_line".to_owned(),
        });
    }

    let (decoded, encoding) = decode_bytes_with_sniff(&bytes, preferred_encoding);
    let (content, line_ending) = detect_and_normalize_eol(&decoded);
    let indent = detect_indent(&content, path);

    Ok(LoadedDocument {
        path: path.to_string_lossy().into_owned(),
        content,
        encoding: encoding.to_owned(),
        line_ending: line_ending.to_owned(),
        indent: indent.to_owned(),
        size_bytes: size as f64,
        mtime_ms,
        over_threshold: false,
        stream_reason: String::new(),
    })
}

pub fn write_document_to_disk(
    path: &Path,
    content: &str,
    encoding: &str,
    line_ending: &str,
) -> Result<SavedDocument, String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
        }
    }
    let canonical_enc = canonical_encoding_name(encoding);
    let normalized_eol = if line_ending.eq_ignore_ascii_case("LF") {
        "LF"
    } else {
        "CRLF"
    };
    let bytes = encode_text(content, canonical_enc, normalized_eol);
    let len = bytes.len() as f64;
    std::fs::write(path, &bytes).map_err(|e| format!("保存文件失败: {e}"))?;
    let mtime_ms = std::fs::metadata(path)
        .map(|m| metadata_mtime_ms(&m))
        .unwrap_or(0.0);

    Ok(SavedDocument {
        path: path.to_string_lossy().into_owned(),
        size_bytes: len,
        mtime_ms,
        encoding: canonical_enc.to_owned(),
        line_ending: normalized_eol.to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniffs_utf8_and_boms_accurately() {
        assert_eq!(
            decode_bytes_with_sniff("你好 readtxt\r\n".as_bytes(), None),
            ("你好 readtxt\r\n".to_owned(), "UTF-8")
        );

        let mut utf8_bom = vec![0xEF, 0xBB, 0xBF];
        utf8_bom.extend_from_slice(b"hello");
        assert_eq!(
            decode_bytes_with_sniff(&utf8_bom, None),
            ("hello".to_owned(), "UTF-8 BOM")
        );

        let mut utf16_le = vec![0xFF, 0xFE];
        for ch in "hi中".encode_utf16() {
            utf16_le.extend_from_slice(&ch.to_le_bytes());
        }
        assert_eq!(
            decode_bytes_with_sniff(&utf16_le, None),
            ("hi中".to_owned(), "UTF-16 LE")
        );

        let mut utf16_be = vec![0xFE, 0xFF];
        for ch in "hi中".encode_utf16() {
            utf16_be.extend_from_slice(&ch.to_be_bytes());
        }
        assert_eq!(
            decode_bytes_with_sniff(&utf16_be, None),
            ("hi中".to_owned(), "UTF-16 BE")
        );
    }

    #[test]
    fn sniffs_gb18030_and_roundtrips_with_eol() {
        let original = "第一行日志\r\n第二行日志";
        let (encoded_gb, _, _) = GB18030.encode(original);
        let (decoded, enc) = decode_bytes_with_sniff(&encoded_gb, None);
        assert_eq!(enc, "GB18030");
        assert_eq!(decoded, original);

        let (norm, eol) = detect_and_normalize_eol(&decoded);
        assert_eq!(eol, "CRLF");
        assert_eq!(norm, "第一行日志\n第二行日志");

        let re_encoded = encode_text(&norm, enc, eol);
        assert_eq!(re_encoded, encoded_gb.as_ref());
    }

    #[test]
    fn reads_and_writes_file_on_disk_preserving_encoding_and_lf() {
        let temp_path = std::env::temp_dir().join(format!(
            "readtxt_io_test_{}.txt",
            std::process::id()
        ));
        let saved = write_document_to_disk(&temp_path, "line1\nline2", "UTF-8 BOM", "LF")
            .expect("write should succeed");
        assert_eq!(saved.encoding, "UTF-8 BOM");
        assert_eq!(saved.line_ending, "LF");

        let loaded = read_document_from_disk(&temp_path, None).expect("read should succeed");
        assert_eq!(loaded.encoding, "UTF-8 BOM");
        assert_eq!(loaded.line_ending, "LF");
        assert_eq!(loaded.content, "line1\nline2");
        assert!(!loaded.over_threshold);
        assert!(loaded.stream_reason.is_empty());

        let _ = std::fs::remove_file(&temp_path);
    }

    #[test]
    fn routes_long_single_line_file_below_byte_threshold_to_chunked_streaming() {
        let temp_path = std::env::temp_dir().join(format!(
            "readtxt_long_line_test_{}.json",
            std::process::id()
        ));
        let payload = format!(r#"{{"blob":"{}"}}"#, "x".repeat(MAX_EDITOR_LINE_BYTES + 2048));
        std::fs::write(&temp_path, payload.as_bytes()).expect("write minified json");

        let loaded = read_document_from_disk(&temp_path, None).expect("read should succeed");
        assert!(loaded.over_threshold);
        assert_eq!(loaded.stream_reason, "long_line");
        assert!(loaded.content.is_empty());

        let _ = std::fs::remove_file(&temp_path);
    }
}
