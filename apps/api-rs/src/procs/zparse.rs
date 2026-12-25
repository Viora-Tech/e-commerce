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

/// `safeParse(raw)` with a fallback of `safeParse(fallback)` (TS: `r.success ? r.data : DEFAULT`
/// where `DEFAULT = Schema.parse(fallback)`).
pub fn parse_or(prog: &Value, raw: &Value, fallback: &Value) -> Result<Value, String> {
    match safe_parse(prog, raw)? {
        Some(v) => Ok(v),
        None => safe_parse(prog, fallback)?.ok_or_else(|| "default does not parse".to_string()),
    }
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
                            let r = regex::Regex::new(re).map_err(|_| ZErr::Unsupported(format!("regex {re}")))?;
                            if !r.is_match(&cur) {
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
                _ => Err(ZErr::Unsupported(tx.get("why").and_then(Value::as_str).unwrap_or("transform").to_string())),
            }
        }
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
                    let r = regex::Regex::new(re).map_err(|_| ZErr::Unsupported(format!("regex {re}")))?;
                    b(r.is_match(&s))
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
