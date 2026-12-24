//! `render` (isolated scope: only its arguments and globals; `with`, `for`, `as`) and
//! `include` (shares the caller's scope). Snippets come from the engine's `PartialSource`.
//! An unquoted name (`{% render block %}`) is an expression; when it evaluates to an app block
//! the engine's `render_value_hook` answers instead (TODO: app blocks, see TODO.md).

use super::Hash;
use crate::liquid::context::Context;
use crate::liquid::engine::{render_nodes, render_to_string, Emitter, Engine, Node, Parser, TagNode, TokenStream};
use crate::liquid::error::{Error, Result};
use crate::liquid::expr::Expr;
use crate::liquid::lexer::{TagToken, Tokenizer};
use crate::liquid::value::*;
use std::sync::Arc;

pub enum FileName {
    None,
    Static(String),
    Template(Vec<Node>),
    Expr(Expr),
}

fn parse_file(tk: &mut Tokenizer, p: &Parser) -> Result<FileName> {
    let Some(file) = tk.read_value()? else { return Err(Error::parse("illegal file path")) };
    if file.text() == "none" {
        return Ok(FileName::None);
    }
    if let Expr::Lit { value: Value::Str(s), text } = &file {
        if text.starts_with('"') || text.starts_with('\'') {
            let nodes = p.parse_str(s)?;
            if let [Node::Html(h)] = nodes.as_slice() {
                return Ok(FileName::Static(h.to_string()));
            }
            return Ok(FileName::Template(nodes));
        }
    }
    Ok(FileName::Expr(file))
}

/// The snippet name, or the hook's output for a value it claims (app blocks).
enum Target {
    Name(String),
    Done(String),
}

fn file_name(file: &FileName, ctx: &mut Context) -> Result<Target> {
    let v = match file {
        FileName::None => Value::Undefined,
        FileName::Static(s) => Value::from(s.as_str()),
        FileName::Template(nodes) => Value::from(render_to_string(nodes, ctx)?),
        FileName::Expr(e) => {
            let v = e.eval(ctx)?;
            if let Some(hook) = ctx.engine.render_value_hook.clone() {
                if let Some(out) = hook(ctx, &v) {
                    return Ok(Target::Done(out?));
                }
            }
            v
        }
    };
    let name = match &v {
        Value::Str(s) => s.to_string(),
        other => js_string(other),
    };
    if !crate::liquid::filters::array::js_truthy(&v) {
        return Err(Error::render(format!("illegal file path \"{name}\"")));
    }
    Ok(Target::Name(name))
}

struct Binding {
    value: Expr,
    alias: Option<String>,
}

struct Render {
    file: FileName,
    with: Option<Binding>,
    for_binding: Option<Binding>,
    hash: Hash,
}

impl TagNode for Render {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        // `render 'name'` (a fixed, non-empty name: almost every call) skips the name copy.
        let name: std::borrow::Cow<'_, str> = match &self.file {
            FileName::Static(s) if !s.is_empty() => std::borrow::Cow::Borrowed(s.as_str()),
            file => match file_name(file, ctx)? {
                Target::Done(html) => return out.write(&html),
                Target::Name(n) => std::borrow::Cow::Owned(n),
            },
        };
        let mut bottom = self.hash.render(ctx)?;
        if let Some(w) = &self.with {
            let v = w.value.eval(ctx)?;
            bottom.insert(w.alias.clone().unwrap_or_else(|| name.to_string()), v);
        }
        let tpl = ctx.engine.partial(&name)?;
        match &self.for_binding {
            Some(f) => {
                let items = to_enumerable(&f.value.eval(ctx)?);
                let alias = f.alias.clone().unwrap_or_else(|| "undefined".into());
                let loop_name: Arc<str> = format!("{}-{}", alias, f.value.text()).into();
                ctx.isolated(bottom, |c| {
                    let length = items.len();
                    for (i, item) in items.into_iter().enumerate() {
                        let fl = super::iteration::Forloop { i, length, name: loop_name.clone(), cols: None };
                        c.assign("forloop", Value::Drop(Arc::new(fl)));
                        c.assign(&alias, item);
                        render_nodes(&tpl.nodes, c, out)?;
                    }
                    Ok(())
                })
            }
            None => ctx.isolated(bottom, |c| render_nodes(&tpl.nodes, c, out)),
        }
    }
}

fn parse_render(t: &TagToken, _: &mut TokenStream, p: &Parser) -> Result<Box<dyn TagNode>> {
    let mut tk = t.tokenizer();
    let file = parse_file(&mut tk, p)?;
    let mut with = None;
    let mut for_binding = None;
    while !tk.end() {
        tk.skip_blank();
        let begin = tk.p;
        let keyword = tk.read_identifier();
        if keyword == "with" || keyword == "for" {
            tk.skip_blank();
            if tk.peek(0) != Some(':') {
                if let Some(value) = tk.read_value()? {
                    let before_as = tk.p;
                    let as_str = tk.read_identifier();
                    let alias = if as_str == "as" {
                        Some(tk.read_identifier())
                    } else {
                        tk.p = before_as;
                        None
                    };
                    let b = Binding { value, alias };
                    if keyword == "with" {
                        with = Some(b);
                    } else {
                        for_binding = Some(b);
                    }
                    tk.skip_blank();
                    if tk.peek(0) == Some(',') {
                        tk.advance();
                    }
                    continue;
                }
            }
        }
        tk.p = begin;
        break;
    }
    let hash = Hash::read(&mut tk)?;
    Ok(Box::new(Render { file, with, for_binding, hash }))
}

struct Include {
    file: FileName,
    with: Option<Expr>,
    hash: Hash,
}

impl TagNode for Include {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let name = match file_name(&self.file, ctx)? {
            Target::Done(html) => return out.write(&html),
            Target::Name(n) => n,
        };
        let mut scope = self.hash.render(ctx)?;
        if let Some(w) = &self.with {
            let v = w.eval(ctx)?;
            scope.insert(name.as_str(), v);
        }
        let tpl = ctx.engine.partial(&name)?;
        ctx.enter()?;
        ctx.push(scope);
        let r = render_nodes(&tpl.nodes, ctx, out);
        ctx.pop();
        ctx.leave();
        r
    }
}

fn parse_include(t: &TagToken, _: &mut TokenStream, p: &Parser) -> Result<Box<dyn TagNode>> {
    let mut tk = t.tokenizer();
    let file = parse_file(&mut tk, p)?;
    let begin = tk.p;
    let mut with = None;
    if tk.read_identifier() == "with" {
        tk.skip_blank();
        if tk.peek(0) != Some(':') {
            with = tk.read_value()?;
        } else {
            tk.p = begin;
        }
    } else {
        tk.p = begin;
    }
    let hash = Hash::read(&mut tk)?;
    Ok(Box::new(Include { file, with, hash }))
}

pub fn register(e: &mut Engine) {
    e.register_tag("render", parse_render);
    e.register_tag("include", parse_include);
}
