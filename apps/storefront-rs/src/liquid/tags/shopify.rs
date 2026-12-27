//! The structural Shopify tags that are done: `assign` with Shopify's `blank`/`empty` rule
//! (`assign-tag.ts`), `schema` and `doc` (skipped), `layout` (no-op: the storefront owns the
//! page shell), `style` / `stylesheet` / `javascript` (wrap their body), and
//! `commerce_script_nonce` (the CSP nonce `bundle.ts` writes after every `<script`).
//! Source of truth: `packages/core/src/theme-import/engine.ts`.

use super::misc::{skip_until, Nothing};
use super::variables::parse_assign;
use crate::liquid::context::Context;
use crate::liquid::engine::{render_to_string, Emitter, Engine, Node, Parser, Stop, TagNode, TokenStream};
use crate::liquid::error::{Error, Result};
use crate::liquid::filters::html::escape;
use crate::liquid::lexer::TagToken;
use crate::liquid::runtime::ThemeRuntime;

/// The tag `bundle.ts` writes after `<script` in a theme's source.
pub const SCRIPT_NONCE_TAG: &str = "commerce_script_nonce";

/// ` nonce="..."`, or nothing when the render has no nonce (the editor).
pub fn nonce_attr(ctx: &Context) -> String {
    match ctx.runtime::<ThemeRuntime>() {
        Some(rt) if !rt.nonce.is_empty() => format!(" nonce=\"{}\"", escape_attr(&rt.nonce)),
        _ => String::new(),
    }
}

/// `escapeAttr` in filter-values.ts (`&`, `"`, `<`, `>`).
pub fn escape_attr(s: &str) -> String {
    s.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

struct Wrap {
    open: &'static str,
    close: &'static str,
    body: Vec<Node>,
}

impl TagNode for Wrap {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let html = render_to_string(&self.body, ctx)?;
        let open = if self.open.contains("<script") {
            self.open.replacen("<script", &format!("<script{}", nonce_attr(ctx)), 1)
        } else {
            self.open.to_string()
        };
        out.write(&format!("{open}{html}{}", self.close))
    }
}

fn wrap(e: &mut Engine, name: &'static str, open: &'static str, close: &'static str) {
    let end: &'static str = Box::leak(format!("end{name}").into_boxed_str());
    e.register_tag(name, move |t: &TagToken, rest: &mut TokenStream, p: &Parser| {
        let (body, stop) = p.parse_until(rest, &[end])?;
        if let Stop::End = stop {
            return Err(Error::parse(format!("tag {} not closed", t.text())));
        }
        Ok(Box::new(Wrap { open, close, body }) as Box<dyn TagNode>)
    });
}

struct ScriptNonce;

impl TagNode for ScriptNonce {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        out.write(&nonce_attr(ctx))
    }
}

pub fn register(e: &mut Engine) {
    e.register_tag("assign", |t, _, _| parse_assign(t, true));
    e.register_tag("schema", |t, rest, _| {
        skip_until(t, rest, "endschema")?;
        Ok(Box::new(Nothing) as Box<dyn TagNode>)
    });
    e.register_tag("doc", |t, rest, _| {
        skip_until(t, rest, "enddoc")?;
        Ok(Box::new(Nothing) as Box<dyn TagNode>)
    });
    e.register_tag("layout", |_, _, _| Ok(Box::new(Nothing) as Box<dyn TagNode>));
    e.register_tag(SCRIPT_NONCE_TAG, |_, _, _| Ok(Box::new(ScriptNonce) as Box<dyn TagNode>));
    wrap(e, "style", "<style data-shopify>", "</style>");
    wrap(e, "stylesheet", "<style>", "</style>");
    wrap(e, "javascript", "<script>", "</script>");
    let _ = escape;
}
