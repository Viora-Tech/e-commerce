//! The MiniJinja environment every section theme starts from (built once, cloned per theme
//! version), and the bridge that runs our Liquid filters' Rust code from MiniJinja.
//!
//! Rules (docs/theme-format.md §2):
//! - **Escaping is on** for every template and writes the same characters as Liquid's `escape`
//!   (`&#34;`, `&#39;`; `/` stays `/`). `richtext` settings, `block.attrs` and HTML-making filters
//!   (`image_tag`, `json`, ...) are safe and printed as they are.
//! - `trim_blocks` + `lstrip_blocks`: a line holding only a tag leaves nothing, so no `{%-` dashes.
//! - Undefined is forgiving like Liquid (`a.b.c` on a missing `a` prints nothing).
//! - `{% include "price" with product %}` (the part sees it as `it`) is rewritten to MiniJinja's
//!   `{% with it = product %}{% include "price" %}{% endwith %}` before parsing; same lines.
//! - Limits like the Liquid engine's: fuel (instructions) per render, include/macro depth 64, and
//!   the output cap and page time budget checked by `render`.
//!
//! Filters: MiniJinja's own (`default`, `join`, `upper`, `round`, `length`, ...) keep their Jinja
//! meaning. Every other name runs the Liquid filter of that name (`money`, `upcase`,
//! `image_url`, `handleize`, `date`, `t`...) through the same Rust function the Liquid engine
//! calls, so the output is the same. A method call `x.name(args)` that is not a built-in method
//! runs the Liquid filter `name` with `x` as input: `product.price.money()`, `title.upcase()`.
//! Plus `image.size(800)`, `list.first(8)` / `list.last(2)`, `t("key")` and `lines_to_br`,
//! and (`shopify.rs`) `shopify_form`, `script_nonce()`, Liquid's `split`. Values print as Liquid
//! prints them (`true`, nothing for nil).

use super::values::{from_mj, print_number, to_mj, Lq};
use crate::liquid::context::Context;
use crate::liquid::engine::Engine;
use crate::liquid::filters::html::{escape as liquid_escape, replace_newlines};
use crate::liquid::filters::shopify_assets::translate;
use crate::liquid::filters::shopify_media::image_url;
use crate::liquid::filters::Args;
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::value::{Obj, Value as LValue};
use minijinja::syntax::SyntaxConfig;
use minijinja::value::{Object, Rest, Value, ValueKind, ValueOrKwargs};
use minijinja::{AutoEscape, Environment, Error, ErrorKind, State, UndefinedBehavior};
use regex::Regex;
use std::any::Any;
use std::collections::BTreeSet;
use std::fmt::{self, Write};
use std::sync::{Arc, Mutex, OnceLock};

/// Instructions one section render may run (the Liquid engine's 2 s time limit, in MiniJinja's
/// terms). The editor-bench page (6 sections, 24 product cards) uses about 15,000.
pub const FUEL: u64 = 5_000_000;
/// Include / macro nesting, as `render`/`include` in the Liquid engine.
pub const RECURSION: usize = 64;

/// MiniJinja's own filters: these names keep their Jinja meaning (the guide lists them).
pub const JINJA_FILTERS: [&str; 45] = [
    "abs", "attr", "batch", "bool", "capitalize", "chain", "count", "d", "default", "dictsort", "e", "escape", "first", "float", "format", "groupby",
    "indent", "int", "items", "join", "last", "length", "lines", "list", "lower", "map", "max", "min", "pprint", "reject", "rejectattr", "replace",
    "reverse", "round", "safe", "select", "selectattr", "slice", "sort", "split", "string", "sum", "title", "tojson", "trim",
];
/// The rest of MiniJinja's built-in filters.
const JINJA_FILTERS_MORE: [&str; 5] = ["unique", "upper", "urlencode", "zip", "wordcount"];

/// Liquid filters whose output is HTML: printed as it is (in Liquid nothing is escaped at all).
const SAFE_FILTERS: [&str; 30] = [
    // Money: Liquid prints it as it is and a shop's money format may hold HTML
    // (`<span class=money>`), so a converted template needs no `| safe`. URLs are NOT here: they
    // are escaped like any text (`&` → `&amp;`, which the browser reads the same), so write
    // `{{ img | image_url(width=600) }}` without `| escape`.
    "money", "money_with_currency", "money_without_currency", "money_without_trailing_zeros",
    "escape_once", "image_tag", "video_tag", "external_video_tag", "media_tag", "model_viewer_tag", "link_to", "link_to_type", "link_to_vendor",
    "link_to_tag", "link_to_add_tag", "link_to_remove_tag", "stylesheet_tag", "script_tag", "preload_tag", "placeholder_svg_tag",
    "payment_type_svg_tag", "inline_asset_content", "font_face", "metafield_tag", "time_tag", "highlight", "highlight_active_tag", "json",
    "payment_button", "default_pagination",
];

/// What one render noted for the page (the Liquid context's `clock_read`, `fonts`, stubs).
#[derive(Default, Debug)]
pub struct Notes {
    pub clock: bool,
    pub fonts: Vec<String>,
    pub stub_hits: BTreeSet<String>,
}

/// The request's side of a render, reachable from filters as the hidden variable `RT_KEY` (and,
/// while `section_pass` runs, as this thread's current render: `current_rt`).
pub struct RenderRt {
    pub runtime: Option<Arc<dyn Any + Send + Sync>>,
    pub notes: Mutex<Notes>,
    /// The page (app blocks, `content_for`, the globals' size); None in engine-only tests.
    pub page: Option<Arc<crate::liquid::theme::render::PageRender>>,
    /// One Liquid context for every bridged filter call of this render (as one Liquid render has
    /// one context), made on the first call.
    liquid_ctx: Mutex<Option<Context<'static>>>,
}

impl fmt::Debug for RenderRt {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RenderRt")
    }
}

impl Object for RenderRt {}

pub const RT_KEY: &str = "__koomerce_rt";

impl RenderRt {
    pub fn new(runtime: Option<Arc<dyn Any + Send + Sync>>) -> RenderRt {
        RenderRt { runtime, notes: Mutex::new(Notes::default()), page: None, liquid_ctx: Mutex::new(None) }
    }
    /// The render of one section of `page`.
    pub fn for_page(page: Arc<crate::liquid::theme::render::PageRender>) -> RenderRt {
        RenderRt { runtime: page.runtime.clone(), notes: Mutex::new(Notes::default()), page: Some(page), liquid_ctx: Mutex::new(None) }
    }
    fn theme_runtime(&self) -> Option<&ThemeRuntime> {
        self.runtime.as_ref().and_then(|r| r.downcast_ref::<ThemeRuntime>())
    }
}

thread_local! {
    /// The render `section_pass` is running on this thread (a filter call reads it without a
    /// variable lookup).
    static CURRENT: std::cell::RefCell<Option<Arc<RenderRt>>> = const { std::cell::RefCell::new(None) };
}

/// Makes `rt` this thread's current render until the guard drops (the previous one comes back).
pub fn enter_rt(rt: Arc<RenderRt>) -> RtGuard {
    RtGuard(CURRENT.with(|c| c.replace(Some(rt))))
}

pub struct RtGuard(Option<Arc<RenderRt>>);

impl Drop for RtGuard {
    fn drop(&mut self) {
        let prev = self.0.take();
        CURRENT.with(|c| *c.borrow_mut() = prev);
    }
}

/// The render a filter runs in: this thread's current one, else the template's `RT_KEY` value.
pub fn current_rt(state: &State) -> Option<Arc<RenderRt>> {
    if let Some(rt) = CURRENT.with(|c| c.borrow().clone()) {
        return Some(rt);
    }
    state.lookup(RT_KEY).and_then(|v| v.downcast_object::<RenderRt>())
}

/// The Liquid engine whose filters the bridge calls (no snippets: filters never read them).
fn liquid() -> &'static Engine {
    static E: OnceLock<Engine> = OnceLock::new();
    E.get_or_init(|| Engine::theme(None))
}

/// Whether `name` is a Liquid filter the bridge can run.
pub fn is_liquid_filter(name: &str) -> bool {
    liquid().filter(name).is_some()
}

fn liquid_args(args: &[Value]) -> Args {
    let mut a = Args::default();
    for v in args {
        if v.is_kwargs() {
            if let Ok(keys) = v.try_iter() {
                for k in keys {
                    let val = v.get_item(&k).unwrap_or(Value::UNDEFINED);
                    a.push(Some(Arc::from(k.as_str().unwrap_or(""))), from_mj(&val));
                }
            }
        } else {
            a.push(None, from_mj(v));
        }
    }
    a
}

/// Runs the Liquid filter `name` on `input` (the bridge).
pub fn apply_liquid(state: &State, name: &str, input: &Value, args: &[Value]) -> Result<Value, Error> {
    let Some(f) = liquid().filter(name) else {
        return Err(Error::new(ErrorKind::UnknownFilter, format!("there is no filter called \"{name}\"")));
    };
    run_liquid(state, name, &*f, SAFE_FILTERS.contains(&name), input, args)
}

/// The bridge with the filter already looked up (`base()` looks each one up once, so a hot
/// filter like `money` or `image_url` skips the name lookups on every call).
fn run_liquid(state: &State, name: &str, f: &crate::liquid::filters::FilterFn, safe: bool, input: &Value, args: &[Value]) -> Result<Value, Error> {
    let engine = liquid();
    let rt = current_rt(state);
    let rt = rt.as_deref();
    let mut slot = rt.map(|r| r.liquid_ctx.lock().unwrap_or_else(|e| e.into_inner()));
    let mut own;
    let ctx: &mut Context<'static> = match slot.as_deref_mut() {
        Some(s) => s.get_or_insert_with(|| {
            let mut c = Context::new(engine, Obj::new(), LValue::Undefined);
            c.runtime = rt.and_then(|r| r.runtime.clone());
            c
        }),
        None => {
            own = Context::new(engine, Obj::new(), LValue::Undefined);
            &mut own
        }
    };
    let out = f(ctx, from_mj(input), &liquid_args(args)).map_err(|e| Error::new(ErrorKind::InvalidOperation, format!("{name}: {e}")))?;
    if let Some(r) = rt {
        if ctx.clock_read || !ctx.fonts.is_empty() || !ctx.stub_hits.is_empty() {
            let mut n = r.notes.lock().unwrap_or_else(|e| e.into_inner());
            n.clock |= std::mem::take(&mut ctx.clock_read);
            for font in ctx.fonts.drain(..) {
                if !n.fonts.contains(&font) {
                    n.fonts.push(font);
                }
            }
            n.stub_hits.extend(std::mem::take(&mut ctx.stub_hits));
        }
    }
    if safe {
        if let LValue::Str(s) = &out {
            return Ok(Value::from_safe_string(s.to_string()));
        }
    }
    Ok(to_mj(&out))
}

/// `image.size(800)`: the image's URL for that width (Liquid `image_url: width: 800`). Any value
/// works: an image drop, a URL, or an object with `src`/`url`.
pub fn image_size(img: &Value, args: &[Value]) -> Value {
    let mut source = from_mj(img);
    if let LValue::Object(o) = &source {
        if let Some(s) = o.get("src").or_else(|| o.get("url")) {
            source = s.clone();
        }
    }
    let mut named = Obj::new();
    if let Some(w) = args.first().filter(|a| !a.is_kwargs()) {
        named.insert("width", from_mj(w));
    }
    if let Some(h) = args.get(1).filter(|a| !a.is_kwargs()) {
        named.insert("height", from_mj(h));
    }
    for a in args.iter().filter(|a| a.is_kwargs()) {
        if let Ok(keys) = a.try_iter() {
            for k in keys {
                named.insert(k.as_str().unwrap_or("").to_string(), from_mj(&a.get_item(&k).unwrap_or(Value::UNDEFINED)));
            }
        }
    }
    let out = image_url(&source, &named);
    if out.is_nil() {
        return Value::from("");
    }
    to_mj(&out)
}

/// `t("key")`: fixed words from the theme's locale; a missing key shows the key itself. Named
/// arguments fill `{{ name }}` placeholders (`t("cart.items", count=2)`).
fn translate_fn(state: &State, key: &str, args: &[Value]) -> Value {
    let locale = current_rt(state).and_then(|r| r.theme_runtime().map(|t| t.locale.clone())).unwrap_or(LValue::Undefined);
    let mut node = locale.clone();
    for part in key.split('.') {
        node = crate::liquid::context::read_property_str(&node, part);
    }
    let present = matches!(node, LValue::Str(_)) || matches!(node, LValue::Object(_) | LValue::Drop(_));
    if !present {
        return Value::from(key);
    }
    // A plain text (no `{{ }}`, no plural forms) prints as it is: the locale's own string, no copy
    // (what Liquid's `t` does).
    if let LValue::Str(text) = &node {
        if !text.contains("{{") && !text.starts_with("Translation missing:") {
            return if key.ends_with("_html") || key.ends_with(".html") { Value::from_safe_string(text.to_string()) } else { Value::from(text.clone()) };
        }
    }
    let vars: Vec<(String, LValue)> = liquid_args(args).items.into_iter().filter_map(|a| a.name.map(|n| (n.to_string(), a.value))).collect();
    let text = translate(&locale, key, &vars);
    if text.starts_with("Translation missing:") {
        return Value::from(key);
    }
    if key.ends_with("_html") || key.ends_with(".html") {
        Value::from_safe_string(text)
    } else {
        Value::from(text)
    }
}

/// Writes `s` escaped exactly like Liquid's `escape`.
pub fn write_escaped(out: &mut impl Write, s: &str) -> fmt::Result {
    let mut last = 0;
    for (i, b) in s.bytes().enumerate() {
        let rep = match b {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&#34;",
            b'\'' => "&#39;",
            _ => continue,
        };
        out.write_str(&s[last..i])?;
        out.write_str(rep)?;
        last = i + 1;
    }
    out.write_str(&s[last..])
}

/// A method MiniJinja has no answer for (`unknown_method_callback`).
pub(crate) fn unknown_method(state: &mut State, value: &Value, method: &str, args: &[Value]) -> Result<Value, Error> {
    match method {
        "size" if !args.is_empty() => return Ok(image_size(value, args)),
        "first" | "last" if args.len() == 1 && matches!(value.kind(), ValueKind::Seq | ValueKind::Iterable) => {
            let n = usize::try_from(args[0].clone()).unwrap_or(0);
            let items: Vec<Value> = value.try_iter()?.collect();
            let picked: Vec<Value> = if method == "first" { items.into_iter().take(n).collect() } else { items[items.len().saturating_sub(n)..].to_vec() };
            return Ok(Value::from(picked));
        }
        _ => {}
    }
    if is_liquid_filter(method) && !JINJA_FILTERS.contains(&method) {
        return apply_liquid(state, method, value, args);
    }
    Err(Error::from(ErrorKind::UnknownMethod))
}

fn include_with_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r#"\{%(-?)\s*include\s+("[^"\n]*"|'[^'\n]*')\s+with\s+(.+?)\s*(-?)%\}"#).expect("include with"))
}

/// `{% include "x" with y %}` → `{% with it = y %}{% include "x" %}{% endwith %}` (same lines).
pub fn rewrite_includes(source: &str) -> String {
    include_with_re()
        .replace_all(source, |c: &regex::Captures| {
            let expr = c[3].trim();
            if expr == "context" {
                return c[0].to_string();
            }
            format!("{{%{} with it = {expr} %}}{{% include {} %}}{{% endwith {}%}}", &c[1], &c[2], &c[4])
        })
        .into_owned()
}

/// The environment every theme version clones: rules, filters, functions; no templates.
pub fn base() -> &'static Environment<'static> {
    static E: OnceLock<Environment<'static>> = OnceLock::new();
    E.get_or_init(|| {
        let mut env = Environment::new();
        env.set_syntax(SyntaxConfig::builder().trim_blocks(true).lstrip_blocks(true).keep_trailing_newline(true).build().expect("syntax"));
        env.set_auto_escape_callback(|_| AutoEscape::Html);
        env.set_undefined_behavior(UndefinedBehavior::Chainable);
        env.set_fuel(Some(FUEL));
        env.set_recursion_limit(RECURSION);
        env.set_formatter(|out, state, v| {
            if v.is_undefined() || v.is_none() {
                return Ok(());
            }
            if let Some(n) = print_number(v) {
                return out.write_str(&n).map_err(Error::from);
            }
            if v.is_safe() || matches!(state.auto_escape(), AutoEscape::None) {
                return write!(out, "{v}").map_err(Error::from);
            }
            // Liquid's text for everything else: `true`/`false`, a list joined, a drop's value.
            match v.as_str() {
                Some(s) => write_escaped(out, s),
                None => write_escaped(out, &crate::liquid::value::stringify(&from_mj(v))),
            }
            .map_err(Error::from)
        });
        env.set_unknown_method_callback(unknown_method);
        // Liquid's special values as tests: `x is blank`, `x is empty`, `x is nil`.
        env.add_test("blank", |v: Value| is_blank(&v));
        env.add_test("empty", |v: Value| is_empty(&v));
        env.add_test("nil", |v: Value| v.is_undefined() || v.is_none());
        env.add_function("t", |state: &State, key: String, rest: Rest<ValueOrKwargs>| translate_fn(state, &key, &rest.into_values()));
        env.add_filter("t", |state: &State, key: String, rest: Rest<ValueOrKwargs>| translate_fn(state, &key, &rest.into_values()));
        env.add_filter("lines_to_br", |s: String| Value::from_safe_string(replace_newlines(&liquid_escape(&s), "<br />\n")));
        let names: Vec<String> = liquid().filter_names().map(str::to_string).collect();
        for name in names {
            if JINJA_FILTERS.contains(&name.as_str()) || JINJA_FILTERS_MORE.contains(&name.as_str()) || name == "t" {
                continue;
            }
            let n = name.clone();
            let Some(f) = liquid().filter(&name) else { continue };
            let safe = SAFE_FILTERS.contains(&name.as_str());
            env.add_filter(name, move |state: &State, value: Value, rest: Rest<ValueOrKwargs>| run_liquid(state, &n, &*f, safe, &value, &rest.into_values()));
        }
        super::shopify::register(&mut env);
        env
    })
}

/// Liquid `blank`: nil, false, a string of only spaces, an empty list or object.
pub fn is_blank(v: &Value) -> bool {
    if v.is_undefined() || v.is_none() {
        return true;
    }
    match v.kind() {
        ValueKind::Bool => !v.is_true(),
        ValueKind::String => v.as_str().unwrap_or("").chars().all(crate::liquid::value::js_space),
        _ => is_empty(v),
    }
}

/// Liquid `empty`: an empty string, list or object (nil is not empty).
pub fn is_empty(v: &Value) -> bool {
    if let Some(lq) = v.downcast_object_ref::<Lq>() {
        return match &lq.0 {
            LValue::Array(a) => a.is_empty(),
            LValue::Object(o) => o.is_empty(),
            LValue::Str(s) => s.is_empty(),
            _ => false,
        };
    }
    match v.kind() {
        ValueKind::String => v.as_str().unwrap_or("").is_empty(),
        ValueKind::Seq | ValueKind::Map => v.len() == Some(0),
        _ => false,
    }
}
