//! `FontDrop` (`drops.ts:525`): a theme font (`font_picker`), a Shopify font library handle like
//! `inter_n7` (family, `n`ormal/`i`talic/`o`blique, weight 1-9).

use crate::liquid::value::{Drop, Value};
use std::any::Any;
use std::sync::Arc;

#[derive(Clone, Debug, PartialEq)]
pub struct FontDrop {
    pub family: String,
    pub fallback_families: String,
    pub weight: f64,
    pub style: String,
    pub system: bool,
    pub handle: String,
}

/// `/^(.+)_([nio])(\d)$/` on a handle: (base, style letter, weight digit).
pub fn split_handle(handle: &str) -> Option<(&str, char, u32)> {
    let b = handle.as_bytes();
    let n = b.len();
    if n < 4 || b[n - 3] != b'_' || !matches!(b[n - 2], b'n' | b'i' | b'o') || !b[n - 1].is_ascii_digit() {
        return None;
    }
    let base = &handle[..n - 3];
    // `.+` does not match line terminators.
    if base.is_empty() || base.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
        return None;
    }
    Some((base, b[n - 2] as char, (b[n - 1] - b'0') as u32))
}

/// JavaScript `charAt(0).toUpperCase() + slice(1)` (on UTF-16 units; an astral first letter
/// has no case anyway).
fn capitalize(w: &str) -> String {
    let mut c = w.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

impl FontDrop {
    pub fn new(handle: &str) -> Self {
        let m = split_handle(handle);
        let name = m.map_or(handle, |x| x.0);
        let system = name.starts_with("system") || name == "sans-serif" || name == "serif";
        let family = if system {
            "-apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif".to_string()
        } else {
            name.split('_').map(capitalize).collect::<Vec<_>>().join(" ")
        };
        let fallback_families = if name.contains("serif") && !name.contains("sans") { "serif" } else { "sans-serif" };
        FontDrop {
            family,
            fallback_families: fallback_families.into(),
            weight: m.map_or(4, |x| x.2) as f64 * 100.0,
            style: match m.map(|x| x.1) {
                Some('i') => "italic",
                Some('o') => "oblique",
                _ => "normal",
            }
            .into(),
            system,
            handle: handle.to_string(),
        }
    }

    pub fn value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

const FONT_KEYS: [&str; 7] = ["family", "fallback_families", "weight", "style", "variants", "system", "handle"];

impl Drop for FontDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "family" => Value::from(self.family.as_str()),
            "fallback_families" => Value::from(self.fallback_families.as_str()),
            "weight" => Value::Num(self.weight),
            "style" => Value::from(self.style.as_str()),
            "variants" => Value::from(Vec::new()),
            "system" | "system?" => Value::Bool(self.system),
            "handle" => Value::from(self.handle.as_str()),
            _ => Value::Undefined,
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.handle.as_str()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        FONT_KEYS.iter().map(|k| Arc::from(*k)).collect()
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// The `FontDrop` behind a value, when it is one.
pub fn as_font(v: &Value) -> Option<&FontDrop> {
    match v {
        Value::Drop(d) => d.as_any().downcast_ref::<FontDrop>(),
        _ => None,
    }
}
