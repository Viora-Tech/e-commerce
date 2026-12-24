//! The section tags: `{% section 'cart-drawer' %}` (a static section), `{% sections 'header-group' %}`
//! (a section group) and `{% content_for 'blocks' %}` / `{% content_for 'block', type: 'x', id: 'y' %}`
//! (theme blocks), plus the `render` hook for app blocks (`{% render block %}` on an `@app` block).
//! Port of `SectionTag`, `SectionsTag`, `ContentForTag` and `BLOCK_SCOPE` in
//! `packages/core/src/theme-import/engine.ts` and of `app-block-render-tag.ts`.
//!
//! The tags only call back into the render's `LiquidHooks` (`Context::hooks`, the Rust side of the
//! hook functions in `_rt`); the section renderer (`liquid::theme::render`) implements them. With
//! no hooks set the tags print nothing, like TS with no hook in `_rt`.

use super::form::str_liquid;
use super::Hash;
use crate::liquid::context::Context;
use crate::liquid::engine::{Emitter, Engine, TagNode};
use crate::liquid::error::Result;
use crate::liquid::expr::Expr;
use crate::liquid::filters::array::js_truthy;
use crate::liquid::lexer::{TagToken, Tokenizer};
use crate::liquid::value::*;
use regex::Regex;
use std::sync::{Arc, OnceLock};

/// Scope keys a theme block's render carries (`BLOCK_SCOPE`): the block itself (whose
/// `content_for 'blocks'` lists its own children) and how deep it sits.
pub const BLOCK_PARENT: &str = "commerce_parent_block";
pub const BLOCK_DEPTH: &str = "commerce_block_depth";

/// Shopify nests theme blocks at most this deep (`MAX_BLOCK_DEPTH`, `theme/block-tree.ts`).
pub const MAX_BLOCK_DEPTH: usize = 8;

/// The resources `closest.x` reaches when no parent set one: the page's own.
const CLOSEST_RESOURCES: [&str; 5] = ["product", "collection", "article", "blog", "page"];

/// LiquidJS hash keys stop at a dot, so `closest.product: x` is read under this key instead.
const CLOSEST_KEY: &str = "closest__";

/// Callbacks the structural tags make into the section renderer (`LiquidHooks` in engine.ts).
/// `None` means "no hook": the tag prints nothing.
pub trait LiquidHooks: Send + Sync {
    /// `{% section 'cart-drawer' %}`: a static section with its saved or default settings.
    fn render_static_section(&self, _ctx: &mut Context, _name: &str) -> Option<Result<String>> {
        None
    }
    /// `{% sections 'header-group' %}`: the layout leaves a marker the storefront fills.
    fn render_group(&self, _ctx: &mut Context, _name: &str) -> Option<Result<String>> {
        None
    }
    /// `{% content_for 'blocks' %}` / `'block'`: one theme block, `depth` levels deep, with the
    /// tag's extra variables (and `closest`) in `extras`.
    fn render_theme_block(
        &self,
        _ctx: &mut Context,
        _block: &Value,
        _section: &Value,
        _depth: usize,
        _extras: Obj,
    ) -> Option<Result<String>> {
        None
    }
    /// `{% render block %}` on an app block: our widget's slot, or nothing.
    fn render_app_block(&self, _ctx: &mut Context, _block: &Value) -> Option<String> {
        None
    }
}

fn read_name(t: &TagToken) -> Result<Option<Expr>> {
    t.tokenizer().read_value()
}

fn eval_name(name: &Option<Expr>, ctx: &mut Context) -> Result<String> {
    Ok(match name {
        Some(e) => str_liquid(&e.eval(ctx)?),
        None => String::new(),
    })
}

struct SectionTag(Option<Expr>);

impl TagNode for SectionTag {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let name = eval_name(&self.0, ctx)?;
        let Some(hooks) = ctx.hooks.clone() else { return Ok(()) };
        if name.is_empty() {
            return Ok(());
        }
        match hooks.render_static_section(ctx, &name) {
            Some(html) => out.write(&html?),
            None => Ok(()),
        }
    }
}

struct SectionsTag(Option<Expr>);

impl TagNode for SectionsTag {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let name = eval_name(&self.0, ctx)?;
        let Some(hooks) = ctx.hooks.clone() else { return Ok(()) };
        if name.is_empty() {
            return Ok(());
        }
        match hooks.render_group(ctx, &name) {
            Some(html) => out.write(&html?),
            None => Ok(()),
        }
    }
}

fn closest_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\bclosest\.(\w+)\s*:").expect("closest regex"))
}

struct ContentFor {
    kind: Option<Expr>,
    hash: Hash,
}

fn root(ctx: &Context, name: &str) -> Value {
    ctx.get(&[Value::from(name)])
}

/// A property of a block (`block.blocks`, `block.id`), drops included.
fn prop(v: &Value, key: &str) -> Value {
    crate::liquid::context::read_property(v, &Value::from(key))
}

/// `Object.assign(target, source)` for a plain object or a drop's own keys.
fn assign_from(target: &mut Obj, source: &Value) {
    match source {
        Value::Object(o) => {
            for (k, v) in o.iter() {
                target.insert(k.clone(), v.clone());
            }
        }
        Value::Drop(d) => {
            for k in d.keys() {
                let v = d.get(&k);
                target.insert(k, v);
            }
        }
        _ => {}
    }
}

impl ContentFor {
    /// The variables a block gets from this tag, `closest` carried down from its parent.
    fn extras(&self, ctx: &Context, args: &Obj) -> Obj {
        let mut closest = Obj::new();
        let parent = root(ctx, "closest");
        if js_truthy(&parent) {
            assign_from(&mut closest, &parent);
        } else {
            for key in CLOSEST_RESOURCES {
                closest.insert(key, root(ctx, key));
            }
        }
        let mut extras = Obj::new();
        for (key, value) in args.iter() {
            if let Some(rest) = key.strip_prefix(CLOSEST_KEY) {
                closest.insert(rest, value.clone());
            } else if &**key != "type" && &**key != "id" {
                extras.insert(key.clone(), value.clone());
            }
        }
        extras.insert("closest", Value::from(closest));
        extras
    }
}

impl TagNode for ContentFor {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let kind = eval_name(&self.kind, ctx)?;
        let Some(hooks) = ctx.hooks.clone() else { return Ok(()) };
        let section = root(ctx, "section");
        // INVARIANT: inside a theme block the children are that block's own (a tab's contents),
        // never the section's: the section's list holds the block itself and would loop forever.
        let parent = root(ctx, BLOCK_PARENT);
        let depth_n = to_number(&root(ctx, BLOCK_DEPTH));
        let depth = if depth_n.is_nan() || depth_n <= 0.0 { 0 } else { depth_n as usize };
        if depth >= MAX_BLOCK_DEPTH {
            return Ok(());
        }
        let owner = if parent.is_nil() { &section } else { &parent };
        let blocks = match prop(owner, "blocks") {
            Value::Array(a) => a,
            _ => Arc::new(Vec::new()),
        };
        let hash = self.hash.render(ctx)?;
        let extras = self.extras(ctx, &hash);
        if kind == "blocks" {
            // Static blocks are placed by the theme's code, never listed with the merchant's.
            for block in blocks.iter() {
                if js_truthy(&prop(block, "static")) {
                    continue;
                }
                if let Some(html) = hooks.render_theme_block(ctx, block, &section, depth + 1, extras.clone()) {
                    out.write(&html?)?;
                }
            }
            return Ok(());
        }
        if kind == "block" {
            let id = str_liquid(hash.get("id").unwrap_or(&Value::Undefined));
            let placed = blocks.iter().find(|b| strict_equals(&prop(b, "id"), &Value::from(id.as_str())));
            // A static block the merchant turned off shows nothing (Claw Gears hides its header menu).
            if let Some(b) = placed {
                if js_truthy(&prop(b, "disabled")) {
                    return Ok(());
                }
            }
            let found = match placed {
                Some(b) => b.clone(),
                None => {
                    let mut o = Obj::new();
                    o.insert("id", Value::from(id.as_str()));
                    o.insert("type", Value::from(str_liquid(hash.get("type").unwrap_or(&Value::Undefined))));
                    o.insert("settings", Value::from(Obj::new()));
                    o.insert("shopify_attributes", Value::from(""));
                    o.insert("unplaced", Value::Bool(true));
                    Value::from(o)
                }
            };
            if let Some(html) = hooks.render_theme_block(ctx, &found, &section, depth + 1, extras) {
                out.write(&html?)?;
            }
        }
        Ok(())
    }
}

fn parse_content_for(t: &TagToken) -> Result<Box<dyn TagNode>> {
    let args = closest_re().replace_all(&t.args(), format!("{CLOSEST_KEY}$1:").as_str()).into_owned();
    let mut tk = Tokenizer::from_str(&args);
    let kind = tk.read_value()?;
    let hash = Hash::read(&mut tk)?;
    Ok(Box::new(ContentFor { kind, hash }))
}

/// The `render` hook (`AppBlockRenderTag`): an unquoted `render` name that is an app block
/// prints the hooks' slot for it ('' with no hook) instead of looking up a snippet.
fn app_block_render_hook(ctx: &mut Context, v: &Value) -> Option<Result<String>> {
    if !crate::liquid::theme::app_blocks::is_liquid_app_block(v) {
        return None;
    }
    let html = match ctx.hooks.clone() {
        Some(h) => h.render_app_block(ctx, v).unwrap_or_default(),
        None => String::new(),
    };
    Some(Ok(html))
}

pub fn register(e: &mut Engine) {
    e.register_tag("section", |t, _, _| Ok(Box::new(SectionTag(read_name(t)?)) as Box<dyn TagNode>));
    e.register_tag("sections", |t, _, _| Ok(Box::new(SectionsTag(read_name(t)?)) as Box<dyn TagNode>));
    e.register_tag("content_for", |t, _, _| parse_content_for(t));
    e.render_value_hook = Some(Arc::new(app_block_render_hook));
}
