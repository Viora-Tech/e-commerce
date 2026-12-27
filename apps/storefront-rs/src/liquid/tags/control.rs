//! `if` / `elsif` / `else`, `unless`, `case` / `when`, with LiquidJS's quirks kept: every
//! matching `when` renders, a second `else` is ignored, `when` after `else` adds to the else.

use crate::liquid::context::Context;
use crate::liquid::engine::{render_nodes, Emitter, Engine, Node, Parser, Stop, TagNode, TokenStream};
use crate::liquid::error::{Error, Result};
use crate::liquid::expr::{Expr, FilteredValue};
use crate::liquid::lexer::TagToken;
use crate::liquid::value::*;

struct Branch {
    value: FilteredValue,
    truthy: bool,
    body: Vec<Node>,
}

struct If {
    branches: Vec<Branch>,
    otherwise: Vec<Node>,
}

impl TagNode for If {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        for b in &self.branches {
            let v = to_value(&b.value.eval(ctx)?);
            if is_truthy(&v) == b.truthy {
                return render_nodes(&b.body, ctx, out);
            }
        }
        render_nodes(&self.otherwise, ctx, out)
    }
}

fn not_closed(t: &TagToken) -> Error {
    Error::parse(format!("tag {} not closed", t.text()))
}

fn assert_empty(t: &TagToken) -> Result<()> {
    let args = t.args();
    if !args.is_empty() {
        return Err(Error::parse(format!("unexpected {args:?}")));
    }
    Ok(())
}

fn parse_if(t: &TagToken, rest: &mut TokenStream, p: &Parser) -> Result<Box<dyn TagNode>> {
    let mut branches = vec![Branch { value: t.tokenizer().read_filtered_value()?, truthy: true, body: Vec::new() }];
    let mut otherwise: Option<Vec<Node>> = None;
    loop {
        let (nodes, stop) = p.parse_until(rest, &["elsif", "else", "endif"])?;
        match &mut otherwise {
            Some(o) => o.extend(nodes),
            None => branches.last_mut().map(|b| b.body.extend(nodes)).unwrap_or(()),
        }
        let Stop::Tag(tag) = stop else { return Err(not_closed(t)) };
        match tag.name.as_str() {
            "elsif" => {
                if otherwise.is_some() {
                    return Err(Error::parse("unexpected elsif after else"));
                }
                branches.push(Branch { value: tag.tokenizer().read_filtered_value()?, truthy: true, body: Vec::new() });
            }
            "else" => {
                assert_empty(&tag)?;
                if otherwise.is_some() {
                    return Err(Error::parse("duplicated else"));
                }
                otherwise = Some(Vec::new());
            }
            _ => {
                assert_empty(&tag)?;
                break;
            }
        }
    }
    Ok(Box::new(If { branches, otherwise: otherwise.unwrap_or_default() }))
}

/// Where parsed nodes go while reading `unless` / `case`.
enum Slot {
    Discard,
    Branch(usize),
    Else,
}

fn parse_unless(t: &TagToken, rest: &mut TokenStream, p: &Parser) -> Result<Box<dyn TagNode>> {
    let mut branches = vec![Branch { value: t.tokenizer().read_filtered_value()?, truthy: false, body: Vec::new() }];
    let mut otherwise = Vec::new();
    let mut else_count = 0;
    let mut slot = Slot::Branch(0);
    loop {
        let (nodes, stop) = p.parse_until(rest, &["elsif", "else", "endunless"])?;
        match slot {
            Slot::Branch(i) => branches[i].body.extend(nodes),
            Slot::Else if else_count == 1 => otherwise.extend(nodes),
            _ => {}
        }
        let Stop::Tag(tag) = stop else { return Err(not_closed(t)) };
        match tag.name.as_str() {
            "elsif" => {
                if else_count > 0 {
                    slot = Slot::Discard;
                    continue;
                }
                branches.push(Branch { value: tag.tokenizer().read_filtered_value()?, truthy: true, body: Vec::new() });
                slot = Slot::Branch(branches.len() - 1);
            }
            "else" => {
                else_count += 1;
                slot = Slot::Else;
            }
            _ => break,
        }
    }
    Ok(Box::new(If { branches, otherwise }))
}

struct When {
    values: Vec<Expr>,
    body: Vec<Node>,
}

struct Case {
    value: FilteredValue,
    whens: Vec<When>,
    otherwise: Vec<Node>,
}

impl TagNode for Case {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let target = to_value(&self.value.eval(ctx)?);
        let mut hit = false;
        for w in &self.whens {
            for v in &w.values {
                let value = v.eval(ctx)?;
                if liquid_equals(&target, &value) {
                    render_nodes(&w.body, ctx, out)?;
                    hit = true;
                    break;
                }
            }
        }
        if !hit {
            render_nodes(&self.otherwise, ctx, out)?;
        }
        Ok(())
    }
}

fn parse_case(t: &TagToken, rest: &mut TokenStream, p: &Parser) -> Result<Box<dyn TagNode>> {
    let value = t.tokenizer().read_filtered_value()?;
    let mut whens: Vec<When> = Vec::new();
    let mut otherwise = Vec::new();
    let mut else_count = 0;
    let mut slot = Slot::Discard;
    loop {
        let (nodes, stop) = p.parse_until(rest, &["when", "else", "endcase"])?;
        match slot {
            Slot::Branch(i) => whens[i].body.extend(nodes),
            Slot::Else if else_count == 1 => otherwise.extend(nodes),
            _ => {}
        }
        let Stop::Tag(tag) = stop else { return Err(not_closed(t)) };
        match tag.name.as_str() {
            "when" => {
                if else_count > 0 {
                    continue;
                }
                let mut tk = tag.tokenizer();
                let mut values = Vec::new();
                while !tk.end() {
                    values.push(tk.read_value_or_throw()?);
                    tk.skip_blank();
                    if tk.peek(0) == Some(',') {
                        tk.read_to_public(",");
                    } else {
                        tk.read_to_public("or");
                    }
                }
                whens.push(When { values, body: Vec::new() });
                slot = Slot::Branch(whens.len() - 1);
            }
            "else" => {
                else_count += 1;
                slot = Slot::Else;
            }
            _ => break,
        }
    }
    Ok(Box::new(Case { value, whens, otherwise }))
}

pub fn register(e: &mut Engine) {
    e.register_tag("if", parse_if);
    e.register_tag("unless", parse_unless);
    e.register_tag("case", parse_case);
}
