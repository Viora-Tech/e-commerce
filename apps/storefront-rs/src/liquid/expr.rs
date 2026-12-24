//! Expressions: values, variable paths, ranges, operators (`==`, `contains`, `and`, `not`...)
//! and filter chains, evaluated with LiquidJS's rules (no short-circuit, right-associative
//! `and`/`or`, `nil`/`empty`/`blank` compare as drops).

use super::context::Context;
use super::error::Result;
use super::filters::Args;
use super::value::*;
use std::sync::Arc;

#[derive(Clone, Debug)]
pub enum Expr {
    Lit { value: Value, text: Arc<str> },
    Path { root: Option<Box<Expr>>, props: Vec<Expr>, text: Arc<str> },
    Range { lhs: Box<Expr>, rhs: Box<Expr>, text: Arc<str> },
}

#[allow(non_snake_case)]
impl Expr {
    pub fn lit(value: Value) -> Expr {
        Expr::Lit { value, text: Arc::from("") }
    }
    #[allow(non_upper_case_globals)]
    pub fn Range(lhs: Box<Expr>, rhs: Box<Expr>) -> Expr {
        Expr::Range { lhs, rhs, text: Arc::from("") }
    }
    pub fn with_text(self, t: String) -> Expr {
        match self {
            Expr::Lit { value, .. } => Expr::Lit { value, text: t.into() },
            Expr::Range { lhs, rhs, .. } => Expr::Range { lhs, rhs, text: t.into() },
            p => p,
        }
    }
    /// The source text (`getText()`), used for `forloop.name`, `render ... for x` and filter keys.
    pub fn text(&self) -> &str {
        match self {
            Expr::Lit { text, .. } | Expr::Path { text, .. } | Expr::Range { text, .. } => text,
        }
    }
    pub fn is_quoted_or_literal(&self) -> bool {
        matches!(self, Expr::Lit { .. })
    }

    /// LiquidJS `evalToken`: the value, drops kept.
    pub fn eval(&self, ctx: &mut Context) -> Result<Value> {
        match self {
            Expr::Lit { value, .. } => Ok(value.clone()),
            Expr::Path { root: None, props, .. } if props.iter().all(|p| matches!(p, Expr::Lit { .. })) => {
                // Fast path for `a.b.c` / `a['b']`: literal segments are read in place, with no
                // key list or key copies (same result as the general case below).
                let mut it = props.iter().map(|p| match p {
                    Expr::Lit { value, .. } => value,
                    _ => unreachable!(),
                });
                let Some(first) = it.next() else { return Ok(Value::Undefined) };
                let mut v = ctx.get(std::slice::from_ref(first));
                for k in it {
                    v = crate::liquid::context::read_property(&v, k);
                }
                Ok(v)
            }
            Expr::Path { root, props, .. } => {
                let mut keys = Vec::with_capacity(props.len());
                for p in props {
                    keys.push(to_value(&p.eval(ctx)?));
                }
                match root {
                    Some(r) => {
                        let base = r.eval(ctx)?;
                        Ok(ctx.get_from(base, &keys))
                    }
                    None => Ok(ctx.get(&keys)),
                }
            }
            Expr::Range { lhs, rhs, .. } => {
                let low = js_number(&to_value(&lhs.eval(ctx)?));
                let high = js_number(&to_value(&rhs.eval(ctx)?));
                ctx.use_memory(high - low + 1.0)?;
                let mut out = Vec::new();
                let stop = high + 1.0;
                let mut i = low;
                while i < stop {
                    out.push(Value::Num(i));
                    i += 1.0;
                }
                Ok(Value::from(out))
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    Eq,
    Ne,
    Gt,
    Lt,
    Ge,
    Le,
    Contains,
    Not,
    And,
    Or,
}

impl Op {
    fn precedence(self) -> u8 {
        match self {
            Op::And | Op::Or => 0,
            Op::Not => 1,
            _ => 2,
        }
    }
}

#[derive(Clone, Debug)]
pub enum ExprPart {
    Operand(Expr),
    Op(Op),
}

/// An expression in postfix order (LiquidJS `Expression`).
#[derive(Clone, Debug)]
pub struct Expression {
    pub postfix: Vec<ExprPart>,
}

impl Expression {
    pub fn from_infix(parts: Vec<ExprPart>) -> Self {
        let mut out = Vec::new();
        let mut ops: Vec<Op> = Vec::new();
        for part in parts {
            match part {
                ExprPart::Op(op) => {
                    while let Some(top) = ops.last() {
                        if top.precedence() > op.precedence() {
                            out.push(ExprPart::Op(ops.pop().unwrap_or(op)));
                        } else {
                            break;
                        }
                    }
                    ops.push(op);
                }
                operand => out.push(operand),
            }
        }
        while let Some(op) = ops.pop() {
            out.push(ExprPart::Op(op));
        }
        Expression { postfix: out }
    }
    pub fn valid(&self) -> bool {
        !self.postfix.is_empty()
    }
    pub fn single(&self) -> Option<&Expr> {
        match self.postfix.as_slice() {
            [ExprPart::Operand(e)] => Some(e),
            _ => None,
        }
    }

    pub fn eval(&self, ctx: &mut Context) -> Result<Value> {
        let mut stack: Vec<Value> = Vec::new();
        for part in &self.postfix {
            match part {
                ExprPart::Operand(e) => stack.push(e.eval(ctx)?),
                ExprPart::Op(Op::Not) => {
                    let v = stack.pop().unwrap_or_default();
                    stack.push(Value::Bool(is_falsy(&v)));
                }
                ExprPart::Op(op) => {
                    let r = stack.pop().unwrap_or_default();
                    let l = stack.pop().unwrap_or_default();
                    stack.push(Value::Bool(binary(*op, &l, &r)));
                }
            }
        }
        Ok(stack.into_iter().next().unwrap_or_default())
    }
}

fn binary(op: Op, l: &Value, r: &Value) -> bool {
    match op {
        Op::Eq => liquid_equals(l, r),
        Op::Ne => !liquid_equals(l, r),
        Op::Gt => liquid_compare(Rel::Gt, l, r),
        Op::Lt => liquid_compare(Rel::Lt, l, r),
        Op::Ge => liquid_compare(Rel::Ge, l, r),
        Op::Le => liquid_compare(Rel::Le, l, r),
        Op::Contains => contains(l, r),
        Op::And => is_truthy(l) && is_truthy(r),
        Op::Or => is_truthy(l) || is_truthy(r),
        Op::Not => false,
    }
}

/// `contains`: list membership by `==`, else JavaScript `indexOf` on strings.
pub fn contains(l: &Value, r: &Value) -> bool {
    match to_value(l) {
        Value::Array(a) => a.iter().any(|x| liquid_equals(x, r)),
        Value::Str(s) => {
            let needle = js_string(&to_value(r));
            s.contains(needle.as_str())
        }
        _ => false,
    }
}

#[derive(Clone, Debug)]
pub enum FilterArg {
    Pos(Expr),
    Named(Arc<str>, Option<Expr>),
}

#[derive(Clone, Debug)]
pub struct FilterCall {
    pub name: Arc<str>,
    pub args: Vec<FilterArg>,
}

impl FilterCall {
    pub fn new(name: String, args: Vec<FilterArg>) -> Self {
        FilterCall { name: name.into(), args }
    }
}

/// A value with its filters (`product.title | upcase | append: '!'`).
#[derive(Clone, Debug)]
pub struct FilteredValue {
    pub initial: Expression,
    pub filters: Vec<FilterCall>,
}

impl FilteredValue {
    pub fn eval(&self, ctx: &mut Context) -> Result<Value> {
        let mut val = self.initial.eval(ctx)?;
        for f in &self.filters {
            let mut args = Args::default();
            for a in &f.args {
                match a {
                    FilterArg::Pos(e) => args.push(None, e.eval(ctx)?),
                    FilterArg::Named(k, e) => {
                        let v = match e {
                            Some(e) => e.eval(ctx)?,
                            None => Value::Undefined,
                        };
                        args.push(Some(k.clone()), v)
                    }
                }
            }
            // Unknown filters pass their input through (LiquidJS `strictFilters: false`).
            if let Some(imp) = ctx.engine.filter(&f.name) {
                val = imp(ctx, val, &args)?;
            }
        }
        Ok(val)
    }
}
