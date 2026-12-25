//! Reads a procedure's input the way its Zod schema does (trim, max, enums, defaults). Anything
//! the schema would refuse is a fallback, so TS answers with its own exact validation error.
use super::{bad_input, R};
use serde_json::Value;

pub struct In(Value);

fn is_uuid(s: &str) -> bool {
    // z.uuid(): RFC 4122 shape with version 1-8 (and the nil / max uuids).
    let re = regex::Regex::new(
        r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$",
    )
    .expect("uuid regex");
    re.is_match(s)
}

/// JS `String.prototype.trim` whitespace (close enough: Unicode White_Space + BOM).
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

impl In {
    pub fn new(v: Value) -> In {
        In(v)
    }

    /// The input as sent (what `recordChange` scrubs and stores).
    pub fn raw(&self) -> &Value {
        &self.0
    }

    /// An object input (Zod `z.object`): undefined/null input is refused unless every key is
    /// optional, which the caller says with `allow_empty`.
    pub fn object(&self, allow_empty: bool) -> R<()> {
        match &self.0 {
            Value::Object(_) => Ok(()),
            Value::Null if allow_empty => Ok(()),
            _ => Err(bad_input("not an object")),
        }
    }

    fn get(&self, k: &str) -> Option<&Value> {
        match self.0.get(k) {
            None | Some(Value::Null) => None,
            Some(v) => Some(v),
        }
    }

    /// A key present as JSON null is a Zod error for `.optional()` fields.
    fn null_present(&self, k: &str) -> bool {
        matches!(self.0.get(k), Some(Value::Null))
    }

    pub fn uuid(&self, k: &str) -> R<String> {
        self.opt_uuid(k)?.ok_or_else(|| bad_input(k))
    }

    pub fn opt_uuid(&self, k: &str) -> R<Option<String>> {
        if self.null_present(k) {
            return Err(bad_input(k));
        }
        match self.get(k) {
            None => Ok(None),
            Some(Value::String(s)) if is_uuid(s) => Ok(Some(s.clone())),
            _ => Err(bad_input(k)),
        }
    }

    /// `z.string().trim().min(min).max(max).optional()`; length in UTF-16 units like JS.
    pub fn opt_str(&self, k: &str, min: usize, max: usize) -> R<Option<String>> {
        if self.null_present(k) {
            return Err(bad_input(k));
        }
        match self.get(k) {
            None => Ok(None),
            Some(Value::String(s)) => {
                let t = js_trim(s);
                let n = t.encode_utf16().count();
                if n < min || n > max {
                    return Err(bad_input(k));
                }
                Ok(Some(t.to_string()))
            }
            _ => Err(bad_input(k)),
        }
    }

    /// `z.string().max(max).optional()` with no trim.
    pub fn opt_raw_str(&self, k: &str, max: usize) -> R<Option<String>> {
        if self.null_present(k) {
            return Err(bad_input(k));
        }
        match self.get(k) {
            None => Ok(None),
            Some(Value::String(s)) if s.encode_utf16().count() <= max => Ok(Some(s.clone())),
            _ => Err(bad_input(k)),
        }
    }

    pub fn opt_enum(&self, k: &str, allowed: &[&str]) -> R<Option<String>> {
        if self.null_present(k) {
            return Err(bad_input(k));
        }
        match self.get(k) {
            None => Ok(None),
            Some(Value::String(s)) if allowed.contains(&s.as_str()) => Ok(Some(s.clone())),
            _ => Err(bad_input(k)),
        }
    }

    pub fn opt_bool(&self, k: &str) -> R<Option<bool>> {
        if self.null_present(k) {
            return Err(bad_input(k));
        }
        match self.get(k) {
            None => Ok(None),
            Some(Value::Bool(b)) => Ok(Some(*b)),
            _ => Err(bad_input(k)),
        }
    }

    /// `z.number().int().min(min).max(max)`, optional.
    pub fn opt_int(&self, k: &str, min: i64, max: i64) -> R<Option<i64>> {
        if self.null_present(k) {
            return Err(bad_input(k));
        }
        match self.get(k) {
            None => Ok(None),
            Some(Value::Number(n)) => {
                let f = n.as_f64().ok_or_else(|| bad_input(k))?;
                if f.fract() != 0.0 || f < min as f64 || f > max as f64 || f.abs() > 9007199254740991.0 {
                    return Err(bad_input(k));
                }
                Ok(Some(f as i64))
            }
            _ => Err(bad_input(k)),
        }
    }

    /// An optional array whose items `item` reads; at most `max` items.
    pub fn opt_arr<T>(
        &self,
        k: &str,
        min: usize,
        max: usize,
        item: impl Fn(&Value) -> Option<T>,
    ) -> R<Option<Vec<T>>> {
        if self.null_present(k) {
            return Err(bad_input(k));
        }
        match self.get(k) {
            None => Ok(None),
            Some(Value::Array(a)) => {
                if a.len() < min || a.len() > max {
                    return Err(bad_input(k));
                }
                a.iter().map(&item).collect::<Option<Vec<T>>>().map(Some).ok_or_else(|| bad_input(k))
            }
            _ => Err(bad_input(k)),
        }
    }

    /// `z.iso.datetime()` (UTC `Z`, seconds required, optional fraction, a real calendar day
    /// and time), optional.
    pub fn opt_iso(&self, k: &str) -> R<Option<String>> {
        let re = regex::Regex::new(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(\.[0-9]+)?Z$").expect("iso");
        let valid = |s: &str| {
            re.captures(s).is_some_and(|c| {
                let n = |i: usize| c[i].parse::<u32>().unwrap_or(99);
                chrono::NaiveDate::from_ymd_opt(c[1].parse().unwrap_or(0), n(2), n(3)).is_some() && n(4) < 24 && n(5) < 60 && n(6) < 60
            })
        };
        match self.opt_str(k, 0, usize::MAX)? {
            None => Ok(None),
            // `opt_str` trimmed; z.iso.datetime() has no trim, so compare with the raw value.
            Some(s) if valid(&s) && self.get(k).and_then(|v| v.as_str()) == Some(s.as_str()) => Ok(Some(s)),
            _ => Err(bad_input(k)),
        }
    }
}

/// Item readers for `opt_arr`.
pub fn str_item(min: usize, max: usize) -> impl Fn(&Value) -> Option<String> {
    move |v| {
        let t = js_trim(v.as_str()?);
        let n = t.encode_utf16().count();
        (n >= min && n <= max).then(|| t.to_string())
    }
}
/// `z.string().max(max)` items, no trim.
pub fn raw_str_item(max: usize) -> impl Fn(&Value) -> Option<String> {
    move |v| {
        let s = v.as_str()?;
        (s.encode_utf16().count() <= max).then(|| s.to_string())
    }
}
pub fn enum_item(allowed: &'static [&'static str]) -> impl Fn(&Value) -> Option<String> {
    move |v| {
        let s = v.as_str()?;
        allowed.contains(&s).then(|| s.to_string())
    }
}
pub fn uuid_item(v: &Value) -> Option<String> {
    let s = v.as_str()?;
    is_uuid(s).then(|| s.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_like_zod() {
        let i = In::new(json!({ "search": "  ab  ", "page": 2, "bad": null, "id": "01a291d0-7db4-7741-8351-91fff6736828" }));
        assert_eq!(i.opt_str("search", 0, 10).ok().flatten().as_deref(), Some("ab"));
        assert_eq!(i.opt_int("page", 1, 9).ok().flatten(), Some(2));
        assert!(i.opt_str("bad", 0, 10).is_err());
        assert!(i.uuid("id").is_ok());
        assert!(In::new(json!({ "id": "nope" })).uuid("id").is_err());
        assert!(In::new(json!({ "at": "2026-01-15T10:00:00.000Z" })).opt_iso("at").is_ok());
        assert!(In::new(json!({ "at": "2026-01-15" })).opt_iso("at").is_err());
    }
}
