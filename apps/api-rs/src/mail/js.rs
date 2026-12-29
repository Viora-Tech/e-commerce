//! JavaScript semantics over `serde_json::Value`, so the template code reads like the TS it copies.
//! `TemplateData` arrives as JSON; `null` and a missing key are both `undefined` here (the TS
//! templates treat them the same: `??`, `?.` and truthiness).
use serde_json::{Map, Value};

/// A possibly-missing JSON value, read the way JS reads `d.a?.b`.
#[derive(Clone, Copy)]
pub struct J<'a>(pub Option<&'a Value>);

pub fn j(v: &Value) -> J<'_> {
    J(Some(v))
}

impl<'a> J<'a> {
    /// `x?.key` (a null or missing value stays missing).
    pub fn k(self, key: &str) -> J<'a> {
        J(self.0.and_then(|v| v.as_object()).and_then(|o| o.get(key)).filter(|v| !v.is_null()))
    }
    /// `x?.[i]`.
    pub fn i(self, idx: usize) -> J<'a> {
        J(self.0.and_then(|v| v.as_array()).and_then(|a| a.get(idx)).filter(|v| !v.is_null()))
    }
    pub fn v(self) -> Option<&'a Value> {
        self.0.filter(|v| !v.is_null())
    }
    /// `== null`.
    pub fn nullish(self) -> bool {
        self.v().is_none()
    }
    pub fn some(self) -> bool {
        !self.nullish()
    }
    /// JS truthiness.
    pub fn truthy(self) -> bool {
        match self.v() {
            None => false,
            Some(Value::Bool(b)) => *b,
            Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
            Some(Value::String(s)) => !s.is_empty(),
            Some(_) => true,
        }
    }
    /// The string when it is one.
    pub fn s(self) -> Option<&'a str> {
        self.v().and_then(Value::as_str)
    }
    /// A truthy string (`x || …` on a string field).
    pub fn st(self) -> Option<&'a str> {
        self.s().filter(|s| !s.is_empty())
    }
    pub fn n(self) -> Option<f64> {
        self.v().and_then(Value::as_f64)
    }
    pub fn arr(self) -> &'a [Value] {
        self.v().and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
    }
    pub fn len(self) -> usize {
        self.arr().len()
    }
    pub fn is(self, s: &str) -> bool {
        self.s() == Some(s)
    }
    /// `${x}` in a template literal.
    pub fn t(self) -> String {
        match self.0 {
            None => "undefined".into(),
            Some(v) => tstr(v),
        }
    }
    /// `${x ?? alt}`.
    pub fn t_or(self, alt: &str) -> String {
        if self.nullish() {
            alt.to_string()
        } else {
            self.t()
        }
    }
    /// `${x || alt}`.
    pub fn t_or_falsy(self, alt: &str) -> String {
        if self.truthy() {
            self.t()
        } else {
            alt.to_string()
        }
    }
    /// The value, or `undefined` as JSON null (for building blocks).
    pub fn val(self) -> Value {
        self.v().cloned().unwrap_or(Value::Null)
    }
}

/// `String(v)` for a JSON value.
pub fn tstr(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => match n.as_f64() {
            Some(f) => num(f),
            None => n.to_string(),
        },
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { tstr(x) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// `String(n)` for a JS number.
pub fn num(f: f64) -> String {
    if f.is_nan() {
        return "NaN".into();
    }
    if f.is_infinite() {
        return if f > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if f == 0.0 {
        return "0".into();
    }
    if f.fract() == 0.0 && f.abs() < 1e21 {
        return format!("{}", f as i128);
    }
    let a = f.abs();
    if (1e-7..1e21).contains(&a) {
        return format!("{f}");
    }
    // Exponent form like JS ("1e-7", "1.5e+21").
    let s = format!("{f:e}");
    let (m, e) = s.split_once('e').unwrap_or((&s, "0"));
    let e: i32 = e.parse().unwrap_or(0);
    format!("{m}e{}{}", if e >= 0 { "+" } else { "-" }, e.abs())
}

/// UTF-16 length, as JS `.length`.
pub fn ulen(s: &str) -> usize {
    s.encode_utf16().count()
}

/// JS `s.slice(0, n)` in UTF-16 units (a cut surrogate becomes U+FFFD, as TextEncoder writes it).
pub fn uslice(s: &str, start: usize, end: usize) -> String {
    let u: Vec<u16> = s.encode_utf16().collect();
    let end = end.min(u.len());
    let start = start.min(end);
    String::from_utf16_lossy(&u[start..end])
}

/// JS `String.prototype.trim` (Unicode white space and line terminators).
pub fn trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

pub fn is_js_space(c: char) -> bool {
    matches!(c, '\u{9}' | '\u{a}' | '\u{b}' | '\u{c}' | '\u{d}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

/// `s.replace(/\s+/g, ' ')`.
pub fn squash_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_ws = false;
    for c in s.chars() {
        if is_js_space(c) {
            if !in_ws {
                out.push(' ');
            }
            in_ws = true;
        } else {
            out.push(c);
            in_ws = false;
        }
    }
    out
}

/// `s.split(/\n+/).filter(Boolean)`.
pub fn split_lines_nonempty(s: &str) -> Vec<String> {
    s.split('\n').filter(|p| !p.is_empty()).map(str::to_string).collect()
}

/// JSON object builder that leaves out `undefined` (None / null) fields, like a TS object literal
/// whose optional fields are undefined.
pub struct Obj(pub Map<String, Value>);

pub fn obj() -> Obj {
    Obj(Map::new())
}

impl Obj {
    pub fn set(mut self, k: &str, v: impl Into<Value>) -> Self {
        let v = v.into();
        if !v.is_null() {
            self.0.insert(k.into(), v);
        }
        self
    }
    /// Keeps a null (a TS field set to `null` on purpose; falsy all the same).
    pub fn raw(mut self, k: &str, v: Value) -> Self {
        self.0.insert(k.into(), v);
        self
    }
    pub fn opt<T: Into<Value>>(self, k: &str, v: Option<T>) -> Self {
        match v {
            Some(v) => self.set(k, v),
            None => self,
        }
    }
    pub fn b(self) -> Value {
        Value::Object(self.0)
    }
}

/// `{ ...a, ...b }` for two JSON objects.
pub fn spread(a: &Value, b: &Value) -> Value {
    let mut m = a.as_object().cloned().unwrap_or_default();
    if let Some(o) = b.as_object() {
        for (k, v) in o {
            m.insert(k.clone(), v.clone());
        }
    }
    Value::Object(m)
}

/// The blocks list without the missing ones (`present`).
pub fn present(blocks: Vec<Value>) -> Vec<Value> {
    blocks.into_iter().filter(|b| !b.is_null() && *b != Value::Bool(false)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn js_numbers() {
        assert_eq!(num(100.0 / 3.0), "33.333333333333336");
        assert_eq!(num(28.0 / 3.0 / 2.0 * 100.0), "466.6666666666667");
        assert_eq!(num(19.5), "19.5");
        assert_eq!(num(42.0), "42");
        assert_eq!(num(-0.0), "0");
    }

    #[test]
    fn reads_like_js() {
        let d = json!({ "a": { "b": "x", "n": 0, "e": "" }, "z": null });
        assert!(j(&d).k("a").k("b").truthy());
        assert!(!j(&d).k("a").k("n").truthy());
        assert!(j(&d).k("a").k("n").some());
        assert!(j(&d).k("z").nullish());
        assert_eq!(j(&d).k("q").t(), "undefined");
        assert_eq!(j(&d).k("a").k("e").t_or("y"), "");
        assert_eq!(j(&d).k("a").k("e").t_or_falsy("y"), "y");
        assert_eq!(uslice("ab😀c", 0, 3), "ab\u{fffd}");
        assert_eq!(squash_ws("a \n\t b"), "a b");
    }
}
