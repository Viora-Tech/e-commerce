//! Content entry and extra field values (core metaobjects `validate.ts` validateItem /
//! validateGroup / validateFieldValue / validateFields / collectReferences, `field-values.ts`
//! validateRichItem, `references.ts` referenceProblems) and the three writes built on them:
//! `metaobjects.createEntry`, `metaobjects.updateEntry`, `metaobjects.setMetafields`.
//! Every value is checked the way TS checks it (JS trim, UTF-16 lengths, JS number text); a
//! case where JS and Rust could part ways (a non-ASCII link, a date and time V8 might read
//! differently, a rule of an odd type, a slug of non-ASCII text) hands the call back first.
use super::kit_writes_a::{back, is_uuid, ok_true, parse_in, s_at, slugify, uuid_at};
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

/// A checked value, or the words TS shows after the field's name.
type Res = Result<Value, String>;

const SINGLE_LINE_MAX: f64 = 5_000.0;
const MULTI_LINE_MAX: f64 = 65_000.0;
const URL_MAX: usize = 2_048;
const LIST_MAX: f64 = 250.0;
const GROUP_ROWS_MAX: f64 = 100.0;
const LINK_LABEL_MAX: usize = 200;
const DEFAULT_RATING_MAX: f64 = 5.0;
const REFERENCE_TYPES: [&str; 7] =
    ["file", "product_reference", "collection_reference", "metaobject_reference", "page_reference", "variant_reference", "article_reference"];
/// Names every plain JS object answers through its prototype: `raw[key]` finds them even when
/// the field was not sent.
const PROTO_KEYS: [&str; 7] = ["constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf"];

fn js_ws(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

pub(super) fn js_trim(s: &str) -> &str {
    s.trim_matches(js_ws)
}

fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `String(n)` for the numbers a rule or a value can hold; odd magnitudes hand back.
fn js_num(n: f64) -> R<String> {
    if n.fract() == 0.0 && n.abs() < 1e21 {
        return Ok(format!("{}", n as i128));
    }
    if n.is_finite() && n.abs() >= 1e-6 && n.abs() < 1e21 {
        return Ok(format!("{n}"));
    }
    Err(back("number text: outside the range JS and Rust print alike"))
}

/// A JS number as JSON stores it (whole numbers without a fraction, -0 as 0).
fn num_v(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

fn safe_int(n: f64) -> bool {
    n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0
}

/// `toNumber` / field-values `number`: a JSON number, or text like `-12.5`.
fn number(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64().filter(|f| f.is_finite()),
        Value::String(s) => {
            let t = js_trim(s);
            let body = t.strip_prefix('-').unwrap_or(t);
            let (int, frac) = match body.split_once('.') {
                Some((a, b)) => (a, Some(b)),
                None => (body, None),
            };
            let digits = |x: &str| !x.is_empty() && x.bytes().all(|b| b.is_ascii_digit());
            if digits(int) && frac.is_none_or(digits) {
                t.parse::<f64>().ok()
            } else {
                None
            }
        }
        _ => None,
    }
}

fn record(v: Option<&Value>) -> Option<&Map<String, Value>> {
    v.and_then(Value::as_object)
}

/// `isEmptyValue`.
fn is_empty(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::String(s)) => js_trim(s).is_empty(),
        Some(Value::Array(a)) => a.iter().all(|x| is_empty(Some(x))),
        Some(Value::Object(o)) => !o.contains_key("root") && o.values().all(|x| is_empty(Some(x))),
        Some(_) => false,
    }
}

// ---- rules (`FieldValidations`) read with JS semantics -------------------------------------

fn rule<'a>(rules: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    rules.and_then(|r| r.get(k)).filter(|v| !v.is_null())
}

/// `typeof rules?.k === 'number' ? … : undefined`
fn rule_num(rules: Option<&Value>, k: &str) -> Option<f64> {
    rule(rules, k).and_then(Value::as_f64)
}

/// `rules?.k ?? dflt` for a number rule; a rule of another type hands back.
fn rule_num_or(rules: Option<&Value>, k: &str, dflt: f64) -> R<f64> {
    match rule(rules, k) {
        None => Ok(dflt),
        Some(v) => v.as_f64().ok_or_else(|| back(format!("rule {k}: not a number"))),
    }
}

/// `rules?.choices`: Ok(None) when absent, the strings when an array of strings.
fn rule_choices(rules: Option<&Value>) -> R<Option<Vec<String>>> {
    match rule(rules, "choices") {
        None => Ok(None),
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| x.as_str().map(String::from).ok_or_else(|| back("rule choices: not text")))
            .collect::<R<Vec<_>>>()
            .map(Some),
        Some(_) => Err(back("rule choices: not a list")),
    }
}

fn cmp16(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// `checkText`.
fn check_text(s: &str, hard_max: f64, rules: Option<&Value>, with_choices: bool) -> R<Option<String>> {
    let max = rule_num_or(rules, "maxLength", hard_max)?.min(hard_max);
    if (len16(s) as f64) > max {
        return Ok(Some(format!("must be {} characters or fewer", js_num(max)?)));
    }
    match rule(rules, "minLength") {
        None => {}
        Some(v) => {
            let n = v.as_f64().ok_or_else(|| back("rule minLength: not a number"))?;
            if (len16(s) as f64) < n {
                return Ok(Some(format!("must be at least {} characters", js_num(n)?)));
            }
        }
    }
    if with_choices {
        if let Some(choices) = rule_choices(rules)? {
            if !choices.is_empty() && !choices.iter().any(|c| c == s) {
                return Ok(Some(format!("must be one of {}", choices.join(", "))));
            }
        }
    }
    Ok(None)
}

fn check_bounds(n: f64, rules: Option<&Value>) -> R<Option<String>> {
    if let Some(min) = rule_num(rules, "min") {
        if n < min {
            return Ok(Some(format!("must be at least {}", js_num(min)?)));
        }
    }
    if let Some(max) = rule_num(rules, "max") {
        if n > max {
            return Ok(Some(format!("must be at most {}", js_num(max)?)));
        }
    }
    Ok(None)
}

fn is_real_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' || !b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return false;
    }
    let (y, m, d): (i32, u32, u32) = (s[0..4].parse().unwrap_or(0), s[5..7].parse().unwrap_or(0), s[8..10].parse().unwrap_or(0));
    // Date.UTC reads years 0-99 as 1900-1999, so getUTCFullYear never matches them.
    y >= 100 && chrono::NaiveDate::from_ymd_opt(y, m, d).is_some()
}

/// The validate.ts UUID shape (any version, any case).
fn uuid_shape(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36 && b.iter().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { *c == b'-' } else { c.is_ascii_hexdigit() })
}

/// `new URL(s)` is an http(s) address: Some(true/false), or None when it does not parse.
/// Non-ASCII text hands back (IDNA and escaping are where the two parsers could differ).
fn http_url(s: &str) -> R<Option<bool>> {
    if !s.is_ascii() {
        return Err(back("link: non-ASCII text (new URL)"));
    }
    Ok(url::Url::parse(s).ok().map(|u| u.scheme() == "http" || u.scheme() == "https"))
}

fn iso_instant() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(?:(Z)|([+-])(\d{2}):(\d{2}))$").expect("iso re")
    })
}

/// `new Date(s).toISOString()` for the ISO_INSTANT shape; Ok(None) = Invalid Date. Dates and
/// times chrono refuses (31 February, hour 24) hand back: V8's own rules there are not copied.
fn iso_string(s: &str) -> R<Option<String>> {
    let Some(c) = iso_instant().captures(s) else { return Ok(None) };
    let n = |i: usize| c.get(i).map(|m| m.as_str().parse::<u32>().unwrap_or(0)).unwrap_or(0);
    let ms = c.get(7).map(|m| {
        let d = m.as_str();
        d.parse::<u32>().unwrap_or(0) * 10u32.pow(3 - d.len() as u32)
    });
    let date = chrono::NaiveDate::from_ymd_opt(n(1) as i32, n(2), n(3)).ok_or_else(|| back("date_time: a date V8 may read its own way"))?;
    let time = chrono::NaiveTime::from_hms_milli_opt(n(4), n(5), n(6), ms.unwrap_or(0)).ok_or_else(|| back("date_time: a time V8 may read its own way"))?;
    let mut at = chrono::NaiveDateTime::new(date, time);
    if c.get(8).is_none() {
        let (h, m) = (n(10), n(11));
        if h > 23 || m > 59 {
            return Err(back("date_time: offset"));
        }
        let off = chrono::Duration::minutes(i64::from(h * 60 + m));
        at = if c.get(9).map(|m| m.as_str()) == Some("+") { at - off } else { at + off };
    }
    use chrono::{Datelike, Timelike};
    if at.year() < 0 || at.year() > 9999 || n(1) < 100 {
        return Err(back("date_time: a year toISOString prints differently"));
    }
    Ok(Some(format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        at.year(),
        at.month(),
        at.day(),
        at.hour(),
        at.minute(),
        at.second(),
        at.nanosecond() / 1_000_000
    )))
}

fn normalise_hex(v: Option<&Value>) -> Option<String> {
    let s = js_trim(v?.as_str()?);
    let hex = s.strip_prefix('#')?;
    if !(hex.len() == 3 || hex.len() == 6) || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let l = hex.to_ascii_lowercase();
    Some(if l.len() == 3 { format!("#{}", l.chars().flat_map(|c| [c, c]).collect::<String>()) } else { format!("#{l}") })
}

fn is_link_target(s: &str) -> R<bool> {
    if len16(s) > URL_MAX {
        return Ok(false);
    }
    let b = s.as_bytes();
    if b.first() == Some(&b'/') && !matches!(b.get(1), Some(b'/') | Some(b'\\')) {
        return Ok(true);
    }
    Ok(http_url(s)? == Some(true))
}

/// `validateRichItem`.
fn validate_rich(ty: &str, v: &Value, rules: Option<&Value>) -> R<Res> {
    let fail = |e: &str| Ok(Err(e.to_string()));
    match ty {
        "color" => match normalise_hex(Some(v)) {
            Some(h) => Ok(Ok(json!(h))),
            None => fail("needs a colour, like #1a2b3c"),
        },
        "date_time" => match v.as_str().map(js_trim) {
            Some(s) => match iso_string(s)? {
                Some(iso) => Ok(Ok(json!(iso))),
                None => fail("needs a date and a time"),
            },
            None => fail("needs a date and a time"),
        },
        "money" => {
            let currency = match rule(rules, "currency") {
                None => "INR".to_string(),
                Some(Value::String(s)) => s.clone(),
                Some(_) => return Err(back("rule currency: not text")),
            };
            let r = record(Some(v));
            let amount = number(if let Some(r) = r { r.get("amount") } else { Some(v) });
            let Some(amount) = amount.filter(|a| safe_int(*a) && *a >= 0.0) else {
                return fail("needs an amount, like 499");
            };
            if let Some(c) = r.and_then(|r| r.get("currency")) {
                if c.as_str() != Some(currency.as_str()) {
                    return Ok(Err(format!("must be in {currency}")));
                }
            }
            Ok(Ok(json!({ "amount": num_v(amount), "currency": currency })))
        }
        "choice" => {
            let Some(s) = v.as_str().map(js_trim) else { return fail("must be picked from the choices") };
            match rule(rules, "choices") {
                None => fail("must be picked from the choices"),
                Some(Value::Array(_)) => {
                    let choices = rule_choices(rules)?.unwrap_or_default();
                    if choices.iter().any(|c| c == s) {
                        Ok(Ok(json!(s)))
                    } else {
                        fail("must be picked from the choices")
                    }
                }
                Some(_) => Err(back("rule choices: not a list")),
            }
        }
        "link" => {
            let r = record(Some(v));
            let text = |k: &str| r.and_then(|r| r.get(k)).and_then(Value::as_str).map(js_trim).unwrap_or("").to_string();
            let (url, label) = (text("url"), text("label"));
            if url.is_empty() {
                return fail("needs a link");
            }
            if !is_link_target(&url)? {
                return fail("must be a full link, like https://example.com, or a page like /pages/about");
            }
            if len16(&label) > LINK_LABEL_MAX || label.contains(['\r', '\n']) {
                return Ok(Err(format!("text must be one line of {LINK_LABEL_MAX} characters or fewer")));
            }
            Ok(Ok(json!({ "label": label, "url": url })))
        }
        "rating" => {
            let max = rule_num_or(rules, "ratingMax", DEFAULT_RATING_MAX)?;
            let r = record(Some(v));
            let value = number(if let Some(r) = r { r.get("value") } else { Some(v) });
            match value {
                Some(x) if x >= 0.0 && x <= max => {
                    if (x * 2.0).fract() != 0.0 {
                        return fail("can only use whole or half stars");
                    }
                    Ok(Ok(json!({ "value": num_v(x), "max": num_v(max) })))
                }
                _ => Ok(Err(format!("needs 0 to {} stars", js_num(max)?))),
            }
        }
        "measurement" => {
            let units: Vec<&str> = match rule(rules, "measure") {
                None => vec![],
                Some(Value::String(m)) if m.is_empty() => vec![],
                Some(Value::String(m)) => match m.as_str() {
                    "weight" => vec!["g", "kg", "oz", "lb"],
                    "length" => vec!["mm", "cm", "m", "in", "ft"],
                    "volume" => vec!["ml", "l", "fl_oz"],
                    _ => return Err(back("rule measure: unknown kind (TS crashes)")),
                },
                Some(Value::Bool(false)) => vec![],
                Some(_) => return Err(back("rule measure: odd type")),
            };
            let r = record(Some(v));
            let Some(value) = number(r.and_then(|r| r.get("value"))).filter(|x| *x >= 0.0) else {
                return fail("needs a number, like 1.5");
            };
            let unit = r.and_then(|r| r.get("unit")).and_then(Value::as_str).unwrap_or("");
            if !units.contains(&unit) {
                return Ok(Err(format!("needs a unit: {}", units.join(", "))));
            }
            Ok(Ok(json!({ "value": num_v(value), "unit": unit })))
        }
        _ => fail("has a type we do not know"),
    }
}

/// `validateItem`: one non-empty item.
fn validate_item(ty: &str, v: &Value, rules: Option<&Value>) -> R<Res> {
    let fail = |e: &str| Ok(Err(e.to_string()));
    match ty {
        "single_line_text" => {
            let Some(raw) = v.as_str() else { return fail("must be text") };
            let s = js_trim(raw);
            if s.contains(['\r', '\n']) {
                return fail("must be a single line");
            }
            Ok(match check_text(s, SINGLE_LINE_MAX, rules, true)? {
                Some(e) => Err(e),
                None => Ok(json!(s)),
            })
        }
        "multi_line_text" => {
            let Some(raw) = v.as_str() else { return fail("must be text") };
            let joined = raw.replace("\r\n", "\n");
            let s = js_trim(&joined);
            Ok(match check_text(s, MULTI_LINE_MAX, rules, false)? {
                Some(e) => Err(e),
                None => Ok(json!(s)),
            })
        }
        "rich_text" => match v {
            Value::Object(o) if matches!(o.get("root"), Some(Value::Object(_)) | Some(Value::Array(_)) | Some(Value::Null)) => Ok(Ok(v.clone())),
            _ => fail("must be rich text"),
        },
        "number_integer" => match number(Some(v)).filter(|n| safe_int(*n)) {
            None => fail("must be a whole number"),
            Some(n) => Ok(match check_bounds(n, rules)? {
                Some(e) => Err(e),
                None => Ok(num_v(n)),
            }),
        },
        "number_decimal" => match number(Some(v)) {
            None => fail("must be a number"),
            Some(n) => Ok(match check_bounds(n, rules)? {
                Some(e) => Err(e),
                None => Ok(num_v(n)),
            }),
        },
        "boolean" => match v {
            Value::Bool(b) => Ok(Ok(json!(b))),
            Value::String(s) if s == "true" || s == "false" => Ok(Ok(json!(s == "true"))),
            _ => fail("must be yes or no"),
        },
        "date" => {
            let Some(s) = v.as_str().map(js_trim).filter(|s| is_real_date(s)) else {
                return fail("needs a date, like 2026-01-31");
            };
            if let Some(Value::String(min)) = rule(rules, "min") {
                if cmp16(s, min).is_lt() {
                    return Ok(Err(format!("must be on or after {min}")));
                }
            }
            if let Some(Value::String(max)) = rule(rules, "max") {
                if cmp16(s, max).is_gt() {
                    return Ok(Err(format!("must be on or before {max}")));
                }
            }
            Ok(Ok(json!(s)))
        }
        "url" => {
            let Some(raw) = v.as_str() else { return fail("must be a link") };
            let s = js_trim(raw);
            if len16(s) > URL_MAX {
                return fail("is too long");
            }
            match http_url(s)? {
                Some(true) => Ok(Ok(json!(s))),
                Some(false) => fail("must start with http:// or https://"),
                None => fail("must be a full link, like https://example.com"),
            }
        }
        t if REFERENCE_TYPES.contains(&t) => match v.as_str() {
            Some(s) if uuid_shape(s) => Ok(Ok(json!(s.to_ascii_lowercase()))),
            _ => fail("must be picked from the list"),
        },
        "group" => fail("must be a list of rows"),
        "color" | "date_time" | "money" | "choice" | "link" | "rating" | "measurement" => validate_rich(ty, v, rules),
        _ => fail("has a type we do not know"),
    }
}

/// What a field needs to validate a value (`FieldRule`).
struct Rule<'a> {
    name: String,
    ty: String,
    list: bool,
    required: bool,
    validations: Option<&'a Value>,
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(_) => true,
    }
}

/// A stored field (or group sub-field) as a rule; a name or type that is not text hands back.
fn rule_of(f: &Value, list: Option<bool>, required: Option<bool>) -> R<Rule<'_>> {
    let text = |k: &str| f.get(k).and_then(Value::as_str).map(String::from).ok_or_else(|| back(format!("stored field {k}: not text")));
    Ok(Rule {
        name: text("name")?,
        ty: text("type")?,
        list: list.unwrap_or_else(|| truthy(f.get("list"))),
        required: required.unwrap_or_else(|| truthy(f.get("required"))),
        validations: f.get("validations").filter(|v| !v.is_null()),
    })
}

fn no_list(ty: &str) -> bool {
    konst!("metaobject_kinds")["noList"].as_array().is_some_and(|a| a.iter().any(|x| x.as_str() == Some(ty)))
}

/// `validateGroup`.
fn validate_group(rule: &Rule<'_>, raw: &Value) -> R<Res> {
    let name = &rule.name;
    let Some(all) = raw.as_array() else { return Ok(Err(format!("{name} must be a list of rows"))) };
    let subfields: &[Value] = match rule.validations.and_then(|v| v.get("subfields")).filter(|v| !v.is_null()) {
        None => &[],
        Some(Value::Array(a)) => a,
        Some(_) => return Err(back("group subfields: not a list")),
    };
    let rows: Vec<&Value> = all.iter().filter(|r| !is_empty(Some(r))).collect();
    let max = rule_num_or(rule.validations, "maxItems", GROUP_ROWS_MAX)?.min(GROUP_ROWS_MAX);
    if (rows.len() as f64) > max {
        return Ok(Err(format!("{name} can hold at most {} rows", js_num(max)?)));
    }
    let mut out = Vec::with_capacity(rows.len());
    for (i, row) in rows.iter().enumerate() {
        let Some(row) = row.as_object() else { return Ok(Err(format!("{name} row {} must be a row of fields", i + 1))) };
        let mut clean = Map::new();
        for sub in subfields {
            let key = sub.get("key").and_then(Value::as_str).ok_or_else(|| back("group sub-field key"))?;
            if PROTO_KEYS.contains(&key) && !row.contains_key(key) {
                return Err(back("sub-field key JS finds on the prototype"));
            }
            let r = rule_of(sub, Some(false), None)?;
            match validate_field(&r, row.get(key))? {
                Err(e) => return Ok(Err(format!("{name} row {}: {e}", i + 1))),
                Ok(Value::Null) => {}
                Ok(v) => {
                    clean.insert(key.to_string(), v);
                }
            }
        }
        out.push(Value::Object(clean));
    }
    Ok(Ok(Value::Array(out)))
}

/// `validateFieldValue`: empty is null (or "is required"); lists drop empty items.
fn validate_field(rule: &Rule<'_>, raw: Option<&Value>) -> R<Res> {
    let name = &rule.name;
    if is_empty(raw) {
        return Ok(if rule.required { Err(format!("{name} is required")) } else { Ok(Value::Null) });
    }
    let raw = raw.unwrap_or(&Value::Null);
    if rule.ty == "group" {
        return validate_group(rule, raw);
    }
    if rule.list && !no_list(&rule.ty) {
        let Some(all) = raw.as_array() else { return Ok(Err(format!("{name} must be a list"))) };
        let items: Vec<&Value> = all.iter().filter(|v| !is_empty(Some(v))).collect();
        let max = rule_num_or(rule.validations, "maxItems", LIST_MAX)?.min(LIST_MAX);
        if (items.len() as f64) > max {
            return Ok(Err(format!("{name} can hold at most {} items", js_num(max)?)));
        }
        let mut out = Vec::with_capacity(items.len());
        for item in items {
            match validate_item(&rule.ty, item, rule.validations)? {
                Err(e) => return Ok(Err(format!("{name} {e}"))),
                Ok(v) => out.push(v),
            }
        }
        return Ok(Ok(Value::Array(out)));
    }
    if raw.is_array() {
        return Ok(Err(format!("{name} must be a single value")));
    }
    Ok(validate_item(&rule.ty, raw, rule.validations)?.map_err(|e| format!("{name} {e}")))
}

/// One reference found in checked values (`ReferenceUse`).
struct Use {
    ty: &'static str,
    id: String,
    source: String,
    definition_id: Option<Value>,
}

/// `collectReferences` for one rule's value.
fn collect_into(out: &mut Vec<Use>, rule: &Rule<'_>, source: &str, v: Option<&Value>) {
    if rule.ty == "group" {
        let Some(rows) = v.and_then(Value::as_array) else { return };
        let keys: Vec<&str> = rule
            .validations
            .and_then(|x| x.get("subfields"))
            .and_then(Value::as_array)
            .map(|a| a.iter().filter(|s| s.get("type").and_then(Value::as_str) == Some("file")).filter_map(|s| s.get("key").and_then(Value::as_str)).collect())
            .unwrap_or_default();
        for row in rows {
            for k in &keys {
                if let Some(id) = row.get(*k).and_then(Value::as_str) {
                    out.push(Use { ty: "file", id: id.to_string(), source: source.to_string(), definition_id: None });
                }
            }
        }
        return;
    }
    let Some(ty) = REFERENCE_TYPES.iter().find(|t| **t == rule.ty) else { return };
    let ids: Vec<&Value> = match v {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.iter().collect(),
        Some(x) => vec![x],
    };
    for id in ids {
        if let Some(s) = id.as_str() {
            out.push(Use {
                ty,
                id: s.to_string(),
                source: source.to_string(),
                definition_id: rule.validations.and_then(|x| x.get("metaobjectDefinitionId")).cloned(),
            });
        }
    }
}

/// `referenceProblems`: per source, the first missing (or wrong-type) record, in use order.
async fn reference_problems(ctx: &Ctx<'_>, uses: &[Use]) -> R<Vec<(String, String)>> {
    let ids_of = |ty: &str| -> R<Vec<uuid::Uuid>> {
        let mut seen: Vec<uuid::Uuid> = Vec::new();
        for u in uses.iter().filter(|u| u.ty == ty) {
            let id: uuid::Uuid = u.id.parse().map_err(|_| back("reference id"))?;
            if !seen.contains(&id) {
                seen.push(id);
            }
        }
        Ok(seen)
    };
    let tables = [("file", "media"), ("product_reference", "product"), ("collection_reference", "collection"), ("page_reference", "page"), ("variant_reference", "variant"), ("article_reference", "article")];
    let mut found: Vec<(&str, Vec<String>)> = Vec::new();
    for (ty, table) in tables {
        let ids = ids_of(ty)?;
        let mut have = Vec::new();
        if !ids.is_empty() {
            // rust-api-ok: table name from the fixed list above; ids are bound
            let rows = query_c(ctx, &format!(r#"select "id"::text from "{table}" where "{table}"."id" = any($1)"#), &[&ids]).await?;
            have = rows.iter().map(|r| r.get::<_, String>(0)).collect();
        }
        found.push((ty, have));
    }
    let entry_ids = ids_of("metaobject_reference")?;
    let mut entry_def: Vec<(String, String)> = Vec::new();
    if !entry_ids.is_empty() {
        let rows = query_c(ctx, r#"select "id"::text, "definition_id"::text from "metaobject" where "metaobject"."id" = any($1)"#, &[&entry_ids]).await?;
        entry_def = rows.iter().map(|r| (r.get(0), r.get(1))).collect();
    }
    let mut problems: Vec<(String, String)> = Vec::new();
    for u in uses {
        if problems.iter().any(|(s, _)| *s == u.source) {
            continue;
        }
        if u.ty == "metaobject_reference" {
            match entry_def.iter().find(|(id, _)| *id == u.id) {
                None => problems.push((u.source.clone(), "links to an entry that was deleted. Pick another one".into())),
                Some((_, def)) => {
                    let wrong = match &u.definition_id {
                        None => false,
                        Some(v) if !truthy(Some(v)) => false,
                        Some(Value::String(want)) => def != want,
                        Some(_) => true,
                    };
                    if wrong {
                        problems.push((u.source.clone(), "links to an entry of a different content type. Pick one from the list".into()));
                    }
                }
            }
        } else if !found.iter().find(|(t, _)| *t == u.ty).is_some_and(|(_, have)| have.contains(&u.id)) {
            let msg = if u.ty == "file" { "uses a file that was deleted. Pick another file" } else { "links to something that was deleted. Pick another one" };
            problems.push((u.source.clone(), msg.into()));
        }
    }
    Ok(problems)
}

/// `InvalidMetaobject` through `invalidToBadRequest`, with its per-field errors.
fn invalid_fields(errors: &[(String, String)]) -> Out {
    let msg = errors.iter().map(|(_, e)| e.as_str()).collect::<Vec<_>>().join(". ");
    let fe: Map<String, Value> = errors.iter().map(|(k, e)| (k.clone(), json!(e))).collect();
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(json!({ "fieldErrors": fe })))
}

fn invalid(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(json!({ "fieldErrors": {} })))
}

/// `validEntryValues`: the definition's fields checked, then every reference confirmed.
async fn valid_entry_values(ctx: &Ctx<'_>, fields: &[Value], raw: &Map<String, Value>) -> R<Map<String, Value>> {
    let mut rules = Vec::with_capacity(fields.len());
    for f in fields {
        let key = f.get("key").and_then(Value::as_str).ok_or_else(|| back("stored field key"))?;
        if PROTO_KEYS.contains(&key) && !raw.contains_key(key) {
            return Err(back("field key JS finds on the prototype"));
        }
        rules.push((key, rule_of(f, None, None)?));
    }
    let mut values = Map::new();
    let mut errors: Vec<(String, String)> = Vec::new();
    for (key, rule) in &rules {
        match validate_field(rule, raw.get(*key))? {
            Err(e) => errors.push((key.to_string(), e)),
            Ok(Value::Null) => {}
            Ok(v) => {
                values.insert(key.to_string(), v);
            }
        }
    }
    if errors.is_empty() {
        let mut uses = Vec::new();
        for (key, rule) in &rules {
            collect_into(&mut uses, rule, key, values.get(*key));
        }
        for (key, msg) in reference_problems(ctx, &uses).await? {
            let name = rules.iter().find(|(k, _)| *k == key).map(|(_, r)| r.name.clone()).unwrap_or_else(|| key.clone());
            errors.push((key, format!("{name} {msg}")));
        }
    }
    if !errors.is_empty() {
        return Err(invalid_fields(&errors));
    }
    Ok(values)
}

/// A content type as entries need it: id, name, display-name key, fields.
struct Definition {
    id: String,
    name: String,
    display_name_key: Option<String>,
    fields: Vec<Value>,
}

async fn definition(ctx: &Ctx<'_>, id: &uuid::Uuid) -> R<Option<Definition>> {
    let row = query_opt_c(ctx, r#"select "id"::text, "name", "display_name_key", "fields" from "metaobject_definition" where "metaobject_definition"."id" = $1"#, &[id]).await?;
    let Some(r) = row else { return Ok(None) };
    let fields: Value = r.get(3);
    let fields = fields.as_array().cloned().ok_or_else(|| back("stored fields: not a list"))?;
    Ok(Some(Definition { id: r.get(0), name: r.get(1), display_name_key: r.get(2), fields }))
}

/// `entryDisplayName`.
fn display_name(key: Option<&str>, fields: &Map<String, Value>, handle: &str) -> R<String> {
    let v = key.filter(|k| !k.is_empty()).and_then(|k| fields.get(k));
    match v {
        Some(Value::String(s)) if !js_trim(s).is_empty() => Ok(js_trim(s).to_string()),
        Some(Value::Number(n)) => js_num(n.as_f64().unwrap_or(0.0)),
        _ => Ok(handle.to_string()),
    }
}

/// `uniqueEntryHandle`: the slug, else `slug-2`, `slug-3`… among this type's entries.
async fn unique_entry_handle(ctx: &Ctx<'_>, definition_id: &str, base: &str, except_id: Option<&str>) -> R<String> {
    let slug = slugify(base).ok_or_else(|| back("handle: non-ASCII text (slugify)"))?;
    let slug = if slug.is_empty() { "entry".to_string() } else { slug };
    let def: uuid::Uuid = definition_id.parse().map_err(|_| back("definition id"))?;
    let like = format!("{slug}-%");
    let rows = query_c(
        ctx,
        r#"select "id"::text, "handle" from "metaobject" where ("metaobject"."definition_id" = $1 and ("metaobject"."handle" = $2 or "metaobject"."handle" ilike $3))"#,
        &[&def, &slug, &like],
    )
    .await?;
    let taken: Vec<String> = rows.iter().filter(|r| Some(r.get::<_, String>(0).as_str()) != except_id).map(|r| r.get(1)).collect();
    if !taken.contains(&slug) {
        return Ok(slug);
    }
    let mut n = 2;
    loop {
        let c = format!("{slug}-{n}");
        if !taken.contains(&c) {
            return Ok(c);
        }
        n += 1;
    }
}

fn fields_in(write: &Value) -> R<&Map<String, Value>> {
    write.get("fields").and_then(Value::as_object).ok_or_else(|| back("input: fields"))
}

const DEFINITION_GONE: &str = "This content type was deleted. Go back to Content types and open another";

/// `metaobjects.createEntry`.
pub async fn mo_create_entry(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_mo_entry_create"), &i)?;
    let def_id = uuid_at(&input, "definitionId")?;
    let Some(def) = definition(ctx, &def_id).await? else { return Err(invalid(DEFINITION_GONE)) };
    let values = valid_entry_values(ctx, &def.fields, fields_in(&input)?).await?;
    let base = match s_at(&input, "handle").filter(|h| !h.is_empty()) {
        Some(h) => h.to_string(),
        None => display_name(def.display_name_key.as_deref(), &values, &def.name)?,
    };
    let handle = unique_entry_handle(ctx, &def.id, &base, None).await?;
    let status = s_at(&input, "status").unwrap_or("active").to_string();
    let did: uuid::Uuid = def.id.parse().map_err(|_| back("definition id"))?;
    let row = super::query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "metaobject" ("id", "store_id", "definition_id", "handle", "fields", "status") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5) returning "id"::text"#
        ),
        &[&ctx.scope.member.store_id, &did, &handle, &Value::Object(values), &status],
    )
    .await?;
    let out = V::obj().set("id", row.get::<_, String>(0)).set("handle", handle).build();
    record_change(ctx, "metaobjects.createEntry", &i, &out).await;
    Ok(out)
}

/// `metaobjects.updateEntry`.
pub async fn mo_update_entry(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_mo_entry_update"), &i)?;
    let id_raw = s_at(&input, "id").unwrap_or_default().to_string();
    let id = uuid_at(&input, "id")?;
    let write = input.get("write").ok_or_else(|| back("input: write"))?;
    let want_def = s_at(write, "definitionId").unwrap_or_default();
    let cur = query_opt_c(ctx, r#"select "definition_id"::text, "handle" from "metaobject" where "metaobject"."id" = $1"#, &[&id]).await?;
    let Some(cur) = cur.filter(|r| r.get::<_, String>(0) == want_def) else {
        return Err(invalid("This entry was deleted. Go back to the list and open another"));
    };
    let cur_def: uuid::Uuid = cur.get::<_, String>(0).parse().map_err(|_| back("definition id"))?;
    let cur_handle: String = cur.get(1);
    let Some(def) = definition(ctx, &cur_def).await? else { return Err(invalid(DEFINITION_GONE)) };
    let values = valid_entry_values(ctx, &def.fields, fields_in(write)?).await?;
    let handle = match s_at(write, "handle").filter(|h| !h.is_empty()) {
        Some(h) if slugify(h).ok_or_else(|| back("handle: non-ASCII text (slugify)"))? != cur_handle => {
            unique_entry_handle(ctx, &def.id, h, Some(&id_raw)).await?
        }
        _ => cur_handle,
    };
    let status = s_at(write, "status").unwrap_or("active").to_string();
    exec_c(
        ctx,
        r#"update "metaobject" set "handle" = $1, "fields" = $2, "status" = $3, "updated_at" = $4 where "metaobject"."id" = $5"#,
        &[&handle, &Value::Object(values), &status, &super::kit_writes_a::now(), &id],
    )
    .await?;
    let out = V::obj().set("handle", handle).build();
    record_change(ctx, "metaobjects.updateEntry", &i, &out).await;
    Ok(out)
}

const OWNER_TYPES: [&str; 8] = ["product", "variant", "collection", "customer", "order", "page", "article", "shop"];
/// `METAFIELD_OWNER_PERMISSIONS[owner].write`.
fn owner_write(owner: &str) -> &'static str {
    match owner {
        "product" | "variant" | "collection" => "products.write",
        "customer" => "customers.write",
        "order" => "orders.write",
        "page" => "online_store.write",
        "article" => "content.write",
        _ => "settings.manage",
    }
}
/// `METAFIELD_WRITE_PERMISSIONS`.
pub(super) const METAFIELD_WRITE: [&str; 6] = ["products.write", "customers.write", "orders.write", "online_store.write", "content.write", "settings.manage"];

/// `metaobjects.setMetafields`: values for one record keyed by definition id; empty deletes.
pub async fn mo_set_metafields(ctx: &Ctx<'_>, i: In) -> R<V> {
    // OwnerInput.and({ values }) read by hand (Zod intersections are not in the programs).
    let raw = i.raw().as_object().ok_or_else(|| back("input: not an object"))?;
    let owner = raw.get("ownerType").and_then(Value::as_str).filter(|o| OWNER_TYPES.contains(o)).ok_or_else(|| back("input: ownerType"))?;
    let given = match raw.get("ownerId") {
        None => None,
        Some(Value::String(s)) if is_uuid(s) => Some(s.clone()),
        Some(_) => return Err(back("input: ownerId")),
    };
    if owner != "shop" && given.is_none() {
        return Err(back("input: ownerId (refine: TS answers)"));
    }
    let values = raw.get("values").and_then(Value::as_object).ok_or_else(|| back("input: values"))?;
    if !values.keys().all(|k| is_uuid(k)) {
        return Err(back("input: values key not a uuid"));
    }
    // The record's own grant ("also"), and any approval tick on it, as TS's guard sees them.
    let grant = owner_write(owner);
    if !ctx.scope.can(grant) {
        return Err(back("also-needs: the record's own grant is missing (TS answers FORBIDDEN)"));
    }
    if METAFIELD_WRITE.iter().any(|p| ctx.scope.must_ask(p)) {
        return Err(back("needs approval (TS queues it)"));
    }
    let owner_id: uuid::Uuid = match &given {
        _ if owner == "shop" => ctx.scope.member.store_id,
        Some(s) => s.parse().map_err(|_| back("input: ownerId"))?,
        None => return Err(back("input: ownerId")),
    };
    let table = if owner == "shop" { "store" } else { owner };
    // rust-api-ok: table name from the fixed owner list
    let exists = query_opt_c(ctx, &format!(r#"select "id" from "{table}" where "{table}"."id" = $1"#), &[&owner_id]).await?;
    if exists.is_none() {
        let word = match owner {
            "article" => "blog post",
            "shop" => "store",
            o => o,
        };
        return Err(invalid(&format!("This {word} no longer exists")));
    }
    let defs = query_c(
        ctx,
        r#"select "id"::text, "name", "type", "list", "validations" from "metafield_definition" where "metafield_definition"."owner_type" = $1 order by "metafield_definition"."position" asc, "metafield_definition"."created_at" asc"#,
        &[&owner],
    )
    .await?;
    let defs: Vec<(String, Value)> = defs
        .iter()
        .map(|r| {
            let v: Option<Value> = r.get(4);
            (r.get::<_, String>(0), json!({ "name": r.get::<_, String>(1), "type": r.get::<_, String>(2), "list": r.get::<_, bool>(3), "validations": v }))
        })
        .collect();
    let mut errors: Vec<(String, String)> = Vec::new();
    let mut clean: Vec<(String, Value)> = Vec::new();
    for (def_id, v) in values {
        let Some((_, d)) = defs.iter().find(|(id, _)| id == def_id) else {
            errors.push((def_id.clone(), "This extra field was deleted. Reload the page and save again".into()));
            continue;
        };
        match validate_field(&rule_of(d, None, Some(false))?, Some(v))? {
            Err(e) => errors.push((def_id.clone(), e)),
            Ok(x) => clean.push((def_id.clone(), x)),
        }
    }
    if errors.is_empty() {
        let mut uses = Vec::new();
        for (id, d) in &defs {
            let r = rule_of(d, None, Some(false))?;
            collect_into(&mut uses, &r, id, clean.iter().find(|(k, _)| k == id).map(|(_, v)| v));
        }
        for (id, msg) in reference_problems(ctx, &uses).await? {
            let name = defs.iter().find(|(k, _)| *k == id).and_then(|(_, d)| d.get("name").and_then(Value::as_str)).map(String::from).unwrap_or_else(|| id.clone());
            errors.push((id, format!("{name} {msg}")));
        }
    }
    if !errors.is_empty() {
        return Err(invalid_fields(&errors));
    }
    let now = super::kit_writes_a::now();
    for (def_id, value) in &clean {
        let did: uuid::Uuid = def_id.parse().map_err(|_| back("definition id"))?;
        if value.is_null() {
            exec_c(ctx, r#"delete from "metafield" where ("metafield"."definition_id" = $1 and "metafield"."owner_id" = $2)"#, &[&did, &owner_id]).await?;
            continue;
        }
        exec_c(
            ctx,
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                r#"insert into "metafield" ("id", "store_id", "definition_id", "owner_type", "owner_id", "value") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5) on conflict ("definition_id", "owner_id") do update set "value" = $5, "updated_at" = $6"#
            ),
            &[&ctx.scope.member.store_id, &did, &owner, &owner_id, value, &now],
        )
        .await?;
    }
    let out = ok_true();
    record_change(ctx, "metaobjects.setMetafields", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(ty: &str, v: Value, rules: Value) -> Res {
        let r = if rules.is_null() { None } else { Some(&rules) };
        validate_item(ty, &v, r).unwrap_or_else(|_| Err("HANDED BACK".into()))
    }

    #[test]
    fn numbers_like_js() {
        assert_eq!(item("number_integer", json!(" 12 "), Value::Null), Ok(json!(12)));
        assert_eq!(item("number_integer", json!("1.5"), Value::Null), Err("must be a whole number".into()));
        assert_eq!(item("number_decimal", json!("0012.50"), Value::Null), Ok(json!(12.5)));
        assert_eq!(item("number_decimal", json!("-0"), Value::Null), Ok(json!(0)));
        assert_eq!(item("number_integer", json!(3), json!({"min": 5})), Err("must be at least 5".into()));
        assert_eq!(item("number_decimal", json!(9.5), json!({"max": 1.25})), Err("must be at most 1.25".into()));
        assert_eq!(item("number_decimal", json!("1e3"), Value::Null), Err("must be a number".into()));
    }

    #[test]
    fn rich_values_like_js() {
        assert_eq!(item("color", json!(" #ABC "), Value::Null), Ok(json!("#aabbcc")));
        assert_eq!(item("date_time", json!("2026-10-02T10:00+05:30"), Value::Null), Ok(json!("2026-10-02T04:30:00.000Z")));
        assert_eq!(item("date_time", json!("2026-10-02T10:00:05.5Z"), Value::Null), Ok(json!("2026-10-02T10:00:05.500Z")));
        assert_eq!(item("money", json!({"amount": "499", "currency": "USD"}), Value::Null), Err("must be in INR".into()));
        assert_eq!(item("rating", json!(4.25), Value::Null), Err("can only use whole or half stars".into()));
        assert_eq!(item("rating", json!(6), Value::Null), Err("needs 0 to 5 stars".into()));
        assert_eq!(item("link", json!({"url": "/pages/a", "label": " A "}), Value::Null), Ok(json!({"label": "A", "url": "/pages/a"})));
        assert_eq!(item("link", json!({"url": "//x.com"}), Value::Null).is_err(), true);
        assert_eq!(item("measurement", json!({"value": "1.5", "unit": "kg"}), json!({"measure": "weight"})), Ok(json!({"value": 1.5, "unit": "kg"})));
        assert_eq!(item("url", json!("ftp://x.com"), Value::Null), Err("must start with http:// or https://".into()));
        assert_eq!(item("url", json!("nope"), Value::Null), Err("must be a full link, like https://example.com".into()));
    }

    #[test]
    fn empty_like_js() {
        assert!(is_empty(Some(&json!({"url": " ", "label": ""}))));
        assert!(!is_empty(Some(&json!({"root": null}))));
        assert!(is_empty(Some(&json!([null, " "]))));
        assert!(!is_empty(Some(&json!(0))));
    }
}
