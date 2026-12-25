//! `<Picture>` as Next's `own/picture.ts` writes it.
use super::super::main_product::html::esc;
use serde_json::Value as Json;

pub struct Image<'a> {
    pub url: &'a str,
    pub variants: Option<&'a serde_json::Map<String, Json>>,
    pub thumbhash: Option<&'a str>,
    pub width: Option<f64>,
}

#[derive(Default)]
pub struct Opts<'a> {
    pub alt: &'a str,
    pub class: Option<&'a str>,
    pub fill: bool,
    pub eager: bool,
    pub high: bool,
    pub sizes: Option<&'a str>,
}

fn widths(v: &serde_json::Map<String, Json>) -> Vec<(f64, &str)> {
    // `Number(key)`, finite ones only.
    let number = |k: &str| {
        let t = k.trim();
        if t.is_empty() {
            0.0
        } else {
            t.parse::<f64>().unwrap_or(f64::NAN)
        }
    };
    let mut out: Vec<(f64, &str)> = v.keys().map(|k| (number(k), k.as_str())).filter(|(n, _)| n.is_finite()).collect();
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
    out
}

fn src_set(v: &serde_json::Map<String, Json>, format: &str, original: Option<(&str, f64)>) -> String {
    let mut entries: Vec<String> = vec![];
    for (w, k) in widths(v) {
        if let Some(e) = v.get(k).and_then(|e| e.get(format)).and_then(Json::as_str) {
            entries.push(format!("{e} {}w", super::num(w)));
        }
    }
    if let Some((u, w)) = original {
        entries.push(format!("{u} {}w", super::num(w)));
    }
    entries.join(", ")
}

/// `pictureHtml`; `None` for the thumbhash blur behind an eager picture.
pub fn html(img: &Image, o: &Opts) -> Option<String> {
    if o.eager && img.thumbhash.is_some_and(|t| !t.is_empty()) {
        return None;
    }
    let attr = |name: &str, v: Option<&str>| v.map(|v| format!(" {name}=\"{}\"", esc(v))).unwrap_or_default();
    let loading = if o.eager { "eager" } else { "lazy" };
    let tag = |src: &str| {
        format!(
            "<img{}{}{}{}{}{}/>",
            attr("class", o.class),
            attr("src", Some(src)),
            attr("alt", Some(o.alt)),
            attr("loading", Some(loading)),
            attr("fetchpriority", o.high.then_some("high")),
            attr("sizes", o.sizes)
        )
    };
    let Some(v) = img.variants.filter(|v| !v.is_empty()) else { return Some(tag(img.url)) };
    let ws = widths(v);
    let widest = ws.last().map(|w| w.0);
    let original = img.width.filter(|w| *w > widest.unwrap_or(0.0)).map(|w| (img.url, w));
    let fallback = ws.last().and_then(|(_, k)| v.get(*k)).and_then(|e| e.get("webp")).and_then(Json::as_str);
    let src = if original.is_some() { img.url } else { fallback.unwrap_or(img.url) };
    Some(format!(
        "<picture{}><source type=\"image/avif\" srcset=\"{}\"{}/><source type=\"image/webp\" srcset=\"{}\"{}/>{}</picture>",
        if o.fill { " style=\"display:contents\"" } else { "" },
        esc(&src_set(v, "avif", original)),
        attr("sizes", o.sizes),
        esc(&src_set(v, "webp", original)),
        attr("sizes", o.sizes),
        tag(src)
    ))
}
