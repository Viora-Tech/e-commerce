//! Shopify's translation, asset and HTML-tag filters as our TypeScript engine has them
//! (`filters.ts:66`–`115`, `filter-values.ts` `translate`, `escapeAttr`, `importedFileKey`):
//! `t`/`translate`, `asset_url`, `asset_img_url`, `inline_asset_content`, `file_url`,
//! `file_img_url`, `global_asset_url`, `shopify_asset_url`, `stylesheet_tag`, `script_tag`,
//! `preload_tag`. What they read comes from `ThemeRuntime`.

use crate::liquid::context::Context;
use crate::liquid::engine::Engine;
use crate::liquid::error::{Error, Result};
use crate::liquid::filters::array::js_truthy;
use crate::liquid::filters::koomerce::ks;
use crate::liquid::filters::shopify_money::replace_placeholders;
use crate::liquid::filters::url::{decode_uri_component, encode_uri_component};
use crate::liquid::filters::Args;
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::value::{js_number, js_space, to_value, Value};

fn runtime<'a>(ctx: &'a Context<'_>) -> Result<&'a ThemeRuntime> {
    ctx.runtime::<ThemeRuntime>().ok_or_else(|| Error::render("Liquid render without a runtime"))
}

/// `splitArgs`: a `[string, value]` pair is a named argument (later wins), the rest positional.
pub fn split_args(a: &Args) -> (Vec<Value>, Vec<(String, Value)>) {
    let mut positional = Vec::new();
    let mut named: Vec<(String, Value)> = Vec::new();
    for i in 0..a.len() {
        let v = a.js(i);
        if let Value::Array(pair) = &v {
            if pair.len() == 2 {
                if let Value::Str(k) = &pair[0] {
                    named.retain(|(n, _)| n.as_str() != k.as_ref());
                    named.push((k.to_string(), pair[1].clone()));
                    continue;
                }
            }
        }
        positional.push(v);
    }
    (positional, named)
}

fn named_get<'a>(named: &'a [(String, Value)], key: &str) -> Option<&'a Value> {
    named.iter().find(|(k, _)| k == key).map(|(_, v)| v)
}

/// `escapeAttr`.
pub fn escape_attr(s: &str) -> String {
    s.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

/// A property of a JavaScript object or array (`node[part]`), as JSON locale data has them.
fn prop(node: &Value, part: &str) -> Option<Value> {
    match node {
        Value::Object(o) => o.get(part).cloned(),
        Value::Array(a) => {
            let i: usize = part.parse().ok()?;
            (i.to_string() == part).then(|| a.get(i).cloned()).flatten()
        }
        _ => None,
    }
}

fn is_js_object(v: &Value) -> bool {
    matches!(v, Value::Object(_) | Value::Array(_))
}

/// `?? `: null and undefined fall through.
fn present(v: Option<Value>) -> Option<Value> {
    v.filter(|x| !matches!(x, Value::Undefined | Value::Null))
}

/// `translate(locale, key, vars)`: plural forms by `count`, `{{ var }}` interpolation, missing
/// keys shown as `Translation missing: en.<key>`.
pub fn translate(locale: &Value, key: &str, vars: &[(String, Value)]) -> String {
    finish_translation(translation(locale, key, vars), key, vars)
}

/// The locale entry `translate` prints (plural form picked), before interpolation.
fn translation(locale: &Value, key: &str, vars: &[(String, Value)]) -> Option<Value> {
    let mut value: Option<Value> = Some(locale.clone());
    for part in key.split('.') {
        value = match &value {
            Some(node) if is_js_object(node) => prop(node, part),
            _ => None,
        };
    }
    if let (Some(forms), Some(count)) = (&value, named_get(vars, "count")) {
        if is_js_object(forms) && js_truthy(forms) {
            let n = js_number(&to_value(count));
            let zero = if n == 0.0 { present(prop(forms, "zero")) } else { None };
            let pick = zero
                .or_else(|| present(prop(forms, if n == 1.0 { "one" } else { "other" })))
                .or_else(|| prop(forms, "other"));
            value = pick;
        }
    }
    value
}

fn finish_translation(value: Option<Value>, key: &str, vars: &[(String, Value)]) -> String {
    match value {
        Some(Value::Str(s)) => replace_placeholders(&s, true, |k| named_get(vars, k).map(ks).unwrap_or_default()),
        _ => format!("Translation missing: en.{key}"),
    }
}

/// `importedFileKey`: case, spaces, underscores and hyphens do not tell two files apart.
pub fn imported_file_key(name: &str) -> String {
    let decoded = decode_uri_component(name).unwrap_or_else(|_| name.to_string());
    let lower = decoded.trim_matches(js_space).to_lowercase();
    let mut out = String::with_capacity(lower.len());
    let mut in_run = false;
    for c in lower.chars() {
        if js_space(c) || c == '_' || c == '-' {
            if !in_run {
                out.push('-');
            }
            in_run = true;
        } else {
            out.push(c);
            in_run = false;
        }
    }
    out
}

fn file_url(rt: &ThemeRuntime, file: &str) -> String {
    if let Some(files) = &rt.imported_files {
        if let Some(u) = files.get(&imported_file_key(file)).filter(|u| !u.is_empty()) {
            return u.clone();
        }
    }
    match rt.shopify_host.as_deref() {
        Some(h) if !h.is_empty() => format!("https://{h}/cdn/shop/files/{}", encode_uri_component(file)),
        _ => String::new(),
    }
}

pub fn register(e: &mut Engine) {
    let t = |ctx: &mut Context, v: Value, a: &Args| -> Result<Value> {
        let (_, named) = split_args(a);
        let key = ks(&v);
        let found = translation(&runtime(ctx)?.locale, &key, &named);
        // A text with no `{{ }}` prints as it is: hand back the locale's own string, no copy.
        if let Some(Value::Str(s)) = &found {
            if !s.contains("{{") {
                return Ok(Value::Str(s.clone()));
            }
        }
        Ok(Value::from(finish_translation(found, &key, &named)))
    };
    e.register_filter("t", t);
    e.register_filter("translate", t);
    e.register_filter("asset_url", |ctx, v, _| Ok(Value::from(runtime(ctx)?.asset_url(&ks(&v)))));
    e.register_filter("asset_img_url", |ctx, v, _| Ok(Value::from(runtime(ctx)?.asset_url(&ks(&v)))));
    e.register_filter("inline_asset_content", |ctx, v, _| {
        let rt = runtime(ctx)?;
        Ok(Value::from(rt.asset_texts.get(&ks(&v)).map(|s| s.to_string()).unwrap_or_default()))
    });
    e.register_filter("file_url", |ctx, v, _| Ok(Value::from(file_url(runtime(ctx)?, &ks(&v)))));
    e.register_filter("file_img_url", |ctx, v, _| Ok(Value::from(file_url(runtime(ctx)?, &ks(&v)))));
    e.register_filter("global_asset_url", |_, _, _| Ok(Value::from("")));
    e.register_filter("shopify_asset_url", |_, _, _| Ok(Value::from("")));
    e.register_filter("stylesheet_tag", |_, v, _| {
        Ok(Value::from(if js_truthy(&v) {
            format!("<link href=\"{}\" rel=\"stylesheet\" type=\"text/css\" media=\"all\" />", escape_attr(&ks(&v)))
        } else {
            String::new()
        }))
    });
    e.register_filter("script_tag", |ctx, v, _| {
        if !js_truthy(&v) {
            return Ok(Value::from(""));
        }
        let nonce = &runtime(ctx)?.nonce;
        let n = if nonce.is_empty() { String::new() } else { format!(" nonce=\"{}\"", escape_attr(nonce)) };
        Ok(Value::from(format!("<script src=\"{}\" type=\"text/javascript\"{n}></script>", escape_attr(&ks(&v)))))
    });
    e.register_filter("preload_tag", |_, v, a| {
        if !js_truthy(&v) {
            return Ok(Value::from(""));
        }
        let (_, named) = split_args(a);
        let as_ = match named_get(&named, "as") {
            Some(x) if js_truthy(x) => format!(" as=\"{}\"", escape_attr(&ks(x))),
            _ => String::new(),
        };
        Ok(Value::from(format!("<link href=\"{}\" rel=\"preload\"{as_}>", escape_attr(&ks(&v)))))
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::liquid::json::parse_json;

    #[test]
    fn translations() {
        let loc = parse_json(r#"{"a":{"b":"Hi {{ name }}!","n":{"one":"{{count}} item","other":"{{ count }} items","zero":null}}}"#).unwrap();
        let v = |k: &str, x: Value| vec![(k.to_string(), x)];
        assert_eq!(translate(&loc, "a.b", &v("name", Value::from("Ada"))), "Hi Ada!");
        assert_eq!(translate(&loc, "a.n", &v("count", Value::from(1.0))), "1 item");
        assert_eq!(translate(&loc, "a.n", &v("count", Value::from(0.0))), "0 items");
        assert_eq!(translate(&loc, "a.x", &[]), "Translation missing: en.a.x");
        assert_eq!(translate(&loc, "a.n", &[]), "Translation missing: en.a.n");
        assert_eq!(imported_file_key("Keyboard%20Bento__x.MP4"), "keyboard-bento-x.mp4");
    }
}
