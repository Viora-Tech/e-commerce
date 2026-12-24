//! Filters. One file per group, each with a `register(&mut Engine)`:
//! the standard groups LiquidJS ships (`html`, `math`, `url`, `array`, `date`, `string`, `misc`),
//! our overrides of a few of them (`koomerce`), and the Shopify filters still to port (`stubs`).
//!
//! A filter is `Fn(&mut Context, input, &Args) -> Result<Value>`. Add one with
//! `engine.register_filter("name", |ctx, v, args| ...)`.

pub mod array;
pub mod date;
pub mod html;
pub mod koomerce;
pub mod math;
pub mod misc;
pub mod shopify_color;
pub mod shopify_font;
pub mod shopify_media;
pub mod shopify_assets;
pub mod shopify_money;
pub mod shopify_text;
pub mod string;
pub mod stubs;
pub mod url;

use super::context::Context;
use super::engine::Engine;
use super::error::Result;
use super::value::Value;
use std::sync::Arc;

pub type FilterFn = dyn Fn(&mut Context, Value, &Args) -> Result<Value> + Send + Sync;

/// One argument: `name: value` or a plain value.
#[derive(Clone, Debug)]
pub struct Arg {
    pub name: Option<Arc<str>>,
    pub value: Value,
}

/// A filter's arguments, in order.
#[derive(Clone, Debug, Default)]
pub struct Args {
    pub items: Vec<Arg>,
}

impl Args {
    pub fn push(&mut self, name: Option<Arc<str>>, value: Value) {
        self.items.push(Arg { name, value });
    }
    /// How many arguments were written (JavaScript `arguments.length - 1`).
    pub fn len(&self) -> usize {
        self.items.len()
    }
    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
    /// The `i`-th argument as LiquidJS hands it to a standard filter: a named one is the pair
    /// `[name, value]`; a missing one is `undefined`.
    pub fn js(&self, i: usize) -> Value {
        match self.items.get(i) {
            None => Value::Undefined,
            Some(Arg { name: Some(k), value }) => Value::from(vec![Value::Str(k.clone()), value.clone()]),
            Some(Arg { name: None, value }) => value.clone(),
        }
    }
    pub fn has(&self, i: usize) -> bool {
        i < self.items.len()
    }
    /// Plain arguments only (`splitArgs(args).positional`).
    pub fn positional(&self) -> Vec<Value> {
        self.items.iter().filter(|a| a.name.is_none()).map(|a| a.value.clone()).collect()
    }
    /// A `name: value` argument (`splitArgs(args).named[name]`).
    pub fn named(&self, name: &str) -> Option<Value> {
        self.items.iter().rev().find(|a| a.name.as_deref() == Some(name)).map(|a| a.value.clone())
    }
}

/// Every filter LiquidJS registers by default.
pub fn register_standard(e: &mut Engine) {
    html::register(e);
    math::register(e);
    url::register(e);
    array::register(e);
    date::register(e);
    string::register(e);
    misc::register(e);
}
