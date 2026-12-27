//! Port of packages/core/src/theme-import/rich-html.ts (richTextHtml): Lexical JSON -> HTML.
use serde_json::Value;

fn escape_html(s: &str, out: &mut String) {
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
}

fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    escape_html(s, &mut o);
    o
}

/// Only web and mail links; anything else becomes `#`.
/// JS: /^(https?:|mailto:|tel:|\/(?!\/)|#)/i.test(url.trim()) ? url : '#'
fn safe_url(url: &str) -> &str {
    // JS String.prototype.trim strips Unicode whitespace; char::is_whitespace is close enough.
    let t = url.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let lower: String = t.chars().take(7).collect::<String>().to_ascii_lowercase();
    let ok = lower.starts_with("http:")
        || lower.starts_with("https:")
        || lower.starts_with("mailto:")
        || lower.starts_with("tel:")
        || lower.starts_with('#')
        || (t.starts_with('/') && !t[1..].starts_with('/'));
    if ok {
        url
    } else {
        "#"
    }
}

fn str_of<'a>(n: &'a Value, k: &str) -> Option<&'a str> {
    n.get(k).and_then(|v| v.as_str())
}

fn format_text(n: &Value, out: &mut String) {
    let mut html = esc(str_of(n, "text").unwrap_or(""));
    // typeof format === 'number' ? format : 0 ; bit ops in JS go through ToInt32.
    let f: i64 = match n.get("format") {
        Some(Value::Number(x)) => x.as_f64().map(|f| f as i64).unwrap_or(0),
        _ => 0,
    };
    if f & 16 != 0 {
        html = format!("<code>{html}</code>");
    }
    if f & 1 != 0 {
        html = format!("<strong>{html}</strong>");
    }
    if f & 2 != 0 {
        html = format!("<em>{html}</em>");
    }
    if f & 4 != 0 {
        html = format!("<s>{html}</s>");
    }
    if f & 8 != 0 {
        html = format!("<u>{html}</u>");
    }
    out.push_str(&html);
}

fn inner(n: &Value, out: &mut String) {
    if let Some(Value::Array(children)) = n.get("children") {
        for c in children {
            render(c, out);
        }
    }
}

fn render(n: &Value, out: &mut String) {
    let ty = str_of(n, "type");
    match ty {
        Some("root") => inner(n, out),
        Some("text") => format_text(n, out),
        Some("linebreak") => out.push_str("<br>"),
        Some("paragraph") => {
            out.push_str("<p>");
            inner(n, out);
            out.push_str("</p>");
        }
        Some("heading") => {
            let tag = match str_of(n, "tag") {
                Some(t @ ("h1" | "h2" | "h3" | "h4" | "h5" | "h6")) => t,
                _ => "h2",
            };
            out.push('<');
            out.push_str(tag);
            out.push('>');
            inner(n, out);
            out.push_str("</");
            out.push_str(tag);
            out.push('>');
        }
        Some("quote") => {
            out.push_str("<blockquote>");
            inner(n, out);
            out.push_str("</blockquote>");
        }
        Some("list") => {
            let tag = if str_of(n, "listType") == Some("number") { "ol" } else { "ul" };
            out.push('<');
            out.push_str(tag);
            out.push('>');
            inner(n, out);
            out.push_str("</");
            out.push_str(tag);
            out.push('>');
        }
        Some("listitem") => {
            out.push_str("<li>");
            inner(n, out);
            out.push_str("</li>");
        }
        Some("link") | Some("autolink") => {
            // node.url ?? '#': a non-string url would be String()-ed in JS; ignore that edge.
            let url = str_of(n, "url").unwrap_or("#");
            out.push_str("<a href=\"");
            escape_html(safe_url(url), out);
            out.push_str("\">");
            inner(n, out);
            out.push_str("</a>");
        }
        Some("image") => {
            if let Some(src) = str_of(n, "src").filter(|s| !s.is_empty()) {
                out.push_str("<img src=\"");
                escape_html(safe_url(src), out);
                out.push_str("\" alt=\"");
                escape_html(str_of(n, "altText").unwrap_or(""), out);
                out.push_str("\">");
            }
        }
        _ => inner(n, out),
    }
}

/// Our rich text as HTML; a plain string becomes one escaped paragraph.
pub fn rich_text_html(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(s)) => {
            if s.is_empty() {
                String::new()
            } else {
                format!("<p>{}</p>", esc(s))
            }
        }
        Some(v @ Value::Object(_)) | Some(v @ Value::Array(_)) => match v.get("root") {
            Some(root) if !root.is_null() && root != &Value::Bool(false) => {
                let mut out = String::new();
                render(root, &mut out);
                out
            }
            _ => String::new(),
        },
        _ => String::new(),
    }
}
