//! Number filters: `abs`, `at_least`, `at_most`, `ceil`, `floor`, `divided_by`, `minus`,
//! `plus`, `modulo`, `times`, `round`. Every argument goes through `toNumber` (non-numbers are 0).

use crate::liquid::engine::Engine;
use crate::liquid::filters::Args;
use crate::liquid::value::{to_number, Value};

fn n(args: &Args, i: usize) -> f64 {
    to_number(&args.js(i))
}

/// JavaScript `Math.round`: halves go up.
pub fn js_round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

fn js_max(vals: &[f64]) -> f64 {
    vals.iter().fold(f64::NEG_INFINITY, |a, &b| if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) })
}
fn js_min(vals: &[f64]) -> f64 {
    vals.iter().fold(f64::INFINITY, |a, &b| if a.is_nan() || b.is_nan() { f64::NAN } else { a.min(b) })
}

fn all(v: &Value, args: &Args) -> Vec<f64> {
    let mut out = vec![to_number(v)];
    out.extend((0..args.len()).map(|i| n(args, i)));
    out
}

pub fn register(e: &mut Engine) {
    e.register_filter("abs", |_, v, _| Ok(Value::Num(to_number(&v).abs())));
    e.register_filter("at_least", |_, v, a| Ok(Value::Num(js_max(&all(&v, a)))));
    e.register_filter("at_most", |_, v, a| Ok(Value::Num(js_min(&all(&v, a)))));
    e.register_filter("ceil", |_, v, _| Ok(Value::Num(to_number(&v).ceil())));
    e.register_filter("floor", |_, v, _| Ok(Value::Num(to_number(&v).floor())));
    e.register_filter("divided_by", |_, v, a| {
        let r = to_number(&v) / n(a, 0);
        Ok(Value::Num(if n(a, 1) != 0.0 { r.floor() } else { r }))
    });
    e.register_filter("minus", |_, v, a| Ok(Value::Num(to_number(&v) - n(a, 0))));
    e.register_filter("plus", |_, v, a| Ok(Value::Num(to_number(&v) + n(a, 0))));
    e.register_filter("modulo", |_, v, a| {
        let (x, m) = (to_number(&v), n(a, 0));
        Ok(Value::Num(((x % m) + m) % m))
    });
    e.register_filter("times", |_, v, a| Ok(Value::Num(to_number(&v) * n(a, 0))));
    e.register_filter("round", |_, v, a| {
        let x = to_number(&v);
        let amp = 10f64.powf(n(a, 0));
        let scaled = (x * amp) * (1.0 + f64::EPSILON);
        Ok(Value::Num(js_round(scaled) / amp))
    });
}
