//! JSON read and written exactly as JS does (`JSON.parse`, `JSON.stringify`), so the export's
//! files are byte for byte the TS ones. What differs from serde_json:
//! - numbers are JS numbers: `1.50` is written `1.5`, `1.0` is `1`, big integers lose precision
//!   past 2^53 and `1e21` is `1e+21` (Number#toString); `-0` is `0`, an overflow is `null`;
//! - object keys keep JS property order: array-index keys ("0", "12") first in number order,
//!   then the rest in the order first seen; a repeated key keeps its first place, last value;
//! - strings are UTF-16, so a lone surrogate from a `\ud800` escape survives and is written
//!   back as `\ud800` (lowercase hex, as `JSON.stringify` writes control characters too).

use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
pub enum Js {
    Null,
    Bool(bool),
    Num(f64),
    Str(Vec<u16>),
    Arr(Vec<Js>),
    Obj(Obj),
}

/// A JS object's own properties.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Obj {
    entries: Vec<(Vec<u16>, Js)>,
    index: HashMap<Vec<u16>, usize>,
}

/// A canonical array index ("0" to "4294967294"): JS lists these keys first, in number order.
fn array_index(k: &[u16]) -> Option<u64> {
    if k.is_empty() || k.len() > 10 || (k.len() > 1 && k[0] == b'0' as u16) {
        return None;
    }
    let mut n: u64 = 0;
    for &c in k {
        if !(b'0' as u16..=b'9' as u16).contains(&c) {
            return None;
        }
        n = n * 10 + u64::from(c - b'0' as u16);
    }
    (n < 4_294_967_295).then_some(n)
}

impl Obj {
    pub fn new() -> Self {
        Self::default()
    }

    /// `CreateDataProperty`: a new key goes last, an existing one keeps its place.
    pub fn set(&mut self, k: Vec<u16>, v: Js) {
        if let Some(&i) = self.index.get(&k) {
            self.entries[i].1 = v;
        } else {
            self.index.insert(k.clone(), self.entries.len());
            self.entries.push((k, v));
        }
    }

    pub fn set_str(&mut self, k: &str, v: Js) {
        self.set(k.encode_utf16().collect(), v);
    }

    pub fn get(&self, k: &str) -> Option<&Js> {
        let k: Vec<u16> = k.encode_utf16().collect();
        self.index.get(&k).map(|&i| &self.entries[i].1)
    }

    /// `Object.entries` order: array indices ascending, then the other keys as inserted.
    pub fn into_entries(self) -> Vec<(Vec<u16>, Js)> {
        let (mut idx, rest): (Vec<_>, Vec<_>) = self.entries.into_iter().partition(|(k, _)| array_index(k).is_some());
        idx.sort_by_key(|(k, _)| array_index(k));
        idx.extend(rest);
        idx
    }

    fn ordered(&self) -> Vec<&(Vec<u16>, Js)> {
        let mut idx: Vec<_> = self.entries.iter().filter(|(k, _)| array_index(k).is_some()).collect();
        idx.sort_by_key(|(k, _)| array_index(k));
        idx.extend(self.entries.iter().filter(|(k, _)| array_index(k).is_none()));
        idx
    }
}

pub fn s(v: &str) -> Js {
    Js::Str(v.encode_utf16().collect())
}

// ---------------------------------------------------------------- parse

struct Parser<'a> {
    b: &'a [u8],
    i: usize,
}

/// `JSON.parse(text)`.
pub fn parse(text: &str) -> anyhow::Result<Js> {
    let mut p = Parser { b: text.as_bytes(), i: 0 };
    p.ws();
    let v = p.value(0)?;
    p.ws();
    if p.i != p.b.len() {
        anyhow::bail!("JSON: unexpected text at {}", p.i);
    }
    Ok(v)
}

impl Parser<'_> {
    fn ws(&mut self) {
        while self.i < self.b.len() && matches!(self.b[self.i], b' ' | b'\t' | b'\n' | b'\r') {
            self.i += 1;
        }
    }

    fn peek(&self) -> Option<u8> {
        self.b.get(self.i).copied()
    }

    fn lit(&mut self, word: &str, v: Js) -> anyhow::Result<Js> {
        if self.b[self.i..].starts_with(word.as_bytes()) {
            self.i += word.len();
            Ok(v)
        } else {
            anyhow::bail!("JSON: bad literal at {}", self.i)
        }
    }

    fn value(&mut self, depth: usize) -> anyhow::Result<Js> {
        if depth > 10_000 {
            anyhow::bail!("JSON: nested too deep");
        }
        match self.peek() {
            Some(b'{') => {
                self.i += 1;
                let mut o = Obj::new();
                self.ws();
                if self.peek() == Some(b'}') {
                    self.i += 1;
                    return Ok(Js::Obj(o));
                }
                loop {
                    self.ws();
                    if self.peek() != Some(b'"') {
                        anyhow::bail!("JSON: expected a key at {}", self.i);
                    }
                    let k = self.string()?;
                    self.ws();
                    if self.peek() != Some(b':') {
                        anyhow::bail!("JSON: expected ':' at {}", self.i);
                    }
                    self.i += 1;
                    self.ws();
                    let v = self.value(depth + 1)?;
                    o.set(k, v);
                    self.ws();
                    match self.peek() {
                        Some(b',') => self.i += 1,
                        Some(b'}') => {
                            self.i += 1;
                            return Ok(Js::Obj(o));
                        }
                        _ => anyhow::bail!("JSON: expected ',' or '}}' at {}", self.i),
                    }
                }
            }
            Some(b'[') => {
                self.i += 1;
                let mut a = Vec::new();
                self.ws();
                if self.peek() == Some(b']') {
                    self.i += 1;
                    return Ok(Js::Arr(a));
                }
                loop {
                    self.ws();
                    a.push(self.value(depth + 1)?);
                    self.ws();
                    match self.peek() {
                        Some(b',') => self.i += 1,
                        Some(b']') => {
                            self.i += 1;
                            return Ok(Js::Arr(a));
                        }
                        _ => anyhow::bail!("JSON: expected ',' or ']' at {}", self.i),
                    }
                }
            }
            Some(b'"') => Ok(Js::Str(self.string()?)),
            Some(b't') => self.lit("true", Js::Bool(true)),
            Some(b'f') => self.lit("false", Js::Bool(false)),
            Some(b'n') => self.lit("null", Js::Null),
            Some(b'-' | b'0'..=b'9') => self.number(),
            _ => anyhow::bail!("JSON: unexpected character at {}", self.i),
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.i;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.i += 1;
        }
        self.i - start
    }

    fn number(&mut self) -> anyhow::Result<Js> {
        let start = self.i;
        if self.peek() == Some(b'-') {
            self.i += 1;
        }
        match self.peek() {
            Some(b'0') => self.i += 1,
            Some(b'1'..=b'9') => {
                self.digits();
            }
            _ => anyhow::bail!("JSON: bad number at {start}"),
        }
        if self.peek() == Some(b'.') {
            self.i += 1;
            if self.digits() == 0 {
                anyhow::bail!("JSON: bad number at {start}");
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.i += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.i += 1;
            }
            if self.digits() == 0 {
                anyhow::bail!("JSON: bad number at {start}");
            }
        }
        // Rust's parse rounds to the nearest double like JS's StringToNumber; overflow is inf.
        let text = std::str::from_utf8(&self.b[start..self.i])?;
        Ok(Js::Num(text.parse::<f64>()?))
    }

    fn hex4(&mut self) -> anyhow::Result<u16> {
        let h = self.b.get(self.i..self.i + 4).ok_or_else(|| anyhow::anyhow!("JSON: bad escape"))?;
        let v = u16::from_str_radix(std::str::from_utf8(h)?, 16)?;
        if !h.iter().all(u8::is_ascii_hexdigit) {
            anyhow::bail!("JSON: bad escape");
        }
        self.i += 4;
        Ok(v)
    }

    fn string(&mut self) -> anyhow::Result<Vec<u16>> {
        self.i += 1; // opening quote
        let mut out = Vec::new();
        loop {
            let start = self.i;
            while let Some(c) = self.peek() {
                if c == b'"' || c == b'\\' || c < 0x20 {
                    break;
                }
                self.i += 1;
            }
            out.extend(std::str::from_utf8(&self.b[start..self.i])?.encode_utf16());
            match self.peek() {
                Some(b'"') => {
                    self.i += 1;
                    return Ok(out);
                }
                Some(b'\\') => {
                    self.i += 1;
                    let e = self.peek().ok_or_else(|| anyhow::anyhow!("JSON: bad escape"))?;
                    self.i += 1;
                    match e {
                        b'"' => out.push(0x22),
                        b'\\' => out.push(0x5c),
                        b'/' => out.push(0x2f),
                        b'b' => out.push(0x08),
                        b'f' => out.push(0x0c),
                        b'n' => out.push(0x0a),
                        b'r' => out.push(0x0d),
                        b't' => out.push(0x09),
                        b'u' => out.push(self.hex4()?),
                        _ => anyhow::bail!("JSON: bad escape at {}", self.i),
                    }
                }
                _ => anyhow::bail!("JSON: unterminated string at {start}"),
            }
        }
    }
}

// ---------------------------------------------------------------- stringify

/// `Number.prototype.toString()` (radix 10) of a finite, non-zero-or-zero number.
pub fn js_num(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x == 0.0 {
        return "0".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    // Rust's shortest round-trip digits, the same digits JS picks.
    let e = format!("{:e}", x.abs());
    let (mant, exp) = e.split_once('e').unwrap_or((&e, "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = exp + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let e = n - 1;
        let sign = if e >= 0 { '+' } else { '-' };
        if k == 1 {
            format!("{digits}e{sign}{}", e.abs())
        } else {
            format!("{}.{}e{sign}{}", &digits[..1], &digits[1..], e.abs())
        }
    };
    if x < 0.0 {
        format!("-{body}")
    } else {
        body
    }
}

/// `QuoteJSONString`.
fn quote(out: &mut String, s: &[u16]) {
    out.push('"');
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        match c {
            0x08 => out.push_str("\\b"),
            0x09 => out.push_str("\\t"),
            0x0a => out.push_str("\\n"),
            0x0c => out.push_str("\\f"),
            0x0d => out.push_str("\\r"),
            0x22 => out.push_str("\\\""),
            0x5c => out.push_str("\\\\"),
            c if c < 0x20 => out.push_str(&format!("\\u{c:04x}")),
            0xd800..=0xdbff if s.get(i + 1).is_some_and(|n| (0xdc00..=0xdfff).contains(n)) => {
                let cp = 0x10000 + ((u32::from(c) - 0xd800) << 10) + (u32::from(s[i + 1]) - 0xdc00);
                out.push(char::from_u32(cp).unwrap_or('\u{fffd}'));
                i += 1;
            }
            0xd800..=0xdfff => out.push_str(&format!("\\u{c:04x}")),
            c => out.push(char::from_u32(u32::from(c)).unwrap_or('\u{fffd}')),
        }
        i += 1;
    }
    out.push('"');
}

fn write(out: &mut String, v: &Js, indent: Option<&str>, depth: usize) {
    match v {
        Js::Null => out.push_str("null"),
        Js::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Js::Num(n) => out.push_str(&if n.is_finite() { js_num(*n) } else { "null".into() }),
        Js::Str(s) => quote(out, s),
        Js::Arr(a) => {
            if a.is_empty() {
                out.push_str("[]");
                return;
            }
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                newline(out, indent, depth + 1);
                write(out, x, indent, depth + 1);
            }
            newline(out, indent, depth);
            out.push(']');
        }
        Js::Obj(o) => {
            let entries = o.ordered();
            if entries.is_empty() {
                out.push_str("{}");
                return;
            }
            out.push('{');
            for (i, (k, x)) in entries.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                newline(out, indent, depth + 1);
                quote(out, k);
                out.push(':');
                if indent.is_some() {
                    out.push(' ');
                }
                write(out, x, indent, depth + 1);
            }
            newline(out, indent, depth);
            out.push('}');
        }
    }
}

fn newline(out: &mut String, indent: Option<&str>, depth: usize) {
    if let Some(ind) = indent {
        out.push('\n');
        for _ in 0..depth {
            out.push_str(ind);
        }
    }
}

/// `JSON.stringify(v)`.
pub fn stringify(v: &Js) -> String {
    let mut out = String::new();
    write(&mut out, v, None, 0);
    out
}

/// `JSON.stringify(v, null, 2)`.
pub fn stringify_pretty(v: &Js) -> String {
    let mut out = String::new();
    write(&mut out, v, Some("  "), 0);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rt(text: &str) -> String {
        stringify(&parse(text).unwrap())
    }

    #[test]
    fn numbers_as_js_writes_them() {
        let cases = [
            ("1.50", "1.5"),
            ("1.0", "1"),
            ("100", "100"),
            ("-0", "0"),
            ("0.000001", "0.000001"),
            ("0.0000001", "1e-7"),
            ("1e21", "1e+21"),
            ("123456789012345678901", "123456789012345680000"),
            ("9007199254740993", "9007199254740992"),
            ("1.5e300", "1.5e+300"),
            ("1e400", "null"),
            ("0.1", "0.1"),
            ("-12.340", "-12.34"),
            ("5e-324", "5e-324"),
            ("1.7976931348623157e308", "1.7976931348623157e+308"),
            ("123e-20", "1.23e-18"),
        ];
        for (input, want) in cases {
            assert_eq!(rt(input), want, "{input}");
        }
    }

    #[test]
    fn keys_in_js_order() {
        assert_eq!(rt(r#"{"b":1,"10":2,"a":3,"2":4,"01":5,"4294967295":6}"#), r#"{"2":4,"10":2,"b":1,"a":3,"01":5,"4294967295":6}"#);
        // A repeated key keeps its first place and its last value.
        assert_eq!(rt(r#"{"a":1,"b":2,"a":3}"#), r#"{"a":3,"b":2}"#);
    }

    #[test]
    fn strings_as_js_writes_them() {
        assert_eq!(rt(r#""a\/b\u0001\u001F\b\f\n\r\t\"\\""#), r#""a/b\u0001\u001f\b\f\n\r\t\"\\""#);
        assert_eq!(rt(r#""\ud83d\ude00 é ₹ \u2028""#), "\"😀 é ₹ \u{2028}\"");
        assert_eq!(rt(r#""\ud800x\uDC00""#), r#""\ud800x\udc00""#);
        assert_eq!(rt(r#""\u00e9""#), "\"é\"");
    }

    #[test]
    fn pretty_as_js_writes_it() {
        let v = parse(r#"{"a":[1,{"b":[]}],"c":{},"d":"x"}"#).unwrap();
        assert_eq!(stringify_pretty(&v), "{\n  \"a\": [\n    1,\n    {\n      \"b\": []\n    }\n  ],\n  \"c\": {},\n  \"d\": \"x\"\n}");
    }

    #[test]
    fn rejects_bad_json() {
        for bad in ["", "{", "[1,]", "01", "1.", "\"a\nb\"", "nul", "{\"a\" 1}", "1 2"] {
            assert!(parse(bad).is_err(), "{bad:?}");
        }
    }
}
