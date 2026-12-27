//! The Custom HTML allow-list (`packages/blocks/src/embed-sanitize.ts`, sanitize-html 2.17.7) with
//! the `ammonia` crate, and `sanitizeTemplateEmbeds` (`core/theme/embeds.ts`) over a block tree.
//!
//! ammonia (html5ever) and sanitize-html (htmlparser2) re-write HTML differently: entity
//! decoding, `<br>` vs `<br />`, attribute escaping, empty attributes, tree repair. So this is a
//! fixed-point check, never a second sanitiser: ammonia is set up with the same tags, attributes
//! and URL schemes (stricter where they differ: no `target` on links, no iframes), and the HTML
//! is accepted only when ammonia's output, written the way sanitize-html writes void tags, is the
//! input itself; then sanitize-html leaves it as it is too, and the stored value is the input.
//! Anything ammonia would change, and the inputs where the two disagree while ammonia keeps the
//! text (entities other than `&amp; &lt; &gt; &quot;`, `<` or `>` inside an attribute value, an
//! empty attribute other than `alt`, iframes, longer than 20,000 UTF-16 units), hands back: TS
//! runs sanitize-html.
use super::ai_client::{js_trim, u16len};
use super::liquid_check::Undecided;
use serde_json::{Map, Value};
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

/// `EMBED_MAX_LENGTH`.
const EMBED_MAX_LENGTH: usize = 20_000;

const TEXT_TAGS: [&str; 44] = [
    "p", "br", "span", "div", "section", "article", "strong", "b", "em", "i", "u", "s", "small", "sub", "sup", "mark", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "q", "cite", "code", "pre", "hr", "figure", "figcaption", "details", "summary", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "a",
];

/// `href`/`src`/`cite` values sanitize-html keeps for sure (`allowedSchemes`, `img` https only,
/// no protocol-relative): a lower-case allowed scheme, or a plain relative address.
fn url_ok(tag: &str, v: &str) -> bool {
    if v.is_empty() || v.chars().any(|c| c <= ' ' || c == '\\' || c == '\u{7f}') {
        return false;
    }
    if v.starts_with("https:") {
        return true;
    }
    if tag != "img" && (v.starts_with("http:") || v.starts_with("mailto:") || v.starts_with("tel:")) {
        return true;
    }
    if v.starts_with("//") {
        return false;
    }
    !v.split(['/', '?', '#']).next().unwrap_or("").contains(':')
}

/// ammonia's attribute filter: addresses only when sanitize-html keeps them for sure.
fn keep_attr<'u>(tag: &str, attr: &str, value: &'u str) -> Option<Cow<'u, str>> {
    if matches!(attr, "href" | "src" | "cite") && !url_ok(tag, value) {
        None
    } else {
        Some(Cow::Borrowed(value))
    }
}

fn cleaner() -> &'static ammonia::Builder<'static> {
    static B: OnceLock<ammonia::Builder<'static>> = OnceLock::new();
    B.get_or_init(|| {
        let mut tags: HashSet<&'static str> = TEXT_TAGS.into_iter().collect();
        tags.insert("img");
        let mut attrs: HashMap<&'static str, HashSet<&'static str>> = HashMap::new();
        attrs.insert("a", ["href", "rel"].into_iter().collect());
        attrs.insert("img", ["src", "alt", "width", "height", "loading", "decoding"].into_iter().collect());
        attrs.insert("td", ["colspan", "rowspan"].into_iter().collect());
        attrs.insert("th", ["colspan", "rowspan", "scope"].into_iter().collect());
        attrs.insert("ol", ["start", "reversed"].into_iter().collect());
        let mut b = ammonia::Builder::empty();
        b.tags(tags)
            .clean_content_tags(["script", "style", "textarea", "option", "noscript", "svg", "math", "template"].into_iter().collect())
            .tag_attributes(attrs)
            .generic_attributes(["title", "lang", "dir", "aria-label", "aria-hidden"].into_iter().collect())
            .url_schemes(["https", "http", "mailto", "tel"].into_iter().collect())
            .url_relative(ammonia::UrlRelative::PassThrough)
            .link_rel(None)
            .strip_comments(true)
            .set_tag_attribute_value("img", "loading", "lazy")
            .set_tag_attribute_value("img", "decoding", "async")
            .attribute_filter(keep_attr);
        b
    })
}

fn void_re() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| regex::Regex::new(r"<(br|hr|img)((?:\s[^>]*)?)>").expect("void regex"))
}

fn empty_attr_re() -> &'static regex::Regex {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    R.get_or_init(|| regex::Regex::new(r#"([A-Za-z_:][-A-Za-z0-9_:.]*)="""#).expect("empty attr regex"))
}

/// Inputs where sanitize-html and html5ever disagree even when ammonia keeps the text.
fn disagreement(t: &str) -> Option<&'static str> {
    if t.to_ascii_lowercase().contains("<iframe") {
        return Some("an iframe (sanitize-html rewrites its attributes)");
    }
    let mut rest = t;
    while let Some(at) = rest.find('&') {
        let tail = &rest[at..];
        if !["&amp;", "&lt;", "&gt;", "&quot;"].iter().any(|e| tail.starts_with(e)) {
            return Some("an entity sanitize-html decodes differently");
        }
        rest = &rest[at + 1..];
    }
    if empty_attr_re().captures_iter(t).any(|c| &c[1] != "alt") {
        return Some("an empty attribute (sanitize-html drops or shortens it)");
    }
    // `<` or `>` inside a quoted attribute value: sanitize-html escapes them, html5ever does not.
    let b = t.as_bytes();
    let (mut in_tag, mut quote) = (false, 0u8);
    for (i, &c) in b.iter().enumerate() {
        if !in_tag {
            if c == b'<' && b.get(i + 1).is_some_and(|n| n.is_ascii_alphabetic() || *n == b'/' || *n == b'!') {
                in_tag = true;
            }
        } else if quote != 0 {
            if c == quote {
                quote = 0;
            } else if c == b'<' || c == b'>' {
                return Some("< or > inside an attribute value");
            }
        } else if c == b'"' || c == b'\'' {
            quote = c;
        } else if c == b'>' {
            in_tag = false;
        }
    }
    None
}

/// `sanitizeEmbedHtml(html)` when the answer is certain: the cleaned text, or Undecided.
pub fn sanitize_embed_html(html: &Value) -> Result<String, Undecided> {
    let Some(s) = html.as_str() else { return Ok(String::new()) };
    let t = js_trim(s);
    if t.is_empty() {
        return Ok(String::new());
    }
    if u16len(s) > EMBED_MAX_LENGTH {
        return Err(Undecided("Custom HTML over 20,000 characters (TS cuts it first)".into()));
    }
    if let Some(why) = disagreement(t) {
        return Err(Undecided(format!("Custom HTML: {why}")));
    }
    let cleaned = cleaner().clean(t).to_string();
    let written = void_re().replace_all(&cleaned, "<$1$2 />");
    if written == t {
        Ok(t.to_string())
    } else {
        Err(Undecided("Custom HTML that sanitize-html would change (TS cleans it)".into()))
    }
}

/// `sanitizeHtmlProp`: a string, or a binding (`$source`) whose fallback is cleaned.
fn sanitize_html_prop(html: &Value) -> Result<Value, Undecided> {
    if html.is_string() {
        return Ok(Value::String(sanitize_embed_html(html)?));
    }
    if let Value::Object(o) = html {
        if o.get("$source").is_some_and(Value::is_string) {
            if let Some(f) = o.get("fallback") {
                let mut out = o.clone();
                out.insert("fallback".into(), Value::String(sanitize_embed_html(f)?));
                return Ok(Value::Object(out));
            }
        }
    }
    Ok(html.clone())
}

/// `isStoredBlock`.
pub fn is_stored_block(v: &Map<String, Value>) -> bool {
    v.get("type").is_some_and(Value::is_string) && matches!(v.get("props"), Some(Value::Object(p)) if p.get("id").is_some_and(Value::is_string))
}

/// `mapNestedBlocks`: children first, then the block itself.
pub fn map_nested(v: &Value, f: &mut dyn FnMut(Map<String, Value>) -> Result<Map<String, Value>, Undecided>) -> Result<Value, Undecided> {
    Ok(match v {
        Value::Array(a) => Value::Array(a.iter().map(|x| map_nested(x, f)).collect::<Result<_, _>>()?),
        Value::Object(o) => {
            let mut out = Map::new();
            for (k, x) in o {
                out.insert(k.clone(), map_nested(x, f)?);
            }
            if is_stored_block(&out) {
                Value::Object(f(out)?)
            } else {
                Value::Object(out)
            }
        }
        _ => v.clone(),
    })
}

/// `sanitizeTemplateEmbeds` over any value: every `CustomHtml` block's `html` cleaned.
pub fn sanitize_embeds(v: &Value) -> Result<Value, Undecided> {
    map_nested(v, &mut |mut b| {
        if b.get("type").and_then(Value::as_str) == Some("CustomHtml") {
            if let Some(Value::Object(props)) = b.get_mut("props") {
                if let Some(html) = props.get("html") {
                    let clean = sanitize_html_prop(html)?;
                    props.insert("html".into(), clean);
                }
            }
        }
        Ok(b)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn keeps_what_sanitize_html_keeps() {
        let ok = "<p>Hello <strong>there</strong> &amp; <a href=\"https://x.com/a\">link</a></p><br /><img src=\"https://x.com/a.png\" alt=\"\" loading=\"lazy\" decoding=\"async\" />";
        assert_eq!(sanitize_embed_html(&json!(ok)).unwrap(), ok);
        assert_eq!(sanitize_embed_html(&json!("  <p>x</p>\n")).unwrap(), "<p>x</p>");
        assert_eq!(sanitize_embed_html(&json!("   ")).unwrap(), "");
        assert_eq!(sanitize_embed_html(&json!(5)).unwrap(), "");
    }

    #[test]
    fn hands_back_what_it_cannot_match() {
        for bad in ["<p>a<br></p>", "<script>x</script>", "<p class=\"x\">a</p>", "<p>&nbsp;</p>", "<a href=\"https://x\" target=\"_blank\">a</a>", "<img src=\"x.png\">", "<p title=\"\">a</p>", "<iframe src=\"https://www.youtube.com/embed/abcdefg\"></iframe>", "<p>a > b</p>"] {
            assert!(sanitize_embed_html(&json!(bad)).is_err(), "{bad}");
        }
    }
}
