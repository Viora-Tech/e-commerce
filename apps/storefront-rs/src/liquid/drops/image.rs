//! Media objects themes read: `ImageDrop` and `VideoDrop` (`drops.ts:382`, `:436`), the file
//! field's `GenericFileDrop` (`custom-drops.ts:66`), and what `image_url` returns (`ImageUrl`,
//! `filter-values.ts:135`: prints as the URL, remembers the image for a following `image_tag`).
//!
//! Page data builds them with `ImageDrop::new(ImageData { .. })` / `VideoDrop::new(..)` and wraps
//! them with `.into_value()`. Property reads follow LiquidJS on a JS class instance: own fields,
//! getters (`preview_image`, `srcset`), methods called with no arguments, `size` = own key count.

use crate::liquid::value::{js_string, str_to_number, Drop, Obj, Value};
use std::any::Any;
use std::sync::Arc;

/// An image we host (`LiquidImageData`): product media, a section image, a collection image.
#[derive(Clone, Debug, Default)]
pub struct ImageData {
    pub url: String,
    pub alt: Option<String>,
    pub width: Option<f64>,
    pub height: Option<f64>,
    /// Our media id (a UUID); themes see it as a number when it is a v7 UUID.
    pub id: Option<String>,
    /// The media pipeline's copies: `(width key, webp url)` as stored (`variants[w].webp`).
    pub variants: Vec<(String, String)>,
}

impl ImageData {
    /// From a value shaped like `LiquidImageData` (`{ url, alt, width, height, id, variants:
    /// { "320": { webp, avif } } }`). `None` without a URL (`imageDrop` gives null then).
    pub fn from_value(v: &Value) -> Option<ImageData> {
        let Value::Object(o) = v else { return None };
        let s = |k: &str| match o.get(k) {
            Some(Value::Str(s)) => Some(s.to_string()),
            _ => None,
        };
        let n = |k: &str| match o.get(k) {
            Some(Value::Num(n)) => Some(*n),
            _ => None,
        };
        let url = s("url").filter(|u| !u.is_empty())?;
        let mut variants = Vec::new();
        if let Some(Value::Object(vs)) = o.get("variants") {
            for (w, files) in vs.iter() {
                if let Value::Object(f) = files {
                    if let Some(Value::Str(webp)) = f.get("webp") {
                        variants.push((w.to_string(), webp.to_string()));
                    }
                }
            }
        }
        Some(ImageData { url, alt: s("alt"), width: n("width"), height: n("height"), id: s("id"), variants })
    }
}

/// `sizedCopies`: the WebP copies as `(width, url)`, smallest first, bad widths and blank files dropped.
pub fn sized_copies(variants: &[(String, String)]) -> Vec<(f64, String)> {
    let mut out: Vec<(f64, String)> = variants
        .iter()
        .map(|(w, f)| (str_to_number(w), f.clone()))
        .filter(|(w, f)| w.is_finite() && !f.is_empty())
        .collect();
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    out
}

/// `numericId`: a v7 UUID as the whole number Shopify themes expect; anything else unchanged.
pub fn numeric_id(uuid: &str) -> Value {
    let b = uuid.as_bytes();
    let hex = |s: &str| !s.is_empty() && s.bytes().all(|c| c.is_ascii_hexdigit());
    if b.len() >= 19
        && b[8] == b'-'
        && b[13] == b'-'
        && (b[14] == b'7')
        && b[18] == b'-'
        && hex(&uuid[..8])
        && hex(&uuid[9..13])
        && hex(&uuid[15..18])
    {
        let ms = i64::from_str_radix(&format!("{}{}", &uuid[..8], &uuid[9..13]), 16).unwrap_or(0) - 1_577_836_800_000;
        if ms >= 0 {
            return Value::Num((ms * 4096 + i64::from_str_radix(&uuid[15..18], 16).unwrap_or(0)) as f64);
        }
    }
    Value::str(uuid)
}

/// `urlNumber`: a stable whole number for an image only known by its URL.
pub fn url_number(url: &str) -> f64 {
    let mut h: i32 = 0;
    for u in url.encode_utf16() {
        h = h.wrapping_mul(31).wrapping_add(u as i32);
    }
    (h as i64).abs() as f64
}

struct ImageInner {
    src: Arc<str>,
    alt: Arc<str>,
    width: f64,
    height: f64,
    id: Value,
    sized: Vec<(f64, String)>,
}

/// `ImageDrop`. Cheap to clone (shared inside).
#[derive(Clone)]
pub struct ImageDrop(Arc<ImageInner>);

const IMAGE_KEYS: [&str; 9] = ["src", "url", "alt", "width", "height", "aspect_ratio", "id", "media_type", "presentation"];

impl ImageDrop {
    pub fn new(image: ImageData) -> Self {
        // Unknown sizes read as square, so `aspect_ratio` maths never divides by zero.
        let width = image.width.unwrap_or(1600.0);
        let height = image.height.or(image.width).unwrap_or(1600.0);
        let id = match image.id.as_deref() {
            Some(id) if !id.is_empty() => numeric_id(id),
            _ => Value::Num(url_number(&image.url)),
        };
        ImageDrop(Arc::new(ImageInner {
            src: Arc::from(image.url.as_str()),
            alt: Arc::from(image.alt.as_deref().unwrap_or("")),
            width,
            height,
            id,
            sized: sized_copies(&image.variants),
        }))
    }

    /// An image whose Liquid `id` is already known (a drop rebuilt from page data that printed it).
    pub fn with_id(image: ImageData, id: Value) -> Self {
        let d = ImageDrop::new(image);
        let inner = Arc::try_unwrap(d.0).unwrap_or_else(|a| ImageInner {
            src: a.src.clone(),
            alt: a.alt.clone(),
            width: a.width,
            height: a.height,
            id: a.id.clone(),
            sized: a.sized.clone(),
        });
        ImageDrop(Arc::new(ImageInner { id, ..inner }))
    }

    /// `imageDrop`: null without a URL.
    pub fn value_or_null(image: Option<ImageData>) -> Value {
        match image {
            Some(i) if !i.url.is_empty() => ImageDrop::new(i).into_value(),
            _ => Value::Null,
        }
    }

    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
    pub fn src(&self) -> &str {
        &self.0.src
    }
    pub fn alt(&self) -> &str {
        &self.0.alt
    }
    pub fn width(&self) -> f64 {
        self.0.width
    }
    pub fn height(&self) -> f64 {
        self.0.height
    }

    /// `urlFor`: the smallest copy at least that wide; past the largest copy the original,
    /// unless the original is no bigger than that copy anyway.
    pub fn url_for(&self, width: f64) -> String {
        if let Some((_, f)) = self.0.sized.iter().find(|(w, _)| *w >= width) {
            return f.clone();
        }
        match self.0.sized.last() {
            Some((w, f)) if *w >= self.0.width => f.clone(),
            _ => self.0.src.to_string(),
        }
    }

    /// `url 320w, url 640w`; empty when there are no sized copies.
    pub fn srcset(&self) -> String {
        self.0
            .sized
            .iter()
            .map(|(w, f)| format!("{f} {}w", crate::liquid::value::num_to_string(*w)))
            .collect::<Vec<_>>()
            .join(", ")
    }
}

impl Drop for ImageDrop {
    fn get(&self, key: &str) -> Value {
        let i = &self.0;
        match key {
            "src" | "url" | "valueOf" | "toString" => Value::Str(i.src.clone()),
            "alt" => Value::Str(i.alt.clone()),
            "width" => Value::Num(i.width),
            "height" => Value::Num(i.height),
            "aspect_ratio" => Value::Num(i.width / i.height),
            "id" => i.id.clone(),
            "media_type" => Value::str("image"),
            "presentation" => {
                let mut o = Obj::new();
                o.insert("focal_point", Value::str("50.0% 50.0%"));
                Value::from(o)
            }
            "preview_image" => self.clone().into_value(),
            "srcset" => Value::from(self.srcset()),
            // A method read without arguments: `urlFor(undefined)` finds no copy.
            "urlFor" => Value::from(self.url_for(f64::NAN)),
            _ => Value::Undefined,
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::Str(self.0.src.clone()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        IMAGE_KEYS.iter().map(|k| Arc::from(*k)).collect()
    }
    fn to_js_string(&self) -> Option<String> {
        Some(self.0.src.to_string())
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// What `image_url` returns (`ImageUrl`): prints as the URL; `image_tag` reads the image and
/// the asked width/height from it.
#[derive(Clone)]
pub struct ImageUrlDrop {
    pub url: String,
    pub image: Option<ImageDrop>,
    /// `Number(named.width)` or null, as JS keeps it (may be NaN).
    pub width: Option<f64>,
    pub height: Option<f64>,
}

impl Drop for ImageUrlDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "url" | "valueOf" | "toString" => Value::from(self.url.clone()),
            "image" => self.image.clone().map_or(Value::Null, ImageDrop::into_value),
            "width" => self.width.map_or(Value::Null, Value::Num),
            "height" => self.height.map_or(Value::Null, Value::Num),
            _ => Value::Undefined,
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.url.clone()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        ["url", "image", "width", "height"].iter().map(|k| Arc::from(*k)).collect()
    }
    fn to_js_string(&self) -> Option<String> {
        Some(self.url.clone())
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// `VideoDrop`: a video copied into Files (a `video` setting); plays through `video_tag`,
/// poster as `preview_image`.
#[derive(Clone)]
pub struct VideoDrop {
    pub id: f64,
    pub sources: Value,
    pub preview_image: Value,
    first_url: String,
}

const VIDEO_KEYS: [&str; 6] = ["media_type", "id", "alt", "aspect_ratio", "sources", "preview_image"];

impl VideoDrop {
    pub fn new(url: &str, mobile_url: Option<&str>, poster: Option<ImageData>) -> Self {
        let source = |u: &str, w: f64, h: f64| {
            let mut o = Obj::new();
            o.insert("url", Value::str(u));
            o.insert("mime_type", Value::str("video/mp4"));
            o.insert("format", Value::str("mp4"));
            o.insert("width", Value::Num(w));
            o.insert("height", Value::Num(h));
            Value::from(o)
        };
        let mut sources = vec![source(url, 1920.0, 1080.0)];
        if let Some(m) = mobile_url.filter(|m| !m.is_empty() && *m != url) {
            sources.push(source(m, 1280.0, 720.0));
        }
        VideoDrop {
            id: url_number(url),
            sources: Value::from(sources),
            preview_image: ImageDrop::value_or_null(poster),
            first_url: url.to_string(),
        }
    }
    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

impl Drop for VideoDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "media_type" => Value::str("video"),
            "id" => Value::Num(self.id),
            "alt" => Value::str(""),
            "aspect_ratio" => Value::Num(16.0 / 9.0),
            "sources" => self.sources.clone(),
            "preview_image" => self.preview_image.clone(),
            "valueOf" => Value::from(self.first_url.clone()),
            // `toString` is Object's: `[object Object]`.
            "toString" => Value::str("[object Object]"),
            _ => Value::Undefined,
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.first_url.clone()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        VIDEO_KEYS.iter().map(|k| Arc::from(*k)).collect()
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// `GenericFileDrop`: a file field pointing at something that is not an image (a PDF, a manual).
#[derive(Clone)]
pub struct GenericFileDrop {
    pub id: Value,
    pub url: String,
    pub alt: String,
}

const FILE_KEYS: [&str; 5] = ["id", "url", "alt", "media_type", "preview_image"];

impl GenericFileDrop {
    pub fn new(id: &str, url: &str, alt: Option<&str>) -> Self {
        GenericFileDrop { id: numeric_id(id), url: url.to_string(), alt: alt.unwrap_or("").to_string() }
    }
    pub fn into_value(self) -> Value {
        Value::Drop(Arc::new(self))
    }
}

impl Drop for GenericFileDrop {
    fn get(&self, key: &str) -> Value {
        match key {
            "id" => self.id.clone(),
            "url" | "valueOf" => Value::from(self.url.clone()),
            "alt" => Value::from(self.alt.clone()),
            "media_type" => Value::str("generic_file"),
            "preview_image" => Value::Null,
            "toString" => Value::str("[object Object]"),
            _ => Value::Undefined,
        }
    }
    fn value_of(&self) -> Option<Value> {
        Some(Value::from(self.url.clone()))
    }
    fn keys(&self) -> Vec<Arc<str>> {
        FILE_KEYS.iter().map(|k| Arc::from(*k)).collect()
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// The `ImageDrop` inside a value, if it is one.
pub fn as_image(v: &Value) -> Option<ImageDrop> {
    match v {
        Value::Drop(d) => d.as_any().downcast_ref::<ImageDrop>().cloned(),
        _ => None,
    }
}

/// The `ImageUrl` inside a value, if it is one.
pub fn as_image_url(v: &Value) -> Option<ImageUrlDrop> {
    match v {
        Value::Drop(d) => d.as_any().downcast_ref::<ImageUrlDrop>().cloned(),
        _ => None,
    }
}

/// Test corpora only: `{ "__drop": "image", ...LiquidImageData }` becomes an `ImageDrop`,
/// `{ "__drop": "video", url, mobileUrl, poster }` a `VideoDrop`, all the way down. The parity
/// harness (`tools/liquid_parity/render.ts`) does the same on the TS side.
pub fn revive_media(v: &Value) -> Value {
    match v {
        Value::Object(o) => {
            match o.get("__drop").and_then(|d| d.as_str()) {
                Some("image") => return ImageDrop::value_or_null(ImageData::from_value(v)),
                Some("video") => {
                    let url = o.get("url").map(js_string).unwrap_or_default();
                    let mobile = o.get("mobileUrl").and_then(|m| m.as_str()).map(str::to_string);
                    let poster = o.get("poster").and_then(ImageData::from_value);
                    return VideoDrop::new(&url, mobile.as_deref(), poster).into_value();
                }
                _ => {}
            }
            Value::from(o.iter().map(|(k, x)| (k.clone(), revive_media(x))).collect::<Obj>())
        }
        Value::Array(a) => Value::from(a.iter().map(revive_media).collect::<Vec<_>>()),
        other => other.clone(),
    }
}
