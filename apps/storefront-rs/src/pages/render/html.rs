//! The passes Next runs over a rendered section or layout before it reaches the page (all string
//! work, no data): ports of `apps/storefront/src/lib/` `liquid-defer.ts` (`deferThemeScripts`),
//! `liquid-compact.ts` (`compactThemeHtml`) with `liquid-hover-image.ts`, `liquid-fold.ts`
//! (`belowTheFold`), `liquid-video-cover.ts` (`withoutVideoCovers`), `liquid-video-poster.ts`
//! (`withVideoPosters`), `liquid-consent-reveal.ts`, `liquid-cookie-settings.ts`,
//! `liquid-preload.ts` (`avifImagePreloads`), `theme-css.ts` (`bundleThemeStylesheets`) and
//! core `compact-video.ts` (`videoSources`, `withCompactVideos`).
//!
//! The regexes are the TS ones; where TS uses a lookahead (Rust's `regex` has none) the check
//! is written out by hand.

use base64::Engine as _;
use regex::{Captures, Regex};
use sha2::Digest;
use std::collections::HashMap;
use std::sync::OnceLock;

fn re(cell: &'static OnceLock<Regex>, src: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(src).expect("html regex"))
}

fn attr_value_escape(v: &str) -> String {
    v.replace('&', "&amp;").replace('"', "&quot;")
}

// ---- liquid-defer.ts ----

pub const DEFERRED_TYPE: &str = "text/x-theme-deferred";
const SCRIPT_FONT_ATTR: &str = "data-theme-script-font";
const PROMOTE_ATTR: &str = "data-theme-promote";

/// `attributes` in liquid-defer.ts: name (lower case) → value, last one wins, in first-seen order.
fn defer_attributes(source: &str) -> Vec<(String, String)> {
    static ATTR: OnceLock<Regex> = OnceLock::new();
    let mut out: Vec<(String, String)> = Vec::new();
    for m in re(&ATTR, r#"([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?"#).captures_iter(source) {
        let name = m[1].to_lowercase();
        let v = m.get(2).or(m.get(3)).or(m.get(4)).map_or("", |x| x.as_str()).to_string();
        match out.iter_mut().find(|(n, _)| *n == name) {
            Some(slot) => slot.1 = v,
            None => out.push((name, v)),
        }
    }
    out
}

fn get<'a>(attrs: &'a [(String, String)], name: &str) -> Option<&'a str> {
    attrs.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
}

/// `isScriptFontSheet` (liquid-script-fonts.ts): a Google Fonts sheet for a CJK family.
fn is_script_font_sheet(href: &str) -> bool {
    static FAMILY: OnceLock<Regex> = OnceLock::new();
    if !href.starts_with("https://fonts.googleapis.com/css") {
        return false;
    }
    let address = href.replace("&amp;", "&");
    let query = address.split_once('?').map(|(_, q)| q.split('#').next().unwrap_or("")).unwrap_or("");
    let pairs: Vec<(String, String)> = form_urlencoded::parse(query.as_bytes()).into_owned().collect();
    if pairs.iter().any(|(k, _)| k == "text") {
        return false;
    }
    let families: Vec<String> = pairs.iter().filter(|(k, _)| k == "family").flat_map(|(_, v)| v.split('|').map(str::to_string).collect::<Vec<_>>()).collect();
    let r = re(
        &FAMILY,
        r"^(?:Noto (?:Sans|Serif) (?:JP|KR|SC|TC|HK)|IBM Plex Sans (?:JP|KR)|M PLUS (?:Rounded )?1[pc]?|Zen (?:Kaku|Maru) Gothic(?: New| Antique)?|Nanum (?:Gothic|Myeongjo)|Sawarabi (?:Gothic|Mincho))$",
    );
    !families.is_empty() && families.iter().all(|f| r.is_match(f.split(':').next().unwrap_or("").trim()))
}

fn promotable_sheets(html: &str) -> String {
    static LINK: OnceLock<Regex> = OnceLock::new();
    static PROMOTE: OnceLock<Regex> = OnceLock::new();
    if !html.contains("onload") {
        return html.to_string();
    }
    re(&LINK, r"(?i)<link\b([^>]*)>")
        .replace_all(html, |c: &Captures| {
            let attrs = defer_attributes(&c[1]);
            if !re(&PROMOTE, r#"this\.media\s*=\s*['"]all['"]"#).is_match(get(&attrs, "onload").unwrap_or(""))
                || get(&attrs, "media") != Some("print")
            {
                return c[0].to_string();
            }
            let href = get(&attrs, "href").unwrap_or("");
            if is_script_font_sheet(href) {
                let address = href.replace("&amp;", "&");
                return format!("<link rel=\"stylesheet\" {SCRIPT_FONT_ATTR}=\"{}\">", attr_value_escape(&address));
            }
            let mut kept: Vec<String> = attrs
                .iter()
                .filter(|(n, _)| n != "onload")
                .map(|(n, v)| if v.is_empty() { n.clone() } else { format!("{n}=\"{}\"", attr_value_escape(v)) })
                .collect();
            kept.push(PROMOTE_ATTR.into());
            format!("<link {}>", kept.join(" "))
        })
        .into_owned()
}

fn is_deferred(attrs: &[(String, String)]) -> bool {
    let t = get(attrs, "type").unwrap_or("").trim().to_lowercase();
    if t == "module" {
        return true;
    }
    if !t.is_empty() && t != "text/javascript" && t != "application/javascript" {
        return false;
    }
    get(attrs, "src").is_some() && (get(attrs, "defer").is_some() || get(attrs, "async").is_some())
}

/// `deferThemeScripts`: the theme's deferred and module scripts parked for the boot script.
pub fn defer_theme_scripts(html: &str) -> String {
    static SCRIPT: OnceLock<Regex> = OnceLock::new();
    let sheets = promotable_sheets(html);
    if !sheets.contains("<script") {
        return sheets;
    }
    re(&SCRIPT, r"(?is)<script\b([^>]*)>(.*?)</script\s*>")
        .replace_all(&sheets, |c: &Captures| {
            let attrs = defer_attributes(&c[1]);
            let body = &c[2];
            let t = get(&attrs, "type").unwrap_or("").trim().to_lowercase();
            if t == "application/ld+json" && body.trim().is_empty() {
                return String::new();
            }
            if !is_deferred(&attrs) {
                return c[0].to_string();
            }
            let src = get(&attrs, "src");
            let mut parts = vec![format!("type=\"{DEFERRED_TYPE}\"")];
            if let Some(s) = src.filter(|s| !s.is_empty()) {
                parts.push(format!("data-theme-src=\"{}\"", attr_value_escape(s)));
            }
            if t == "module" {
                parts.push("data-theme-module".into());
            }
            for (n, v) in attrs.iter().filter(|(n, _)| !matches!(n.as_str(), "type" | "src" | "defer" | "async")) {
                parts.push(if v.is_empty() { n.clone() } else { format!("{n}=\"{}\"", attr_value_escape(v)) });
            }
            let inner = if src.is_some_and(|s| !s.is_empty()) { "" } else { body };
            format!("<script {}>{inner}</script>", parts.join(" "))
        })
        .into_owned()
}

// ---- liquid-compact.ts + liquid-hover-image.ts ----

const TOUCH_SIZES: &str = "(hover: none) 1px, (pointer: coarse) 1px, ";

fn tag_attr(tag: &str, name: &str) -> Option<String> {
    let r = Regex::new(&format!(r#"(?i)\s{name}="([^"]*)""#)).ok()?;
    r.captures(tag).map(|c| c[1].to_string())
}

/// `touchSizedHoverImage`.
fn touch_sized_hover_image(tag: &str) -> String {
    static IMG: OnceLock<Regex> = OnceLock::new();
    static HOVER: OnceLock<Regex> = OnceLock::new();
    static W: OnceLock<Regex> = OnceLock::new();
    static AUTO: OnceLock<Regex> = OnceLock::new();
    static SIZES: OnceLock<Regex> = OnceLock::new();
    if !re(&IMG, r"(?i)^<img\s").is_match(tag) {
        return tag.to_string();
    }
    let Some(classes) = tag_attr(tag, "class") else { return tag.to_string() };
    let hover = re(&HOVER, r"(?i)(?:^|[-_])(?:hover|secondary)(?:$|[-_])");
    if !classes.split_whitespace().any(|t| hover.is_match(t)) {
        return tag.to_string();
    }
    let (Some(srcset), Some(sizes)) = (tag_attr(tag, "srcset"), tag_attr(tag, "sizes")) else { return tag.to_string() };
    if !re(&W, r"\d+w\b").is_match(&srcset) || re(&AUTO, r"(?i)^\s*auto\b").is_match(&sizes) || sizes.starts_with(TOUCH_SIZES) {
        return tag.to_string();
    }
    re(&SIZES, r#"(?i)(\ssizes=")"#).replacen(tag, 1, format!("${{1}}{TOUCH_SIZES}")).into_owned()
}

const RAW_COMPACT: [&str; 10] = ["script", "style", "pre", "textarea", "title", "noscript", "xmp", "listing", "plaintext", "text"];

fn compact_text(text: &str, out: &mut String) {
    let b = text.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if matches!(c, b' ' | b'\t' | 0x0c | b'\r' | b'\n') {
            let start = i;
            while i < b.len() && matches!(b[i], b' ' | b'\t' | 0x0c | b'\r' | b'\n') {
                i += 1;
            }
            let run = &text[start..i];
            let breaks: String = run.replace("\r\n", "\n").replace('\r', "\n").chars().filter(|c| *c == '\n').collect();
            out.push_str(if breaks.is_empty() { run } else { &breaks });
        } else {
            let start = i;
            while i < b.len() && !matches!(b[i], b' ' | b'\t' | 0x0c | b'\r' | b'\n') {
                i += 1;
            }
            out.push_str(&text[start..i]);
        }
    }
}

fn is_space(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0c')
}

/// `scanTag`: the tag from `start` (`<`) with its whitespace collapsed, and where it ends.
fn scan_tag(html: &str, start: usize) -> Option<(String, usize)> {
    let mut tag = String::from("<");
    let mut quote: Option<char> = None;
    let mut space = false;
    let mut prev: Option<char> = None;
    for (off, c) in html[start + 1..].char_indices() {
        if let Some(q) = quote {
            tag.push(c);
            if c == q {
                quote = None;
            }
            continue;
        }
        if is_space(c) {
            space = true;
            continue;
        }
        if c == '>' {
            tag.push('>');
            return Some((tag, start + 1 + off + 1));
        }
        if space && prev != Some('=') && c != '=' {
            tag.push(' ');
        }
        space = false;
        if (c == '"' || c == '\'') && prev == Some('=') {
            quote = Some(c);
        }
        tag.push(c);
        prev = Some(c);
    }
    None
}

/// `compactThemeHtml`: indentation and blank runs out, inside tags too; raw text kept.
pub fn compact_theme_html(html: &str) -> String {
    static NAME: OnceLock<Regex> = OnceLock::new();
    let mut out = String::with_capacity(html.len());
    let mut i = 0;
    while i < html.len() {
        let Some(rel) = html[i..].find('<') else {
            compact_text(&html[i..], &mut out);
            break;
        };
        let lt = i + rel;
        compact_text(&html[i..lt], &mut out);
        if html[lt..].starts_with("<!--") {
            let stop = html[lt + 4..].find("-->").map_or(html.len(), |e| lt + 4 + e + 3);
            out.push_str(&html[lt..stop]);
            i = stop;
            continue;
        }
        let next = html[lt + 1..].chars().next();
        if !next.is_some_and(|c| c.is_ascii_alphabetic() || c == '/' || c == '!' || c == '?') {
            out.push('<');
            i = lt + 1;
            continue;
        }
        let Some((tag, end)) = scan_tag(html, lt) else {
            out.push_str(&html[lt..]);
            break;
        };
        out.push_str(&touch_sized_hover_image(&tag));
        i = end;
        let name = re(&NAME, r"^<([a-zA-Z][a-zA-Z0-9-]*)").captures(&tag).map(|c| c[1].to_lowercase());
        if let Some(name) = name {
            if RAW_COMPACT.contains(&name.as_str()) && !tag.ends_with("/>") {
                let stop = find_ci(html, &format!("</{name}"), i).unwrap_or(html.len());
                out.push_str(&html[i..stop]);
                i = stop;
            }
        }
    }
    out
}

/// Case-insensitive ASCII find of `needle` in `hay` from byte `from`.
fn find_ci(hay: &str, needle: &str, from: usize) -> Option<usize> {
    let h = hay.as_bytes();
    let n = needle.as_bytes();
    if n.is_empty() || from > h.len() {
        return None;
    }
    (from..=h.len().saturating_sub(n.len())).find(|&s| h[s..s + n.len()].eq_ignore_ascii_case(n))
}

// ---- liquid-fold.ts ----

pub const DEFAULT_EAGER_SECTIONS: usize = 3;

fn tag_re(names: &str) -> Regex {
    Regex::new(&format!(r#"(?i)<({names})\b((?:[^>"']|"[^"]*"|'[^']*')*?)\s*/?>"#)).expect("tag regex")
}

#[derive(Clone)]
struct Attr {
    name: String,
    raw: String,
}

fn fold_attributes(source: &str) -> Vec<Attr> {
    static ATTR: OnceLock<Regex> = OnceLock::new();
    re(&ATTR, r#"([^\s=/>]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?"#)
        .captures_iter(source)
        .map(|m| Attr { name: m[1].to_lowercase(), raw: m[0].to_string() })
        .collect()
}

fn open_tag(name: &str, attrs: &[Attr]) -> String {
    let mut s = format!("<{name}");
    for a in attrs {
        s.push(' ');
        s.push_str(&a.raw);
    }
    s.push('>');
    s
}

fn plain(raw: &str) -> Attr {
    Attr { name: raw.split('=').next().unwrap_or(raw).to_string(), raw: raw.to_string() }
}

/// `belowTheFold`: lazy media, videos that wait, parked scripts that wait for the section.
pub fn below_the_fold(html: &str) -> String {
    static MEDIA: OnceLock<Regex> = OnceLock::new();
    static SCRIPT: OnceLock<Regex> = OnceLock::new();
    let media = MEDIA.get_or_init(|| tag_re("img|iframe|video"));
    let quiet = media.replace_all(html, |c: &Captures| {
        let name = &c[1];
        let attrs = fold_attributes(&c[2]);
        if !name.eq_ignore_ascii_case("video") {
            let mut kept: Vec<Attr> = attrs.into_iter().filter(|a| a.name != "loading" && a.name != "fetchpriority").collect();
            kept.push(plain("loading=\"lazy\""));
            return open_tag(name, &kept);
        }
        let autoplay = attrs.iter().any(|a| a.name == "autoplay");
        let mut kept: Vec<Attr> = attrs.into_iter().filter(|a| a.name != "autoplay" && a.name != "preload").collect();
        kept.push(plain("preload=\"none\""));
        if autoplay {
            kept.push(plain("data-theme-autoplay"));
        }
        open_tag(name, &kept)
    });
    let script = SCRIPT.get_or_init(|| tag_re("script"));
    script
        .replace_all(&quiet, |c: &Captures| {
            let attrs = fold_attributes(&c[2]);
            let parked = attrs.iter().any(|a| a.name == "type" && a.raw.contains(DEFERRED_TYPE));
            if !parked || attrs.iter().any(|a| a.name == "data-theme-near") {
                return c[0].to_string();
            }
            let mut all = attrs;
            all.push(plain("data-theme-near"));
            open_tag(&c[1], &all)
        })
        .into_owned()
}

// ---- liquid-video-cover.ts ----

const AUTO_POSTER_ATTR: &str = "data-auto-poster";

/// `withoutVideoCovers`: above the fold, a video's `poster` moves to `data-cover`.
pub fn without_video_covers(html: &str) -> String {
    static VIDEO: OnceLock<Regex> = OnceLock::new();
    static HAS: OnceLock<Regex> = OnceLock::new();
    static NONE: OnceLock<Regex> = OnceLock::new();
    if !re(&HAS, r"(?i)<video\b").is_match(html) {
        return html.to_string();
    }
    let video = VIDEO.get_or_init(|| tag_re("video"));
    let mut first = true;
    video
        .replace_all(html, |c: &Captures| {
            let attrs = fold_attributes(&c[2]);
            let has = |n: &str| attrs.iter().any(|a| a.name == n);
            let Some(poster) = attrs.iter().find(|a| a.name == "poster").cloned() else { return c[0].to_string() };
            if has("controls") || has(AUTO_POSTER_ATTR) {
                return c[0].to_string();
            }
            let value = match poster.raw.find('=') {
                Some(eq) => poster.raw[eq + 1..].trim().to_string(),
                None => String::new(),
            };
            let kept: Vec<Attr> = attrs.iter().filter(|a| a.raw != poster.raw || a.name != "poster").filter(|a| a.name != "data-cover").cloned().collect();
            let lazy = attrs
                .iter()
                .find(|a| a.name == "preload")
                .is_some_and(|a| re(&NONE, r#"(?i)=\s*["']?none"#).is_match(&a.raw));
            let loading = first && lazy;
            first = false;
            let mut next: Vec<Attr> = if loading {
                kept.into_iter().map(|a| if a.name == "preload" { plain("preload=\"auto\"") } else { a }).collect()
            } else {
                kept
            };
            if !value.is_empty() {
                next.push(Attr { name: "data-cover".into(), raw: format!("data-cover={value}") });
            }
            open_tag(&c[1], &next)
        })
        .into_owned()
}

// ---- liquid-video-poster.ts ----

const MOBILE_ATTR: &str = "data-auto-poster-mobile";
const MEDIA_ATTR: &str = "data-auto-poster-media";

fn pick_script() -> String {
    format!(
        "(function(v){{if(!v||v.getAttribute('poster'))return;var m=v.getAttribute('{MOBILE_ATTR}'),q=v.getAttribute('{MEDIA_ATTR}');v.setAttribute('poster',m&&q&&matchMedia(q).matches?m:v.getAttribute('{AUTO_POSTER_ATTR}'))}})(document.currentScript&&document.currentScript.previousElementSibling)"
    )
}

/// `escapeAttr` in liquid-video-poster.ts (`&(?!amp;|quot;|#)` written out).
fn poster_escape(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    for (i, ch) in v.char_indices() {
        match ch {
            '&' => {
                let rest = &v[i + 1..];
                if rest.starts_with("amp;") || rest.starts_with("quot;") || rest.starts_with('#') {
                    out.push('&');
                } else {
                    out.push_str("&amp;");
                }
            }
            '"' => out.push_str("&quot;"),
            '<' => out.push_str("&lt;"),
            c => out.push(c),
        }
    }
    out
}

fn raw_attr_value(raw: Option<&str>) -> Option<String> {
    let raw = raw?;
    let Some(eq) = raw.find('=') else { return Some(String::new()) };
    let v = raw[eq + 1..].trim();
    let unq = if v.len() >= 2 && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\''))) {
        &v[1..v.len() - 1]
    } else {
        v
    };
    Some(unq.replace("&amp;", "&"))
}

fn poster_attr(name: &str, value: &str) -> Attr {
    Attr { name: name.into(), raw: format!("{name}=\"{}\"", poster_escape(value)) }
}

fn preload_link(href: &str, media: Option<&str>) -> String {
    let scoped = media.map(|m| format!(" media=\"{}\"", poster_escape(m))).unwrap_or_default();
    format!("<link rel=\"preload\" as=\"image\" fetchpriority=\"high\" href=\"{}\"{scoped}>", poster_escape(href))
}

/// `withVideoPosters`: a video from Files without a poster gets its first frame.
pub fn with_video_posters(html: &str, posters: &HashMap<String, String>, lcp: bool, nonce: &str) -> String {
    static VIDEO_EL: OnceLock<Regex> = OnceLock::new();
    static SOURCE: OnceLock<Regex> = OnceLock::new();
    static HAS: OnceLock<Regex> = OnceLock::new();
    if posters.is_empty() || !re(&HAS, r"(?i)<video\b").is_match(html) {
        return html.to_string();
    }
    let mut first = lcp;
    re(&VIDEO_EL, r#"(?is)<video\b((?:[^>"']|"[^"]*"|'[^']*')*?)\s*>(.*?)</video\s*>"#)
        .replace_all(html, |c: &Captures| {
            let whole = &c[0];
            let attrs = fold_attributes(&c[1]);
            let inner = &c[2];
            let has = |n: &str| attrs.iter().any(|a| a.name == n);
            let eager = first;
            first = false;
            if has("poster") || has(AUTO_POSTER_ATTR) {
                return whole.to_string();
            }
            let own = raw_attr_value(attrs.iter().find(|a| a.name == "src").map(|a| a.raw.as_str()));
            let sources: Vec<(Option<String>, Option<String>)> = re(&SOURCE, r#"(?i)<source\b((?:[^>"']|"[^"]*"|'[^']*')*?)\s*/?>"#)
                .captures_iter(inner)
                .map(|m| {
                    let a = fold_attributes(&m[1]);
                    (
                        raw_attr_value(a.iter().find(|x| x.name == "src").map(|x| x.raw.as_str())),
                        raw_attr_value(a.iter().find(|x| x.name == "media").map(|x| x.raw.as_str())),
                    )
                })
                .collect();
            let filled = |s: &Option<String>| s.as_deref().is_some_and(|x| !x.is_empty());
            let phone = sources.iter().find(|(s, m)| filled(s) && filled(m)).cloned();
            let desktop = own.or_else(|| sources.iter().rev().find(|(s, m)| filled(s) && !filled(m)).and_then(|(s, _)| s.clone()));
            let desktop_poster = desktop.as_ref().and_then(|d| posters.get(d)).cloned();
            let phone_poster = phone.as_ref().and_then(|(s, _)| s.as_ref()).and_then(|s| posters.get(s)).cloned();
            let Some(main) = desktop_poster.clone().or(phone_poster.clone()) else { return whole.to_string() };
            let close = &whole[whole.rfind('<').unwrap_or(whole.len())..];
            let body = format!("{inner}{close}");
            if !eager {
                if has("data-poster") {
                    return whole.to_string();
                }
                let mut all = attrs.clone();
                all.push(poster_attr("data-poster", &main));
                all.push(poster_attr(AUTO_POSTER_ATTR, &main));
                return format!("{}{body}", open_tag("video", &all));
            }
            let query = phone.as_ref().and_then(|(_, m)| m.clone());
            let split = matches!((&desktop_poster, &phone_poster, &query), (Some(d), Some(p), Some(q)) if d != p && !q.contains(',') && !q.is_empty());
            if !split {
                let mut all = attrs.clone();
                all.push(poster_attr("poster", &main));
                all.push(poster_attr(AUTO_POSTER_ATTR, &main));
                return format!("{}{}{body}", preload_link(&main, None), open_tag("video", &all));
            }
            let (d, p, q) = (desktop_poster.unwrap(), phone_poster.unwrap(), query.unwrap());
            let links = format!("{}{}", preload_link(&p, Some(&q)), preload_link(&d, Some(&format!("not all and {q}"))));
            let mut all = attrs.clone();
            all.push(poster_attr(AUTO_POSTER_ATTR, &d));
            all.push(poster_attr(MOBILE_ATTR, &p));
            all.push(poster_attr(MEDIA_ATTR, &q));
            format!("{links}{}{body}<script nonce=\"{nonce}\">{}</script>", open_tag("video", &all), pick_script())
        })
        .into_owned()
}

// ---- core compact-video.ts ----

fn is_video_url(url: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"(?i)\.(mp4|mov|m4v|webm)(\?|#|$)").is_match(url)
}

fn video_src(tag: &str) -> Option<(String, String)> {
    // `\bsrc\s*=\s*(["'])([^"']+)\1` without a backreference: try each quote.
    static D: OnceLock<Regex> = OnceLock::new();
    static S: OnceLock<Regex> = OnceLock::new();
    let d = re(&D, r#"(?i)\bsrc\s*=\s*"([^"']+)""#).captures(tag);
    let s = re(&S, r#"(?i)\bsrc\s*=\s*'([^"']+)'"#).captures(tag);
    let pick = match (d, s) {
        (Some(a), Some(b)) => {
            if a.get(0).unwrap().start() <= b.get(0).unwrap().start() {
                (a, '"')
            } else {
                (b, '\'')
            }
        }
        (Some(a), None) => (a, '"'),
        (None, Some(b)) => (b, '\''),
        (None, None) => return None,
    };
    Some((pick.0[1].to_string(), pick.1.to_string()))
}

/// `videoSources`.
pub fn video_sources(html: &str) -> Vec<String> {
    static TAG: OnceLock<Regex> = OnceLock::new();
    re(&TAG, r"(?i)<(video|source)\b[^>]*>")
        .find_iter(html)
        .filter_map(|m| video_src(m.as_str()).map(|(s, _)| s))
        .filter(|s| is_video_url(s))
        .collect()
}

/// `withCompactVideos`.
pub fn with_compact_videos(html: &str, copies: &HashMap<String, String>) -> String {
    static TAG: OnceLock<Regex> = OnceLock::new();
    if copies.is_empty() {
        return html.to_string();
    }
    re(&TAG, r"(?i)<(video|source)\b[^>]*>")
        .replace_all(html, |c: &Captures| {
            let tag = &c[0];
            match video_src(tag) {
                Some((src, q)) => match copies.get(&src) {
                    Some(copy) => {
                        let from = format!("{q}{src}{q}");
                        let at = tag.find(&from).unwrap_or(0);
                        // The `src=` part before the quoted value stays as written up to the `=`;
                        // TS rewrites it as `src=<q><copy><q>`.
                        let head = &tag[..at];
                        let eq = head.to_ascii_lowercase().rfind("src").unwrap_or(at);
                        format!("{}src={q}{copy}{q}{}", &tag[..eq], &tag[at + from.len()..])
                    }
                    None => tag.to_string(),
                },
                None => tag.to_string(),
            }
        })
        .into_owned()
}

// ---- liquid-consent-reveal.ts ----

const REVEAL: &str = include_str!("generated/consent-reveal.js");

/// `revealConsentEarly`: the theme's cookie banner shows with the first paint.
pub fn reveal_consent_early(html: &str, nonce: &str) -> String {
    const END: &str = "</cookie-banner>";
    if !html.contains(END) {
        return html.to_string();
    }
    html.replace(END, &format!("{END}<script nonce=\"{nonce}\">{REVEAL}</script>"))
}

// ---- liquid-cookie-settings.ts ----

const COOKIE_SETTINGS_HASH: &str = "#cookie-settings";

fn escape_html(v: &str) -> String {
    v.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// `withCookieSettingsLink`: the footer's "Cookie settings" link.
pub fn with_cookie_settings_link(html: &str, label: &str) -> String {
    static LIST: OnceLock<Regex> = OnceLock::new();
    static LINK: OnceLock<Regex> = OnceLock::new();
    if html.contains(&format!("href=\"{COOKIE_SETTINGS_HASH}\"")) {
        return html.to_string();
    }
    let text = escape_html(label);
    if let Some(open) = re(&LIST, r#"(?i)<ul\b[^>]*\bclass="[^"]*polic[^"]*"[^>]*>"#).find(html) {
        if let Some(rel) = html[open.end()..].find("</ul>") {
            let end = open.end() + rel;
            let inside = &html[open.end()..end];
            let class = re(&LINK, r#"(?i)<a\b[^>]*\bclass="([^"]*)""#).captures(inside).map(|c| c[1].to_string());
            let item = format!(
                "<li><a href=\"{COOKIE_SETTINGS_HASH}\"{}>{text}</a></li>",
                class.map(|c| format!(" class=\"{c}\"")).unwrap_or_default()
            );
            return format!("{}{item}{}", &html[..end], &html[end..]);
        }
    }
    let line = format!("<p class=\"cookie-settings-link\"><a href=\"{COOKIE_SETTINGS_HASH}\">{text}</a></p>");
    match html.rfind("</footer>") {
        Some(at) => format!("{}{line}{}", &html[..at], &html[at..]),
        None => format!("{html}{line}"),
    }
}

// ---- liquid-preload.ts ----

/// `avifImagePreloads`: an image preload of our sized WebP copies asks for the AVIF ones.
pub fn avif_image_preloads(html: &str) -> String {
    static LINK: OnceLock<Regex> = OnceLock::new();
    static REL: OnceLock<Regex> = OnceLock::new();
    static AS: OnceLock<Regex> = OnceLock::new();
    static TYPE: OnceLock<Regex> = OnceLock::new();
    static URLS: OnceLock<Regex> = OnceLock::new();
    static WEBP: OnceLock<Regex> = OnceLock::new();
    static END: OnceLock<Regex> = OnceLock::new();
    let webp = re(&WEBP, r#"/media/[^\s"'?]+-w\d+\.webp"#);
    // `(?=$|[\s"'?,])` after the match, checked by hand.
    let webp_at = |s: &str, m: &regex::Match| s[m.end()..].chars().next().is_none_or(|c| c.is_whitespace() || "\"'?,".contains(c));
    re(&LINK, r"(?i)<link\b[^>]*>")
        .replace_all(html, |c: &Captures| {
            let tag = &c[0];
            if !re(&REL, r#"(?i)\brel\s*=\s*["']?preload\b"#).is_match(tag) || !re(&AS, r#"(?i)\bas\s*=\s*["']?image\b"#).is_match(tag) {
                return tag.to_string();
            }
            if re(&TYPE, r"(?i)\btype\s*=").is_match(tag) {
                return tag.to_string();
            }
            let urls: Vec<String> = re(&URLS, r#"(?i)\b(?:href|imagesrcset)\s*=\s*("[^"]*"|'[^']*')"#)
                .captures_iter(tag)
                .flat_map(|m| {
                    let v = &m[1];
                    v[1..v.len() - 1].split(',').map(|e| e.split_whitespace().next().unwrap_or("").to_string()).collect::<Vec<_>>()
                })
                .filter(|u| !u.is_empty())
                .collect();
            let all_webp = urls.iter().all(|u| webp.find(u).is_some_and(|m| webp_at(u, &m)));
            if urls.is_empty() || !all_webp {
                return tag.to_string();
            }
            let mut out = String::new();
            let mut at = 0;
            for m in webp.find_iter(tag) {
                if !webp_at(tag, &m) {
                    continue;
                }
                out.push_str(&tag[at..m.start()]);
                out.push_str(&m.as_str()[..m.as_str().len() - 5]);
                out.push_str(".avif");
                at = m.end();
            }
            out.push_str(&tag[at..]);
            re(&END, r"\s*/?>$").replace(&out, |e: &Captures| format!(" type=\"image/avif\"{}", &e[0])).into_owned()
        })
        .into_owned()
}

// ---- theme-css.ts ----

const BUNDLE_FILE: &str = "~bundle.css";
const MAX_BUNDLE_FILES: usize = 40;
const RAW_CSS: [&str; 8] = ["script", "style", "textarea", "title", "noscript", "xmp", "template", "iframe"];

struct Part {
    theme: String,
    file: String,
    version: String,
}

fn bundle_version(parts: &[Part]) -> String {
    let mut h = sha2::Sha256::new();
    for p in parts {
        h.update(format!("{}:{}\n", p.file, p.version).as_bytes());
    }
    let s = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(h.finalize());
    s[..12].to_string()
}

fn bundle_link(parts: &[Part]) -> String {
    let files = parts.iter().map(|p| p.file.as_str()).collect::<Vec<_>>().join(",");
    let enc = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(files.as_bytes());
    format!(
        "<link rel=\"stylesheet\" href=\"/theme-assets/{}/{BUNDLE_FILE}?b={enc}&amp;v={}\">",
        parts.first().map_or("", |p| p.theme.as_str()),
        bundle_version(parts)
    )
}

fn decode_entities(s: &str) -> String {
    s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'")
}

fn css_attributes(tag: &str) -> Vec<(String, String)> {
    static HEAD: OnceLock<Regex> = OnceLock::new();
    static TAIL: OnceLock<Regex> = OnceLock::new();
    static ATTR: OnceLock<Regex> = OnceLock::new();
    let body = re(&HEAD, r"(?i)^<[a-z]+").replace(tag, "");
    let body = re(&TAIL, r"/?>$").replace(&body, "").into_owned();
    let mut out: Vec<(String, String)> = Vec::new();
    for m in re(&ATTR, r#"([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?"#).captures_iter(&body) {
        let name = m[1].to_lowercase();
        if !out.iter().any(|(n, _)| *n == name) {
            out.push((name, decode_entities(m.get(2).or(m.get(3)).or(m.get(4)).map_or("", |x| x.as_str()))));
        }
    }
    out
}

fn bundle_part(tag: &str) -> Option<Part> {
    static HREF: OnceLock<Regex> = OnceLock::new();
    let attrs = css_attributes(tag);
    if get(&attrs, "rel").unwrap_or("").trim().to_lowercase() != "stylesheet" {
        return None;
    }
    if attrs.iter().any(|(n, _)| !matches!(n.as_str(), "rel" | "href" | "type" | "media")) {
        return None;
    }
    let t = get(&attrs, "type").unwrap_or("text/css").trim().to_lowercase();
    let media = get(&attrs, "media").unwrap_or("all").trim().to_lowercase();
    if t != "text/css" || (media != "all" && !media.is_empty()) {
        return None;
    }
    let uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
    let m = re(&HREF, &format!(r"(?i)^/theme-assets/({uuid})/([^/?#]+\.css)\?v=([\w-]+)$")).captures(get(&attrs, "href").unwrap_or("").trim())?;
    Some(Part { theme: m[1].to_lowercase(), file: m[2].to_string(), version: m[3].to_string() })
}

fn is_stylesheet(tag: &str) -> bool {
    static LINK: OnceLock<Regex> = OnceLock::new();
    static REL: OnceLock<Regex> = OnceLock::new();
    re(&LINK, r"(?i)^<link\b").is_match(tag) && re(&REL, r#"(?i)\brel\s*=\s*["']?[^"'>]*\bstylesheet\b"#).is_match(tag)
}

fn css_tag_end(html: &str, start: usize) -> Option<usize> {
    let b = html.as_bytes();
    let mut quote = 0u8;
    for i in start + 1..b.len() {
        let c = b[i];
        if quote != 0 {
            if c == quote {
                quote = 0;
            }
        } else if c == b'"' || c == b'\'' {
            if b[i - 1] == b'=' || (b[i - 1] as char).is_whitespace() {
                quote = c;
            }
        } else if c == b'>' {
            return Some(i + 1);
        }
    }
    None
}

/// `bundleThemeStylesheets`: each run of two or more theme stylesheet links, nothing else CSS
/// between them, becomes one link to the bundle.
pub fn bundle_theme_stylesheets(html: &str) -> String {
    static NAME: OnceLock<Regex> = OnceLock::new();
    type Run = (Vec<Part>, Vec<(usize, usize)>);
    let mut runs: Vec<Run> = Vec::new();
    let mut run: Option<Run> = None;
    let close = |run: &mut Option<Run>, runs: &mut Vec<Run>| {
        if let Some(r) = run.take() {
            if r.0.len() > 1 {
                runs.push(r);
            }
        }
    };
    let mut i = 0;
    while i < html.len() {
        let Some(rel) = html[i..].find('<') else { break };
        let lt = i + rel;
        if html[lt..].starts_with("<!--") {
            i = html[lt + 4..].find("-->").map_or(html.len(), |e| lt + 4 + e + 3);
            continue;
        }
        let Some(gt) = css_tag_end(html, lt) else { break };
        let tag = &html[lt..gt];
        let name = re(&NAME, r"(?i)^<([a-z][a-z0-9-]*)").captures(tag).map(|c| c[1].to_lowercase());
        i = gt;
        let Some(name) = name else { continue };
        if name == "style" {
            close(&mut run, &mut runs);
        }
        if RAW_CSS.contains(&name.as_str()) {
            i = find_ci(html, &format!("</{name}"), gt).unwrap_or(html.len());
            continue;
        }
        if name != "link" || !is_stylesheet(tag) {
            continue;
        }
        let part = bundle_part(tag);
        let breaks = match (&part, &run) {
            (None, _) => true,
            (Some(p), Some(r)) => r.0.first().map(|f| f.theme != p.theme).unwrap_or(false) || r.0.len() >= MAX_BUNDLE_FILES,
            _ => false,
        };
        if breaks {
            close(&mut run, &mut runs);
        }
        let Some(part) = part else { continue };
        let r = run.get_or_insert_with(|| (Vec::new(), Vec::new()));
        r.0.push(part);
        r.1.push((lt, gt));
    }
    close(&mut run, &mut runs);
    if runs.is_empty() {
        return html.to_string();
    }
    let mut out = String::with_capacity(html.len());
    let mut at = 0;
    for (parts, spans) in &runs {
        for (n, (start, end)) in spans.iter().enumerate() {
            out.push_str(&html[at..*start]);
            if n == 0 {
                out.push_str(&bundle_link(parts));
            }
            at = *end;
        }
    }
    out.push_str(&html[at..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defers_module_and_async_scripts() {
        let html = r#"<script src="/a.js" defer></script><script>x()</script><script type="module" src="/m.js"></script>"#;
        assert_eq!(
            defer_theme_scripts(html),
            r#"<script type="text/x-theme-deferred" data-theme-src="/a.js"></script><script>x()</script><script type="text/x-theme-deferred" data-theme-src="/m.js" data-theme-module></script>"#
        );
    }

    #[test]
    fn compacts_whitespace_but_not_raw_text() {
        assert_eq!(compact_theme_html("<div\n   class=\"a\">\n    hi  there\n</div><pre>  x  </pre>"), "<div class=\"a\">\nhi  there\n</div><pre>  x  </pre>");
    }

    #[test]
    fn below_the_fold_lazies_media() {
        assert_eq!(below_the_fold(r#"<img src="a.jpg" loading="eager">"#), r#"<img src="a.jpg" loading="lazy">"#);
        assert_eq!(below_the_fold(r#"<video autoplay muted>"#), r#"<video muted preload="none" data-theme-autoplay>"#);
    }

    #[test]
    fn video_cover_moves_to_data_cover() {
        assert_eq!(without_video_covers(r#"<video poster="p.jpg" muted>"#), r#"<video muted data-cover="p.jpg">"#);
    }

    #[test]
    fn bundles_two_theme_sheets() {
        let id = "01a27a8a-fb5c-77f0-8622-bceba690dd4f";
        let html = format!(r#"<link rel="stylesheet" href="/theme-assets/{id}/a.css?v=1"><link rel="stylesheet" href="/theme-assets/{id}/b.css?v=2">"#);
        let out = bundle_theme_stylesheets(&html);
        assert!(out.starts_with(&format!("<link rel=\"stylesheet\" href=\"/theme-assets/{id}/~bundle.css?b=YS5jc3MsYi5jc3M&amp;v=")));
        assert_eq!(out.matches("<link").count(), 1);
    }
}
