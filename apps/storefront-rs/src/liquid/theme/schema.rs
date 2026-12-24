//! Reading a Shopify theme's schema and JSON files the way TS does
//! (`packages/core/src/theme-import/schema.ts`): `{% schema %}` blocks (the last one), JSON with
//! comments and trailing commas, JSON templates and section groups, setting defaults.

use crate::liquid::json::parse_json;
use crate::liquid::value::*;
use regex::Regex;
use std::sync::OnceLock;

fn open_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\{%-?\s*schema\s*-?%\}").expect("schema open"))
}
fn close_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\{%-?\s*endschema\s*-?%\}").expect("schema close"))
}

/// Where the real `{% schema %}` sits: the last `endschema` and the last `schema` before it.
/// (start, body start, body end, end), byte offsets.
fn schema_span(source: &str) -> Option<(usize, usize, usize, usize)> {
    let close = close_re().find_iter(source).last()?;
    let open = open_re().find_iter(&source[..close.start()]).last()?;
    Some((open.start(), open.end(), close.start(), close.end()))
}

/// Strips `/* */` and `//` comments outside strings (`stripJsonComments`).
pub fn strip_json_comments(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut in_string = false;
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        let next = chars.get(i + 1).copied();
        if in_string {
            out.push(ch);
            if ch == '\\' {
                if let Some(n) = next {
                    out.push(n);
                }
                i += 1;
            } else if ch == '"' {
                in_string = false;
            }
            i += 1;
            continue;
        }
        if ch == '"' {
            in_string = true;
            out.push(ch);
        } else if ch == '/' && next == Some('*') {
            let end = find(&chars, &['*', '/'], i + 2);
            i = match end {
                None => chars.len(),
                Some(e) => e + 1,
            };
        } else if ch == '/' && next == Some('/') {
            let end = find(&chars, &['\n'], i + 2);
            i = match end {
                None => chars.len(),
                Some(e) => e - 1,
            };
        } else {
            out.push(ch);
        }
        i += 1;
    }
    out
}

fn find(chars: &[char], needle: &[char], from: usize) -> Option<usize> {
    if from > chars.len() {
        return None;
    }
    (from..=chars.len().saturating_sub(needle.len())).find(|&i| chars[i..].starts_with(needle))
}

fn trailing_comma_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r",(\s*[}\]])").expect("trailing comma"))
}

/// JSON with comments and trailing commas, or `None` when it is not JSON (`parseThemeJson`).
pub fn parse_theme_json(text: &str) -> Option<Value> {
    let clean = strip_json_comments(text);
    if let Ok(v) = parse_json(&clean) {
        return Some(v);
    }
    parse_json(&trailing_comma_re().replace_all(&clean, "$1")).ok()
}

/// A Liquid file's `{% schema %}` as a value (`None` when it has none or it is not a JSON object).
pub fn extract_schema(source: &str) -> Option<Value> {
    let (_, b, e, _) = schema_span(source)?;
    match parse_theme_json(&source[b..e])? {
        v @ Value::Object(_) => Some(v),
        v @ Value::Array(_) => Some(v),
        _ => None,
    }
}

/// The Liquid without its schema block, what the engine renders.
pub fn without_schema(source: &str) -> String {
    match schema_span(source) {
        Some((s, _, _, e)) => format!("{}{}", &source[..s], &source[e..]),
        None => source.to_string(),
    }
}

/// `templates/*.json` or `sections/*-group.json`: `{ sections, order }` with `order` keeping only
/// keys `sections` has (all of them, in object order, when `order` is missing).
pub fn parse_json_template(text: &str) -> Option<Value> {
    let parsed = parse_theme_json(text)?;
    let Value::Object(o) = &parsed else { return None };
    let sections = match o.get("sections") {
        Some(Value::Object(s)) => s.clone(),
        _ => return None,
    };
    let order: Vec<Value> = match o.get("order") {
        Some(Value::Array(a)) => a
            .iter()
            .filter(|k| matches!(k, Value::Str(s) if sections.contains_key(s)))
            .cloned()
            .collect(),
        _ => sections.keys().map(|k| Value::Str(k.clone())).collect(),
    };
    let mut out = o.as_ref().clone();
    out.insert("sections", Value::Object(sections));
    out.insert("order", Value::from(order));
    Some(Value::from(out))
}

/// A field of a schema object.
pub fn field<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(o) => o.get(key),
        _ => None,
    }
}

pub fn field_str<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    field(v, key).and_then(|x| x.as_str())
}

/// A schema's `settings` list (empty when missing).
pub fn settings_list(schema: Option<&Value>) -> Vec<Value> {
    match schema.and_then(|s| field(s, "settings")) {
        Some(Value::Array(a)) => a.as_ref().clone(),
        _ => Vec::new(),
    }
}

/// Settings that hold a value (headers and paragraphs are labels only).
pub fn is_value_setting(s: &Value) -> bool {
    field_str(s, "id").is_some() && !matches!(field_str(s, "type"), Some("header") | Some("paragraph"))
}

/// A setting's default as Shopify applies it when nothing is saved (`settingDefaults`).
pub fn setting_defaults(settings: &[Value]) -> Obj {
    let mut out = Obj::new();
    for s in settings {
        if !is_value_setting(s) {
            continue;
        }
        let id = field_str(s, "id").unwrap_or_default();
        match field(s, "default") {
            Some(d) if !matches!(d, Value::Undefined) => out.insert(id, d.clone()),
            _ if field_str(s, "type") == Some("checkbox") => out.insert(id, Value::Bool(false)),
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schema_is_the_last_block() {
        let src = "{% comment %}{% schema %}{% endcomment %}a{% schema %}{\"name\":\"x\",}{% endschema %}b";
        let s = extract_schema(src).expect("schema");
        assert_eq!(field_str(&s, "name"), Some("x"));
        assert_eq!(without_schema(src), "{% comment %}{% schema %}{% endcomment %}ab");
    }

    #[test]
    fn comments_are_stripped() {
        let v = parse_theme_json("/* hi */ {\"a\": \"//no\", // c\n \"b\": 1}").expect("json");
        assert_eq!(field_str(&v, "a"), Some("//no"));
    }

    #[test]
    fn template_order_keeps_known_keys() {
        let t = parse_json_template("{\"sections\":{\"a\":{},\"b\":{}},\"order\":[\"b\",\"zz\"]}").expect("tpl");
        let Some(Value::Array(o)) = field(&t, "order") else { panic!() };
        assert_eq!(o.len(), 1);
    }
}
