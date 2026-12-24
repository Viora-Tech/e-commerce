//! The page globals made of resource drops (core theme-import/resource-drops.ts +
//! page-context.ts): `collections`, `all_products`, `linklists`, `blogs`, `pages`, `metaobjects`,
//! `shop.metafields`, `search`, and the page's own `product` / `collection` / `page` / `blog` /
//! `article` ([`resource_globals`]). [`LiquidDrops`] is the [`ResourceDrops`] that builds these
//! drops for setting values.
//!
//! Every drop reads the request's [`LazyData`] when a template reads it, so the globals are built
//! once per page and later passes (after `DataCache::fill`) see the filled data, as in TS.

use super::collection::CollectionDrop;
use super::common::{filters_value, inherited, Data};
use super::content::{ArticleDrop, BlogDrop, LinklistDrop, PageDrop};
use super::metafields::{MetaobjectsDrop, ShopMetafieldsDrop};
use super::product::ProductDrop;
use crate::liquid::theme::lazy_data::ResourceDrops;
use crate::liquid::theme::passes::PassData;
use crate::liquid::value::{Drop, Obj, Value};
use crate::pages::data::drops::percent_decode;
use crate::pages::data::listing::{liquid_filters, Query};
use crate::pages::data::model::{ArticleData, BlogData, CollectionData, MenuData, PageData, ProductData};
use crate::pages::data::LazyData;
use std::any::Any;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// The real lazy drops (TS `new ProductDrop(found, cache)` and friends) over one page's data.
/// It keeps its own `Arc` of the data (the drops read it later); the `data` the trait passes is
/// the same data and is not used. A product or collection is taken from the data again by
/// handle (a cache hit, the shared `Arc`), else copied.
pub struct LiquidDrops {
    data: Data,
}

impl LiquidDrops {
    pub fn new(data: Data) -> Self {
        LiquidDrops { data }
    }
}

impl ResourceDrops for LiquidDrops {
    fn product(&self, p: &ProductData, _: &dyn LazyData) -> Value {
        let arc = self.data.product(&p.handle).filter(|x| x.id == p.id).unwrap_or_else(|| Arc::new(p.clone()));
        ProductDrop::new(arc, self.data.clone()).into_value()
    }
    fn collection(&self, c: &CollectionData, _: &dyn LazyData) -> Value {
        let arc = self.data.collection(&c.handle).filter(|x| x.id == c.id).unwrap_or_else(|| Arc::new(c.clone()));
        CollectionDrop::new(arc, self.data.clone()).into_value()
    }
    fn menu(&self, m: &MenuData, _: &dyn LazyData) -> Value {
        LinklistDrop::new(m, &self.data).into_value()
    }
    fn blog(&self, b: &BlogData) -> Value {
        BlogDrop::new(b).into_value()
    }
    fn article(&self, a: &ArticleData) -> Value {
        ArticleDrop::new(a).into_value()
    }
    fn page(&self, p: &PageData) -> Value {
        PageDrop::new(p).into_value()
    }
    fn collection_listed(&self, c: &CollectionData, _: &dyn LazyData, query: &Query) -> Value {
        let arc = self.data.collection(&c.handle).filter(|x| x.id == c.id).unwrap_or_else(|| Arc::new(c.clone()));
        CollectionDrop::new(arc, self.data.clone()).listed(query.clone()).into_value()
    }
}

/// `collections['handle']`, `collections.size` and `{% for c in collections %}`.
pub struct CollectionsDrop {
    data: Data,
    list: Vec<Arc<CollectionData>>,
    drops: Mutex<HashMap<String, Value>>,
}

impl CollectionsDrop {
    /// `list`: the store's active collections, A to Z (`DataCache::collection_list`).
    pub fn new(data: Data, list: Vec<Arc<CollectionData>>) -> Self {
        CollectionsDrop { data, list, drops: Mutex::new(HashMap::new()) }
    }
    fn drop_for(&self, c: Arc<CollectionData>) -> Value {
        let mut m = self.drops.lock().unwrap_or_else(|e| e.into_inner());
        m.entry(c.handle.clone()).or_insert_with(|| CollectionDrop::new(c, self.data.clone()).into_value()).clone()
    }
}

impl Drop for CollectionsDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "size" => return Value::Num(self.list.len() as f64),
            "valueOf" => return self.value_of().unwrap_or_default(),
            "toString" => return Value::from("[object Object]"),
            _ => {}
        }
        self.data.collection(key).map_or(Value::Null, |c| self.drop_for(c))
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.list.iter().map(|c| self.drop_for(c.clone())).collect::<Vec<_>>()))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// A global read by handle: `all_products`, `linklists`, `blogs`, `pages`.
pub struct ByHandle {
    data: Data,
    kind: Kind,
}

#[derive(Clone, Copy)]
pub enum Kind {
    Products,
    Menus,
    Blogs,
    Pages,
}

impl ByHandle {
    pub fn new(data: Data, kind: Kind) -> Self {
        ByHandle { data, kind }
    }
    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

impl Drop for ByHandle {
    fn get(&self, key: &str) -> Value {
        if let Some(v) = inherited(key, None) {
            return v;
        }
        let d = &self.data;
        let found = match self.kind {
            Kind::Products => d.product(key).map(|p| ProductDrop::new(p, d.clone()).into_value()),
            Kind::Menus => d.menu(key).map(|m| LinklistDrop::new(&m, d).into_value()),
            Kind::Blogs => d.blog(key).map(|b| BlogDrop::new(&b).into_value()),
            Kind::Pages => d.page(key).map(|p| PageDrop::new(&p).into_value()),
        };
        found.unwrap_or(Value::Null)
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// `search` (`SearchDrop`): the search page's terms, results and filters; off it, not performed.
pub struct SearchDrop {
    data: Data,
    query: Option<Query>,
}

impl SearchDrop {
    pub fn new(data: Data, query: Option<Query>) -> Self {
        SearchDrop { data, query }
    }
    fn terms(&self) -> String {
        self.query
            .as_ref()
            .and_then(|q| q.iter().find(|(k, _)| k == "q"))
            .and_then(|(_, v)| v.first())
            .map(|s| s.trim().to_string())
            .unwrap_or_default()
    }
    fn listed(&self) -> Option<Arc<crate::pages::data::model::BrowseData>> {
        self.data.listing(None, self.query.as_ref()?)
    }
}

impl Drop for SearchDrop {
    fn get(&self, key: &str) -> Value {
        let performed = !self.terms().is_empty();
        match key {
            "types" => Value::from(vec![Value::from("product")]),
            "default_sort_by" => Value::from("relevance"),
            "terms" => Value::from(self.terms()),
            "performed" => Value::Bool(performed),
            "results" => {
                if !performed {
                    return Value::from(Vec::<Value>::new());
                }
                let list = self.listed().map(|l| l.products.clone()).unwrap_or_default();
                Value::from(list.into_iter().map(|p| ProductDrop::new(Arc::new(p), self.data.clone()).into_value()).collect::<Vec<_>>())
            }
            "results_count" => Value::Num(if performed { self.listed().map_or(0, |l| l.total) as f64 } else { 0.0 }),
            "sort_by" => Value::from(self.listed().map(|l| l.sort.clone()).unwrap_or_default()),
            "filters" => match self.listed().filter(|_| performed) {
                Some(l) => filters_value(&liquid_filters(&l.facets, &l.filters, "/search", Some(&l.q), Some(&l.sort), l.filter_config.as_ref())),
                None => Value::from(Vec::<Value>::new()),
            },
            _ => inherited(key, None).unwrap_or(Value::Undefined),
        }
    }
    fn keys(&self) -> Vec<Arc<str>> {
        super::common::key_list(&["types", "default_sort_by"])
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// What the page is, for [`resource_globals`].
pub struct PageResource<'a> {
    /// `product`, `collection`, `page`, `blog`, `article`, `search`, `index`... (`template.name`).
    pub template: &'a str,
    pub path: &'a str,
    /// The listing's search params on collection and search pages.
    pub listing: Option<&'a Query>,
}

/// `resourceHandle`: the kind, handle and (for an article) blog handle in a page's path.
pub fn resource_handle(template: &str, path: &str) -> Option<(String, String, Option<String>)> {
    let kind = template.split('.').next().unwrap_or("");
    let prefix = match kind {
        "product" => "/products/",
        "collection" => "/collections/",
        "page" => "/pages/",
        "blog" | "article" => "/blogs/",
        _ => return None,
    };
    let rest = path.strip_prefix(prefix)?;
    let seg = |s: &str| s.split(['/', '?', '#']).next().unwrap_or("").to_string();
    let first = seg(rest);
    if first.is_empty() {
        return None;
    }
    if kind == "article" {
        let second = seg(rest[first.len()..].strip_prefix('/')?);
        if second.is_empty() {
            return None;
        }
        return Some((kind.into(), percent_decode(&second)?, Some(percent_decode(&first)?)));
    }
    Some((kind.into(), percent_decode(&first)?, None))
}

/// The drop-made globals of `createPageContext`: `collections`, `all_products`, `linklists`,
/// `blogs`, `pages`, `metaobjects`, `search`, `shop_metafields` (put it at `shop.metafields`;
/// `shop.metaobjects` is `metaobjects`), and `resourceGlobals` (the page's own `product`,
/// `collection`, `page`, `blog`, `article`, with `handle` and `page_title`). Like TS, the
/// page's own record is loaded first (one fill) when it is not yet.
pub async fn resource_globals(
    page: &PageResource<'_>,
    data: Data,
    collection_list: Vec<Arc<CollectionData>>,
    fill: &dyn PassData,
) -> Obj {
    let mut g = Obj::new();
    g.insert("collections", Value::Drop(Arc::new(CollectionsDrop::new(data.clone(), collection_list))));
    g.insert("all_products", ByHandle::new(data.clone(), Kind::Products).into_value());
    g.insert("linklists", ByHandle::new(data.clone(), Kind::Menus).into_value());
    g.insert("blogs", ByHandle::new(data.clone(), Kind::Blogs).into_value());
    g.insert("pages", ByHandle::new(data.clone(), Kind::Pages).into_value());
    g.insert("metaobjects", Value::Drop(Arc::new(MetaobjectsDrop { data: data.clone() })));
    g.insert("shop_metafields", Value::Drop(Arc::new(ShopMetafieldsDrop { data: data.clone() })));
    let search_query = (page.template == "search").then(|| page.listing.cloned().unwrap_or_default());
    g.insert("search", Value::Drop(Arc::new(SearchDrop::new(data.clone(), search_query))));
    let Some((kind, handle, blog)) = resource_handle(page.template, page.path) else { return g };
    // Read, and when it missed, fill once and read again (TS awaits `cache.fill()`).
    macro_rules! read {
        ($e:expr) => {{
            let mut v = $e;
            if v.is_none() && fill.missing() {
                let _ = fill.fill().await;
                v = $e;
            }
            v
        }};
    }
    let put = |g: &mut Obj, k: &str, v: Value, handle: &str, title: &str| {
        g.insert(k, v);
        g.insert("handle", Value::from(handle));
        g.insert("page_title", Value::from(title));
    };
    match kind.as_str() {
        "product" => {
            if let Some(p) = read!(data.product(&handle)) {
                let title = p.title.clone();
                put(&mut g, "product", ProductDrop::new(p, data.clone()).into_value(), &handle, &title);
            }
        }
        "collection" => {
            if let Some(c) = read!(data.collection(&handle)) {
                let title = c.title.clone();
                let mut d = CollectionDrop::new(c, data.clone());
                if let Some(q) = page.listing {
                    d = d.listed(q.clone());
                }
                put(&mut g, "collection", d.into_value(), &handle, &title);
            }
        }
        "page" => {
            if let Some(p) = read!(data.page(&handle)) {
                put(&mut g, "page", PageDrop::new(&p).into_value(), &handle, &p.title);
            }
        }
        _ => {
            let blog_handle = if kind == "blog" { handle.clone() } else { blog.unwrap_or_default() };
            if let Some(b) = read!(data.blog(&blog_handle)) {
                if kind == "blog" {
                    put(&mut g, "blog", BlogDrop::new(&b).into_value(), &b.handle, &b.title);
                } else {
                    g.insert("blog", BlogDrop::new(&b).into_value());
                    if let Some(a) = b.articles.iter().find(|a| a.handle == handle) {
                        put(&mut g, "article", ArticleDrop::new(a).into_value(), &a.handle, &a.title);
                    }
                }
            }
        }
    }
    g
}
