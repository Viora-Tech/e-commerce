//! Extra fields and content entries in Shopify's Liquid shape (core theme-import/custom-drops.ts):
//! `resource.metafields.<namespace>.<key>` (`MetafieldsDrop` → `MetafieldNamespaceDrop` →
//! `MetafieldDrop` with a typed `.value`), `shop.metafields` (`judgeme` only), and
//! `metaobjects.<type>` (`.values`, `[handle]`, fields, `system`). Every read goes through the
//! lazy data: a miss reads nil and is filled for the next pass.

use super::collection::CollectionDrop;
use super::color::ColorDrop;
use super::common::{inherited, key_list, plain, Data};
use super::content::{ArticleDrop, PageDrop};
use super::image::{numeric_id, GenericFileDrop, ImageData, ImageDrop};
use super::product::{ProductDrop, VariantDrop};
use crate::liquid::value::{js_string, num_to_string, Drop, Obj, Value};
use crate::pages::data::drops::{is_ref, js_number, js_string as json_js_string, key_from_name, or, print_field, shopify_type, text_of};
use crate::pages::data::model::{FieldData, MetaobjectData};
use serde_json::{json, Value as Json};
use std::any::Any;
use std::sync::Arc;
use uuid::Uuid;

/// A money value: `| money` reads it in subunits (paise).
struct MoneyValueDrop {
    subunits: f64,
    currency: Value,
}

impl Drop for MoneyValueDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "amount" => Value::Num(self.subunits / 100.0),
            "currency" => self.currency.clone(),
            _ => inherited(key, self.value_of()).unwrap_or(Value::Undefined),
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::Num(self.subunits))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&["amount", "currency"])
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

struct RatingValueDrop {
    rating: f64,
    max: f64,
}

impl Drop for RatingValueDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "rating" | "value" => Value::Num(self.rating),
            "scale_min" => Value::Num(0.0),
            "scale_max" => Value::Num(self.max),
            _ => inherited(key, self.value_of()).unwrap_or(Value::Undefined),
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::Num(self.rating))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&["rating", "value", "scale_min", "scale_max"])
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

struct MeasurementValueDrop {
    value: f64,
    unit: String,
    kind: Option<String>,
}

impl Drop for MeasurementValueDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "value" => Value::Num(self.value),
            "unit" => Value::from(self.unit.as_str()),
            "type" => self.kind.as_deref().map_or(Value::Undefined, Value::from),
            _ => inherited(key, self.value_of()).unwrap_or(Value::Undefined),
        }
    }
    fn value_of(&self) -> Option<Value> {
        let unit = if self.unit == "fl_oz" { "fl oz" } else { self.unit.as_str() };
        Some(Value::from(format!("{} {unit}", num_to_string(self.value))))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&["value", "unit", "type"])
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

struct LinkValueDrop {
    text: String,
    url: String,
}

impl Drop for LinkValueDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "text" => Value::from(self.text.as_str()),
            "url" => Value::from(self.url.as_str()),
            _ => inherited(key, self.value_of()).unwrap_or(Value::Undefined),
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.url.as_str()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&["text", "url"])
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

fn drop_value(d: impl Drop) -> Value {
    Value::Drop(Arc::new(d))
}

/// A file field's target: an image, or a `GenericFileDrop` (a PDF, a manual).
fn file_drop(f: &Json) -> Value {
    let url = text_of(f, "url");
    let id = text_of(f, "id");
    let is_image = match f.get("contentType").and_then(Json::as_str).filter(|c| !c.is_empty()) {
        Some(t) => t.starts_with("image/"),
        None => regex::Regex::new(r"(?i)\.(avif|gif|jpe?g|png|svg|webp)(\?|$)").unwrap().is_match(url),
    };
    let alt = f.get("alt").and_then(Json::as_str);
    if is_image {
        return ImageDrop::new(ImageData {
            url: url.into(),
            alt: alt.map(String::from),
            width: f.get("width").and_then(Json::as_f64),
            height: f.get("height").and_then(Json::as_f64),
            id: Some(id.into()),
            variants: Vec::new(),
        })
        .into_value();
    }
    GenericFileDrop::new(id, url, alt).into_value()
}

/// `refDrop`: the drop a reference points at, or nil until it is loaded (or when hidden).
fn ref_drop(r: &Json, data: &Data) -> Value {
    match text_of(r, "kind") {
        "file" => file_drop(r.get("file").unwrap_or(&Json::Null)),
        "product" => data.product(text_of(r, "handle")).map_or(Value::Null, |p| ProductDrop::new(p, data.clone()).into_value()),
        "collection" => {
            data.collection(text_of(r, "handle")).map_or(Value::Null, |c| CollectionDrop::new(c, data.clone()).into_value())
        }
        "page" => data.page(text_of(r, "handle")).map_or(Value::Null, |p| PageDrop::new(&p).into_value()),
        "article" => data
            .blog(text_of(r, "blogHandle"))
            .and_then(|b| b.articles.iter().find(|a| a.handle == text_of(r, "handle")).map(|a| ArticleDrop::new(a).into_value()))
            .unwrap_or(Value::Null),
        "variant" => {
            let id = text_of(r, "id");
            data.product(text_of(r, "productHandle"))
                .and_then(|p| {
                    let i = p.variants.iter().position(|v| v.id.to_string() == id)?;
                    Some(VariantDrop::new(p, i).into_value())
                })
                .unwrap_or(Value::Null)
        }
        "metaobject" => Uuid::parse_str(text_of(r, "id"))
            .ok()
            .and_then(|id| data.metaobject(id))
            .map_or(Value::Null, |e| MetaobjectDrop::new(e, data.clone()).into_value()),
        _ => Value::Null,
    }
}

/// `itemValue`: one stored item as Liquid reads it.
fn item_value(f: &FieldData, v: &Json, data: &Data) -> Value {
    if v.is_null() {
        return Value::Null;
    }
    if is_ref(v) {
        return ref_drop(v, data);
    }
    let r = v.as_object();
    let get = |k: &str| r.and_then(|r| r.get(k));
    match f.kind.as_str() {
        "color" => v.as_str().map_or(Value::Null, |s| ColorDrop::new(s).value()),
        "money" => match get("amount").filter(|a| a.is_number()) {
            Some(a) => {
                let mut cur = Obj::new();
                cur.insert("iso_code", Value::from(json_js_string(or(get("currency"), &json!("INR")))));
                drop_value(MoneyValueDrop { subunits: a.as_f64().unwrap_or(f64::NAN), currency: Value::from(cur) })
            }
            None => Value::Null,
        },
        "rating" => match get("value").filter(|x| x.is_number()) {
            Some(value) => drop_value(RatingValueDrop {
                rating: value.as_f64().unwrap_or(f64::NAN),
                max: js_number(or(get("max"), &json!(5))),
            }),
            None => Value::Null,
        },
        "measurement" => match (get("value").filter(|x| x.is_number()), get("unit").and_then(Json::as_str)) {
            (Some(value), Some(unit)) => drop_value(MeasurementValueDrop {
                value: value.as_f64().unwrap_or(f64::NAN),
                unit: unit.into(),
                kind: shopify_type(f),
            }),
            _ => Value::Null,
        },
        "link" => match r {
            Some(_) => drop_value(LinkValueDrop {
                text: get("label").and_then(Json::as_str).unwrap_or("").into(),
                url: get("url").and_then(Json::as_str).unwrap_or("").into(),
            }),
            None => Value::Null,
        },
        // Rows of plain values; files picked in a row read as images.
        "group" => match v.as_array() {
            Some(rows) => Value::from(
                rows.iter()
                    .map(|row| {
                        let cells = row.as_object().cloned().unwrap_or_default();
                        Value::from(
                            cells
                                .iter()
                                .map(|(k, x)| (Arc::<str>::from(k.as_str()), if is_ref(x) { ref_drop(x, data) } else { plain(x) }))
                                .collect::<Obj>(),
                        )
                    })
                    .collect::<Vec<_>>(),
            ),
            None => Value::Null,
        },
        _ => plain(v),
    }
}

/// `fieldValue`: one item, or the list with anything not loaded or hidden left out.
fn field_value(f: &FieldData, data: &Data) -> Value {
    match (&f.value, f.list) {
        (Json::Array(items), true) => {
            Value::from(items.iter().map(|v| item_value(f, v, data)).filter(|v| !v.is_nil()).collect::<Vec<_>>())
        }
        (v, _) => item_value(f, v, data),
    }
}

/// `readOf`: a property of the field's value, for a metafield used like its value.
fn read_of(value: &Value, key: &str) -> Value {
    match value {
        Value::Drop(d) => d.get(key),
        Value::Array(a) => match key {
            "size" => Value::Num(a.len() as f64),
            "first" => a.first().cloned().unwrap_or(Value::Undefined),
            "last" => a.last().cloned().unwrap_or(Value::Undefined),
            _ => Value::Undefined,
        },
        Value::Object(o) => o.get(key).cloned().unwrap_or(Value::Undefined),
        _ => Value::Undefined,
    }
}

/// `MetafieldDrop`: one metafield, or one field of an entry.
pub struct MetafieldDrop {
    namespace: String,
    field: FieldData,
    data: Data,
}

impl Drop for MetafieldDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "namespace" => Value::from(self.namespace.as_str()),
            "key" => Value::from(self.field.key.as_str()),
            "type" => shopify_type(&self.field).map_or(Value::Undefined, Value::from),
            "list" | "list?" => Value::Bool(self.field.list),
            "value" => field_value(&self.field, &self.data),
            "valueOf" => self.value_of().unwrap_or(Value::Undefined),
            "toString" => Value::from(self.to_js_string().unwrap_or_default()),
            _ => read_of(&field_value(&self.field, &self.data), key),
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(plain(&print_field(&self.field)))
    }
    fn to_js_string(&self) -> Option<String> {
        let v = print_field(&self.field);
        Some(if v.is_null() { String::new() } else { js_string(&plain(&v)) })
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&["namespace", "key", "type", "list"])
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// One namespace of an owner's metafields (`product.metafields.custom`).
struct MetafieldNamespaceDrop {
    namespace: String,
    owner: Option<(&'static str, Uuid)>,
    data: Option<Data>,
}

impl Drop for MetafieldNamespaceDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "valueOf" => return Value::from(""),
            "toString" => return Value::from("[object Object]"),
            _ => {}
        }
        let (Some((owner, id)), Some(data)) = (self.owner, &self.data) else { return Value::Null };
        let Some(fields) = data.metafields(owner, id) else { return Value::Null };
        let k = key_from_name(key);
        match fields.iter().find(|f| f.namespace == self.namespace && f.field.key == k) {
            Some(f) => drop_value(MetafieldDrop { namespace: f.namespace.clone(), field: f.field.clone(), data: data.clone() }),
            None => Value::Null,
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(""))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// `resource.metafields`: our extra fields by namespace and key.
pub struct MetafieldsDrop {
    owner: Option<(&'static str, Uuid)>,
    data: Option<Data>,
}

impl MetafieldsDrop {
    /// A product's or collection's fields (`owner`: `product` | `collection`); made-up
    /// resources (`collections.all`) have none.
    pub fn new(data: Data, owner: &'static str, id: &str) -> Self {
        MetafieldsDrop { owner: Uuid::parse_str(id).ok().filter(|_| id.len() == 36).map(|u| (owner, u)), data: Some(data) }
    }
    /// An owner we keep no extra fields on (variants, pages, articles): every namespace is blank.
    pub fn none() -> Self {
        MetafieldsDrop { owner: None, data: None }
    }
    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

impl Drop for MetafieldsDrop {
    fn get(&self, key: &str) -> Value {
        if let Some(v) = inherited(key, None) {
            return v;
        }
        drop_value(MetafieldNamespaceDrop { namespace: key_from_name(key), owner: self.owner, data: self.data.clone() })
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// `shop.metafields`: blank, except `judgeme` (the Reviews app's Judge.me data).
pub struct ShopMetafieldsDrop {
    pub data: Data,
}

impl Drop for ShopMetafieldsDrop {
    fn get(&self, key: &str) -> Value {
        if let Some(v) = inherited(key, None) {
            return v;
        }
        let ns = key_from_name(key);
        if ns == "judgeme" {
            return self.data.judgeme().map_or(Value::Null, |j| plain(&j));
        }
        drop_value(MetafieldNamespaceDrop { namespace: ns, owner: None, data: None })
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// One entry (metaobject): its fields by key, and `system`.
pub struct MetaobjectDrop {
    e: Arc<MetaobjectData>,
    system: Value,
    data: Data,
}

impl MetaobjectDrop {
    pub fn new(e: Arc<MetaobjectData>, data: Data) -> Self {
        let mut s = Obj::new();
        s.insert("id", numeric_id(&e.id.to_string()));
        s.insert("handle", Value::from(e.handle.as_str()));
        s.insert("type", Value::from(e.kind.as_str()));
        s.insert("url", Value::Null);
        MetaobjectDrop { e, system: Value::from(s), data }
    }
    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

impl Drop for MetaobjectDrop {
    fn get(&self, key: &str) -> Value {
        if key == "system" {
            return self.system.clone();
        }
        if let Some(v) = inherited(key, self.value_of()) {
            return v;
        }
        let k = key_from_name(key);
        match self.e.fields.iter().find(|f| f.key == k) {
            Some(f) => drop_value(MetafieldDrop { namespace: self.e.kind.clone(), field: f.clone(), data: self.data.clone() }),
            None => Value::Null,
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.e.handle.as_str()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&["system"])
    }
    fn identity(&self) -> Option<Arc<str>> {
        Some(Arc::from(self.e.id.to_string()))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// `metaobjects.<type>`.
struct MetaobjectTypeDrop {
    kind: String,
    data: Data,
}

impl Drop for MetaobjectTypeDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "values" => Value::from(
                self.data
                    .metaobject_type(&self.kind)
                    .unwrap_or_default()
                    .into_iter()
                    .map(|e| MetaobjectDrop::new(e, self.data.clone()).into_value())
                    .collect::<Vec<_>>(),
            ),
            "values_count" => Value::Num(self.data.metaobject_type(&self.kind).map_or(0, |l| l.len()) as f64),
            _ => {
                if let Some(v) = inherited(key, None) {
                    return v;
                }
                self.data
                    .metaobject_type(&self.kind)
                    .and_then(|l| l.into_iter().find(|e| e.handle == key))
                    .map_or(Value::Null, |e| MetaobjectDrop::new(e, self.data.clone()).into_value())
            }
        }
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// The `metaobjects` global and `shop.metaobjects`.
pub struct MetaobjectsDrop {
    pub data: Data,
}

impl Drop for MetaobjectsDrop {
    fn get(&self, key: &str) -> Value {
        if let Some(v) = inherited(key, None) {
            return v;
        }
        drop_value(MetaobjectTypeDrop { kind: key_from_name(key), data: self.data.clone() })
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}
