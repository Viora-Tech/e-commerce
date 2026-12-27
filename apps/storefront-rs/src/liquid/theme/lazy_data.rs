//! The page data (`pages::data`) seen from the theme renderer: `SettingData` over `LazyData`
//! (a miss is noted by the cache and gives `None`), and `PassData` over the request's
//! `DataCache` + transaction, so `PageRender::render_section_complete` /
//! `render_layout_complete` run TS `renderUntilComplete` on real data.
//!
//! Which Liquid value a product, collection, menu, blog, article or page becomes is a
//! [`ResourceDrops`]: the real lazy drops (`liquid::drops::globals::LiquidDrops`) by default, or
//! [`JsonDrops`] (the `pages::data::drops` parity values as Liquid values) with
//! `LIQUID_JSON_DROPS=1`, kept switchable until parity has held on live pages.

use super::passes::{FillError, PassData};
use super::settings::SettingData;
use crate::liquid::drops::globals::LiquidDrops;
use crate::liquid::drops::image::{ImageData, ImageDrop, VideoDrop};
use crate::liquid::value::{Obj, Value};
use crate::pages::data::cache::DataCache;
use crate::pages::data::db::Tx;
use crate::pages::data::model::{self, ArticleData, BlogData, CollectionData, MenuData, PageData, ProductData};
use crate::pages::data::listing::Query;
use crate::pages::data::{drops, LazyData};
use serde_json::Value as Json;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

/// A page-data image as the engine's `ImageData` (sized copies from `media.variants`).
pub fn image_data(i: &model::ImageData) -> ImageData {
    let mut variants = Vec::new();
    if let Some(Json::Object(m)) = &i.variants {
        for (w, files) in m {
            if let Some(webp) = files.get("webp").and_then(Json::as_str) {
                variants.push((w.clone(), webp.to_string()));
            }
        }
    }
    ImageData {
        url: i.url.clone(),
        alt: i.alt.clone(),
        width: i.width.map(|w| w as f64),
        height: i.height.map(|h| h as f64),
        id: i.id.clone(),
        variants,
    }
}

fn json_str<'a>(o: &'a serde_json::Map<String, Json>, k: &str) -> Option<&'a str> {
    o.get(k).and_then(Json::as_str)
}

/// `drops::image` output as `ImageData`: its `srcset` lists the sized copies (`<file> <width>w`).
fn image_from_json(o: &serde_json::Map<String, Json>) -> Option<ImageData> {
    let url = json_str(o, "url").or_else(|| json_str(o, "src")).filter(|u| !u.is_empty())?.to_string();
    let variants = json_str(o, "srcset")
        .unwrap_or("")
        .split(", ")
        .filter_map(|c| {
            let (file, w) = c.trim().rsplit_once(' ')?;
            Some((w.strip_suffix('w')?.to_string(), file.to_string()))
        })
        .collect();
    Some(ImageData {
        url,
        alt: json_str(o, "alt").map(str::to_string),
        width: o.get("width").and_then(Json::as_f64),
        height: o.get("height").and_then(Json::as_f64),
        id: None,
        variants,
    })
}

/// `drops::image` output back as an `ImageDrop`, its `id` kept as printed.
fn revive_image(o: &serde_json::Map<String, Json>) -> Value {
    let Some(image) = image_from_json(o) else { return Value::Null };
    match o.get("id") {
        Some(id) if !id.is_null() => ImageDrop::with_id(image, json_value(id)).into_value(),
        _ => ImageDrop::new(image).into_value(),
    }
}

/// `drops::video` output back as a `VideoDrop`.
fn revive_video(o: &serde_json::Map<String, Json>) -> Value {
    let sources = o.get("sources").and_then(Json::as_array);
    let url_at = |i: usize| sources.and_then(|s| s.get(i)).and_then(|s| s.get("url")).and_then(Json::as_str);
    let poster = match o.get("preview_image") {
        Some(Json::Object(p)) => image_from_json(p),
        _ => None,
    };
    VideoDrop::new(url_at(0).unwrap_or(""), url_at(1), poster).into_value()
}

/// A page-data JSON value as a Liquid value; image and video objects become drops.
pub fn json_value(v: &Json) -> Value {
    match v {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Bool(*b),
        Json::Number(n) => Value::Num(n.as_f64().unwrap_or(f64::NAN)),
        Json::String(s) => Value::from(s.as_str()),
        Json::Array(a) => Value::from(a.iter().map(json_value).collect::<Vec<_>>()),
        Json::Object(o) => match json_str(o, "media_type") {
            Some("image") if o.contains_key("src") && o.contains_key("srcset") => revive_image(o),
            Some("video") if o.contains_key("sources") => revive_video(o),
            _ => Value::from(o.iter().map(|(k, x)| (Arc::<str>::from(k.as_str()), json_value(x))).collect::<Obj>()),
        },
    }
}

/// The Liquid value each page record becomes (TS `new ProductDrop(found, data)` and friends).
/// `data` is the page's lazy data; an implementation whose drops read it later
/// (`LiquidDrops`) holds its own `Arc` of the same data.
pub trait ResourceDrops: Send + Sync {
    fn product(&self, p: &ProductData, data: &dyn LazyData) -> Value;
    fn collection(&self, c: &CollectionData, data: &dyn LazyData) -> Value;
    fn menu(&self, m: &MenuData, data: &dyn LazyData) -> Value;
    fn blog(&self, b: &BlogData) -> Value;
    fn article(&self, a: &ArticleData) -> Value;
    fn page(&self, p: &PageData) -> Value;
    /// The page's own collection, listed by the request's filters, sort and page (TS
    /// `drop.listOn(query)`): `products`, `products_count`, `filters`, `sort_by` follow it.
    fn collection_listed(&self, c: &CollectionData, data: &dyn LazyData, query: &Query) -> Value {
        json_value(&drops::collection(c, data, Some(drops::Listed { query }), true))
    }
}

/// The parity values of `pages::data::drops` as Liquid values: the old stand-in, kept to switch
/// back to (`LIQUID_JSON_DROPS=1`) until the real drops' parity has held on live pages. Gaps:
/// `product.collections` and `collection.products` are handles, and nothing is lazy.
pub struct JsonDrops;

impl ResourceDrops for JsonDrops {
    fn product(&self, p: &ProductData, data: &dyn LazyData) -> Value {
        json_value(&drops::product(p, data))
    }
    fn collection(&self, c: &CollectionData, data: &dyn LazyData) -> Value {
        json_value(&drops::collection(c, data, None, false))
    }
    fn menu(&self, m: &MenuData, data: &dyn LazyData) -> Value {
        json_value(&drops::linklist(m, data))
    }
    fn blog(&self, b: &BlogData) -> Value {
        json_value(&drops::blog(b))
    }
    fn article(&self, a: &ArticleData) -> Value {
        json_value(&drops::article(a))
    }
    fn page(&self, p: &PageData) -> Value {
        json_value(&drops::page(p))
    }
}

/// The page's drops over `data`: the real lazy ones ([`LiquidDrops`]), or [`JsonDrops`] when the
/// process runs with `LIQUID_JSON_DROPS=1` (read once).
pub fn default_drops(data: &Arc<dyn LazyData>) -> Arc<dyn ResourceDrops> {
    static JSON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    if *JSON.get_or_init(|| std::env::var("LIQUID_JSON_DROPS").is_ok_and(|v| v == "1")) {
        Arc::new(JsonDrops)
    } else {
        Arc::new(LiquidDrops::new(data.clone()))
    }
}

/// `SettingData` over the page's `LazyData`: every read goes through the cache, so a miss is
/// noted for the next fill exactly as TS `data.product(h)` does.
pub struct LazySettingData {
    pub data: Arc<dyn LazyData>,
    pub drops: Arc<dyn ResourceDrops>,
}

impl LazySettingData {
    pub fn new(data: Arc<dyn LazyData>) -> Self {
        LazySettingData { drops: default_drops(&data), data }
    }
    pub fn with_drops(data: Arc<dyn LazyData>, drops: Arc<dyn ResourceDrops>) -> Self {
        LazySettingData { data, drops }
    }
}

impl SettingData for LazySettingData {
    fn product(&self, handle: &str) -> Option<Value> {
        self.data.product(handle).map(|p| self.drops.product(&p, &*self.data))
    }
    fn collection(&self, handle: &str) -> Option<Value> {
        self.data.collection(handle).map(|c| self.drops.collection(&c, &*self.data))
    }
    fn menu(&self, handle: &str) -> Option<Value> {
        self.data.menu(handle).map(|m| self.drops.menu(&m, &*self.data))
    }
    fn blog(&self, handle: &str) -> Option<Value> {
        self.data.blog(handle).map(|b| self.drops.blog(&b))
    }
    fn article(&self, blog: &str, handle: &str) -> Option<Value> {
        let b = self.data.blog(blog)?;
        b.articles.iter().find(|a| a.handle == handle).map(|a| self.drops.article(a))
    }
    fn page(&self, handle: &str) -> Option<Value> {
        self.data.page(handle).map(|p| self.drops.page(&p))
    }
    fn image(&self, url: &str) -> Option<ImageData> {
        self.data.image(url).map(|i| image_data(&i))
    }
}

/// `PassData` for one request: the cache's misses, filled with the page's transaction.
pub struct CacheFill<'a> {
    pub cache: &'a DataCache,
    pub tx: &'a Tx<'a>,
}

impl PassData for CacheFill<'_> {
    fn missing(&self) -> bool {
        LazyData::missing(self.cache)
    }
    fn fill(&self) -> Pin<Box<dyn Future<Output = Result<(), FillError>> + Send + '_>> {
        Box::pin(async move { self.cache.fill(self.tx).await })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn page_images_come_back_as_image_drops() {
        let img = model::ImageData {
            url: "/s/media/a.jpg".into(),
            alt: Some("A".into()),
            width: Some(800),
            height: Some(400),
            id: Some("0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b".into()),
            variants: Some(json!({ "640": { "webp": "/s/media/a-w640.webp" }, "320": { "webp": "/s/media/a-w320.webp" } })),
        };
        let direct = ImageDrop::new(image_data(&img)).into_value();
        let revived = json_value(&drops::image(&img));
        let e = crate::liquid::engine::Engine::theme(None);
        let t = "{{ i.id }} {{ i.width }} {{ i.alt }} {{ i | image_url: width: 640 }} {{ i.src }}";
        let run = |v: Value| {
            let mut env = Obj::new();
            env.insert("i", v);
            e.parse_and_render(t, env, Value::from(Obj::new())).unwrap().html
        };
        assert_eq!(run(revived), run(direct));
    }
}
