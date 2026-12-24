//! A Shopify `{% schema %}` → the one-file layout's front matter (docs/theme-format.md §1).
//!
//! Setting ids never change (saved settings keep fitting). Labels written as `t:` keys are looked
//! up in the theme's `locales/*.default.schema.json` so the file reads in English. What the
//! format has no line for yet (Shopify-only setting types such as `url` or `color_scheme`,
//! `header`/`paragraph` rows, schema keys like `tag` or `class`) is written so nothing is lost:
//! unknown types keep their Shopify name (the parser reports them until it learns them; the
//! section still renders from the Liquid file's schema, which stays as the backup), the rest as
//! `#` comments.

use super::body::{Class, SettingInfo};
use crate::jinja::front_matter::{auto_label, parse_front_matter};
use crate::liquid::value::{num_to_string, Value as LValue};
use serde_json::Value as Json;
use std::collections::HashMap;

/// Front matter text quoting (`\"`, `\\`, `\n`, `\t` only).
fn fq(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            '\t' => o.push_str("\\t"),
            '\r' => {}
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

fn bare_ok(s: &str) -> bool {
    let b = s.as_bytes();
    !s.is_empty()
        && (b[0].is_ascii_alphabetic() || b[0] == b'_')
        && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'-')
        && s != "true"
        && s != "false"
}

/// A `t:` label in English when the schema locale has it.
pub fn english(v: &Json, locale: &LValue) -> String {
    let s = match v {
        Json::String(s) => s.clone(),
        Json::Object(o) => o.get("en").and_then(Json::as_str).unwrap_or("").to_string(),
        _ => String::new(),
    };
    if let Some(key) = s.strip_prefix("t:") {
        if let Some(t) = super::body::locale_text(locale, key) {
            return t;
        }
    }
    s
}

fn format_type(t: &str) -> &str {
    match t {
        "image_picker" => "image",
        "link_list" => "menu",
        "radio" => "select",
        other => other,
    }
}

fn value_text(v: &Json, quoted_words: bool) -> Option<String> {
    Some(match v {
        Json::Bool(b) => b.to_string(),
        Json::Number(n) => num_to_string(n.as_f64()?),
        Json::String(s) if !quoted_words && bare_ok(s) => s.clone(),
        Json::String(s) => fq(s),
        _ => return None,
    })
}

fn setting_line(s: &Json, locale: &LValue, out: &mut Vec<String>, indent: &str) {
    let t = s.get("type").and_then(Json::as_str).unwrap_or("");
    let Some(id) = s.get("id").and_then(Json::as_str) else {
        let content = s.get("content").map(|c| english(c, locale)).unwrap_or_default();
        let kind = if t == "header" { "--" } else { "note:" };
        for (i, line) in content.lines().enumerate() {
            out.push(format!("{indent}# {} {line}", if i == 0 { kind } else { "  " }));
        }
        return;
    };
    let ft = format_type(t);
    let mut line = format!("{indent}{id}: {ft}");
    let num = |k: &str| s.get(k).and_then(Json::as_f64);
    match ft {
        "select" => {
            let opts: Vec<String> = s
                .get("options")
                .and_then(Json::as_array)
                .into_iter()
                .flatten()
                .filter_map(|o| {
                    let v = value_text(o.get("value")?, false)?;
                    let label = o.get("label").map(|l| english(l, locale)).unwrap_or_default();
                    let raw = o.get("value").map(|x| match x {
                        Json::String(s) => s.clone(),
                        other => other.to_string(),
                    });
                    Some(if raw.as_deref().map(auto_label).as_deref() == Some(label.as_str()) { v } else { format!("{v} {}", fq(&label)) })
                })
                .collect();
            line.push_str(&format!("({})", opts.join(", ")));
        }
        "range" | "number" => {
            if let (Some(a), Some(b)) = (num("min"), num("max")) {
                let mut inner = format!("{}..{}", num_to_string(a), num_to_string(b));
                if ft == "range" {
                    if let Some(st) = num("step") {
                        inner.push_str(&format!(", step {}", num_to_string(st)));
                    }
                    if let Some(u) = s.get("unit").and_then(Json::as_str) {
                        inner.push_str(&format!(", unit {}", fq(u)));
                    }
                }
                line.push_str(&format!("({inner})"));
            }
        }
        _ => {}
    }
    if let Some(d) = s.get("default") {
        if let Some(v) = value_text(d, !matches!(ft, "select")) {
            let v = if matches!(ft, "checkbox" | "number" | "range") { value_text(d, false).unwrap_or(v) } else { v };
            line.push_str(&format!(" = {v}"));
        }
    }
    let label = s.get("label").map(|l| english(l, locale)).unwrap_or_default();
    if !label.is_empty() && label != auto_label(id) {
        line.push_str(&format!(", label {}", fq(&label)));
    }
    if let Some(i) = s.get("info") {
        let info = english(i, locale);
        if !info.is_empty() {
            line.push_str(&format!(", info {}", fq(&info)));
        }
    }
    if let Some(p) = s.get("placeholder") {
        let p = english(p, locale);
        if !p.is_empty() {
            line.push_str(&format!(", placeholder {}", fq(&p)));
        }
    }
    out.push(line);
    let extra: serde_json::Map<String, Json> = s
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(k, _)| !matches!(k.as_str(), "type" | "id" | "label" | "default" | "info" | "placeholder" | "options" | "min" | "max" | "step" | "unit"))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    if !extra.is_empty() || t != ft {
        let mut e = extra;
        if t != ft {
            e.insert("shopify_type".into(), Json::String(t.into()));
        }
        out.push(format!("{indent}  # shopify: {}", Json::Object(e)));
    }
}

/// The front matter lines (without the `---`).
pub fn front_matter(schema: &Json, locale: &LValue) -> String {
    let mut out = Vec::new();
    let name = schema.get("name").map(|n| english(n, locale)).unwrap_or_default();
    out.push(format!("name: {}", fq(if name.is_empty() { "Section" } else { &name })));
    if let Some(l) = schema.get("limit").and_then(Json::as_f64) {
        out.push(format!("limit: {}", num_to_string(l)));
    }
    let extra: serde_json::Map<String, Json> = schema
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(k, _)| !matches!(k.as_str(), "name" | "limit" | "settings" | "blocks" | "presets" | "max_blocks"))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    if !extra.is_empty() {
        out.push(format!("# shopify: {}", Json::Object(extra)));
    }
    if let Some(list) = schema.get("settings").and_then(Json::as_array).filter(|l| !l.is_empty()) {
        out.push("settings:".into());
        for s in list {
            setting_line(s, locale, &mut out, "  ");
        }
    }
    if let Some(blocks) = schema.get("blocks").and_then(Json::as_array).filter(|l| !l.is_empty()) {
        match schema.get("max_blocks").and_then(Json::as_f64) {
            Some(m) => out.push(format!("blocks: max {}", num_to_string(m))),
            None => out.push("blocks:".into()),
        }
        for b in blocks {
            let kind = b.get("type").and_then(Json::as_str).unwrap_or("");
            // Shopify app blocks (`@app`) are drawn by apps, not by the section: kept as a note.
            if kind.starts_with('@') {
                out.push(format!("  # shopify: {}", serde_json::json!({ "type": kind })));
                continue;
            }
            let name = b.get("name").map(|n| english(n, locale)).unwrap_or_default();
            let mut opts = Vec::new();
            if let Some(l) = b.get("limit").and_then(Json::as_f64) {
                opts.push(format!("max {}", num_to_string(l)));
            }
            if !name.is_empty() && name != auto_label(kind) {
                opts.push(format!("label {}", fq(&name)));
            }
            let key = if bare_ok(kind) && !kind.contains('-') { kind.to_string() } else { fq(kind) };
            out.push(format!("  {key}:{}", if opts.is_empty() { String::new() } else { format!(" {}", opts.join(", ")) }));
            for s in b.get("settings").and_then(Json::as_array).into_iter().flatten() {
                setting_line(s, locale, &mut out, "    ");
            }
        }
    }
    if let Some(presets) = schema.get("presets").and_then(Json::as_array).filter(|l| !l.is_empty()) {
        out.push("presets:".into());
        for p in presets {
            let name = p.get("name").map(|n| english(n, locale)).unwrap_or_default();
            let kinds: Vec<String> = p
                .get("blocks")
                .and_then(Json::as_array)
                .into_iter()
                .flatten()
                .filter_map(|b| b.get("type").and_then(Json::as_str).map(str::to_string))
                .collect();
            let shown = if name.contains(':') || name.starts_with('"') { fq(&name) } else { name.clone() };
            out.push(if kinds.is_empty() { format!("  - {shown}") } else { format!("  - {shown}: {}", kinds.join(", ")) });
            for (k, v) in p.get("settings").and_then(Json::as_object).into_iter().flatten() {
                if let Some(t) = value_text(v, false) {
                    out.push(format!("    {k} = {t}"));
                }
            }
            for (i, b) in p.get("blocks").and_then(Json::as_array).into_iter().flatten().enumerate() {
                if let Some(s) = b.get("settings").and_then(Json::as_object).filter(|s| !s.is_empty()) {
                    out.push(format!("    # block {}: {}", i + 1, Json::Object(s.clone())));
                }
            }
        }
    }
    out.join("\n")
}

/// What the front matter parser says about it today (problems count, not fatal for the check).
pub fn parse_problems(fm: &str) -> Vec<String> {
    parse_front_matter(fm, 2).errors.into_iter().map(|e| format!("{}:{} {}", e.line, e.column, e.message)).collect()
}

/// The section's settings as the body converter needs them (type and print class).
pub fn setting_infos(schema: &Json) -> (HashMap<String, SettingInfo>, std::collections::HashSet<String>) {
    let mut out = HashMap::new();
    for s in schema.get("settings").and_then(Json::as_array).into_iter().flatten() {
        let (Some(id), Some(t)) = (s.get("id").and_then(Json::as_str), s.get("type").and_then(Json::as_str)) else { continue };
        let class = match t {
            "checkbox" | "number" | "range" | "color" | "color_scheme" => Class::Inert,
            "select" | "radio" => {
                let ok = s.get("options").and_then(Json::as_array).into_iter().flatten().all(|o| match o.get("value") {
                    Some(Json::String(v)) => !v.contains(['&', '<', '>', '"', '\'']),
                    _ => true,
                });
                if ok {
                    Class::Inert
                } else {
                    Class::Plain
                }
            }
            // Printed raw by Liquid; the section engine hands converted sections plain strings.
            "richtext" | "inline_richtext" | "html" => Class::Plain,
            _ => Class::Plain,
        };
        out.insert(id.to_string(), SettingInfo { kind: t.to_string(), class });
    }
    let mut blocks = std::collections::HashSet::new();
    for b in schema.get("blocks").and_then(Json::as_array).into_iter().flatten() {
        for s in b.get("settings").and_then(Json::as_array).into_iter().flatten() {
            if let Some(id) = s.get("id").and_then(Json::as_str) {
                blocks.insert(id.to_string());
            }
        }
    }
    (out, blocks)
}
