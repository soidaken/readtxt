//! Memory-mapped streaming reader, sparse line offset index, viewport log level
//! detection, and chunked background regex/literal search for massive text/log files.

use std::fs::File;
use std::path::PathBuf;
use std::sync::Arc;

use memmap2::Mmap;
use nsh_core::prelude::*;
use regex::{Regex, RegexBuilder};
use tokio::sync::{Mutex, oneshot};

use crate::io::{
    canonical_encoding_name, decode_with_encoding, detect_and_normalize_eol, metadata_mtime_ms,
    sniff_encoding_from_sample,
};

/// Store byte offsets every 256 lines to keep index memory tiny even on GB files.
const SPARSE_STRIDE: usize = 256;
/// Cap stored matching line indices to keep huge-file wildcard searches bounded.
const MAX_SEARCH_MATCH_LINES: usize = 50_000;
/// Split ultra-long single lines (e.g. minified 300MB JSON) into safe visual segments
/// so text decoding and shaping stay O(viewport) instead of freezing.
const MAX_VIRTUAL_LINE_BYTES: usize = 512;

/// One visible line extracted from the memory-mapped window.
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct LargeLine {
    /// 1-based line number in the file.
    pub line_number: u32,
    /// Decoded line text (without trailing `\r`/`\n`).
    pub text: String,
    /// Detected log severity (`error`, `warn`, `info`, `debug`, or empty).
    pub level: String,
    /// Leading timestamp prefix length in UTF-16 code units (`0` if none).
    pub timestamp_len: u32,
}

/// Windowed slice of lines returned for virtual viewport rendering.
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct LargeSlice {
    /// 0-based index of the first line in `lines`.
    pub start_line: u32,
    /// Total number of lines in the file.
    pub total_lines: u32,
    /// Decoded viewport lines.
    pub lines: Vec<LargeLine>,
}

/// Summary metadata for an open memory-mapped streaming session.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct LargeFileMeta {
    /// Total line count in the file.
    pub total_lines: u32,
    /// File size in bytes.
    pub size_bytes: f64,
    /// File modification timestamp in milliseconds since Unix epoch.
    pub mtime_ms: f64,
    /// Active character encoding name.
    pub encoding: String,
    /// Detected line ending (`CRLF` or `LF`).
    pub line_ending: String,
}

/// Result of a streaming background search across the mapped file.
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct LargeSearchSummary {
    /// Total matching lines (up to 50 000).
    pub total_matches: u32,
    /// 0-based line index of the first matching line (if any).
    pub first_line: Option<u32>,
    /// Invalid regex error description (if any).
    pub error: Option<String>,
}

/// Match navigation result when jumping between search hits.
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct LargeMatchHit {
    /// 0-based matching line index.
    pub line: u32,
    /// 0-based index within the matched lines list.
    pub match_index: u32,
    /// Total matched lines count.
    pub total_matches: u32,
}

struct MappedIndex {
    path: PathBuf,
    mmap: Option<Mmap>,
    data_start: usize,
    encoding: String,
    line_ending: String,
    size_bytes: u64,
    mtime_ms: f64,
    total_lines: u32,
    /// Byte offsets (relative to full mmap) at lines `0, 256, 512, ...`.
    sparse_offsets: Vec<usize>,
    last_query_key: String,
    match_lines: Vec<u32>,
}

impl MappedIndex {
    fn open(path: PathBuf, forced_encoding: Option<&str>) -> Result<Self, String> {
        let file = File::open(&path).map_err(|e| format!("无法打开大文件: {e}"))?;
        let meta = file
            .metadata()
            .map_err(|e| format!("读取大文件信息失败: {e}"))?;
        let size_bytes = meta.len();
        let mtime_ms = metadata_mtime_ms(&meta);

        if size_bytes == 0 {
            return Ok(Self {
                path,
                mmap: None,
                data_start: 0,
                encoding: forced_encoding
                    .map(canonical_encoding_name)
                    .unwrap_or("UTF-8")
                    .to_owned(),
                line_ending: "CRLF".to_owned(),
                size_bytes: 0,
                mtime_ms,
                total_lines: 1,
                sparse_offsets: vec![0],
                last_query_key: String::new(),
                match_lines: Vec::new(),
            });
        }

        // Safety: opened read-only for streaming viewing; external appends are refreshed via `refresh()`.
        let mmap = unsafe { Mmap::map(&file) }.map_err(|e| format!("mmap 映射失败: {e}"))?;
        let sample = &mmap[..mmap.len().min(65536)];
        let encoding = sniff_encoding_from_sample(sample, forced_encoding).to_owned();
        let sample_text = decode_with_encoding(sample, &encoding);
        let (_, line_ending) = detect_and_normalize_eol(&sample_text);

        let data_start = bom_len(&mmap, &encoding);
        let (sparse_offsets, total_lines) = build_sparse_line_index(&mmap, data_start, &encoding);

        Ok(Self {
            path,
            mmap: Some(mmap),
            data_start,
            encoding,
            line_ending: line_ending.to_owned(),
            size_bytes,
            mtime_ms,
            total_lines,
            sparse_offsets,
            last_query_key: String::new(),
            match_lines: Vec::new(),
        })
    }

    fn meta(&self) -> LargeFileMeta {
        LargeFileMeta {
            total_lines: self.total_lines,
            size_bytes: self.size_bytes as f64,
            mtime_ms: self.mtime_ms,
            encoding: self.encoding.clone(),
            line_ending: self.line_ending.clone(),
        }
    }

    fn slice_bytes(&self, start_line: u32, count: u32) -> Vec<LargeLine> {
        let Some(ref mmap) = self.mmap else {
            return vec![LargeLine {
                line_number: 1,
                text: String::new(),
                level: String::new(),
                timestamp_len: 0,
            }];
        };

        let bytes = &mmap[..];
        let total = self.total_lines;
        if start_line >= total || count == 0 {
            return Vec::new();
        }

        let bucket = (start_line as usize) / SPARSE_STRIDE;
        let bucket_line = bucket * SPARSE_STRIDE;
        let mut pos = *self
            .sparse_offsets
            .get(bucket)
            .unwrap_or(&self.data_start);

        let is_utf16_le = self.encoding == "UTF-16 LE";
        let is_utf16_be = self.encoding == "UTF-16 BE";

        // Advance from sparse bucket to exact `start_line`.
        let mut cur_line = bucket_line as u32;
        while cur_line < start_line && pos <= bytes.len() {
            let (_, next_opt) =
                next_segment(bytes, pos, is_utf16_le, is_utf16_be, &self.encoding);
            let Some(next) = next_opt else {
                break;
            };
            pos = next;
            cur_line += 1;
        }

        let end_line = total.min(start_line.saturating_add(count));
        let mut lines = Vec::with_capacity((end_line - start_line) as usize);

        while cur_line < end_line && pos <= bytes.len() {
            let (line_end, next_opt) =
                next_segment(bytes, pos, is_utf16_le, is_utf16_be, &self.encoding);
            let raw_slice = &bytes[pos..line_end];
            let trimmed_slice = strip_trailing_cr(raw_slice, is_utf16_le, is_utf16_be);
            let text = decode_raw_line(trimmed_slice, &self.encoding);
            let (level, timestamp_len) = classify_log_line(&text);

            lines.push(LargeLine {
                line_number: cur_line + 1,
                text,
                level,
                timestamp_len,
            });

            cur_line += 1;
            if let Some(next) = next_opt {
                pos = next;
            } else {
                break;
            }
        }

        lines
    }

    fn scan_matches(
        &mut self,
        query: &str,
        case_sensitive: bool,
        whole_word: bool,
        regex_mode: bool,
    ) -> LargeSearchSummary {
        if query.is_empty() {
            self.last_query_key.clear();
            self.match_lines.clear();
            return LargeSearchSummary {
                total_matches: 0,
                first_line: None,
                error: None,
            };
        }

        let key = format!("{case_sensitive}:{whole_word}:{regex_mode}:{query}");
        if key == self.last_query_key {
            return LargeSearchSummary {
                total_matches: self.match_lines.len() as u32,
                first_line: self.match_lines.first().copied(),
                error: None,
            };
        }

        let pattern = build_search_regex(query, case_sensitive, whole_word, regex_mode);
        let regex = match pattern {
            Ok(re) => re,
            Err(err) => {
                self.last_query_key.clear();
                self.match_lines.clear();
                return LargeSearchSummary {
                    total_matches: 0,
                    first_line: None,
                    error: Some(format!("无效正则: {err}")),
                };
            }
        };

        let mut matches = Vec::new();
        if let Some(ref mmap) = self.mmap {
            let bytes = &mmap[..];
            let is_utf16_le = self.encoding == "UTF-16 LE";
            let is_utf16_be = self.encoding == "UTF-16 BE";
            let mut pos = self.data_start;
            let mut line_idx = 0u32;

            while pos <= bytes.len() && line_idx < self.total_lines {
                let (line_end, next_opt) =
                    next_segment(bytes, pos, is_utf16_le, is_utf16_be, &self.encoding);
                let line_slice = strip_trailing_cr(&bytes[pos..line_end], is_utf16_le, is_utf16_be);

                let matched = if self.encoding == "UTF-8" || self.encoding == "UTF-8 BOM" {
                    let s = String::from_utf8_lossy(line_slice);
                    regex.is_match(&s)
                } else {
                    let s = decode_raw_line(line_slice, &self.encoding);
                    regex.is_match(&s)
                };

                if matched {
                    matches.push(line_idx);
                    if matches.len() >= MAX_SEARCH_MATCH_LINES {
                        break;
                    }
                }

                line_idx += 1;
                if let Some(next) = next_opt {
                    pos = next;
                } else {
                    break;
                }
            }
        }

        let first = matches.first().copied();
        let total = matches.len() as u32;
        self.last_query_key = key;
        self.match_lines = matches;

        LargeSearchSummary {
            total_matches: total,
            first_line: first,
            error: None,
        }
    }
}

/// Memory-mapped streaming reader session for large read-only files (`>10MB` log / `>30MB` text).
#[class]
pub struct LargeFileSession {
    inner: Arc<Mutex<MappedIndex>>,
}

#[class]
impl LargeFileSession {
    /// Opens `path` with `mmap` on a background thread and builds a sparse line index.
    pub async fn open(
        path: String,
        preferred_encoding: Option<String>,
    ) -> Result<LargeFileSession, String> {
        let (tx, rx) = oneshot::channel();
        std::thread::Builder::new()
            .name("readtxt-mmap-index".to_owned())
            .spawn(move || {
                let res = MappedIndex::open(PathBuf::from(&path), preferred_encoding.as_deref());
                let _ = tx.send(res);
            })
            .map_err(|e| format!("启动流式索引线程失败: {e}"))?;

        let index = rx
            .await
            .map_err(|_| "大文件索引任务意外中断".to_owned())??;

        Ok(LargeFileSession {
            inner: Arc::new(Mutex::new(index)),
        })
    }

    /// Returns file metadata (line count, size, mtime, encoding, line ending).
    pub async fn meta(this: Instance<Self>) -> LargeFileMeta {
        let inner = this.with(|s| s.inner.clone());
        let guard = inner.lock().await;
        guard.meta()
    }

    /// Reads `count` lines starting at 0-based `startLine` directly from the mapped viewport slice.
    pub async fn read_lines(
        this: Instance<Self>,
        start_line: u32,
        count: u32,
    ) -> LargeSlice {
        let inner = this.with(|s| s.inner.clone());
        let guard = inner.lock().await;
        let total_lines = guard.total_lines;
        let lines = guard.slice_bytes(start_line, count.min(400));
        LargeSlice {
            start_line,
            total_lines,
            lines,
        }
    }

    /// Scans the mapped file on a worker thread for lines matching `query`.
    pub async fn search(
        this: Instance<Self>,
        query: String,
        case_sensitive: bool,
        whole_word: bool,
        regex_mode: bool,
    ) -> LargeSearchSummary {
        let inner = this.with(|s| s.inner.clone());
        let (tx, rx) = oneshot::channel();
        std::thread::Builder::new()
            .name("readtxt-mmap-search".to_owned())
            .spawn(move || {
                let mut guard = inner.blocking_lock();
                let res = guard.scan_matches(&query, case_sensitive, whole_word, regex_mode);
                let _ = tx.send(res);
            })
            .ok();

        match rx.await {
            Ok(summary) => summary,
            Err(_) => LargeSearchSummary {
                total_matches: 0,
                first_line: None,
                error: Some("流式检索被中断".to_owned()),
            },
        }
    }

    /// Returns the next matching line after `fromLine` (wrapping around), if any matches exist.
    pub async fn find_next(this: Instance<Self>, from_line: u32) -> Option<LargeMatchHit> {
        let inner = this.with(|s| s.inner.clone());
        let guard = inner.lock().await;
        let list = &guard.match_lines;
        if list.is_empty() {
            return None;
        }
        let pos = list.partition_point(|&line| line <= from_line);
        let idx = if pos < list.len() { pos } else { 0 };
        Some(LargeMatchHit {
            line: list[idx],
            match_index: idx as u32,
            total_matches: list.len() as u32,
        })
    }

    /// Returns the previous matching line before `fromLine` (wrapping around), if any matches exist.
    pub async fn find_prev(this: Instance<Self>, from_line: u32) -> Option<LargeMatchHit> {
        let inner = this.with(|s| s.inner.clone());
        let guard = inner.lock().await;
        let list = &guard.match_lines;
        if list.is_empty() {
            return None;
        }
        let pos = list.partition_point(|&line| line < from_line);
        let idx = if pos > 0 { pos - 1 } else { list.len() - 1 };
        Some(LargeMatchHit {
            line: list[idx],
            match_index: idx as u32,
            total_matches: list.len() as u32,
        })
    }

    /// Checks whether the backing file changed on disk and remaps/reindexes if needed.
    pub async fn refresh(
        this: Instance<Self>,
        preferred_encoding: Option<String>,
    ) -> Result<LargeFileMeta, String> {
        let inner = this.with(|s| s.inner.clone());
        let (path, current_enc, prev_size, prev_mtime) = {
            let guard = inner.lock().await;
            (
                guard.path.clone(),
                preferred_encoding.unwrap_or_else(|| guard.encoding.clone()),
                guard.size_bytes,
                guard.mtime_ms,
            )
        };

        let meta = std::fs::metadata(&path).map_err(|e| format!("读取文件状态失败: {e}"))?;
        let new_size = meta.len();
        let new_mtime = metadata_mtime_ms(&meta);

        if new_size == prev_size && (new_mtime - prev_mtime).abs() < 1.0 {
            let guard = inner.lock().await;
            return Ok(guard.meta());
        }

        let (tx, rx) = oneshot::channel();
        std::thread::Builder::new()
            .name("readtxt-mmap-refresh".to_owned())
            .spawn(move || {
                let res = MappedIndex::open(path, Some(&current_enc));
                let _ = tx.send(res);
            })
            .map_err(|e| format!("启动刷新线程失败: {e}"))?;

        let new_index = rx
            .await
            .map_err(|_| "大文件刷新中断".to_owned())??;
        let out_meta = new_index.meta();
        let mut guard = inner.lock().await;
        *guard = new_index;
        Ok(out_meta)
    }
}

fn bom_len(bytes: &[u8], encoding: &str) -> usize {
    match encoding {
        "UTF-8 BOM" if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) => 3,
        "UTF-16 LE" if bytes.starts_with(&[0xFF, 0xFE]) => 2,
        "UTF-16 BE" if bytes.starts_with(&[0xFE, 0xFF]) => 2,
        _ => 0,
    }
}

fn build_sparse_line_index(bytes: &[u8], data_start: usize, encoding: &str) -> (Vec<usize>, u32) {
    let mut sparse = vec![data_start];
    let mut lines: u32 = 1;
    let is_utf16_le = encoding == "UTF-16 LE";
    let is_utf16_be = encoding == "UTF-16 BE";
    let mut pos = data_start;

    while pos <= bytes.len() {
        let (_, next_opt) = next_segment(bytes, pos, is_utf16_le, is_utf16_be, encoding);
        let Some(next) = next_opt else {
            break;
        };
        if lines as usize % SPARSE_STRIDE == 0 {
            sparse.push(next);
        }
        lines = lines.saturating_add(1);
        pos = next;
    }

    (sparse, lines)
}

/// Computes `(segment_end, next_segment_start)` bounded by both `\n` and `MAX_VIRTUAL_LINE_BYTES`,
/// cleanly aligning on character/surrogate boundaries so multi-hundred-MB single-line JSON/logs never stall.
fn next_segment(
    bytes: &[u8],
    start: usize,
    is_utf16_le: bool,
    is_utf16_be: bool,
    encoding: &str,
) -> (usize, Option<usize>) {
    if start >= bytes.len() {
        return (bytes.len(), None);
    }

    if is_utf16_le {
        let limit = bytes.len().min(start + MAX_VIRTUAL_LINE_BYTES);
        let mut i = start;
        while i + 1 < limit {
            if bytes[i] == b'\n' && bytes[i + 1] == 0 {
                return (i, Some(i + 2));
            }
            i += 2;
        }
        if limit + 1 >= bytes.len() {
            return (bytes.len(), None);
        }
        let mut cut = i;
        if cut >= start + 2 {
            let prev_unit = u16::from_le_bytes([bytes[cut - 2], bytes[cut - 1]]);
            if (0xD800..=0xDBFF).contains(&prev_unit) && cut - 2 > start {
                cut -= 2;
            }
        }
        return (cut, Some(cut));
    }

    if is_utf16_be {
        let limit = bytes.len().min(start + MAX_VIRTUAL_LINE_BYTES);
        let mut i = start;
        while i + 1 < limit {
            if bytes[i] == 0 && bytes[i + 1] == b'\n' {
                return (i, Some(i + 2));
            }
            i += 2;
        }
        if limit + 1 >= bytes.len() {
            return (bytes.len(), None);
        }
        let mut cut = i;
        if cut >= start + 2 {
            let prev_unit = u16::from_be_bytes([bytes[cut - 2], bytes[cut - 1]]);
            if (0xD800..=0xDBFF).contains(&prev_unit) && cut - 2 > start {
                cut -= 2;
            }
        }
        return (cut, Some(cut));
    }

    let limit = bytes.len().min(start + MAX_VIRTUAL_LINE_BYTES);
    let mut i = start;
    while i < limit {
        if bytes[i] == b'\n' {
            return (i, Some(i + 1));
        }
        i += 1;
    }

    if limit == bytes.len() {
        return (bytes.len(), None);
    }

    let mut cut = limit;
    // Avoid splitting `\r\n` between chunks so trailing CR trimming always sees the full CRLF pair.
    if cut > start + 1 && bytes[cut - 1] == b'\r' && bytes.get(cut) == Some(&b'\n') {
        cut -= 1;
    }

    if encoding == "UTF-8" || encoding == "UTF-8 BOM" {
        let floor = start.saturating_add(1).max(cut.saturating_sub(3));
        while cut > floor && (bytes[cut] & 0xC0) == 0x80 {
            cut -= 1;
        }
    } else if encoding == "GB18030" {
        // Align on clean delimiter or valid GB18030 tail within last few bytes.
        let floor = start.saturating_add(1).max(cut.saturating_sub(16));
        let mut candidate = cut;
        while candidate > floor {
            let tail = &bytes[candidate.saturating_sub(8).max(start)..candidate];
            if encoding_rs::GB18030
                .decode_without_bom_handling_and_without_replacement(tail)
                .is_some()
            {
                cut = candidate;
                break;
            }
            candidate -= 1;
        }
    }

    (cut, Some(cut))
}

fn strip_trailing_cr(slice: &[u8], is_utf16_le: bool, is_utf16_be: bool) -> &[u8] {
    if is_utf16_le && slice.len() >= 2 && slice[slice.len() - 2] == b'\r' && slice[slice.len() - 1] == 0
    {
        &slice[..slice.len() - 2]
    } else if is_utf16_be
        && slice.len() >= 2
        && slice[slice.len() - 2] == 0
        && slice[slice.len() - 1] == b'\r'
    {
        &slice[..slice.len() - 2]
    } else if !is_utf16_le && !is_utf16_be && slice.ends_with(b"\r") {
        &slice[..slice.len() - 1]
    } else {
        slice
    }
}

fn decode_raw_line(slice: &[u8], encoding: &str) -> String {
    if slice.is_empty() {
        return String::new();
    }
    if encoding == "UTF-8" || encoding == "UTF-8 BOM" {
        return String::from_utf8_lossy(slice).into_owned();
    }
    decode_with_encoding(slice, encoding)
}

fn build_search_regex(
    query: &str,
    case_sensitive: bool,
    whole_word: bool,
    regex_mode: bool,
) -> Result<Regex, regex::Error> {
    let base = if regex_mode {
        query.to_owned()
    } else {
        regex::escape(query)
    };
    let final_pat = if whole_word {
        format!(r"\b(?:{base})\b")
    } else {
        base
    };
    RegexBuilder::new(&final_pat)
        .case_insensitive(!case_sensitive)
        .build()
}

/// Viewport-only lightweight classifier for `.log` timestamp prefix and severity token.
pub fn classify_log_line(line: &str) -> (String, u32) {
    let timestamp_len = detect_leading_timestamp_utf16(line);
    let upper = line.to_ascii_uppercase();

    let level = if contains_token(&upper, "ERROR")
        || contains_token(&upper, "FATAL")
        || contains_token(&upper, "PANIC")
        || contains_token(&upper, "CRITICAL")
    {
        "error"
    } else if contains_token(&upper, "WARN") || contains_token(&upper, "WARNING") {
        "warn"
    } else if contains_token(&upper, "INFO") {
        "info"
    } else if contains_token(&upper, "DEBUG") || contains_token(&upper, "TRACE") {
        "debug"
    } else {
        ""
    };

    (level.to_owned(), timestamp_len)
}

fn contains_token(upper: &str, token: &str) -> bool {
    let Some(idx) = upper.find(token) else {
        return false;
    };
    let before_ok = idx == 0 || !upper.as_bytes()[idx - 1].is_ascii_alphanumeric();
    let after = idx + token.len();
    let after_ok = after >= upper.len() || !upper.as_bytes()[after].is_ascii_alphanumeric();
    before_ok && after_ok
}

fn detect_leading_timestamp_utf16(line: &str) -> u32 {
    let trimmed = line.trim_start_matches([' ', '[']);
    let lead_offset = line.len() - trimmed.len();
    let bytes = trimmed.as_bytes();

    // Matches `YYYY-MM-DD HH:MM:SS(.mmm)?` or `YYYY/MM/DD ...` or `HH:MM:SS(.mmm)?`
    if bytes.len() >= 19
        && bytes[0..4].iter().all(u8::is_ascii_digit)
        && (bytes[4] == b'-' || bytes[4] == b'/')
        && bytes[5..7].iter().all(u8::is_ascii_digit)
        && (bytes[7] == b'-' || bytes[7] == b'/')
        && bytes[8..10].iter().all(u8::is_ascii_digit)
    {
        let mut end = 10;
        if end < bytes.len() && (bytes[end] == b' ' || bytes[end] == b'T') && bytes.len() >= end + 9 {
            end += 1;
            if bytes[end + 2] == b':' && bytes[end + 5] == b':' {
                end += 8;
                while end < bytes.len()
                    && (bytes[end].is_ascii_digit()
                        || bytes[end] == b'.'
                        || bytes[end] == b','
                        || bytes[end] == b'Z'
                        || bytes[end] == b'+'
                        || bytes[end] == b'-'
                        || bytes[end] == b':')
                {
                    end += 1;
                }
            }
        }
        let byte_end = lead_offset + end + usize::from(line.as_bytes().get(lead_offset + end) == Some(&b']'));
        return line[..byte_end.min(line.len())].encode_utf16().count() as u32;
    }

    if bytes.len() >= 8
        && bytes[0..2].iter().all(u8::is_ascii_digit)
        && bytes[2] == b':'
        && bytes[3..5].iter().all(u8::is_ascii_digit)
        && bytes[5] == b':'
        && bytes[6..8].iter().all(u8::is_ascii_digit)
    {
        let mut end = 8;
        while end < bytes.len() && (bytes[end].is_ascii_digit() || bytes[end] == b'.' || bytes[end] == b',') {
            end += 1;
        }
        let byte_end = lead_offset + end + usize::from(line.as_bytes().get(lead_offset + end) == Some(&b']'));
        return line[..byte_end.min(line.len())].encode_utf16().count() as u32;
    }

    0
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn mmap_sparse_index_streams_viewport_slices_and_searches_and_refreshes() {
        let temp_path = std::env::temp_dir().join(format!(
            "readtxt_mmap_test_{}.log",
            std::process::id()
        ));

        {
            let mut file = File::create(&temp_path).expect("create temp log");
            for i in 1..=600 {
                let line = if i == 350 {
                    format!("2026-11-28 03:20:00.123 [ERROR] Database connection timeout line={i}\r\n")
                } else if i % 100 == 0 {
                    format!("2026-11-28 03:20:00 [WARN] Slow request line={i}\r\n")
                } else {
                    format!("2026-11-28 03:20:00 [INFO] Heartbeat line={i}\r\n")
                };
                file.write_all(line.as_bytes()).expect("write line");
            }
        }

        let mut idx = MappedIndex::open(temp_path.clone(), None).expect("open mmap index");
        // 600 `\r\n` lines leave an empty trailing line after final `\n` -> 601 lines
        assert_eq!(idx.total_lines, 601);
        assert_eq!(idx.line_ending, "CRLF");
        assert!(idx.sparse_offsets.len() >= 3);

        // Seek past sparse boundary (line 349 zero-based = line_number 350)
        let slice = idx.slice_bytes(349, 2);
        assert_eq!(slice.len(), 2);
        assert_eq!(slice[0].line_number, 350);
        assert!(slice[0].text.contains("Database connection timeout"));
        assert_eq!(slice[0].level, "error");
        assert!(slice[0].timestamp_len > 0);

        // Search via regex
        let search = idx.scan_matches(r"timeout line=\d+", false, false, true);
        assert_eq!(search.total_matches, 1);
        assert_eq!(search.first_line, Some(349));
        assert_eq!(search.error, None);

        // Simulate external append
        {
            let mut file = std::fs::OpenOptions::new()
                .append(true)
                .open(&temp_path)
                .expect("open append");
            file.write_all(b"2026-11-28 03:20:05 [INFO] Appended tail line\r\n")
                .expect("append line");
        }

        let refreshed = MappedIndex::open(temp_path.clone(), None).expect("reopen refreshed");
        assert_eq!(refreshed.total_lines, 602);
        let tail = refreshed.slice_bytes(600, 1);
        assert_eq!(tail.len(), 1);
        assert!(tail[0].text.contains("Appended tail line"));

        let _ = std::fs::remove_file(&temp_path);
    }

    #[test]
    fn chunks_single_line_minified_utf8_json_without_unbounded_strings_or_split_chars() {
        let temp_path = std::env::temp_dir().join(format!(
            "readtxt_single_line_json_{}.json",
            std::process::id()
        ));

        // 10KB+ single-line JSON with multi-byte UTF-8 text and a needle near the tail.
        let repeat_block = "你好世界abcdefghijklmnopqrstuvwxyz0123456789";
        let body = repeat_block.repeat(180);
        let json = format!(r#"{{"items":["{body}"],"target":"NEEDLE_TOKEN"}}"#);
        std::fs::write(&temp_path, json.as_bytes()).expect("write single-line json");

        let mut idx = MappedIndex::open(temp_path.clone(), None).expect("open chunked json");
        assert!(idx.total_lines >= 5);

        let all = idx.slice_bytes(0, idx.total_lines + 5);
        assert_eq!(all.len(), idx.total_lines as usize);
        for seg in &all {
            assert!(seg.text.len() <= MAX_VIRTUAL_LINE_BYTES);
            assert!(!seg.text.contains('\u{FFFD}'));
        }
        let reconstructed: String = all.iter().map(|s| s.text.as_str()).collect();
        assert_eq!(reconstructed, json);

        let search = idx.scan_matches("NEEDLE_TOKEN", true, false, false);
        assert_eq!(search.total_matches, 1);
        assert!(search.first_line.is_some());

        let _ = std::fs::remove_file(&temp_path);
    }
}
