//! The engine: registered filters and tags, parsing into nodes, rendering nodes, snippets for
//! `render`/`include`. Built once per theme (like `createThemeEngine`), then shared read-only;
//! parsed snippets are cached inside it.

use super::context::Context;
use super::error::{Error, ErrorKind, Result};
use super::expr::FilteredValue;
use super::filters::{self, FilterFn};
use super::lexer::{html_content, TagToken, Tokenizer, TopToken};
use super::tags;
use super::value::*;
use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// A rendered piece of a template.
pub trait TagNode: Send + Sync {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()>;
}

pub enum Node {
    Html(Box<str>),
    Output(FilteredValue),
    Tag(Box<dyn TagNode>),
}

/// A parsed template.
pub struct Template {
    pub nodes: Vec<Node>,
    /// Bytes the last render of this template wrote: the next render's output starts this big,
    /// so it is written into one buffer instead of growing it step by step.
    size_hint: std::sync::atomic::AtomicUsize,
}

impl Template {
    pub fn new(nodes: Vec<Node>) -> Self {
        Template { nodes, size_hint: std::sync::atomic::AtomicUsize::new(0) }
    }

    /// An output buffer capped at `cap`, already as big as this template's last output.
    pub fn emitter(&self, cap: usize) -> Emitter {
        let mut out = Emitter::new(cap);
        out.buf.reserve(self.size_hint.load(std::sync::atomic::Ordering::Relaxed).min(cap));
        out
    }

    /// Remembers how much a render of this template wrote (for `emitter`).
    pub fn note_output(&self, out: &Emitter) {
        self.size_hint.store(out.buf.len(), std::sync::atomic::Ordering::Relaxed);
    }
}

/// Builds a tag's node from its token; block tags read their body from `rest`.
pub type TagParseFn = dyn Fn(&TagToken, &mut TokenStream, &Parser) -> Result<Box<dyn TagNode>> + Send + Sync;

/// Where `{% render 'x' %}` finds the source of snippet `x` (a theme's snippets, a test map).
pub trait PartialSource: Send + Sync {
    fn source(&self, name: &str) -> Option<Arc<str>>;
}

impl PartialSource for HashMap<String, String> {
    fn source(&self, name: &str) -> Option<Arc<str>> {
        self.get(name).map(|s| Arc::from(s.as_str()))
    }
}

/// Render limits for untrusted theme code (`LIQUID_LIMITS` in engine.ts).
#[derive(Clone, Debug)]
pub struct Limits {
    pub render_time: Duration,
    pub output_chars: usize,
    pub parse_chars: usize,
    pub memory: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            render_time: Duration::from_millis(2_000),
            output_chars: 4_000_000,
            parse_chars: 1_000_000,
            memory: 50_000_000,
        }
    }
}

/// Output of one render, refused past its cap (`CappedEmitter`).
pub struct Emitter {
    pub buf: String,
    cap: usize,
}

impl Emitter {
    pub fn new(cap: usize) -> Self {
        Emitter { buf: String::new(), cap }
    }
    pub fn unbounded() -> Self {
        Emitter::new(usize::MAX)
    }
    pub fn write(&mut self, s: &str) -> Result<()> {
        self.buf.push_str(s);
        if self.buf.len() > self.cap {
            return Err(Error::limit("a theme render wrote more than its output limit"));
        }
        Ok(())
    }
    pub fn write_value(&mut self, v: &Value) -> Result<()> {
        stringify_into(&mut self.buf, v);
        if self.buf.len() > self.cap {
            return Err(Error::limit("a theme render wrote more than its output limit"));
        }
        Ok(())
    }
}

/// A render's result: HTML plus the stubs it reached (for the parity report).
pub struct Rendered {
    pub html: String,
    pub stub_hits: BTreeSet<String>,
    /// The render read the clock (`'now' | date`), so its output may only be cached briefly.
    pub clock_read: bool,
    /// Theme fonts the render asked for (`font_face`/`font_url`), by handle, first use first.
    pub fonts: Vec<String>,
    /// The render read the `customer` global (TS `onCustomer`).
    pub customer_read: bool,
    /// The render read the `cart` global.
    pub cart_read: bool,
}

pub struct Engine {
    filters: HashMap<String, Arc<FilterFn>>,
    tags: HashMap<String, Arc<TagParseFn>>,
    partials: Option<Arc<dyn PartialSource>>,
    partial_cache: Mutex<HashMap<String, Arc<Template>>>,
    pub limits: Limits,
    /// Minutes east of UTC that dates print in, and the zone's name (`%Z`). LiquidJS uses the
    /// server process's zone; production runs in UTC.
    pub tz_offset_minutes: i32,
    pub tz_name: String,
    /// `{% render x %}` with an unquoted name: when this returns `Some`, its HTML is printed
    /// instead of looking up a snippet (our `AppBlockRenderTag`: app blocks). TODO.md.
    pub render_value_hook: Option<Arc<RenderValueHook>>,
    /// Keys the TypeScript engine keeps in globals that Rust does not (`_rt`): counted when a
    /// template reads an undefined `size` (see `Context::lookup_root`). 1 for the theme engine.
    pub hidden_globals: usize,
    /// Unique per engine and changed by every `register_filter`: parsed filter calls cache the
    /// function they found under this number (`FilterCall::implementation`).
    generation: u64,
}

fn next_generation() -> u64 {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

pub type RenderValueHook = dyn Fn(&mut Context, &Value) -> Option<Result<String>> + Send + Sync;

impl Default for Engine {
    fn default() -> Self {
        Engine::bare()
    }
}

impl Engine {
    /// No tags or filters at all.
    pub fn empty() -> Self {
        Engine {
            filters: HashMap::new(),
            tags: HashMap::new(),
            partials: None,
            partial_cache: Mutex::new(HashMap::new()),
            limits: Limits::default(),
            tz_offset_minutes: 0,
            tz_name: "UTC".into(),
            render_value_hook: None,
            hidden_globals: 0,
            generation: next_generation(),
        }
    }

    /// Standard Liquid: LiquidJS's own tags and filters, nothing Shopify-specific.
    pub fn bare() -> Self {
        let mut e = Engine::empty();
        tags::register_core(&mut e);
        filters::register_standard(&mut e);
        e
    }

    /// The imported-theme engine (`createThemeEngine`): standard Liquid, our overrides of
    /// `default`/`concat`/`reject`/`json`/`date`/`assign`, the structural Shopify tags, and the
    /// Shopify filters and tags that are still stubs (see `liquid/TODO.md`).
    pub fn theme(partials: Option<Arc<dyn PartialSource>>) -> Self {
        let mut e = Engine::bare();
        filters::koomerce::register(&mut e);
        tags::shopify::register(&mut e);
        filters::stubs::register(&mut e);
        filters::shopify_color::register(&mut e);
        filters::shopify_font::register(&mut e);
        filters::shopify_text::register(&mut e);
        filters::shopify_assets::register(&mut e);
        filters::shopify_money::register(&mut e);
        filters::shopify_media::register(&mut e);
        tags::form::register(&mut e);
        tags::paginate::register(&mut e);
        tags::sections::register(&mut e);
        e.partials = partials;
        e.hidden_globals = 1;
        e
    }

    pub fn set_partials(&mut self, partials: Arc<dyn PartialSource>) {
        self.partials = Some(partials);
        if let Ok(mut c) = self.partial_cache.lock() {
            c.clear();
        }
    }

    pub fn register_filter(
        &mut self,
        name: &str,
        f: impl Fn(&mut Context, Value, &filters::Args) -> Result<Value> + Send + Sync + 'static,
    ) {
        self.filters.insert(name.to_string(), Arc::new(f));
        self.generation = next_generation();
    }

    /// See the `generation` field.
    pub fn generation(&self) -> u64 {
        self.generation
    }

    pub fn register_tag(
        &mut self,
        name: &str,
        f: impl Fn(&TagToken, &mut TokenStream, &Parser) -> Result<Box<dyn TagNode>> + Send + Sync + 'static,
    ) {
        self.tags.insert(name.to_string(), Arc::new(f));
    }

    pub fn filter(&self, name: &str) -> Option<Arc<FilterFn>> {
        self.filters.get(name).cloned()
    }
    /// Every registered filter's name (the MiniJinja bridge, `crate::jinja::env`).
    pub fn filter_names(&self) -> impl Iterator<Item = &str> {
        self.filters.keys().map(String::as_str)
    }
    pub fn has_tag(&self, name: &str) -> bool {
        self.tags.contains_key(name)
    }

    pub fn parse(&self, source: &str) -> Result<Template> {
        if source.chars().count() > self.limits.parse_chars {
            return Err(Error::limit("parse length limit exceeded"));
        }
        let mut tk = Tokenizer::from_str(source);
        let tokens = tk.read_top_level_tokens()?;
        let parser = Parser { engine: self };
        let mut stream = TokenStream::new(tokens);
        let nodes = parser.parse_all(&mut stream)?;
        Ok(Template::new(nodes))
    }

    /// A snippet, parsed once (`cache: true`). Missing snippets fail the render like LiquidJS's
    /// `ENOENT`.
    pub fn partial(&self, name: &str) -> Result<Arc<Template>> {
        if let Ok(c) = self.partial_cache.lock() {
            if let Some(t) = c.get(name) {
                return Ok(t.clone());
            }
        }
        let src = self
            .partials
            .as_ref()
            .and_then(|p| p.source(name))
            .ok_or_else(|| Error::render(format!("ENOENT: Failed to lookup \"{name}\" in \".\"")))?;
        let tpl = Arc::new(self.parse(&src)?);
        if let Ok(mut c) = self.partial_cache.lock() {
            c.insert(name.to_string(), tpl.clone());
        }
        Ok(tpl)
    }

    /// Renders with `env` as the render's own variables and `globals` beneath them.
    pub fn render(&self, tpl: &Template, env: Obj, globals: Value) -> Result<Rendered> {
        self.render_with(tpl, env, globals, None)
    }

    pub fn render_with(
        &self,
        tpl: &Template,
        env: Obj,
        globals: Value,
        runtime: Option<Arc<dyn std::any::Any + Send + Sync>>,
    ) -> Result<Rendered> {
        let mut ctx = Context::new(self, env, globals);
        ctx.runtime = runtime;
        let mut out = tpl.emitter(self.limits.output_chars);
        render_nodes(&tpl.nodes, &mut ctx, &mut out)?;
        tpl.note_output(&out);
        Ok(Rendered {
            html: out.buf,
            customer_read: ctx.customer_read.get(),
            cart_read: ctx.cart_read.get(),
            stub_hits: ctx.stub_hits,
            clock_read: ctx.clock_read,
            fonts: ctx.fonts,
        })
    }

    /// Parse and render in one go (tests, small strings).
    pub fn parse_and_render(&self, source: &str, env: Obj, globals: Value) -> Result<Rendered> {
        let tpl = self.parse(source)?;
        self.render(&tpl, env, globals)
    }
}

/// LiquidJS `renderTemplates`: each node in turn; stops after `break`/`continue`.
pub fn render_nodes(nodes: &[Node], ctx: &mut Context, out: &mut Emitter) -> Result<()> {
    ctx.check_time()?;
    for node in nodes {
        ctx.check_time()?;
        match node {
            Node::Html(s) => out.write(s)?,
            Node::Output(v) => {
                let val = v.eval(ctx)?;
                out.write_value(&val)?;
            }
            Node::Tag(t) => t.render(ctx, out)?,
        }
        if ctx.break_called || ctx.continue_called {
            break;
        }
    }
    Ok(())
}

/// Renders nodes into a string of their own (`capture`, `{% style %}`).
pub fn render_to_string(nodes: &[Node], ctx: &mut Context) -> Result<String> {
    let mut e = Emitter::unbounded();
    render_nodes(nodes, ctx, &mut e)?;
    Ok(e.buf)
}

/// The tokens still to parse (LiquidJS `remainTokens`).
pub struct TokenStream {
    tokens: std::collections::VecDeque<TopToken>,
}

impl TokenStream {
    pub fn new(tokens: Vec<TopToken>) -> Self {
        TokenStream { tokens: tokens.into() }
    }
    pub fn next(&mut self) -> Option<TopToken> {
        self.tokens.pop_front()
    }
    pub fn is_empty(&self) -> bool {
        self.tokens.is_empty()
    }
}

pub struct Parser<'e> {
    pub engine: &'e Engine,
}

/// What stopped `parse_until`: the tag it met, or the end of the tokens.
pub enum Stop {
    Tag(TagToken),
    End,
}

impl<'e> Parser<'e> {
    pub fn parse_all(&self, stream: &mut TokenStream) -> Result<Vec<Node>> {
        let mut nodes = Vec::new();
        while let Some(t) = stream.next() {
            nodes.push(self.parse_token(t, stream)?);
        }
        Ok(nodes)
    }

    pub fn parse_token(&self, token: TopToken, rest: &mut TokenStream) -> Result<Node> {
        match token {
            TopToken::Tag(t) => {
                let Some(f) = self.engine.tags.get(&t.name).cloned() else {
                    return Err(Error::parse(format!("tag \"{}\" not found", t.name)));
                };
                let node = f(&t, rest, self).map_err(|e| match e.kind {
                    ErrorKind::Tokenize | ErrorKind::Limit => e,
                    _ => Error { kind: ErrorKind::Parse, message: e.message },
                })?;
                Ok(Node::Tag(node))
            }
            TopToken::Output { src, content, .. } => {
                let mut tk = Tokenizer::new(src, content.0, content.1);
                Ok(Node::Output(tk.read_filtered_value()?))
            }
            html @ TopToken::Html { .. } => Ok(Node::Html(html_content(&html).into_boxed_str())),
        }
    }

    /// Parses nodes until a tag named in `stops` (LiquidJS `parseStream` with `tag:x` handlers).
    pub fn parse_until(&self, rest: &mut TokenStream, stops: &[&str]) -> Result<(Vec<Node>, Stop)> {
        let mut nodes = Vec::new();
        while let Some(t) = rest.next() {
            if let TopToken::Tag(tag) = &t {
                if stops.contains(&tag.name.as_str()) {
                    return Ok((nodes, Stop::Tag(tag.clone())));
                }
            }
            nodes.push(self.parse_token(t, rest)?);
        }
        Ok((nodes, Stop::End))
    }

    /// Parses a template string with this engine (`render 'a{{b}}'` file names).
    pub fn parse_str(&self, s: &str) -> Result<Vec<Node>> {
        Ok(self.engine.parse(s)?.nodes)
    }
}
