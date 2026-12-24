//! JavaScript `JSON.stringify` for template values (the `json`/`jsonify` filters), and reading
//! JSON into values with document key order (the parity runner's contexts).

use super::value::*;
use serde::de::{Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};
use std::fmt;
use std::fmt::Write;
use std::sync::Arc;

#[derive(Default, Clone)]
pub struct JsonOpts {
    /// Indent per level (`json: 2`), empty for compact output.
    pub indent: String,
    /// Koomerce's `json`: a drop whose `valueOf()` is a plain value prints that value.
    pub unwrap_drops: bool,
}

/// `JSON.stringify(v)`; `None` when JavaScript returns `undefined`.
pub fn stringify_json(v: &Value, opts: &JsonOpts) -> Option<String> {
    let mut out = String::new();
    let mut seen = std::collections::HashMap::new();
    if write_value(&mut out, v, opts, 0, &mut seen) {
        Some(out)
    } else {
        None
    }
}

pub fn quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn newline(out: &mut String, opts: &JsonOpts, depth: usize) {
    if !opts.indent.is_empty() {
        out.push('\n');
        for _ in 0..depth {
            out.push_str(&opts.indent);
        }
    }
}

/// Writes `v`; false when it is `undefined` (skipped in objects, `null` in arrays).
/// `seen`: with `unwrap_drops` (Koomerce's `json`), objects already printed, by address: TS skips
/// a repeated object (`undefined`: left out of an object, `null` in a list).
fn write_value(out: &mut String, v: &Value, opts: &JsonOpts, depth: usize, seen: &mut std::collections::HashMap<usize, Value>) -> bool {
    let v = match v {
        // TS `json` unwraps every drop but an image (`filters.ts` `json`): an image prints as its fields.
        Value::Drop(d) if opts.unwrap_drops && !d.as_any().is::<super::drops::image::ImageDrop>() => match d.value_of() {
            Some(p) if !p.is_object_like() && !matches!(p, Value::Null) => p,
            _ => v.clone(),
        },
        Value::Lit(Literal::Empty | Literal::Blank) if opts.unwrap_drops => Value::from(""),
        _ => v.clone(),
    };
    if opts.unwrap_drops {
        let addr = match &v {
            Value::Array(a) => Some(Arc::as_ptr(a) as *const u8 as usize),
            Value::Object(o) => Some(Arc::as_ptr(o) as *const u8 as usize),
            Value::Drop(d) => Some(Arc::as_ptr(d) as *const u8 as usize),
            _ => None,
        };
        if let Some(a) = addr {
            // The value is kept until the end, so a short-lived object's address is not reused.
            if seen.insert(a, v.clone()).is_some() {
                return false;
            }
        }
    }
    match &v {
        Value::Undefined => return false,
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Num(n) => {
            if n.is_finite() {
                out.push_str(&num_to_string(*n))
            } else {
                out.push_str("null")
            }
        }
        Value::Str(s) => out.push_str(&quote(s)),
        Value::Array(a) => {
            if a.is_empty() {
                out.push_str("[]");
                return true;
            }
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                newline(out, opts, depth + 1);
                if !write_value(out, x, opts, depth + 1, seen) {
                    out.push_str("null");
                }
            }
            newline(out, opts, depth);
            out.push(']');
        }
        Value::Object(o) => {
            let entries: Vec<(Arc<str>, Value)> = o.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
            write_object(out, &entries, opts, depth, seen);
        }
        Value::Lit(_) => out.push_str("{}"),
        Value::Drop(d) => {
            let entries: Vec<(Arc<str>, Value)> = d.keys().into_iter().map(|k| {
                let v = d.get(&k);
                (k, v)
            }).collect();
            write_object(out, &entries, opts, depth, seen);
        }
    }
    true
}

fn write_object(out: &mut String, entries: &[(Arc<str>, Value)], opts: &JsonOpts, depth: usize, seen: &mut std::collections::HashMap<usize, Value>) {
    let mut first = true;
    out.push('{');
    for (k, x) in entries {
        let mut item = String::new();
        if !write_value(&mut item, x, opts, depth + 1, seen) {
            continue;
        }
        if !first {
            out.push(',');
        }
        first = false;
        newline(out, opts, depth + 1);
        out.push_str(&quote(k));
        out.push(':');
        if !opts.indent.is_empty() {
            out.push(' ');
        }
        out.push_str(&item);
    }
    if !first {
        newline(out, opts, depth);
    }
    out.push('}');
}

/// Reading JSON keeps the document's key order (then JavaScript's integer-keys-first rule).
impl<'de> Deserialize<'de> for Value {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Value;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("JSON")
            }
            fn visit_unit<E>(self) -> Result<Value, E> {
                Ok(Value::Null)
            }
            fn visit_none<E>(self) -> Result<Value, E> {
                Ok(Value::Null)
            }
            fn visit_bool<E>(self, b: bool) -> Result<Value, E> {
                Ok(Value::Bool(b))
            }
            fn visit_i64<E>(self, n: i64) -> Result<Value, E> {
                Ok(Value::Num(n as f64))
            }
            fn visit_u64<E>(self, n: u64) -> Result<Value, E> {
                Ok(Value::Num(n as f64))
            }
            fn visit_f64<E>(self, n: f64) -> Result<Value, E> {
                Ok(Value::Num(n))
            }
            fn visit_str<E>(self, s: &str) -> Result<Value, E> {
                Ok(Value::from(s))
            }
            fn visit_string<E>(self, s: String) -> Result<Value, E> {
                Ok(Value::from(s))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Value, A::Error> {
                let mut v = Vec::new();
                while let Some(x) = seq.next_element::<Value>()? {
                    v.push(x);
                }
                Ok(Value::from(v))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Value, A::Error> {
                let mut o = Obj::new();
                while let Some((k, v)) = map.next_entry::<String, Value>()? {
                    o.insert(k, v);
                }
                Ok(Value::from(o))
            }
        }
        d.deserialize_any(V)
    }
}

pub fn parse_json(s: &str) -> Result<Value, serde_json::Error> {
    serde_json::from_str::<Value>(s)
}
