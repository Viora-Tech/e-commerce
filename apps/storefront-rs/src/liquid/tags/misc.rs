//! `comment`, `{% # ... %}`, `raw`, `liquid`, `block`.
//! (`layout` is a no-op in the theme engine, see `shopify.rs`; LiquidJS's own file layouts are
//! not supported.)

use crate::liquid::context::Context;
use crate::liquid::engine::{render_nodes, Emitter, Engine, Node, Parser, Stop, TagNode, TokenStream};
use crate::liquid::error::{Error, Result};
use crate::liquid::lexer::{TagToken, TopToken};
use crate::liquid::value::*;
use std::any::Any;
use std::sync::Arc;

pub struct Nothing;

impl TagNode for Nothing {
    fn render(&self, _: &mut Context, _: &mut Emitter) -> Result<()> {
        Ok(())
    }
}

struct Text(String);

impl TagNode for Text {
    fn render(&self, _: &mut Context, out: &mut Emitter) -> Result<()> {
        out.write(&self.0)
    }
}

struct Body(Vec<Node>);

impl TagNode for Body {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        render_nodes(&self.0, ctx, out)
    }
}

/// Skips tokens up to `end` without parsing them.
pub fn skip_until(t: &TagToken, rest: &mut TokenStream, end: &str) -> Result<()> {
    while let Some(tok) = rest.next() {
        if let TopToken::Tag(tag) = &tok {
            if tag.name == end {
                return Ok(());
            }
        }
    }
    Err(Error::parse(format!("tag {} not closed", t.text())))
}

/// `{{ block.super }}` inside a `block`: nothing, as there is no parent layout.
struct BlockDrop;

impl crate::liquid::value::Drop for BlockDrop {
    fn get(&self, key: &str) -> Value {
        if key == "super" {
            Value::from("")
        } else {
            Value::Undefined
        }
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

struct Block(Vec<Node>);

impl TagNode for Block {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let mut scope = Obj::new();
        scope.insert("block", Value::Drop(Arc::new(BlockDrop)));
        ctx.push(scope);
        let r = render_nodes(&self.0, ctx, out);
        ctx.pop();
        r
    }
}

pub fn register(e: &mut Engine) {
    e.register_tag("comment", |t, rest, _| {
        skip_until(t, rest, "endcomment")?;
        Ok(Box::new(Nothing) as Box<dyn TagNode>)
    });
    e.register_tag("#", |t, _, _| {
        let args = t.args();
        let mut lines = args.split('\n');
        lines.next();
        for line in lines {
            let trimmed = line.trim_start_matches(crate::liquid::value::js_space);
            if !trimmed.is_empty() && !trimmed.starts_with('#') {
                return Err(Error::parse("every line of an inline comment must start with a '#' character"));
            }
        }
        Ok(Box::new(Nothing) as Box<dyn TagNode>)
    });
    e.register_tag("raw", |t, rest, _| {
        let mut text = String::new();
        while let Some(tok) = rest.next() {
            if let TopToken::Tag(tag) = &tok {
                if tag.name == "endraw" {
                    return Ok(Box::new(Text(text)) as Box<dyn TagNode>);
                }
            }
            text.push_str(&tok.text());
        }
        Err(Error::parse(format!("tag {} not closed", t.text())))
    });
    e.register_tag("liquid", |t, _, p: &Parser| {
        let mut tk = t.tokenizer();
        let tokens = tk.read_liquid_tag_tokens()?;
        let mut stream = TokenStream::new(tokens);
        Ok(Box::new(Body(p.parse_all(&mut stream)?)) as Box<dyn TagNode>)
    });
    e.register_tag("block", |t, rest, p: &Parser| {
        let (body, stop) = p.parse_until(rest, &["endblock"])?;
        if let Stop::End = stop {
            return Err(Error::parse(format!("tag {} not closed", t.text())));
        }
        Ok(Box::new(Block(body)) as Box<dyn TagNode>)
    });
}
