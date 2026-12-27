//! List filters: `join`, `first`, `last`, `reverse`, `sort`, `sort_natural`, `size`, `map`,
//! `sum`, `compact`, `concat`, `push`, `unshift`, `pop`, `shift`, `slice`, `where`, `reject`,
//! `where_exp`, `reject_exp`, `group_by`, `group_by_exp`, `has`, `has_exp`, `find`,
//! `find_exp`, `find_index`, `find_index_exp`, `uniq`, `sample`.

use crate::liquid::context::{read_property, Context};
use crate::liquid::engine::Engine;
use crate::liquid::error::Result;
use crate::liquid::expr::Expr;
use crate::liquid::filters::Args;
use crate::liquid::lexer::Tokenizer;
use crate::liquid::value::*;
use std::cmp::Ordering;

/// A property path read from an item (`map: 'a.b'`): the string split on dots.
pub fn dotted(item: &Value, prop: &Value) -> Value {
    let p = stringify(prop);
    let mut v = item.clone();
    for k in p.split('.') {
        v = read_property(&v, &Value::from(k));
    }
    v
}

/// The property token `where`, `group_by`, `find`... read (LiquidJS `readScopeValue`).
pub fn scope_path(prop: &Value) -> Result<Option<Expr>> {
    Tokenizer::from_str(&stringify(prop)).read_scope_value()
}

/// Evaluates a property path with `item` as the scope (LiquidJS `ctx.spawn(item)`): keys the
/// item lacks fall back to globals.
pub fn eval_on_item(ctx: &mut Context, path: &Option<Expr>, item: &Value) -> Result<Value> {
    let Some(Expr::Path { root: None, props, .. }) = path else { return Ok(Value::Undefined) };
    let mut keys = Vec::new();
    for p in props {
        keys.push(to_value(&p.eval(ctx)?));
    }
    let Some(first) = keys.first() else { return Ok(Value::Undefined) };
    let present = match item {
        Value::Object(o) => o.contains_key(&key_string(first)),
        Value::Array(_) | Value::Str(_) | Value::Drop(_) => !matches!(read_property(item, first), Value::Undefined),
        _ => false,
    };
    let base = if present { item.clone() } else { ctx.globals.clone() };
    Ok(ctx.get_from(base, &keys))
}

/// JavaScript truthiness (`if (value)`).
pub fn js_truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null | Value::Bool(false) => false,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}

fn ordered_compare(a: &Value, b: &Value) -> Ordering {
    match (a.is_nil(), b.is_nil()) {
        (true, true) => return Ordering::Equal,
        (true, false) => return Ordering::Greater,
        (false, true) => return Ordering::Less,
        _ => {}
    }
    if js_less(a, b) == Some(true) {
        Ordering::Less
    } else if js_less(b, a) == Some(true) {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

fn case_insensitive_compare(a: &Value, b: &Value) -> Ordering {
    match (a.is_nil(), b.is_nil()) {
        (true, true) => return Ordering::Equal,
        (true, false) => return Ordering::Greater,
        (false, true) => return Ordering::Less,
        _ => {}
    }
    let x: Vec<u16> = js_string(a).to_lowercase().encode_utf16().collect();
    let y: Vec<u16> = js_string(b).to_lowercase().encode_utf16().collect();
    x.cmp(&y)
}

fn sort_by(arr: &Value, prop: &Value, cmp: fn(&Value, &Value) -> Ordering) -> Value {
    let mut pairs: Vec<(Value, Value)> = to_array(arr)
        .into_iter()
        .map(|item| {
            let key = if js_truthy(prop) { dotted(&item, prop) } else { item.clone() };
            (item, key)
        })
        .collect();
    pairs.sort_by(|a, b| cmp(&a.1, &b.1));
    Value::from(pairs.into_iter().map(|p| p.0).collect::<Vec<_>>())
}

fn matches_expected(value: &Value, expected: &Value) -> bool {
    if matches!(expected, Value::Undefined) {
        is_truthy(value)
    } else {
        liquid_equals(value, expected)
    }
}

pub fn filter_where(ctx: &mut Context, include: bool, arr: &Value, prop: &Value, expected: &Value) -> Result<Value> {
    let items = to_array(arr);
    ctx.use_memory(items.len() as f64)?;
    let path = scope_path(prop)?;
    let mut out = Vec::new();
    for item in items {
        let v = eval_on_item(ctx, &path, &item)?;
        if matches_expected(&v, expected) == include {
            out.push(item);
        }
    }
    Ok(Value::from(out))
}

fn parse_exp(exp: &Value) -> Result<crate::liquid::expr::FilteredValue> {
    Tokenizer::from_str(&stringify(exp)).read_filtered_value()
}

fn with_item<R>(ctx: &mut Context, name: &str, item: &Value, f: impl FnOnce(&mut Context) -> Result<R>) -> Result<R> {
    let mut scope = Obj::new();
    scope.insert(name, item.clone());
    ctx.push(scope);
    let out = f(ctx);
    ctx.pop();
    out
}

fn filter_exp(ctx: &mut Context, include: bool, arr: &Value, name: &Value, exp: &Value) -> Result<Value> {
    let exp = parse_exp(exp)?;
    let name = js_string(name);
    let items = to_array(arr);
    ctx.use_memory(items.len() as f64)?;
    let mut out = Vec::new();
    for item in items {
        let v = with_item(ctx, &name, &item, |c| exp.eval(c))?;
        if matches!(v, Value::Bool(b) if b == include) {
            out.push(item);
        }
    }
    Ok(Value::from(out))
}

fn search(ctx: &mut Context, arr: &Value, prop: &Value, expected: &Value) -> Result<Option<(usize, Value)>> {
    let path = scope_path(prop)?;
    for (i, item) in to_array(arr).into_iter().enumerate() {
        let v = eval_on_item(ctx, &path, &item)?;
        if matches_expected(&v, expected) {
            return Ok(Some((i, item)));
        }
    }
    Ok(None)
}

fn search_exp(ctx: &mut Context, arr: &Value, name: &Value, exp: &Value) -> Result<Option<(usize, Value)>> {
    let exp = parse_exp(exp)?;
    let name = js_string(name);
    for (i, item) in to_array(arr).into_iter().enumerate() {
        let v = with_item(ctx, &name, &item, |c| exp.eval(c))?;
        if js_truthy(&v) {
            return Ok(Some((i, item)));
        }
    }
    Ok(None)
}

fn group(pairs: Vec<(Value, Value)>) -> Value {
    let mut groups: Vec<(Value, Vec<Value>)> = Vec::new();
    for (key, item) in pairs {
        match groups.iter_mut().find(|(k, _)| same_value_zero(k, &key)) {
            Some((_, items)) => items.push(item),
            None => groups.push((key, vec![item])),
        }
    }
    Value::from(
        groups
            .into_iter()
            .map(|(name, items)| {
                let mut o = Obj::new();
                o.insert("name", name);
                o.insert("items", Value::from(items));
                Value::from(o)
            })
            .collect::<Vec<_>>(),
    )
}

/// JavaScript `.length` of a value, if it has one (strings, lists, objects with `length`).
fn js_length(v: &Value) -> Option<f64> {
    match v {
        Value::Str(s) => Some(utf16_len(s) as f64),
        Value::Array(a) => Some(a.len() as f64),
        Value::Object(o) => match o.get("length") {
            Some(Value::Num(n)) => Some(*n),
            _ => None,
        },
        Value::Drop(d) => match d.get("length") {
            Value::Num(n) => Some(n),
            _ => None,
        },
        _ => None,
    }
}

pub fn register(e: &mut Engine) {
    e.register_filter("join", |ctx, v, a| {
        let arr = to_array(&v);
        let sep = match to_value(&a.js(0)) {
            x if x.is_nil() => " ".to_string(),
            x => stringify(&x),
        };
        let parts: Vec<String> = arr.iter().map(|x| if x.is_nil() { String::new() } else { js_string(x) }).collect();
        let size: usize = parts.iter().map(|p| p.len()).sum::<usize>() + sep.len() * arr.len().saturating_sub(1);
        ctx.use_memory(size as f64)?;
        Ok(Value::from(parts.join(&sep)))
    });
    e.register_filter("first", |_, v, _| {
        let v = to_value(&v);
        Ok(match &v {
            Value::Array(a) => a.first().cloned().unwrap_or_default(),
            Value::Str(s) if !s.is_empty() => read_property(&v, &Value::Num(0.0)).or_index(s, 0),
            _ => match js_length(&v) {
                Some(l) if l != 0.0 => read_property(&v, &Value::from("0")),
                _ => Value::from(""),
            },
        })
    });
    e.register_filter("last", |_, v, _| {
        let v = to_value(&v);
        Ok(match &v {
            Value::Array(a) => a.last().cloned().unwrap_or_default(),
            Value::Str(s) if !s.is_empty() => {
                let n = utf16_len(s);
                Value::from(utf16_slice(s, n - 1, n))
            }
            _ => match js_length(&v) {
                Some(l) if l != 0.0 => read_property(&v, &Value::from(num_to_string(l - 1.0))),
                _ => Value::from(""),
            },
        })
    });
    e.register_filter("reverse", |ctx, v, _| {
        let mut arr = to_array(&v);
        ctx.use_memory(arr.len() as f64)?;
        arr.reverse();
        Ok(Value::from(arr))
    });
    e.register_filter("sort", |ctx, v, a| {
        ctx.use_memory(to_array(&v).len() as f64)?;
        Ok(sort_by(&v, &a.js(0), ordered_compare))
    });
    e.register_filter("sort_natural", |ctx, v, a| {
        ctx.use_memory(to_array(&v).len() as f64)?;
        Ok(sort_by(&v, &a.js(0), case_insensitive_compare))
    });
    e.register_filter("size", |_, v, _| Ok(Value::Num(js_length(&v).filter(|n| *n != 0.0 && !n.is_nan()).unwrap_or(0.0))));
    e.register_filter("map", |ctx, v, a| {
        let arr = to_array(&v);
        ctx.use_memory(arr.len() as f64)?;
        let prop = a.js(0);
        Ok(Value::from(arr.iter().map(|x| dotted(x, &prop)).collect::<Vec<_>>()))
    });
    e.register_filter("sum", |_, v, a| {
        let prop = a.js(0);
        let mut sum = 0.0;
        for item in to_array(&v) {
            let x = if js_truthy(&prop) { dotted(&item, &prop) } else { item };
            let n = js_number(&x);
            sum += if n.is_nan() { 0.0 } else { n };
        }
        Ok(Value::Num(sum))
    });
    e.register_filter("compact", |ctx, v, _| {
        let arr = to_array(&v);
        ctx.use_memory(arr.len() as f64)?;
        Ok(Value::from(arr.into_iter().filter(|x| !to_value(x).is_nil()).collect::<Vec<_>>()))
    });
    e.register_filter("concat", |ctx, v, a| {
        let mut l = to_array(&v);
        let r = if a.has(0) { to_array(&a.js(0)) } else { Vec::new() };
        ctx.use_memory((l.len() + r.len()) as f64)?;
        l.extend(r);
        Ok(Value::from(l))
    });
    e.register_filter("push", |ctx, v, a| {
        let mut l = to_array(&v);
        ctx.use_memory((l.len() + 1) as f64)?;
        l.push(a.js(0));
        Ok(Value::from(l))
    });
    e.register_filter("unshift", |ctx, v, a| {
        let mut l = to_array(&v);
        ctx.use_memory(l.len() as f64)?;
        l.insert(0, a.js(0));
        Ok(Value::from(l))
    });
    e.register_filter("pop", |ctx, v, _| {
        let mut l = to_array(&v);
        ctx.use_memory(l.len() as f64)?;
        l.pop();
        Ok(Value::from(l))
    });
    e.register_filter("shift", |ctx, v, _| {
        let mut l = to_array(&v);
        ctx.use_memory(l.len() as f64)?;
        if !l.is_empty() {
            l.remove(0);
        }
        Ok(Value::from(l))
    });
    e.register_filter("slice", |ctx, v, a| {
        let v = to_value(&v);
        if v.is_nil() {
            return Ok(Value::from(Vec::<Value>::new()));
        }
        let begin = js_number(&a.js(0));
        let length = if a.has(1) && !matches!(a.js(1), Value::Undefined) { js_number(&a.js(1)) } else { 1.0 };
        let (len, is_arr) = match &v {
            Value::Array(x) => (x.len(), true),
            other => (utf16_len(&stringify(other)), false),
        };
        let begin = if begin < 0.0 { len as f64 + begin } else { begin };
        if begin < 0.0 || length < 0.0 {
            return Ok(if is_arr { Value::from(Vec::<Value>::new()) } else { Value::from("") });
        }
        ctx.use_memory(length)?;
        let s = js_rel_index(begin, len);
        let e2 = js_rel_index(begin + length, len);
        Ok(match &v {
            Value::Array(x) => Value::from(if s < e2 { x[s..e2].to_vec() } else { Vec::new() }),
            other => Value::from(utf16_slice(&stringify(other), s, e2)),
        })
    });
    e.register_filter("where", |ctx, v, a| filter_where(ctx, true, &v, &a.js(0), &a.js(1)));
    e.register_filter("reject", |ctx, v, a| filter_where(ctx, false, &v, &a.js(0), &a.js(1)));
    e.register_filter("where_exp", |ctx, v, a| filter_exp(ctx, true, &v, &a.js(0), &a.js(1)));
    e.register_filter("reject_exp", |ctx, v, a| filter_exp(ctx, false, &v, &a.js(0), &a.js(1)));
    e.register_filter("group_by", |ctx, v, a| {
        let items = to_enumerable(&v);
        let path = scope_path(&a.js(0))?;
        ctx.use_memory(items.len() as f64)?;
        let mut pairs = Vec::new();
        for item in items {
            let k = eval_on_item(ctx, &path, &item)?;
            pairs.push((k, item));
        }
        Ok(group(pairs))
    });
    e.register_filter("group_by_exp", |ctx, v, a| {
        let exp = parse_exp(&a.js(1))?;
        let name = js_string(&a.js(0));
        let items = to_enumerable(&v);
        ctx.use_memory(items.len() as f64)?;
        let mut pairs = Vec::new();
        for item in items {
            let k = with_item(ctx, &name, &item, |c| exp.eval(c))?;
            pairs.push((k, item));
        }
        Ok(group(pairs))
    });
    e.register_filter("has", |ctx, v, a| Ok(Value::Bool(search(ctx, &v, &a.js(0), &a.js(1))?.is_some())));
    e.register_filter("has_exp", |ctx, v, a| Ok(Value::Bool(search_exp(ctx, &v, &a.js(0), &a.js(1))?.is_some())));
    e.register_filter("find_index", |ctx, v, a| {
        Ok(search(ctx, &v, &a.js(0), &a.js(1))?.map_or(Value::Undefined, |(i, _)| Value::Num(i as f64)))
    });
    e.register_filter("find_index_exp", |ctx, v, a| {
        Ok(search_exp(ctx, &v, &a.js(0), &a.js(1))?.map_or(Value::Undefined, |(i, _)| Value::Num(i as f64)))
    });
    e.register_filter("find", |ctx, v, a| Ok(search(ctx, &v, &a.js(0), &a.js(1))?.map_or(Value::Undefined, |(_, x)| x)));
    e.register_filter("find_exp", |ctx, v, a| {
        Ok(search_exp(ctx, &v, &a.js(0), &a.js(1))?.map_or(Value::Undefined, |(_, x)| x))
    });
    e.register_filter("uniq", |ctx, v, _| {
        let arr = to_array(&v);
        ctx.use_memory(arr.len() as f64)?;
        let mut out: Vec<Value> = Vec::new();
        for x in arr {
            if !out.iter().any(|y| same_value_zero(y, &x)) {
                out.push(x);
            }
        }
        Ok(Value::from(out))
    });
    e.register_filter("sample", |ctx, v, a| sample(ctx, &v, a));
}

/// Random picks (`sample`); not reproducible, so parity tests leave it out.
fn sample(ctx: &mut Context, v: &Value, a: &Args) -> Result<Value> {
    let v = to_value(v);
    if v.is_nil() {
        return Ok(Value::from(Vec::<Value>::new()));
    }
    let mut items: Vec<Value> = match &v {
        Value::Array(x) => x.as_ref().clone(),
        other => stringify(other).chars().map(|c| Value::from(c.to_string())).collect(),
    };
    ctx.use_memory(items.len() as f64)?;
    let seed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0) as u64;
    let mut s = seed | 1;
    for i in (1..items.len()).rev() {
        s ^= s << 13;
        s ^= s >> 7;
        s ^= s << 17;
        items.swap(i, (s % (i as u64 + 1)) as usize);
    }
    let count = if a.has(0) { to_number(&a.js(0)) } else { 1.0 };
    if count == 1.0 {
        return Ok(items.into_iter().next().unwrap_or_default());
    }
    let n = js_rel_index(count, items.len());
    Ok(Value::from(items.into_iter().take(n).collect::<Vec<_>>()))
}

trait OrIndex {
    fn or_index(self, s: &str, i: usize) -> Value;
}
impl OrIndex for Value {
    fn or_index(self, s: &str, i: usize) -> Value {
        match self {
            Value::Undefined => Value::from(utf16_slice(s, i, i + 1)),
            v => v,
        }
    }
}
