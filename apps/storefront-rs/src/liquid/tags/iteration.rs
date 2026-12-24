//! `for` (with `limit`, `offset`, `offset: continue`, `reversed`, `else`), `tablerow`,
//! `cycle`, `break`, `continue`, and the `forloop` / `tablerowloop` objects.

use super::Hash;
use crate::liquid::context::Context;
use crate::liquid::engine::{render_nodes, Emitter, Engine, Node, Parser, Stop, TagNode, TokenStream};
use crate::liquid::error::{Error, Result};
use crate::liquid::expr::Expr;
use crate::liquid::filters::array::js_truthy;
use crate::liquid::lexer::TagToken;
use crate::liquid::value::*;
use std::any::Any;
use std::sync::Arc;

/// `forloop` (and `tablerowloop` when `cols` is set), as LiquidJS's `ForloopDrop`.
pub struct Forloop {
    pub i: usize,
    pub length: usize,
    pub name: Arc<str>,
    pub cols: Option<Value>,
}

impl Forloop {
    fn cols_n(&self) -> f64 {
        self.cols.as_ref().map_or(f64::NAN, js_number)
    }
    fn col0(&self) -> f64 {
        (self.i as f64) % self.cols_n()
    }
}

impl crate::liquid::value::Drop for Forloop {
    fn get(&self, key: &str) -> Value {
        let (i, len) = (self.i as f64, self.length as f64);
        match key {
            "i" | "index0" => Value::Num(i),
            "index" => Value::Num(i + 1.0),
            "length" => Value::Num(len),
            "name" => Value::Str(self.name.clone()),
            "first" => Value::Bool(self.i == 0),
            "last" => Value::Bool(i == len - 1.0),
            "rindex" => Value::Num(len - i),
            "rindex0" => Value::Num(len - i - 1.0),
            _ => match (&self.cols, key) {
                (Some(c), "cols") => c.clone(),
                (Some(_), "row") => Value::Num((i / self.cols_n()).floor() + 1.0),
                (Some(_), "col0") => Value::Num(self.col0()),
                (Some(_), "col") => Value::Num(self.col0() + 1.0),
                (Some(_), "col_first") => Value::Bool(self.col0() == 0.0),
                (Some(c), "col_last") => Value::Bool(matches!(c, Value::Num(n) if self.col0() + 1.0 == *n)),
                _ => Value::Undefined,
            },
        }
    }
    fn value_of(&self) -> Option<Value> {
        let mut s = format!(
            "{{\"i\":{},\"length\":{},\"name\":{}",
            self.i,
            self.length,
            crate::liquid::json::quote(&self.name)
        );
        if let Some(c) = &self.cols {
            let cj = crate::liquid::json::stringify_json(c, &Default::default()).unwrap_or_else(|| "null".into());
            s.push_str(&format!(",\"cols\":{cj}"));
        }
        s.push('}');
        Some(Value::from(s))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        let mut k: Vec<Arc<str>> = vec!["i".into(), "length".into(), "name".into()];
        if self.cols.is_some() {
            k.push("cols".into());
        }
        k
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// JavaScript `arr.slice(start, end)` with any values for the bounds.
fn js_slice(arr: &[Value], start: &Value, end: Option<&Value>) -> Vec<Value> {
    let len = arr.len();
    let s = js_rel_index(js_number(start), len);
    let e = match end {
        None => len,
        Some(Value::Undefined) => len,
        Some(v) => {
            let n = js_number(v);
            if n.is_infinite() && n > 0.0 {
                len
            } else {
                js_rel_index(n, len)
            }
        }
    };
    if s < e {
        arr[s..e].to_vec()
    } else {
        Vec::new()
    }
}

struct For {
    variable: String,
    collection: Expr,
    hash: Hash,
    body: Vec<Node>,
    otherwise: Vec<Node>,
}

impl TagNode for For {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let mut items = to_enumerable(&self.collection.eval(ctx)?);
        if items.is_empty() {
            return render_nodes(&self.otherwise, ctx, out);
        }
        let continue_key = format!("continue-{}-{}", self.variable, self.collection.text());
        let mut scope = Obj::new();
        scope.insert("continue", ctx.register(&continue_key).cloned().unwrap_or_else(|| Value::from(Obj::new())));
        ctx.push(scope);
        let hash = self.hash.render(ctx);
        ctx.pop();
        let hash = hash?;
        let present = |k: &str| hash.get(k).filter(|v| !matches!(v, Value::Undefined)).cloned();
        if let Some(off) = present("offset") {
            items = js_slice(&items, &off, None);
        }
        if let Some(lim) = present("limit") {
            items = js_slice(&items, &Value::Num(0.0), Some(&lim));
        }
        if present("reversed").is_some() {
            items.reverse();
        }
        let start = match hash.get("offset") {
            Some(v) if js_truthy(v) => v.clone(),
            _ => Value::Num(0.0),
        };
        ctx.set_register(&continue_key, js_plus(&start, &Value::Num(items.len() as f64)));
        let name: Arc<str> = format!("{}-{}", self.variable, self.collection.text()).into();
        let length = items.len();
        ctx.push(Obj::new());
        for (i, item) in items.into_iter().enumerate() {
            let top = ctx.top_mut();
            top.set("forloop", Value::Drop(Arc::new(Forloop { i, length, name: name.clone(), cols: None })));
            top.set(self.variable.as_str(), item);
            ctx.continue_called = false;
            ctx.break_called = false;
            render_nodes(&self.body, ctx, out)?;
            if ctx.break_called {
                break;
            }
        }
        ctx.continue_called = false;
        ctx.break_called = false;
        ctx.pop();
        Ok(())
    }
}

fn parse_for(t: &TagToken, rest: &mut TokenStream, p: &Parser) -> Result<Box<dyn TagNode>> {
    let mut tk = t.tokenizer();
    let variable = tk.read_identifier();
    let in_str = tk.read_identifier();
    let collection = tk.read_value()?;
    let (Some(collection), true) = (collection, !variable.is_empty() && in_str == "in") else {
        return Err(Error::parse(format!("illegal tag: {}", t.text())));
    };
    let hash = Hash::read(&mut tk)?;
    let mut body = Vec::new();
    let mut otherwise = Vec::new();
    let mut in_else = false;
    loop {
        let (nodes, stop) = p.parse_until(rest, &["else", "endfor"])?;
        if in_else { otherwise.extend(nodes) } else { body.extend(nodes) }
        let Stop::Tag(tag) = stop else { return Err(Error::parse(format!("tag {} not closed", t.text()))) };
        if !tag.args().is_empty() {
            return Err(Error::parse(format!("unexpected {:?}", tag.args())));
        }
        if tag.name == "else" {
            in_else = true;
        } else {
            break;
        }
    }
    Ok(Box::new(For { variable, collection, hash, body, otherwise }))
}

struct Tablerow {
    variable: String,
    collection: Expr,
    hash: Hash,
    body: Vec<Node>,
}

impl TagNode for Tablerow {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let all = to_enumerable(&self.collection.eval(ctx)?);
        let args = self.hash.render(ctx)?;
        let offset = match args.get("offset") {
            Some(v) if js_truthy(v) => v.clone(),
            _ => Value::Num(0.0),
        };
        let limit = match args.get("limit") {
            None | Some(Value::Undefined) => Value::Num(all.len() as f64),
            Some(v) => v.clone(),
        };
        let items = js_slice(&all, &offset, Some(&js_plus(&offset, &limit)));
        let cols = match args.get("cols") {
            Some(v) if js_truthy(v) => v.clone(),
            _ => Value::Num(items.len() as f64),
        };
        let name: Arc<str> = format!("{}-{}", self.variable, self.collection.text()).into();
        let length = items.len();
        ctx.push(Obj::new());
        for (i, item) in items.into_iter().enumerate() {
            let lp = Forloop { i, length, name: name.clone(), cols: Some(cols.clone()) };
            let (row, col0, col) = (lp.get("row"), lp.col0(), lp.col0() + 1.0);
            let top = ctx.top_mut();
            top.insert("tablerowloop", Value::Drop(Arc::new(lp)));
            top.insert(self.variable.as_str(), item);
            if col0 == 0.0 {
                if !matches!(row, Value::Num(r) if r == 1.0) {
                    out.write("</tr>")?;
                }
                out.write(&format!("<tr class=\"row{}\">", stringify(&row)))?;
            }
            out.write(&format!("<td class=\"col{}\">", num_to_string(col)))?;
            render_nodes(&self.body, ctx, out)?;
            out.write("</td>")?;
        }
        if length > 0 {
            out.write("</tr>")?;
        }
        ctx.pop();
        Ok(())
    }
}

fn parse_tablerow(t: &TagToken, rest: &mut TokenStream, p: &Parser) -> Result<Box<dyn TagNode>> {
    let mut tk = t.tokenizer();
    let variable = tk.read_identifier();
    tk.skip_blank();
    let pred = tk.read_identifier();
    let collection = tk.read_value()?;
    let (Some(collection), true) = (collection, pred == "in") else {
        return Err(Error::parse(format!("illegal tag: {}", t.text())));
    };
    let hash = Hash::read(&mut tk)?;
    let (body, stop) = p.parse_until(rest, &["endtablerow"])?;
    if let Stop::End = stop {
        return Err(Error::parse(format!("tag {} not closed", t.text())));
    }
    Ok(Box::new(Tablerow { variable, collection, hash, body }))
}

struct Cycle {
    group: Option<Expr>,
    candidates: Vec<Expr>,
}

impl TagNode for Cycle {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        let group = match &self.group {
            Some(g) => g.eval(ctx)?,
            None => Value::Undefined,
        };
        // LiquidJS keys a cycle by its group and the number of its candidates (the candidate
        // tokens print as "[object Object]"), so same-sized cycles share a position.
        let key = format!("cycle:{}:{}", js_string(&group), self.candidates.len());
        let idx = *ctx.cycles.get(&key).unwrap_or(&0);
        ctx.cycles.insert(key, (idx + 1) % self.candidates.len());
        let v = self.candidates[idx].eval(ctx)?;
        if js_truthy(&v) {
            out.write_value(&v)?;
        }
        Ok(())
    }
}

fn parse_cycle(t: &TagToken, _: &mut TokenStream, _: &Parser) -> Result<Box<dyn TagNode>> {
    let mut tk = t.tokenizer();
    let mut candidates = Vec::new();
    let mut group = None;
    let first = tk.read_value()?;
    tk.skip_blank();
    if let Some(f) = first {
        if tk.peek(0) == Some(':') {
            group = Some(f);
            tk.advance();
        } else {
            candidates.push(f);
        }
    }
    while !tk.end() {
        if let Some(v) = tk.read_value()? {
            candidates.push(v);
        }
        tk.read_to_public(",");
    }
    if candidates.is_empty() {
        return Err(Error::parse(format!("empty candidates: \"{}\"", t.text())));
    }
    Ok(Box::new(Cycle { group, candidates }))
}

struct Flag(bool);

impl TagNode for Flag {
    fn render(&self, ctx: &mut Context, _: &mut Emitter) -> Result<()> {
        if self.0 {
            ctx.break_called = true;
        } else {
            ctx.continue_called = true;
        }
        Ok(())
    }
}

pub fn register(e: &mut Engine) {
    e.register_tag("for", parse_for);
    e.register_tag("tablerow", parse_tablerow);
    e.register_tag("cycle", parse_cycle);
    e.register_tag("break", |_, _, _| Ok(Box::new(Flag(true)) as Box<dyn TagNode>));
    e.register_tag("continue", |_, _, _| Ok(Box::new(Flag(false)) as Box<dyn TagNode>));
}
