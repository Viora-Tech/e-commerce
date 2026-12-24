//! The automatic check: each section rendered by our Liquid engine (the original) and by
//! MiniJinja (the converted file, through the section engine's own render path
//! `jinja::render::section_pass`) on the store's real pages, with its saved settings and with
//! generated variations. Byte-equal everywhere → converted; the first difference is kept.

use super::convert::ThemeConversion;
use super::jenv;
use super::pagectx::PageCx;
use crate::jinja::render::section_pass;
use crate::jinja::theme::SectionTheme;
use crate::liquid::theme::lazy_data::CacheFill;
use crate::liquid::theme::passes::render_until_complete;
use crate::liquid::theme::render::{liquid_placement, SectionInput};
use crate::liquid::value::{Obj, Value as LValue};
use crate::pages::data::db::Tx;
use serde_json::{json, Value as Json};

/// Most variations tried per section (on its first page).
pub const MAX_VARIATIONS: usize = 40;

/// One place a section was rendered for the check.
pub struct Case {
    /// Page index into the caller's page list.
    pub page: usize,
    pub props: Json,
    pub location: String,
    pub index: usize,
    /// What was changed from the saved settings (`saved` for none).
    pub label: String,
}

#[derive(Default, Debug, Clone)]
pub struct Outcome {
    pub compared: usize,
    pub equal: usize,
    /// Liquid itself failed: no evidence either way.
    pub skipped: usize,
    pub first_diff: Option<String>,
}

/// The section theme the check renders: every converted section and part, with the script nonce
/// written in as the Liquid bundle does (`nonce_theme_scripts`) and the two helpers the section
/// engine does not have yet (`shopify_form`, `script_nonce`).
pub fn check_theme(conv: &ThemeConversion, theme_id: &str, try_sections: &[String]) -> SectionTheme {
    let mut files: Vec<(String, String)> = Vec::new();
    for (name, p) in &conv.parts {
        if p.conv.reasons.is_empty() {
            files.push((format!("parts/{name}.part"), jenv::nonce_scripts(&p.text)));
        }
    }
    for name in try_sections {
        if let Some(s) = conv.sections.get(name) {
            let (fm_end, body) = split_front_matter(&s.text);
            files.push((format!("sections/{name}.section"), format!("{fm_end}{}", jenv::nonce_scripts(body))));
        }
    }
    let mut theme = SectionTheme::build(theme_id, "convert-check", files.iter().map(|(a, b)| (a.as_str(), b.as_str())));
    jenv::add_helpers(&mut theme.env);
    theme
}

fn split_front_matter(text: &str) -> (&str, &str) {
    // "---\n...\n---\n" then the body.
    if let Some(rest) = text.strip_prefix("---\n") {
        if let Some(i) = rest.find("\n---\n") {
            let end = 4 + i + 5;
            return (&text[..end], &text[end..]);
        }
    }
    ("", text)
}

/// A (Liquid, MiniJinja) pair of outputs for one case; `None` when Liquid failed.
pub async fn render_both(tx: &Tx<'_>, pc: &PageCx, theme: &SectionTheme, section: &SectionInput) -> Option<(String, Result<String, String>)> {
    let fill = CacheFill { cache: &pc.cache, tx };
    let page = pc.page();
    let liquid = render_until_complete(&fill, || page.render_section_result(section)).await.ok()?.html;
    let page = pc.page();
    let props = LValue::Null;
    let jinja = render_until_complete(&fill, || section_pass(&page, theme, section, &props)).await.map_err(|e| e.message.clone());
    // A section that reads the clock (`'now' | date`) can change between the two renders:
    // Liquid again after MiniJinja, and the copy that matches counts.
    if jinja.as_ref().is_ok_and(|j| *j != liquid) {
        let page = pc.page();
        if let Ok(again) = render_until_complete(&fill, || page.render_section_result(section)).await {
            if jinja.as_ref().is_ok_and(|j| *j == again.html) {
                return Some((again.html, jinja));
            }
        }
    }
    Some((liquid, jinja))
}

/// The first byte where two outputs differ, with context from both.
pub fn first_diff(a: &str, b: &str) -> String {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    let mut i = 0;
    while i < ab.len() && i < bb.len() && ab[i] == bb[i] {
        i += 1;
    }
    let start = i.saturating_sub(60);
    let cut = |s: &str| {
        let mut st = start.min(s.len());
        while !s.is_char_boundary(st) {
            st -= 1;
        }
        let mut en = (i + 80).min(s.len());
        while !s.is_char_boundary(en) {
            en += 1;
        }
        s[st..en].to_string()
    };
    format!("at byte {i}: liquid …{:?}… / jinja …{:?}…", cut(a), cut(b))
}

/// Settings variations from the Liquid schema: each select option, checkboxes flipped, blank
/// and awkward text, range ends, no blocks. Each is (label, settings to merge into the saved ones,
/// drop blocks).
pub fn variations(schema: &Json) -> Vec<(String, Obj, bool)> {
    let mut out: Vec<(String, Obj, bool)> = Vec::new();
    let one = |k: &str, v: LValue| {
        let mut o = Obj::new();
        o.insert(k, v);
        o
    };
    let texts = ["", "   ", "A & B <x> \"q\" 'a' / 七殺\nline2"];
    for s in schema.get("settings").and_then(Json::as_array).into_iter().flatten() {
        let (Some(id), Some(t)) = (s.get("id").and_then(Json::as_str), s.get("type").and_then(Json::as_str)) else { continue };
        match t {
            "select" | "radio" => {
                for o in s.get("options").and_then(Json::as_array).into_iter().flatten() {
                    let v = match o.get("value") {
                        Some(Json::String(v)) => LValue::from(v.as_str()),
                        Some(Json::Number(n)) => LValue::Num(n.as_f64().unwrap_or(0.0)),
                        _ => continue,
                    };
                    out.push((format!("{id}={v:?}"), one(id, v), false));
                }
            }
            "checkbox" => {
                let d = s.get("default").and_then(Json::as_bool).unwrap_or(false);
                out.push((format!("{id}={}", !d), one(id, LValue::Bool(!d)), false));
                out.push((format!("{id}={d}"), one(id, LValue::Bool(d)), false));
            }
            "text" | "textarea" | "inline_richtext" | "richtext" | "html" | "url" => {
                for (i, txt) in texts.iter().enumerate() {
                    if t == "url" && i == 2 {
                        continue;
                    }
                    let v = if t == "richtext" && !txt.trim().is_empty() { format!("<p>{}</p>", txt.replace('<', "&lt;")) } else { txt.to_string() };
                    out.push((format!("{id}=text{i}"), one(id, LValue::from(v.as_str())), false));
                }
            }
            "range" | "number" => {
                for k in ["min", "max"] {
                    if let Some(n) = s.get(k).and_then(Json::as_f64) {
                        out.push((format!("{id}={k}"), one(id, LValue::Num(n)), false));
                    }
                }
            }
            _ => {}
        }
    }
    if schema.get("blocks").and_then(Json::as_array).is_some_and(|b| !b.is_empty()) {
        out.insert(0, ("no-blocks".into(), Obj::new(), true));
    }
    out.truncate(MAX_VARIATIONS);
    out
}

/// The section placement for a case with a variation applied.
pub fn placement(pc: &PageCx, case: &Case, extra: Option<&(String, Obj, bool)>) -> SectionInput {
    let props = crate::liquid::theme::lazy_data::json_value(&case.props);
    let mut s = liquid_placement(&pc.bundle, &props, &case.location, case.index);
    if let Some((_, set, drop_blocks)) = extra {
        for (k, v) in set.iter() {
            s.settings.insert(k.as_ref(), v.clone());
        }
        if *drop_blocks {
            s.blocks.clear();
        }
    }
    s
}

pub fn props_default(kind: &str) -> Json {
    json!({ "sectionType": kind })
}
