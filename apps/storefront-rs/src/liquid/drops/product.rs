//! `ProductDrop` and `VariantDrop` (core theme-import/resource-drops.ts) over the page data.
//!
//! Like the TS class instances, one drop answers every read with the same objects: `variants`,
//! `images` (`media` is the same list), `featured_image` (= `images[0]`) and
//! `first_available_variant` / `selected_or_first_available_variant` (= the matching entry of
//! `variants`, the same drop), so `==` and `json` behave the same. A variant's `image`,
//! `featured_image` and `featured_media` are three separate drops, as in TS. `collections` and
//! `options_by_name` are getters: built on each read; `collections` goes through the lazy data.

use super::collection::CollectionDrop;
use super::common::{date, image, image_or_null, inherited, key_list, str_list, Data};
use super::image::numeric_id;
use super::metafields::MetafieldsDrop;
use crate::liquid::value::{Drop, Obj, Value};
use crate::pages::data::model::ProductData;
use std::any::Any;
use std::sync::{Arc, OnceLock};

const VARIANT_KEYS: [&str; 30] = [
    "id", "title", "name", "price", "compare_at_price", "available", "inventory_quantity", "inventory_management",
    "inventory_policy", "sku", "barcode", "options", "option1", "option2", "option3", "image", "featured_image",
    "featured_media", "media", "weight", "requires_shipping", "taxable", "url", "unit_price_measurement",
    "selling_plan_allocations", "quantity_rule", "metafields", "incoming", "matched", "selected",
];

/// `VariantDrop`: one variant of a product (`product.variants[i]`).
pub struct VariantDrop {
    product: Arc<ProductData>,
    index: usize,
    id: Value,
    options: Value,
    image: Value,
    featured_image: Value,
    featured_media: Value,
    media: Value,
    url: Arc<str>,
    selling_plan_allocations: Value,
    quantity_rule: Value,
    metafields: Value,
}

impl VariantDrop {
    /// `new VariantDrop(product.variants[index], productUrl, cache)`.
    pub fn new(product: Arc<ProductData>, index: usize) -> Self {
        let v = &product.variants[index];
        let mut rule = Obj::new();
        rule.insert("min", Value::Num(1.0));
        rule.insert("max", Value::Null);
        rule.insert("increment", Value::Num(1.0));
        let url: Arc<str> = Arc::from(format!("/products/{}?variant={}", product.handle, v.id));
        VariantDrop {
            id: numeric_id(&v.id.to_string()),
            options: str_list(&v.options),
            image: image_or_null(v.image.as_ref()),
            featured_image: image_or_null(v.image.as_ref()),
            featured_media: image_or_null(v.image.as_ref()),
            media: Value::from(v.media.iter().map(image).collect::<Vec<_>>()),
            url,
            selling_plan_allocations: Value::from(Vec::<Value>::new()),
            quantity_rule: Value::from(rule),
            // Variants keep no extra fields: every namespace reads blank.
            metafields: MetafieldsDrop::none().into_value(),
            product,
            index,
        }
    }

    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

impl Drop for VariantDrop {
    fn get(&self, key: &str) -> Value {
        let v = &self.product.variants[self.index];
        let opt = |i: usize| v.options.get(i).map(|s| Value::from(s.as_str())).unwrap_or(Value::Null);
        match key {
            "id" => self.id.clone(),
            "title" | "name" => Value::from(v.title.as_str()),
            "price" => Value::Num(v.price as f64),
            "compare_at_price" => v.compare_at_price.map_or(Value::Null, |c| Value::Num(c as f64)),
            "available" => Value::Bool(v.available),
            "inventory_quantity" => Value::Num(v.inventory_quantity as f64),
            "inventory_management" => Value::from("shopify"),
            "inventory_policy" => Value::from(if v.preorder { "continue" } else { "deny" }),
            "sku" => Value::from(v.sku.as_deref().unwrap_or("")),
            "barcode" => Value::from(v.barcode.as_deref().unwrap_or("")),
            "options" => self.options.clone(),
            "option1" => opt(0),
            "option2" => opt(1),
            "option3" => opt(2),
            "image" => self.image.clone(),
            "featured_image" => self.featured_image.clone(),
            "featured_media" => self.featured_media.clone(),
            "media" => self.media.clone(),
            "weight" => Value::Num(v.weight_grams.unwrap_or(0) as f64),
            "requires_shipping" | "taxable" | "matched" => Value::Bool(true),
            "url" => Value::Str(self.url.clone()),
            "unit_price_measurement" => Value::Null,
            "selling_plan_allocations" => self.selling_plan_allocations.clone(),
            "quantity_rule" => self.quantity_rule.clone(),
            "metafields" => self.metafields.clone(),
            "incoming" | "selected" => Value::Bool(false),
            _ => inherited(key, None).unwrap_or(Value::Undefined),
        }
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&VARIANT_KEYS)
    }
    fn identity(&self) -> Option<Arc<str>> {
        Some(Arc::from(self.product.variants[self.index].id.to_string()))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

const PRODUCT_KEYS: [&str; 37] = [
    "id", "handle", "title", "url", "description", "content", "vendor", "type", "tags", "images", "media",
    "featured_image", "featured_media", "variants", "options", "options_with_values", "price", "price_min",
    "price_max", "price_varies", "compare_at_price", "compare_at_price_min", "compare_at_price_max",
    "compare_at_price_varies", "available", "has_only_default_variant", "first_available_variant",
    "selected_variant", "selected_or_first_available_variant", "created_at", "published_at", "metafields",
    "gift_card", "requires_selling_plan", "selling_plan_groups", "template_suffix",
    "quantity_price_breaks_configured",
];

/// What a product drop builds once, on first read.
struct Built {
    images: Value,
    featured: Value,
    variants: Value,
    first_available: Value,
    options: Value,
    options_with_values: Value,
    tags: Value,
    selling_plan_groups: Value,
}

/// `ProductDrop`.
pub struct ProductDrop {
    p: Arc<ProductData>,
    data: Data,
    url: Arc<str>,
    built: OnceLock<Built>,
    metafields: OnceLock<Value>,
}

fn min_of(xs: &[i64]) -> i64 {
    xs.iter().copied().min().unwrap_or(0)
}
fn max_of(xs: &[i64]) -> i64 {
    xs.iter().copied().max().unwrap_or(0)
}

impl ProductDrop {
    pub fn new(p: Arc<ProductData>, data: Data) -> Self {
        let url = Arc::from(format!("/products/{}", p.handle));
        ProductDrop { p, data, url, built: OnceLock::new(), metafields: OnceLock::new() }
    }

    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }

    pub fn data(&self) -> &Arc<ProductData> {
        &self.p
    }

    fn built(&self) -> &Built {
        self.built.get_or_init(|| {
            let p = &self.p;
            let images: Vec<Value> = p.images.iter().map(image).collect();
            let featured = images.first().cloned().unwrap_or(Value::Null);
            let variants: Vec<Value> = (0..p.variants.len()).map(|i| VariantDrop::new(p.clone(), i).into_value()).collect();
            let first = p.variants.iter().position(|v| v.available).or(if p.variants.is_empty() { None } else { Some(0) });
            let first_available = first.map(|i| variants[i].clone()).unwrap_or(Value::Null);
            let options_with_values: Vec<Value> = p
                .options
                .iter()
                .enumerate()
                .map(|(i, (name, values))| {
                    let mut o = Obj::new();
                    o.insert("name", Value::from(name.as_str()));
                    o.insert("position", Value::Num(i as f64 + 1.0));
                    o.insert("values", str_list(values));
                    o.insert("selected_value", values.first().map_or(Value::Null, |v| Value::from(v.as_str())));
                    Value::from(o)
                })
                .collect();
            let selling_plan_groups = if p.preorder {
                let mut g = Obj::new();
                g.insert("id", Value::from("preorder"));
                g.insert("name", Value::from("Pre-order"));
                g.insert("app_id", Value::from("commerce"));
                g.insert("selling_plans", Value::from(Vec::<Value>::new()));
                Value::from(vec![Value::from(g)])
            } else {
                Value::from(Vec::<Value>::new())
            };
            Built {
                images: Value::from(images),
                featured,
                variants: Value::from(variants),
                first_available,
                options: Value::from(p.options.iter().map(|o| Value::from(o.0.as_str())).collect::<Vec<_>>()),
                options_with_values: Value::from(options_with_values),
                tags: str_list(&p.tags),
                selling_plan_groups,
            }
        })
    }

    /// `get collections()`: the active collections it is in, a new drop each read.
    fn collections(&self) -> Value {
        Value::from(
            self.p
                .collection_handles
                .iter()
                .filter_map(|h| self.data.collection(h))
                .map(|c| CollectionDrop::new(c, self.data.clone()).into_value())
                .collect::<Vec<_>>(),
        )
    }

    fn options_by_name(&self) -> Value {
        let mut o = Obj::new();
        if let Value::Array(list) = &self.built().options_with_values {
            for opt in list.iter() {
                let name = match opt {
                    Value::Object(x) => x.get("name").and_then(|n| n.as_str()).unwrap_or("").to_lowercase(),
                    _ => String::new(),
                };
                o.insert(name, opt.clone());
            }
        }
        Value::from(o)
    }
}

impl Drop for ProductDrop {
    fn get(&self, key: &str) -> Value {
        let p = &self.p;
        let prices: Vec<i64> = p.variants.iter().map(|v| v.price).collect();
        let compares = || p.variants.iter().map(|v| v.compare_at_price.unwrap_or(0)).collect::<Vec<i64>>();
        match key {
            "id" => numeric_id(&p.id.to_string()),
            "handle" => Value::from(p.handle.as_str()),
            "title" => Value::from(p.title.as_str()),
            "url" => Value::Str(self.url.clone()),
            "description" | "content" => Value::from(p.description_html.as_str()),
            "vendor" => Value::from(p.vendor.as_str()),
            "type" => Value::from(p.kind.as_str()),
            "tags" => self.built().tags.clone(),
            "images" | "media" => self.built().images.clone(),
            "featured_image" | "featured_media" => self.built().featured.clone(),
            "variants" => self.built().variants.clone(),
            "options" => self.built().options.clone(),
            "options_with_values" => self.built().options_with_values.clone(),
            "price" | "price_min" => Value::Num(min_of(&prices) as f64),
            "price_max" => Value::Num(max_of(&prices) as f64),
            "price_varies" => Value::Bool(min_of(&prices) != max_of(&prices)),
            "compare_at_price" => match max_of(&compares()) {
                0 => Value::Null,
                m => Value::Num(m as f64),
            },
            "compare_at_price_min" => Value::Num(min_of(&compares()) as f64),
            "compare_at_price_max" => Value::Num(max_of(&compares()) as f64),
            "compare_at_price_varies" => {
                let c = compares();
                Value::Bool(min_of(&c) != max_of(&c))
            }
            "available" => Value::Bool(p.variants.iter().any(|v| v.available)),
            "has_only_default_variant" => {
                Value::Bool(p.variants.len() <= 1 && (p.options.is_empty() || p.options[0].0 == "Title"))
            }
            "first_available_variant" | "selected_or_first_available_variant" => self.built().first_available.clone(),
            "selected_variant" => Value::Null,
            "created_at" | "published_at" => date(&p.created_at),
            "metafields" => self
                .metafields
                .get_or_init(|| MetafieldsDrop::new(self.data.clone(), "product", &p.id.to_string()).into_value())
                .clone(),
            "gift_card" | "requires_selling_plan" | "quantity_price_breaks_configured" => Value::Bool(false),
            "selling_plan_groups" => self.built().selling_plan_groups.clone(),
            "template_suffix" => Value::from(""),
            "collections" => self.collections(),
            "options_by_name" => self.options_by_name(),
            _ => inherited(key, self.value_of()).unwrap_or(Value::Undefined),
        }
    }
    /// Used as a key (`collections[setting]`), a resource reads as its handle, as on Shopify.
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.p.handle.as_str()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&PRODUCT_KEYS)
    }
    fn identity(&self) -> Option<Arc<str>> {
        Some(Arc::from(self.p.id.to_string()))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}
