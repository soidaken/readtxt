//! High-speed plain-text structural formatting (Pretty Print & Minify)
//! and exact line/column syntax diagnostics for JSON/JSONC and XML.

use std::io::Cursor;

use nsh_core::prelude::*;
use serde_json::ser::{PrettyFormatter, Serializer};
use serde::Serialize;
use xml::attribute::OwnedAttribute;
use xml::common::Position;
use xml::name::OwnedName;
use xml::reader::{EventReader, ParserConfig, XmlEvent};

/// Result of formatting or minifying a JSON/JSONC or XML buffer.
#[derive(Debug, Clone, PartialEq, Eq, JsObject)]
pub struct FormatOutcome {
    /// Whether formatting succeeded without syntax errors.
    pub ok: bool,
    /// Formatted/minified output when `ok` is `true` (normalized `\n`).
    pub text: String,
    /// Compact human-readable syntax error message when `ok` is `false`.
    pub error_message: Option<String>,
    /// 1-based line number of the syntax error when `ok` is `false`.
    pub error_line: Option<u32>,
    /// 1-based column number of the syntax error when `ok` is `false`.
    pub error_column: Option<u32>,
}

impl FormatOutcome {
    fn success(text: String) -> Self {
        Self {
            ok: true,
            text,
            error_message: None,
            error_line: None,
            error_column: None,
        }
    }

    fn failure(kind: &str, line: u32, col: u32) -> Self {
        Self {
            ok: false,
            text: String::new(),
            error_message: Some(format!("{kind} 语法错误: 第 {line} 行, 第 {col} 列")),
            error_line: Some(line),
            error_column: Some(col),
        }
    }
}

/// JSON/JSONC and XML Pretty/Minify helpers exported to TSX.
#[module]
pub struct Formatter;

#[module]
impl Formatter {
    /// Formats or minifies JSON (`mode`: `"pretty"`, `"minify"`, or `"toggle"`).
    pub fn format_json(
        input: String,
        mode: String,
        indent_spaces: u32,
        allow_comments: bool,
    ) -> FormatOutcome {
        format_json_impl(&input, &mode, indent_spaces, allow_comments)
    }

    /// Formats or minifies XML (`mode`: `"pretty"`, `"minify"`, or `"toggle"`).
    pub fn format_xml(input: String, mode: String, indent_spaces: u32) -> FormatOutcome {
        format_xml_impl(&input, &mode, indent_spaces)
    }

    /// Formats a bounded local JSON/JSONC file (`<= 15 MB`) directly on disk for stream promotion.
    pub fn format_json_file(
        path: String,
        mode: String,
        indent_spaces: u32,
        allow_comments: bool,
        preferred_encoding: Option<String>,
    ) -> Result<FormatOutcome, String> {
        let text = read_bounded_text(&path, preferred_encoding.as_deref())?;
        Ok(format_json_impl(&text, &mode, indent_spaces, allow_comments))
    }

    /// Formats a bounded local XML file (`<= 15 MB`) directly on disk for stream promotion.
    pub fn format_xml_file(
        path: String,
        mode: String,
        indent_spaces: u32,
        preferred_encoding: Option<String>,
    ) -> Result<FormatOutcome, String> {
        let text = read_bounded_text(&path, preferred_encoding.as_deref())?;
        Ok(format_xml_impl(&text, &mode, indent_spaces))
    }
}

const MAX_FILE_FORMAT_BYTES: u64 = 15 * 1024 * 1024;

fn read_bounded_text(path: &str, preferred_encoding: Option<&str>) -> Result<String, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("读取文件信息失败: {e}"))?;
    if meta.len() > MAX_FILE_FORMAT_BYTES {
        return Err("文件超过 15 MB，大文件流式模式禁止全量格式化".to_owned());
    }
    let bytes = std::fs::read(path).map_err(|e| format!("读取文件失败: {e}"))?;
    let (decoded, _) = crate::io::decode_bytes_with_sniff(&bytes, preferred_encoding);
    let (normalized, _) = crate::io::detect_and_normalize_eol(&decoded);
    Ok(normalized)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TargetMode {
    Pretty,
    Minify,
}

fn resolve_target_mode(mode: &str, input: &str) -> TargetMode {
    if mode.eq_ignore_ascii_case("pretty") {
        TargetMode::Pretty
    } else if mode.eq_ignore_ascii_case("minify") {
        TargetMode::Minify
    } else {
        // Toggle: if buffer contains multiple non-empty lines, compress; otherwise expand.
        let non_empty_lines = input.lines().filter(|l| !l.trim().is_empty()).count();
        if non_empty_lines > 1 {
            TargetMode::Minify
        } else {
            TargetMode::Pretty
        }
    }
}

/// Strips `//` and `/* ... */` comments (preserving newlines so error line/column remain accurate)
/// and trailing commas before `}` / `]` for JSONC.
fn preprocess_jsonc(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut no_comments = Vec::with_capacity(bytes.len());
    let mut i = 0;
    let mut in_string = false;
    let mut escape = false;

    while i < bytes.len() {
        let b = bytes[i];
        if in_string {
            no_comments.push(b);
            if escape {
                escape = false;
            } else if b == b'\\' {
                escape = true;
            } else if b == b'"' {
                in_string = false;
            }
            i += 1;
            continue;
        }

        if b == b'"' {
            in_string = true;
            no_comments.push(b);
            i += 1;
            continue;
        }

        if b == b'/' && i + 1 < bytes.len() {
            let next = bytes[i + 1];
            if next == b'/' {
                i += 2;
                while i < bytes.len() && bytes[i] != b'\n' {
                    i += 1;
                }
                continue;
            }
            if next == b'*' {
                i += 2;
                while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                    if bytes[i] == b'\n' {
                        no_comments.push(b'\n');
                    }
                    i += 1;
                }
                if i + 1 < bytes.len() {
                    i += 2;
                } else {
                    i = bytes.len();
                }
                continue;
            }
        }

        no_comments.push(b);
        i += 1;
    }

    // Remove trailing commas immediately before `}` or `]` outside strings.
    let mut out = Vec::with_capacity(no_comments.len());
    let mut j = 0;
    in_string = false;
    escape = false;
    while j < no_comments.len() {
        let b = no_comments[j];
        if in_string {
            out.push(b);
            if escape {
                escape = false;
            } else if b == b'\\' {
                escape = true;
            } else if b == b'"' {
                in_string = false;
            }
            j += 1;
            continue;
        }
        if b == b'"' {
            in_string = true;
            out.push(b);
            j += 1;
            continue;
        }
        if b == b',' {
            let mut k = j + 1;
            while k < no_comments.len() && no_comments[k].is_ascii_whitespace() {
                k += 1;
            }
            if k < no_comments.len() && (no_comments[k] == b'}' || no_comments[k] == b']') {
                j += 1;
                continue;
            }
        }
        out.push(b);
        j += 1;
    }

    String::from_utf8(out).unwrap_or_else(|_| input.to_owned())
}

pub fn format_json_impl(
    input: &str,
    mode: &str,
    indent_spaces: u32,
    allow_comments: bool,
) -> FormatOutcome {
    let source = if allow_comments {
        std::borrow::Cow::Owned(preprocess_jsonc(input))
    } else {
        std::borrow::Cow::Borrowed(input)
    };

    let value: serde_json::Value = match serde_json::from_str(&source) {
        Ok(v) => v,
        Err(err) => {
            return FormatOutcome::failure("JSON", err.line() as u32, err.column() as u32);
        }
    };

    match resolve_target_mode(mode, input) {
        TargetMode::Minify => match serde_json::to_string(&value) {
            Ok(s) => FormatOutcome::success(s),
            Err(_) => FormatOutcome::failure("JSON", 1, 1),
        },
        TargetMode::Pretty => {
            let spaces = " ".repeat(indent_spaces.clamp(1, 8) as usize);
            let mut buf = Vec::with_capacity(input.len() + 64);
            let formatter = PrettyFormatter::with_indent(spaces.as_bytes());
            let mut ser = Serializer::with_formatter(&mut buf, formatter);
            if value.serialize(&mut ser).is_err() {
                return FormatOutcome::failure("JSON", 1, 1);
            }
            match String::from_utf8(buf) {
                Ok(s) => FormatOutcome::success(s),
                Err(_) => FormatOutcome::failure("JSON", 1, 1),
            }
        }
    }
}

#[derive(Debug, Clone)]
enum XmlNode {
    Decl(String),
    ProcessingInstruction { name: String, data: Option<String> },
    Comment(String),
    Cdata(String),
    Text(String),
    Element {
        name: String,
        attrs: Vec<(String, String)>,
        children: Vec<XmlNode>,
    },
}

fn format_qname(name: &OwnedName) -> String {
    match &name.prefix {
        Some(prefix) if !prefix.is_empty() => format!("{prefix}:{}", name.local_name),
        _ => name.local_name.clone(),
    }
}

fn escape_xml_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(ch),
        }
    }
    out
}

fn escape_xml_attr(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(ch),
        }
    }
    out
}

fn extract_attrs(
    attributes: Vec<OwnedAttribute>,
    namespace: &xml::namespace::Namespace,
    parent_ns: Option<&xml::namespace::Namespace>,
) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for (prefix, uri) in namespace.0.iter() {
        if prefix == "xml" || prefix == "xmlns" {
            continue;
        }
        let inherited = parent_ns.and_then(|p| p.get(prefix));
        if inherited == Some(uri.as_str()) {
            continue;
        }
        if prefix.is_empty() {
            if !uri.is_empty() {
                out.push(("xmlns".to_owned(), uri.clone()));
            }
        } else {
            out.push((format!("xmlns:{prefix}"), uri.clone()));
        }
    }
    for attr in attributes {
        out.push((format_qname(&attr.name), attr.value));
    }
    out
}

fn format_xml_open(name: &str, attrs: &[(String, String)], self_closing: bool) -> String {
    let mut s = format!("<{name}");
    for (k, v) in attrs {
        s.push(' ');
        s.push_str(k);
        s.push_str("=\"");
        s.push_str(&escape_xml_attr(v));
        s.push('"');
    }
    if self_closing {
        s.push_str(" />");
    } else {
        s.push('>');
    }
    s
}

fn render_xml_node(node: &XmlNode, depth: usize, indent_unit: Option<&str>, out: &mut String) {
    let indent = |d: usize, buf: &mut String| {
        if let Some(unit) = indent_unit {
            for _ in 0..d {
                buf.push_str(unit);
            }
        }
    };
    let push_newline = |buf: &mut String| {
        if indent_unit.is_some() && !buf.is_empty() && !buf.ends_with('\n') {
            buf.push('\n');
        }
    };

    match node {
        XmlNode::Decl(decl) => {
            push_newline(out);
            indent(depth, out);
            out.push_str(decl);
        }
        XmlNode::ProcessingInstruction { name, data } => {
            push_newline(out);
            indent(depth, out);
            match data {
                Some(d) if !d.is_empty() => out.push_str(&format!("<?{name} {d}?>")),
                _ => out.push_str(&format!("<?{name}?>")),
            }
        }
        XmlNode::Comment(c) => {
            push_newline(out);
            indent(depth, out);
            out.push_str("<!--");
            out.push_str(c);
            out.push_str("-->");
        }
        XmlNode::Cdata(data) => {
            push_newline(out);
            indent(depth, out);
            out.push_str("<![CDATA[");
            out.push_str(data);
            out.push_str("]]>");
        }
        XmlNode::Text(t) => {
            out.push_str(&escape_xml_text(t));
        }
        XmlNode::Element {
            name,
            attrs,
            children,
        } => {
            push_newline(out);
            indent(depth, out);
            if children.is_empty() {
                out.push_str(&format_xml_open(name, attrs, true));
                return;
            }
            if children.len() == 1 {
                if let XmlNode::Text(text) = &children[0] {
                    out.push_str(&format_xml_open(name, attrs, false));
                    out.push_str(&escape_xml_text(text));
                    out.push_str(&format!("</{name}>"));
                    return;
                }
            }

            out.push_str(&format_xml_open(name, attrs, false));
            for child in children {
                match child {
                    XmlNode::Text(text) => {
                        push_newline(out);
                        indent(depth + 1, out);
                        out.push_str(&escape_xml_text(text.trim()));
                    }
                    other => render_xml_node(other, depth + 1, indent_unit, out),
                }
            }
            push_newline(out);
            indent(depth, out);
            out.push_str(&format!("</{name}>"));
        }
    }
}

pub fn format_xml_impl(input: &str, mode: &str, indent_spaces: u32) -> FormatOutcome {
    let config = ParserConfig::new()
        .trim_whitespace(false)
        .ignore_comments(false)
        .cdata_to_characters(false);
    let mut reader = EventReader::new_with_config(Cursor::new(input.as_bytes()), config);

    let mut roots: Vec<XmlNode> = Vec::new();
    let mut stack: Vec<(String, Vec<(String, String)>, xml::namespace::Namespace, Vec<XmlNode>)> =
        Vec::new();
    let mut saw_root = false;

    loop {
        match reader.next() {
            Ok(XmlEvent::EndDocument) => break,
            Ok(XmlEvent::StartDocument {
                version,
                encoding,
                standalone,
            }) => {
                // Only emit XML declaration if input originally started with `<?xml`
                if input.trim_start().starts_with("<?xml") {
                    let mut decl = format!("<?xml version=\"{version}\" encoding=\"{encoding}\"");
                    if let Some(st) = standalone {
                        decl.push_str(&format!(
                            " standalone=\"{}\"",
                            if st { "yes" } else { "no" }
                        ));
                    }
                    decl.push_str("?>");
                    roots.push(XmlNode::Decl(decl));
                }
            }
            Ok(XmlEvent::ProcessingInstruction { name, data }) => {
                let node = XmlNode::ProcessingInstruction { name, data };
                if let Some((_, _, _, children)) = stack.last_mut() {
                    children.push(node);
                } else {
                    roots.push(node);
                }
            }
            Ok(XmlEvent::Comment(comment)) => {
                let node = XmlNode::Comment(comment);
                if let Some((_, _, _, children)) = stack.last_mut() {
                    children.push(node);
                } else {
                    roots.push(node);
                }
            }
            Ok(XmlEvent::CData(data)) => {
                let node = XmlNode::Cdata(data);
                if let Some((_, _, _, children)) = stack.last_mut() {
                    children.push(node);
                } else {
                    roots.push(node);
                }
            }
            Ok(XmlEvent::Characters(text)) => {
                if let Some((_, _, _, children)) = stack.last_mut() {
                    let trimmed = text.trim();
                    if !trimmed.is_empty() {
                        children.push(XmlNode::Text(text));
                    }
                }
            }
            Ok(XmlEvent::Whitespace(_)) => {}
            Ok(XmlEvent::StartElement {
                name,
                attributes,
                namespace,
            }) => {
                saw_root = true;
                let parent_ns = stack.last().map(|(_, _, ns, _)| ns);
                let attrs = extract_attrs(attributes, &namespace, parent_ns);
                stack.push((format_qname(&name), attrs, namespace, Vec::new()));
            }
            Ok(XmlEvent::EndElement { .. }) => {
                if let Some((name, attrs, _, children)) = stack.pop() {
                    let node = XmlNode::Element {
                        name,
                        attrs,
                        children,
                    };
                    if let Some((_, _, _, parent_children)) = stack.last_mut() {
                        parent_children.push(node);
                    } else {
                        roots.push(node);
                    }
                }
            }
            Err(err) => {
                let pos = err.position();
                return FormatOutcome::failure("XML", pos.row as u32 + 1, pos.column as u32 + 1);
            }
        }
    }

    if !saw_root {
        return FormatOutcome::failure("XML", 1, 1);
    }

    let target = resolve_target_mode(mode, input);
    let indent_string = " ".repeat(indent_spaces.clamp(1, 8) as usize);
    let indent_unit = match target {
        TargetMode::Pretty => Some(indent_string.as_str()),
        TargetMode::Minify => None,
    };

    let mut out = String::with_capacity(input.len() + 64);
    for node in &roots {
        render_xml_node(node, 0, indent_unit, &mut out);
    }
    FormatOutcome::success(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_pretty_minify_toggle_and_jsonc_work() {
        let compact = r#"{"b":2,"a":{"x":1}}"#;
        let pretty = format_json_impl(compact, "pretty", 2, false);
        assert!(pretty.ok);
        assert!(pretty.text.contains("  \"a\": {\n    \"x\": 1\n  }"));

        let minified = format_json_impl(&pretty.text, "minify", 2, false);
        assert!(minified.ok);
        assert!(!minified.text.contains('\n'));

        let toggled_back = format_json_impl(&minified.text, "toggle", 4, false);
        assert!(toggled_back.ok);
        assert!(toggled_back.text.contains("    \"x\": 1"));

        let jsonc = "{\n  // url check https://example.com\n  \"name\": \"readtxt\",\n}";
        let parsed = format_json_impl(jsonc, "minify", 2, true);
        assert!(parsed.ok);
        assert_eq!(parsed.text, r#"{"name":"readtxt"}"#);
    }

    #[test]
    fn json_error_reports_exact_line_and_column() {
        let bad = "{\n  \"a\": 1,\n  \"b\": }\n";
        let res = format_json_impl(bad, "pretty", 2, false);
        assert!(!res.ok);
        assert_eq!(res.error_line, Some(3));
        assert!(res.error_column.is_some());
        assert!(
            res.error_message
                .as_deref()
                .unwrap_or_default()
                .contains("JSON 语法错误: 第 3 行")
        );
    }

    #[test]
    fn xml_pretty_minify_toggle_and_errors_work() {
        let raw = r#"<?xml version="1.0" encoding="UTF-8"?><root id="1"><item>hello</item><empty/></root>"#;
        let pretty = format_xml_impl(raw, "pretty", 2);
        assert!(pretty.ok);
        assert!(pretty.text.contains("\n  <item>hello</item>"));
        assert!(pretty.text.contains("\n  <empty />"));

        let minified = format_xml_impl(&pretty.text, "minify", 2);
        assert!(minified.ok);
        assert!(!minified.text.contains('\n'));
        assert!(minified.text.contains("<item>hello</item>"));

        let bad_xml = "<root>\n  <unclosed>\n</root>";
        let err = format_xml_impl(bad_xml, "pretty", 2);
        assert!(!err.ok);
        assert_eq!(err.error_line, Some(3));
        assert!(
            err.error_message
                .as_deref()
                .unwrap_or_default()
                .contains("XML 语法错误: 第 3 行")
        );
    }
}
