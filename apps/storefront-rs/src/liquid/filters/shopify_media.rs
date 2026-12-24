//! Shopify image and media filters: `image_url`, `img_url` (and `product_img_url`,
//! `collection_img_url`, `article_img_url`), `image_tag`, `img_tag`, `placeholder_svg_tag`,
//! `video_tag`, `media_tag`, `external_video_url`, `external_video_tag`, `model_viewer_tag`.
//! Source of truth: `packages/core/src/theme-import/filters.ts:122`–`130`, `:375`–`397`;
//! `filter-values.ts:120`–`255` (`imageSrc`, `imageOf`, `imageUrl`, `legacyImageUrl`,
//! `imageTag`, `placeholderSvg`), `:321` `videoTag`. JavaScript's truthiness, `??`, `Number()`
//! and `String()` are kept where the TS leans on them.

use crate::liquid::context::Context;
use crate::liquid::drops::image::{as_image, as_image_url, ImageDrop, ImageUrlDrop};
use crate::liquid::engine::Engine;
use crate::liquid::error::{Error, Result};
use crate::liquid::filters::array::js_truthy;
use crate::liquid::filters::koomerce::ks;
use crate::liquid::filters::Args;
use crate::liquid::value::{js_number, js_space, js_string, Obj, Value};
use std::sync::Arc;

/// `escapeAttr`: `String(value ?? '')` with `& " < >` escaped.
pub fn escape_attr(s: &str) -> String {
    s.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

/// `String(value ?? '')`.
fn js_str_or_blank(v: &Value) -> String {
    if v.is_nil() {
        String::new()
    } else {
        js_string(v)
    }
}

fn nullish(v: &Value) -> bool {
    v.is_nil()
}

/// `a ?? b`.
fn or_else(a: Value, b: impl FnOnce() -> Value) -> Value {
    if nullish(&a) {
        b()
    } else {
        a
    }
}

/// JavaScript `v.key` on a raw value (no Liquid `size`/`first` magic beyond what drops give).
fn prop(v: &Value, key: &str) -> Value {
    match v {
        Value::Object(o) => o.get(key).cloned().unwrap_or_default(),
        Value::Drop(d) => d.get(key),
        _ => Value::Undefined,
    }
}

/// Same object (`inner !== value`).
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => Arc::ptr_eq(x, y),
        (Value::Drop(x), Value::Drop(y)) => Arc::ptr_eq(x, y),
        _ => false,
    }
}

/// `typeof v === 'object' && v !== null`.
fn is_object(v: &Value) -> bool {
    v.is_object_like()
}

/// JavaScript `Math.round`: halves go up.
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// `splitArgs(args.slice(start))`: `[key, value]` pairs are named, the rest positional.
fn split_from(a: &Args, start: usize) -> (Vec<Value>, Obj) {
    let mut positional = Vec::new();
    let mut named = Obj::new();
    for i in start..a.len() {
        let v = a.js(i);
        if let Value::Array(arr) = &v {
            if arr.len() == 2 {
                if let Value::Str(k) = &arr[0] {
                    named.insert(k.clone(), arr[1].clone());
                    continue;
                }
            }
        }
        positional.push(v);
    }
    (positional, named)
}

fn named_get(named: &Obj, key: &str) -> Value {
    named.get(key).cloned().unwrap_or_default()
}

/// `innerImage`: a product's or variant's image, or a metafield's value.
fn inner_image(v: &Value) -> Value {
    for k in ["featured_image", "image", "preview_image", "src"] {
        let x = prop(v, k);
        if !nullish(&x) {
            return x;
        }
    }
    match v {
        Value::Drop(_) | Value::Lit(_) => prop(v, "value"),
        _ => Value::Undefined,
    }
}

/// `imageSrc`: the image URL a value stands for.
fn image_src(v: &Value, depth: usize) -> String {
    if let Some(i) = as_image(v) {
        return i.src().to_string();
    }
    if let Some(u) = as_image_url(v) {
        return u.url;
    }
    match v {
        Value::Str(s) => s.to_string(),
        _ if is_object(v) && depth < 32 => {
            let inner = inner_image(v);
            if !matches!(inner, Value::Undefined) && !same(&inner, v) {
                image_src(&inner, depth + 1)
            } else {
                String::new()
            }
        }
        _ => String::new(),
    }
}

/// `imageOf`: the `ImageDrop` a value carries, if any.
fn image_of(v: &Value, depth: usize) -> Option<ImageDrop> {
    if let Some(i) = as_image(v) {
        return Some(i);
    }
    if is_object(v) && depth < 32 {
        let inner = inner_image(v);
        if let Some(i) = as_image(&inner) {
            return Some(i);
        }
        if is_object(&inner) && !same(&inner, v) {
            return image_of(&inner, depth + 1);
        }
    }
    None
}

/// `named.x ? Number(named.x) : null`.
fn num_or_null(v: &Value) -> Option<f64> {
    if js_truthy(v) {
        Some(js_number(v))
    } else {
        None
    }
}

/// `imageUrl`: `''` without a source, else an `ImageUrl` drop.
pub fn image_url(value: &Value, named: &Obj) -> Value {
    let src = image_src(value, 0);
    if src.is_empty() {
        return Value::str("");
    }
    let width = num_or_null(&named_get(named, "width"));
    let height = num_or_null(&named_get(named, "height"));
    let image = image_of(value, 0);
    // No width asked is the whole picture: its copy at the original's own width when there is one.
    let wanted = match width {
        Some(w) => Some(w),
        None => match height {
            Some(h) if h != 0.0 && !h.is_nan() => None,
            _ => image.as_ref().map(|i| i.width()),
        },
    };
    let url = match (wanted, &image) {
        (Some(w), Some(i)) if w != 0.0 && !w.is_nan() => i.url_for(w),
        _ => src,
    };
    Value::Drop(Arc::new(ImageUrlDrop { url, image, width, height }))
}

/// Shopify's old named sizes for `img_url`, by width. Keys `Object.prototype` has read as a
/// truthy non-number in TS (`NAMED_SIZES['constructor']`): NaN here, same outcome.
fn named_size(text: &str) -> Option<f64> {
    Some(match text {
        "pico" => 16.0,
        "icon" => 32.0,
        "thumb" => 50.0,
        "small" => 100.0,
        "compact" => 160.0,
        "medium" => 240.0,
        "large" => 480.0,
        "grande" => 600.0,
        "constructor" | "__proto__" | "hasOwnProperty" | "isPrototypeOf" | "propertyIsEnumerable"
        | "toLocaleString" | "toString" | "valueOf" | "__defineGetter__" | "__defineSetter__"
        | "__lookupGetter__" | "__lookupSetter__" => f64::NAN,
        _ => return None,
    })
}

/// `/^(\d*)x(\d*)$/`.
fn size_box(text: &str) -> Option<(&str, &str)> {
    let (w, h) = text.split_once('x')?;
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    (digits(w) && digits(h)).then_some((w, h))
}

/// `legacyImageUrl`: `img_url: '600x'`, `'x600'`, `'600x400'`, `'large'`, `scale: 2`.
pub fn legacy_image_url(value: &Value, size: &Value, named: &Obj) -> Value {
    let src = image_src(value, 0);
    let image = image_of(value, 0);
    let Some(image) = image.filter(|_| !src.is_empty()) else { return Value::from(src) };
    let text = match size {
        Value::Str(s) => s.trim_matches(js_space).to_lowercase(),
        _ => String::new(),
    };
    let mut width = named_size(&text);
    if let Some((bw, bh)) = size_box(&text) {
        let w = (!bw.is_empty()).then(|| bw.parse::<f64>().unwrap_or(f64::INFINITY));
        let h = (!bh.is_empty()).then(|| bh.parse::<f64>().unwrap_or(f64::INFINITY));
        let from_height = match h {
            Some(h) if h != 0.0 && image.height() != 0.0 && !image.height().is_nan() => {
                Some(js_round(h * image.width() / image.height()))
            }
            _ => None,
        };
        width = match (w, from_height) {
            (Some(w), Some(fh)) if w != 0.0 && fh != 0.0 && !fh.is_nan() => Some(w.min(fh)),
            (Some(w), _) => Some(w),
            (None, fh) => fh,
        };
    }
    let width = match width {
        Some(w) if w != 0.0 && (!w.is_nan() || named_size(&text).is_some_and(|n| n.is_nan())) => w,
        _ => return Value::from(src),
    };
    let s = js_number(&named_get(named, "scale"));
    let scale = if s > 1.0 { s } else { 1.0 };
    Value::from(image.url_for(width * scale))
}

/// `imageTag`: Shopify's `<img>` with width, height, alt and (with `sizes`) our srcset.
pub fn image_tag(value: &Value, named: &Obj) -> String {
    let url = as_image_url(value);
    let src = match &url {
        Some(u) => u.url.clone(),
        None => image_src(value, 0),
    };
    if src.is_empty() {
        return String::new();
    }
    let image = url.as_ref().and_then(|u| u.image.clone()).or_else(|| image_of(value, 0));
    let natural_w = image.as_ref().map(|i| i.width());
    let natural_h = image.as_ref().map(|i| i.height());
    let num_opt = |o: Option<f64>| o.map_or(Value::Null, Value::Num);
    let mut width = or_else(named_get(named, "width"), || or_else(url.as_ref().map_or(Value::Undefined, |u| num_opt(u.width)), || num_opt(natural_w)));
    let mut height = or_else(named_get(named, "height"), || url.as_ref().map_or(Value::Null, |u| num_opt(u.height)));
    let nat = |o: Option<f64>| o.filter(|n| *n != 0.0 && !n.is_nan());
    if let (true, false, Some(nw), Some(nh)) = (js_truthy(&width), js_truthy(&height), nat(natural_w), nat(natural_h)) {
        height = Value::Num(js_round(js_number(&width) * nh / nw));
    }
    if let (false, true, Some(nw), Some(nh)) = (js_truthy(&width), js_truthy(&height), nat(natural_w), nat(natural_h)) {
        width = Value::Num(js_round(js_number(&height) * nw / nh));
    }
    let alt = or_else(named_get(named, "alt"), || image.as_ref().map_or(Value::str(""), |i| Value::str(i.alt())));
    let mut attrs = Obj::new();
    attrs.insert("src", Value::from(src));
    attrs.insert("alt", alt);
    if js_truthy(&width) {
        attrs.insert("width", width);
    }
    if js_truthy(&height) {
        attrs.insert("height", height);
    }
    for (k, v) in named.iter() {
        if matches!(&**k, "alt" | "width" | "height" | "widths" | "preload" | "srcset") {
            continue;
        }
        if nullish(v) || matches!(v, Value::Bool(false)) {
            continue;
        }
        attrs.insert(k.clone(), v.clone());
    }
    // Without `sizes` a browser assumes the full window and would fetch far too much.
    let srcset = image.as_ref().map(|i| i.srcset()).unwrap_or_default();
    if js_truthy(&named_get(named, "sizes")) && !matches!(named_get(named, "srcset"), Value::Bool(false)) && !srcset.is_empty() {
        attrs.insert("srcset", Value::from(srcset));
    }
    if js_truthy(&named_get(named, "preload")) && attrs.get("fetchpriority").map_or(true, nullish) {
        attrs.insert("fetchpriority", Value::str("high"));
    }
    let body: Vec<String> = attrs.iter().map(|(k, v)| format!("{k}=\"{}\"", escape_attr(&ks(v)))).collect();
    format!("<img {}>", body.join(" "))
}

/// `placeholderSvg`: a neutral stand-in for Shopify's placeholder illustrations.
pub fn placeholder_svg(name: &Value, class_name: &Value) -> String {
    let cls = if js_truthy(class_name) { format!(" class=\"{}\"", escape_attr(&js_str_or_blank(class_name))) } else { String::new() };
    let n = ks(name);
    let label = escape_attr(if n.is_empty() { "image" } else { &n });
    format!(
        "<svg{cls} xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 525 525\" preserveAspectRatio=\"xMidYMid slice\" role=\"img\" aria-label=\"{label}\"><rect width=\"525\" height=\"525\" fill=\"currentColor\" opacity=\".08\"/><path d=\"M197 312l52-66 38 48 26-33 46 51z\" fill=\"currentColor\" opacity=\".25\"/><circle cx=\"315\" cy=\"214\" r=\"18\" fill=\"currentColor\" opacity=\".25\"/></svg>"
    )
}

/// `videoTag`: every mp4 rendition as a `<source>` (the smaller one for phones), the poster and
/// the flags the theme asked for.
pub fn video_tag(video: &Value, named: &Obj) -> Result<String> {
    let sources = if nullish(video) { Value::Undefined } else { prop(video, "sources") };
    let list: Vec<Value> = match sources {
        Value::Undefined | Value::Null => Vec::new(),
        Value::Array(a) => a.as_ref().clone(),
        _ => return Err(Error::render("(v?.sources ?? []).filter is not a function")),
    };
    let mut listed = Vec::new();
    for s in list {
        if nullish(&s) {
            return Err(Error::render("undefined is not an object (evaluating 's.url')"));
        }
        let mime = or_else(prop(&s, "mime_type"), || Value::str("video/mp4"));
        if js_truthy(&prop(&s, "url")) && matches!(&mime, Value::Str(m) if &**m == "video/mp4") {
            listed.push(s);
        }
    }
    let h = |s: &Value| {
        let x = prop(s, "height");
        if nullish(&x) {
            0.0
        } else {
            js_number(&x)
        }
    };
    listed.sort_by(|a, b| {
        let d = h(a) - h(b);
        if d < 0.0 {
            std::cmp::Ordering::Less
        } else if d > 0.0 {
            std::cmp::Ordering::Greater
        } else {
            std::cmp::Ordering::Equal
        }
    });
    let fallback = or_else(if nullish(video) { Value::Undefined } else { prop(video, "url") }, || match video {
        Value::Str(_) => video.clone(),
        _ => Value::str(""),
    });
    if listed.is_empty() && !js_truthy(&fallback) {
        return Ok(String::new());
    }
    let mut attrs = vec!["playsinline=\"true\"".to_string()];
    let class = named_get(named, "class");
    if js_truthy(&class) {
        attrs.push(format!("class=\"{}\"", escape_attr(&js_str_or_blank(&class))));
    }
    for f in ["autoplay", "loop", "muted", "controls"] {
        if js_truthy(&named_get(named, f)) {
            attrs.push(format!("{f}=\"{f}\""));
        }
    }
    let preload = or_else(named_get(named, "preload"), || Value::str("metadata"));
    attrs.push(format!("preload=\"{}\"", escape_attr(&js_str_or_blank(&preload))));
    let preview = if nullish(video) { Value::Undefined } else { prop(video, "preview_image") };
    if js_truthy(&preview) {
        attrs.push(format!("poster=\"{}\"", escape_attr(&js_str_or_blank(&prop(&preview, "src")))));
    }
    let url_of = |s: &Value| escape_attr(&js_str_or_blank(&or_else(prop(s, "url"), || Value::str(""))));
    let tags: Vec<String> = if listed.len() > 1 {
        listed
            .iter()
            .enumerate()
            .map(|(i, s)| {
                if i == 0 {
                    format!("<source src=\"{}\" type=\"video/mp4\" media=\"(max-width: 749px)\">", url_of(s))
                } else {
                    format!("<source src=\"{}\" type=\"video/mp4\">", url_of(s))
                }
            })
            .collect()
    } else {
        let first = listed.first().map(|s| prop(s, "url")).unwrap_or_default();
        vec![format!("<source src=\"{}\" type=\"video/mp4\">", escape_attr(&js_str_or_blank(&or_else(first, || fallback.clone()))))]
    };
    Ok(format!("<video {}>{}</video>", attrs.join(" "), tags.join("")))
}

fn external_src(video: &Value) -> Option<String> {
    if nullish(video) {
        return None;
    }
    let id = prop(video, "external_id");
    if !js_truthy(&id) {
        return None;
    }
    let id = js_string(&id);
    Some(if matches!(prop(video, "host"), Value::Str(ref h) if &**h == "vimeo") {
        format!("https://player.vimeo.com/video/{id}")
    } else {
        format!("https://www.youtube.com/embed/{id}")
    })
}

pub fn register(e: &mut Engine) {
    e.register_filter("image_url", |_: &mut Context, v, a| Ok(image_url(&v, &split_from(a, 0).1)));
    for legacy in ["img_url", "product_img_url", "collection_img_url", "article_img_url"] {
        e.register_filter(legacy, |_, v, a| Ok(legacy_image_url(&v, &a.js(0), &split_from(a, 1).1)));
    }
    e.register_filter("image_tag", |_, v, a| Ok(Value::from(image_tag(&v, &split_from(a, 0).1))));
    e.register_filter("img_tag", |_, v, a| {
        let alt = a.js(0);
        let mut named = Obj::new();
        if js_truthy(&alt) {
            named.insert("alt", alt);
        }
        Ok(Value::from(image_tag(&v, &named)))
    });
    e.register_filter("placeholder_svg_tag", |_, v, a| Ok(Value::from(placeholder_svg(&v, &a.js(0)))));
    e.register_filter("video_tag", |_, v, a| Ok(Value::from(video_tag(&v, &split_from(a, 0).1)?)));
    e.register_filter("external_video_url", |_, v, _| Ok(Value::from(external_src(&v).unwrap_or_default())));
    e.register_filter("external_video_tag", |_, v, _| {
        Ok(Value::from(match external_src(&v) {
            Some(src) => format!(
                "<iframe src=\"{}\" allow=\"autoplay; encrypted-media\" allowfullscreen loading=\"lazy\"></iframe>",
                escape_attr(&src)
            ),
            None => String::new(),
        }))
    });
    e.register_filter("media_tag", |_, v, a| {
        let is_video = !nullish(&v) && matches!(prop(&v, "media_type"), Value::Str(ref t) if &**t == "video");
        Ok(Value::from(if is_video { video_tag(&v, &split_from(a, 0).1)? } else { image_tag(&v, &Obj::new()) }))
    });
    e.register_filter("model_viewer_tag", |_, _, _| Ok(Value::str("")));
}

/// Every filter this file registers (removed from the stub list).
pub const NAMES: &[&str] = &[
    "image_url", "img_url", "product_img_url", "collection_img_url", "article_img_url", "image_tag", "img_tag",
    "placeholder_svg_tag", "video_tag", "external_video_url", "external_video_tag", "media_tag", "model_viewer_tag",
];
