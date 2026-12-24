//! Shopify's string, link, address and small commerce filters, as
//! `packages/core/src/theme-import/filters.ts:162`-`268`: `handle`/`handleize`, `camelize`,
//! `pluralize`, `highlight`, `link_to*`, `url_for_*`, `within`, `sort_by`, `time_tag`,
//! `format_address`, `weight_with_unit`, customer links, payment marks, and the filters we answer
//! with nothing (`structured_data`, `payment_button`, ...).

use crate::liquid::context::Context;
use crate::liquid::engine::Engine;
use crate::liquid::filters::date::parse_js_date;
use crate::liquid::filters::koomerce::ks;
use crate::liquid::filters::url::{encode_uri, encode_uri_component};
use crate::liquid::filters::Args;
use crate::liquid::value::*;
use chrono::{DateTime, Datelike};
use regex::Regex;
use unicode_normalization::UnicodeNormalization;

/// `LIQUID_ROUTES` (drops.ts:561) entries the customer links use.
const ACCOUNT_LOGIN_URL: &str = "/account/login";
const ACCOUNT_LOGOUT_URL: &str = "/account/logout";
const ACCOUNT_REGISTER_URL: &str = "/account/login";

const FORM_ERRORS_HTML: &str = r#"<ul class="errors" role="alert"><li>Please check your details and try again.</li></ul>"#;

/// `escapeAttr` (filter-values.ts:60): `String(value ?? '')` with `& " < >` escaped.
pub fn escape_attr(v: &Value) -> String {
    let s = if v.is_nil() { String::new() } else { js_string(v) };
    escape_attr_str(&s)
}

pub fn escape_attr_str(s: &str) -> String {
    s.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

/// Shopify's handleize (drops.ts:366): lowercase, accents dropped, words joined by hyphens.
/// Letters outside a-z (Hindi, Chinese) are dropped too, exactly like the TS.
pub fn handleize(value: &str) -> String {
    let lower = value.to_lowercase();
    let mut out = String::with_capacity(lower.len());
    let mut dash = false;
    for c in lower.nfkd() {
        if ('\u{300}'..='\u{36f}').contains(&c) || c == '\'' || c == '"' {
            continue;
        }
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if dash && !out.is_empty() {
                out.push('-');
            }
            dash = false;
            out.push(c);
        } else {
            dash = true;
        }
    }
    out
}

/// JavaScript `/\s/` or a line terminator: what `.` does not match is a subset of this.
fn camel_sep(c: char) -> bool {
    c == '-' || c == '_' || js_space(c)
}

/// `camelize`: `/[-_\s]+(.)?/g` → the next letter upper-cased, then the first letter too.
fn camelize(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if camel_sep(c) {
            while chars.peek().is_some_and(|&n| camel_sep(n)) {
                chars.next();
            }
            if let Some(n) = chars.next() {
                out.extend(n.to_uppercase());
            }
        } else {
            out.push(c);
        }
    }
    let mut it = out.chars();
    match it.next() {
        // `.` skips line terminators, but those were all eaten above as `\s`.
        Some(f) => f.to_uppercase().collect::<String>() + it.as_str(),
        None => out,
    }
}

fn highlight(text: &str, term: &str) -> String {
    if term.is_empty() {
        return text.to_string();
    }
    match Regex::new(&format!("(?i)({})", regex::escape(term))) {
        Ok(re) => re.replace_all(text, |c: &regex::Captures| format!("<strong class=\"highlight\">{}</strong>", &c[1])).into_owned(),
        Err(_) => text.to_string(),
    }
}

/// JavaScript `Number.prototype.toFixed(digits)`: exact decimal value, halves round up.
pub fn js_to_fixed(x: f64, digits: usize) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x.abs() >= 1e21 {
        return num_to_string(x);
    }
    let neg = x < 0.0;
    // Every double's decimal expansion ends within 1074 places; Rust prints it exactly.
    let exact = format!("{:.1100}", x.abs());
    let (int, frac) = exact.split_once('.').unwrap_or((&exact, ""));
    let mut digits_v: Vec<u8> = int.bytes().chain(frac.bytes().take(digits)).collect();
    let rest = &frac[digits.min(frac.len())..];
    if rest.as_bytes().first().is_some_and(|b| *b >= b'5') {
        // Round up (JavaScript picks the larger n on a tie).
        let mut i = digits_v.len();
        loop {
            if i == 0 {
                digits_v.insert(0, b'1');
                break;
            }
            i -= 1;
            if digits_v[i] == b'9' {
                digits_v[i] = b'0';
            } else {
                digits_v[i] += 1;
                break;
            }
        }
    }
    let s = String::from_utf8(digits_v).unwrap_or_default();
    let split = s.len() - digits;
    let body = if digits == 0 { s } else { format!("{}.{}", &s[..split], &s[split..]) };
    if neg {
        format!("-{body}")
    } else {
        body
    }
}

/// `splitArgs` over the arguments from `start` on, as TS sees them (`[k, v]` pairs are named,
/// and so is any plain two-item list whose first item is text).
fn split_from(a: &Args, start: usize) -> (Vec<Value>, Obj) {
    let mut positional = Vec::new();
    let mut named = Obj::new();
    for i in start..a.len() {
        let v = a.js(i);
        match &v {
            Value::Array(p) if p.len() == 2 && matches!(p[0], Value::Str(_)) => {
                named.insert(js_string(&p[0]), p[1].clone());
            }
            _ => positional.push(v),
        }
    }
    (positional, named)
}

/// JavaScript truthiness (`title ? ... : ''`, `.filter(Boolean)`).
fn js_truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null | Value::Lit(Literal::Nil) => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}

/// `/^[\w-]+$/`.
fn attr_name_ok(k: &str) -> bool {
    !k.is_empty() && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `obj.key` the way TS reads a plain object or a drop; anything else has no fields.
fn field(v: &Value, key: &str) -> Value {
    match v {
        Value::Object(o) => o.get(key).cloned().unwrap_or_default(),
        Value::Drop(d) => d.get(key),
        _ => Value::Undefined,
    }
}

fn link_to(text: &Value, a: &Args) -> String {
    let url = a.js(0);
    let (positional, named) = split_from(a, 1);
    let title = positional.into_iter().next().unwrap_or_default();
    let attrs: String = named
        .iter()
        .filter(|(k, _)| attr_name_ok(k))
        .map(|(k, v)| format!(" {k}=\"{}\"", escape_attr(v)))
        .collect();
    let title_attr = if js_truthy(&title) { format!(" title=\"{}\"", escape_attr(&title)) } else { String::new() };
    format!("<a{attrs} href=\"{}\"{title_attr}>{}</a>", escape_attr(&url), ks(text))
}

fn within(url: &Value, collection: &Value) -> String {
    let u = field(collection, "url");
    if js_truthy(&u) {
        format!("{}{}", js_string(&u), ks(url))
    } else {
        ks(url)
    }
}

/// `Date.prototype.toISOString`.
fn iso_string(ms: f64) -> String {
    let d = DateTime::from_timestamp_millis(ms as i64).unwrap_or_default().naive_utc();
    let y = d.year();
    let year = if (0..=9999).contains(&y) { format!("{y:04}") } else if y < 0 { format!("-{:06}", -y) } else { format!("+{y:06}") };
    format!("{year}-{}", d.format("%m-%dT%H:%M:%S%.3fZ"))
}

const MONTHS: [&str; 12] = [
    "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
];

/// `formatInZone(date, { day: 'numeric', month: 'long', year: 'numeric' })`: en-IN in
/// Asia/Kolkata (UTC+05:30, no daylight saving), e.g. `5 March 2024`.
fn long_date_ist(ms: f64) -> String {
    let d = DateTime::from_timestamp_millis(ms as i64 + 330 * 60_000).unwrap_or_default().naive_utc();
    let y = d.year();
    // Intl prints the era's year with no era: 1 BC is "1", 2 BC is "2".
    let year = if y > 0 { y } else { 1 - y };
    format!("{} {} {year}", d.day(), MONTHS[d.month0() as usize])
}

fn time_tag(ctx: &Context, v: &Value, a: &Args) -> String {
    let Some(ms) = parse_js_date(&ks(v), ctx.engine.tz_offset_minutes) else { return String::new() };
    if ms.is_nan() || ms.abs() > 8.64e15 {
        return String::new();
    }
    let (_, named) = split_from(a, 0);
    let datetime = match named.get("datetime") {
        Some(d) if js_truthy(d) => ks(d),
        _ => iso_string(ms),
    };
    format!("<time datetime=\"{}\">{}</time>", escape_attr_str(&datetime), long_date_ist(ms))
}

fn format_address(v: &Value) -> String {
    if !js_truthy(v) || !v.is_object_like() {
        return String::new();
    }
    let f = |k: &str| field(v, k);
    let city_line = [f("city"), f("province"), f("zip")]
        .iter()
        .filter(|x| js_truthy(x))
        .map(js_string)
        .collect::<Vec<_>>()
        .join(" ");
    [f("name"), f("company"), f("address1"), f("address2"), Value::from(city_line), f("country")]
        .iter()
        .map(|x| ks(x).trim_matches(js_space).to_string())
        .filter(|l| !l.is_empty())
        .map(|l| format!("<span>{l}</span>"))
        .collect::<Vec<_>>()
        .join("<br>")
}

/// `paymentIcon` (filter-values.ts:305): a plain labelled card, not Shopify's artwork.
pub fn payment_icon(t: &Value) -> String {
    let raw = ks(t).replace('_', " ");
    let mut label = String::with_capacity(raw.len());
    let mut prev_word = false;
    for c in raw.chars() {
        let word = c.is_ascii_alphanumeric() || c == '_';
        if word && !prev_word {
            label.push(c.to_ascii_uppercase());
        } else {
            label.push(c);
        }
        prev_word = word;
    }
    let label = escape_attr_str(&label);
    let short = utf16_slice(&label, 0, 10);
    format!(
        r##"<svg class="icon icon--full-color" xmlns="http://www.w3.org/2000/svg" role="img" viewBox="0 0 38 24" width="38" height="24" aria-label="{label}"><rect x=".5" y=".5" width="37" height="23" rx="3" fill="#fff" stroke="#000" stroke-opacity=".07"/><text x="19" y="15" text-anchor="middle" font-family="Arial, sans-serif" font-size="6.5" font-weight="700" fill="#222">{short}</text></svg>"##
    )
}

fn blank(e: &mut Engine, name: &str) {
    e.register_filter(name, |_, _, _| Ok(Value::from("")));
}

pub fn register(e: &mut Engine) {
    e.register_filter("default_errors", |_, v, _| {
        Ok(Value::from(match &v {
            Value::Array(a) if !a.is_empty() => FORM_ERRORS_HTML,
            _ => "",
        }))
    });
    for name in ["structured_data", "payment_button", "payment_terms", "login_button", "metafield_tag", "metafield_text", "payment_type_img_url", "unit_price_with_measurement"] {
        blank(e, name);
    }
    e.register_filter("customer_login_link", |_, v, _| Ok(Value::from(format!("<a href=\"{ACCOUNT_LOGIN_URL}\">{}</a>", ks(&v)))));
    e.register_filter("customer_logout_link", |_, v, _| Ok(Value::from(format!("<a href=\"{ACCOUNT_LOGOUT_URL}\">{}</a>", ks(&v)))));
    e.register_filter("customer_register_link", |_, v, _| Ok(Value::from(format!("<a href=\"{ACCOUNT_REGISTER_URL}\">{}</a>", ks(&v)))));
    e.register_filter("payment_type_svg_tag", |_, v, _| Ok(Value::from(payment_icon(&v))));

    e.register_filter("handle", |_, v, _| Ok(Value::from(handleize(&ks(&v)))));
    e.register_filter("handleize", |_, v, _| Ok(Value::from(handleize(&ks(&v)))));
    e.register_filter("camelize", |_, v, _| Ok(Value::from(camelize(&ks(&v)))));
    e.register_filter("pluralize", |_, v, a| Ok(Value::from(if js_number(&v) == 1.0 { ks(&a.js(0)) } else { ks(&a.js(1)) })));
    e.register_filter("highlight", |_, v, a| Ok(Value::from(highlight(&ks(&v), &ks(&a.js(0))))));
    e.register_filter("url_param_escape", |_, v, _| Ok(Value::from(encode_uri_component(&ks(&v)))));
    e.register_filter("url_escape", |_, v, _| Ok(Value::from(encode_uri(&ks(&v)))));
    e.register_filter("weight_with_unit", |_, v, _| {
        let grams = if v.is_nil() { 0.0 } else { js_number(&v) };
        Ok(Value::from(format!("{} kg", js_to_fixed(grams / 1000.0, 2))))
    });

    e.register_filter("link_to", |_, v, a| Ok(Value::from(link_to(&v, a))));
    e.register_filter("url_for_type", |_, v, _| Ok(Value::from(format!("/collections/types?q={}", encode_uri_component(&ks(&v))))));
    e.register_filter("url_for_vendor", |_, v, _| Ok(Value::from(format!("/collections/vendors?q={}", encode_uri_component(&ks(&v))))));
    e.register_filter("link_to_type", |_, v, _| {
        Ok(Value::from(format!(
            "<a href=\"/collections/types?q={}\" title=\"{}\">{}</a>",
            encode_uri_component(&ks(&v)),
            escape_attr(&v),
            ks(&v)
        )))
    });
    e.register_filter("link_to_vendor", |_, v, _| {
        Ok(Value::from(format!(
            "<a href=\"/collections/vendors?q={}\" title=\"{}\">{}</a>",
            encode_uri_component(&ks(&v)),
            escape_attr(&v),
            ks(&v)
        )))
    });
    e.register_filter("link_to_tag", |_, v, a| {
        let tag = a.js(0);
        Ok(Value::from(format!("<a href=\"?tag={}\" title=\"{}\">{}</a>", encode_uri_component(&ks(&tag)), escape_attr(&tag), ks(&v))))
    });
    e.register_filter("within", |_, v, a| Ok(Value::from(within(&v, &a.js(0)))));
    e.register_filter("sort_by", |_, v, a| Ok(Value::from(format!("{}?sort_by={}", ks(&v), encode_uri_component(&ks(&a.js(0)))))));
    e.register_filter("time_tag", |ctx, v, a| Ok(Value::from(time_tag(ctx, &v, a))));
    e.register_filter("format_address", |_, v, _| Ok(Value::from(format_address(&v))));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn to_fixed_like_js() {
        assert_eq!(js_to_fixed(0.125, 2), "0.13");
        assert_eq!(js_to_fixed(1.005, 2), "1.00");
        assert_eq!(js_to_fixed(-0.001, 2), "-0.00");
        assert_eq!(js_to_fixed(-0.0, 2), "0.00");
        assert_eq!(js_to_fixed(2.675, 2), "2.67");
        assert_eq!(js_to_fixed(9.999, 2), "10.00");
    }

    #[test]
    fn handleize_like_ts() {
        assert_eq!(handleize("Héllo  Wörld's \"Best\"!"), "hello-worlds-best");
        assert_eq!(handleize("नमस्ते दुनिया"), "");
        assert_eq!(handleize("--a__b--"), "a-b");
        assert_eq!(handleize("ﬁ Ⅳ"), "fi-iv");
    }
}
