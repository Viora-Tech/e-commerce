//! `RichTextRenderer` as `renderToStaticMarkup` writes it (own/richtext.ts): the article body on a
//! plain article page. Byte-equal on `generated/own-richtext-cases.json`.
use super::super::main_product::html::{esc, js_trim};
use serde_json::Value as Json;

const HEADING_TAGS: [&str; 6] = ["h1", "h2", "h3", "h4", "h5", "h6"];
const ALIGN_VALUES: [&str; 6] = ["left", "center", "right", "justify", "start", "end"];

fn s<'a>(n: &'a Json, k: &str) -> Option<&'a str> {
    n.get(k).and_then(Json::as_str)
}

fn f(n: &Json, k: &str) -> Option<f64> {
    n.get(k).and_then(Json::as_f64)
}

/// A JS number as `String(n)` writes it.
fn num(v: f64) -> String {
    super::num(v)
}

fn kids_of(n: &Json) -> &[Json] {
    n.get("children").and_then(Json::as_array).map(|a| a.as_slice()).unwrap_or(&[])
}

fn element_align(format: Option<&Json>) -> Option<&'static str> {
    match format? {
        Json::String(t) => ALIGN_VALUES.iter().find(|a| **a == t.as_str()).copied(),
        Json::Number(n) => match n.as_f64()? {
            x if x == 1.0 => Some("left"),
            x if x == 2.0 => Some("center"),
            x if x == 3.0 => Some("right"),
            x if x == 4.0 => Some("justify"),
            x if x == 5.0 => Some("start"),
            x if x == 6.0 => Some("end"),
            _ => None,
        },
        _ => None,
    }
}

fn style_attr(n: &Json) -> String {
    let align = element_align(n.get("format"));
    let indent = f(n, "indent").filter(|i| *i > 0.0);
    let mut parts = vec![];
    if let Some(a) = align {
        parts.push(format!("text-align:{a}"));
    }
    if let Some(i) = indent {
        parts.push(format!("padding-inline-start:{}rem", num(i * 2.0)));
    }
    if parts.is_empty() {
        String::new()
    } else {
        format!(" style=\"{}\"", esc(&parts.join(";")))
    }
}

/// `sanitizeHref`: relative URLs pass; absolute ones only for http(s), mailto and tel.
pub(crate) fn sanitize_href(url: &str) -> String {
    if url.is_empty() {
        return String::new();
    }
    if url.starts_with('/') || !url.contains(':') {
        return url.to_string();
    }
    let base = url::Url::parse("https://placeholder.invalid/").unwrap();
    match base.join(url) {
        Ok(u) if ["http", "https", "mailto", "tel"].contains(&u.scheme()) => url.to_string(),
        _ => String::new(),
    }
}

pub(crate) fn sanitize_image_src(src: &str) -> &str {
    if src.starts_with("https://") || src.starts_with("http://") || (src.starts_with('/') && !src.starts_with("//")) {
        src
    } else {
        ""
    }
}

fn sanitize_css_value(v: &str) -> Option<&str> {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r"(?i)expression\s*\(|url\s*\(|var\s*\(|env\s*\(|\\[0-9a-f]|[;{}]").unwrap());
    (!v.is_empty() && !re.is_match(v)).then_some(v)
}

fn text_of(n: Option<&Json>) -> String {
    let Some(n) = n else { return String::new() };
    if let Some(t) = s(n, "text") {
        return t.to_string();
    }
    kids_of(n).iter().map(|c| text_of(Some(c))).collect()
}

fn render_text(text: &str, format: i64) -> String {
    let mut out = esc(text);
    if format == 0 {
        return out;
    }
    for (bit, tag) in [(1, "strong"), (2, "em"), (8, "u"), (4, "s"), (16, "code"), (32, "sub"), (64, "sup")] {
        if format & bit != 0 {
            out = format!("<{tag}>{out}</{tag}>");
        }
    }
    out
}

/// One node's markup, and whether it starts and ends with a bare text run (a plain `text` or
/// an untyped `code-highlight`; the root's fragment passes its children's through). Empty markup
/// is nothing at all, as React pushes nothing for an empty string.
struct Piece {
    html: String,
    starts: bool,
    ends: bool,
}

/// A run of sibling nodes. With `ssr` (React's `renderToString`, as Next streams a page), two
/// text runs that meet get `<!-- -->` between them, with empty ones in between skipped; an
/// element between resets it. `renderToStaticMarkup` (`ssr` off) writes no marker.
fn join(list: &[Json], ssr: bool) -> Piece {
    let mut out = Piece { html: String::new(), starts: false, ends: false };
    for c in list {
        let p = piece(c, ssr);
        if p.html.is_empty() {
            continue;
        }
        if out.html.is_empty() {
            out.starts = p.starts;
        } else if ssr && out.ends && p.starts {
            out.html.push_str("<!-- -->");
        }
        out.ends = p.ends;
        out.html.push_str(&p.html);
    }
    out
}

/// `renderChildren`: none for no children.
fn children(list: &[Json], ssr: bool) -> Option<String> {
    (!list.is_empty()).then(|| join(list, ssr).html)
}

/// Top-level nodes as `renderToString` writes them inside one element (`<!-- -->` between text
/// runs that meet): the product write-up and description blocks.
pub(crate) fn nodes_ssr(list: &[Json]) -> String {
    join(list, true).html
}

fn ty(n: &Json) -> &str {
    s(n, "type").unwrap_or("")
}

fn piece(n: &Json, ssr: bool) -> Piece {
    let element = |html: String| Piece { html, starts: false, ends: false };
    let bare = |html: String| Piece { html, starts: true, ends: true };
    match ty(n) {
        "root" => join(kids_of(n), ssr),
        // No known bit (Lexical's highlight, 128, is none): React returns the string itself.
        "text" if f(n, "format").map_or(0, |v| v as i64) & 127 == 0 => bare(render_text(s(n, "text").unwrap_or(""), 0)),
        "code-highlight" if !s(n, "highlightType").is_some_and(|k| !k.is_empty() && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')) => bare(esc(s(n, "text").unwrap_or(""))),
        _ => element(element_html(n, ssr)),
    }
}

fn element_html(n: &Json, ssr: bool) -> String {
    let children = |list: &[Json]| children(list, ssr);
    let kids = || children(kids_of(n)).unwrap_or_default();
    match ty(n) {
        "root" => kids(),
        "paragraph" => {
            let inner = children(kids_of(n));
            if kids_of(n).iter().any(|c| matches!(ty(c), "image" | "youtube")) {
                format!("<div{}>{}</div>", style_attr(n), inner.unwrap_or_default())
            } else {
                format!("<p{}>{}</p>", style_attr(n), inner.unwrap_or_else(|| "<br/>".into()))
            }
        }
        "heading" => {
            let tag = s(n, "tag").filter(|t| HEADING_TAGS.contains(t)).unwrap_or("h2");
            format!("<{tag}{}>{}</{tag}>", style_attr(n), kids())
        }
        "quote" => format!("<blockquote{}>{}</blockquote>", style_attr(n), kids()),
        "text" => render_text(s(n, "text").unwrap_or(""), f(n, "format").map_or(0, |v| v as i64)),
        "linebreak" => "<br/>".into(),
        "tab" => "<span style=\"white-space:pre\">\t</span>".into(),
        "link" | "autolink" => {
            let url = sanitize_href(s(n, "url").unwrap_or(""));
            let tab = if s(n, "target") == Some("_blank") { " target=\"_blank\" rel=\"noopener noreferrer\"" } else { "" };
            format!("<a href=\"{}\"{tab}>{}</a>", esc(&url), kids())
        }
        "list" => {
            let tag = if s(n, "listType") == Some("number") { "ol" } else { "ul" };
            let start = f(n, "start").filter(|v| tag == "ol" && *v != 1.0).map(|v| format!(" start=\"{}\"", num(v))).unwrap_or_default();
            let cls = if s(n, "listType") == Some("check") { " class=\"richtext-checklist\"" } else { "" };
            format!("<{tag}{start}{cls}{}>{}</{tag}>", style_attr(n), kids())
        }
        "listitem" => {
            if let Some(checked) = n.get("checked").and_then(Json::as_bool) {
                let cls = if checked { "richtext-check richtext-check--done" } else { "richtext-check" };
                return format!(
                    "<li data-checked=\"{checked}\" class=\"{cls}\"{}><input type=\"checkbox\" readOnly=\"\" tabindex=\"-1\"{}/>{}</li>",
                    style_attr(n),
                    if checked { " checked=\"\"" } else { "" },
                    kids()
                );
            }
            let all = kids_of(n);
            let nested: Vec<Json> = all.iter().filter(|c| ty(c) == "list").cloned().collect();
            if !nested.is_empty() {
                let inline: Vec<Json> = all.iter().filter(|c| ty(c) != "list").cloned().collect();
                return format!("<li class=\"richtext-nested\"{}>{}{}</li>", style_attr(n), children(&inline).unwrap_or_default(), children(&nested).unwrap_or_default());
            }
            let value = f(n, "value").map(|v| format!(" value=\"{}\"", num(v))).unwrap_or_default();
            format!("<li{}{value}>{}</li>", style_attr(n), kids())
        }
        "horizontalrule" => "<hr/>".into(),
        "table" => format!("<div class=\"richtext-table-wrap\"><table class=\"richtext-table\"><tbody>{}</tbody></table></div>", kids()),
        "tablerow" => format!("<tr>{}</tr>", kids()),
        "tablecell" => {
            let tag = if f(n, "headerState").is_some_and(|h| h > 0.0) { "th" } else { "td" };
            let col = f(n, "colSpan").filter(|v| *v > 1.0).map(|v| format!(" colSpan=\"{}\"", num(v))).unwrap_or_default();
            let row = f(n, "rowSpan").filter(|v| *v > 1.0).map(|v| format!(" rowSpan=\"{}\"", num(v))).unwrap_or_default();
            let bg = sanitize_css_value(s(n, "backgroundColor").unwrap_or("")).map(|b| format!(" style=\"{}\"", esc(&format!("background-color:{b}")))).unwrap_or_default();
            format!("<{tag}{col}{row}{bg}>{}</{tag}>", kids())
        }
        "code" => {
            let lang = s(n, "language").map(|l| format!(" data-language=\"{}\"", esc(l))).unwrap_or_default();
            format!("<pre{}{lang}><code>{}</code></pre>", style_attr(n), kids())
        }
        "code-highlight" => {
            let text = esc(s(n, "text").unwrap_or(""));
            match s(n, "highlightType").filter(|k| !k.is_empty() && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')) {
                Some(k) => format!("<span class=\"richtext-token-{k}\">{text}</span>"),
                None => text,
            }
        }
        "mark" => format!("<mark>{}</mark>", kids()),
        "image" => {
            let src = sanitize_image_src(s(n, "src").unwrap_or(""));
            if src.is_empty() {
                return String::new();
            }
            let alt = s(n, "altText").unwrap_or("");
            let width = f(n, "width").map(|w| format!(" width=\"{}\"", num(w))).unwrap_or_default();
            let caption = if n.get("showCaption").is_some_and(truthy) && !alt.is_empty() { format!("<figcaption>{}</figcaption>", esc(alt)) } else { String::new() };
            format!("<figure class=\"richtext-figure\"><img src=\"{}\" alt=\"{}\"{width} loading=\"lazy\" decoding=\"async\"/>{caption}</figure>", esc(src), esc(alt))
        }
        "youtube" => {
            let Some(id) = s(n, "videoID").filter(|i| (6..=20).contains(&i.len()) && i.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')) else {
                return String::new();
            };
            format!("<div class=\"richtext-video\"><iframe src=\"https://www.youtube-nocookie.com/embed/{}\" allow=\"accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture\" allowFullScreen=\"\" loading=\"lazy\" title=\"YouTube video\"></iframe></div>", esc(id))
        }
        "collapsible-container" => {
            let all = kids_of(n);
            let title = all.iter().find(|c| ty(c) == "collapsible-title");
            let content = all.iter().find(|c| ty(c) == "collapsible-content");
            let t = text_of(title);
            format!(
                "<details class=\"richtext-details\"{}><summary>{}</summary><div>{}</div></details>",
                if n.get("open") == Some(&Json::Bool(true)) { " open=\"\"" } else { "" },
                esc(if t.is_empty() { "Details" } else { &t }),
                content.and_then(|c| children(kids_of(c))).unwrap_or_default()
            )
        }
        _ => String::new(),
    }
}

fn truthy(v: &Json) -> bool {
    match v {
        Json::Null => false,
        Json::Bool(b) => *b,
        Json::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Json::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// `parseRichText`: a document, a JSON string of one, or plain text as one paragraph per line.
fn parse(body: &Json) -> Option<Json> {
    match body {
        Json::Null => None,
        Json::Object(o) if o.contains_key("root") => Some(body.clone()),
        Json::String(raw) => {
            if raw.is_empty() {
                return None;
            }
            let t = js_trim(raw);
            if t.starts_with('{') {
                return serde_json::from_str::<Json>(t).ok().filter(|v| v.get("root").is_some() && v.is_object());
            }
            let paragraphs: Vec<Json> = t
                .split('\n')
                .map(|l| l.strip_suffix('\r').unwrap_or(l))
                .map(|line| {
                    let children = if line.is_empty() { vec![] } else { vec![serde_json::json!({"type": "text", "text": line, "format": 0})] };
                    serde_json::json!({"type": "paragraph", "children": children})
                })
                .collect();
            Some(serde_json::json!({"root": {"type": "root", "children": paragraphs}}))
        }
        _ => None,
    }
}

/// `<RichTextRenderer data={parseRichText(body)} className={class} />`; empty when it draws nothing.
pub fn block_html(body: &Json, class: &str) -> String {
    let Some(data) = parse(body) else { return String::new() };
    let list = data.pointer("/root/children").and_then(Json::as_array).map(|a| a.as_slice()).unwrap_or(&[]);
    if list.is_empty() {
        return String::new();
    }
    format!("<div class=\"{}\">{}</div>", esc(class), join(list, false).html)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_typescript_writer() {
        let cases: Vec<(Json, String)> = serde_json::from_str(include_str!("../generated/own-richtext-cases.json")).unwrap();
        for (input, want) in cases {
            assert_eq!(block_html(&input, "rte text-ink"), want, "{input}");
        }
    }
}
