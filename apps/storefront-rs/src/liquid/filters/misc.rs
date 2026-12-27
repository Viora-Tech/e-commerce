//! The rest of LiquidJS's filters: `default`, `raw`, `json`, `jsonify`, `inspect`,
//! `to_integer`, `base64_encode`, `base64_decode`, `sha256`, `hmac_sha256`.

use crate::liquid::engine::Engine;
use crate::liquid::filters::Args;
use crate::liquid::json::{stringify_json, JsonOpts};
use crate::liquid::value::*;
use base64::Engine as _;
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};

/// `json: 2` / `json: '\t'`: JavaScript's `space` argument.
pub fn json_indent(a: &Args) -> String {
    match a.js(0) {
        Value::Num(n) if n >= 1.0 => " ".repeat(n.min(10.0) as usize),
        Value::Str(s) => s.chars().take(10).collect(),
        _ => String::new(),
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Node's lenient base64 decode: unknown characters are skipped, padding optional.
pub fn base64_decode_lenient(s: &str) -> String {
    let clean: String = s
        .chars()
        .map(|c| match c {
            '-' => '+',
            '_' => '/',
            c => c,
        })
        .filter(|c| c.is_ascii_alphanumeric() || *c == '+' || *c == '/')
        .collect();
    let mut bytes = Vec::new();
    let mut buf: u32 = 0;
    let mut bits = 0;
    for c in clean.chars() {
        let v = match c {
            'A'..='Z' => c as u32 - 65,
            'a'..='z' => c as u32 - 71,
            '0'..='9' => c as u32 + 4,
            '+' => 62,
            _ => 63,
        };
        buf = (buf << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            bytes.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

pub fn register(e: &mut Engine) {
    e.register_filter("default", |_, v, a| {
        let value = to_value(&v);
        let fallback = a.js(0);
        match &value {
            Value::Array(x) => return Ok(if x.is_empty() { fallback } else { value.clone() }),
            Value::Str(x) => return Ok(if x.is_empty() { fallback } else { value.clone() }),
            Value::Bool(false) if a.named("allow_false").map_or(false, |x| crate::liquid::filters::array::js_truthy(&x)) => {
                return Ok(Value::Bool(false))
            }
            _ => {}
        }
        Ok(if is_falsy(&value) { fallback } else { value })
    });
    e.register_filter("raw", |_, v, _| Ok(v));
    let json = |_: &mut crate::liquid::context::Context, v: Value, a: &Args| {
        let opts = JsonOpts { indent: json_indent(a), unwrap_drops: false };
        Ok(stringify_json(&v, &opts).map_or(Value::Undefined, Value::from))
    };
    e.register_filter("json", json);
    e.register_filter("jsonify", json);
    e.register_filter("inspect", json);
    e.register_filter("to_integer", |_, v, _| Ok(Value::Num(js_number(&v))));
    e.register_filter("base64_encode", |_, v, _| {
        Ok(Value::from(base64::engine::general_purpose::STANDARD.encode(stringify(&v).as_bytes())))
    });
    e.register_filter("base64_decode", |_, v, _| Ok(Value::from(base64_decode_lenient(&stringify(&v)))));
    e.register_filter("sha256", |_, v, _| Ok(Value::from(hex(&Sha256::digest(stringify(&v).as_bytes())))));
    e.register_filter("hmac_sha256", |_, v, a| {
        let key = stringify(&a.js(0));
        let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes())
            .map_err(|_| crate::liquid::error::Error::render("hmac key"))?;
        mac.update(stringify(&v).as_bytes());
        Ok(Value::from(hex(&mac.finalize().into_bytes())))
    });
}
