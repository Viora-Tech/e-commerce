//! `assign`, `capture`, `increment`, `decrement`, `echo`.

use crate::liquid::context::Context;
use crate::liquid::engine::{render_to_string, Emitter, Engine, Node, Parser, Stop, TagNode, TokenStream};
use crate::liquid::error::{Error, Result};
use crate::liquid::expr::FilteredValue;
use crate::liquid::lexer::TagToken;
use crate::liquid::value::*;

pub struct Assign {
    pub key: String,
    pub value: FilteredValue,
    /// Shopify's rule (our `AssignTag`): `blank` and `empty` store ''.
    pub empty_literals_as_string: bool,
}

impl TagNode for Assign {
    fn render(&self, ctx: &mut Context, _: &mut Emitter) -> Result<()> {
        let v = self.value.eval(ctx)?;
        let v = match v {
            Value::Lit(Literal::Empty | Literal::Blank) if self.empty_literals_as_string => Value::from(""),
            v => v,
        };
        ctx.assign(&self.key, v);
        Ok(())
    }
}

pub fn parse_assign(token: &TagToken, shopify: bool) -> Result<Box<dyn TagNode>> {
    let mut tk = token.tokenizer();
    let key = tk.read_identifier();
    if key.is_empty() {
        return Err(Error::parse("expected variable name"));
    }
    tk.skip_blank();
    if tk.peek(0) != Some('=') {
        return Err(Error::parse("expected \"=\""));
    }
    tk.advance();
    let value = tk.read_filtered_value()?;
    Ok(Box::new(Assign { key, value, empty_literals_as_string: shopify }))
}

struct Capture {
    key: String,
    body: Vec<Node>,
}

impl TagNode for Capture {
    fn render(&self, ctx: &mut Context, _: &mut Emitter) -> Result<()> {
        let html = render_to_string(&self.body, ctx)?;
        ctx.assign(&self.key, Value::from(html));
        Ok(())
    }
}

/// `increment` / `decrement`: counters on the render's environment, apart from `assign`.
struct Counter {
    key: String,
    step: f64,
}

impl TagNode for Counter {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let env = ctx.environments_mut();
        let cur = match env.get(&self.key) {
            Some(Value::Num(n)) => *n,
            _ => 0.0,
        };
        let next = cur + self.step;
        env.insert(self.key.as_str(), Value::Num(next));
        let shown = if self.step > 0.0 { cur } else { next };
        out.write(&num_to_string(shown))
    }
}

struct Echo {
    value: Option<FilteredValue>,
}

impl TagNode for Echo {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        if let Some(v) = &self.value {
            let val = v.eval(ctx)?;
            out.write_value(&to_value(&val))?;
        }
        Ok(())
    }
}

pub fn register(e: &mut Engine) {
    e.register_tag("assign", |t, _, _| parse_assign(t, false));
    e.register_tag("capture", |t, rest: &mut TokenStream, p: &Parser| {
        let mut tk = t.tokenizer();
        let mut key = tk.read_identifier();
        if key.is_empty() {
            key = tk.read_quoted().ok_or_else(|| Error::parse("invalid capture name"))?;
        }
        let (body, stop) = p.parse_until(rest, &["endcapture"])?;
        if let Stop::End = stop {
            return Err(Error::parse(format!("tag {} not closed", t.text())));
        }
        Ok(Box::new(Capture { key, body }) as Box<dyn TagNode>)
    });
    e.register_tag("increment", |t, _, _| Ok(Box::new(Counter { key: t.tokenizer().read_identifier(), step: 1.0 }) as Box<dyn TagNode>));
    e.register_tag("decrement", |t, _, _| Ok(Box::new(Counter { key: t.tokenizer().read_identifier(), step: -1.0 }) as Box<dyn TagNode>));
    e.register_tag("echo", |t, _, _| {
        let mut tk = t.tokenizer();
        tk.skip_blank();
        let value = if tk.end() { None } else { Some(tk.read_filtered_value()?) };
        Ok(Box::new(Echo { value }) as Box<dyn TagNode>)
    });
}
