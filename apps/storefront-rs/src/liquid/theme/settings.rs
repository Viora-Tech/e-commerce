//! Stored theme setting values as the drops a theme reads: the resource half of
//! `packages/core/src/theme-import/settings-values.ts` `liquidSettingValue` (the plain types,
//! `url`, `video_url` and the list fallbacks, are in `render.rs` `liquid_setting_value`).
//!
//! `DataSettingValues` is the `SettingValues` a page passes to `PageRender`. It reads the page's
//! data through [`SettingData`], which answers like `LazyData` (`pages/data/mod.rs`): a miss gives
//! `None` and notes the load, the page's multi-pass loop (`passes::render_until_complete`) fills
//! the cache and renders again, so the next pass gets the value. `None` once nothing is missing
//! is a real "not found" (nil), exactly when TS `data.product(h)` gives null.
//!
//! Which drop each resource becomes (TS `new ProductDrop(found, data)`, `CollectionDrop`,
//! `LinklistDrop`, `BlogDrop`, `ArticleDrop`, `PageDrop`) is the page-data layer's business: it
//! builds them from its records. Images, colours, schemes, fonts and videos are built here, with
//! the engine's own drops.

use super::render::SettingValues;
use crate::liquid::drops::color::{ColorDrop, ColorSchemeDrop};
use crate::liquid::drops::font::FontDrop;
use crate::liquid::drops::image::{ImageData, ImageDrop, VideoDrop};
use crate::liquid::value::{Obj, Value};
use std::sync::Arc;

/// The page data a setting may point at, as Liquid values. Every method answers from what is
/// loaded; on a miss it returns `None` *and notes the load* (the `LazyData` contract).
pub trait SettingData: Send + Sync {
    /// `ProductDrop` for a handle (market catalog applied).
    fn product(&self, handle: &str) -> Option<Value>;
    /// `CollectionDrop` for an active collection handle.
    fn collection(&self, handle: &str) -> Option<Value>;
    /// `LinklistDrop` for a menu handle.
    fn menu(&self, handle: &str) -> Option<Value>;
    /// `BlogDrop`.
    fn blog(&self, handle: &str) -> Option<Value>;
    /// `ArticleDrop` for `blog/article` (TS finds it in the blog's loaded articles).
    fn article(&self, blog: &str, handle: &str) -> Option<Value>;
    /// `PageDrop`.
    fn page(&self, handle: &str) -> Option<Value>;
    /// A Files-library image by URL (its size and sized copies), for an image saved without them.
    fn image(&self, url: &str) -> Option<ImageData>;
}

/// No data: every lookup misses for good (what a render without page data sees).
pub struct NoSettingData;

impl SettingData for NoSettingData {
    fn product(&self, _: &str) -> Option<Value> {
        None
    }
    fn collection(&self, _: &str) -> Option<Value> {
        None
    }
    fn menu(&self, _: &str) -> Option<Value> {
        None
    }
    fn blog(&self, _: &str) -> Option<Value> {
        None
    }
    fn article(&self, _: &str, _: &str) -> Option<Value> {
        None
    }
    fn page(&self, _: &str) -> Option<Value> {
        None
    }
    fn image(&self, _: &str) -> Option<ImageData> {
        None
    }
}

/// `liquidSettingValue` over a page's data.
pub struct DataSettingValues {
    pub data: Arc<dyn SettingData>,
}

impl DataSettingValues {
    pub fn new(data: Arc<dyn SettingData>) -> Self {
        DataSettingValues { data }
    }
}

fn text_of(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

fn num_of(o: &Obj, k: &str) -> Option<f64> {
    match o.get(k) {
        Some(Value::Num(n)) => Some(*n),
        _ => None,
    }
}

/// `libraryImage`: only web URLs are looked up.
fn library_image(url: &str, data: &dyn SettingData) -> Option<ImageData> {
    if url.starts_with("http://") || url.starts_with("https://") {
        data.image(url)
    } else {
        None
    }
}

/// `handlesOf`: the non-empty strings of a list.
fn handles_of(v: &Value) -> Vec<String> {
    match v {
        Value::Array(a) => a.iter().filter_map(|x| x.as_str()).filter(|s| !s.is_empty()).map(str::to_string).collect(),
        _ => Vec::new(),
    }
}

/// `/^#[0-9a-f]{3,8}$/i`.
fn is_hex_colour(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() >= 4 && b.len() <= 9 && b[0] == b'#' && b[1..].iter().all(u8::is_ascii_hexdigit)
}

/// `colourValues`: a scheme's hex strings become colour objects.
fn colour_values(settings: Option<&Value>) -> Value {
    let mut out = Obj::new();
    if let Some(Value::Object(o)) = settings {
        for (k, v) in o.iter() {
            let val = match v {
                Value::Str(s) if is_hex_colour(s) => ColorDrop::new(s).value(),
                other => other.clone(),
            };
            out.insert(k.clone(), val);
        }
    }
    Value::from(out)
}

fn field<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    match v {
        Value::Object(o) => o.get(k),
        _ => None,
    }
}

/// `image_picker`.
fn image_picker(value: &Value, data: &dyn SettingData) -> Value {
    if let Value::Object(o) = value {
        if o.contains_key("url") {
            let url = match o.get("url") {
                Some(Value::Str(u)) if !u.is_empty() && !u.starts_with("shopify://") => u.to_string(),
                _ => return Value::Null,
            };
            let has_variants = matches!(o.get("variants"), Some(v) if !v.is_nil());
            let known = if has_variants { None } else { library_image(&url, data) };
            let variants = if has_variants {
                ImageData::from_value(value).map(|i| i.variants).unwrap_or_default()
            } else {
                known.as_ref().map(|k| k.variants.clone()).unwrap_or_default()
            };
            return ImageDrop::value_or_null(Some(ImageData {
                url,
                alt: Some(match o.get("alt") {
                    Some(Value::Str(a)) => a.to_string(),
                    _ => String::new(),
                }),
                width: num_of(o, "width").or(known.as_ref().and_then(|k| k.width)),
                height: num_of(o, "height").or(known.as_ref().and_then(|k| k.height)),
                id: None,
                variants,
            }));
        }
    }
    let text = text_of(value);
    if text.is_empty() || text.starts_with("shopify://") {
        return Value::Null;
    }
    let known = library_image(text, data);
    ImageDrop::value_or_null(Some(ImageData {
        url: text.to_string(),
        alt: None,
        width: known.as_ref().and_then(|k| k.width),
        height: known.as_ref().and_then(|k| k.height),
        id: None,
        variants: known.map(|k| k.variants).unwrap_or_default(),
    }))
}

/// `withCopies`: a saved video poster without sized copies borrows the library's.
fn poster_with_copies(poster: Option<&Value>, data: &dyn SettingData) -> Option<ImageData> {
    let p = ImageData::from_value(poster?)?;
    if !p.variants.is_empty() {
        return Some(p);
    }
    match library_image(&p.url, data) {
        Some(k) => Some(ImageData {
            width: p.width.or(k.width),
            height: p.height.or(k.height),
            variants: k.variants,
            ..p
        }),
        None => Some(p),
    }
}

/// `video`.
fn video(value: &Value, data: &dyn SettingData) -> Value {
    let url = match field(value, "url") {
        Some(Value::Str(u)) if !u.is_empty() => u.to_string(),
        _ => return Value::Null,
    };
    let mobile = match field(value, "mobileUrl") {
        Some(Value::Str(m)) if !m.is_empty() => Some(m.to_string()),
        _ => None,
    };
    // TS keeps a poster object without a URL as is (`poster ?? null`), and `VideoDrop` then
    // reads it through `imageDrop`, which gives null without a URL: the same as none.
    let poster = poster_with_copies(field(value, "poster"), data);
    VideoDrop::new(&url, mobile.as_deref(), poster).into_value()
}

/// One resource setting, as TS `liquidSettingValue` gives it. `None`: a plain type, handled by
/// `render::liquid_setting_value`.
pub fn resource_setting_value(kind: &str, value: &Value, data: &dyn SettingData, theme_settings: &Value) -> Option<Value> {
    let text = text_of(value);
    let nil = |o: Option<Value>| o.unwrap_or(Value::Null);
    Some(match kind {
        "image_picker" => image_picker(value, data),
        "product" => nil((!text.is_empty()).then(|| data.product(text)).flatten()),
        "product_list" => Value::from(handles_of(value).iter().filter_map(|h| data.product(h)).collect::<Vec<_>>()),
        "collection" => nil((!text.is_empty()).then(|| data.collection(text)).flatten()),
        "collection_list" => Value::from(handles_of(value).iter().filter_map(|h| data.collection(h)).collect::<Vec<_>>()),
        "link_list" => nil((!text.is_empty()).then(|| data.menu(text)).flatten()),
        "blog" => nil((!text.is_empty()).then(|| data.blog(text)).flatten()),
        "article" => {
            // `text.split('/')`: blog handle, article handle (a missing one finds nothing).
            let mut parts = text.split('/');
            let blog = parts.next().unwrap_or("");
            match parts.next() {
                Some(article) if !blog.is_empty() => nil(data.article(blog, article)),
                // No article part: TS looks for `handle === undefined`, which no article has, but
                // still asks for the blog (a miss is noted).
                None if !blog.is_empty() => {
                    let _ = data.blog(blog);
                    Value::Null
                }
                _ => Value::Null,
            }
        }
        "page" => nil((!text.is_empty()).then(|| data.page(text)).flatten()),
        "color" => {
            if text.is_empty() {
                Value::Null
            } else {
                ColorDrop::new(text).value()
            }
        }
        "color_scheme" => match field(theme_settings, "color_schemes").and_then(|s| field(s, text)) {
            Some(scheme) if !scheme.is_nil() => ColorSchemeDrop::new(text, colour_values(field(scheme, "settings"))).value(),
            _ => Value::from(text),
        },
        "color_scheme_group" => match value {
            Value::Object(groups) => Value::from(
                groups
                    .iter()
                    .map(|(id, scheme)| ColorSchemeDrop::new(id.to_string(), colour_values(field(scheme, "settings"))).value())
                    .collect::<Vec<_>>(),
            ),
            _ => Value::from(Vec::<Value>::new()),
        },
        "font_picker" => {
            if text.is_empty() {
                Value::Null
            } else {
                FontDrop::new(text).value()
            }
        }
        "video" => video(value, data),
        // TS: `metaobject` / `metaobject_list` settings read as nil (no content-entry lookup).
        "metaobject" | "metaobject_list" => Value::Null,
        _ => return None,
    })
}

impl SettingValues for DataSettingValues {
    fn value(&self, setting_type: &str, value: &Value, theme_settings: &Value) -> Option<Value> {
        resource_setting_value(setting_type, value, &*self.data, theme_settings)
    }
}

/// The theme's global `settings` (`settings_schema.json` groups + `settings_data.json` values)
/// typed for Liquid, as TS page-context builds the `settings` global with `liquidSettings`:
/// defaults, stored values, then each declared setting as its drop. `values` doubles as the
/// theme settings (colour schemes live there).
pub fn theme_settings_value(schema_groups: &[Value], values: &Obj, data: &dyn super::render::SettingValues) -> Value {
    let schema: Vec<Value> = schema_groups
        .iter()
        .flat_map(|g| match field(g, "settings") {
            Some(Value::Array(a)) => a.as_ref().clone(),
            _ => Vec::new(),
        })
        .collect();
    let theme = Value::from(values.clone());
    Value::from(super::render::liquid_settings(&schema, values, data, &theme))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::liquid::engine::Engine;
    use crate::liquid::json::parse_json;
    use crate::liquid::theme::render::liquid_settings;
    use std::collections::HashSet;
    use std::sync::Mutex;

    /// A `LazyData`-like source: knows what is "loaded", notes misses, `fill` loads them.
    #[derive(Default)]
    pub(crate) struct FakeData {
        pub loaded: Mutex<HashSet<String>>,
        pub wanted: Mutex<HashSet<String>>,
        /// What exists in the "database": `fill` loads these, the rest load as not found.
        pub known: Vec<&'static str>,
        pub fills: Mutex<usize>,
    }

    impl FakeData {
        fn get(&self, key: String, make: impl FnOnce() -> Value) -> Option<Value> {
            if self.loaded.lock().unwrap().contains(&key) {
                return Some(make());
            }
            self.wanted.lock().unwrap().insert(key);
            None
        }
        pub fn missing(&self) -> bool {
            !self.wanted.lock().unwrap().is_empty()
        }
        /// Loads what was asked for; `known` keys exist in the "database", the rest stay missing for good.
        pub fn fill(&self) {
            *self.fills.lock().unwrap() += 1;
            let known = &self.known;
            let wanted: Vec<String> = self.wanted.lock().unwrap().drain().collect();
            let mut loaded = self.loaded.lock().unwrap();
            for w in wanted {
                if known.contains(&w.as_str()) {
                    loaded.insert(w);
                } else {
                    // Looked up and not found: loaded as "nothing" (a later read misses for good).
                    loaded.insert(format!("none:{w}"));
                }
            }
        }
        fn get_or_none(&self, key: String, make: impl FnOnce() -> Value) -> Option<Value> {
            if self.loaded.lock().unwrap().contains(&format!("none:{key}")) {
                return None;
            }
            self.get(key, make)
        }
    }

    fn named(kind: &str, handle: &str) -> Value {
        let mut o = Obj::new();
        o.insert("kind", Value::from(kind));
        o.insert("handle", Value::from(handle));
        o.insert("title", Value::from(format!("{kind} {handle}")));
        Value::from(o)
    }

    impl SettingData for FakeData {
        fn product(&self, h: &str) -> Option<Value> {
            self.get_or_none(format!("product:{h}"), || named("product", h))
        }
        fn collection(&self, h: &str) -> Option<Value> {
            self.get_or_none(format!("collection:{h}"), || named("collection", h))
        }
        fn menu(&self, h: &str) -> Option<Value> {
            self.get_or_none(format!("menu:{h}"), || named("menu", h))
        }
        fn blog(&self, h: &str) -> Option<Value> {
            self.get_or_none(format!("blog:{h}"), || named("blog", h))
        }
        fn article(&self, b: &str, h: &str) -> Option<Value> {
            self.get_or_none(format!("blog:{b}"), || named("article", h))
        }
        fn page(&self, h: &str) -> Option<Value> {
            self.get_or_none(format!("page:{h}"), || named("page", h))
        }
        fn image(&self, url: &str) -> Option<ImageData> {
            self.get_or_none(format!("image:{url}"), || Value::Null).map(|_| ImageData {
                url: url.into(),
                width: Some(1000.0),
                height: Some(500.0),
                variants: vec![("320".into(), "/s/media/lib-w320.webp".into())],
                ..Default::default()
            })
        }
    }

    fn render(t: &str, settings: Obj) -> String {
        let e = Engine::theme(None);
        let mut env = Obj::new();
        env.insert("s", Value::from(settings));
        e.parse_and_render(t, env, Value::from(Obj::new())).unwrap().html
    }

    fn json(s: &str) -> Value {
        parse_json(s).unwrap()
    }

    #[test]
    fn resource_settings_miss_then_load() {
        let data = Arc::new(FakeData {
            known: vec!["product:mouse", "collection:mice", "menu:main-menu", "blog:news", "page:about"],
            ..Default::default()
        });
        let values = DataSettingValues::new(data.clone());
        let schema = match json(
            r#"[{"type":"product","id":"p"},{"type":"product_list","id":"pl"},{"type":"collection","id":"c"},
                {"type":"link_list","id":"m"},{"type":"blog","id":"b"},{"type":"article","id":"a"},
                {"type":"page","id":"pg"},{"type":"metaobject","id":"mo"}]"#,
        ) {
            Value::Array(a) => a.as_ref().clone(),
            _ => unreachable!(),
        };
        let stored = match json(
            r#"{"p":"mouse","pl":["mouse","gone",""],"c":"mice","m":"main-menu","b":"news","a":"news/hello","pg":"about","mo":"x"}"#,
        ) {
            Value::Object(o) => o.as_ref().clone(),
            _ => unreachable!(),
        };
        let theme = Value::from(Obj::new());
        let t = "{{ s.p.title }}|{{ s.pl.size }}|{{ s.c.title }}|{{ s.m.title }}|{{ s.b.title }}|{{ s.a.title }}|{{ s.pg.title }}|{{ s.mo == nil }}";
        // Pass 1: nothing loaded, every lookup noted.
        let first = render(t, liquid_settings(&schema, &stored, &values, &theme));
        assert_eq!(first, "|0||||||true");
        assert!(data.missing());
        data.fill();
        // Pass 2: loaded ones are drops, `gone` is a real not-found.
        let second = render(t, liquid_settings(&schema, &stored, &values, &theme));
        assert_eq!(second, "product mouse|1|collection mice|menu main-menu|blog news|article hello|page about|true");
        assert!(!data.missing());
    }

    #[test]
    fn media_colour_font_settings_are_drops() {
        let data = Arc::new(FakeData::default());
        data.loaded.lock().unwrap().insert("image:https://cdn.x/lib.jpg".into());
        let values = DataSettingValues::new(data.clone());
        let schema = match json(
            r#"[{"type":"image_picker","id":"img"},{"type":"image_picker","id":"lib"},{"type":"image_picker","id":"shop"},
                {"type":"color","id":"col"},{"type":"color","id":"nocol"},{"type":"color_scheme","id":"sch"},
                {"type":"color_scheme","id":"plain"},{"type":"color_scheme_group","id":"grp"},
                {"type":"font_picker","id":"font"},{"type":"video","id":"vid"},{"type":"url","id":"u"}]"#,
        ) {
            Value::Array(a) => a.as_ref().clone(),
            _ => unreachable!(),
        };
        let stored = match json(
            r##"{"img":{"url":"/s/media/a.jpg","alt":"A","width":800,"height":400,"variants":{"640":{"webp":"/s/media/a-w640.webp"}}},
                "lib":"https://cdn.x/lib.jpg","shop":"shopify://shop_images/x.jpg","col":"#ff0000","nocol":"",
                "sch":"scheme-1","plain":"nope","grp":{"scheme-1":{"settings":{"background":"#ffffff","n":2}}},
                "font":"inter_n7","vid":{"url":"/s/media/v.mp4","poster":{"url":"https://cdn.x/lib.jpg"}},
                "u":"shopify://collections/mice"}"##,
        ) {
            Value::Object(o) => o.as_ref().clone(),
            _ => unreachable!(),
        };
        let theme = json(r##"{"color_schemes":{"scheme-1":{"settings":{"background":"#112233","text":"plain"}}}}"##);
        let t = "{{ s.img.width }}x{{ s.img.height }} {{ s.img | image_url: width: 640 }} {{ s.img.alt }}|{{ s.lib.width }} {{ s.lib | image_url: width: 320 }}|{{ s.shop == nil }}|{{ s.col.red }} {{ s.col }}|{{ s.nocol == nil }}|{{ s.sch }} {{ s.sch.settings.background.rgb }} {{ s.sch.settings.text }}|{{ s.plain }}|{{ s.grp.first }} {{ s.grp.first.settings.background.blue }}|{{ s.font.family }} {{ s.font.weight }}|{{ s.vid.sources.first.url }} {{ s.vid.preview_image.width }}|{{ s.u }}";
        let got = render(t, liquid_settings(&schema, &stored, &values, &theme));
        assert_eq!(
            got,
            "800x400 /s/media/a-w640.webp A|1000 /s/media/lib-w320.webp|true|255 #ff0000|true|scheme-1 17 34 51 plain|nope|scheme-1 255|Inter 700|/s/media/v.mp4 1000|/collections/mice"
        );
    }
}
