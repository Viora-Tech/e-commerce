//! Runs the Zod programs `tools/zod.ts` writes to `zod/*.json`, so a saved setting parses here
//! exactly like `Schema.safeParse(raw)` in TS. Anything the program marks `unsupported` (or that
//! this runner does not know) is `ZErr::Unsupported`: the caller hands the call back to TS.
use serde_json::{Map, Value};

#[derive(Debug)]
pub enum ZErr {
    /// Zod would fail (`safeParse(...).success === false`).
    Invalid,
    /// Not expressible here: hand back.
    Unsupported(String),
}

type Z = Result<Option<Value>, ZErr>;

/// A program from `zod/<name>.json`, parsed once.
#[macro_export]
macro_rules! zprog {
    ($name:literal) => {{
        static P: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();
        P.get_or_init(|| serde_json::from_str(include_str!(concat!("zod/", $name, ".json"))).expect("zod program"))
    }};
}

/// A constant from `consts/<name>.json` (written by `tools/consts.ts`), parsed once.
#[macro_export]
macro_rules! konst {
    ($name:literal) => {{
        static C: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();
        C.get_or_init(|| serde_json::from_str(include_str!(concat!("consts/", $name, ".json"))).expect("constant"))
    }};
}

/// A lenient parser (`parseX(raw)`): the whole `prog` parse, else `default` with each field
/// that parses on its own kept (`fieldwise`), like `parseInboxSettings`.
pub fn parse_fieldwise(prog: &Value, raw: &Value, default: &Value) -> Result<Value, String> {
    let node = serde_json::json!({ "t": "fieldwise", "schema": prog, "default": default });
    match parse(&node, Some(raw)) {
        Ok(Some(v)) => Ok(v),
        Ok(None) => Err("fieldwise gave nothing".into()),
        Err(ZErr::Invalid) => Err("fieldwise invalid".into()),
        Err(ZErr::Unsupported(w)) => Err(w),
    }
}

/// `Schema.safeParse(raw)`: `Ok(Some(data))`, `Ok(None)` when it fails, `Err` to hand back.
pub fn safe_parse(prog: &Value, raw: &Value) -> Result<Option<Value>, String> {
    match parse(prog, Some(raw)) {
        Ok(v) => Ok(v),
        Err(ZErr::Invalid) => Ok(None),
        Err(ZErr::Unsupported(why)) => Err(why),
    }
}

/// A zod regex test. The regex crate has no lookaround, so the patterns that need one are
/// checked by hand here, each tied to its exact source text.
fn re_match(re: &str, s: &str) -> Result<bool, ZErr> {
    // A link: absolute http(s), or a site path that is not protocol-relative (`//host`).
    if re == r"^(https?:\/\/|\/(?!\/))" {
        return Ok(s.starts_with("http://") || s.starts_with("https://") || (s.starts_with('/') && !s[1..].starts_with('/')));
    }
    let r = regex::Regex::new(re).map_err(|_| ZErr::Unsupported(format!("regex {re}")))?;
    Ok(r.is_match(s))
}

/// `safeParse(raw)` with a fallback of `safeParse(fallback)` (TS: `r.success ? r.data : DEFAULT`
/// where `DEFAULT = Schema.parse(fallback)`).
pub fn parse_or(prog: &Value, raw: &Value, fallback: &Value) -> Result<Value, String> {
    match safe_parse(prog, raw)? {
        Some(v) => Ok(v),
        None => safe_parse(prog, fallback)?.ok_or_else(|| "default does not parse".to_string()),
    }
}

/// `Date.parse` for the ISO forms every engine reads the same way: `YYYY-MM-DD` (UTC midnight)
/// and a date and time with `Z` or an offset. Anything else (local times, the legacy formats V8
/// guesses at, out-of-range parts) is unsupported, so TS answers.
fn js_date_ms(t: &str) -> Result<f64, ZErr> {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| {
        regex::Regex::new(r"^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2}))?$").expect("iso date")
    });
    let no = || ZErr::Unsupported(format!("date text {t:?} (JS Date.parse)"));
    let c = re.captures(t).ok_or_else(no)?;
    let n = |i: usize| c.get(i).map(|m| m.as_str().parse::<u32>().unwrap_or(99)).unwrap_or(0);
    let date = chrono::NaiveDate::from_ymd_opt(n(1) as i32, n(2), n(3)).ok_or_else(no)?;
    if c.get(4).is_none() {
        return Ok(date.and_hms_opt(0, 0, 0).ok_or_else(no)?.and_utc().timestamp_millis() as f64);
    }
    let frac = c.get(7).map(|m| format!("{:0<3}", m.as_str()).parse::<u32>().unwrap_or(0)).unwrap_or(0);
    let time = chrono::NaiveTime::from_hms_milli_opt(n(4), n(5), n(6), frac).ok_or_else(no)?;
    let mut ms = date.and_time(time).and_utc().timestamp_millis();
    let zone = c.get(8).map(|m| m.as_str()).unwrap_or("Z");
    if zone != "Z" {
        let sign = if zone.starts_with('-') { -1 } else { 1 };
        let (h, m): (i64, i64) = (zone[1..3].parse().unwrap_or(99), zone[4..6].parse().unwrap_or(99));
        if h > 23 || m > 59 {
            return Err(no());
        }
        ms -= sign * (h * 60 + m) * 60_000;
    }
    Ok(ms as f64)
}

fn js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// JSON numbers as JS prints them: 3.0 is 3, -0 is 0.
fn norm_num(n: &serde_json::Number) -> Value {
    if n.is_i64() || n.is_u64() {
        return Value::Number(n.clone());
    }
    match n.as_f64() {
        Some(f) if f.fract() == 0.0 && f.abs() <= 9_007_199_254_740_991.0 => Value::from(f as i64),
        _ => Value::Number(n.clone()),
    }
}

fn s<'a>(node: &'a Value, k: &str) -> Option<&'a Value> {
    node.get(k)
}

pub fn parse(node: &Value, input: Option<&Value>) -> Z {
    let t = node.get("t").and_then(Value::as_str).unwrap_or("");
    match t {
        "def" => match input {
            None => Ok(s(node, "val").cloned()),
            Some(v) => parse(&node["inner"], Some(v)),
        },
        "pre" => match input {
            None => parse(&node["inner"], s(node, "val")),
            Some(v) => parse(&node["inner"], Some(v)),
        },
        "opt" => match input {
            // zod 4 `$ZodOptional`: a defaulted inner (`.default().optional()`) still fills absence.
            None if node["inner"]["t"] == "def" => parse(&node["inner"], None),
            None => Ok(None),
            Some(v) => parse(&node["inner"], Some(v)),
        },
        "nullable" => match input {
            Some(Value::Null) => Ok(Some(Value::Null)),
            other => parse(&node["inner"], other),
        },
        "catch" => match parse(&node["inner"], input) {
            Err(ZErr::Invalid) => Ok(s(node, "val").cloned()),
            other => other,
        },
        "any" => Ok(input.cloned()),
        // `z.coerce.date()`: `new Date(value)`, kept as its `toISOString()` text.
        "date" => {
            let ms = match input {
                None => return Err(ZErr::Invalid),
                Some(Value::Null) => 0.0,
                Some(Value::Bool(b)) => f64::from(u8::from(*b)),
                Some(Value::Number(n)) => n.as_f64().ok_or(ZErr::Invalid)?,
                Some(Value::String(t)) => js_date_ms(t)?,
                Some(_) => return Err(ZErr::Unsupported("date from an array or object".into())),
            };
            if !ms.is_finite() || ms.abs() > 8.64e15 {
                return Err(ZErr::Invalid);
            }
            let ms = ms.trunc() as i64;
            let at = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms).ok_or(ZErr::Invalid)?;
            if !(0..=9999).contains(&chrono::Datelike::year(&at)) {
                return Err(ZErr::Unsupported("a date outside years 0-9999 (JS prints +YYYYYY)".into()));
            }
            Ok(Some(Value::String(at.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())))
        }
        "bool" => match input {
            Some(Value::Bool(b)) => Ok(Some(Value::Bool(*b))),
            _ => Err(ZErr::Invalid),
        },
        "enum" => {
            let v = input.ok_or(ZErr::Invalid)?;
            let vals = node["vals"].as_array().ok_or_else(|| ZErr::Unsupported("enum".into()))?;
            let v = match v {
                Value::Number(n) => norm_num(n),
                x => x.clone(),
            };
            if vals.iter().any(|x| match (x, &v) {
                (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
                (a, b) => a == b,
            }) {
                Ok(Some(v))
            } else {
                Err(ZErr::Invalid)
            }
        }
        "str" => {
            let Some(Value::String(v)) = input else { return Err(ZErr::Invalid) };
            let mut cur = v.clone();
            for op in node["ops"].as_array().into_iter().flatten() {
                match op {
                    Value::String(o) if o == "trim" => cur = cur.trim_matches(js_space).to_string(),
                    Value::String(o) if o == "lower" => cur = cur.to_lowercase(),
                    Value::String(o) if o == "upper" => cur = cur.to_uppercase(),
                    // z.url(): WHATWG `URL.canParse`; non-ASCII (IDNA) is where parsers drift: TS decides.
                    Value::String(o) if o == "url" => {
                        if !cur.is_ascii() {
                            return Err(ZErr::Unsupported("url with non-ASCII".into()));
                        }
                        if url::Url::parse(&cur).is_err() {
                            return Err(ZErr::Invalid);
                        }
                        cur.retain(|c| !matches!(c, '\t' | '\n' | '\r'));
                    }
                    Value::Object(o) => {
                        let n = cur.encode_utf16().count() as u64;
                        if let Some(m) = o.get("min").and_then(Value::as_u64) {
                            if n < m {
                                return Err(ZErr::Invalid);
                            }
                        }
                        if let Some(m) = o.get("max").and_then(Value::as_u64) {
                            if n > m {
                                return Err(ZErr::Invalid);
                            }
                        }
                        if let Some(re) = o.get("re").and_then(Value::as_str) {
                            if !re_match(re, &cur)? {
                                return Err(ZErr::Invalid);
                            }
                        }
                    }
                    _ => return Err(ZErr::Unsupported("string op".into())),
                }
            }
            Ok(Some(Value::String(cur)))
        }
        "num" => {
            let Some(Value::Number(n)) = input else { return Err(ZErr::Invalid) };
            let f = n.as_f64().ok_or(ZErr::Invalid)?;
            match node.get("int").and_then(Value::as_str) {
                Some("safeint") if f.fract() != 0.0 || f.abs() > 9_007_199_254_740_991.0 => return Err(ZErr::Invalid),
                Some("int32") if f.fract() != 0.0 || f < -2_147_483_648.0 || f > 2_147_483_647.0 => return Err(ZErr::Invalid),
                _ => {}
            }
            if let Some(g) = node.get("gt").and_then(Value::as_f64) {
                let incl = node.get("gtIncl").and_then(Value::as_bool).unwrap_or(false);
                if (incl && f < g) || (!incl && f <= g) {
                    return Err(ZErr::Invalid);
                }
            }
            if let Some(l) = node.get("lt").and_then(Value::as_f64) {
                let incl = node.get("ltIncl").and_then(Value::as_bool).unwrap_or(false);
                if (incl && f > l) || (!incl && f >= l) {
                    return Err(ZErr::Invalid);
                }
            }
            if let Some(step) = node.get("step").and_then(Value::as_f64) {
                if step.fract() != 0.0 || f.fract() != 0.0 {
                    return Err(ZErr::Unsupported("multipleOf with fractions".into()));
                }
                if f % step != 0.0 {
                    return Err(ZErr::Invalid);
                }
            }
            Ok(Some(norm_num(n)))
        }
        "arr" => {
            let Some(Value::Array(xs)) = input else { return Err(ZErr::Invalid) };
            let n = xs.len() as u64;
            if node.get("min").and_then(Value::as_u64).is_some_and(|m| n < m) || node.get("max").and_then(Value::as_u64).is_some_and(|m| n > m) {
                return Err(ZErr::Invalid);
            }
            let mut out = Vec::with_capacity(xs.len());
            for x in xs {
                match parse(&node["el"], Some(x))? {
                    Some(v) => out.push(v),
                    None => return Err(ZErr::Unsupported("undefined in an array".into())),
                }
            }
            Ok(Some(Value::Array(out)))
        }
        "obj" => {
            let Some(Value::Object(o)) = input else { return Err(ZErr::Invalid) };
            let keys = node["keys"].as_array().ok_or_else(|| ZErr::Unsupported("object".into()))?;
            let mode = node.get("mode").and_then(Value::as_str).unwrap_or("strip");
            let mut out = Map::new();
            let mut known = std::collections::HashSet::new();
            for kv in keys {
                let (Some(k), Some(sub)) = (kv.get(0).and_then(Value::as_str), kv.get(1)) else {
                    return Err(ZErr::Unsupported("object key".into()));
                };
                known.insert(k);
                // zod 4: a missing `z.unknown()` / `z.any()` key is invalid ("nonoptional"); only a
                // key present as `undefined` passes, and JSON cannot carry that.
                if sub["t"] == "any" && !o.contains_key(k) {
                    return Err(ZErr::Invalid);
                }
                if let Some(v) = parse(sub, o.get(k))? {
                    out.insert(k.to_string(), v);
                }
            }
            match mode {
                "strict" if o.keys().any(|k| !known.contains(k.as_str())) => return Err(ZErr::Invalid),
                "loose" => {
                    for (k, v) in o {
                        if !known.contains(k.as_str()) {
                            out.insert(k.clone(), v.clone());
                        }
                    }
                }
                _ => {}
            }
            Ok(Some(Value::Object(out)))
        }
        "rec" => {
            let Some(Value::Object(o)) = input else { return Err(ZErr::Invalid) };
            // JS orders integer-like keys first; hand back rather than guess.
            if o.keys().any(|k| !k.is_empty() && k.chars().all(|c| c.is_ascii_digit())) {
                return Err(ZErr::Unsupported("record with number keys".into()));
            }
            let mut out = Map::new();
            for (k, v) in o {
                let key = match parse(&node["key"], Some(&Value::String(k.clone())))? {
                    Some(Value::String(k2)) => k2,
                    _ => return Err(ZErr::Unsupported("record key".into())),
                };
                match parse(&node["val"], Some(v))? {
                    Some(v2) => {
                        out.insert(key, v2);
                    }
                    None => return Err(ZErr::Unsupported("undefined in a record".into())),
                }
            }
            Ok(Some(Value::Object(out)))
        }
        "pipe" => {
            let v = parse(&node["in"], input)?;
            let tx = &node["tx"];
            match (tx.get("hook").and_then(Value::as_str), v) {
                (Some("keep_order"), Some(Value::Array(xs))) => {
                    let list = tx["list"].as_array().ok_or_else(|| ZErr::Unsupported("keep_order".into()))?;
                    Ok(Some(Value::Array(list.iter().filter(|c| xs.contains(c)).cloned().collect())))
                }
                (Some("filter_truthy"), Some(Value::Array(xs))) => Ok(Some(Value::Array(xs.into_iter().filter(|x| truthy(x)).collect()))),
                (Some("dedupe"), Some(Value::Array(xs))) => {
                    let mut out: Vec<Value> = Vec::new();
                    for x in xs {
                        if !out.contains(&x) {
                            out.push(x);
                        }
                    }
                    Ok(Some(Value::Array(out)))
                }
                (Some("dedupe_sort"), Some(Value::Array(xs))) => {
                    let mut out: Vec<String> = Vec::new();
                    for x in xs {
                        let Value::String(s) = x else { return Err(ZErr::Unsupported("sort of a non-string".into())) };
                        if !out.contains(&s) {
                            out.push(s);
                        }
                    }
                    out.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
                    Ok(Some(Value::Array(out.into_iter().map(Value::String).collect())))
                }
                (Some("last_by_key"), Some(Value::Array(xs))) => {
                    let key = tx.get("key").and_then(Value::as_str).ok_or_else(|| ZErr::Unsupported("last_by_key".into()))?;
                    let mut out: Vec<(String, Value)> = Vec::new();
                    for x in xs {
                        let Some(Value::String(k)) = x.get(key).cloned() else { return Err(ZErr::Unsupported("Map key not a string".into())) };
                        match out.iter_mut().find(|(o, _)| *o == k) {
                            Some(e) => e.1 = x,
                            None => out.push((k, x)),
                        }
                    }
                    Ok(Some(Value::Array(out.into_iter().map(|(_, v)| v).collect())))
                }
                (Some("trim_known_keys"), Some(Value::Object(o))) => {
                    let keys = tx["keys"].as_array().ok_or_else(|| ZErr::Unsupported("trim_known_keys".into()))?;
                    let mut out = Map::new();
                    for (k, v) in o {
                        let Value::String(v) = v else { return Err(ZErr::Unsupported("override not a string".into())) };
                        let text = v.trim_matches(js_space);
                        if !text.is_empty() && keys.iter().any(|x| x.as_str() == Some(k.as_str())) {
                            out.insert(k, Value::String(text.to_string()));
                        }
                    }
                    Ok(Some(Value::Object(out)))
                }
                // `normalisePhone(v) ?? v`: '' and +91 numbers come back unchanged either way.
                (Some("phone_norm"), Some(Value::String(v))) => {
                    if v.is_empty() {
                        return Ok(Some(Value::String(v)));
                    }
                    indian_phone(&v).map(|p| Some(Value::String(p))).ok_or_else(|| ZErr::Unsupported("phone other than India (libphonenumber)".into()))
                }
                (Some("phone_or_self"), Some(Value::String(v))) => {
                    let b = v.as_bytes();
                    if v.is_empty() || (b.len() == 13 && v.starts_with("+91") && b[3..].iter().all(u8::is_ascii_digit)) {
                        Ok(Some(Value::String(v)))
                    } else {
                        Err(ZErr::Unsupported("phone other than +91 (libphonenumber)".into()))
                    }
                }
                _ => Err(ZErr::Unsupported(tx.get("why").and_then(Value::as_str).unwrap_or("transform").to_string())),
            }
        }
        // A schema with recursive parts (`z.lazy`): its `defs` are what each `ref` names.
        "defs" => {
            DEFS.with(|d| d.borrow_mut().push(node["defs"].clone()));
            let out = parse(&node["root"], input);
            DEFS.with(|d| d.borrow_mut().pop());
            out
        }
        "ref" => {
            let name = node["name"].as_str().unwrap_or("");
            let target = DEFS.with(|d| d.borrow().last().and_then(|defs| defs.get(name).cloned()));
            match target {
                Some(t) => parse(&t, input),
                None => Err(ZErr::Unsupported(format!("ref {name} outside its defs"))),
            }
        }
        // A hand-copied `.superRefine` / named-function `.refine` (tools/zod.ts SUPER_REFINES).
        "check" => match parse(&node["inner"], input)? {
            Some(out) => {
                if check_hook(node["hook"].as_str().unwrap_or(""), &out)? {
                    Ok(Some(out))
                } else {
                    Err(ZErr::Invalid)
                }
            }
            None => Ok(None),
        },
        // A lenient parser run first (`z.preprocess(parseX, S)`): `S.safeParse(raw ?? {})`, else
        // its fixed default (`or_default`) or the default with each field that parses alone kept.
        "or_default" | "fieldwise" => {
            let raw = match input {
                None | Some(Value::Null) => Value::Object(Default::default()),
                Some(v) => v.clone(),
            };
            match parse(&node["schema"], Some(&raw)) {
                Ok(v) => Ok(v),
                Err(ZErr::Unsupported(w)) => Err(ZErr::Unsupported(w)),
                Err(ZErr::Invalid) => {
                    let mut out = node["default"].clone();
                    if node["t"] == "fieldwise" {
                        if let (Value::Object(raw), Some(Value::Object(o))) = (&raw, Some(&mut out)) {
                            let keys = node["schema"]["keys"].as_array().ok_or_else(|| ZErr::Unsupported("fieldwise keys".into()))?;
                            for (k, v) in raw {
                                let Some(field) = keys.iter().find(|e| e[0].as_str() == Some(k.as_str())) else { continue };
                                match parse(&field[1], Some(v)) {
                                    Ok(Some(x)) => {
                                        o.insert(k.clone(), x);
                                    }
                                    Ok(None) => {
                                        o.shift_remove(k);
                                    }
                                    Err(ZErr::Invalid) => {}
                                    Err(e) => return Err(e),
                                }
                            }
                        }
                    }
                    Ok(Some(out))
                }
            }
        }
        "refine" => {
            let v = parse(&node["inner"], input)?;
            match v {
                Some(out) => {
                    if truthy(&eval(&node["expr"], &out)?) {
                        Ok(Some(out))
                    } else {
                        Err(ZErr::Invalid)
                    }
                }
                None => Ok(None),
            }
        }
        "seq" => {
            let v = parse(&node["in"], input)?;
            parse(&node["out"], v.as_ref())
        }
        "union" => {
            for o in node["opts"].as_array().into_iter().flatten() {
                match parse(o, input) {
                    Err(ZErr::Invalid) => continue,
                    other => return other,
                }
            }
            Err(ZErr::Invalid)
        }
        _ => Err(ZErr::Unsupported(node.get("why").and_then(Value::as_str).unwrap_or(t).to_string())),
    }
}

/// JS truthiness of a JSON value.
thread_local! {
    /// The `defs` of the program being parsed (parse is synchronous, so per thread is per call).
    static DEFS: std::cell::RefCell<Vec<Value>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// `definitionIssues(def).length === 0` (core/src/automations/definition.ts).
fn workflow_ok(def: &serde_json::Map<String, Value>) -> Result<bool, ZErr> {
    let nodes = def.get("nodes").and_then(Value::as_object).ok_or_else(|| ZErr::Unsupported("nodes".into()))?;
    if nodes.len() > 50 {
        return Ok(false);
    }
    fn depth(g: &Value) -> usize {
        let mut max = 1;
        for r in g["rules"].as_array().into_iter().flatten() {
            if r.get("join").is_some() {
                max = max.max(1 + depth(r));
            }
        }
        max
    }
    let children = |n: &Value| -> Vec<Option<String>> {
        let id = |k: &str| n.get(k).and_then(Value::as_str).map(String::from);
        match n["kind"].as_str() {
            Some("condition") => vec![id("next"), id("otherwise")],
            Some("forEach") => vec![id("body"), id("next")],
            _ => vec![id("next")],
        }
    };
    for (key, node) in nodes {
        if node["id"].as_str() != Some(key) {
            return Ok(false);
        }
        let kind = node["kind"].as_str();
        if matches!(kind, Some("condition" | "find")) {
            if depth(&node["rules"]) > 2 {
                return Ok(false);
            }
            if kind == Some("condition") && node.pointer("/rules/rules").and_then(Value::as_array).is_some_and(Vec::is_empty) {
                return Ok(false);
            }
        }
    }
    let mut parents: std::collections::HashMap<String, String> = Default::default();
    let mut claim = |child: Option<String>, parent: &str| -> bool {
        let Some(c) = child else { return true };
        if !nodes.contains_key(&c) || parents.contains_key(&c) {
            return false;
        }
        parents.insert(c, parent.to_string());
        true
    };
    if !claim(def.get("start").and_then(Value::as_str).map(String::from), "start") {
        return Ok(false);
    }
    for node in nodes.values() {
        let id = node["id"].as_str().unwrap_or("").to_string();
        for c in children(node) {
            if !claim(c, &id) {
                return Ok(false);
            }
        }
    }
    let mut seen: std::collections::HashSet<String> = Default::default();
    let mut stack: Vec<String> = def.get("start").and_then(Value::as_str).filter(|s| nodes.contains_key(*s)).map(|s| vec![s.to_string()]).unwrap_or_default();
    while let Some(id) = stack.pop() {
        if !seen.insert(id.clone()) {
            return Ok(false);
        }
        let Some(node) = nodes.get(&id) else { continue };
        let mut uniq: Vec<String> = vec![];
        for c in children(node).into_iter().flatten() {
            if !uniq.contains(&c) {
                uniq.push(c);
            }
        }
        for c in uniq {
            if parents.get(&c).map(String::as_str) == node["id"].as_str() {
                stack.push(c);
            }
        }
    }
    if nodes.keys().any(|k| !seen.contains(k)) {
        return Ok(false);
    }
    // loopIssues
    for node in nodes.values() {
        if node["kind"].as_str() != Some("forEach") {
            continue;
        }
        let source = node["source"].as_str().unwrap_or("");
        let mut above = vec![];
        let mut at = parents.get(node["id"].as_str().unwrap_or("")).cloned();
        while let Some(a) = at.filter(|a| a != "start" && !above.contains(a)) {
            above.push(a.clone());
            at = parents.get(&a).cloned();
        }
        if nodes.get(source).and_then(|n| n["kind"].as_str()) != Some("find") || !above.iter().any(|a| a == source) {
            return Ok(false);
        }
        let mut stack: Vec<String> = node["body"].as_str().map(|b| vec![b.to_string()]).unwrap_or_default();
        let mut seen: std::collections::HashSet<String> = Default::default();
        while let Some(id) = stack.pop() {
            let Some(inner) = nodes.get(&id) else { continue };
            if !seen.insert(id) {
                continue;
            }
            if matches!(inner["kind"].as_str(), Some("wait" | "forEach")) {
                return Ok(false);
            }
            stack.extend(children(inner).into_iter().flatten());
        }
    }
    Ok(true)
}

/// JS's `\s` (and `String.prototype.trim`'s set): Unicode white space plus U+FEFF.
fn js_ws(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// `isSafeLink(url)`: `fillForCheck(url.trim())` then the http(s)/mailto pattern. JS `\s` is
/// written out (Rust's `\s` lacks U+FEFF).
fn safe_link_ok(url: &str) -> Result<bool, ZErr> {
    let var = regex::Regex::new(r"\{\{[\s\x{feff}]*([a-z_]+)[\s\x{feff}]*\}\}").expect("re");
    let filled = var.replace_all(url.trim_matches(js_ws), |c: &regex::Captures| if c[1].ends_with("_url") { "https://example.com".to_string() } else { "x".to_string() });
    let re = regex::Regex::new(r#"(?i)^(https?://[^\s\x{feff}"'<>]+|mailto:[^\s\x{feff}"'<>]+)$"#).expect("re");
    Ok(re.is_match(&filled))
}

/// The design's superRefine: unique block ids, one intro at most, no locked slot removed
/// (`slotLocked`: kind before `#` not text/divider), JSON under `DESIGN_LIMITS.bytes` (64000
/// UTF-16 units). The length is counted on serde's JSON, which matches JSON.stringify for strings,
/// whole numbers and booleans; a design with other numbers close to the limit is TS's to judge.
fn email_design_ok(d: &serde_json::Map<String, Value>) -> Result<bool, ZErr> {
    let blocks = d.get("blocks").and_then(Value::as_array).ok_or_else(|| ZErr::Unsupported("design blocks".into()))?;
    let mut ids: Vec<&Value> = vec![];
    let mut intros = 0;
    for b in blocks {
        let id = &b["id"];
        if ids.contains(&id) {
            return Ok(false);
        }
        ids.push(id);
        if b["type"] == "intro" {
            intros += 1;
        }
    }
    if intros > 1 {
        return Ok(false);
    }
    for key in d.get("removed").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default() {
        let k = key.as_str().ok_or_else(|| ZErr::Unsupported("removed key".into()))?;
        let kind = k.split('#').next().unwrap_or(k);
        if kind != "text" && kind != "divider" {
            return Ok(false);
        }
    }
    let text = serde_json::to_string(&Value::Object(d.clone())).map_err(|_| ZErr::Unsupported("design json".into()))?;
    let len = text.encode_utf16().count();
    fn odd_number(v: &Value) -> bool {
        match v {
            Value::Number(n) => n.as_i64().is_none(),
            Value::Array(a) => a.iter().any(odd_number),
            Value::Object(o) => o.values().any(odd_number),
            _ => false,
        }
    }
    if (63_000..=65_000).contains(&len) && odd_number(&Value::Object(d.clone())) {
        return Err(ZErr::Unsupported("design size near the limit with fractional numbers".into()));
    }
    Ok(len <= 64_000)
}

/// A refine predicate (`tools/zod.ts` / `tools/zod_issues.ts` expression) on a parsed value:
/// true when it holds; `Err` when Rust cannot tell (hand back).
pub fn refine_holds(expr: &Value, v: &Value) -> Result<bool, String> {
    match eval(expr, v) {
        Ok(r) => Ok(truthy(&r)),
        Err(ZErr::Invalid) => Ok(false),
        Err(ZErr::Unsupported(w)) => Err(w),
    }
}

/// A hand-copied named-function refine (`check_hook`): true when TS's check passes.
pub fn hook_holds(hook: &str, v: &Value) -> Result<bool, String> {
    match check_hook(hook, v) {
        Ok(b) => Ok(b),
        Err(ZErr::Invalid) => Ok(false),
        Err(ZErr::Unsupported(w)) => Err(w),
    }
}

/// The checks tools/zod.ts ties to their TS source by hash; true when TS's check passes.
fn check_hook(hook: &str, v: &Value) -> Result<bool, ZErr> {
    match (hook, v) {
        // invoices/src/settings.ts seller.gstin: '' or a valid GSTIN (validateGstin).
        ("gstin", Value::String(g)) => Ok(g.is_empty() || gstin_ok(g)),
        // core accounts/phone.ts `v === '' || isValidPhone(v)`: '' and Indian numbers; any other
        // number is libphonenumber's to judge (TS answers).
        ("phone", Value::String(p)) => {
            if p.is_empty() || indian_phone(p).is_some() {
                Ok(true)
            } else {
                Err(ZErr::Unsupported("phone other than India (libphonenumber)".into()))
            }
        }
        // core settings/general.ts moneyFormat: '' or isMoneyFormat (60 UTF-16 units, an
        // {{amount...}} tag with JS `\s` and ASCII `\w`) and no < or >.
        ("money_format", Value::String(m)) => Ok(m.is_empty() || money_format_ok(m)),
        // shipping/src/pincode.ts isValidPincode: spaces and dashes dropped, then 6 digits not
        // starting with 0. Non-ASCII text (JS `\s` differs) is TS's to judge.
        ("pincode", Value::String(p)) => {
            if !p.is_ascii() {
                return Err(ZErr::Unsupported("pincode with non-ASCII".into()));
            }
            let c: String = p.chars().filter(|ch| !matches!(ch, ' ' | '\t' | '\n' | '\r' | '\u{b}' | '\u{c}' | '-')).collect();
            Ok(c.len() == 6 && c.bytes().all(|b| b.is_ascii_digit()) && !c.starts_with('0'))
        }
        // invoices/src/series.ts patternOk.
        ("series_pattern", Value::String(p)) => Ok(series_pattern_ok(p)),
        // core catalog/filter-config.ts FilterGroupConfigSchema: a keyed source needs a valid key.
        ("filter_group", Value::Object(g)) => {
            let source = g.get("source").and_then(Value::as_str).unwrap_or("");
            if !["option", "metafield", "tagGroup"].contains(&source) {
                return Ok(true);
            }
            let key = match g.get("key") {
                None => return Ok(false),
                Some(Value::String(k)) if k.is_empty() => return Ok(false),
                Some(Value::String(k)) => k,
                Some(_) => return Err(ZErr::Unsupported("filter key".into())),
            };
            Ok(match source {
                "metafield" => regex::Regex::new(r"^[a-z][a-z0-9_]{0,63}\.[a-z][a-z0-9_]{0,63}$").expect("re").is_match(key),
                "tagGroup" => regex::Regex::new(r"^[a-z0-9][a-z0-9_]{0,39}(?:-[a-z0-9_]{1,40}){0,2}$").expect("re").is_match(key),
                _ => key.encode_utf16().count() <= 100,
            })
        }
        // invoices/src/settings.ts InvoiceSettingsSchema: unique series ids, every series' widest
        // number fits (seriesProblem), a domestic and an export series for every kind (pickSeries).
        ("invoice_settings", Value::Object(o)) => {
            let series = o.get("series").and_then(Value::as_array).ok_or_else(|| ZErr::Unsupported("series".into()))?;
            let mut ids: Vec<&Value> = vec![];
            for x in series {
                let id = &x["id"];
                if ids.contains(&id) {
                    return Ok(false);
                }
                ids.push(id);
                let pattern = x["pattern"].as_str().ok_or_else(|| ZErr::Unsupported("series pattern".into()))?;
                let pad = x["pad"].as_u64().filter(|p| *p <= 15).ok_or_else(|| ZErr::Unsupported("series pad".into()))?;
                // formatSeriesNumber with the widest {GST} ('XXXXX'); every FY label is 5 wide ("26-27").
                let widest = format!("{}{}", pattern.replacen("{FY}", "26-27", 1).replacen("{GST}", "XXXXX", 1), "9".repeat(pad as usize));
                let allowed = !widest.is_empty() && widest.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'/' || c == b'-');
                if !allowed || widest.len() > 16 {
                    return Ok(false);
                }
            }
            let kinds = konst!("invoice_series_kinds").as_array().cloned().unwrap_or_default();
            for kind in kinds {
                for export in [false, true] {
                    // pickSeries(series, kind, { export, b2b: false })
                    let found = series.iter().any(|x| {
                        if x["kind"] != kind {
                            return false;
                        }
                        match x["rule"].as_str() {
                            Some("export") => export,
                            _ if export => false,
                            Some("b2b") => false,
                            _ => true,
                        }
                    });
                    if !found {
                        return Ok(false);
                    }
                }
            }
            Ok(true)
        }
        ("workflow_definition", Value::Object(o)) => workflow_ok(o),
        // api routers/notifications.ts designId: a designable store email (the keys of
        // consts/email_designs.json are exactly those ids).
        ("designable_email", Value::String(id)) => Ok(konst!("email_designs").get(id.as_str()).is_some()),
        // notifications design/parse.ts isSafeImage.
        ("safe_image" | "safe_link", Value::String(s)) if s.contains('\u{85}') => Err(ZErr::Unsupported("U+0085 (Rust's \\s differs)".into())),
        ("safe_image", Value::String(src)) => Ok(regex::Regex::new(r#"(?i)^https://[^\s"'<>]+$"#).expect("re").is_match(src) || regex::Regex::new(r#"(?i)^/[a-z0-9][^\s"'<>]*$"#).expect("re").is_match(src)),
        // notifications design/parse.ts isSafeLink: variables filled in (fillForCheck), trimmed.
        ("safe_link", Value::String(url)) => safe_link_ok(url),
        // core media/replace.ts ReplaceFromUrlSchema: `u.startsWith('https://')` (after trim).
        ("https_prefix", Value::String(u)) => Ok(u.starts_with("https://")),
        // core notifications/email-template-design.ts EmailTemplateDesignSchema superRefine.
        ("email_design", Value::Object(d)) => email_design_ok(d),
        _ => Err(ZErr::Unsupported(format!("check hook {hook}"))),
    }
}

/// `normalisePhone` for Indian numbers only: digits with spaces, ( ) . - and one leading +;
/// +91 / 91 / 0 / no prefix before ten digits starting 6-9. None: not this shape (TS judges).
fn indian_phone(t: &str) -> Option<String> {
    let body = t.strip_prefix('+');
    let rest = body.unwrap_or(t);
    if rest.is_empty() || !rest.bytes().all(|b| b.is_ascii_digit() || b" ().-".contains(&b)) {
        return None;
    }
    let digits: String = rest.chars().filter(char::is_ascii_digit).collect();
    let local = match (body.is_some(), digits.len()) {
        (true, 12) => digits.strip_prefix("91")?,
        (false, 10) => digits.as_str(),
        (false, 11) => digits.strip_prefix('0')?,
        (false, 12) => digits.strip_prefix("91")?,
        _ => return None,
    };
    (local.len() == 10 && matches!(local.as_bytes()[0], b'6'..=b'9')).then(|| format!("+91{local}"))
}

fn money_format_ok(m: &str) -> bool {
    const SP: &str = "[\\t\\n\\x0B\\x0C\\r \\u{A0}\\u{1680}\\u{2000}-\\u{200A}\\u{2028}\\u{2029}\\u{202F}\\u{205F}\\u{3000}\\u{FEFF}]*";
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(&format!("\\{{\\{{{SP}amount[A-Za-z0-9_]*{SP}\\}}\\}}")).expect("money format re"));
    m.encode_utf16().count() <= 60 && re.is_match(m) && !m.contains(['<', '>'])
}

fn gstin_ok(g: &str) -> bool {
    let shape = regex::Regex::new(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$").expect("gstin regex");
    if !shape.is_match(g) || konst!("gst_state_by_code").get(&g[..2]).is_none_or(|s| s.is_null()) {
        return false;
    }
    const CHARSET: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let b = g.as_bytes();
    let mut sum = 0usize;
    for (i, c) in b[..14].iter().enumerate() {
        let v = CHARSET.iter().position(|x| x == c).unwrap_or(0);
        let p = v * if i % 2 == 0 { 1 } else { 2 };
        sum += p / 36 + p % 36;
    }
    CHARSET[(36 - sum % 36) % 36] == b[14]
}

fn series_pattern_ok(v: &str) -> bool {
    let tokens: Vec<&str> = regex::Regex::new(r"\{[^}]*\}").expect("token regex").find_iter(v).map(|m| m.as_str()).collect();
    if tokens.iter().any(|t| *t != "{FY}" && *t != "{GST}") {
        return false;
    }
    let mut seen = tokens.clone();
    seen.sort_unstable();
    seen.dedup();
    if seen.len() != tokens.len() {
        return false;
    }
    v.replace("{FY}", "").replace("{GST}", "").bytes().all(|c| c.is_ascii_alphanumeric() || c == b'/' || c == b'-')
}

fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// A refine predicate from `tools/zod.ts` on the parsed value (missing paths are `undefined`,
/// kept as `None`).
fn eval(e: &Value, root: &Value) -> Result<Value, ZErr> {
    fn val(e: &Value, root: &Value) -> Result<Option<Value>, ZErr> {
        if let Some(p) = e.get("path").and_then(Value::as_array) {
            let mut cur = Some(root);
            for k in p {
                cur = cur.and_then(|c| c.get(k.as_str().unwrap_or("")));
            }
            return Ok(cur.cloned());
        }
        if let Some(l) = e.get("lit") {
            return Ok(Some(l.clone()));
        }
        let b = |x: bool| Ok(Some(Value::Bool(x)));
        match e.get("op").and_then(Value::as_str) {
            Some("not") => b(!val(&e["a"], root)?.as_ref().is_some_and(truthy)),
            Some("and") => {
                let a = val(&e["a"], root)?;
                if !a.as_ref().is_some_and(truthy) { Ok(a) } else { val(&e["b"], root) }
            }
            Some("or") => {
                let a = val(&e["a"], root)?;
                if a.as_ref().is_some_and(truthy) { Ok(a) } else { val(&e["b"], root) }
            }
            Some("test") => match val(&e["a"], root)? {
                Some(Value::String(s)) => {
                    let re = e["re"].as_str().unwrap_or("");
                    b(re_match(re, &s)?)
                }
                // RegExp.test stringifies anything else; not copied here.
                _ => Err(ZErr::Unsupported("regex test on a non-string".into())),
            },
            Some("cmp") => {
                let a = val(&e["a"], root)?;
                let c = val(&e["b"], root)?;
                let op = e["cmp"].as_str().unwrap_or("");
                let num = |x: &Option<Value>| x.as_ref().and_then(Value::as_f64);
                match op {
                    "===" | "!==" => {
                        let same = match (&a, &c) {
                            (Some(Value::Number(x)), Some(Value::Number(y))) => x.as_f64() == y.as_f64(),
                            (Some(x), Some(y)) if !x.is_object() && !x.is_array() => x == y,
                            (None, None) => true,
                            (Some(_), None) | (None, Some(_)) => false,
                            _ => return Err(ZErr::Unsupported("=== on objects".into())),
                        };
                        b(if op == "===" { same } else { !same })
                    }
                    _ => match (num(&a), num(&c)) {
                        (Some(x), Some(y)) => b(match op {
                            ">" => x > y,
                            ">=" => x >= y,
                            "<" => x < y,
                            _ => x <= y,
                        }),
                        _ => Err(ZErr::Unsupported("comparison of non-numbers".into())),
                    },
                }
            }
            _ => Err(ZErr::Unsupported("expression".into())),
        }
    }
    Ok(val(e, root)?.unwrap_or(Value::Null))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_trim_bounds_and_transforms() {
        let p = json!({"t":"obj","mode":"strip","keys":[
            ["a",{"t":"str","ops":["trim",{"min":1},{"max":5}]}],
            ["b",{"t":"def","inner":{"t":"num","int":"safeint","gt":1,"gtIncl":true,"lt":9,"ltIncl":true},"val":3}],
            ["c",{"t":"pipe","in":{"t":"def","inner":{"t":"arr","el":{"t":"enum","vals":["x","y"]},"min":1},"val":["x"]},"tx":{"t":"tx","hook":"keep_order","list":["y","x"]}}],
            ["e",{"t":"pre","inner":{"t":"obj","mode":"strip","keys":[["f",{"t":"def","inner":{"t":"bool"},"val":false}]]},"val":{}}]
        ]});
        let ok = safe_parse(&p, &json!({"a":"  hi ","b":4.0,"c":["x","y","x"],"zz":1})).ok().flatten();
        assert_eq!(ok, Some(json!({"a":"hi","b":4,"c":["y","x"],"e":{"f":false}})));
        assert!(matches!(safe_parse(&p, &json!({"a":"   "})), Ok(None)));
        assert!(matches!(safe_parse(&p, &json!({"a":"ok","b":10})), Ok(None)));
        assert!(matches!(safe_parse(&p, &json!({"a":"ok","c":[]})), Ok(None)));
        assert!(safe_parse(&json!({"t":"unsupported","why":"x"}), &json!(1)).is_err());
    }

    #[test]
    fn string_refine_regex_test() {
        let phone = json!({"t":"refine","inner":{"t":"str","ops":["trim",{"max":20}]},"expr":{"op":"or","a":{"op":"cmp","cmp":"===","a":{"path":[]},"b":{"lit":""}},"b":{"op":"test","re":"^\\+?[0-9 -]{8,16}$","a":{"path":[]}}}});
        assert_eq!(safe_parse(&phone, &json!(" +91 98765 43210 ")).ok().flatten(), Some(json!("+91 98765 43210")));
        assert_eq!(safe_parse(&phone, &json!("  ")).ok().flatten(), Some(json!("")));
        assert!(matches!(safe_parse(&phone, &json!("call me")), Ok(None)));
    }
    #[test]
    fn url_op() {
        let u = json!({"t":"str","ops":["trim","url",{"max":300}]});
        assert_eq!(safe_parse(&u, &json!("  https://cdn.example.com/a.png ")).ok().flatten(), Some(json!("https://cdn.example.com/a.png")));
        assert_eq!(safe_parse(&u, &json!("https://exa\nmple.com/x")).ok().flatten(), Some(json!("https://example.com/x")));
        assert_eq!(safe_parse(&u, &json!("mailto:a@b.c")).ok().flatten(), Some(json!("mailto:a@b.c")));
        assert!(matches!(safe_parse(&u, &json!("not a url")), Ok(None)));
        assert!(matches!(safe_parse(&u, &json!("/relative/path")), Ok(None)));
        assert!(safe_parse(&u, &json!("https://bücher.de")).is_err());
    }
    #[test]
    fn uuid_format() {
        // What tools/zod.ts now writes for z.uuid() (zod 4's own pattern).
        let u = json!({"t":"str","ops":[{"re":"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$"}]});
        assert!(safe_parse(&u, &json!("0f8fad5b-d9cb-469f-a165-70867728950e")).ok().flatten().is_some());
        assert!(safe_parse(&u, &json!("00000000-0000-0000-0000-000000000000")).ok().flatten().is_some());
        assert!(matches!(safe_parse(&u, &json!("not-a-uuid")), Ok(None)));
        assert!(matches!(safe_parse(&u, &json!("0f8fad5b-d9cb-069f-a165-70867728950e")), Ok(None)));
        assert!(matches!(safe_parse(&u, &json!("0f8fad5bd9cb469fa16570867728950e")), Ok(None)));
    }
    #[test]
    fn check_hooks() {
        let link = r"^(https?:\/\/|\/(?!\/))";
        assert!(super::re_match(link, "https://a.test/x").unwrap());
        assert!(super::re_match(link, "/collections/all").unwrap());
        assert!(super::re_match(link, "/").unwrap());
        assert!(!super::re_match(link, "//evil.test").unwrap());
        assert!(!super::re_match(link, "javascript:alert(1)").unwrap());
        assert!(super::check_hook("gstin", &json!("27AAPFU0939F1ZV")).unwrap());
        assert!(!super::check_hook("gstin", &json!("27AAPFU0939F1ZX")).unwrap());
        assert!(super::check_hook("gstin", &json!("")).unwrap());
        assert!(super::check_hook("phone", &json!("98765 43210")).unwrap());
        assert!(super::check_hook("phone", &json!("")).unwrap());
        assert!(super::check_hook("phone", &json!("+14155552671")).is_err());
        assert_eq!(super::indian_phone("+91 98765-43210").as_deref(), Some("+919876543210"));
        assert_eq!(super::indian_phone("09876543210").as_deref(), Some("+919876543210"));
        assert_eq!(super::indian_phone("919876543210").as_deref(), Some("+919876543210"));
        assert_eq!(super::indian_phone("12345"), None);
        assert!(super::check_hook("money_format", &json!("Rs. {{amount}}")).unwrap());
        assert!(super::check_hook("money_format", &json!("\u{20b9}{{ amount_no_decimals }}")).unwrap());
        assert!(!super::check_hook("money_format", &json!("Rs. amount")).unwrap());
        assert!(!super::check_hook("money_format", &json!("<b>{{amount}}</b>")).unwrap());
        assert!(super::check_hook("series_pattern", &json!("INV/{FY}/")).unwrap());
        assert!(!super::check_hook("series_pattern", &json!("INV/{FY}{FY}")).unwrap());
        assert!(!super::check_hook("series_pattern", &json!("INV {X}")).unwrap());
        let phone = json!({"t":"pipe","in":{"t":"str","ops":[]},"tx":{"t":"tx","hook":"phone_or_self"}});
        assert_eq!(super::safe_parse(&phone, &json!("+919876543210")).unwrap(), Some(json!("+919876543210")));
        assert!(super::safe_parse(&phone, &json!("+14155552671")).is_err());
    }

    #[test]
    fn filter_truthy_and_lenient_parsers() {
        let qs = json!({"t":"pipe","in":{"t":"arr","el":{"t":"str","ops":["trim"]}},"tx":{"t":"tx","hook":"filter_truthy"}});
        assert_eq!(parse(&qs, Some(&json!([" a ", "  ", "b"]))).ok().flatten(), Some(json!(["a", "b"])));
        let obj = json!({"t":"obj","mode":"strip","keys":[["a",{"t":"def","inner":{"t":"num","ops":[]},"val":1}],["b",{"t":"def","inner":{"t":"str","ops":[]},"val":"x"}]]});
        let fw = json!({"t":"fieldwise","schema":obj,"default":{"a":1,"b":"x"}});
        // One bad field keeps the default for it and the good field's value.
        assert_eq!(parse(&fw, Some(&json!({"a":"bad","b":"y","c":3}))).ok().flatten(), Some(json!({"a":1,"b":"y"})));
        assert_eq!(parse(&fw, None).ok().flatten(), Some(json!({"a":1,"b":"x"})));
        let od = json!({"t":"or_default","schema":obj,"default":{"z":[]}});
        assert_eq!(parse(&od, Some(&json!({"a":"bad"}))).ok().flatten(), Some(json!({"z":[]})));
        assert_eq!(parse(&od, Some(&json!({"a":5}))).ok().flatten(), Some(json!({"a":5,"b":"x"})));
    }
}
