//! How a `.section` file splits into front matter, HTML body and its trailing `<style>`, and how
//! that CSS is scoped to the section's wrapper class. Port of
//! `packages/theme-format/src/{section-file,scope-css}.ts` (same rules, same messages), checked
//! by the shared fixtures.

use super::front_matter::{js_trim, js_trim_end, parse_front_matter, split_lines, FormatError, SectionSchema};

#[derive(Clone, Debug)]
pub struct SectionFile {
    pub schema: SectionSchema,
    /// The HTML between the closing `---` and the `<style>`.
    pub body: String,
    /// The CSS inside the trailing `<style>`, unscoped; empty when there is none.
    pub style: String,
    /// 1-based file line the body starts on (template errors are moved by it).
    pub body_line: usize,
    pub errors: Vec<FormatError>,
}

/// `/<style>([\s\S]*?)<\/style>\s*$/`: the first `<style>` whose closing tag ends the text
/// (only whitespace after it). Returns (start of `<style>`, inner CSS).
fn style_at_end(rest: &str) -> Option<(usize, &str)> {
    let mut from = 0;
    while let Some(open) = rest[from..].find("<style>").map(|i| i + from) {
        let inner_start = open + "<style>".len();
        // Lazy `*?`, then `</style>\s*$`: the first closing tag that only whitespace follows.
        let mut search = inner_start;
        while let Some(close) = rest[search..].find("</style>").map(|i| i + search) {
            let after = &rest[close + "</style>".len()..];
            if js_trim(after).is_empty() {
                return Some((open, &rest[inner_start..close]));
            }
            search = close + 1;
        }
        from = open + 1;
    }
    None
}

/// Splits and parses a whole `.section` file (`parseSectionFile`). Never fails.
pub fn parse_section_file(source: &str) -> SectionFile {
    let text = source.strip_prefix('\u{FEFF}').unwrap_or(source);
    let lines = split_lines(text);
    if lines.first().map(|l| js_trim(l)) != Some("---") {
        return SectionFile {
            schema: SectionSchema::default(),
            body: text.to_string(),
            style: String::new(),
            body_line: 1,
            errors: vec![FormatError {
                line: 1,
                column: 1,
                message: "A section file starts with a line of three dashes (---), then its settings, then another ---.".into(),
            }],
        };
    }
    let close = lines.iter().enumerate().position(|(i, l)| i > 0 && js_trim(l) == "---");
    let Some(close) = close else {
        let parsed = parse_front_matter(&lines[1..].join("\n"), 2);
        let mut errors = parsed.errors;
        errors.push(FormatError {
            line: 1,
            column: 1,
            message: "The settings at the top are never closed. Add a line of three dashes (---) after them.".into(),
        });
        return SectionFile { schema: parsed.schema, body: String::new(), style: String::new(), body_line: lines.len() + 1, errors };
    };
    let parsed = parse_front_matter(&lines[1..close].join("\n"), 2);
    let rest = lines[close + 1..].join("\n");
    let (body, style) = match style_at_end(&rest) {
        Some((at, css)) => (js_trim_end(&rest[..at]).to_string(), js_trim(css).to_string()),
        None => (js_trim_end(&rest).to_string(), String::new()),
    };
    SectionFile { schema: parsed.schema, body, style, body_line: close + 2, errors: parsed.errors }
}

/// The class a section file's CSS is scoped to: `hero.section` → `s-hero` (`scopeClass`).
pub fn scope_class(file_name: &str) -> String {
    let base = file_name.rsplit(['/', '\\']).next().unwrap_or(file_name);
    let base = base.strip_suffix(".section").unwrap_or(base);
    let clean: String = base.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '-' }).collect();
    format!("s-{clean}")
}

const RECURSE: [&str; 5] = ["media", "supports", "container", "layer", "document"];

/// Byte index of the `}` matching the `{` at `open`, skipping strings.
fn matching(css: &str, open: usize) -> usize {
    let b = css.as_bytes();
    let mut depth = 0i32;
    let mut i = open;
    while i < b.len() {
        let c = b[i];
        if c == b'"' || c == b'\'' {
            match css[i + 1..].find(c as char) {
                Some(end) => i = i + 1 + end,
                None => return css.len(),
            }
        } else if c == b'{' {
            depth += 1;
        } else if c == b'}' {
            depth -= 1;
            if depth == 0 {
                return i;
            }
        }
        i += 1;
    }
    css.len()
}

fn split_selectors(list: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut start = 0;
    for (i, c) in list.char_indices() {
        match c {
            '(' | '[' => depth += 1,
            ')' | ']' => depth -= 1,
            ',' if depth == 0 => {
                out.push(list[start..i].to_string());
                start = i + 1;
            }
            _ => {}
        }
    }
    out.push(list[start..].to_string());
    out.into_iter().map(|s| js_trim(&s).to_string()).filter(|s| !s.is_empty()).collect()
}

fn scope_selector(sel: &str, scope: &str) -> String {
    if sel.contains(":scope") {
        return sel.replace(":scope", scope);
    }
    for own in [":root", "html", "body"] {
        if let Some(rest) = sel.strip_prefix(own) {
            if !rest.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
                return format!("{scope}{rest}");
            }
        }
    }
    format!("{scope} {sel}")
}

fn scope_block(css: &str, scope: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut i = 0;
    while i < css.len() {
        let brace = css[i..].find('{').map(|x| x + i);
        let semi = css[i..].find(';').map(|x| x + i);
        if brace.is_none() && semi.is_none() {
            break;
        }
        if let Some(s) = semi {
            if brace.is_none_or(|b| s < b) {
                let stmt = js_trim(&css[i..s]);
                if !stmt.is_empty() {
                    out.push(format!("{stmt};"));
                }
                i = s + 1;
                continue;
            }
        }
        let brace = brace.unwrap_or(css.len());
        let prelude = js_trim(&css[i..brace]);
        let close = matching(css, brace);
        let inner = js_trim(css.get(brace + 1..close).unwrap_or(""));
        i = close + 1;
        if let Some(at) = prelude.strip_prefix('@') {
            let name: String = at.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect::<String>().to_lowercase();
            if RECURSE.contains(&name.as_str()) {
                out.push(format!("{prelude}{{{}}}", scope_block(inner, scope)));
            } else {
                out.push(format!("{prelude}{{{inner}}}"));
            }
        } else if !prelude.is_empty() {
            let dot = format!(".{scope}");
            let sels: Vec<String> = split_selectors(prelude).iter().map(|s| scope_selector(s, &dot)).collect();
            out.push(format!("{}{{{inner}}}", sels.join(",")));
        }
    }
    out.join("\n")
}

/// `css` with every rule scoped to `.{scope}` (`scopeCss`).
pub fn scope_css(css: &str, scope: &str) -> String {
    let mut clean = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(start) = rest.find("/*") {
        match rest[start + 2..].find("*/") {
            Some(end) => {
                clean.push_str(&rest[..start]);
                rest = &rest[start + 2 + end + 2..];
            }
            None => break,
        }
    }
    clean.push_str(rest);
    scope_block(&clean, scope)
}
