//! Copy of apps/storefront-rs/src/actions/zodish.rs (keep the two in step; numbers in
//! `stringify` use Rust formatting here, api-rs only parses).
#![allow(dead_code)]
//! Just enough of zod v4 to read stored JSON settings the way TS does: the same checks (a
//! failing field fails the whole parse), the same defaults, unknown keys stripped, strings
//! trimmed, and the output in the order zod builds it (schema order for objects, the input's
//! JS key order for records). The output is a `J`, an ordered JSON value whose `stringify`
//! is `JSON.stringify`, so a hash of it (the Delivery options config `version`) matches TS.
//!
//! Key order of stored jsonb: Postgres keeps object keys shortest first, then bytewise; JS then
//! puts array-index keys ("0", "12") first in ascending order (`js_keys`). serde_json here sorts
//! keys bytewise, so the order is rebuilt from that rule, not from the parsed map.
use serde_json::{Map, Value};

/// An ordered JSON value, as a JS object holds it.
#[derive(Clone, Debug, PartialEq)]
pub enum J {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<J>),
    Obj(Vec<(String, J)>),
}

/// A canonical array index ("0", "7", not "07"), which JS objects list first, ascending.
fn index_key(k: &str) -> Option<u32> {
    if k.is_empty() || k.len() > 10 || (k.len() > 1 && k.starts_with('0')) || !k.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    k.parse::<u64>().ok().filter(|n| *n < u32::MAX as u64).map(|n| n as u32)
}

/// The keys of a stored jsonb object in the order `JSON.parse` of Postgres' text gives them.
pub fn js_keys(m: &Map<String, Value>) -> Vec<&String> {
    let mut keys: Vec<&String> = m.keys().collect();
    keys.sort_by(|a, b| match (index_key(a), index_key(b)) {
        (Some(x), Some(y)) => x.cmp(&y),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => a.len().cmp(&b.len()).then_with(|| a.as_bytes().cmp(b.as_bytes())),
    });
    keys
}

impl J {
    pub fn obj() -> J {
        J::Obj(vec![])
    }
    /// `o[k] = v` on a JS object: an existing key keeps its place, a new index key goes in
    /// ascending order before the other keys.
    pub fn set(&mut self, k: &str, v: J) {
        let J::Obj(entries) = self else { return };
        if let Some(e) = entries.iter_mut().find(|(x, _)| x == k) {
            e.1 = v;
            return;
        }
        match index_key(k) {
            Some(n) => {
                let at = entries.iter().position(|(x, _)| index_key(x).is_none_or(|m| m > n)).unwrap_or(entries.len());
                entries.insert(at, (k.to_string(), v));
            }
            None => entries.push((k.to_string(), v)),
        }
    }
    pub fn get(&self, k: &str) -> Option<&J> {
        match self {
            J::Obj(e) => e.iter().find(|(x, _)| x == k).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn as_f64(&self) -> Option<f64> {
        match self {
            J::Num(n) => Some(*n),
            _ => None,
        }
    }
    pub fn as_str(&self) -> Option<&str> {
        match self {
            J::Str(s) => Some(s),
            _ => None,
        }
    }
    /// A stored value as JS reads it (key order rebuilt, see the module note).
    pub fn from_value(v: &Value) -> J {
        match v {
            Value::Null => J::Null,
            Value::Bool(b) => J::Bool(*b),
            Value::Number(n) => J::Num(n.as_f64().unwrap_or(0.0)),
            Value::String(s) => J::Str(s.clone()),
            Value::Array(a) => J::Arr(a.iter().map(J::from_value).collect()),
            Value::Object(m) => J::Obj(js_keys(m).into_iter().map(|k| (k.clone(), J::from_value(&m[k]))).collect()),
        }
    }
    /// To serde (key order is lost; for code that reads fields by name).
    pub fn to_value(&self) -> Value {
        match self {
            J::Null => Value::Null,
            J::Bool(b) => Value::Bool(*b),
            J::Num(n) => num_value(*n),
            J::Str(s) => Value::String(s.clone()),
            J::Arr(a) => Value::Array(a.iter().map(J::to_value).collect()),
            J::Obj(e) => Value::Object(e.iter().map(|(k, v)| (k.clone(), v.to_value())).collect()),
        }
    }
    /// `JSON.stringify`.
    pub fn stringify(&self) -> String {
        let mut out = String::new();
        self.write(&mut out);
        out
    }
    fn write(&self, out: &mut String) {
        match self {
            J::Null => out.push_str("null"),
            J::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            J::Num(n) => out.push_str(&if n.is_finite() { format!("{n}") } else { "null".into() }),
            J::Str(s) => out.push_str(&serde_json::to_string(s).unwrap_or_default()),
            J::Arr(a) => {
                out.push('[');
                for (i, v) in a.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    v.write(out);
                }
                out.push(']');
            }
            J::Obj(e) => {
                out.push('{');
                for (i, (k, v)) in e.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push_str(&serde_json::to_string(k).unwrap_or_default());
                    out.push(':');
                    v.write(out);
                }
                out.push('}');
            }
        }
    }
}

/// A whole number as a JSON integer (so `3` prints `3`), else a float.
pub fn num_value(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9.007_199_254_740_992e15 {
        Value::from(n as i64)
    } else {
        serde_json::Number::from_f64(n).map_or(Value::Null, Value::Number)
    }
}

/// JS `String.prototype.trim`: WhiteSpace and LineTerminator (not U+0085, which Rust counts).
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c != '\u{85}' && (c.is_whitespace() || c == '\u{feff}'))
}

/// zod 4.6's string length (`util.codePointLength`, used by `.min`/`.max`/`.length`): code
/// points, not UTF-16 units, so "😀" is 1 here as in zod (JS `.length` would say 2). A Rust
/// `str` holds no lone surrogates, so `chars` is exactly zod's count.
fn zod_len(s: &str) -> usize {
    s.chars().count()
}

/// A zod schema, the parts these settings use.
pub enum Z {
    /// `z.string()` with `.trim()`, `.toUpperCase()`, `.min()`, `.max()` (code points, as zod 4.6) and a
    /// test (regex / refine) on the result.
    Str { trim: bool, upper: bool, min: usize, max: usize, test: Option<fn(&str) -> bool> },
    /// `z.number()` with `.int()`, `.min()`, `.max()`.
    Num { int: bool, min: f64, max: f64 },
    Bool,
    Enum(&'static [&'static str]),
    Literal(&'static str),
    /// `z.object(shape)` (unknown keys stripped), with `.refine` on the output.
    Obj(Vec<(&'static str, Z)>, Option<fn(&J) -> bool>),
    Arr(Box<Z>, usize, usize),
    /// `z.record(keySchema, valueSchema)` over any string keys.
    Rec(Box<Z>, Box<Z>),
    /// `z.partialRecord(z.enum(keys), value)`: keys outside the enum fail.
    PRec(&'static [&'static str], Box<Z>),
    Default(Box<Z>, fn() -> J),
    Opt(Box<Z>),
    Nullable(Box<Z>),
    Nullish(Box<Z>),
    /// `z.discriminatedUnion(key, options)`, each option's literal first.
    DUnion(&'static str, Vec<(&'static str, Z)>),
    /// `z.union([...])`: the first option that parses.
    Union(Vec<Z>),
    Unknown,
}

pub type Out = Result<Option<J>, ()>;

impl Z {
    pub fn str(min: usize, max: usize) -> Z {
        Z::Str { trim: false, upper: false, min, max, test: None }
    }
    pub fn trimmed(min: usize, max: usize) -> Z {
        Z::Str { trim: true, upper: false, min, max, test: None }
    }
    pub fn int(min: f64, max: f64) -> Z {
        Z::Num { int: true, min, max }
    }
    pub fn num(min: f64, max: f64) -> Z {
        Z::Num { int: false, min, max }
    }
    pub fn obj(shape: Vec<(&'static str, Z)>) -> Z {
        Z::Obj(shape, None)
    }
    pub fn arr(item: Z, min: usize, max: usize) -> Z {
        Z::Arr(Box::new(item), min, max)
    }
    pub fn def(self, d: fn() -> J) -> Z {
        Z::Default(Box::new(self), d)
    }
    pub fn opt(self) -> Z {
        Z::Opt(Box::new(self))
    }
    pub fn nullable(self) -> Z {
        Z::Nullable(Box::new(self))
    }
    pub fn nullish(self) -> Z {
        Z::Nullish(Box::new(self))
    }

    /// `safeParse`: Ok(Some(out)), Ok(None) for an accepted `undefined`, Err on any issue.
    pub fn parse(&self, input: Option<&J>) -> Out {
        match self {
            Z::Default(inner, d) => match input {
                None => Ok(Some(d())),
                Some(_) => inner.parse(input),
            },
            Z::Opt(inner) => match input {
                None => Ok(None),
                Some(_) => inner.parse(input),
            },
            Z::Nullable(inner) => match input {
                Some(J::Null) => Ok(Some(J::Null)),
                _ => inner.parse(input),
            },
            Z::Nullish(inner) => match input {
                None => Ok(None),
                Some(J::Null) => Ok(Some(J::Null)),
                _ => inner.parse(input),
            },
            Z::Unknown => Ok(input.cloned()),
            _ => {
                let Some(v) = input else { return Err(()) };
                self.parse_value(v).map(Some)
            }
        }
    }

    fn parse_value(&self, v: &J) -> Result<J, ()> {
        match self {
            Z::Str { trim, upper, min, max, test } => {
                let J::Str(s) = v else { return Err(()) };
                let mut s = if *trim { js_trim(s).to_string() } else { s.clone() };
                if *upper {
                    s = s.to_uppercase();
                }
                let n = zod_len(&s);
                if n < *min || n > *max || test.is_some_and(|t| !t(&s)) {
                    return Err(());
                }
                Ok(J::Str(s))
            }
            Z::Num { int, min, max } => {
                let J::Num(n) = v else { return Err(()) };
                if !n.is_finite() || (*int && (n.fract() != 0.0 || n.abs() > 9_007_199_254_740_991.0)) || n < min || n > max {
                    return Err(());
                }
                Ok(J::Num(*n))
            }
            Z::Bool => match v {
                J::Bool(_) => Ok(v.clone()),
                _ => Err(()),
            },
            Z::Enum(values) => match v {
                J::Str(s) if values.contains(&s.as_str()) => Ok(v.clone()),
                _ => Err(()),
            },
            Z::Literal(l) => match v {
                J::Str(s) if s == l => Ok(v.clone()),
                _ => Err(()),
            },
            Z::Obj(shape, refine) => {
                let J::Obj(_) = v else { return Err(()) };
                let mut out = J::obj();
                // zod reports every issue; one is enough to fail.
                let mut bad = false;
                for (k, z) in shape {
                    match z.parse(v.get(k)) {
                        Ok(Some(x)) => out.set(k, x),
                        Ok(None) => {}
                        Err(()) => bad = true,
                    }
                }
                if bad || refine.is_some_and(|r| !r(&out)) {
                    return Err(());
                }
                Ok(out)
            }
            Z::Arr(item, min, max) => {
                let J::Arr(a) = v else { return Err(()) };
                if a.len() < *min || a.len() > *max {
                    return Err(());
                }
                // An array item zod reads as `undefined` stays undefined (JSON writes null).
                a.iter().map(|x| item.parse(Some(x)).map(|o| o.unwrap_or(J::Null))).collect::<Result<Vec<_>, _>>().map(J::Arr)
            }
            Z::Rec(key, val) => {
                let J::Obj(entries) = v else { return Err(()) };
                let mut out = J::obj();
                for (k, x) in entries {
                    if k == "__proto__" {
                        continue;
                    }
                    let Ok(Some(J::Str(nk))) = key.parse(Some(&J::Str(k.clone()))) else { return Err(()) };
                    if nk == "__proto__" {
                        continue;
                    }
                    match val.parse(Some(x))? {
                        Some(y) => out.set(&nk, y),
                        None => out.set(&nk, J::Null),
                    }
                }
                Ok(out)
            }
            Z::PRec(keys, val) => {
                let J::Obj(entries) = v else { return Err(()) };
                let mut out = J::obj();
                for (k, x) in entries {
                    if k == "__proto__" {
                        continue;
                    }
                    if !keys.contains(&k.as_str()) {
                        return Err(());
                    }
                    match val.parse(Some(x))? {
                        Some(y) => out.set(k, y),
                        None => out.set(k, J::Null),
                    }
                }
                Ok(out)
            }
            Z::DUnion(key, options) => {
                let J::Obj(_) = v else { return Err(()) };
                let tag = v.get(key).and_then(J::as_str).ok_or(())?;
                let (_, z) = options.iter().find(|(t, _)| *t == tag).ok_or(())?;
                z.parse_value(v)
            }
            Z::Union(options) => options.iter().find_map(|z| z.parse(Some(v)).ok().flatten()).ok_or(()),
            Z::Default(..) | Z::Opt(_) | Z::Nullable(_) | Z::Nullish(_) | Z::Unknown => self.parse(Some(v)).map(|o| o.unwrap_or(J::Null)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_like_js() {
        let v: Value = serde_json::from_str(r#"{"bb":1,"a":2,"10":3,"2":4,"ccc":5,"02":6}"#).unwrap();
        assert_eq!(J::from_value(&v).stringify(), r#"{"2":4,"10":3,"a":2,"02":6,"bb":1,"ccc":5}"#);
    }

    #[test]
    fn object_defaults_and_strip() {
        let z = Z::obj(vec![
            ("name", Z::trimmed(1, 5)),
            ("speed", Z::Enum(&["a", "b"]).def(|| J::Str("a".into()))),
            ("max", Z::int(1.0, 20.0).nullable().def(|| J::Null)),
            ("note", Z::str(0, 9).nullish()),
        ]);
        let v: Value = serde_json::from_str(r#"{"zz":1,"name":"  hi ","note":null}"#).unwrap();
        let out = z.parse(Some(&J::from_value(&v))).unwrap().unwrap();
        assert_eq!(out.stringify(), r#"{"name":"hi","speed":"a","max":null,"note":null}"#);
        let bad: Value = serde_json::from_str(r#"{"name":"   "}"#).unwrap();
        assert!(z.parse(Some(&J::from_value(&bad))).is_err());
    }

    #[test]
    fn string_length_in_code_points_like_zod() {
        // zod 4.6 `z.string().min(2).max(2)`: "😀" is 1 code point (2 UTF-16 units).
        let z = Z::str(2, 2);
        let s = |v: &str| z.parse(Some(&J::Str(v.into())));
        assert!(s("😀😀").is_ok());
        assert!(s("a😀").is_ok());
        assert!(s("😀").is_err());
        assert!(s("😀😀😀").is_err());
    }
}
