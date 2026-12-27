//! Rendering an imported theme's sections, static sections, theme blocks, app blocks and layout.
//! Port of `packages/core/src/theme-import/render.ts` (`sectionBlocks`, `sectionObject`,
//! `sectionWrapper`, `renderLiquidSection`, `withHooks`, `renderLiquidLayout` and the layout
//! split), `settings-values.ts` (`liquidSettings`, `dynamicSettings`, the plain setting types) and
//! `fields.ts` (`shopifySectionId`, `liquidPlacement`).
//!
//! What a page brings is a `PageRender`: the bundle and its engine, the page's globals, the
//! request's runtime (`ThemeRuntime`, read by the filters), a `SettingValues` that turns stored
//! resource settings (products, images, colours...) into drops (`settings::DataSettingValues`),
//! and the editor/reviews flags. A `PageRender` is one page context: its renders share the page's
//! time budget (`passes::RenderBudget`, 6 s), its trace (cart/customer/clock reads, failures) and
//! the fonts they asked for. `render_section`/`render_layout` render one pass with what the page
//! has; `render_section_complete`/`render_layout_complete` loop over the page's lazy data
//! (`passes::render_until_complete`). Every outermost render's HTML goes through
//! `srcset::honest_srcsets`, as TS `renderBounded` does.

use super::app_blocks::{app_block_html, liquid_block_type};
use super::bundle::{engine_for, schema_field, schema_of, EngineEntry, ThemeBundle};
use super::passes::{render_until_complete, PassData, RenderBudget, RenderTrace};
use crate::liquid::drops::font::FontDrop;
use crate::liquid::srcset::honest_srcsets;
use super::schema::{field, field_str, is_value_setting, setting_defaults, settings_list};
use crate::liquid::context::{read_property, Context};
use crate::liquid::engine::{render_nodes, render_to_string};
use crate::liquid::error::{Error, Result};
use crate::liquid::lexer::Tokenizer;
use crate::liquid::tags::sections::{LiquidHooks, BLOCK_DEPTH, BLOCK_PARENT, MAX_BLOCK_DEPTH};
use crate::liquid::tags::shopify::escape_attr;
use crate::liquid::value::*;
use indexmap::IndexMap;
use regex::Regex;
use std::any::Any;
use std::collections::BTreeSet;
use std::sync::{Arc, Mutex, OnceLock};

/// One stored block (`LiquidBlockInput` / `LiquidBlockItem`).
#[derive(Clone, Default)]
pub struct BlockInput {
    pub id: String,
    pub kind: String,
    pub settings: Obj,
    pub disabled: bool,
    pub is_static: bool,
    pub blocks: Vec<BlockInput>,
}

/// One placed section (`LiquidSectionInput`). `location` is `template` or the group name.
#[derive(Clone, Default)]
pub struct SectionInput {
    pub id: String,
    pub kind: String,
    pub settings: Obj,
    pub blocks: Vec<BlockInput>,
    pub location: String,
    pub index: usize,
}

/// Stored resource settings as the drops a theme reads (`liquidSettingValue` for `image_picker`,
/// `product`, `product_list`, `collection`, `collection_list`, `link_list`, `blog`, `article`,
/// `page`, `color`, `color_scheme`, `color_scheme_group`, `font_picker`, `video`). The page-data
/// layer implements it; `None` for a type means "not mine" (the plain rules below apply).
pub trait SettingValues: Send + Sync {
    fn value(&self, setting_type: &str, value: &Value, theme_settings: &Value) -> Option<Value>;
}

/// No page data: resource settings read as nil (what TS gives before the data pass has them).
pub struct NoSettingValues;

impl SettingValues for NoSettingValues {
    fn value(&self, _: &str, _: &Value, _: &Value) -> Option<Value> {
        None
    }
}

fn re(cell: &'static OnceLock<Regex>, src: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(src).expect("render regex"))
}

/// Shopify's resource links (`shopify://collections/x`) as our paths (`shopifyUrlToPath`).
pub fn shopify_url_to_path(value: &str) -> String {
    static R: OnceLock<Regex> = OnceLock::new();
    let Some(c) = re(&R, r"^shopify://(products|collections|pages|blogs|articles|search|policies)/?([\s\S]*)$").captures(value)
    else {
        return value.to_string();
    };
    let kind = &c[1];
    let rest = c.get(2).map_or("", |m| m.as_str());
    match kind {
        "search" => "/search".into(),
        "policies" => format!("/policies/{rest}"),
        "articles" => format!("/blogs/{rest}"),
        _ => format!("/{kind}/{rest}"),
    }
}

/// A `video_url` setting: `{ type: 'youtube', id, url }`.
fn video_url(value: &str) -> Value {
    static YT: OnceLock<Regex> = OnceLock::new();
    static VIMEO: OnceLock<Regex> = OnceLock::new();
    if value.is_empty() {
        return Value::Null;
    }
    let mut o = Obj::new();
    if let Some(c) = re(&YT, r"(?:youtu\.be/|youtube\.com/(?:watch\?v=|embed/|shorts/))([A-Za-z0-9_-]{6,})").captures(value) {
        o.insert("type", Value::from("youtube"));
        o.insert("id", Value::from(&c[1]));
    } else if let Some(c) = re(&VIMEO, r"vimeo\.com/(?:video/)?([0-9]+)").captures(value) {
        o.insert("type", Value::from("vimeo"));
        o.insert("id", Value::from(&c[1]));
    } else {
        o.insert("type", Value::Null);
        o.insert("id", Value::Null);
    }
    o.insert("url", Value::from(value));
    Value::from(o)
}

/// A setting connected to a resource (`{{ closest.product }}`), filled in per render.
pub fn is_dynamic_source(v: &Value) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    match v {
        Value::Str(s) => re(&R, r"\{\{\s*(?:closest|product|collection|article|blog|page)\b").is_match(s) && !s.contains("{%"),
        _ => false,
    }
}

/// One stored setting as the theme reads it (`liquidSettingValue`).
pub fn liquid_setting_value(setting: &Value, value: &Value, data: &dyn SettingValues, theme_settings: &Value) -> Value {
    let t = field_str(setting, "type").unwrap_or("");
    if let Some(v) = data.value(t, value, theme_settings) {
        return v;
    }
    let text = value.as_str().unwrap_or("");
    match t {
        "url" => {
            if text.is_empty() {
                Value::Null
            } else {
                Value::from(shopify_url_to_path(text))
            }
        }
        "video_url" => video_url(text),
        "product_list" | "collection_list" | "color_scheme_group" => Value::from(Vec::<Value>::new()),
        "color_scheme" => Value::from(text),
        "image_picker" | "product" | "collection" | "link_list" | "blog" | "article" | "page" | "color" | "font_picker"
        | "video" | "metaobject" | "metaobject_list" => Value::Null,
        _ => value.clone(),
    }
}

/// Every setting a schema declares, defaults filled in, values typed for Liquid (`liquidSettings`).
pub fn liquid_settings(schema: &[Value], values: &Obj, data: &dyn SettingValues, theme_settings: &Value) -> Obj {
    let mut merged = setting_defaults(schema);
    for (k, v) in values.iter() {
        merged.insert(k.clone(), v.clone());
    }
    let mut out = merged.clone();
    for s in schema.iter().filter(|s| is_value_setting(s)) {
        let id = field_str(s, "id").unwrap_or_default();
        let value = merged.get(id).cloned().unwrap_or_default();
        // Filled in per render (`dynamic_settings`): a product card reads its own product.
        if !is_dynamic_source(&value) {
            out.insert(id, liquid_setting_value(s, &value, data, theme_settings));
        }
    }
    out
}

/// Settings with dynamic sources filled in (`dynamicSettings`): a whole `{{ closest.product }}`
/// gives the resource itself, text with one inside gives text. `ctx` is the render they read.
pub fn dynamic_settings(settings: &Obj, ctx: &mut Context) -> Result<Obj> {
    static WHOLE: OnceLock<Regex> = OnceLock::new();
    let mut out = settings.clone();
    for (key, value) in settings.iter() {
        if !is_dynamic_source(value) {
            continue;
        }
        let s = value.as_str().unwrap_or("");
        let v = match re(&WHOLE, r"^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$").captures(s) {
            Some(c) => Tokenizer::from_str(&c[1]).read_filtered_value()?.eval(ctx)?,
            None => {
                let tpl = ctx.engine.parse(s)?;
                Value::from(render_to_string(&tpl.nodes, ctx)?)
            }
        };
        out.insert(key.clone(), v);
    }
    Ok(out)
}

/// A stable 14-digit number per template or group (`locationNumber`).
fn location_number(location: &str) -> String {
    let mut h: u32 = 2166136261;
    for ch in location.chars() {
        let unit = ch.encode_utf16(&mut [0u16; 2])[0] as u32;
        h = (h ^ unit).wrapping_mul(16777619);
    }
    (29_000_000_000_000u64 + (h as u64 % 1_000_000_000_000)).to_string()
}

/// Shopify's `section.id` for a section placed by a JSON template or group
/// (`template--<n>__hero`, `sections--<n>__header`).
pub fn shopify_section_id(key: &str, location: &str) -> String {
    let prefix = if location == "template" { "template" } else { "sections" };
    format!("{prefix}--{}__{key}", location_number(location))
}

/// Props a `LiquidSection` keeps for itself; a theme setting with one of these ids is prefixed.
const RESERVED: [&str; 10] =
    ["id", "puck", "editMode", "sectionType", "sectionKey", "_name", "blocks", "resolved", "_hidden", "_aboveFold"];

pub fn setting_prop_key(id: &str) -> String {
    if RESERVED.contains(&id) {
        format!("setting_{id}")
    } else {
        id.to_string()
    }
}

/// A Puck props id for a section key (`liquidSectionId`).
pub fn liquid_section_id(key: &str) -> String {
    static R: OnceLock<Regex> = OnceLock::new();
    let clean = re(&R, r"[^A-Za-z0-9_-]").replace_all(key, "-").into_owned();
    let id = format!("LiquidSection-{clean}");
    if id.encode_utf16().count() <= 80 {
        return id;
    }
    let tail: String = {
        let c: Vec<char> = clean.chars().collect();
        c[c.len().saturating_sub(4)..].iter().collect()
    };
    format!("{}-{}{tail}", id.chars().take(71).collect::<String>(), radix36(clean.encode_utf16().count()))
}

fn radix36(mut n: usize) -> String {
    const D: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 {
        return "0".into();
    }
    let mut s = Vec::new();
    while n > 0 {
        s.push(D[n % 36]);
        n /= 36;
    }
    s.reverse();
    String::from_utf8(s).unwrap_or_default()
}

/// The section key Shopify's `section.id` ends in (`liquidSectionKey`).
pub fn liquid_section_key(props: &Value) -> String {
    static R: OnceLock<Regex> = OnceLock::new();
    let key = field_str(props, "sectionKey").unwrap_or("");
    let id = field_str(props, "id").unwrap_or("");
    if !key.is_empty() && id == liquid_section_id(key) {
        return key.to_string();
    }
    let derived = re(&R, r"[^A-Za-z0-9_-]").replace_all(&id.replacen("LiquidSection-", "", 1), "").into_owned();
    let chars: Vec<char> = derived.chars().collect();
    let tail: String = chars[chars.len().saturating_sub(40)..].iter().collect();
    if !tail.is_empty() {
        tail
    } else if !key.is_empty() {
        key.to_string()
    } else {
        "section".into()
    }
}

fn block_items(raw: Option<&Value>, depth: usize) -> Vec<BlockInput> {
    let Some(Value::Array(items)) = raw else { return Vec::new() };
    if depth >= MAX_BLOCK_DEPTH {
        return Vec::new();
    }
    items
        .iter()
        .enumerate()
        .filter_map(|(i, b)| {
            let Value::Object(_) = b else { return None };
            let kind = field_str(b, "type")?.to_string();
            Some(BlockInput {
                id: match field_str(b, "id") {
                    Some(id) if !id.is_empty() => id.to_string(),
                    _ => format!("block_{i}"),
                },
                kind,
                disabled: matches!(field(b, "disabled"), Some(Value::Bool(true))),
                is_static: matches!(field(b, "static"), Some(Value::Bool(true))),
                settings: match field(b, "settings") {
                    Some(Value::Object(o)) => o.as_ref().clone(),
                    _ => Obj::new(),
                },
                blocks: block_items(field(b, "blocks"), depth + 1),
            })
        })
        .collect()
}

/// A `LiquidSection`'s Puck props as the engine's input (`liquidPlacement`).
pub fn liquid_placement(bundle: &ThemeBundle, props: &Value, location: &str, index: usize) -> SectionInput {
    let kind = field_str(props, "sectionType").unwrap_or("").to_string();
    let schema = settings_list(schema_of(bundle.sections.get(&kind)));
    let mut settings = Obj::new();
    for s in schema.iter().filter(|s| is_value_setting(s)) {
        let id = field_str(s, "id").unwrap_or_default();
        if let Some(v) = field(props, &setting_prop_key(id)) {
            settings.insert(id, v.clone());
        }
    }
    SectionInput {
        id: shopify_section_id(&liquid_section_key(props), location),
        kind,
        settings,
        blocks: block_items(field(props, "blocks"), 0),
        location: location.to_string(),
        index,
    }
}

/// Shopify's wrapper around every section (`sectionWrapper`): (tag, id, class).
pub fn section_wrapper(bundle: &ThemeBundle, id: &str, kind: &str, location: &str) -> (String, String, String) {
    static TAG: OnceLock<Regex> = OnceLock::new();
    let file = bundle.sections.get(kind);
    let group = if location != "template" { format!(" shopify-section-group-{location}") } else { String::new() };
    let extra = match schema_field(file, "class") {
        Some(Value::Str(c)) if !c.is_empty() => format!(" {c}"),
        _ => String::new(),
    };
    let tag = match schema_field(file, "tag") {
        Some(Value::Str(t)) if re(&TAG, r"^(div|section|article|aside|header|footer|nav)$").is_match(t) => t.to_string(),
        _ => "div".into(),
    };
    (tag, format!("shopify-section-{id}"), format!("shopify-section{group}{extra}"))
}

/// The request's side of a render: what `LiquidPageContext` carries into `render.ts`.
pub struct PageRender {
    pub bundle: Arc<ThemeBundle>,
    pub entry: Arc<EngineEntry>,
    /// The page's globals (`shop`, `settings`, `product`, `request`...), a plain object.
    pub globals: Obj,
    /// `ThemeRuntime` (or another runtime the filters read), shared by every render of the page.
    pub runtime: Option<Arc<dyn Any + Send + Sync>>,
    pub data: Arc<dyn SettingValues>,
    /// The editor canvas (`request.designMode`): app blocks we cannot draw show a placeholder.
    pub design_mode: bool,
    /// The Reviews data pass has run (`cache.judgeme()`): review slots print.
    pub reviews_ready: bool,
    /// Render time the page has used (`ctx.budget`).
    pub budget: RenderBudget,
    /// What every render of this page read so far (cart, customer, clock) and whether one failed.
    trace: Mutex<RenderTrace>,
    /// Theme fonts any render of this page asked for (`ctx.runtime.fonts`), first use first.
    fonts: Mutex<Vec<String>>,
    /// `globals` shared, made on first use (the section engine reads it in every section instead
    /// of copying the map). Pages do not change their globals once rendering starts.
    shared_globals: std::sync::OnceLock<Arc<Obj>>,
}

/// One render's output and what it noted.
pub struct RenderOut {
    pub html: String,
    pub stub_hits: BTreeSet<String>,
    pub clock_read: bool,
    pub fonts: Vec<String>,
    /// Read the `customer` global (TS `onCustomer`).
    pub customer_read: bool,
    /// Read the `cart` global.
    pub cart_read: bool,
}

impl RenderOut {
    /// This render's reads as a trace (not failed: it rendered).
    pub fn trace(&self) -> RenderTrace {
        RenderTrace { cart: self.cart_read, customer: self.customer_read, clock: self.clock_read, failed: false }
    }
}

/// A section rendered with the page's data loop: its HTML (a comment if it failed) and what it read.
pub struct SectionOut {
    pub html: String,
    pub trace: RenderTrace,
}

/// The hooks for one render (`withHooks`); `groups` adds the layout's group markers.
struct Hooks {
    page: Arc<PageRender>,
    groups: bool,
}

fn obj_value(v: &Value) -> Obj {
    match v {
        Value::Object(o) => o.as_ref().clone(),
        Value::Drop(d) => {
            let mut o = Obj::new();
            for k in d.keys() {
                let val = d.get(&k);
                o.insert(k, val);
            }
            o
        }
        _ => Obj::new(),
    }
}

impl PageRender {
    pub fn new(
        bundle: Arc<ThemeBundle>,
        globals: Obj,
        runtime: Option<Arc<dyn Any + Send + Sync>>,
        data: Arc<dyn SettingValues>,
    ) -> PageRender {
        let entry = engine_for(&bundle);
        PageRender {
            bundle,
            entry,
            globals,
            runtime,
            data,
            design_mode: false,
            reviews_ready: false,
            budget: RenderBudget::new(),
            trace: Mutex::new(RenderTrace::default()),
            fonts: Mutex::new(Vec::new()),
            shared_globals: std::sync::OnceLock::new(),
        }
    }

    /// A bit of Liquid run for the section engine (`content_for` in a converted section): the
    /// page's hooks, runtime and globals, `env` as its variables, with what it read noted on the
    /// page as `render_top` notes it. Not timed on the page budget: the calling section already is.
    pub fn render_liquid_fragment(self: &Arc<Self>, source: &str, env: Obj) -> Result<String> {
        let tpl = self.entry.parsed(&format!("jinja-fragment:{source}"), source)?;
        let engine = &self.entry.engine;
        let mut ctx = Context::new(engine, env, self.globals_value());
        ctx.runtime = self.runtime.clone();
        ctx.hooks = Some(Arc::new(Hooks { page: self.clone(), groups: false }));
        let mut out = tpl.emitter(engine.limits.output_chars);
        let rendered = render_nodes(&tpl.nodes, &mut ctx, &mut out);
        tpl.note_output(&out);
        self.note(RenderTrace { cart: ctx.cart_read.get(), customer: ctx.customer_read.get(), clock: ctx.clock_read, failed: false });
        {
            let mut fonts = self.fonts.lock().unwrap_or_else(|e| e.into_inner());
            for f in &ctx.fonts {
                if !fonts.contains(f) {
                    fonts.push(f.clone());
                }
            }
        }
        rendered?;
        Ok(out.buf)
    }

    /// The page's globals, shared (copied once per page, not once per section).
    pub fn shared_globals(&self) -> Arc<Obj> {
        self.shared_globals.get_or_init(|| Arc::new(self.globals.clone())).clone()
    }

    /// What every render of this page read so far (for the page cache: `keepable`, `ttl`).
    pub fn trace(&self) -> RenderTrace {
        *self.trace.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub(crate) fn note(&self, t: RenderTrace) {
        self.trace.lock().unwrap_or_else(|e| e.into_inner()).merge(t);
    }

    /// Every theme font the page's renders asked for, as `FontDrop`s (TS `LiquidLayoutParts.fonts`).
    pub fn fonts(&self) -> Vec<FontDrop> {
        self.fonts.lock().unwrap_or_else(|e| e.into_inner()).iter().map(|h| FontDrop::new(h)).collect()
    }

    fn theme_settings(&self) -> &Value {
        &self.bundle.settings
    }

    /// Liquid-ready blocks (`sectionBlocks`): settings typed by the block schema, disabled ones
    /// left out (a disabled static block stays listed), app blocks typed `@app`.
    pub fn section_blocks(&self, schema: Option<&Value>, blocks: &[BlockInput]) -> Vec<Value> {
        blocks
            .iter()
            .filter(|b| (b.is_static || !b.disabled) && !b.kind.starts_with("@app"))
            .map(|b| {
                let local = match schema.and_then(|s| field(s, "blocks")) {
                    Some(Value::Array(list)) => list.iter().find(|s| field_str(s, "type") == Some(b.kind.as_str())).cloned(),
                    _ => None,
                };
                let block_schema = match local.as_ref().and_then(|l| field(l, "settings")) {
                    Some(Value::Array(a)) => a.as_ref().clone(),
                    _ => settings_list(schema_of(self.bundle.blocks.get(&b.kind))),
                };
                let mut o = Obj::new();
                o.insert("id", Value::from(b.id.as_str()));
                liquid_block_type(&b.kind, &mut o);
                o.insert(
                    "settings",
                    Value::from(liquid_settings(&block_schema, &b.settings, &*self.data, self.theme_settings())),
                );
                o.insert("shopify_attributes", Value::from(format!("data-block-id=\"{}\"", escape_attr(&b.id))));
                o.insert("static", Value::Bool(b.is_static));
                o.insert("disabled", Value::Bool(b.disabled));
                o.insert("blocks", Value::from(self.section_blocks(schema, &b.blocks)));
                Value::from(o)
            })
            .collect()
    }

    /// The `section` object a section's Liquid reads (`sectionObject`).
    pub fn section_object(&self, section: &SectionInput) -> Obj {
        let schema = schema_of(self.bundle.sections.get(&section.kind));
        let mut o = Obj::new();
        o.insert("id", Value::from(section.id.as_str()));
        o.insert("index", Value::Num(section.index as f64 + 1.0));
        o.insert("index0", Value::Num(section.index as f64));
        o.insert("location", Value::from(section.location.as_str()));
        o.insert(
            "settings",
            Value::from(liquid_settings(&settings_list(schema), &section.settings, &*self.data, self.theme_settings())),
        );
        o.insert("blocks", Value::from(self.section_blocks(schema, &section.blocks)));
        o
    }

    fn globals_value(&self) -> Value {
        Value::from(self.globals.clone())
    }

    /// An outermost render with this page's runtime and hooks (`renderBounded`, not nested): held
    /// to `min(renderMs, page time left)`, its time added to the page's, its HTML through
    /// `honest_srcsets` once (nested renders are inside it already).
    pub(crate) fn render_top(self: &Arc<Self>, key: &str, source: &str, env: Obj, groups: bool) -> Result<RenderOut> {
        let tpl = self.entry.parsed(key, source)?;
        let engine = &self.entry.engine;
        let (started, deadline) = self.budget.start(engine.limits.render_time)?;
        let mut ctx = Context::new(engine, env, self.globals_value());
        ctx.set_deadline(deadline);
        ctx.runtime = self.runtime.clone();
        ctx.hooks = Some(Arc::new(Hooks { page: self.clone(), groups }));
        let mut out = tpl.emitter(engine.limits.output_chars);
        let rendered = render_nodes(&tpl.nodes, &mut ctx, &mut out);
        tpl.note_output(&out);
        self.budget.finish(started);
        // Reads count even when the render then failed: TS calls `onClock`/`onCustomer` as they happen.
        self.note(RenderTrace {
            cart: ctx.cart_read.get(),
            customer: ctx.customer_read.get(),
            clock: ctx.clock_read,
            failed: false,
        });
        {
            let mut fonts = self.fonts.lock().unwrap_or_else(|e| e.into_inner());
            for f in &ctx.fonts {
                if !fonts.contains(f) {
                    fonts.push(f.clone());
                }
            }
        }
        rendered?;
        Ok(RenderOut {
            html: honest_srcsets(&out.buf),
            customer_read: ctx.customer_read.get(),
            cart_read: ctx.cart_read.get(),
            stub_hits: ctx.stub_hits,
            clock_read: ctx.clock_read,
            fonts: ctx.fonts,
        })
    }

    /// `section_object` with the section's dynamic sources filled in (`dynamic_settings`): a
    /// `{{ closest.product }}` setting reads the page's resource. What the section's code sees.
    pub fn section_object_filled(&self, section: &SectionInput) -> Result<Obj> {
        let placed = self.section_object(section);
        let mut closest = Obj::new();
        for key in ["product", "collection", "article", "blog", "page"] {
            closest.insert(key, self.globals.get(key).cloned().unwrap_or_default());
        }
        let mut scope = Obj::new();
        scope.insert("closest", Value::from(closest));
        let settings = {
            let mut c = Context::new(&self.entry.engine, scope, Value::from(Obj::new()));
            c.runtime = self.runtime.clone();
            dynamic_settings(&obj_value(placed.get("settings").unwrap_or(&Value::Undefined)), &mut c)?
        };
        let mut sec = placed;
        sec.insert("settings", Value::from(settings));
        Ok(sec)
    }

    /// One section's inner HTML (`renderLiquidSection`; the caller draws `section_wrapper`).
    pub fn render_section_result(self: &Arc<Self>, section: &SectionInput) -> Result<RenderOut> {
        let Some(def) = self.bundle.sections.get(&section.kind) else {
            return Err(Error::render(format!("section {} is not in this theme", section.kind)));
        };
        let sec = self.section_object_filled(section)?;
        let mut env = Obj::new();
        env.insert("section", Value::from(sec));
        self.render_top(&format!("sections/{}.liquid", section.kind), &def.source.clone(), env, false)
    }

    /// `renderLiquidSection` for one pass: a missing section or one that fails renders a comment instead.
    pub fn render_section(self: &Arc<Self>, section: &SectionInput) -> String {
        if !self.bundle.sections.contains_key(&section.kind) {
            return format!("<!-- section {} is not in this theme -->", escape_attr(&section.kind));
        }
        match self.render_section_result(section) {
            Ok(r) => r.html,
            Err(_) => {
                self.note(RenderTrace { failed: true, ..Default::default() });
                format!("<!-- section {} could not render -->", escape_attr(&section.kind))
            }
        }
    }

    /// `renderLiquidSection`: renders until `data` has everything the section asked for
    /// (`renderUntilComplete`), a comment if it fails. `trace.failed` also when passes ran out
    /// with data still missing.
    pub async fn render_section_complete(self: &Arc<Self>, section: &SectionInput, data: &dyn PassData) -> SectionOut {
        if !self.bundle.sections.contains_key(&section.kind) {
            return SectionOut {
                html: format!("<!-- section {} is not in this theme -->", escape_attr(&section.kind)),
                trace: RenderTrace::default(),
            };
        }
        let mut trace = RenderTrace::default();
        let result = render_until_complete(data, || {
            let r = self.render_section_result(section);
            if let Ok(out) = &r {
                trace.merge(out.trace());
            }
            r
        })
        .await;
        trace.failed |= data.missing();
        let html = match result {
            Ok(r) => r.html,
            Err(_) => {
                trace.failed = true;
                format!("<!-- section {} could not render -->", escape_attr(&section.kind))
            }
        };
        self.note(RenderTrace { failed: trace.failed, ..Default::default() });
        SectionOut { html, trace }
    }

    /// A static section's settings: `settings_data.json` keeps them under `sections`.
    fn static_section_settings(&self, kind: &str) -> Obj {
        let stored = field(self.theme_settings(), "sections").and_then(|s| field(s, kind)).and_then(|s| field(s, "settings"));
        match stored {
            Some(Value::Object(o)) => o.as_ref().clone(),
            _ => Obj::new(),
        }
    }

    fn render_layout_pass(self: &Arc<Self>, layout: &str) -> Result<RenderOut> {
        let mut env = Obj::new();
        env.insert("content_for_layout", Value::from(MARK_CONTENT));
        self.render_top("layout/theme.liquid", layout, env, true)
    }

    /// The layout rendered around markers and split into the parts around `<main>`
    /// (`renderLiquidLayout`), one pass. A layout that fails gives empty parts. `fonts` are every
    /// font the page's renders asked for so far, the layout's last.
    pub fn render_layout(self: &Arc<Self>) -> LayoutParts {
        let Some(layout) = self.bundle.layout.clone() else { return LayoutParts::default() };
        match self.render_layout_pass(&layout) {
            Ok(r) => split_layout(&r.html, self.fonts()),
            Err(_) => {
                self.note(RenderTrace { failed: true, ..Default::default() });
                LayoutParts::default()
            }
        }
    }

    /// `renderLiquidLayout` with the page's data loop (`renderUntilComplete`).
    pub async fn render_layout_complete(self: &Arc<Self>, data: &dyn PassData) -> LayoutParts {
        let Some(layout) = self.bundle.layout.clone() else { return LayoutParts::default() };
        match render_until_complete(data, || self.render_layout_pass(&layout)).await {
            Ok(r) => {
                if data.missing() {
                    self.note(RenderTrace { failed: true, ..Default::default() });
                }
                split_layout(&r.html, self.fonts())
            }
            Err(_) => {
                self.note(RenderTrace { failed: true, ..Default::default() });
                LayoutParts::default()
            }
        }
    }
}

/// Runs `tpl` nested inside `ctx` (`renderBounded` nested: same budget, its own scope).
fn render_nested(
    ctx: &mut Context,
    key: &str,
    source: &str,
    entry: &EngineEntry,
    env: Obj,
    globals: Value,
    hooks: Option<Arc<dyn LiquidHooks>>,
) -> Result<String> {
    if ctx.depth >= 64 {
        return Err(Error::limit("render nested too deep"));
    }
    let tpl = entry.parsed(key, source)?;
    let mut child = ctx.nested(env, globals);
    if hooks.is_some() {
        child.hooks = hooks;
    }
    let mut out = tpl.emitter(ctx.engine.limits.output_chars);
    let r = render_nodes(&tpl.nodes, &mut child, &mut out);
    tpl.note_output(&out);
    ctx.absorb(child);
    r.map(|_| out.buf)
}

impl LiquidHooks for Hooks {
    fn render_static_section(&self, ctx: &mut Context, kind: &str) -> Option<Result<String>> {
        let page = &self.page;
        let Some(def) = page.bundle.sections.get(kind) else { return Some(Ok(String::new())) };
        let section = SectionInput {
            id: kind.to_string(),
            kind: kind.to_string(),
            settings: page.static_section_settings(kind),
            blocks: Vec::new(),
            location: "template".into(),
            index: 0,
        };
        let (tag, id, class) = section_wrapper(&page.bundle, &section.id, kind, &section.location);
        let mut env = Obj::new();
        env.insert("section", Value::from(page.section_object(&section)));
        // `withHooks(ctx)`: the plain hooks, never the layout's group markers.
        let hooks: Arc<dyn LiquidHooks> = Arc::new(Hooks { page: page.clone(), groups: false });
        let html = render_nested(
            ctx,
            &format!("sections/{kind}.liquid"),
            &def.source,
            &page.entry,
            env,
            page.globals_value(),
            Some(hooks),
        );
        Some(html.map(|h| format!("<{tag} id=\"{id}\" class=\"{class}\">{h}</{tag}>")))
    }

    fn render_group(&self, _ctx: &mut Context, name: &str) -> Option<Result<String>> {
        if !self.groups {
            return None;
        }
        let mark = if name.starts_with("header") {
            MARK_HEADER
        } else if name.starts_with("footer") {
            MARK_FOOTER
        } else {
            ""
        };
        Some(Ok(mark.to_string()))
    }

    fn render_app_block(&self, _ctx: &mut Context, block: &Value) -> Option<String> {
        Some(app_block_html(block, self.page.design_mode, self.page.reviews_ready))
    }

    fn render_theme_block(&self, ctx: &mut Context, block: &Value, section: &Value, depth: usize, extras: Obj) -> Option<Result<String>> {
        let page = &self.page;
        let kind = match read_property(block, &Value::from("type")) {
            Value::Str(s) => s.to_string(),
            _ => String::new(),
        };
        let def = if kind.is_empty() { None } else { page.bundle.blocks.get(&kind) };
        // An app block (`shopify://apps/…`) is not theme code: one of our apps may draw it.
        let Some(def) = def else { return Some(Ok(app_block_html(block, page.design_mode, page.reviews_ready))) };
        let run = |ctx: &mut Context| -> Result<String> {
            // The block's own scope: its `content_for 'blocks'` lists its children, one level deeper.
            let mut scope = extras.clone();
            scope.insert("section", section.clone());
            scope.insert(BLOCK_DEPTH, Value::Num(depth as f64));
            // A static block the template never saved runs on its schema's defaults.
            let stored = if js_truthy_value(&read_property(block, &Value::from("unplaced"))) {
                liquid_settings(&settings_list(def.schema.as_ref()), &Obj::new(), &*page.data, page.theme_settings())
            } else {
                obj_value(&read_property(block, &Value::from("settings")))
            };
            let settings = {
                let mut spawn = ctx.nested(scope.clone(), ctx.globals.clone());
                let s = dynamic_settings(&stored, &mut spawn);
                ctx.absorb(spawn);
                s?
            };
            let mut own = obj_value(block);
            own.insert("settings", Value::from(settings));
            let own = Value::from(own);
            let mut block_scope = scope;
            block_scope.insert("block", own.clone());
            block_scope.insert(BLOCK_PARENT, own.clone());
            // Shopify's `block`, `section` and `closest` reach the block's snippets too.
            let mut globals = obj_value(&ctx.globals);
            globals.insert("block", own);
            globals.insert("section", section.clone());
            globals.insert("closest", extras.get("closest").cloned().unwrap_or_default());
            render_nested(ctx, &format!("blocks/{kind}.liquid"), &def.source, &page.entry, block_scope, Value::from(globals), None)
        };
        Some(run(ctx))
    }
}

fn js_truthy_value(v: &Value) -> bool {
    crate::liquid::filters::array::js_truthy(v)
}

/// Where `{% sections %}` and `content_for_layout` sit in the rendered layout.
pub const MARK_HEADER: &str = "<!--liquid:header-group-->";
pub const MARK_FOOTER: &str = "<!--liquid:footer-group-->";
pub const MARK_CONTENT: &str = "<!--liquid:content-->";

/// The page shell around the sections (`LiquidLayoutParts`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct LayoutParts {
    /// `<head>` contents minus title/meta/canonical (the storefront owns SEO).
    pub head: String,
    pub html_attrs: IndexMap<String, String>,
    pub body_attrs: IndexMap<String, String>,
    /// Body markup before the header group.
    pub before_header: String,
    /// The element the theme wraps its header group in, if any: (tag, attrs).
    pub header_wrapper: Option<(String, IndexMap<String, String>)>,
    /// Body markup after the footer group.
    pub after_footer: String,
    pub main_attrs: IndexMap<String, String>,
    /// Theme fonts the page's renders asked for (`font_face`/`font_url`), the layout loads them
    /// (`google_fonts_href`).
    pub fonts: Vec<FontDrop>,
    /// The theme's favicon (`<link rel="icon">` in its head).
    pub favicon: Option<String>,
}

/// Longest attribute text read from `<html>`, `<body>` or `<main>`.
const ATTRS_MAX: usize = 10_000;

fn attrs_of(tag: &str) -> IndexMap<String, String> {
    static R: OnceLock<Regex> = OnceLock::new();
    let cut: String = tag.chars().take(ATTRS_MAX).collect();
    let mut out = IndexMap::new();
    for m in re(&R, r#"([A-Za-z0-9_:-]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?"#).captures_iter(&cut) {
        let name = m[1].to_lowercase();
        if name == "html" || name == "body" || name == "main" {
            continue;
        }
        let v = m.get(3).or(m.get(4)).or(m.get(5)).map_or("", |x| x.as_str()).to_string();
        out.insert(name, v);
    }
    out
}

struct OpenTag {
    start: usize,
    end: usize,
    attrs: String,
}

/// The first `<name …>` at or after `from`.
fn open_tag(html: &str, name: &str, from: usize) -> Option<OpenTag> {
    let r = Regex::new(&format!(r"(?i)<{name}(?-u:\b)")).ok()?;
    let m = r.find_at(html, from.min(html.len()))?;
    let close = html[m.start()..].find('>')? + m.start();
    Some(OpenTag { start: m.start(), end: close + 1, attrs: html[m.end()..close].to_string() })
}

/// Where `</name>` starts, at or after `from`.
fn close_tag(html: &str, name: &str, from: usize) -> Option<usize> {
    let r = Regex::new(&format!(r"(?i)</{name}>")).ok()?;
    r.find_at(html, from.min(html.len())).map(|m| m.start())
}

/// The first `<link rel="icon">` (or `shortcut icon`) in the head, as its `href`.
/// `googleFontsHref`: a Google Fonts stylesheet for the theme's Shopify fonts (same families,
/// served by Google); `None` when every font is a system one.
pub fn google_fonts_href(fonts: &[FontDrop]) -> Option<String> {
    let mut families: IndexMap<String, BTreeSet<String>> = IndexMap::new();
    for f in fonts.iter().filter(|f| !f.system) {
        let axis = format!("{},{}", if f.style == "italic" { 1 } else { 0 }, crate::liquid::value::num_to_string(f.weight));
        families.entry(f.family.clone()).or_default().insert(axis);
    }
    if families.is_empty() {
        return None;
    }
    let query: Vec<String> = families
        .iter()
        .map(|(family, axes)| {
            // `[...axes].sort()`: string order, which a BTreeSet of strings already is.
            let list: Vec<&String> = axes.iter().collect();
            let italic = list.iter().any(|a| a.starts_with('1'));
            let spec = if italic {
                format!("ital,wght@{}", list.iter().map(|a| a.as_str()).collect::<Vec<_>>().join(";"))
            } else {
                format!("wght@{}", list.iter().map(|a| a.split(',').nth(1).unwrap_or("")).collect::<Vec<_>>().join(";"))
            };
            let name = crate::liquid::filters::url::encode_uri_component(family).replace("%20", "+");
            format!("family={name}:{spec}")
        })
        .collect();
    Some(format!("https://fonts.googleapis.com/css2?{}&display=swap", query.join("&")))
}

pub fn head_favicon(head: &str) -> Option<String> {
    static ICON: OnceLock<Regex> = OnceLock::new();
    let mut tag = open_tag(head, "link", 0);
    while let Some(t) = tag {
        let attrs = attrs_of(&t.attrs);
        let rel = attrs.get("rel").map(|s| s.to_lowercase()).unwrap_or_default();
        let href = attrs.get("href").map(|s| s.trim().replace("&amp;", "&")).unwrap_or_default();
        if rel.split_whitespace().any(|r| r == "icon") && re(&ICON, r#"(?i)^(?:https?://|/)[^\s"'<>\\`]+$"#).is_match(&href) {
            return Some(href);
        }
        tag = open_tag(head, "link", t.end);
    }
    None
}

/// Head tags the storefront writes itself: `<title>`, `<meta>`, canonical (`withoutOwnHead`).
fn without_own_head(head: &str) -> String {
    static CANON: OnceLock<Regex> = OnceLock::new();
    const NAMES: [&str; 3] = ["title", "meta", "link"];
    let mut ahead: [Option<Option<OpenTag>>; 3] = [None, None, None];
    let mut out = String::new();
    let mut at = 0usize;
    loop {
        for (i, name) in NAMES.iter().enumerate() {
            match &ahead[i] {
                Some(None) => continue,
                Some(Some(t)) if t.start >= at => continue,
                _ => ahead[i] = Some(open_tag(head, name, at)),
            }
        }
        let next = ahead
            .iter()
            .enumerate()
            .filter_map(|(i, a)| a.as_ref().and_then(|t| t.as_ref()).map(|t| (i, t.start, t.end, t.attrs.clone())))
            .min_by_key(|x| x.1);
        let Some((i, start, tag_end, attrs)) = next else { break };
        let mut end = tag_end;
        let title_end = if NAMES[i] == "title" { close_tag(head, "title", end) } else { None };
        if let Some(te) = title_end {
            end = te + "</title>".len();
        }
        let drop = NAMES[i] == "meta"
            || (NAMES[i] == "title" && title_end.is_some())
            || (NAMES[i] == "link" && re(&CANON, r#"(?i)(?-u:\b)rel\s*=\s*["']?canonical"#).is_match(&attrs));
        out.push_str(&head[at..if drop { start } else { end }]);
        at = end;
    }
    out.push_str(&head[at.min(head.len())..]);
    out
}

/// The element around the header group, when the theme has one (`wrapperAround`).
fn wrapper_around(before: &str, after: &str) -> Option<(String, IndexMap<String, String>, usize)> {
    static NAME: OnceLock<Regex> = OnceLock::new();
    let trimmed = before.trim_end();
    if !trimmed.ends_with('>') {
        return None;
    }
    let start = trimmed.rfind('<')?;
    let inner = &trimmed[start + 1..trimmed.len() - 1];
    let name_end = inner.find(|c: char| c.is_whitespace() || c == '/');
    let name = inner[..name_end.unwrap_or(inner.len())].to_lowercase();
    if !re(&NAME, r"^[a-z][a-z0-9-]*$").is_match(&name) || inner.ends_with('/') {
        return None;
    }
    if !after.trim_start().to_lowercase().starts_with(&format!("</{name}>")) {
        return None;
    }
    let attrs = attrs_of(&inner[name.len()..]);
    Some((name, attrs, start))
}

/// Splits a rendered layout into the parts around `<main>` (the second half of `renderLiquidLayout`).
pub fn split_layout(html: &str, fonts: Vec<FontDrop>) -> LayoutParts {
    let html_tag = open_tag(html, "html", 0);
    let head_tag = open_tag(html, "head", 0);
    let head = match &head_tag {
        Some(h) => close_tag(html, "head", h.end).map(|e| html[h.end..e].to_string()).unwrap_or_default(),
        None => String::new(),
    };
    let body_tag = open_tag(html, "body", 0);
    let body_start = body_tag.as_ref().map_or(0, |b| b.end);
    let body_end = close_tag(html, "body", body_start);
    let body = &html[body_start..body_end.unwrap_or(html.len())];
    let header_at = body.find(MARK_HEADER);
    let footer_at = body.find(MARK_FOOTER);
    let main_tag = open_tag(body, "main", 0);
    let wrapper = header_at.and_then(|h| wrapper_around(&body[..h], &body[h + MARK_HEADER.len()..]));
    LayoutParts {
        head: without_own_head(&head),
        html_attrs: attrs_of(html_tag.as_ref().map_or("", |t| t.attrs.as_str())),
        body_attrs: attrs_of(body_tag.as_ref().map_or("", |t| t.attrs.as_str())),
        before_header: match header_at {
            Some(h) => body[..wrapper.as_ref().map_or(h, |w| w.2)].to_string(),
            None => String::new(),
        },
        header_wrapper: wrapper.map(|(t, a, _)| (t, a)),
        after_footer: footer_at.map(|f| body[f + MARK_FOOTER.len()..].to_string()).unwrap_or_default(),
        main_attrs: attrs_of(main_tag.as_ref().map_or("", |t| t.attrs.as_str())),
        fonts,
        favicon: head_favicon(&head),
    }
}
