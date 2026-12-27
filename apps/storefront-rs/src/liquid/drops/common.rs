//! Small pieces the resource drops share: the page data handle, own-key lists, page images as
//! `ImageDrop`s, and stored JSON as plain Liquid values.

use super::image::ImageDrop;
use crate::liquid::theme::lazy_data::image_data;
use crate::liquid::value::{Obj, Value};
use crate::pages::data::{model, LazyData};
use serde_json::Value as Json;
use std::sync::Arc;

/// The request's lazy page data (TS `LiquidDataCache`), shared by every drop of a page.
pub type Data = Arc<dyn LazyData>;

/// A class's own enumerable keys (`Object.keys(drop)`), in declaration order.
pub fn key_list(keys: &[&str]) -> Vec<Arc<str>> {
    keys.iter().map(|k| Arc::from(*k)).collect()
}

/// `new ImageDrop(i)`.
pub fn image(i: &model::ImageData) -> Value {
    ImageDrop::new(image_data(i)).into_value()
}

/// `imageDrop(i)`: null without an image or a URL.
pub fn image_or_null(i: Option<&model::ImageData>) -> Value {
    match i {
        Some(i) if !i.url.is_empty() => image(i),
        _ => Value::Null,
    }
}

pub fn str_list(items: &[String]) -> Value {
    Value::from(items.iter().map(|s| Value::from(s.as_str())).collect::<Vec<_>>())
}

/// Stored JSON as Liquid reads it: plain values, no drops.
pub fn plain(v: &Json) -> Value {
    match v {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Bool(*b),
        Json::Number(n) => Value::Num(n.as_f64().unwrap_or(f64::NAN)),
        Json::String(s) => Value::from(s.as_str()),
        Json::Array(a) => Value::from(a.iter().map(plain).collect::<Vec<_>>()),
        Json::Object(o) => Value::from(o.iter().map(|(k, x)| (Arc::<str>::from(k.as_str()), plain(x))).collect::<Obj>()),
    }
}

/// The methods every drop inherits (`valueOf`, `toString`) read as properties: LiquidJS calls
/// a function it reads, so `drop.valueOf` is the drop's value, `drop.toString` its string.
pub fn inherited(key: &str, value_of: Option<Value>) -> Option<Value> {
    match key {
        "valueOf" => Some(value_of.unwrap_or(Value::Undefined)),
        "toString" => Some(Value::from("[object Object]")),
        _ => None,
    }
}

pub fn date(d: &chrono::DateTime<chrono::Utc>) -> Value {
    Value::from(crate::pages::data::drops::iso(d))
}

/// Keys of Shopify's filter objects (`liquid-filters.ts`) in the order TS builds them.
const FILTER_KEY_ORDER: [&str; 20] = [
    "label", "value", "param_name", "type", "presentation", "operator", "count", "active", "values", "active_values",
    "inactive_values", "url_to_add", "url_to_remove", "image", "swatch", "true_value", "false_value", "min_value",
    "max_value", "range_max",
];

/// `collection.filters` / `search.filters` (built as JSON, whose objects lose key order) as
/// Liquid values with TS's key order, so `| json` prints the same.
pub fn filters_value(v: &Json) -> Value {
    match v {
        Json::Array(a) => Value::from(a.iter().map(filters_value).collect::<Vec<_>>()),
        Json::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            // `min_value` / `max_value`: `{ param_name, value }`.
            let range = keys.iter().all(|k| *k == "param_name" || *k == "value");
            let rank = |k: &str| {
                if range && k == "param_name" {
                    return 0;
                }
                FILTER_KEY_ORDER.iter().position(|x| *x == k).map_or(FILTER_KEY_ORDER.len(), |i| i + 1)
            };
            keys.sort_by_key(|k| rank(k));
            // A filter's `active_values`, `inactive_values`, `true_value` and `false_value` are
            // the same objects as its `values` entries (TS filters `values`).
            let values: Option<Vec<Value>> = o.get("values").and_then(Json::as_array).map(|a| a.iter().map(filters_value).collect());
            let field = |v: &Value, k: &str| match v {
                Value::Object(x) => x.get(k).cloned().unwrap_or_default(),
                _ => Value::Undefined,
            };
            let pick = |active: bool| -> Value {
                let list = values.as_deref().unwrap_or(&[]);
                Value::from(list.iter().filter(|v| matches!(field(v, "active"), Value::Bool(b) if b == active)).cloned().collect::<Vec<_>>())
            };
            let find = |value: &str| -> Value {
                let list = values.as_deref().unwrap_or(&[]);
                list.iter().find(|v| field(v, "value").as_str() == Some(value)).cloned().unwrap_or(Value::Undefined)
            };
            let mut out = Obj::new();
            for k in keys {
                let v = match (k.as_str(), &values) {
                    ("values", Some(list)) => Value::from(list.clone()),
                    ("active_values", Some(_)) => pick(true),
                    ("inactive_values", Some(_)) => pick(false),
                    ("true_value", Some(_)) => find("1"),
                    ("false_value", Some(_)) => find("0"),
                    _ => filters_value(&o[k]),
                };
                out.insert(k.as_str(), v);
            }
            Value::from(out)
        }
        other => plain(other),
    }
}
