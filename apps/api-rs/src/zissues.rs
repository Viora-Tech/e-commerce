//! oRPC's 400 "Input validation failed" for a procedure input zod refuses, with the exact
//! `issues` zod 4.6.7 gives (`schema['~standard'].validate(input)`: finalized issues, keys in
//! zod's order, English messages).
//!
//! The programs come from `tools/zod_issues.ts` (`zissues/programs.json`, procedure path ->
//! program) and are proven against the real schemas by `tools/zod_issues_parity.ts`. A Rust
//! handler that finds its input bad hands back ("input: ..." / "(TS gives the Zod error)");
//! `answer` then runs the procedure's program on the raw input and, when zod would refuse it,
//! answers the 400 itself. When zod would take the input (Rust's own check was stricter), the
//! program cannot tell (a transform feeding a check, a regex on text past U+FFFF without `u`,
//! ...), or the input is null at the top (TS cannot tell `null` from no input apart here), the
//! call keeps handing back.
//!
//! Mirrors zod-4.6.7 `v4/core/schemas.js` / `checks.js` / `util.js` (`finalizeIssue`,
//! `prefixIssues`, `aborted`, `explicitlyAborted`, `capSize`, the object JIT fast path) and
//! `v4/locales/en.js`.
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

use crate::rpc::{Out, RpcError};

fn programs() -> &'static Map<String, Value> {
    static P: OnceLock<Map<String, Value>> = OnceLock::new();
    P.get_or_init(|| serde_json::from_str(include_str!("zissues/programs.json")).expect("zissues programs"))
}

/// True when `path` has an issue program (the caller keeps a copy of the input only then).
pub fn has(path: &str) -> bool {
    programs().contains_key(path)
}

/// Fallback reasons that mean "the input is not what the schema takes".
pub fn input_reason(reason: &str) -> bool {
    reason.starts_with("input:") || reason.starts_with("input ") || reason.contains("TS gives the Zod error")
}

/// The 400 TS sends for `input`, when its schema refuses it and the program can prove it.
pub fn answer(path: &str, input: &Value) -> Option<Out> {
    if input.is_null() {
        return None;
    }
    let prog = programs().get(path)?;
    match issues(prog, input) {
        Ok(list) if !list.is_empty() => {
            Some(Out::Err(RpcError::new("BAD_REQUEST", 400, "Input validation failed").with_data(json!({ "issues": list }))))
        }
        _ => None,
    }
}

/// The finalized issues of `prog` for `input` (empty: zod takes it); `Err`: cannot tell.
pub fn issues(prog: &Value, input: &Value) -> Result<Vec<Value>, String> {
    let (root, defs) = if prog["t"] == "defs" { (&prog["root"], Some(&prog["defs"])) } else { (prog, None) };
    let cx = Cx { defs };
    let p = cx.run(root, P::new(V::J(input.clone())), 0)?;
    Ok(p.iss.into_iter().map(finalize).collect())
}

// ---------------------------------------------------------------- values, issues, payloads

/// A parsed value: JSON, `undefined`, or something a transform made (unknown to Rust).
#[derive(Clone, Debug)]
enum V {
    Undef,
    J(Value),
    Opaque,
}

#[derive(Clone, Debug)]
struct Iss {
    /// The issue's own keys in creation order (no input / inst / continue); `path` sits where
    /// zod puts it (at creation, or appended by the first prefix).
    f: Map<String, Value>,
    cont: Option<bool>,
    /// The raising schema's or check's own error message.
    inst_e: Option<String>,
    /// The owning schema's message (`attachSchema`), for issues a check raised.
    schema_e: Option<String>,
    stamped: bool,
    /// `parsedType(input)` for invalid_type messages.
    received: Option<String>,
}

impl Iss {
    fn new(f: Map<String, Value>, cont: Option<bool>, inst_e: Option<&str>) -> Iss {
        Iss { f, cont, inst_e: inst_e.map(str::to_string), schema_e: None, stamped: false, received: None }
    }
}

struct P {
    v: V,
    iss: Vec<Iss>,
    aborted: bool,
}

impl P {
    fn new(v: V) -> P {
        P { v, iss: Vec::new(), aborted: false }
    }
}

fn aborted(p: &P, start: usize) -> bool {
    p.aborted || p.iss[start.min(p.iss.len())..].iter().any(|i| i.cont != Some(true))
}

fn explicitly_aborted(p: &P) -> bool {
    p.aborted || p.iss.iter().any(|i| i.cont == Some(false))
}

fn prefix(mut list: Vec<Iss>, key: Value) -> Vec<Iss> {
    for i in &mut list {
        match i.f.get_mut("path") {
            Some(Value::Array(a)) => a.insert(0, key.clone()),
            _ => {
                i.f.insert("path".into(), Value::Array(vec![key.clone()]));
            }
        }
    }
    list
}

fn finalize(i: Iss) -> Value {
    let message = match (&i.inst_e, &i.schema_e) {
        (Some(m), _) => m.clone(),
        (None, Some(m)) => m.clone(),
        _ => locale(&i),
    };
    let mut f = i.f;
    if !f.contains_key("path") {
        f.insert("path".into(), json!([]));
    }
    f.insert("message".into(), Value::String(message));
    Value::Object(f)
}

/// zod's `util.parsedType` for a JSON value or undefined.
fn parsed_type(v: &V) -> String {
    match v {
        V::Undef => "undefined",
        V::J(Value::Null) => "null",
        V::J(Value::Bool(_)) => "boolean",
        V::J(Value::Number(_)) => "number",
        V::J(Value::String(_)) => "string",
        V::J(Value::Array(_)) => "array",
        V::J(Value::Object(_)) => "object",
        V::Opaque => "unknown",
    }
    .to_string()
}

/// JS `Number.prototype.toString` for a finite double.
pub fn js_num(f: f64) -> String {
    if f == 0.0 {
        return "0".into();
    }
    if f.fract() == 0.0 && f.abs() < 1e21 {
        return format!("{f:.0}");
    }
    // shortest round-trip digits and exponent, then JS's layout
    let e = format!("{f:e}");
    let (mant, exp) = e.split_once('e').unwrap_or((&e, "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let neg = mant.starts_with('-');
    let digits: String = mant.chars().filter(|c| c.is_ascii_digit()).collect();
    let k = digits.len() as i32;
    let n = exp + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let sign = if n - 1 < 0 { '-' } else { '+' };
        let m = if k == 1 { digits.clone() } else { format!("{}.{}", &digits[..1], &digits[1..]) };
        format!("{m}e{sign}{}", (n - 1).abs())
    };
    if neg { format!("-{body}") } else { body }
}

fn stringify_primitive(v: &Value) -> String {
    match v {
        Value::String(s) => format!("\"{s}\""),
        Value::Number(n) => js_num(n.as_f64().unwrap_or(0.0)),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".into(),
        other => other.to_string(),
    }
}

fn num_text(v: Option<&Value>) -> String {
    v.and_then(Value::as_f64).map(js_num).unwrap_or_else(|| "undefined".into())
}

/// zod 4.6.7 `locales/en.js`.
fn locale(i: &Iss) -> String {
    let f = &i.f;
    let s = |k: &str| f.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    match s("code").as_str() {
        "invalid_type" => {
            let received = i.received.clone().unwrap_or_else(|| "undefined".into());
            format!("Invalid input: expected {}, received {received}", s("expected"))
        }
        "invalid_value" => {
            let vals = f.get("values").and_then(Value::as_array).cloned().unwrap_or_default();
            if vals.len() == 1 {
                format!("Invalid input: expected {}", stringify_primitive(&vals[0]))
            } else {
                format!("Invalid option: expected one of {}", vals.iter().map(stringify_primitive).collect::<Vec<_>>().join("|"))
            }
        }
        code @ ("too_big" | "too_small") => {
            let big = code == "too_big";
            let adj = if f.get("exact").and_then(Value::as_bool) == Some(true) {
                "exactly "
            } else if f.get("inclusive").and_then(Value::as_bool) == Some(true) {
                if big { "<=" } else { ">=" }
            } else if big {
                "<"
            } else {
                ">"
            };
            let origin = f.get("origin").and_then(Value::as_str);
            let unit = match origin {
                Some("string") => Some("characters"),
                Some("file") => Some("bytes"),
                Some("array" | "set") => Some("items"),
                Some("map") => Some("entries"),
                _ => None,
            };
            let n = num_text(f.get(if big { "maximum" } else { "minimum" }));
            let o = origin.unwrap_or(if big { "value" } else { "undefined" });
            let head = if big { "Too big" } else { "Too small" };
            match unit {
                Some(u) => format!("{head}: expected {o} to have {adj}{n} {u}"),
                None => format!("{head}: expected {o} to be {adj}{n}"),
            }
        }
        "invalid_format" => match s("format").as_str() {
            "starts_with" => format!("Invalid string: must start with \"{}\"", s("prefix")),
            "ends_with" => format!("Invalid string: must end with \"{}\"", s("suffix")),
            "includes" => format!("Invalid string: must include \"{}\"", s("includes")),
            "regex" => format!("Invalid string: must match pattern {}", s("pattern")),
            other => format!("Invalid {}", format_name(other)),
        },
        "not_multiple_of" => format!("Invalid number: must be a multiple of {}", num_text(f.get("divisor"))),
        "unrecognized_keys" => {
            let keys = f.get("keys").and_then(Value::as_array).cloned().unwrap_or_default();
            let list = keys.iter().map(stringify_primitive).collect::<Vec<_>>().join(", ");
            format!("Unrecognized key{}: {list}", if keys.len() > 1 { "s" } else { "" })
        }
        "invalid_key" => format!("Invalid key in {}", s("origin")),
        "invalid_element" => format!("Invalid value in {}", s("origin")),
        _ => "Invalid input".into(),
    }
}

fn format_name(f: &str) -> &str {
    match f {
        "regex" => "input",
        "email" => "email address",
        "url" => "URL",
        "emoji" => "emoji",
        "uuid" => "UUID",
        "uuidv4" => "UUIDv4",
        "uuidv6" => "UUIDv6",
        "nanoid" => "nanoid",
        "guid" => "GUID",
        "cuid" => "cuid",
        "cuid2" => "cuid2",
        "ulid" => "ULID",
        "xid" => "XID",
        "ksuid" => "KSUID",
        "datetime" => "ISO datetime",
        "date" => "ISO date",
        "time" => "ISO time",
        "duration" => "ISO duration",
        "ipv4" => "IPv4 address",
        "ipv6" => "IPv6 address",
        "mac" => "MAC address",
        "cidrv4" => "IPv4 range",
        "cidrv6" => "IPv6 range",
        "base64" => "base64-encoded string",
        "base64url" => "base64url-encoded string",
        "json_string" => "JSON string",
        "e164" => "E.164 number",
        "currency_code" => "currency code",
        "credit_card" => "credit card number",
        "iban" => "IBAN",
        "jwt" => "JWT",
        "template_literal" => "input",
        other => other,
    }
}

// ---------------------------------------------------------------- helpers

fn obj(pairs: &[(&str, Value)]) -> Map<String, Value> {
    let mut m = Map::new();
    for (k, v) in pairs {
        m.insert((*k).to_string(), v.clone());
    }
    m
}

fn e_of(node: &Value) -> Option<&str> {
    node.get("e").and_then(Value::as_str)
}

/// JS `String.prototype.trim` whitespace (WhiteSpace + LineTerminator).
fn js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

fn has_astral(s: &str) -> bool {
    s.chars().any(|c| c as u32 > 0xffff)
}

/// UTF-16 length and code point length.
fn lens(s: &str) -> (usize, usize) {
    (s.encode_utf16().count(), s.chars().count())
}

/// Property keys in JS `for...in` order: array-index keys ascending, then the rest as written.
fn js_keys(m: &Map<String, Value>) -> Vec<&String> {
    let index = |k: &str| -> Option<u32> {
        if k == "0" || (!k.starts_with('0') && !k.is_empty() && k.bytes().all(|b| b.is_ascii_digit())) {
            k.parse::<u64>().ok().filter(|n| *n < 4_294_967_295).map(|n| n as u32)
        } else {
            None
        }
    };
    let mut ints: Vec<(&String, u32)> = m.keys().filter_map(|k| index(k).map(|n| (k, n))).collect();
    ints.sort_by_key(|(_, n)| *n);
    let mut out: Vec<&String> = ints.into_iter().map(|(k, _)| k).collect();
    out.extend(m.keys().filter(|k| index(k).is_none()));
    out
}

fn regex_test(rx: &str, astral: bool, s: &str) -> Result<bool, String> {
    if astral && has_astral(s) {
        return Err("regex without the u flag on text past U+FFFF".into());
    }
    let re = regex::Regex::new(rx).map_err(|_| format!("regex {rx}"))?;
    Ok(re.is_match(s))
}

fn js_round(x: f64) -> f64 {
    let r = x.floor();
    if x - r >= 0.5 { r + 1.0 } else { r }
}

/// zod `util.floatSafeRemainder`.
fn float_safe_remainder(val: f64, step: f64) -> f64 {
    let ratio = val / step;
    let rounded = js_round(ratio);
    let tol = 4.0 * f64::EPSILON * ratio.abs().max(1.0);
    if (ratio - rounded).abs() < tol { 0.0 } else { ratio - rounded }
}

/// Refuses an expression Rust might read differently from JS: a property read through
/// undefined / null (JS throws), on a string or array (`.length`), or a non-`u` regex on text
/// past U+FFFF.
fn expr_safe(e: &Value, root: &Value) -> Result<(), String> {
    if let Some(path) = e.get("path").and_then(Value::as_array) {
        let mut cur = Some(root);
        for (n, k) in path.iter().enumerate() {
            match cur {
                Some(Value::Object(m)) => cur = m.get(k.as_str().unwrap_or("")),
                None | Some(Value::Null) => return Err("property read through undefined/null".into()),
                Some(_) if n < path.len() => return Err("property of a non-object".into()),
                _ => {}
            }
        }
        return Ok(());
    }
    if e.get("op").and_then(Value::as_str) == Some("test") && e["astral"] == true {
        if let Some(p) = e["a"].get("path").and_then(Value::as_array) {
            let mut cur = Some(root);
            for k in p {
                cur = cur.and_then(|c| c.get(k.as_str().unwrap_or("")));
            }
            if let Some(Value::String(s)) = cur {
                if has_astral(s) {
                    return Err("regex without u on text past U+FFFF".into());
                }
            }
        }
    }
    for k in ["a", "b"] {
        if let Some(x) = e.get(k) {
            expr_safe(x, root)?;
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- the runner

struct Cx<'a> {
    defs: Option<&'a Value>,
}

impl Cx<'_> {
    /// `inst._zod.run`: parse, then the node's checks.
    fn run(&self, node: &Value, p: P, depth: usize) -> Result<P, String> {
        if depth > 64 {
            return Err("too deep".into());
        }
        let mut p = self.parse(node, p, depth)?;
        if let Some(ck) = node.get("ck").and_then(Value::as_array) {
            self.run_checks(node, ck, &mut p)?;
        }
        Ok(p)
    }

    fn run_checks(&self, node: &Value, ck: &[Value], p: &mut P) -> Result<(), String> {
        let mut is_ab = aborted(p, 0);
        for c in ck {
            let k = c["k"].as_str().unwrap_or("");
            if matches!(k, "min" | "max" | "len") {
                // default `when`: a non-nullish value with a length
                if explicitly_aborted(p) {
                    continue;
                }
                match &p.v {
                    V::J(Value::String(_) | Value::Array(_)) => {}
                    V::J(Value::Object(m)) if m.contains_key("length") => return Err("object with a length key".into()),
                    V::Opaque => return Err("length check on a transformed value".into()),
                    _ => continue,
                }
            } else if is_ab {
                continue;
            }
            let cur = p.iss.len();
            self.check(c, node, p)?;
            if p.iss.len() != cur {
                for i in &mut p.iss[cur..] {
                    if !i.stamped {
                        i.stamped = true;
                        i.schema_e = e_of(node).map(str::to_string);
                    }
                }
                if !is_ab {
                    is_ab = aborted(p, cur);
                }
            }
        }
        Ok(())
    }

    fn check(&self, c: &Value, _node: &Value, p: &mut P) -> Result<(), String> {
        let k = c["k"].as_str().unwrap_or("");
        let e = e_of(c);
        let cont = Some(c["abort"] != true);
        match k {
            "min" | "max" | "len" => {
                let n = c["n"].as_u64().ok_or("length bound")? as usize;
                let (units, origin, cps) = match &p.v {
                    V::J(Value::String(s)) => {
                        let (u, cp) = lens(s);
                        (u, "string", Some(cp))
                    }
                    V::J(Value::Array(a)) => (a.len(), "array", None),
                    _ => return Err("length of a non-string".into()),
                };
                let len = match (k, cps) {
                    ("min", Some(cp)) if units >= n && units < n * 2 => cp,
                    ("max", Some(cp)) if units > n => cp,
                    ("len", Some(cp)) if units >= n && units <= n * 2 => cp,
                    _ => units,
                };
                let f = match k {
                    "min" if len < n => Some(obj(&[("origin", json!(origin)), ("code", json!("too_small")), ("minimum", json!(n)), ("inclusive", json!(true))])),
                    "max" if len > n => Some(obj(&[("origin", json!(origin)), ("code", json!("too_big")), ("maximum", json!(n)), ("inclusive", json!(true))])),
                    "len" if len > n => Some(obj(&[("origin", json!(origin)), ("code", json!("too_big")), ("maximum", json!(n)), ("inclusive", json!(true)), ("exact", json!(true))])),
                    "len" if len < n => Some(obj(&[("origin", json!(origin)), ("code", json!("too_small")), ("minimum", json!(n)), ("inclusive", json!(true)), ("exact", json!(true))])),
                    _ => None,
                };
                if let Some(f) = f {
                    p.iss.push(Iss::new(f, cont, e));
                }
            }
            "trim" | "lower" | "upper" => {
                let V::J(Value::String(s)) = &p.v else { return Err("string overwrite on a non-string".into()) };
                let t = match k {
                    "trim" => s.trim_matches(js_space).to_string(),
                    "lower" => {
                        if !s.is_ascii() {
                            return Err("toLowerCase on non-ASCII".into());
                        }
                        s.to_ascii_lowercase()
                    }
                    _ => {
                        if !s.is_ascii() {
                            return Err("toUpperCase on non-ASCII".into());
                        }
                        s.to_ascii_uppercase()
                    }
                };
                p.v = V::J(Value::String(t));
            }
            "fmt" => {
                let V::J(Value::String(s)) = &p.v else { return Err("format on a non-string".into()) };
                if !regex_test(c["rx"].as_str().unwrap_or(""), c["astral"] == true, s)? {
                    let f = obj(&[("origin", json!("string")), ("code", json!("invalid_format")), ("format", c["format"].clone()), ("pattern", c["pattern"].clone())]);
                    p.iss.push(Iss::new(f, cont, e));
                }
            }
            "starts" | "ends" => {
                let V::J(Value::String(s)) = &p.v else { return Err("format on a non-string".into()) };
                let x = c["s"].as_str().unwrap_or("");
                let ok = if k == "starts" { s.starts_with(x) } else { s.ends_with(x) };
                if !ok {
                    let f = if k == "starts" {
                        obj(&[("origin", json!("string")), ("code", json!("invalid_format")), ("format", json!("starts_with")), ("prefix", json!(x))])
                    } else {
                        obj(&[("origin", json!("string")), ("code", json!("invalid_format")), ("format", json!("ends_with")), ("suffix", json!(x))])
                    };
                    p.iss.push(Iss::new(f, cont, e));
                }
            }
            "gt" | "lt" => {
                let V::J(Value::Number(n)) = &p.v else { return Err("number check on a non-number".into()) };
                let x = n.as_f64().ok_or("number")?;
                let v = c["v"].as_f64().ok_or("bound")?;
                let incl = c["incl"] == true;
                let ok = if k == "gt" { if incl { x >= v } else { x > v } } else if incl { x <= v } else { x < v };
                if !ok {
                    let f = if k == "gt" {
                        obj(&[("origin", json!("number")), ("code", json!("too_small")), ("minimum", c["v"].clone()), ("inclusive", json!(incl))])
                    } else {
                        obj(&[("origin", json!("number")), ("code", json!("too_big")), ("maximum", c["v"].clone()), ("inclusive", json!(incl))])
                    };
                    p.iss.push(Iss::new(f, cont, e));
                }
            }
            "mult" => {
                let V::J(Value::Number(n)) = &p.v else { return Err("number check on a non-number".into()) };
                let x = n.as_f64().ok_or("number")?;
                let step = c["v"].as_f64().ok_or("step")?;
                if float_safe_remainder(x, step) != 0.0 {
                    p.iss.push(Iss::new(obj(&[("origin", json!("number")), ("code", json!("not_multiple_of")), ("divisor", c["v"].clone())]), cont, e));
                }
            }
            "numfmt" => {
                let V::J(Value::Number(n)) = &p.v else { return Err("number check on a non-number".into()) };
                let x = n.as_f64().ok_or("number")?;
                let format = c["format"].as_str().unwrap_or("");
                if x.fract() != 0.0 {
                    let mut i = Iss::new(obj(&[("expected", json!("int")), ("format", json!(format)), ("code", json!("invalid_type"))]), Some(false), e);
                    i.received = Some("number".into());
                    p.iss.push(i);
                    return Ok(());
                }
                const MAX_SAFE: f64 = 9_007_199_254_740_991.0;
                if x.abs() > MAX_SAFE {
                    let note = "Integers must be within the safe integer range.";
                    let f = if x > 0.0 {
                        obj(&[("code", json!("too_big")), ("maximum", json!(9_007_199_254_740_991i64)), ("note", json!(note)), ("origin", json!("int")), ("inclusive", json!(true))])
                    } else {
                        obj(&[("code", json!("too_small")), ("minimum", json!(-9_007_199_254_740_991i64)), ("note", json!(note)), ("origin", json!("int")), ("inclusive", json!(true))])
                    };
                    p.iss.push(Iss::new(f, cont, e));
                    return Ok(());
                }
                let (lo, hi): (i64, i64) = match format {
                    "safeint" => (-9_007_199_254_740_991, 9_007_199_254_740_991),
                    "int32" => (-2_147_483_648, 2_147_483_647),
                    "uint32" => (0, 4_294_967_295),
                    _ => return Err(format!("number format {format}")),
                };
                if x < lo as f64 {
                    p.iss.push(Iss::new(obj(&[("origin", json!("number")), ("code", json!("too_small")), ("minimum", json!(lo)), ("inclusive", json!(true))]), cont, e));
                }
                if x > hi as f64 {
                    p.iss.push(Iss::new(obj(&[("origin", json!("number")), ("code", json!("too_big")), ("maximum", json!(hi)), ("inclusive", json!(true))]), cont, e));
                }
            }
            "refine" => {
                let V::J(v) = &p.v else { return Err("refine on undefined or a transformed value".into()) };
                let ok = if let Some(h) = c.get("hook").and_then(Value::as_str) {
                    crate::procs::zparse::hook_holds(h, v)?
                } else {
                    expr_safe(&c["expr"], v)?;
                    crate::procs::zparse::refine_holds(&c["expr"], v)?
                };
                if !ok {
                    let mut f = obj(&[("code", json!("custom")), ("path", c.get("path").cloned().unwrap_or(json!([])))]);
                    if let Some(params) = c.get("params") {
                        f.insert("params".into(), params.clone());
                    }
                    p.iss.push(Iss::new(f, cont, e));
                }
            }
            other => return Err(format!("check {other}")),
        }
        Ok(())
    }

    fn type_issue(&self, node: &Value, p: &mut P, expected: &str) {
        let mut i = Iss::new(obj(&[("expected", json!(expected)), ("code", json!("invalid_type"))]), None, e_of(node));
        i.received = Some(parsed_type(&p.v));
        p.iss.push(i);
    }

    fn parse(&self, node: &Value, mut p: P, depth: usize) -> Result<P, String> {
        let t = node["t"].as_str().unwrap_or("");
        if matches!(p.v, V::Opaque) && !matches!(t, "any" | "tx" | "catch" | "opt" | "nullable" | "def" | "pre") {
            return Err(format!("{t} on a transformed value"));
        }
        match t {
            "str" => {
                if !matches!(p.v, V::J(Value::String(_))) {
                    self.type_issue(node, &mut p, "string");
                }
            }
            "num" => {
                if !matches!(p.v, V::J(Value::Number(_))) {
                    self.type_issue(node, &mut p, "number");
                }
            }
            "bool" => {
                if !matches!(p.v, V::J(Value::Bool(_))) {
                    self.type_issue(node, &mut p, "boolean");
                }
            }
            "null" => {
                if !matches!(p.v, V::J(Value::Null)) {
                    self.type_issue(node, &mut p, "null");
                }
            }
            "any" => {}
            "enum" => {
                let vals = node["vals"].as_array().ok_or("enum")?;
                let hit = match &p.v {
                    V::J(x) => vals.iter().any(|v| match (v, x) {
                        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
                        (a, b) => !a.is_object() && !a.is_array() && a == b,
                    }),
                    _ => false,
                };
                if !hit {
                    p.iss.push(Iss::new(obj(&[("code", json!("invalid_value")), ("values", Value::Array(vals.clone()))]), None, e_of(node)));
                }
            }
            "obj" => return self.object(node, p, depth),
            "arr" => return self.array(node, p, depth),
            "rec" => return self.record(node, p, depth),
            "opt" => {
                if matches!(p.v, V::Undef) {
                    if node["dfl"] == true {
                        let r = self.run(&node["inner"], P::new(V::Undef), depth + 1)?;
                        p.v = if r.iss.is_empty() { r.v } else { V::Undef };
                    }
                    return Ok(p);
                }
                return self.run(&node["inner"], p, depth + 1);
            }
            "nullable" => {
                if matches!(p.v, V::J(Value::Null)) {
                    return Ok(p);
                }
                return self.run(&node["inner"], p, depth + 1);
            }
            "def" => {
                if matches!(p.v, V::Undef) {
                    p.v = self.default_value(node);
                    return Ok(p);
                }
                let mut r = self.run(&node["inner"], p, depth + 1)?;
                if matches!(r.v, V::Undef) {
                    r.v = self.default_value(node);
                }
                return Ok(r);
            }
            "pre" => {
                if matches!(p.v, V::Undef) {
                    p.v = self.default_value(node);
                }
                return self.run(&node["inner"], p, depth + 1);
            }
            "catch" => {
                let v = p.v.clone();
                let r = self.run(&node["inner"], P::new(v), depth + 1)?;
                p.v = if r.iss.is_empty() { r.v } else { V::Opaque };
            }
            "nonopt" => {
                let mut r = self.run(&node["inner"], p, depth + 1)?;
                if r.iss.is_empty() && matches!(r.v, V::Undef) {
                    let mut i = Iss::new(obj(&[("code", json!("invalid_type")), ("expected", json!("nonoptional"))]), None, e_of(node));
                    i.received = Some("undefined".into());
                    r.iss.push(i);
                }
                return Ok(r);
            }
            "tx" => p.v = V::Opaque,
            "pipe" => {
                let mut left = self.run(&node["in"], p, depth + 1)?;
                if left.iss.iter().any(|i| i.f.get("code").and_then(Value::as_str) != Some("unrecognized_keys")) {
                    left.aborted = true;
                    return Ok(left);
                }
                return self.run(&node["out"], P { v: left.v, iss: left.iss, aborted: false }, depth + 1);
            }
            "union" => {
                let opts = node["opts"].as_array().ok_or("union")?;
                if opts.len() == 1 {
                    return self.run(&opts[0], p, depth + 1);
                }
                if !p.iss.is_empty() {
                    return Err("union with issues already carried".into());
                }
                let mut results = Vec::new();
                for o in opts {
                    let r = self.run(o, P::new(p.v.clone()), depth + 1)?;
                    if r.iss.is_empty() {
                        p.v = r.v;
                        return Ok(p);
                    }
                    results.push(r);
                }
                let live: Vec<usize> = (0..results.len()).filter(|&n| !aborted(&results[n], 0)).collect();
                if live.len() == 1 {
                    return Ok(results.swap_remove(live[0]));
                }
                let errors: Vec<Value> = results.into_iter().map(|r| Value::Array(r.iss.into_iter().map(finalize).collect())).collect();
                p.iss.push(Iss::new(obj(&[("code", json!("invalid_union")), ("errors", Value::Array(errors))]), None, e_of(node)));
            }
            "ref" => {
                let name = node["name"].as_str().unwrap_or("");
                let target = self.defs.and_then(|d| d.get(name)).ok_or("ref outside its defs")?;
                return self.run(target, p, depth + 1);
            }
            other => return Err(format!("type {other}")),
        }
        Ok(p)
    }

    fn default_value(&self, node: &Value) -> V {
        match node.get("val") {
            Some(v) if node["opaque"] != true => V::J(v.clone()),
            _ => V::Opaque,
        }
    }

    fn object(&self, node: &Value, mut p: P, depth: usize) -> Result<P, String> {
        let V::J(Value::Object(input)) = &p.v else {
            self.type_issue(node, &mut p, "object");
            return Ok(p);
        };
        let input = input.clone();
        if input.contains_key("__proto__") {
            return Err("__proto__ key".into());
        }
        let keys = node["keys"].as_array().ok_or("object keys")?;
        let mut out = Map::new();
        let mut opaque = false;
        let mut known = std::collections::HashSet::new();
        for k in keys {
            let name = k[0].as_str().ok_or("key")?;
            known.insert(name.to_string());
            let optin = k[2].as_str();
            let optout_opt = k[3].as_str() == Some("optional");
            let present = input.contains_key(name);
            let v = input.get(name).cloned().map(V::J).unwrap_or(V::Undef);
            let r = self.run(&k[1], P::new(v), depth + 1)?;
            let mut set = |val: V, out: &mut Map<String, Value>| match val {
                V::J(x) => {
                    out.insert(name.to_string(), x);
                }
                V::Undef | V::Opaque => opaque = true,
            };
            if optin.is_some() && optout_opt {
                if r.iss.is_empty() || present {
                    if !r.iss.is_empty() {
                        p.iss.extend(prefix(r.iss, json!(name)));
                    }
                    let assign = if optin == Some("optional") { present } else { !matches!(r.v, V::Undef) || present };
                    if assign {
                        set(r.v, &mut out);
                    }
                }
            } else if optin.is_none() {
                let had = !r.iss.is_empty();
                if had {
                    p.iss.extend(prefix(r.iss, json!(name)));
                }
                if !present && !had {
                    let mut i = Iss::new(obj(&[("code", json!("invalid_type")), ("expected", json!("nonoptional")), ("path", json!([name]))]), None, None);
                    i.received = Some("undefined".into());
                    p.iss.push(i);
                }
                if present {
                    set(r.v, &mut out);
                }
            } else {
                if !r.iss.is_empty() {
                    p.iss.extend(prefix(r.iss, json!(name)));
                }
                if optin == Some("defaulted") || !matches!(r.v, V::Undef) || present {
                    set(r.v, &mut out);
                }
            }
        }
        match node["mode"].as_str() {
            Some("strict") => {
                let extra: Vec<Value> = js_keys(&input).into_iter().filter(|k| !known.contains(*k)).map(|k| json!(k)).collect();
                if !extra.is_empty() {
                    p.iss.push(Iss::new(obj(&[("code", json!("unrecognized_keys")), ("keys", Value::Array(extra))]), Some(true), e_of(node)));
                }
            }
            Some("loose") => {
                for k in js_keys(&input) {
                    if !known.contains(k) {
                        out.insert(k.clone(), input[k].clone());
                    }
                }
            }
            _ => {}
        }
        p.v = if opaque { V::Opaque } else { V::J(Value::Object(out)) };
        Ok(p)
    }

    fn array(&self, node: &Value, mut p: P, depth: usize) -> Result<P, String> {
        let V::J(Value::Array(items)) = &p.v else {
            self.type_issue(node, &mut p, "array");
            return Ok(p);
        };
        let items = items.clone();
        // `capSize`: past the smallest leading upper bound, only that check runs.
        let ck: &[Value] = node.get("ck").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
        let caps: Vec<&Value> = ck.iter().take_while(|c| matches!(c["k"].as_str(), Some("min" | "max" | "len"))).filter(|c| c["k"] != "min").collect();
        if let Some(cap) = caps.iter().filter_map(|c| c["n"].as_u64()).min() {
            if items.len() as u64 > cap {
                for c in &caps {
                    if items.len() as u64 > c["n"].as_u64().unwrap_or(u64::MAX) {
                        let start = p.iss.len();
                        self.check(c, node, &mut p)?;
                        if let Some(i) = p.iss.get_mut(start) {
                            i.cont = Some(false);
                        }
                        for i in &mut p.iss[start..] {
                            if !i.stamped {
                                i.stamped = true;
                                i.schema_e = e_of(node).map(str::to_string);
                            }
                        }
                        return Ok(p);
                    }
                }
            }
        }
        let mut out = Vec::with_capacity(items.len());
        let mut opaque = false;
        for (n, item) in items.into_iter().enumerate() {
            let r = self.run(&node["el"], P::new(V::J(item)), depth + 1)?;
            if !r.iss.is_empty() {
                p.iss.extend(prefix(r.iss, json!(n)));
            }
            match r.v {
                V::J(x) => out.push(x),
                _ => opaque = true,
            }
        }
        p.v = if opaque { V::Opaque } else { V::J(Value::Array(out)) };
        Ok(p)
    }

    fn record(&self, node: &Value, mut p: P, depth: usize) -> Result<P, String> {
        let V::J(Value::Object(input)) = &p.v else {
            self.type_issue(node, &mut p, "record");
            return Ok(p);
        };
        let input = input.clone();
        if input.contains_key("__proto__") {
            return Err("__proto__ key".into());
        }
        let mut out = Map::new();
        let mut opaque = false;
        for key in js_keys(&input) {
            let kr = self.run(&node["key"], P::new(V::J(json!(key))), depth + 1)?;
            if !kr.iss.is_empty() {
                let nested: Vec<Value> = kr.iss.into_iter().map(finalize).collect();
                p.iss.push(Iss::new(obj(&[("code", json!("invalid_key")), ("origin", json!("record")), ("issues", Value::Array(nested)), ("path", json!([key]))]), None, e_of(node)));
                continue;
            }
            let V::J(Value::String(out_key)) = kr.v else { return Err("record key value".into()) };
            if out_key == "__proto__" {
                continue;
            }
            let r = self.run(&node["val"], P::new(V::J(input[key].clone())), depth + 1)?;
            if !r.iss.is_empty() {
                p.iss.extend(prefix(r.iss, json!(key)));
            }
            match r.v {
                V::J(x) => {
                    out.insert(out_key, x);
                }
                _ => opaque = true,
            }
        }
        p.v = if opaque { V::Opaque } else { V::J(Value::Object(out)) };
        Ok(p)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn js_numbers() {
        assert_eq!(js_num(3.0), "3");
        assert_eq!(js_num(0.01), "0.01");
        assert_eq!(js_num(1e21), "1e+21");
        assert_eq!(js_num(1.5e-7), "1.5e-7");
        assert_eq!(js_num(-2147483648.0), "-2147483648");
        assert_eq!(js_num(123.456), "123.456");
    }

    #[test]
    fn object_issues_in_zod_order() {
        let prog = json!({"t":"obj","mode":"strict","keys":[["email",{"t":"str","ck":[{"k":"fmt","format":"email","pattern":"/x/","rx":"^x$","astral":false}]},null,null],["n",{"t":"num"},null,null]]});
        let got = issues(&prog, &json!({"email": 5, "zz": 1})).unwrap();
        assert_eq!(
            serde_json::to_string(&got).unwrap(),
            r#"[{"expected":"string","code":"invalid_type","path":["email"],"message":"Invalid input: expected string, received number"},{"expected":"number","code":"invalid_type","path":["n"],"message":"Invalid input: expected number, received undefined"},{"code":"unrecognized_keys","keys":["zz"],"path":[],"message":"Unrecognized key: \"zz\""}]"#
        );
    }

    /// Every program in programs.json against the cases `tools/zod_issues_parity.ts` wrote
    /// (ZISSUES_CASES=<file>): prints the count and each difference.
    #[test]
    #[ignore]
    fn parity_cases() {
        let Ok(file) = std::env::var("ZISSUES_CASES") else { return };
        let text = std::fs::read_to_string(&file).expect("cases file");
        let cases: Vec<Value> = serde_json::from_str(&text).expect("cases json");
        let (mut same, mut differ, mut handed) = (0, 0, 0);
        for c in &cases {
            let path = c["path"].as_str().unwrap_or("");
            let prog = programs().get(path).expect("program");
            let want = c["issues"].as_str().unwrap_or("");
            match issues(prog, &c["input"]) {
                Ok(got) => {
                    let got = serde_json::to_string(&got).unwrap();
                    if got == want {
                        same += 1;
                    } else {
                        differ += 1;
                        if differ <= 40 {
                            println!("DIFF {path} input={}\n  ts  ={want}\n  rust={got}", c["input"]);
                        }
                    }
                }
                Err(why) => {
                    handed += 1;
                    if std::env::var("ZISSUES_SHOW_HANDED").is_ok() {
                        println!("HANDED {path}: {why} input={}", c["input"]);
                    }
                }
            }
        }
        println!("ZISSUES cases={} same={same} differ={differ} handed_back={handed}", cases.len());
        assert_eq!(differ, 0);
    }
}
