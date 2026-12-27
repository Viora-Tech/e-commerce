//! `ColorDrop` and `ColorSchemeDrop` (`drops.ts:475`, `:511`): a theme colour setting prints as
//! its hex and reads like Shopify's colour object; a colour scheme prints its id.

use crate::liquid::value::{js_space, Drop, Value};
use std::any::Any;
use std::sync::Arc;

#[derive(Clone, Debug)]
pub struct ColorDrop {
    pub hex: String,
    pub red: u8,
    pub green: u8,
    pub blue: u8,
    pub alpha: f64,
}

impl ColorDrop {
    /// `new ColorDrop(value)`: `#rgb`, `#rrggbb`, each with optional `aa` alpha (the `#` too
    /// is optional); anything else is black. The hex keeps the input's letter case.
    pub fn new(value: &str) -> Self {
        let t = value.trim_matches(js_space);
        let body = t.strip_prefix('#').unwrap_or(t);
        let ok = body.bytes().all(|b| b.is_ascii_hexdigit()) && matches!(body.len(), 3 | 5 | 6 | 8);
        let (hex6, alpha) = if !ok {
            ("000000".to_string(), None)
        } else {
            let (main, a) = if body.len() <= 5 { body.split_at(3) } else { body.split_at(6) };
            let hex6 = if main.len() == 3 { main.chars().flat_map(|c| [c, c]).collect() } else { main.to_string() };
            (hex6, if a.is_empty() { None } else { Some(a) })
        };
        let byte = |i: usize| u8::from_str_radix(&hex6[i..i + 2], 16).unwrap_or(0);
        ColorDrop {
            red: byte(0),
            green: byte(2),
            blue: byte(4),
            alpha: alpha.map_or(1.0, |a| u8::from_str_radix(a, 16).unwrap_or(0) as f64 / 255.0),
            hex: format!("#{hex6}"),
        }
    }

    pub fn value(self) -> Value {
        Value::Drop(Arc::new(self))
    }

    /// `rgb`: `"r g b"` (CSS colour level 4 without commas).
    pub fn rgb(&self) -> String {
        format!("{} {} {}", self.red, self.green, self.blue)
    }

    pub fn rgba(&self) -> String {
        format!("{} {} {} / {}", self.red, self.green, self.blue, crate::liquid::value::num_to_string(self.alpha))
    }
}

const COLOR_KEYS: [&str; 7] = ["hex", "red", "green", "blue", "alpha", "rgb", "rgba"];

impl Drop for ColorDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "hex" => Value::from(self.hex.as_str()),
            "red" => Value::Num(self.red as f64),
            "green" => Value::Num(self.green as f64),
            "blue" => Value::Num(self.blue as f64),
            "alpha" => Value::Num(self.alpha),
            "rgb" => Value::from(self.rgb()),
            "rgba" => Value::from(self.rgba()),
            _ => Value::Undefined,
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.hex.as_str()))
    }
    fn to_js_string(&self) -> Option<String> {
        Some(self.hex.clone())
    }
    fn keys(&self) -> Vec<Arc<str>> {
        COLOR_KEYS.iter().map(|k| Arc::from(*k)).collect()
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// A colour scheme (`color_scheme` setting): its id prints, its settings read as colours.
#[derive(Clone, Debug)]
pub struct ColorSchemeDrop {
    pub id: String,
    pub settings: Value,
}

impl ColorSchemeDrop {
    pub fn new(id: impl Into<String>, settings: Value) -> Self {
        ColorSchemeDrop { id: id.into(), settings }
    }
    pub fn value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

impl Drop for ColorSchemeDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "id" => Value::from(self.id.as_str()),
            "settings" => self.settings.clone(),
            _ => Value::Undefined,
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.id.as_str()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        vec![Arc::from("id"), Arc::from("settings")]
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// The `ColorDrop` behind a value, when it is one.
pub fn as_color(v: &Value) -> Option<&ColorDrop> {
    match v {
        Value::Drop(d) => d.as_any().downcast_ref::<ColorDrop>(),
        _ => None,
    }
}
