//! URL filters: `url_encode`, `url_decode`, `cgi_escape`, `uri_escape`, `slugify`, with
//! JavaScript's `encodeURIComponent` / `encodeURI` / `decodeURIComponent` underneath.

use crate::liquid::engine::Engine;
use crate::liquid::error::{Error, Result};
use crate::liquid::value::{stringify, Value};
use regex::Regex;
use std::sync::OnceLock;

fn encode(s: &str, keep: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if c.is_ascii_alphanumeric() || "-_.!~*'()".contains(c) || keep.contains(c) {
            out.push(c);
        } else {
            let mut buf = [0u8; 4];
            for b in c.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    out
}

/// JavaScript `encodeURIComponent`.
pub fn encode_uri_component(s: &str) -> String {
    encode(s, "")
}

/// JavaScript `encodeURI`.
pub fn encode_uri(s: &str) -> String {
    encode(s, ";,/?:@&=+$#")
}

/// JavaScript `decodeURIComponent` (malformed input is an error, like `URIError`).
pub fn decode_uri_component(s: &str) -> Result<String> {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok());
            match hex {
                Some(b) => {
                    out.push(b);
                    i += 3;
                }
                None => return Err(Error::render("URI malformed")),
            }
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| Error::render("URI malformed"))
}

fn slug_default() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"[^\p{M}\p{L}\p{Nd}]+").expect("regex"))
}
fn slug_pretty() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"[^\p{M}\p{L}\p{Nd}._~!$&'()+,;=@]+").expect("regex"))
}
fn slug_ascii() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"[^A-Za-z0-9]+").expect("regex"))
}
fn slug_raw() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"\s+").expect("regex"))
}

fn remove_accents(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' => out.push('a'),
            'æ' => out.push_str("ae"),
            'ç' => out.push('c'),
            'è' | 'é' | 'ê' | 'ë' => out.push('e'),
            'ì' | 'í' | 'î' | 'ï' => out.push('i'),
            'ð' => out.push('d'),
            'ñ' => out.push('n'),
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' => out.push('o'),
            'ù' | 'ú' | 'û' | 'ü' => out.push('u'),
            'ý' | 'ÿ' => out.push('y'),
            'ß' => out.push_str("ss"),
            'œ' => out.push_str("oe"),
            'þ' => out.push_str("th"),
            'ẞ' => out.push_str("SS"),
            'Œ' => out.push_str("OE"),
            'Þ' => out.push_str("TH"),
            c => out.push(c),
        }
    }
    out
}

pub fn slugify(s: &str, mode: &str, cased: bool) -> String {
    let re = match mode {
        "raw" => Some(slug_raw()),
        "default" | "latin" => Some(slug_default()),
        "pretty" => Some(slug_pretty()),
        "ascii" => Some(slug_ascii()),
        _ => None,
    };
    let mut s = s.to_string();
    if let Some(re) = re {
        if mode == "latin" {
            s = remove_accents(&s);
        }
        s = re.replace_all(&s, "-").into_owned();
        if s.starts_with('-') {
            s.remove(0);
        }
        if s.ends_with('-') {
            s.pop();
        }
    }
    if cased {
        s
    } else {
        s.to_lowercase()
    }
}

pub fn register(e: &mut Engine) {
    e.register_filter("url_decode", |_, v, _| Ok(Value::from(decode_uri_component(&stringify(&v).replace('+', " "))?)));
    e.register_filter("url_encode", |_, v, _| Ok(Value::from(encode_uri_component(&stringify(&v)).replace("%20", "+"))));
    e.register_filter("cgi_escape", |_, v, _| {
        let s = encode_uri_component(&stringify(&v)).replace("%20", "+");
        let s = s.replace('!', "%21").replace('\'', "%27").replace('(', "%28").replace(')', "%29").replace('*', "%2A");
        Ok(Value::from(s))
    });
    e.register_filter("uri_escape", |_, v, _| Ok(Value::from(encode_uri(&stringify(&v)).replace("%5B", "[").replace("%5D", "]"))));
    e.register_filter("slugify", |_, v, a| {
        let mode = match a.js(0) {
            Value::Undefined => "default".to_string(),
            m => stringify(&m),
        };
        let cased = crate::liquid::value::is_truthy(&a.js(1)) && !matches!(a.js(1), Value::Str(ref s) if s.is_empty()) && !matches!(a.js(1), Value::Num(n) if n == 0.0);
        Ok(Value::from(slugify(&stringify(&v), &mode, cased)))
    });
}
