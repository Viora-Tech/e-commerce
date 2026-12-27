//! `{% paginate list by 12 %}`: one page (themes get at most 50 items), with the `paginate`
//! object. Port of `PaginateTag` in `packages/core/src/theme-import/engine.ts`: the list is not
//! sliced, `parts` is empty, `next` links to `?page=2` when there is more than one page, and a
//! page size that is not a plain number (`by section.settings.x`) counts as 12, like TS.

use crate::liquid::context::Context;
use crate::liquid::engine::{render_to_string, Emitter, Engine, Node, Parser, Stop, TagNode, TokenStream};
use crate::liquid::error::{Error, Result};
use crate::liquid::expr::FilteredValue;
use crate::liquid::lexer::{TagToken, Tokenizer};
use crate::liquid::value::*;
use regex::Regex;
use std::sync::OnceLock;

struct Paginate {
    list: FilteredValue,
    size: f64,
    body: Vec<Node>,
}

fn by_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^(.*?)\s+by\s+(\S+)").expect("paginate regex"))
}

/// JavaScript `Number(s) || 12`.
pub fn page_size(s: Option<&str>) -> f64 {
    let n = s.map(str_to_number).unwrap_or(f64::NAN);
    if n == 0.0 || n.is_nan() {
        12.0
    } else {
        n
    }
}

/// The `paginate` object for `list` in pages of `size` (also the section engine's
/// `shopify_paginate`).
pub fn paginate_object(value: &Value, size: f64) -> Value {
    let items = match value {
        Value::Array(a) => a.len() as f64,
        _ => 0.0,
    };
    let pages = (items / size).ceil().max(1.0);
    let mut p = Obj::new();
    p.insert("current_page", Value::Num(1.0));
    p.insert("current_offset", Value::Num(0.0));
    p.insert("items", Value::Num(items));
    p.insert("page_size", Value::Num(size));
    p.insert("pages", Value::Num(pages));
    p.insert("parts", Value::from(Vec::<Value>::new()));
    let next = if pages > 1.0 {
        let mut n = Obj::new();
        n.insert("title", Value::from("Next"));
        n.insert("url", Value::from("?page=2"));
        n.insert("is_link", Value::Bool(true));
        Value::from(n)
    } else {
        Value::Null
    };
    p.insert("next", next);
    p.insert("previous", Value::Null);
    p.insert("page_param", Value::from("page"));
    Value::from(p)
}

impl TagNode for Paginate {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let value = self.list.eval(ctx)?;
        let mut scope = Obj::new();
        scope.insert("paginate", paginate_object(&value, self.size));
        ctx.push(scope);
        let inner = render_to_string(&self.body, ctx);
        ctx.pop();
        out.write(&inner?)
    }
}

fn parse_paginate(t: &TagToken, rest: &mut TokenStream, p: &Parser) -> Result<Box<dyn TagNode>> {
    let args = t.args();
    let trimmed = args.trim();
    let caps = by_re().captures(trimmed);
    let list_src = caps.as_ref().and_then(|c| c.get(1)).map(|m| m.as_str().to_string()).unwrap_or(args.clone());
    let size = page_size(caps.as_ref().and_then(|c| c.get(2)).map(|m| m.as_str()));
    let list = Tokenizer::from_str(&list_src).read_filtered_value()?;
    let (body, stop) = p.parse_until(rest, &["endpaginate"])?;
    if let Stop::End = stop {
        return Err(Error::parse(format!("tag {} not closed", t.text())));
    }
    Ok(Box::new(Paginate { list, size, body }))
}

pub fn register(e: &mut Engine) {
    e.register_tag("paginate", parse_paginate);
}
