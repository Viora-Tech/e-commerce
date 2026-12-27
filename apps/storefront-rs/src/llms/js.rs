//! Small JavaScript and zod behaviours the llms.txt and feed ports need to match byte-for-byte:
//! `\s` and `String.prototype.trim`, UTF-16 lengths, `formatMoney` for INR, and the parts of
//! `parsePreferences` (packages/core/src/online-store/preferences.ts) these files read.
use serde_json::Value;

/// JS `\s` (and what `trim` strips): WhiteSpace + LineTerminator.
pub(crate) fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}'
            | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}'
    )
}

/// `String.prototype.trim`.
pub(crate) fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

/// `s.replace(/[<extra>\s]+/g, ' ')`: every run of JS whitespace (or `extra` chars) becomes one space.
pub(crate) fn collapse(s: &str, extra: &[char]) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_run = false;
    for c in s.chars() {
        if is_js_space(c) || extra.contains(&c) {
            if !in_run {
                out.push(' ');
                in_run = true;
            }
        } else {
            out.push(c);
            in_run = false;
        }
    }
    out
}

/// A JS string's `.length` (UTF-16 code units), what zod's min/max count.
pub(crate) fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// zod `z.string().trim().min(min).max(max)`: the trimmed value, or None when it fails.
/// `Missing` input takes `default` when given (zod `.default`).
pub(crate) fn zstr_trim(v: Option<&Value>, min: usize, max: usize, default: Option<&str>) -> Option<String> {
    match v {
        None => default.map(|d| d.to_string()),
        Some(Value::String(s)) => {
            let t = js_trim(s);
            let n = utf16_len(t);
            (n >= min && n <= max).then(|| t.to_string())
        }
        _ => None,
    }
}

/// packages/money formatMoney(minor, 'INR'): en-IN grouping, ₹, decimals only when not whole.
pub(crate) fn format_inr(paise: i64) -> String {
    let neg = paise < 0;
    let a = paise.unsigned_abs();
    let whole = (a / 100).to_string();
    let frac = a % 100;
    // en-IN: last three digits, then groups of two.
    let mut grouped = String::new();
    let len = whole.len();
    if len <= 3 {
        grouped.push_str(&whole);
    } else {
        let head = &whole[..len - 3];
        let tail = &whole[len - 3..];
        let first = head.len() % 2;
        if first == 1 {
            grouped.push_str(&head[..1]);
        }
        let mut i = first;
        while i < head.len() {
            if !grouped.is_empty() {
                grouped.push(',');
            }
            grouped.push_str(&head[i..i + 2]);
            i += 2;
        }
        grouped.push(',');
        grouped.push_str(tail);
    }
    let sign = if neg { "-" } else { "" };
    if frac == 0 {
        format!("{sign}₹{grouped}")
    } else {
        format!("{sign}₹{grouped}.{frac:02}")
    }
}

fn part<'a>(prefs: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    prefs.and_then(|p| p.as_object()).and_then(|o| o.get(key))
}

/// zod `z.boolean().default(d)`.
fn zbool(v: Option<&Value>, d: bool) -> Option<bool> {
    match v {
        None => Some(d),
        Some(Value::Bool(b)) => Some(*b),
        _ => None,
    }
}

/// MediaRefSchema.nullable().default(null): ok or not.
fn media_ref_ok(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::Object(o)) => {
            let id_ok = matches!(o.get("mediaId"), Some(Value::String(s)) if utf16_len(s) >= 1);
            let url_ok = match o.get("url") {
                Some(Value::String(u)) => {
                    u.starts_with("http://")
                        || u.starts_with("https://")
                        || (u.starts_with('/') && !u.starts_with("//"))
                }
                _ => false,
            };
            id_ok && url_ok
        }
        _ => false,
    }
}

/// `parsePreferences(prefs).seo.description`: '' when the seo part is missing or invalid.
pub(crate) fn seo_description(prefs: Option<&Value>) -> String {
    let seo = match part(prefs, "seo") {
        None => return String::new(),
        Some(Value::Object(o)) => o,
        Some(_) => return String::new(),
    };
    let title = zstr_trim(seo.get("title"), 0, 70, Some(""));
    let desc = zstr_trim(seo.get("description"), 0, 320, Some(""));
    let alt = zstr_trim(seo.get("imageAlt"), 0, 200, Some(""));
    match (title, desc, alt, media_ref_ok(seo.get("image"))) {
        (Some(_), Some(d), Some(_), true) => d,
        _ => String::new(),
    }
}

/// `parsePreferences(prefs).password.enabled` (PasswordSchema with its refine).
pub(crate) fn password_enabled(prefs: Option<&Value>) -> bool {
    let p = match part(prefs, "password") {
        Some(Value::Object(o)) => o,
        _ => return false,
    };
    let enabled = zbool(p.get("enabled"), false);
    let password = match p.get("password") {
        None => Some(String::new()),
        Some(Value::String(s)) if utf16_len(s) <= 100 => Some(s.clone()),
        _ => None,
    };
    let message_ok = zstr_trim(p.get("message"), 0, 500, Some("")).is_some();
    match (enabled, password) {
        (Some(en), Some(pw)) if message_ok && (!en || utf16_len(js_trim(&pw)) >= 4) => en,
        _ => false,
    }
}

/// `parsePreferences(prefs).feeds.products`: off unless switched on.
pub(crate) fn feeds_products(prefs: Option<&Value>) -> bool {
    match part(prefs, "feeds") {
        Some(Value::Object(o)) => zbool(o.get("products"), false).unwrap_or(false),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inr() {
        assert_eq!(format_inr(0), "₹0");
        assert_eq!(format_inr(89900), "₹899");
        assert_eq!(format_inr(12340000), "₹1,23,400");
        assert_eq!(format_inr(12340050), "₹1,23,400.50");
        assert_eq!(format_inr(100000000000), "₹1,00,00,00,000");
        assert_eq!(format_inr(-123456), "-₹1,234.56");
        assert_eq!(format_inr(5), "₹0.05");
    }
}
