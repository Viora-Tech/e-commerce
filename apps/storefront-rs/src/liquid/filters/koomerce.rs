//! Our replacements for standard filters, as `registerShopifyFilters` installs them
//! (`packages/core/src/theme-import/filters.ts`): `default` keeps the value itself (an image
//! stays an image), `concat` treats one object as a list of one, `reject` compares with an
//! object's own field, `json` escapes `<`/`>`, `date` knows Shopify's named formats.

use crate::liquid::context::Context;
use crate::liquid::engine::Engine;
use crate::liquid::error::Result;
use crate::liquid::filters::array::{filter_where, js_truthy};
use crate::liquid::filters::date;
use crate::liquid::filters::Args;
use crate::liquid::json::{stringify_json, JsonOpts};
use crate::liquid::value::*;

/// `str()` in filter-values.ts: nil is '', a drop prints its `valueOf()`, else `String(v)`.
pub fn ks(v: &Value) -> String {
    match v {
        Value::Undefined | Value::Null => String::new(),
        Value::Lit(_) | Value::Drop(_) => match to_value(v) {
            x if x.is_nil() => String::new(),
            x if x.is_object_like() => "[object Object]".into(),
            x => js_string(&x),
        },
        _ => js_string(v),
    }
}

/// `listOf`: nothing is empty, a list stays, one value is a list of one.
fn list_of(v: &Value) -> Vec<Value> {
    match v {
        Value::Undefined | Value::Null => Vec::new(),
        Value::Str(s) if s.is_empty() => Vec::new(),
        Value::Array(a) => a.as_ref().clone(),
        other => vec![other.clone()],
    }
}

fn named_format(f: &str) -> &str {
    match f {
        "abbreviated_date" => "%b %d, %Y",
        "basic" => "%m/%d/%Y",
        "date" => "%B %d, %Y",
        "default" => "%a, %b %d, %Y, %-l:%M %P",
        "on_date" => "on %b %d, %Y",
        "month_day_year" => "%B %d, %Y",
        other => other,
    }
}

fn kdate(ctx: &mut Context, v: Value, a: &Args) -> Result<Value> {
    let fmt = a.named("format").filter(|x| !x.is_nil()).or_else(|| a.positional().into_iter().next().filter(|x| !x.is_nil()));
    let fmt = ks(&fmt.unwrap_or_default());
    let fmt = named_format(&fmt).to_string();
    // `'now' | date` reads the clock: a cache keeps that output only briefly (`noteClockRead`).
    if matches!(v.as_str(), Some("now" | "today")) {
        ctx.clock_read = true;
    }
    date::date(ctx, &v, &Value::from(fmt))
}

pub fn register(e: &mut Engine) {
    e.register_filter("default", |_, v, a| {
        let fallback = a.js(0);
        let allow_false = a.named("allow_false").map_or(false, |x| matches!(x, Value::Bool(true)));
        let raw = match &v {
            Value::Lit(_) | Value::Drop(_) => to_value(&v),
            _ => v.clone(),
        };
        let blank = match &raw {
            Value::Undefined | Value::Null => true,
            Value::Str(s) => s.is_empty(),
            Value::Bool(false) => !allow_false,
            Value::Array(x) => x.is_empty(),
            _ => false,
        };
        Ok(if blank { fallback } else { v })
    });
    e.register_filter("concat", |_, v, a| {
        let mut l = list_of(&v);
        l.extend(list_of(&a.js(0)));
        Ok(Value::from(l))
    });
    e.register_filter("reject", |ctx, v, a| {
        let key = a.js(0);
        let expected = a.js(1);
        let own = match &expected {
            Value::Object(o) if js_truthy(&expected) => o.get(&js_string(&key)).cloned(),
            _ => None,
        };
        let expected = own.unwrap_or(expected);
        filter_where(ctx, false, &v, &key, &expected)
    });
    e.register_filter("json", |_, v, _| {
        let v = if v.is_nil() { Value::Null } else { v };
        let out = stringify_json(&v, &JsonOpts { indent: String::new(), unwrap_drops: true }).unwrap_or_default();
        Ok(Value::from(out.replace('<', "\\u003c").replace('>', "\\u003e")))
    });
    e.register_filter("date", kdate);
}
