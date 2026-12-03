//! Safe top-level Markdown block chunker for virtualized `<List>` rendering.
//! Never splits fenced code blocks (` ``` ` / `~~~`), GFM tables, or blockquotes mid-block.

use nsh_core::prelude::*;

/// Target character budget when packing adjacent small non-heading blocks into one list item.
const TARGET_CHUNK_BYTES: usize = 650;
/// Cap for a single merged chunk (a larger atomic block such as a long code fence stays intact).
const MAX_PACKED_CHUNK_BYTES: usize = 1400;

/// Native Markdown structural chunker exported to TSX.
#[module]
pub struct MarkdownChunker;

#[module]
impl MarkdownChunker {
    /// Splits `markdown` into top-level structural chunks suitable for virtualized `<List>` rows.
    pub fn split_blocks(markdown: String) -> Vec<String> {
        split_markdown_blocks(&markdown)
    }
}

/// Splits Markdown text into safe top-level blocks without breaking fences, tables, or blockquotes.
pub fn split_markdown_blocks(input: &str) -> Vec<String> {
    if input.trim().is_empty() {
        return Vec::new();
    }

    let normalized;
    let src = if input.contains('\r') {
        normalized = input.replace("\r\n", "\n").replace('\r', "\n");
        normalized.as_str()
    } else {
        input
    };

    let lines: Vec<&str> = src.lines().collect();
    let atomic = extract_atomic_blocks(&lines);
    pack_atomic_blocks(atomic)
}

#[derive(Debug, Clone)]
struct AtomicBlock {
    text: String,
    starts_with_heading: bool,
    atomic_only: bool,
}

fn extract_atomic_blocks(lines: &[&str]) -> Vec<AtomicBlock> {
    let mut blocks: Vec<AtomicBlock> = Vec::new();
    let mut i = 0usize;

    while i < lines.len() {
        let line = lines[i];
        if line.trim().is_empty() {
            i += 1;
            continue;
        }

        // 1. Fenced code block (``` or ~~~) — never split before its matching closing fence.
        if let Some((fence_ch, fence_len)) = parse_fence_open(line) {
            let start = i;
            i += 1;
            while i < lines.len() {
                if is_fence_close(lines[i], fence_ch, fence_len) {
                    i += 1;
                    break;
                }
                i += 1;
            }
            blocks.push(AtomicBlock {
                text: lines[start..i].join("\n"),
                starts_with_heading: false,
                atomic_only: true,
            });
            continue;
        }

        // 2. ATX heading (# ...): single block, triggers a clean chunk break before itself.
        if is_atx_heading(line) {
            blocks.push(AtomicBlock {
                text: line.to_owned(),
                starts_with_heading: true,
                atomic_only: false,
            });
            i += 1;
            continue;
        }

        // 3. Thematic break (---, ***, ___)
        if is_thematic_break(line) {
            blocks.push(AtomicBlock {
                text: line.to_owned(),
                starts_with_heading: false,
                atomic_only: false,
            });
            i += 1;
            continue;
        }

        // 4. GFM table (header row + separator row + consecutive pipe rows) — never split mid-table.
        if i + 1 < lines.len() && line.contains('|') && is_table_separator(lines[i + 1]) {
            let start = i;
            i += 2;
            while i < lines.len() && !lines[i].trim().is_empty() && lines[i].contains('|') {
                i += 1;
            }
            blocks.push(AtomicBlock {
                text: lines[start..i].join("\n"),
                starts_with_heading: false,
                atomic_only: true,
            });
            continue;
        }

        // 5. Blockquote (> ...) — consume full contiguous quote block (including nested fences).
        if line.trim_start().starts_with('>') {
            let start = i;
            i += 1;
            while i < lines.len() {
                let cur = lines[i];
                if cur.trim().is_empty() {
                    break;
                }
                if cur.trim_start().starts_with('>') || (!is_block_starter(cur) && parse_fence_open(cur).is_none()) {
                    i += 1;
                } else {
                    break;
                }
            }
            blocks.push(AtomicBlock {
                text: lines[start..i].join("\n"),
                starts_with_heading: false,
                atomic_only: false,
            });
            continue;
        }

        // 6. List block (-, *, +, 1.) — group tight items cleanly; cap mega-lists on top-level item boundaries.
        if is_list_item_start(line) {
            let start = i;
            i += 1;
            let mut top_items = 1usize;
            while i < lines.len() {
                let cur = lines[i];
                if cur.trim().is_empty() {
                    // Check if next non-empty line is an indented continuation or another list item of a tight/loose block.
                    if i + 1 < lines.len()
                        && (is_indented(lines[i + 1]) || is_list_item_start(lines[i + 1]))
                        && top_items < 12
                    {
                        i += 1;
                        continue;
                    }
                    break;
                }
                if parse_fence_open(cur).is_some() {
                    // Nested fenced code inside list item: consume until closing fence so it's never severed.
                    if let Some((f_ch, f_len)) = parse_fence_open(cur) {
                        i += 1;
                        while i < lines.len() {
                            if is_fence_close(lines[i], f_ch, f_len) {
                                i += 1;
                                break;
                            }
                            i += 1;
                        }
                        continue;
                    }
                }
                if is_list_item_start(cur) && !is_indented(cur) {
                    if top_items >= 12 {
                        break;
                    }
                    top_items += 1;
                } else if is_atx_heading(cur) || is_thematic_break(cur) {
                    break;
                }
                i += 1;
            }
            blocks.push(AtomicBlock {
                text: lines[start..i].join("\n"),
                starts_with_heading: false,
                atomic_only: false,
            });
            continue;
        }

        // 7. Regular paragraph (plus optional Setext heading underline `===` / `---`).
        let start = i;
        i += 1;
        while i < lines.len() {
            let cur = lines[i];
            if cur.trim().is_empty() {
                break;
            }
            if is_setext_underline(cur) && i == start + 1 {
                i += 1;
                break;
            }
            if parse_fence_open(cur).is_some()
                || is_atx_heading(cur)
                || cur.trim_start().starts_with('>')
                || is_list_item_start(cur)
                || (i + 1 < lines.len() && cur.contains('|') && is_table_separator(lines[i + 1]))
            {
                break;
            }
            i += 1;
        }
        let is_setext = i == start + 2 && is_setext_underline(lines[start + 1]);
        blocks.push(AtomicBlock {
            text: lines[start..i].join("\n"),
            starts_with_heading: is_setext,
            atomic_only: false,
        });
    }

    blocks
}

fn pack_atomic_blocks(atomic: Vec<AtomicBlock>) -> Vec<String> {
    let mut chunks: Vec<String> = Vec::new();
    let mut buf = String::new();

    for block in atomic {
        let block_len = block.text.len();

        if block.atomic_only || block_len >= TARGET_CHUNK_BYTES {
            if !buf.is_empty() {
                chunks.push(std::mem::take(&mut buf));
            }
            chunks.push(block.text);
            continue;
        }

        // Start a fresh chunk on headings so sections align cleanly, unless buf is empty.
        let would_exceed = !buf.is_empty() && (buf.len() + 2 + block_len > MAX_PACKED_CHUNK_BYTES);
        let flush_before_heading = block.starts_with_heading && !buf.is_empty();
        if would_exceed || flush_before_heading {
            chunks.push(std::mem::take(&mut buf));
        }

        if !buf.is_empty() {
            buf.push_str("\n\n");
        }
        buf.push_str(&block.text);

        if buf.len() >= TARGET_CHUNK_BYTES {
            chunks.push(std::mem::take(&mut buf));
        }
    }

    if !buf.is_empty() {
        chunks.push(buf);
    }

    chunks
}

fn parse_fence_open(line: &str) -> Option<(char, usize)> {
    let trimmed = trim_up_to_3_spaces(line);
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = trimmed.chars().take_while(|&c| c == first).count();
    if count < 3 {
        return None;
    }
    // Backtick info strings cannot contain another backtick (CommonMark §4.5).
    if first == '`' && trimmed[count..].contains('`') {
        return None;
    }
    Some((first, count))
}

fn is_fence_close(line: &str, fence_ch: char, min_len: usize) -> bool {
    let trimmed = trim_up_to_3_spaces(line);
    let count = trimmed.chars().take_while(|&c| c == fence_ch).count();
    if count < min_len {
        return false;
    }
    trimmed[count..].trim().is_empty()
}

fn trim_up_to_3_spaces(line: &str) -> &str {
    let mut spaces = 0usize;
    for b in line.bytes() {
        if b == b' ' && spaces < 3 {
            spaces += 1;
        } else {
            break;
        }
    }
    &line[spaces..]
}

fn is_atx_heading(line: &str) -> bool {
    let trimmed = trim_up_to_3_spaces(line);
    let hashes = trimmed.bytes().take_while(|&b| b == b'#').count();
    if !(1..=6).contains(&hashes) {
        return false;
    }
    trimmed[hashes..].is_empty() || trimmed[hashes..].starts_with(' ') || trimmed[hashes..].starts_with('\t')
}

fn is_thematic_break(line: &str) -> bool {
    let trimmed = trim_up_to_3_spaces(line).trim();
    if trimmed.len() < 3 {
        return false;
    }
    let mut marker: Option<char> = None;
    let mut count = 0usize;
    for ch in trimmed.chars() {
        if ch == ' ' || ch == '\t' {
            continue;
        }
        if ch != '-' && ch != '*' && ch != '_' {
            return false;
        }
        if let Some(m) = marker {
            if m != ch {
                return false;
            }
        } else {
            marker = Some(ch);
        }
        count += 1;
    }
    count >= 3
}

fn is_setext_underline(line: &str) -> bool {
    let trimmed = trim_up_to_3_spaces(line).trim();
    !trimmed.is_empty()
        && (trimmed.chars().all(|c| c == '=') || trimmed.chars().all(|c| c == '-'))
}

fn is_table_separator(line: &str) -> bool {
    let trimmed = line.trim();
    if !trimmed.contains('-') {
        return false;
    }
    let inner = trimmed.strip_prefix('|').unwrap_or(trimmed);
    let inner = inner.strip_suffix('|').unwrap_or(inner);
    let mut has_cell = false;
    for cell in inner.split('|') {
        let c = cell.trim();
        if c.is_empty() {
            return false;
        }
        let body = c.strip_prefix(':').unwrap_or(c);
        let body = body.strip_suffix(':').unwrap_or(body);
        if body.is_empty() || !body.chars().all(|ch| ch == '-') {
            return false;
        }
        has_cell = true;
    }
    has_cell
}

fn is_list_item_start(line: &str) -> bool {
    let trimmed = line.trim_start();
    if trimmed.starts_with("- ")
        || trimmed.starts_with("* ")
        || trimmed.starts_with("+ ")
        || trimmed == "-"
        || trimmed == "*"
        || trimmed == "+"
    {
        return true;
    }
    let digits = trimmed.bytes().take_while(|b| b.is_ascii_digit()).count();
    if (1..=9).contains(&digits) {
        let rest = &trimmed[digits..];
        return rest.starts_with(". ") || rest.starts_with(") ");
    }
    false
}

fn is_indented(line: &str) -> bool {
    line.starts_with("  ") || line.starts_with('\t')
}

fn is_block_starter(line: &str) -> bool {
    is_atx_heading(line) || is_thematic_break(line) || is_list_item_start(line)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_fenced_code_blocks_with_blank_lines_and_tables_intact() {
        let doc = "\
# Title 1

Intro paragraph before fence.

```rust
fn main() {
    println!(\"line 1\");

    println!(\"line 2 after blank\");
}
```

## Table Section

| Col A | Col B |
| :--- | ---: |
| row 1 | 100 |
| row 2 | 200 |

> Quote line 1
> Quote line 2

# Title 2

Closing text.
";
        let chunks = split_markdown_blocks(doc);
        assert!(chunks.len() >= 4);

        let fence_chunk = chunks
            .iter()
            .find(|c| c.contains("```rust"))
            .expect("fence chunk present");
        assert!(fence_chunk.contains("line 1"));
        assert!(fence_chunk.contains("line 2 after blank"));
        assert!(fence_chunk.trim_end().ends_with("```"));

        let table_chunk = chunks
            .iter()
            .find(|c| c.contains("| Col A | Col B |"))
            .expect("table chunk present");
        assert!(table_chunk.contains("| row 1 | 100 |"));
        assert!(table_chunk.contains("| row 2 | 200 |"));

        let quote_chunk = chunks
            .iter()
            .find(|c| c.contains("> Quote line 1"))
            .expect("quote chunk present");
        assert!(quote_chunk.contains("> Quote line 2"));
    }

    #[test]
    fn handles_tilde_fences_nested_backticks_and_long_documents() {
        let mut doc = String::new();
        doc.push_str("~~~markdown\n# Not a top heading\n\n```ts\nconst x = 1;\n```\n~~~\n\n");
        for i in 0..120 {
            doc.push_str(&format!(
                "## Section {i}\n\nParagraph {i} with details and links.\n\n- item a\n- item b\n\n"
            ));
        }

        let chunks = split_markdown_blocks(&doc);
        assert!(chunks[0].starts_with("~~~markdown"));
        assert!(chunks[0].trim_end().ends_with("~~~"));
        assert!(chunks.len() >= 60);
    }
}
