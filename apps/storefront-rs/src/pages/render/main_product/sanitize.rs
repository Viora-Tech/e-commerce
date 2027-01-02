//! `richtextHtml` (packages/blocks/src/richtext-html.ts): stored body copy as safe HTML, the way
//! `sanitize-html` (htmlparser2 in HTML mode, entities decoded) writes it with the storefront's
//! allow-list. Byte-equal on `generated/richtext-cases.json`.
//!
//! Only what merchant copy really holds is handled: input this port is not sure about (a
//! named entity it does not know, a legacy entity without its `;`, `<svg>`, `<iframe>`,
//! `<noscript>`, Lexical JSON the TS would throw on, a tag cut off at the end) gives `None`, and the page hands back to
//! Next rather than risk a different byte.

/// `RICHTEXT_TAGS`.
const TAGS: [&str; 18] = ["p", "br", "strong", "b", "em", "i", "u", "s", "a", "ul", "ol", "li", "h2", "h3", "h4", "blockquote", "hr", "img"];
/// sanitize-html's `selfClosing` (the ones that can be allowed here).
const SELF_CLOSING: [&str; 10] = ["img", "br", "hr", "area", "base", "basefont", "input", "link", "meta", "col"];
/// sanitize-html's default `nonTextTags`.
const NON_TEXT: [&str; 4] = ["script", "style", "textarea", "option"];
/// htmlparser2's void elements.
const VOID: [&str; 19] = [
    "area", "base", "basefont", "br", "col", "command", "embed", "frame", "hr", "img", "input", "isindex", "keygen", "link", "meta", "param", "source", "track", "wbr",
];
/// Raw text elements htmlparser2 reads to their end tag (title and textarea decode entities).
const RAW: [&str; 4] = ["script", "style", "title", "textarea"];
/// Elements this port does not follow (foreign content, other raw text, fallback markup).
const BAIL: [&str; 9] = ["svg", "math", "iframe", "noscript", "xmp", "plaintext", "noembed", "noframes", "template"];
/// sanitize-html's `nonBooleanAttributes` that this allow-list can keep: dropped when empty.
const NON_BOOLEAN: [&str; 7] = ["href", "target", "rel", "src", "width", "height", "loading"];

/// htmlparser2's `openImpliesClose` (the open element implies closing these while on top).
fn implies_close(name: &str) -> &'static [&'static str] {
    const P: &[&str] = &["p"];
    const HEADINGS: &[&str] = &["h1", "h2", "h3", "h4", "h5", "h6"];
    const FORM: &[&str] = &["input", "option", "optgroup", "select", "button", "datalist", "textarea"];
    const DDT: &[&str] = &["dt", "dd"];
    const RTP: &[&str] = &["rt", "rp"];
    const TABLE_SECTION: &[&str] = &["thead", "tbody"];
    match name {
        "tr" => &["tr", "th", "td"],
        "th" => &["th"],
        "td" => &["thead", "th", "td"],
        "body" => &["head", "link", "script"],
        "a" => &["a"],
        "li" => &["li"],
        "p" => P,
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => HEADINGS,
        "select" | "input" | "output" | "button" | "datalist" | "textarea" => FORM,
        "option" => &["option"],
        "optgroup" => &["optgroup", "option"],
        "dd" | "dt" => DDT,
        "address" | "article" | "aside" | "blockquote" | "details" | "div" | "dl" | "fieldset" | "figcaption" | "figure" | "footer" | "form" | "header" | "hr"
        | "main" | "nav" | "ol" | "pre" | "section" | "table" | "ul" => P,
        "rt" | "rp" => RTP,
        "tbody" | "tfoot" => TABLE_SECTION,
        _ => &[],
    }
}

/// HTML named entities this port decodes (with their `;`).
fn named_entity(name: &str) -> Option<&'static str> {
    Some(match name {
        "amp" | "AMP" => "&",
        "lt" | "LT" => "<",
        "gt" | "GT" => ">",
        "quot" | "QUOT" => "\"",
        "apos" => "'",
        "nbsp" => "\u{a0}",
        "copy" | "COPY" => "©",
        "reg" | "REG" => "®",
        "trade" => "™",
        "hellip" => "…",
        "mdash" => "—",
        "ndash" => "–",
        "lsquo" => "‘",
        "rsquo" => "’",
        "sbquo" => "‚",
        "ldquo" => "“",
        "rdquo" => "”",
        "bdquo" => "„",
        "bull" => "•",
        "middot" => "·",
        "deg" => "°",
        "times" => "×",
        "divide" => "÷",
        "plusmn" => "±",
        "laquo" => "«",
        "raquo" => "»",
        "euro" => "€",
        "pound" => "£",
        "yen" => "¥",
        "cent" => "¢",
        "sect" => "§",
        "para" => "¶",
        "frac12" => "½",
        "frac14" => "¼",
        "frac34" => "¾",
        "sup1" => "¹",
        "sup2" => "²",
        "sup3" => "³",
        "micro" => "µ",
        "dagger" => "†",
        "Dagger" => "‡",
        "prime" => "′",
        "Prime" => "″",
        "rarr" => "→",
        "larr" => "←",
        "uarr" => "↑",
        "darr" => "↓",
        "harr" => "↔",
        "check" => "✓",
        "hearts" => "♥",
        "star" => "☆",
        "starf" => "★",
        "shy" => "\u{ad}",
        "zwj" => "\u{200d}",
        "zwnj" => "\u{200c}",
        "ensp" => "\u{2002}",
        "emsp" => "\u{2003}",
        "thinsp" => "\u{2009}",
        "iexcl" => "¡",
        "iquest" => "¿",
        "ordf" => "ª",
        "ordm" => "º",
        "not" => "¬",
        "macr" => "¯",
        "acute" => "´",
        "cedil" => "¸",
        "uml" => "¨",
        "curren" => "¤",
        "brvbar" => "¦",
        "szlig" => "ß",
        "eacute" => "é",
        "egrave" => "è",
        "ecirc" => "ê",
        "euml" => "ë",
        "aacute" => "á",
        "agrave" => "à",
        "acirc" => "â",
        "auml" => "ä",
        "atilde" => "ã",
        "aring" => "å",
        "aelig" => "æ",
        "ccedil" => "ç",
        "iacute" => "í",
        "igrave" => "ì",
        "icirc" => "î",
        "iuml" => "ï",
        "ntilde" => "ñ",
        "oacute" => "ó",
        "ograve" => "ò",
        "ocirc" => "ô",
        "ouml" => "ö",
        "otilde" => "õ",
        "oslash" => "ø",
        "uacute" => "ú",
        "ugrave" => "ù",
        "ucirc" => "û",
        "uuml" => "ü",
        "yacute" => "ý",
        "yuml" => "ÿ",
        "Eacute" => "É",
        "Aacute" => "Á",
        "Oacute" => "Ó",
        "Uacute" => "Ú",
        "Ntilde" => "Ñ",
        "Ouml" => "Ö",
        "Uuml" => "Ü",
        "Auml" => "Ä",
        _ => return None,
    })
}

/// Legacy entity names htmlparser2 also decodes without a `;` (the HTML spec's list).
const LEGACY: [&str; 106] = [
    "AElig", "AMP", "Aacute", "Acirc", "Agrave", "Aring", "Atilde", "Auml", "COPY", "Ccedil", "ETH", "Eacute", "Ecirc", "Egrave", "Euml", "GT", "Iacute", "Icirc", "Igrave",
    "Iuml", "LT", "Ntilde", "Oacute", "Ocirc", "Ograve", "Oslash", "Otilde", "Ouml", "QUOT", "REG", "THORN", "Uacute", "Ucirc", "Ugrave", "Uuml", "Yacute", "aacute",
    "acirc", "acute", "aelig", "agrave", "amp", "aring", "atilde", "auml", "brvbar", "ccedil", "cedil", "cent", "copy", "curren", "deg", "divide", "eacute", "ecirc",
    "egrave", "eth", "euml", "frac12", "frac14", "frac34", "gt", "iacute", "icirc", "iexcl", "igrave", "iquest", "iuml", "laquo", "lt", "macr", "micro", "middot", "nbsp",
    "not", "ntilde", "oacute", "ocirc", "ograve", "ordf", "ordm", "oslash", "otilde", "ouml", "para", "plusmn", "pound", "quot", "raquo", "reg", "sect", "shy", "sup1",
    "sup2", "sup3", "szlig", "thorn", "times", "uacute", "ucirc", "ugrave", "uml", "uuml", "yacute", "yen", "yuml",
];

/// Entities decoded as htmlparser2 does for the text we accept; `None` when unsure.
fn decode(s: &str) -> Option<String> {
    if !s.contains('&') {
        return Some(s.to_string());
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        if let Some(num) = after.strip_prefix('#') {
            let (hex, digits) = match num.strip_prefix(['x', 'X']) {
                Some(h) => (true, h),
                None => (false, num),
            };
            let len = digits.bytes().take_while(|b| if hex { b.is_ascii_hexdigit() } else { b.is_ascii_digit() }).count();
            if len == 0 {
                // `&#` with no digits stays as written.
                out.push('&');
                rest = after;
                continue;
            }
            if digits.as_bytes().get(len) != Some(&b';') || len > 7 {
                return None;
            }
            let code = u32::from_str_radix(&digits[..len], if hex { 16 } else { 10 }).ok()?;
            // C1 controls map to windows-1252 and nulls/surrogates to U+FFFD: not followed here.
            if code == 0 || (0x80..=0x9f).contains(&code) || code > 0x10ffff || (0xd800..=0xdfff).contains(&code) {
                return None;
            }
            out.push(char::from_u32(code)?);
            rest = &digits[len + 1..];
            continue;
        }
        let len = after.bytes().take_while(|b| b.is_ascii_alphanumeric()).count();
        if len == 0 {
            out.push('&');
            rest = after;
            continue;
        }
        let name = &after[..len];
        if after.as_bytes().get(len) == Some(&b';') {
            out.push_str(named_entity(name)?);
            rest = &after[len + 1..];
            continue;
        }
        // No `;`: a whole legacy name decodes (`&amp R&D`); a longer word starting with one is
        // not followed here; anything else is plain text.
        if LEGACY.contains(&name) {
            out.push_str(named_entity(name)?);
            rest = &after[len..];
            continue;
        }
        if LEGACY.iter().any(|l| name.starts_with(l)) {
            return None;
        }
        out.push('&');
        rest = after;
    }
    out.push_str(rest);
    Some(out)
}

/// sanitize-html's `escapeHtml` with entities decoded first.
fn escape(s: &str, quote: bool) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' if quote => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
    out
}

/// launder's `naughtyHref` for this allow-list (`allowProtocolRelative: false`).
fn naughty(tag: &str, href: &str) -> bool {
    // `cleanHref`: characters browsers ignore are removed first.
    let clean: String = href.chars().filter(|c| (*c as u32) > 0x20 && !matches!(*c as u32, 0x7f..=0x9f) && !matches!(*c, '\u{200b}'..='\u{200d}' | '\u{feff}')).collect();
    let b = clean.as_bytes();
    let scheme_len = if b.first().is_some_and(u8::is_ascii_alphabetic) {
        b.iter().take_while(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'+')).count()
    } else {
        0
    };
    if scheme_len == 0 || b.get(scheme_len) != Some(&b':') {
        return b.len() >= 2 && matches!(b[0], b'/' | b'\\') && matches!(b[1], b'/' | b'\\');
    }
    let scheme = clean[..scheme_len].to_ascii_lowercase();
    let allowed: &[&str] = if tag == "img" { &["https", "http"] } else { &["https", "http", "mailto", "tel"] };
    !allowed.contains(&scheme.as_str())
}

enum Ev {
    Open(String, Vec<(String, String)>),
    Close(String),
    Text(String),
}

/// htmlparser2's tokenizer and tree rules, as events; `None` when the input leaves our lane.
fn events(html: &str) -> Option<Vec<Ev>> {
    let mut ev: Vec<Ev> = Vec::new();
    let mut stack: Vec<String> = Vec::new();
    let b = html.as_bytes();
    let mut i = 0;
    let mut text_from = 0;
    macro_rules! flush {
        ($to:expr) => {
            if $to > text_from {
                ev.push(Ev::Text(decode(&html[text_from..$to])?));
            }
        };
    }
    let close_to = |ev: &mut Vec<Ev>, stack: &mut Vec<String>, name: &str| {
        if let Some(pos) = stack.iter().rposition(|t| t == name) {
            while stack.len() > pos {
                let t = stack.pop().unwrap();
                ev.push(Ev::Close(t));
            }
            true
        } else {
            false
        }
    };
    while i < b.len() {
        if b[i] != b'<' {
            i += 1;
            continue;
        }
        let next = b.get(i + 1).copied();
        match next {
            Some(c) if c.is_ascii_alphabetic() => {
                flush!(i);
                // Start tag.
                let mut j = i + 1;
                while j < b.len() && !b[j].is_ascii_whitespace() && b[j] != b'/' && b[j] != b'>' {
                    j += 1;
                }
                let name = html[i + 1..j].to_ascii_lowercase();
                let mut attrs: Vec<(String, String)> = Vec::new();
                loop {
                    while j < b.len() && (b[j].is_ascii_whitespace() || b[j] == b'/') {
                        j += 1;
                    }
                    if j >= b.len() {
                        return None;
                    }
                    if b[j] == b'>' {
                        j += 1;
                        break;
                    }
                    let start = j;
                    while j < b.len() && !b[j].is_ascii_whitespace() && !matches!(b[j], b'=' | b'>' | b'/') {
                        j += 1;
                    }
                    let an = html[start..j].to_ascii_lowercase();
                    while j < b.len() && b[j].is_ascii_whitespace() {
                        j += 1;
                    }
                    let mut value = String::new();
                    if b.get(j) == Some(&b'=') {
                        j += 1;
                        while j < b.len() && b[j].is_ascii_whitespace() {
                            j += 1;
                        }
                        match b.get(j) {
                            Some(q @ (b'"' | b'\'')) => {
                                let q = *q;
                                let from = j + 1;
                                let end = html[from..].find(q as char)? + from;
                                value = decode(&html[from..end])?;
                                j = end + 1;
                            }
                            Some(_) => {
                                let from = j;
                                while j < b.len() && !b[j].is_ascii_whitespace() && b[j] != b'>' {
                                    j += 1;
                                }
                                value = decode(&html[from..j])?;
                            }
                            None => return None,
                        }
                    }
                    // htmlparser2 keeps the first of a repeated attribute.
                    if !an.is_empty() && !attrs.iter().any(|(k, _)| *k == an) {
                        attrs.push((an, value));
                    }
                }
                if BAIL.contains(&name.as_str()) || (name == "form" && stack.iter().any(|t| t == "form")) {
                    return None;
                }
                let implied = implies_close(&name);
                while stack.last().is_some_and(|t| implied.contains(&t.as_str())) {
                    let t = stack.pop().unwrap();
                    ev.push(Ev::Close(t));
                }
                let void = VOID.contains(&name.as_str());
                ev.push(Ev::Open(name.clone(), attrs));
                if void {
                    ev.push(Ev::Close(name.clone()));
                } else {
                    stack.push(name.clone());
                }
                i = j;
                if RAW.contains(&name.as_str()) {
                    // Raw text to `</name`.
                    let lower = html[i..].to_ascii_lowercase();
                    let end = lower.find(&format!("</{name}"))? + i;
                    if end > i {
                        let raw = &html[i..end];
                        ev.push(Ev::Text(if name == "title" || name == "textarea" { decode(raw)? } else { raw.to_string() }));
                    }
                    let gt = html[end..].find('>')? + end;
                    close_to(&mut ev, &mut stack, &name);
                    i = gt + 1;
                }
                text_from = i;
            }
            Some(b'/') => {
                flush!(i);
                if !b.get(i + 2).is_some_and(u8::is_ascii_alphabetic) {
                    return None;
                }
                let mut j = i + 2;
                while j < b.len() && !b[j].is_ascii_whitespace() && b[j] != b'/' && b[j] != b'>' {
                    j += 1;
                }
                let name = html[i + 2..j].to_ascii_lowercase();
                let gt = html[j..].find('>')? + j;
                if BAIL.contains(&name.as_str()) {
                    return None;
                }
                if !VOID.contains(&name.as_str()) {
                    if !close_to(&mut ev, &mut stack, &name) && name == "p" {
                        ev.push(Ev::Open("p".into(), vec![]));
                        ev.push(Ev::Close("p".into()));
                    }
                } else if name == "br" {
                    ev.push(Ev::Open("br".into(), vec![]));
                    ev.push(Ev::Close("br".into()));
                }
                i = gt + 1;
                text_from = i;
            }
            Some(b'!') => {
                flush!(i);
                if html[i..].starts_with("<!--") {
                    let end = html[i + 4..].find("-->")? + i + 4;
                    i = end + 3;
                } else {
                    i = html[i..].find('>')? + i + 1;
                }
                text_from = i;
            }
            Some(b'?') => {
                flush!(i);
                i = html[i..].find('>')? + i + 1;
                text_from = i;
            }
            _ => i += 1,
        }
    }
    flush!(b.len());
    while let Some(t) = stack.pop() {
        ev.push(Ev::Close(t));
    }
    Some(ev)
}

struct Frame {
    tag: String,
    skip: bool,
    tag_position: usize,
    src: Option<String>,
}

/// sanitize-html over the events, with the storefront's options.
fn sanitize(html: &str) -> Option<String> {
    let mut result = String::new();
    let mut stack: Vec<Frame> = Vec::new();
    let mut skip_text = false;
    let mut skip_depth = 0usize;
    for e in events(html)? {
        match e {
            Ev::Open(name, attrs) => {
                if skip_text {
                    skip_depth += 1;
                    continue;
                }
                let allowed = TAGS.contains(&name.as_str());
                let mut frame = Frame { tag: name.clone(), skip: !allowed, tag_position: result.len(), src: None };
                if !allowed {
                    if NON_TEXT.contains(&name.as_str()) {
                        skip_text = true;
                        skip_depth = 1;
                    }
                    stack.push(frame);
                    continue;
                }
                // `transformTags`.
                let mut attrs = attrs;
                let set = |attrs: &mut Vec<(String, String)>, k: &str, v: &str| match attrs.iter_mut().find(|(n, _)| n == k) {
                    Some(slot) => slot.1 = v.to_string(),
                    None => attrs.push((k.to_string(), v.to_string())),
                };
                if name == "a" && attrs.iter().any(|(k, v)| k == "target" && v == "_blank") {
                    set(&mut attrs, "rel", "noopener noreferrer");
                }
                if name == "img" {
                    set(&mut attrs, "loading", "lazy");
                    set(&mut attrs, "decoding", "async");
                }
                let allowed_attrs: &[&str] = match name.as_str() {
                    "a" => &["href", "target", "rel"],
                    "img" => &["src", "alt", "width", "height", "loading", "decoding"],
                    _ => &[],
                };
                result.push('<');
                result.push_str(&name);
                for (k, v) in &attrs {
                    if k.chars().any(|c| matches!(c, '\0' | '\t' | '\n' | '\u{c}' | '\r' | ' ' | '/' | '<' | '=' | '>')) {
                        continue;
                    }
                    if v.is_empty() && NON_BOOLEAN.contains(&k.as_str()) && k != "alt" {
                        continue;
                    }
                    if !allowed_attrs.contains(&k.as_str()) {
                        continue;
                    }
                    if (k == "href" || k == "src") && naughty(&name, v) {
                        continue;
                    }
                    if k == "src" {
                        frame.src = Some(v.clone());
                    }
                    result.push(' ');
                    result.push_str(k);
                    if !v.is_empty() {
                        result.push_str("=\"");
                        result.push_str(&escape(v, true));
                        result.push('"');
                    } else if k == "alt" {
                        result.push_str("=\"\"");
                    }
                }
                result.push_str(if SELF_CLOSING.contains(&name.as_str()) { " />" } else { ">" });
                stack.push(frame);
            }
            Ev::Text(t) => {
                if skip_text {
                    continue;
                }
                result.push_str(&escape(&t, false));
            }
            Ev::Close(name) => {
                if skip_text {
                    skip_depth -= 1;
                    if skip_depth > 0 {
                        continue;
                    }
                    skip_text = false;
                }
                let Some(frame) = stack.pop() else { continue };
                if frame.tag != name {
                    stack.push(frame);
                    continue;
                }
                if frame.skip {
                    continue;
                }
                if name == "img" {
                    // `exclusiveFilter`: an image from anywhere but http(s) or a rooted path goes.
                    let src = frame.src.as_deref().unwrap_or("");
                    let lower = src.to_ascii_lowercase();
                    let ok = lower.starts_with("http://") || lower.starts_with("https://") || (src.starts_with('/') && !src.starts_with("//"));
                    if !ok {
                        result.truncate(frame.tag_position);
                        continue;
                    }
                }
                if SELF_CLOSING.contains(&name.as_str()) {
                    continue;
                }
                result.push_str("</");
                result.push_str(&name);
                result.push('>');
            }
        }
    }
    Some(result)
}

/// `isRichtextHtml`: `/<\/?[a-z][\s\S]*>/i`.
fn is_html(v: &str) -> bool {
    let b = v.as_bytes();
    let Some(last_gt) = v.rfind('>') else { return false };
    b.iter().enumerate().any(|(i, c)| {
        if *c != b'<' {
            return false;
        }
        let j = if b.get(i + 1) == Some(&b'/') { i + 2 } else { i + 1 };
        b.get(j).is_some_and(u8::is_ascii_alphabetic) && last_gt > j
    })
}

/// `plainToRichtextHtml`.
fn plain_to_html(text: &str) -> String {
    let mut out = String::new();
    let mut paras: Vec<&str> = Vec::new();
    let mut rest = text;
    // `split(/\n{2,}/)`
    while let Some(at) = rest.find("\n\n") {
        paras.push(&rest[..at]);
        rest = rest[at..].trim_start_matches('\n');
    }
    paras.push(rest);
    for p in paras {
        let p = super::html::js_trim(p);
        if p.is_empty() {
            continue;
        }
        let esc = p.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;");
        out.push_str("<p>");
        out.push_str(&esc.replace('\n', "<br>"));
        out.push_str("</p>");
    }
    out
}

/// `richtextHtml` for a stored string; `None` when this port cannot be sure of Next's bytes.
pub fn richtext_html(value: &str) -> Option<String> {
    // Lexical JSON (the retired field): `asLexical` (only an object whose `root` is a
    // `type: "root"` node; other JSON is text), then `lexicalToHtml` through the allow-list.
    match super::lexical::as_lexical_str(value) {
        super::lexical::Lexical::Doc(doc) => return lexical_html(&doc),
        super::lexical::Lexical::Unsure => return None,
        super::lexical::Lexical::Not => {}
    }
    if super::html::js_trim(value).is_empty() {
        return Some(String::new());
    }
    if !is_html(value) {
        return Some(plain_to_html(value));
    }
    sanitize(value)
}

/// `richtextHtml` for a Lexical document (`asLexical` already true): `lexicalToHtml`, then the
/// allow-list; `None` where the TS throws or the sanitiser here is unsure.
pub fn lexical_html(doc: &serde_json::Value) -> Option<String> {
    sanitize(&super::lexical::to_html(doc).ok()?)
}

/// `rich` (settings.ts): blank stays blank, else sanitised.
pub fn rich(value: &str) -> Option<String> {
    if value.trim().is_empty() {
        return Some(String::new());
    }
    richtext_html(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value as Json;

    const CASES: &str = include_str!("../generated/richtext-cases.json");

    #[test]
    fn matches_sanitize_html() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        let mut bad = Vec::new();
        for c in &cases {
            let input = c["input"].as_str().unwrap();
            let want = c["html"].as_str().unwrap();
            let got = richtext_html(input);
            if got.as_deref() != Some(want) {
                bad.push(format!("{input:?}\n  rust: {got:?}\n  next: {want:?}"));
            }
        }
        assert!(bad.is_empty(), "{} of {} differ:\n{}", bad.len(), cases.len(), bad.join("\n"));
    }

    #[test]
    fn unsure_input_hands_back() {
        assert_eq!(richtext_html("<p>A &unknownthing; b</p>"), None);
        assert_eq!(richtext_html("<p>&ampx</p>"), None);
        assert_eq!(richtext_html("<svg><a>x</a></svg>"), None);
        // Lexical JSON (`asLexical`: a `type: "root"` root) is converted (`lexical_html_matches_ts`);
        // other JSON is plain text (`odd_settings_match_react` holds React's bytes for it).
        assert_eq!(richtext_html(r#"{"root":{"type":"root","children":[]}}"#).as_deref(), Some(""));
        assert_eq!(richtext_html(r#"{"root":{"type":"root","children":[null]}}"#), None);
        assert!(richtext_html("{\"root\":{}}").is_some_and(|h| h.starts_with("<p>")));
        assert_eq!(richtext_html("<p>AT&T &amp; R&D</p>").as_deref(), Some("<p>AT&amp;T &amp; R&amp;D</p>"));
    }
}
