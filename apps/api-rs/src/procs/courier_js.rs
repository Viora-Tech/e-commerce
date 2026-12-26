//! JavaScript behaviour the courier adapters copy, shared (re-exported from `courier_core`):
//! truthiness, `Number()`, `String()`, `Math.round`, `toFixed(2)`, UTF-16 `slice`,
//! `URLSearchParams` encoding, `JSON.stringify` (key order and number printing), and
//! `isValidPincode`. Anything JS could read differently answers `CourierErr::Port`, so the
//! calling flow hands back (or, after a courier was asked, `changing` makes it a plain error).

use super::courier_core::{CResult, CourierErr};
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

fn port(why: impl Into<String>) -> CourierErr {
    CourierErr::port(why.into())
}

/// JS `\s`: Unicode White_Space without U+0085, plus U+FEFF.
pub fn js_ws(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// `String.prototype.trim`.
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(js_ws)
}

/// JS truthiness of a value read from JSON (`None` = undefined).
pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `v == null`.
pub fn nullish(v: Option<&Value>) -> bool {
    matches!(v, None | Some(Value::Null))
}

/// `a || b`.
pub fn js_or<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    if truthy(a) {
        a
    } else {
        b
    }
}

/// `a ?? b`.
pub fn js_coalesce<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    if nullish(a) {
        b
    } else {
        a
    }
}

/// `v.k`: a TypeError in TS when `v` is undefined or null.
pub fn js_prop<'a>(v: Option<&'a Value>, k: &str) -> CResult<Option<&'a Value>> {
    match v {
        None | Some(Value::Null) => Err(port(format!("reading {k} of null (a TypeError in TS)"))),
        Some(Value::Object(m)) => Ok(m.get(k)),
        Some(_) => Ok(None),
    }
}

/// `v?.k`.
pub fn js_oprop<'a>(v: Option<&'a Value>, k: &str) -> Option<&'a Value> {
    match v {
        Some(Value::Object(m)) => m.get(k),
        _ => None,
    }
}

/// JS `StringToNumber`.
pub fn js_str_to_number(s: &str) -> CResult<f64> {
    let t = js_trim(s);
    if t.is_empty() {
        return Ok(0.0);
    }
    match t {
        "Infinity" | "+Infinity" => return Ok(f64::INFINITY),
        "-Infinity" => return Ok(f64::NEG_INFINITY),
        _ => {}
    }
    let radix = match t.get(..2) {
        Some("0x" | "0X") => Some(16),
        Some("0o" | "0O") => Some(8),
        Some("0b" | "0B") => Some(2),
        _ => None,
    };
    if let Some(r) = radix {
        let digits = &t[2..];
        if digits.is_empty() || !digits.chars().all(|c| c.is_digit(r)) {
            return Ok(f64::NAN);
        }
        return match u64::from_str_radix(digits, r) {
            Ok(n) if n <= (1u64 << 53) => Ok(n as f64),
            _ => Err(port("a big hex/octal/binary number")),
        };
    }
    static DEC: OnceLock<regex::Regex> = OnceLock::new();
    let re = DEC.get_or_init(|| regex::Regex::new(r"^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$").expect("number regex"));
    if !re.is_match(t) {
        return Ok(f64::NAN);
    }
    Ok(t.parse::<f64>().unwrap_or(f64::NAN))
}

/// JS `Number(v)` (`None` = undefined).
pub fn js_number(v: Option<&Value>) -> CResult<f64> {
    Ok(match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => js_str_to_number(s)?,
        Some(Value::Object(_)) => f64::NAN,
        // `Number([x])` is `Number(String([x]))`.
        Some(Value::Array(a)) => match a.as_slice() {
            [] | [Value::Null] => 0.0,
            [Value::Bool(_) | Value::Object(_)] => f64::NAN,
            [one] => js_number(Some(one))?,
            _ => f64::NAN,
        },
    })
}

/// JS `String(n)`; hands back where JS writes an exponent.
pub fn js_num_str(n: f64) -> CResult<String> {
    if n.is_nan() {
        return Ok("NaN".into());
    }
    if n.is_infinite() {
        return Ok(if n > 0.0 { "Infinity" } else { "-Infinity" }.into());
    }
    if n == 0.0 {
        return Ok("0".into());
    }
    if n.abs() >= 1e-6 && n.abs() < 1e21 {
        // Rust's Display, like JS, prints the shortest digits that read back, with no exponent.
        return Ok(format!("{n}"));
    }
    Err(port("a number JS prints with an exponent"))
}

/// A JS number as `JSON.stringify` writes it (NaN and Infinity as null, whole numbers bare).
pub fn js_num_value(n: f64) -> CResult<Value> {
    if !n.is_finite() {
        return Ok(Value::Null);
    }
    if n == 0.0 {
        return Ok(json!(0));
    }
    if n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 {
        return Ok(json!(n as i64));
    }
    if n.fract() == 0.0 || n.abs() < 1e-4 || n.abs() >= 1e15 {
        return Err(port("a number JSON.stringify may print differently"));
    }
    Ok(serde_json::Number::from_f64(n).map_or(Value::Null, Value::Number))
}

/// JS `String(v)` / a template literal of a JSON value (`None` = undefined).
pub fn js_string(v: Option<&Value>) -> CResult<String> {
    match v {
        None => Ok("undefined".into()),
        Some(Value::Null) => Ok("null".into()),
        Some(Value::Bool(b)) => Ok(b.to_string()),
        Some(Value::Number(n)) => js_num_str(n.as_f64().unwrap_or(f64::NAN)),
        Some(Value::String(s)) => Ok(s.clone()),
        Some(_) => Err(port("String() of an object or list")),
    }
}

/// `Math.round`.
pub fn js_round(x: f64) -> f64 {
    let r = x.floor();
    if x - r >= 0.5 {
        r + 1.0
    } else {
        r
    }
}

/// `Math.max(a, b)`.
pub fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

/// `n.toFixed(2)` for a non-negative number below 1e21.
pub fn js_to_fixed2(x: f64) -> CResult<String> {
    if x.is_nan() {
        return Ok("NaN".into());
    }
    if !(0.0..1e21).contains(&x) {
        return Err(port("toFixed outside the plain range"));
    }
    // 80 places is the exact decimal value of any double >= 0.01; JS rounds a tie up.
    let exact = format!("{x:.80}");
    let (int, frac) = exact.split_once('.').unwrap_or((exact.as_str(), "0"));
    let frac = frac.as_bytes();
    let digit = |i: usize| u128::from(frac.get(i).map_or(0, |b| b - b'0'));
    let Ok(int) = int.parse::<u128>() else { return Err(port("toFixed integer part")) };
    let mut n = int * 100 + digit(0) * 10 + digit(1);
    if digit(2) >= 5 {
        n += 1;
    }
    Ok(format!("{}.{:02}", n / 100, n % 100))
}

/// `s.slice(0, n)` in UTF-16 units; hands back when the cut splits a surrogate pair.
pub fn js_slice16(s: &str, n: usize) -> CResult<String> {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() <= n {
        return Ok(s.to_string());
    }
    let cut = &units[..n];
    if n > 0 && (0xD800..0xDC00).contains(&cut[n - 1]) {
        return Err(port("slice splits a character"));
    }
    Ok(String::from_utf16_lossy(cut))
}

/// `URLSearchParams` value serialisation (application/x-www-form-urlencoded).
pub fn form_enc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'*' | b'-' | b'.' | b'_' => out.push(b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// `new URLSearchParams(pairs).toString()`.
pub fn form_query(pairs: &[(&str, String)]) -> String {
    pairs.iter().map(|(k, v)| format!("{}={}", form_enc(k), form_enc(v))).collect::<Vec<_>>().join("&")
}

/// A canonical array index, which JS objects list first, ascending.
fn index_key(k: &str) -> Option<u32> {
    if k.is_empty() || k.len() > 10 || (k.len() > 1 && k.starts_with('0')) || !k.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    k.parse::<u64>().ok().filter(|n| *n < u64::from(u32::MAX)).map(|n| n as u32)
}

/// An object's keys in JS order (array indexes first, ascending; then insertion order).
pub fn js_keys(m: &Map<String, Value>) -> Vec<&String> {
    let mut idx: Vec<(u32, &String)> = m.keys().filter_map(|k| index_key(k).map(|n| (n, k))).collect();
    idx.sort_by_key(|x| x.0);
    let mut out: Vec<&String> = idx.into_iter().map(|x| x.1).collect();
    out.extend(m.keys().filter(|k| index_key(k).is_none()));
    out
}

/// `Object.values(v)[0]`.
pub fn js_first_value(v: &Value) -> CResult<Option<&Value>> {
    match v {
        Value::Null => Err(port("Object.values(null) (a TypeError in TS)")),
        Value::Object(m) => Ok(js_keys(m).first().and_then(|k| m.get(k.as_str()))),
        Value::Array(a) => Ok(a.first()),
        _ => Ok(None),
    }
}

/// A JSON number as JS prints it (integers up to 2^53 bare, else shortest digits).
fn json_num(n: &serde_json::Number) -> CResult<String> {
    const SAFE: u64 = 9_007_199_254_740_992;
    if let Some(i) = n.as_i64() {
        if i.unsigned_abs() <= SAFE {
            return Ok(i.to_string());
        }
    } else if let Some(u) = n.as_u64() {
        if u <= SAFE {
            return Ok(u.to_string());
        }
    }
    let f = n.as_f64().unwrap_or(f64::NAN);
    if !f.is_finite() {
        return Ok("null".into());
    }
    js_num_str(f)
}

/// `JSON.stringify(v)`: JS key order and number printing.
pub fn js_json(v: &Value) -> CResult<String> {
    let mut out = String::new();
    write_json(v, &mut out)?;
    Ok(out)
}

fn write_json(v: &Value, out: &mut String) -> CResult<()> {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => out.push_str(&json_num(n)?),
        Value::String(s) => out.push_str(&serde_json::to_string(s).unwrap_or_default()),
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_json(x, out)?;
            }
            out.push(']');
        }
        Value::Object(m) => {
            out.push('{');
            for (i, k) in js_keys(m).into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(k).unwrap_or_default());
                out.push(':');
                write_json(&m[k.as_str()], out)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

/// Sets `m[k]` when `v` is not undefined (a key whose value is undefined is left out of JSON).
pub fn js_put(m: &mut Map<String, Value>, k: &str, v: Option<&Value>) {
    if let Some(v) = v {
        m.insert(k.into(), v.clone());
    }
}

/// `isValidPincode`: spaces and hyphens dropped, six digits, not starting with 0.
pub fn valid_pincode(s: Option<&str>) -> bool {
    let Some(s) = s else { return false };
    let cleaned: String = s.chars().filter(|c| !js_ws(*c) && *c != '-').collect();
    cleaned.len() == 6 && cleaned.bytes().all(|b| b.is_ascii_digit()) && !cleaned.starts_with('0')
}

/// A body that starts like a PDF.
pub fn is_pdf(b: &[u8]) -> bool {
    b.starts_with(b"%PDF")
}

/// `new Date().toISOString()`.
pub fn now_iso() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}
