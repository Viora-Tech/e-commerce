//! `asLexical` + `lexicalToHtml` (packages/blocks/src/lexical-html.ts): body copy saved by the
//! retired Lexical field (JSON, as an object or a JSON string) written as the richtext HTML that
//! `richtextHtml` then runs through the allow-list (`sanitize.rs`). Byte-equal on
//! `generated/lexical-html-cases.json` (`tools/page_parity/gen_lexical_html.ts`, the real TS).
//!
//! Where the TS would throw (a `null` node, `children` that is not an array), or where `JSON.parse`
//! would read a string `serde_json` cannot (lone surrogate escapes, numbers past f64, deep
//! nesting), the answer is `Err` / `Unsure` and the page hands back to Next.
use crate::pages::render::own::richtext::{sanitize_href, sanitize_image_src};
use serde_json::Value as Json;

/// What `asLexical` makes of a stored value.
pub enum Lexical {
    /// A Lexical document (`{ root: { type: "root", ... } }`).
    Doc(Json),
    /// Anything else: plain text, HTML, other JSON.
    Not,
    /// A string `JSON.parse` may read differently from `serde_json`.
    Unsure,
}

/// JavaScript `String.prototype.trimStart` (Unicode white space and U+FEFF).
fn js_trim_start(s: &str) -> &str {
    s.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

fn is_doc(v: &Json) -> bool {
    v.get("root").is_some_and(|r| r.is_object() && r.get("type").and_then(Json::as_str) == Some("root"))
}

/// `asLexical` for a stored string.
pub fn as_lexical_str(value: &str) -> Lexical {
    if !js_trim_start(value).starts_with('{') {
        return Lexical::Not;
    }
    match serde_json::from_str::<Json>(value) {
        Ok(v) if is_doc(&v) => Lexical::Doc(v),
        Ok(_) => Lexical::Not,
        Err(e) => {
            // Where `JSON.parse` succeeds but serde_json does not; other syntax errors fail both.
            let m = e.to_string();
            if ["surrogate", "hex escape", "code point", "recursion", "out of range"].iter().any(|k| m.contains(k)) {
                Lexical::Unsure
            } else {
                Lexical::Not
            }
        }
    }
}

/// `asLexical` for a stored value that is not a string (an object saved as it was).
pub fn as_lexical_value(value: &Json) -> Option<&Json> {
    is_doc(value).then_some(value)
}

/// `escapeHtml`: `&`, `<`, `>` and `"` (not `'`).
fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
    out
}

/// A string property (`typeof node.x === 'string'`).
fn s<'a>(n: &'a Json, k: &str) -> Option<&'a str> {
    n.get(k).and_then(Json::as_str)
}

/// `node.children ?? []`; `Err` where `.map` would throw (a `null` node, children not an array).
fn kids(n: &Json) -> Result<&[Json], ()> {
    match n {
        Json::Null => Err(()),
        Json::Object(m) => match m.get("children") {
            None | Some(Json::Null) => Ok(&[]),
            Some(Json::Array(a)) => Ok(a.as_slice()),
            Some(_) => Err(()),
        },
        // A primitive or an array has no `children`.
        _ => Ok(&[]),
    }
}

/// ECMAScript ToInt32 (what `format & IS_BOLD` applies to the number).
fn to_int32(x: f64) -> i32 {
    if !x.is_finite() {
        return 0;
    }
    x.trunc().rem_euclid(4_294_967_296.0) as u64 as u32 as i32
}

/// `Math.round` for a positive number.
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

fn text_html(n: &Json) -> String {
    let format = n.get("format").and_then(Json::as_f64).map(to_int32).unwrap_or(0);
    let mut html = escape(s(n, "text").unwrap_or(""));
    if format & 4 != 0 {
        html = format!("<s>{html}</s>");
    }
    if format & 8 != 0 {
        html = format!("<u>{html}</u>");
    }
    if format & 2 != 0 {
        html = format!("<em>{html}</em>");
    }
    if format & 1 != 0 {
        html = format!("<strong>{html}</strong>");
    }
    html
}

fn plain_text(n: &Json) -> Result<String, ()> {
    if n.is_null() {
        return Err(());
    }
    if let Some(t) = s(n, "text") {
        return Ok(escape(t));
    }
    if s(n, "type") == Some("linebreak") {
        return Ok("<br>".into());
    }
    kids(n)?.iter().map(plain_text).collect()
}

fn positive(n: &Json, k: &str) -> Option<f64> {
    n.get(k).and_then(Json::as_f64).filter(|v| *v > 0.0)
}

fn image_html(n: &Json) -> String {
    let src = sanitize_image_src(s(n, "src").unwrap_or(""));
    if src.is_empty() {
        return String::new();
    }
    let alt = s(n, "altText").unwrap_or("");
    let dim = |k: &str, attr: &str| {
        positive(n, k).map(|v| format!(" {attr}=\"{}\"", crate::liquid::value::num_to_string(js_round(v)))).unwrap_or_default()
    };
    format!("<img src=\"{}\" alt=\"{}\"{}{}>", escape(src), escape(alt), dim("width", "width"), dim("height", "height"))
}

/// `isYouTubeId`: `/^[a-zA-Z0-9_-]{6,20}$/`.
fn youtube_id(v: Option<&Json>) -> Option<&str> {
    let id = v?.as_str()?;
    ((6..=20).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')).then_some(id)
}

fn heading_tag(tag: Option<&str>) -> &'static str {
    match tag {
        Some("h3") => "h3",
        Some("h4" | "h5" | "h6") => "h4",
        _ => "h2",
    }
}

fn inner(n: &Json) -> Result<String, ()> {
    kids(n)?.iter().map(node_html).collect()
}

fn node_html(n: &Json) -> Result<String, ()> {
    if n.is_null() {
        return Err(());
    }
    Ok(match s(n, "type").unwrap_or("") {
        "text" => text_html(n),
        "linebreak" => "<br>".into(),
        "tab" => " ".into(),
        "paragraph" => {
            let i = inner(n)?;
            format!("<p>{}</p>", if i.is_empty() { "<br>" } else { &i })
        }
        "heading" => {
            let tag = heading_tag(s(n, "tag"));
            format!("<{tag}>{}</{tag}>", inner(n)?)
        }
        "quote" => format!("<blockquote><p>{}</p></blockquote>", inner(n)?),
        "list" => {
            let tag = if s(n, "listType") == Some("number") { "ol" } else { "ul" };
            format!("<{tag}>{}</{tag}>", inner(n)?)
        }
        "listitem" => format!("<li>{}</li>", inner(n)?),
        "link" | "autolink" => {
            let href = sanitize_href(s(n, "url").unwrap_or(""));
            if href.is_empty() {
                return inner(n);
            }
            let target = if s(n, "target") == Some("_blank") { " target=\"_blank\" rel=\"noopener noreferrer\"" } else { "" };
            format!("<a href=\"{}\"{target}>{}</a>", escape(&href), inner(n)?)
        }
        "horizontalrule" => "<hr>".into(),
        "code" => format!("<p>{}</p>", plain_text(n)?),
        "tablerow" => format!("<p>{}</p>", kids(n)?.iter().map(plain_text).collect::<Result<Vec<_>, _>>()?.join(" · ")),
        "collapsible-title" => format!("<p><strong>{}</strong></p>", plain_text(n)?),
        "image" => image_html(n),
        "youtube" => match youtube_id(n.get("videoID")) {
            Some(id) => {
                let url = format!("https://www.youtube.com/watch?v={id}");
                format!("<p><a href=\"{url}\">{url}</a></p>")
            }
            None => String::new(),
        },
        _ => inner(n)?,
    })
}

/// `lexicalToHtml`: a Lexical document as richtext HTML (not yet sanitised); `Err` where the TS
/// throws.
pub fn to_html(doc: &Json) -> Result<String, ()> {
    inner(&doc["root"])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pages::render::main_product::sanitize::{lexical_html, richtext_html};

    const THROW: &str = "<THROW>";

    /// `richtextHtml` for any stored value, as this port answers it.
    fn rust_richtext(input: &Json) -> Option<String> {
        match input {
            Json::String(t) => richtext_html(t),
            v => match as_lexical_value(v) {
                Some(doc) => lexical_html(doc),
                // `typeof value !== 'string'`: nothing.
                None => Some(String::new()),
            },
        }
    }

    /// Checks one `richtextHtml` answer: a throw must hand back; else Rust is byte-equal, or
    /// unsure (`None`, counted).
    fn check_html(name: &str, what: &str, got: Option<String>, want: &Json, bad: &mut Vec<String>, unsure: &mut Vec<String>) {
        let want = want.as_str().unwrap();
        match got {
            Some(g) if want == THROW => bad.push(format!("{name} {what}: TS throws, rust {g:?}")),
            None if want == THROW => {}
            Some(g) if g == want => {}
            Some(g) => bad.push(format!("{name} {what}:\n  rust: {g:?}\n    ts: {want:?}")),
            None => unsure.push(format!("{name} {what}")),
        }
    }

    /// Every case of `generated/lexical-html-cases.json` (the real TS, from
    /// `tools/page_parity/gen_lexical_html.ts`): `lexicalToHtml` byte-equal (or both throw), and
    /// `richtextHtml` on the value and on it saved as a JSON string byte-equal.
    #[test]
    fn lexical_html_matches_ts() {
        let cases: Vec<Json> = serde_json::from_str(include_str!("../generated/lexical-html-cases.json")).unwrap();
        assert!(cases.len() >= 200, "{}", cases.len());
        let (mut bad, mut unsure, mut docs) = (vec![], vec![], 0);
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let input = &c["input"];
            let got: Option<Result<String, ()>> = match input {
                Json::String(t) => match as_lexical_str(t) {
                    Lexical::Doc(d) => Some(to_html(&d)),
                    Lexical::Not => None,
                    Lexical::Unsure => {
                        unsure.push(format!("{name} asLexical"));
                        continue;
                    }
                },
                v => as_lexical_value(v).map(to_html),
            };
            let ok = match (&got, &c["lexical"]) {
                (None, Json::Null) => true,
                (Some(Err(())), Json::String(w)) => w == THROW,
                (Some(Ok(g)), Json::String(w)) => g == w,
                _ => false,
            };
            if !ok {
                bad.push(format!("{name} lexicalToHtml:\n  rust: {got:?}\n    ts: {}", c["lexical"]));
            }
            docs += usize::from(got.is_some());
            check_html(name, "richtextHtml", rust_richtext(input), &c["html"], &mut bad, &mut unsure);
            // The same document saved as a JSON string (serde_json writes keys in another order
            // than `JSON.stringify`, so only documents, whose HTML does not depend on it).
            if as_lexical_value(input).is_some() {
                check_html(name, "richtextHtml(string)", richtext_html(&serde_json::to_string(input).unwrap()), &c["stringHtml"], &mut bad, &mut unsure);
            }
        }
        println!("lexical cases: {} ({docs} Lexical documents), {} unsure: {unsure:?}", cases.len(), unsure.len());
        assert!(bad.is_empty(), "{} differ:\n{}", bad.len(), bad.join("\n"));
        assert!(unsure.is_empty(), "unsure: {unsure:?}");
    }

    #[test]
    fn helpers_match_js() {
        assert_eq!(to_int32(1.9), 1);
        assert_eq!(to_int32(-1.0), -1);
        assert_eq!(to_int32(4_294_967_297.0), 1);
        assert_eq!(to_int32(2_147_483_648.0), i32::MIN);
        assert_eq!(js_round(0.49999999999999994), 0.0);
        assert_eq!(js_round(2.5), 3.0);
        assert!(matches!(as_lexical_str("\u{feff}{\"root\":{\"type\":\"root\"}}"), Lexical::Not));
        // A lone surrogate: JS keeps it and the UTF-8 response writes U+FFFD; serde_json either
        // refuses it (unsure) or reads U+FFFD, the same bytes.
        match as_lexical_str(r#"{"root":{"type":"root","children":[{"type":"text","text":"a\ud800b"}]}}"#) {
            Lexical::Unsure => {}
            Lexical::Doc(d) => assert_eq!(to_html(&d), Ok("a\u{fffd}b".to_string())),
            Lexical::Not => panic!("a lone surrogate read as not Lexical"),
        }
        assert!(matches!(as_lexical_str(r#" {"root":{"type":"root"}}"#), Lexical::Doc(_)));
    }
}
