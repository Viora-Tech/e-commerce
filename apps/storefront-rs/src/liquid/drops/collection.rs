//! `CollectionDrop` (core theme-import/resource-drops.ts) over the page data.
//!
//! `products` is read lazily: off its own page, the collection's first 50 handles
//! (`collection_product_handles`), each product looked up through the lazy data (a product not
//! loaded yet reads nil and is filled for the next pass, like TS `lazyProducts`; each loaded item
//! is one drop for the life of this collection drop). On its own page ([`CollectionDrop::listed`])
//! `products`, `products_count`, `filters` and `sort_by` follow the request's filters, sort and
//! page (`listing`). A collection only shown in a menu never loads its products.
//!
//! Gap: TS items load one by one as read (`limit: 3` loads three); a Rust array is built whole,
//! so reading `collection.products` asks for all its (at most 50) products in one batch.

use super::common::{filters_value, image_or_null, inherited, key_list, Data};
use super::metafields::MetafieldsDrop;
use super::product::ProductDrop;
use crate::liquid::value::{Drop, Value};
use crate::pages::data::drops::js_str_cmp;
use crate::pages::data::listing::{liquid_filters, Query};
use crate::pages::data::model::{BrowseData, CollectionData};
use std::any::Any;
use std::sync::{Arc, Mutex, OnceLock};

const COLLECTION_KEYS: [&str; 10] =
    ["id", "handle", "title", "url", "description", "image", "all_products_count", "metafields", "default_sort_by", "template_suffix"];

pub struct CollectionDrop {
    c: Arc<CollectionData>,
    data: Data,
    url: Arc<str>,
    image: OnceLock<Value>,
    metafields: OnceLock<Value>,
    /// On the collection's own page: the request's filters, sort and page (`listOn`).
    listing: Option<Query>,
    /// `#products` once made (a listing's page).
    listed_products: OnceLock<Value>,
    /// The lazy list's items, each one drop once loaded.
    items: Mutex<Option<(Arc<Vec<String>>, Vec<Option<Value>>)>>,
}

impl CollectionDrop {
    pub fn new(c: Arc<CollectionData>, data: Data) -> Self {
        let url = Arc::from(format!("/collections/{}", c.handle));
        CollectionDrop {
            c,
            data,
            url,
            image: OnceLock::new(),
            metafields: OnceLock::new(),
            listing: None,
            listed_products: OnceLock::new(),
            items: Mutex::new(None),
        }
    }

    /// The collection's own page (`listOn(query)`).
    pub fn listed(mut self, query: Query) -> Self {
        self.listing = Some(query);
        self
    }

    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }

    fn listing(&self) -> Option<Arc<BrowseData>> {
        let q = self.listing.as_ref()?;
        self.data.listing(if self.c.id == "all" { None } else { Some(&self.c.id) }, q)
    }

    fn products(&self) -> Value {
        if self.listing.is_some() {
            if let Some(v) = self.listed_products.get() {
                return v.clone();
            }
            let Some(l) = self.listing() else { return Value::from(Vec::<Value>::new()) };
            let list: Vec<Value> =
                l.products.iter().map(|p| ProductDrop::new(Arc::new(p.clone()), self.data.clone()).into_value()).collect();
            return self.listed_products.get_or_init(|| Value::from(list)).clone();
        }
        let mut items = self.items.lock().unwrap_or_else(|e| e.into_inner());
        if items.is_none() {
            let Some(handles) = self.data.collection_product_handles(&self.c.handle) else {
                return Value::from(Vec::<Value>::new());
            };
            let n = handles.len();
            *items = Some((handles, vec![None; n]));
        }
        let (handles, made) = items.as_mut().expect("set above");
        let mut out = Vec::with_capacity(handles.len());
        for (i, h) in handles.iter().enumerate() {
            if made[i].is_none() {
                if let Some(p) = self.data.product(h) {
                    made[i] = Some(ProductDrop::new(p, self.data.clone()).into_value());
                }
            }
            out.push(made[i].clone().unwrap_or(Value::Null));
        }
        Value::from(out)
    }

    /// The products as read (nil for one not loaded), for `featured_image` and the `all_*` lists.
    fn product_list(&self) -> Vec<Value> {
        match self.products() {
            Value::Array(a) => a.as_ref().clone(),
            _ => Vec::new(),
        }
    }

    fn image(&self) -> Value {
        self.image.get_or_init(|| image_or_null(self.c.image.as_ref())).clone()
    }

    /// `[...new Set(...)].sort()`.
    fn sorted_set(&self, f: impl Fn(&ProductDrop) -> Vec<String>) -> Value {
        let mut out: Vec<String> = Vec::new();
        for v in self.product_list() {
            if let Value::Drop(d) = &v {
                if let Some(p) = d.as_any().downcast_ref::<ProductDrop>() {
                    for s in f(p) {
                        if !out.contains(&s) {
                            out.push(s);
                        }
                    }
                }
            }
        }
        out.sort_by(|a, b| js_str_cmp(a, b));
        Value::from(out.into_iter().map(Value::from).collect::<Vec<_>>())
    }
}

impl Drop for CollectionDrop {
    fn get(&self, key: &str) -> Value {
        let c = &self.c;
        match key {
            "id" => Value::from(c.id.as_str()),
            "handle" => Value::from(c.handle.as_str()),
            "title" => Value::from(c.title.as_str()),
            "url" => Value::Str(self.url.clone()),
            "description" => Value::from(c.description_html.as_str()),
            "image" => self.image(),
            "all_products_count" => Value::Num(c.products_count as f64),
            "metafields" => {
                self.metafields.get_or_init(|| MetafieldsDrop::new(self.data.clone(), "collection", &c.id).into_value()).clone()
            }
            "default_sort_by" => Value::from("manual"),
            "template_suffix" => Value::from(""),
            "products_count" => Value::Num(self.listing().map(|l| l.total).unwrap_or(c.products_count) as f64),
            "sort_by" => Value::from(self.listing().map(|l| l.sort.clone()).unwrap_or_default()),
            "filters" => match self.listing() {
                Some(l) => filters_value(&liquid_filters(&l.facets, &l.filters, &self.url, None, Some(&l.sort), l.filter_config.as_ref())),
                None => Value::from(Vec::<Value>::new()),
            },
            "products" => self.products(),
            "featured_image" => match self.image() {
                Value::Null => match self.product_list().first() {
                    Some(p @ Value::Drop(_)) => match crate::liquid::context::read_property(p, &Value::from("featured_image")) {
                        Value::Undefined => Value::Null,
                        v => v,
                    },
                    _ => Value::Null,
                },
                img => img,
            },
            "all_tags" => self.sorted_set(|p| p.data().tags.clone()),
            "all_types" => self.sorted_set(|p| vec![p.data().kind.clone()].into_iter().filter(|s| !s.is_empty()).collect()),
            "all_vendors" => self.sorted_set(|p| vec![p.data().vendor.clone()].into_iter().filter(|s| !s.is_empty()).collect()),
            _ => inherited(key, self.value_of()).unwrap_or(Value::Undefined),
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.c.handle.as_str()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        key_list(&COLLECTION_KEYS)
    }
    fn identity(&self) -> Option<Arc<str>> {
        Some(Arc::from(self.c.id.as_str()))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}
