//! Tags. One file per group, each with a `register(&mut Engine)`:
//! `variables` (assign, capture, increment, decrement, echo), `control` (if, unless, case),
//! `iteration` (for, tablerow, cycle, break, continue), `partials` (render, include),
//! `misc` (comment, `#`, raw, liquid, layout, block), `shopify` (the structural Shopify tags
//! that are done), `stubs` (Shopify tags still to port).
//!
//! A tag is a parse function `Fn(&TagToken, &mut TokenStream, &Parser) -> Box<dyn TagNode>`;
//! block tags read their body with `parser.parse_until(rest, &["endx"])`.

pub mod control;
pub mod iteration;
pub mod misc;
pub mod partials;
pub mod shopify;
pub mod form;
pub mod paginate;
pub mod sections;
pub mod variables;

use super::context::Context;
use super::engine::Engine;
use super::error::Result;
use super::expr::Expr;
use super::lexer::Tokenizer;
use super::value::{Obj, Value};

/// Every tag LiquidJS registers by default.
pub fn register_core(e: &mut Engine) {
    variables::register(e);
    control::register(e);
    iteration::register(e);
    partials::register(e);
    misc::register(e);
}

/// `key: value` tag arguments (LiquidJS `Hash`).
#[derive(Clone, Debug, Default)]
pub struct Hash {
    /// Keys kept as shared strings so each render reuses them instead of copying.
    pub items: Vec<(std::sync::Arc<str>, Option<Expr>)>,
}

impl Hash {
    pub fn read(tk: &mut Tokenizer) -> Result<Hash> {
        Ok(Hash { items: tk.read_hashes()?.into_iter().map(|(k, v)| (k.into(), v)).collect() })
    }
    /// The values; a key with no value is `true`.
    pub fn render(&self, ctx: &mut Context) -> Result<Obj> {
        let mut o = Obj::new();
        for (k, v) in &self.items {
            let val = match v {
                None => Value::Bool(true),
                Some(e) => e.eval(ctx)?,
            };
            o.insert(k.clone(), val);
        }
        Ok(o)
    }
}
