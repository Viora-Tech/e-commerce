//! One one-file section on a page: its settings typed (pickers become the same drops the Liquid
//! path gives), its blocks, the page's globals, the render with the page's data loop, time budget
//! and trace, and its wrapper. `render/mod.rs` calls `section_complete` for a template item whose
//! section has a `.section` file, so a page can mix Liquid and MiniJinja sections.
//!
//! What a section's HTML sees (docs/theme-format.md §2):
//! - each setting by its name (`heading`), typed: `richtext` as safe HTML, `image` / `product` /
//!   `collection` / `menu` / `video` as the page data's drops (nil when empty, so `{% if image %}`
//!   reads well), `link` as `.url` + `.label`, the rest as written;
//! - `blocks`: the merchant's blocks in order, each with `type`, `id`, its settings by name,
//!   `settings`, and `attrs` (put `{{ block.attrs }}` on the block's outer tag);
//! - `section`: `id`, `type`, `index`, `index0`, `location`, `settings`;
//! - the page's globals as on the Liquid path: `shop`, `settings`, `cart`, `customer`, `request`,
//!   `routes`, `product`, `collection`, `linklists` (also as `menus`), `localization`, ...
//!   A setting with the same name as a global hides it inside that section.

use super::env::{RenderRt, RT_KEY};
use super::front_matter::{SettingField, SettingValue};
use super::theme::{file_error, section_template, SectionTheme};
use super::values::{num, to_mj, Link};
use crate::liquid::error::{Error, Result};
use crate::liquid::srcset::honest_srcsets;
use crate::liquid::tags::shopify::escape_attr;
use crate::liquid::theme::bundle::ThemeBundle;
use crate::liquid::theme::passes::{render_until_complete, PassData, RenderTrace};
use crate::liquid::theme::render::{setting_prop_key, shopify_url_to_path, BlockInput, PageRender, SectionInput, SectionOut};
use crate::liquid::theme::schema::field;
use crate::liquid::value::{Obj, Value as LValue};
use minijinja::value::{Enumerator, Object, ObjectRepr, Value};
use std::collections::HashMap;
use std::fmt;
use std::sync::Arc;
use std::time::Instant;

/// The section's variables over the page's globals: locals first, then globals (`menus` is
/// `linklists`), so the globals are never copied per section. `globals` is the page's globals.
/// A section's variables by name (foldhash: every name a template reads is looked up here first).
type Locals = HashMap<String, Value, foldhash::fast::RandomState>;

struct Scope {
    locals: Locals,
    globals: Arc<Obj>,
}

impl fmt::Debug for Scope {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Scope")
    }
}

/// `globals.product`: the page's own value even where the section has a variable of that name
/// (a converted Shopify snippet reads the page's `product`, not the caller's).
struct Globals(Arc<Obj>);

impl fmt::Debug for Globals {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Globals")
    }
}

impl Object for Globals {
    fn get_value(self: &Arc<Self>, key: &Value) -> Option<Value> {
        let k = key.as_str()?;
        let g = if k == "menus" { "linklists" } else { k };
        self.0.get(g).map(to_mj)
    }
}

impl Object for Scope {
    fn repr(self: &Arc<Self>) -> ObjectRepr {
        ObjectRepr::Map
    }
    fn get_value(self: &Arc<Self>, key: &Value) -> Option<Value> {
        let k = key.as_str()?;
        if let Some(v) = self.locals.get(k) {
            return Some(v.clone());
        }
        if k == "globals" {
            return Some(Value::from_object(Globals(self.globals.clone())));
        }
        let g = if k == "menus" { "linklists" } else { k };
        self.globals.get(g).map(to_mj)
    }
    fn enumerate(self: &Arc<Self>) -> Enumerator {
        let mut keys: Vec<Value> = self.locals.keys().map(|k| Value::from(k.clone())).collect();
        keys.extend(self.globals.keys().map(|k| Value::from(k.clone())));
        Enumerator::Values(keys)
    }
}

/// A map value from (key, value) pairs.
fn map(pairs: Vec<(String, Value)>) -> Value {
    Value::from(pairs.into_iter().collect::<std::collections::BTreeMap<String, Value>>())
}

/// The Liquid setting type whose drop a picker setting gets from the page data.
fn liquid_type(kind: &str) -> Option<&'static str> {
    match kind {
        "image" => Some("image_picker"),
        "product" => Some("product"),
        "collection" => Some("collection"),
        "menu" => Some("link_list"),
        "video" => Some("video"),
        // Shopify's own types (converted sections) read the same drops the Liquid path reads.
        "font_picker" => Some("font_picker"),
        "product_list" => Some("product_list"),
        "collection_list" => Some("collection_list"),
        "blog" => Some("blog"),
        "article" => Some("article"),
        "page" => Some("page"),
        "color_scheme" => Some("color_scheme"),
        _ => None,
    }
}

fn sv_to_l(v: &SettingValue) -> LValue {
    match v {
        SettingValue::Str(s) => LValue::from(s.as_str()),
        SettingValue::Num(n) => LValue::Num(*n),
        SettingValue::Bool(b) => LValue::Bool(*b),
    }
}

fn blank(v: &LValue) -> bool {
    match v {
        LValue::Undefined | LValue::Null => true,
        LValue::Str(s) => s.is_empty(),
        _ => false,
    }
}

/// A `link` setting from what is stored: a path or `shopify://` link, or `{url|href, label|text}`.
fn link_of(raw: &LValue) -> Value {
    let text = |k: &str| field(raw, k).and_then(|v| v.as_str()).map(str::to_string);
    let (url, label) = match raw {
        LValue::Str(s) => (s.to_string(), String::new()),
        LValue::Object(_) => (text("url").or_else(|| text("href")).unwrap_or_default(), text("label").or_else(|| text("text")).unwrap_or_default()),
        _ => (String::new(), String::new()),
    };
    let url = if url.is_empty() { url } else { shopify_url_to_path(&url) };
    Value::from_object(Link { url, label })
}

/// One stored setting as the section's HTML reads it.
pub fn typed_setting(page: &PageRender, f: &SettingField, stored: Option<&LValue>) -> Value {
    let raw = match stored {
        Some(v) if !matches!(v, LValue::Undefined) => v.clone(),
        _ => f.default.as_ref().map(sv_to_l).unwrap_or(LValue::Undefined),
    };
    match f.kind.as_str() {
        "url" => match raw.as_str() {
            Some(u) if !u.is_empty() => Value::from(shopify_url_to_path(u)),
            _ => Value::from(()),
        },
        "richtext" | "inline_richtext" | "html" => match &raw {
            LValue::Str(s) => Value::from_safe_string(s.to_string()),
            v if blank(v) => Value::from(""),
            other => to_mj(other),
        },
        "link" => link_of(&raw),
        "checkbox" => Value::from(matches!(raw, LValue::Bool(true)) || raw.as_str() == Some("true")),
        "number" | "range" => match &raw {
            LValue::Num(n) => num(*n),
            LValue::Str(s) => s.trim().parse::<f64>().map(num).unwrap_or_else(|_| Value::from(s.clone())),
            other => to_mj(other),
        },
        kind => match liquid_type(kind) {
            Some(lt) => {
                if blank(&raw) {
                    return Value::from(());
                }
                match page.data.value(lt, &raw, &page.bundle.settings) {
                    Some(v) if !v.is_nil() => to_mj(&v),
                    // Not a resource the page data knows (a plain URL, a handle not found): the
                    // stored value as it is; a URL still prints and sizes.
                    Some(_) => Value::from(()),
                    None => to_mj(&raw),
                }
            }
            None => to_mj(&raw),
        },
    }
}

fn block_value(page: &PageRender, theme: &SectionTheme, kind: &str, b: &BlockInput) -> Value {
    let def = theme.sections.get(kind).and_then(|s| s.schema.blocks.iter().find(|d| d.kind == b.kind));
    let mut pairs: Vec<(String, Value)> = Vec::new();
    let mut settings: Vec<(String, Value)> = Vec::new();
    for f in def.map(|d| d.settings.as_slice()).unwrap_or(&[]) {
        let v = typed_setting(page, f, b.settings.get(&f.key));
        settings.push((f.key.clone(), v.clone()));
        pairs.push((f.key.clone(), v));
    }
    pairs.push(("settings".into(), map(settings)));
    pairs.push(("id".into(), Value::from(b.id.clone())));
    pairs.push(("type".into(), Value::from(b.kind.clone())));
    pairs.push(("attrs".into(), Value::from_safe_string(format!("data-block-id=\"{}\"", escape_attr(&b.id)))));
    map(pairs)
}

/// A converted Shopify section (its `.liquid` file, with the `{% schema %}`, is still in the
/// theme): settings and blocks typed exactly as the Liquid path types them (`section_object`:
/// Shopify setting types, defaults, resource drops), so a converted file draws what the Liquid one
/// drew. Each setting by name, `section`, and `blocks` with `attrs` (= `shopify_attributes`).
fn converted_locals(page: &PageRender, section: &SectionInput, out: &mut Locals) {
    // Settings with a dynamic source (`{{ closest.product }}`) read the page's resource, as the
    // Liquid path fills them; one that cannot be read keeps the stored text.
    let obj = page.section_object_filled(section).unwrap_or_else(|_| page.section_object(section));
    if let Some(LValue::Object(settings)) = obj.get("settings") {
        for (k, v) in settings.iter() {
            out.insert(k.to_string(), to_mj(v));
        }
    }
    let blocks: Vec<Value> = match obj.get("blocks") {
        Some(LValue::Array(list)) => list.iter().map(converted_block).collect(),
        _ => Vec::new(),
    };
    let mut sec = obj.clone();
    out.insert(super::shopify::SECTION_KEY.into(), to_mj(&LValue::from(obj)));
    sec.insert("type", LValue::from(section.kind.as_str()));
    out.insert("section".into(), to_mj(&LValue::from(sec)));
    out.insert("blocks".into(), Value::from(blocks));
}

/// A Liquid block object (`section_blocks`) as the template's block: its settings by name next to
/// `id`, `type`, `settings`, `attrs` and its own `blocks`. Read on demand (no map built per block):
/// `attrs` first, then the block's own keys, then its settings, the order a map of all three in
/// that order would answer; keys listed sorted, as that map listed them.
fn converted_block(b: &LValue) -> Value {
    let attrs = field(b, "shopify_attributes").and_then(|v| v.as_str()).unwrap_or("").to_string();
    Value::from_object(ConvertedBlock { block: b.clone(), attrs, children: std::sync::OnceLock::new() })
}

struct ConvertedBlock {
    block: LValue,
    attrs: String,
    children: std::sync::OnceLock<Value>,
}

impl fmt::Debug for ConvertedBlock {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ConvertedBlock")
    }
}

impl ConvertedBlock {
    fn own(&self) -> Option<&Obj> {
        match &self.block {
            LValue::Object(o) => Some(o),
            _ => None,
        }
    }
    fn settings(&self) -> Option<&Obj> {
        match field(&self.block, "settings") {
            Some(LValue::Object(o)) => Some(o),
            _ => None,
        }
    }
}

impl Object for ConvertedBlock {
    fn get_value(self: &Arc<Self>, key: &Value) -> Option<Value> {
        let k = key.as_str()?;
        if k == "attrs" {
            return Some(Value::from_safe_string(self.attrs.clone()));
        }
        if let Some(v) = self.own().and_then(|o| o.get(k)) {
            if k == "blocks" {
                return Some(
                    self.children
                        .get_or_init(|| {
                            let inner: Vec<Value> = match v {
                                LValue::Array(list) => list.iter().map(converted_block).collect(),
                                _ => Vec::new(),
                            };
                            Value::from(inner)
                        })
                        .clone(),
                );
            }
            return Some(to_mj(v));
        }
        self.settings().and_then(|s| s.get(k)).map(to_mj)
    }

    fn enumerate(self: &Arc<Self>) -> Enumerator {
        let mut keys: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
        for o in [self.settings(), self.own()].into_iter().flatten() {
            keys.extend(o.keys().map(|k| k.to_string()));
        }
        keys.insert("attrs".into());
        Enumerator::Values(keys.into_iter().map(Value::from).collect())
    }
}

/// The section's variables (settings by name, `blocks`, `section`, the runtime handle).
fn locals(page: &PageRender, theme: &SectionTheme, section: &SectionInput, props: &LValue, rt: &Arc<RenderRt>) -> Locals {
    let mut out = Locals::default();
    out.insert(RT_KEY.into(), Value::from_dyn_object(rt.clone()));
    if page.bundle.sections.contains_key(&section.kind) {
        converted_locals(page, section, &mut out);
        return out;
    }
    let def = &theme.sections[&section.kind];
    let mut settings: Vec<(String, Value)> = Vec::new();
    for f in &def.schema.settings {
        let v = typed_setting(page, f, field(props, &setting_prop_key(&f.key)));
        settings.push((f.key.clone(), v.clone()));
        out.insert(f.key.clone(), v);
    }
    let blocks: Vec<Value> =
        section.blocks.iter().filter(|b| b.is_static || !b.disabled).map(|b| block_value(page, theme, &section.kind, b)).collect();
    out.insert("blocks".into(), Value::from(blocks));
    out.insert(
        "section".into(),
        map(vec![
            ("id".to_string(), Value::from(section.id.clone())),
            ("type".to_string(), Value::from(section.kind.clone())),
            ("index".to_string(), Value::from(section.index + 1)),
            ("index0".to_string(), Value::from(section.index)),
            ("location".to_string(), Value::from(section.location.clone())),
            ("settings".to_string(), map(settings)),
        ]),
    );
    out
}

/// One pass: the section's inner HTML, or why it failed (file and line in the message).
pub fn section_pass(page: &Arc<PageRender>, theme: &SectionTheme, section: &SectionInput, props: &LValue) -> Result<String> {
    let Some(def) = theme.sections.get(&section.kind) else {
        return Err(Error::render(format!("section {} is not in this theme", section.kind)));
    };
    if let Some(why) = &def.broken {
        return Err(Error::render(why.clone()));
    }
    let engine_limits = crate::liquid::engine::Limits::default();
    let (started, deadline) = page.budget.start(engine_limits.render_time)?;
    let rt = Arc::new(RenderRt::for_page(page.clone()));
    let _current = super::env::enter_rt(rt.clone());
    let scope = Scope { locals: locals(page, theme, section, props, &rt), globals: page.shared_globals() };
    let result = theme
        .env
        .get_template(&section_template(&section.kind))
        .and_then(|t| t.render(Value::from_object(scope)))
        .map_err(|e| Error::render(file_error(&def.path, def.body_line, &e)));
    page.budget.finish(started);
    let notes = std::mem::take(&mut *rt.notes.lock().unwrap_or_else(|e| e.into_inner()));
    page.note(RenderTrace { cart: def.reads_cart, customer: def.reads_customer, clock: notes.clock, failed: false });
    let html = result?;
    if Instant::now() > deadline {
        return Err(Error::limit(format!("{}: the section took longer than its render time limit", def.path)));
    }
    if html.len() > engine_limits.output_chars {
        return Err(Error::limit(format!("{}: the section wrote more than its output limit", def.path)));
    }
    // Most sections have no `srcset`: hand the text back as it is (no lowercase copy, no copy).
    if !has_srcset(&html) {
        return Ok(html);
    }
    Ok(honest_srcsets(&html))
}

/// `html` mentions `srcset` in any case (what `honest_srcsets` checks first).
fn has_srcset(html: &str) -> bool {
    html.as_bytes().windows(6).any(|w| w.eq_ignore_ascii_case(b"srcset"))
}

/// The comment a section that cannot draw leaves on the page (its file, line and reason; never
/// the shopper-facing text). `--` cannot end the comment early.
pub fn failed_comment(kind: &str, why: &str) -> String {
    format!("<!-- section {} could not render: {} -->", escape_attr(kind), why.replace("--", "- -"))
}

/// The section with the page's data loop (`render_until_complete`), as the Liquid path's
/// `render_section_complete`: a comment if it fails; `trace.failed` also when data stayed missing.
pub async fn section_complete(page: &Arc<PageRender>, theme: &SectionTheme, section: &SectionInput, props: &LValue, data: &dyn PassData) -> SectionOut {
    let mut trace = RenderTrace::default();
    if let Some(def) = theme.sections.get(&section.kind) {
        trace.cart = def.reads_cart;
        trace.customer = def.reads_customer;
    }
    let result = render_until_complete(data, || section_pass(page, theme, section, props)).await;
    trace.failed |= data.missing();
    let html = match result {
        Ok(h) => h,
        Err(e) => {
            trace.failed = true;
            eprintln!("jinja section: {e}");
            failed_comment(&section.kind, &e.message)
        }
    };
    page.note(RenderTrace { failed: trace.failed, ..Default::default() });
    SectionOut { html, trace }
}

/// Our own theme (no Liquid layout): `config/theme.json` says `"format": "section"`.
pub fn is_section_theme(bundle: &ThemeBundle) -> bool {
    bundle
        .text_file("config/theme.json")
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .is_some_and(|j| j.get("format").and_then(|f| f.as_str()) == Some("section"))
}

/// The wrapper around a one-file section: (tag, id, class). In our own theme it is the spec's
/// `<div class="s-hero" id="section-…">`; in an imported theme being converted it keeps Shopify's
/// wrapper (the theme's CSS and scripts look for it) and adds the scope class.
pub fn wrapper(bundle: &ThemeBundle, shopify: (String, String, String), section_id: &str, scope: &str) -> (String, String, String) {
    if is_section_theme(bundle) {
        ("div".into(), format!("section-{section_id}"), scope.to_string())
    } else {
        let (tag, id, class) = shopify;
        (tag, id, format!("{class} {scope}"))
    }
}

/// What the page's `<head>` gets for its one-file sections: our own theme's `assets/theme.css`,
/// and each used section's scoped CSS once (`kinds` in page order), in one `<style>`.
pub fn page_head(bundle: &ThemeBundle, theme: &SectionTheme, kinds: &[&str]) -> String {
    let mut out = String::new();
    if is_section_theme(bundle) && bundle.assets.contains_key("theme.css") {
        let sum = bundle.assets.get("theme.css").cloned().unwrap_or_default();
        out.push_str(&format!("<link rel=\"stylesheet\" href=\"/theme-assets/{}/theme.css?v={}\">", escape_attr(&bundle.theme_id), escape_attr(&sum)));
    }
    let mut seen: Vec<&str> = Vec::new();
    let mut css = String::new();
    for k in kinds {
        if seen.contains(k) {
            continue;
        }
        seen.push(k);
        if let Some(def) = theme.sections.get(*k).filter(|d| !d.css.is_empty()) {
            if !css.is_empty() {
                css.push('\n');
            }
            css.push_str(&def.css);
        }
    }
    if !css.is_empty() {
        out.push_str(&format!("<style data-sections>{}</style>", css.replace("</style", "<\\/style")));
    }
    out
}

/// The page hook (`render/mod.rs` `render_group`): a template item whose section has a
/// `.section` file is drawn here — (wrapper, output); None leaves it to the Liquid path.
pub async fn draw(page: &Arc<PageRender>, section: &SectionInput, props: &LValue, location: &str, data: &dyn PassData) -> Option<((String, String, String), SectionOut)> {
    let theme = super::theme::for_bundle(&page.bundle).filter(|t| t.has(&section.kind))?;
    let shopify = crate::liquid::theme::render::section_wrapper(&page.bundle, &section.id, &section.kind, location);
    let wrap = wrapper(&page.bundle, shopify, &section.id, &theme.sections[&section.kind].scope);
    Some((wrap, section_complete(page, &theme, section, props, data).await))
}

/// `page_head` for a page's template items (`LiquidSection` items, in order).
pub fn page_head_for(bundle: &ThemeBundle, items: &[&serde_json::Value]) -> String {
    let Some(theme) = super::theme::for_bundle(bundle) else { return String::new() };
    let kinds: Vec<&str> = items.iter().filter_map(|i| i.pointer("/props/sectionType").and_then(|k| k.as_str())).collect();
    page_head(bundle, &theme, &kinds)
}
