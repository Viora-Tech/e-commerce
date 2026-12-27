//! HTML filters: `escape`, `xml_escape`, `escape_once`, `newline_to_br`, `strip_html`.

use crate::liquid::engine::Engine;
use crate::liquid::value::{stringify, Value};

pub fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&#34;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let tail = &rest[i..];
        let mut done = false;
        for (ent, ch) in [("&amp;", '&'), ("&lt;", '<'), ("&gt;", '>'), ("&#34;", '"'), ("&#39;", '\'')] {
            if tail.starts_with(ent) {
                out.push(ch);
                rest = &tail[ent.len()..];
                done = true;
                break;
            }
        }
        if !done {
            out.push('&');
            rest = &tail[1..];
        }
    }
    out.push_str(rest);
    out
}

/// Line breaks (`\r?\n`) replaced by `rep`.
pub fn replace_newlines(s: &str, rep: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' && chars.peek() == Some(&'\n') {
            chars.next();
            out.push_str(rep);
        } else if c == '\n' {
            out.push_str(rep);
        } else {
            out.push(c);
        }
    }
    out
}

/// LiquidJS's `strip_html`: script/style/comment blocks, then any `<...>`.
pub fn strip_html(s: &str) -> String {
    let mut blocks: Vec<(&str, &str)> = vec![("<script", "</script>"), ("<style", "</style>"), ("<!--", "-->"), ("<", ">")];
    let mut out = String::new();
    let mut i = 0;
    while i < s.len() {
        let Some(off) = s[i..].find('<') else {
            out.push_str(&s[i..]);
            return out;
        };
        let lt = i + off;
        out.push_str(&s[i..lt]);
        let mut j = 0;
        while j < blocks.len() {
            let (opener, closer) = blocks[j];
            if !s[lt..].starts_with(opener) {
                j += 1;
                continue;
            }
            let from = lt + opener.len();
            if let Some(e) = s[from..].find(closer) {
                i = from + e + closer.len();
                break;
            }
            blocks.remove(j);
        }
        if i <= lt {
            out.push_str(&s[lt..]);
            return out;
        }
    }
    out
}

/// `escape` as a filter: a string with nothing to escape is returned as it is (no copy).
fn escape_value(v: Value) -> Value {
    if let Value::Str(s) = &v {
        if !s.bytes().any(|b| matches!(b, b'&' | b'<' | b'>' | b'"' | b'\'')) {
            return v;
        }
    }
    Value::from(escape(&stringify(&v)))
}

pub fn register(e: &mut Engine) {
    e.register_filter("escape", |_, v, _| Ok(escape_value(v)));
    e.register_filter("xml_escape", |_, v, _| Ok(escape_value(v)));
    e.register_filter("escape_once", |_, v, _| Ok(Value::from(escape(&unescape(&stringify(&v))))));
    e.register_filter("newline_to_br", |_, v, _| Ok(Value::from(replace_newlines(&stringify(&v), "<br />\n"))));
    e.register_filter("strip_html", |_, v, _| Ok(Value::from(strip_html(&stringify(&v)))));
}
