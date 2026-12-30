//! The plain buy box writer: the Rust side of
//! `apps/storefront/src/lib/plain-html/main-product/html.ts` (`mainProductHtml`), byte for byte.
//! The tests at the bottom compare every case in `generated/main-product-cases.json` (written by
//! `tools/page_parity/gen_main_product.ts` from the TS writer).

use super::{Input, PlainImage, PlainProduct, PlainVariant, Settings, UpiDiscount};
use crate::liquid::filters::shopify_money::{currency_style, format_money, format_with_money_format, js_round, js_to_fixed};
use crate::liquid::filters::url::encode_uri_component;
use std::collections::HashMap;
use std::sync::OnceLock;

// ---- Copy (`mainProductContent.ui`, `priceContent`, `breadcrumbsContent`, `quantityContent`) ----

const HOME: &str = "Home";
const BREADCRUMB: &str = "Breadcrumb";
const COMING_SOON: &str = "Price coming soon";
const QTY_LABEL: &str = "Quantity";
const QTY_DECREASE: &str = "Decrease quantity";
const QTY_INCREASE: &str = "Increase quantity";
const INCLUSIVE_OF_TAXES: &str = "Inclusive of all taxes";
const RATING_INVITE: &str = "Be the first to review";
const ADD_TO_CART: &str = "Add to cart";
const BUY_NOW: &str = "Buy it now";
const SOLD_OUT: &str = "Sold out";
const PRICE_COMING_SOON: &str = "Price coming soon";
const IN_STOCK_SHIPS: &str = "In stock, ships today if ordered before 12 pm";
const SOLD_OUT_HEADING: &str = "Currently out of stock";
const SOLD_OUT_ALL: &str = "Every variant is gone for now.";
const SOLD_OUT_ONE: &str = "This option is gone for now. Another one may still be in stock.";
const UPI_PRICE: &str = "with UPI";
const IN_STOCK: &str = "In stock";
const STOCK_LEFT: &str = "Only {count} left";
const STOCK_COUNT: &str = "{count} in stock";
const URGENT_UNITS: f64 = 10.0;
const OFFER_HOW: &str = "How?";
const CLOSE: &str = "Close";
const PREORDER_BADGE: &str = "Pre-order";
const NOT_SOLD_HERE: &str = "Not available";
const NOT_SOLD_HERE_HEADING: &str = "Not available in your country";
const NOT_SOLD_HERE_TEXT: &str = "This product is not sold where you are shopping from.";
const EXPECTED_TO_SHIP: &str = "Expected to ship";
const AVAILABLE_PREORDER: &str = "Available for pre-order";
const PREORDER_UPDATES: &str = "Preorder updates";
const G_ZOOM: &str = "Zoom in on image";
const G_PREVIOUS: &str = "Previous image";
const G_NEXT: &str = "Next image";
const G_LIGHTBOX: &str = "Product image";

fn view_media(n: usize) -> String {
    format!("View image {n}")
}

/// React's text and attribute escaping.
pub fn esc(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    for c in v.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#x27;"),
            _ => out.push(c),
        }
    }
    out
}

// ---- Icons (`iconSvg`) ----

const ICONS_JSON: &str = include_str!("../generated/main-product-icons.json");

fn icons() -> &'static HashMap<String, (String, String)> {
    static ICONS: OnceLock<HashMap<String, (String, String)>> = OnceLock::new();
    ICONS.get_or_init(|| {
        let raw: HashMap<String, serde_json::Value> = serde_json::from_str(ICONS_JSON).expect("icons json");
        raw.into_iter()
            .map(|(k, v)| (k, (v["viewBox"].as_str().unwrap_or("").to_string(), v["body"].as_str().unwrap_or("").to_string())))
            .collect()
    })
}

pub fn is_icon_name(name: &str) -> bool {
    icons().contains_key(name)
}

pub fn icon(name: &str, size: u32) -> String {
    let (view_box, body) = icons().get(name).cloned().unwrap_or_default();
    format!(
        "<svg class=\"icon icon--{name}\" width=\"{size}\" height=\"{size}\" viewBox=\"{view_box}\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\" focusable=\"false\">{body}</svg>"
    )
}

// ---- Small shared helpers ----

/// JavaScript `String.prototype.trim` (also drops U+FEFF).
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `hasCopy` for a string.
pub fn has_copy(s: &str) -> bool {
    !js_trim(s).is_empty()
}

/// `safeHref`.
pub fn safe_href(href: &str) -> Option<String> {
    let h = js_trim(href);
    if h.chars().any(|c| (c as u32) <= 0x1f || c as u32 == 0x7f) {
        return None;
    }
    let b = h.as_bytes();
    if b.first() == Some(&b'/') && !matches!(b.get(1), Some(b'/') | Some(b'\\')) {
        return Some(h.to_string());
    }
    if b.first() == Some(&b'#') && h[1..].chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Some(h.to_string());
    }
    let lower = h.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") || lower.starts_with("tel:") {
        return Some(h.to_string());
    }
    None
}

/// `whatsappHref`.
pub fn whatsapp_href(number: &str, message: &str, title: &str, page_url: &str) -> Option<String> {
    let digits: String = number.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    let text = format!("{} {}", message.replace("[product]", title), page_url);
    Some(format!("https://wa.me/{digits}?text={}", encode_uri_component(js_trim(&text))))
}

/// `formatStoreMoney` in rupees: the store's Shopify money format when it is one, else INR.
pub fn store_money(paise: i64, format: Option<&str>) -> String {
    if let Some(f) = format.filter(|f| is_money_format(f)) {
        return format_with_money_format(paise as f64, f);
    }
    format_money(paise as f64, currency_style("INR").expect("INR"))
}

/// `isMoneyFormat`: at most 60 characters and a `{{ amount… }}` placeholder.
pub fn is_money_format(f: &str) -> bool {
    if f.encode_utf16().count() > 60 {
        return false;
    }
    let b = f.as_bytes();
    let mut i = 0;
    while let Some(at) = f[i..].find("{{") {
        let mut j = i + at + 2;
        while j < b.len() && matches!(b[j], b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c) {
            j += 1;
        }
        if f[j..].starts_with("amount") {
            let mut k = j + 6;
            while k < b.len() && (b[k].is_ascii_alphanumeric() || b[k] == b'_') {
                k += 1;
            }
            while k < b.len() && matches!(b[k], b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c) {
                k += 1;
            }
            if f[k..].starts_with("}}") {
                return true;
            }
        }
        i = i + at + 2;
    }
    false
}

/// The trimmed, non-blank lines of a text box (`lines` in product-specs.ts).
fn lines(text: &str) -> Vec<&str> {
    text.split('\n').map(|l| js_trim(l.strip_suffix('\r').unwrap_or(l))).filter(|l| !l.is_empty()).collect()
}

fn pipe_parts(line: &str) -> Vec<&str> {
    line.split('|').map(js_trim).collect()
}

type Fields = std::collections::BTreeMap<String, super::FieldText>;

fn field_text<'a>(fields: &'a Fields, key: &str) -> &'a str {
    fields.get(key).map(|f| js_trim(&f.text)).unwrap_or("")
}

pub struct SpecCell {
    pub label: String,
    pub value: String,
    pub icon: String,
    pub group: Option<String>,
}

/// `specCells`.
pub fn spec_cells(fields: &Fields, spec: &str) -> Vec<SpecCell> {
    let mut out = Vec::new();
    let mut pending: Option<String> = None;
    for line in lines(spec) {
        if let Some(rest) = line.strip_prefix("## ") {
            let g = js_trim(rest);
            pending = if g.is_empty() { None } else { Some(g.to_string()) };
            continue;
        }
        let p = pipe_parts(line);
        let label = p.first().copied().unwrap_or("");
        let key = p.get(1).copied().unwrap_or("");
        let icon = p.get(2).copied().unwrap_or("");
        let value = if key.is_empty() { "" } else { field_text(fields, key) };
        if label.is_empty() || value.is_empty() {
            continue;
        }
        out.push(SpecCell {
            label: label.to_string(),
            value: value.to_string(),
            icon: if icon == "none" { String::new() } else { icon.to_string() },
            group: pending.take(),
        });
    }
    out
}

pub struct SpecRow {
    pub label: String,
    pub value: String,
    pub sub: String,
}

/// `specRows`.
pub fn spec_rows(text: &str) -> Vec<SpecRow> {
    lines(text)
        .into_iter()
        .map(|line| {
            let p = pipe_parts(line);
            let main = p.first().copied().unwrap_or("");
            let sub = p.get(1).copied().unwrap_or("").to_string();
            match main.find(':') {
                Some(colon) if colon > 0 => SpecRow {
                    label: js_trim(&main[..colon]).to_string(),
                    value: js_trim(&main[colon + 1..]).to_string(),
                    sub,
                },
                _ => SpecRow { label: String::new(), value: main.to_string(), sub },
            }
        })
        .collect()
}

/// `specTable`.
pub fn spec_table(fields: &Fields, rows: &str, omit: &[&str]) -> Vec<SpecRow> {
    let mut out = Vec::new();
    for line in lines(rows) {
        let p = pipe_parts(line);
        let key = p.first().copied().unwrap_or("");
        let label = p.get(1).copied().unwrap_or("");
        if key.is_empty() || omit.contains(&key) {
            continue;
        }
        let mut value = field_text(fields, key);
        if value.is_empty() {
            value = field_text(fields, &format!("spec_{key}"));
        }
        if !value.is_empty() {
            out.push(SpecRow { label: if label.is_empty() { key } else { label }.to_string(), value: value.to_string(), sub: String::new() });
        }
    }
    out
}

// ---- Gallery order (`product-gallery-order.ts`) ----

fn variant_image_urls(v: Option<&PlainVariant>) -> Vec<String> {
    match v {
        None => vec![],
        Some(v) if !v.image_urls.is_empty() => v.image_urls.clone(),
        Some(v) => v.image_url.iter().cloned().collect(),
    }
}

/// `galleryForVariant`, as indexes into the product's images.
fn gallery_for_variant(images: &[PlainImage], v: Option<&PlainVariant>) -> Vec<usize> {
    let all: Vec<usize> = (0..images.len()).collect();
    let urls = variant_image_urls(v);
    if urls.len() < 2 {
        return all;
    }
    let own: Vec<usize> = urls.iter().filter_map(|u| images.iter().position(|i| &i.url == u)).collect();
    if own.is_empty() {
        return all;
    }
    let mut out = own.clone();
    out.extend(all.into_iter().filter(|i| !own.contains(i)));
    out
}

/// `slideForVariant` over a gallery order.
fn slide_for_variant(images: &[PlainImage], order: &[usize], v: Option<&PlainVariant>) -> usize {
    let urls = variant_image_urls(v);
    match urls.first() {
        Some(main) => order.iter().position(|&i| &images[i].url == main).unwrap_or(0),
        None => 0,
    }
}

// ---- Context ----

struct Ctx<'a> {
    input: &'a Input,
    page_url: String,
}

impl Ctx<'_> {
    /// `useFormatPaise` without a variant.
    fn money(&self, paise: i64) -> String {
        self.money_of(paise, None)
    }
    /// `useFormatPaise`: in the market's currency (one unit of `variant`), else the store's.
    fn money_of(&self, paise: i64, variant: Option<&str>) -> String {
        match &self.input.pricing {
            Some(p) => format_presentment(paise, p, variant.and_then(|v| uuid::Uuid::parse_str(v).ok())),
            None => store_money(paise, self.input.money_format.as_deref()),
        }
    }
    fn s(&self) -> &Settings {
        &self.input.settings
    }
}

/// `variantOnPreorder`: pre-order on, the variant allows it and it is out of stock.
fn on_preorder(c: &Ctx, v: Option<&PlainVariant>) -> bool {
    c.input.preorder.is_some() && v.is_none_or(|v| v.preorder && v.available <= 0)
}

/// `quantityCap`: the stock, or on a pre-order with a limit the stock plus the room left.
fn quantity_cap(v: Option<&PlainVariant>, preorder: bool) -> Option<i64> {
    let v = v?;
    if preorder {
        return v.preorder_room.map(|room| (v.available + room).max(1));
    }
    (v.available > 0 && v.available < 999).then_some(v.available)
}

fn default_variant(p: &PlainProduct) -> Option<usize> {
    p.variants.iter().position(|v| v.purchasable).or(if p.variants.is_empty() { None } else { Some(0) })
}

// ---- Breadcrumbs ----

fn breadcrumbs(p: &PlainProduct) -> String {
    let mut trail: Vec<(String, Option<String>)> = vec![(HOME.into(), Some("/".into()))];
    if let Some(c) = &p.collection {
        trail.push((c.title.clone(), Some(c.url.clone())));
    } else if let Some(t) = p.product_type.as_ref().filter(|t| !t.is_empty()) {
        trail.push((t.clone(), None));
    }
    trail.push((p.title.clone(), None));
    let n = trail.len();
    let items: String = trail
        .iter()
        .enumerate()
        .map(|(i, (label, href))| {
            let last = i == n - 1;
            let sep = if i > 0 { "<span class=\"breadcrumbs__separator\" aria-hidden=\"true\"></span>" } else { "" };
            let inner = match href {
                Some(h) if !last => format!("<a href=\"{}\" class=\"breadcrumbs__link\">{}</a>", esc(h), esc(label)),
                _ => format!(
                    "<span class=\"breadcrumbs__current\"{}>{}</span>",
                    if last { " aria-current=\"page\"" } else { "" },
                    esc(label)
                ),
            };
            format!("<li class=\"breadcrumbs__item\">{sep}{inner}</li>")
        })
        .collect();
    format!("<nav class=\"breadcrumbs\" aria-label=\"{}\"><ol class=\"breadcrumbs__list\">{items}</ol></nav>", esc(BREADCRUMB))
}

// ---- Pictures ----

fn widths_of(img: &PlainImage) -> Vec<(f64, &super::ImageCopy)> {
    let mut out: Vec<(f64, &super::ImageCopy)> = img
        .variants
        .iter()
        .flatten()
        .filter_map(|(k, v)| {
            let w: f64 = if js_trim(k).is_empty() { 0.0 } else { js_trim(k).parse().ok()? };
            w.is_finite().then_some((w, v))
        })
        .collect();
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
    out
}

fn num(w: f64) -> String {
    crate::liquid::value::num_to_string(w)
}

fn src_set(img: &PlainImage, avif: bool, original: Option<(&str, i64)>) -> String {
    let mut entries: Vec<String> = widths_of(img)
        .into_iter()
        .map(|(w, e)| format!("{} {}w", if avif { &e.avif } else { &e.webp }, num(w)))
        .collect();
    if let Some((url, width)) = original {
        entries.push(format!("{url} {width}w"));
    }
    entries.join(", ")
}

struct PictureOpts<'a> {
    alt: &'a str,
    class_name: Option<&'a str>,
    style: Option<String>,
    width: u32,
    height: u32,
    fill: bool,
    eager: bool,
    high: bool,
    sizes: &'a str,
}

fn picture(img: &PlainImage, o: PictureOpts) -> String {
    let widths = widths_of(img);
    let has = img.variants.as_ref().is_some_and(|v| !v.is_empty());
    let widest = widths.last();
    let original = match img.width {
        Some(w) if has && w != 0 && (w as f64) > widest.map(|x| x.0).unwrap_or(0.0) => Some((img.url.as_str(), w)),
        _ => None,
    };
    let fallback_webp = widest.map(|x| x.1.webp.as_str());
    let src = if !has || original.is_some() { img.url.as_str() } else { fallback_webp.unwrap_or(&img.url) };
    let tag = format!(
        "<img{}{} src=\"{}\" alt=\"{}\" width=\"{}\" height=\"{}\" loading=\"{}\"{} sizes=\"{}\"/>",
        o.class_name.map(|c| format!(" class=\"{}\"", esc(c))).unwrap_or_default(),
        o.style.as_ref().map(|s| format!(" style=\"{}\"", esc(s))).unwrap_or_default(),
        esc(src),
        esc(o.alt),
        o.width,
        o.height,
        if o.eager { "eager" } else { "lazy" },
        if o.high { " fetchpriority=\"high\"" } else { "" },
        esc(o.sizes)
    );
    if !has {
        return tag;
    }
    format!(
        "<picture{}><source type=\"image/avif\" srcset=\"{}\" sizes=\"{}\"/><source type=\"image/webp\" srcset=\"{}\" sizes=\"{}\"/>{tag}</picture>",
        if o.fill { " style=\"display:contents\"" } else { "" },
        esc(&src_set(img, true, original)),
        esc(o.sizes),
        esc(&src_set(img, false, original)),
        esc(o.sizes)
    )
}

// ---- Gallery ----

const STAGE_SIZES: &str = "(min-width: 990px) 50vw, 100vw";
const LIGHTBOX_SIZES: &str = "(min-width: 990px) 100vw, 200vw";

/// `ProductImagePlaceholder`.
const PLACEHOLDER: &str = "<svg viewBox=\"0 0 48 48\" fill=\"none\" aria-hidden=\"true\" class=\"product-image-placeholder\"><path d=\"M10 16h28l-2.2 22.4A3 3 0 0 1 32.8 41H15.2a3 3 0 0 1-3-2.6L10 16Z\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linejoin=\"round\"></path><path d=\"M18 20v-6a6 6 0 0 1 12 0v6\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\"></path></svg>";

fn thumb_src(img: &PlainImage) -> &str {
    img.variants.as_ref().and_then(|v| v.get("320")).map(|e| e.webp.as_str()).unwrap_or(&img.url)
}

/// `videoSrc`: the smaller copy once the worker made it.
fn video_src(img: &PlainImage) -> &str {
    img.compact_url.as_deref().filter(|u| !u.is_empty()).unwrap_or(&img.url)
}

fn alt_of<'a>(img: &'a PlainImage, title: &'a str) -> &'a str {
    img.alt.as_deref().filter(|a| !a.is_empty()).unwrap_or(title)
}

fn gallery(images: &[&PlainImage], title: &str, slide: usize) -> String {
    if images.is_empty() {
        return format!("<div class=\"product-gallery product-gallery--placeholder\"><div class=\"product-gallery__main\">{PLACEHOLDER}</div></div>");
    }
    let many = images.len() > 1;
    let mut slides = String::new();
    for (i, img) in images.iter().enumerate() {
        let on = i == slide;
        // A video plays in place (no zoom); React writes its boolean attributes as `=""`.
        if img.is_video() {
            slides.push_str(&format!(
                "<div class=\"product-gallery__slide{}\" aria-hidden=\"{}\"><video src=\"{}\" controls=\"\" muted=\"\" playsInline=\"\" preload=\"{}\" aria-label=\"{}\"></video></div>",
                if on { " is-active" } else { "" },
                if on { "false" } else { "true" },
                esc(video_src(img)),
                if i == 0 { "metadata" } else { "none" },
                esc(alt_of(img, title))
            ));
            continue;
        }
        let pic = picture(
            img,
            PictureOpts {
                alt: alt_of(img, title),
                class_name: None,
                style: img.width.filter(|w| *w != 0).map(|w| format!("--photo-width:{w}px")),
                width: 1200,
                height: 1200,
                fill: true,
                eager: on,
                high: on,
                sizes: STAGE_SIZES,
            },
        );
        slides.push_str(&format!(
            "<div class=\"product-gallery__slide{}\" aria-hidden=\"{}\"><button type=\"button\" class=\"product-gallery__zoom\" aria-label=\"{}\" tabindex=\"{}\" data-wc-zoom=\"{i}\">{pic}</button></div>",
            if on { " is-active" } else { "" },
            if on { "false" } else { "true" },
            esc(G_ZOOM),
            if on { "0" } else { "-1" }
        ));
    }
    let nav = if many {
        format!(
            "<button type=\"button\" class=\"product-gallery__nav product-gallery__nav--prev\" aria-label=\"{}\" data-wc-step=\"-1\">{}</button><button type=\"button\" class=\"product-gallery__nav product-gallery__nav--next\" aria-label=\"{}\" data-wc-step=\"1\">{}</button>",
            esc(G_PREVIOUS),
            icon("arrow", 18),
            esc(G_NEXT),
            icon("arrow", 18)
        )
    } else {
        String::new()
    };
    let thumbs = if many {
        let t: String = images
            .iter()
            .enumerate()
            .map(|(i, img)| {
                let inner = if img.is_video() {
                    format!("<video src=\"{}\" muted=\"\" playsInline=\"\" preload=\"metadata\"></video>", esc(video_src(img)))
                } else {
                    format!("<img src=\"{}\" alt=\"\" width=\"80\" height=\"80\" loading=\"lazy\"/>", esc(thumb_src(img)))
                };
                format!(
                    "<button type=\"button\" class=\"product-gallery__thumb{}\" aria-label=\"{}\" aria-current=\"{}\" data-wc-slide=\"{i}\">{inner}</button>",
                    if i == slide { " is-active" } else { "" },
                    esc(&view_media(i + 1)),
                    if i == slide { "true" } else { "false" },
                )
            })
            .collect();
        format!("<div class=\"product-gallery__rail\"><div class=\"product-gallery__thumbs\">{t}</div></div>")
    } else {
        String::new()
    };
    let dots = if many {
        let d: String = (0..images.len())
            .map(|i| {
                format!(
                    "<button type=\"button\" class=\"product-gallery__dot{}\" aria-label=\"{}\" data-wc-slide=\"{i}\"></button>",
                    if i == slide { " is-active" } else { "" },
                    esc(&view_media(i + 1))
                )
            })
            .collect();
        format!("<div class=\"product-gallery__dots\">{d}</div>")
    } else {
        String::new()
    };
    // The lightbox steps through the pictures only (videos already play in place).
    let pictures: Vec<&&PlainImage> = images.iter().filter(|i| !i.is_video()).collect();
    let lightbox_nav = |prev: bool| {
        if pictures.len() < 2 {
            return String::new();
        }
        let dir = if prev { "prev" } else { "next" };
        format!(
            "<button type=\"button\" class=\"product-gallery__lightbox-nav product-gallery__lightbox-nav--{dir}\" aria-label=\"{}\" data-wc-lightbox-step=\"{}\">{}</button>",
            esc(if prev { G_PREVIOUS } else { G_NEXT }),
            if prev { "-1" } else { "1" },
            icon("arrow", 20)
        )
    };
    let stage: String = pictures
        .iter()
        .map(|img| {
            picture(
                img,
                PictureOpts {
                    alt: alt_of(img, title),
                    class_name: Some("product-gallery__lightbox-image"),
                    style: None,
                    width: 1600,
                    height: 1600,
                    fill: false,
                    eager: false,
                    high: false,
                    sizes: LIGHTBOX_SIZES,
                },
            )
        })
        .collect();
    let lightbox = format!(
        "<dialog class=\"product-gallery__lightbox\" aria-label=\"{}\"><button type=\"button\" class=\"product-gallery__lightbox-close\" aria-label=\"{}\" data-wc-lightbox-close>{}</button>{}<div class=\"product-gallery__lightbox-stage\">{stage}</div>{}</dialog>",
        esc(G_LIGHTBOX),
        esc(CLOSE),
        icon("close", 16),
        lightbox_nav(true),
        lightbox_nav(false)
    );
    format!("<div class=\"product-gallery\"><div class=\"product-gallery__stage\"><div class=\"product-gallery__main\" data-direction=\"forward\">{slides}</div>{nav}</div>{thumbs}{dots}{lightbox}</div>")
}

// ---- Title block ----

fn rating(value: f64, count: i64, invite: bool) -> String {
    if value <= 0.0 && !invite {
        return String::new();
    }
    let star = icon("star", 16);
    if value <= 0.0 {
        return format!(
            "<a class=\"product-info__rating product-info__rating--invite\" href=\"#reviews\"><span class=\"product-info__rating-empty\" aria-hidden=\"true\">{}</span><span class=\"product-info__rating-invite\">{}</span></a>",
            star.repeat(5),
            esc(RATING_INVITE)
        );
    }
    let filled = js_round(value);
    let stars: String = (1..=5)
        .map(|n| format!("<span{}>{star}</span>", if n as f64 > filled { " class=\"product-info__rating-star--empty\"" } else { "" }))
        .collect();
    let fixed = js_to_fixed(value, 1);
    format!(
        "<div class=\"product-info__rating\"><span class=\"product-info__rating-stars\" role=\"img\" aria-label=\"{}\">{stars}</span><span class=\"product-info__rating-value\">{fixed}</span>{}</div>",
        esc(&format!("Rated {fixed} out of 5")),
        if count > 0 { format!("<span>{}</span>", esc(&format!("({count})"))) } else { String::new() }
    )
}

// ---- Market prices (@commerce/money presentment.ts) ----

type Pricing = crate::pages::data::pricing::MarketPricing;

fn rupee_pricing(p: &Pricing) -> bool {
    p.currency == "INR" && p.rate == 1.0 && p.adjustment_bp == 0.0
}

/// `formatMoney(minor, currency)`, rupees for a currency it does not know.
pub(super) fn format_currency(minor: i64, currency: &str) -> String {
    let style = currency_style(currency).or_else(|| currency_style("INR")).expect("INR style");
    format_money(minor as f64, style)
}

/// Whether the writer can word this market's money as Node does.
pub fn market_money_known(p: &Pricing) -> bool {
    !crate::pages::data::pricing::is_currency(&p.currency) || crate::liquid::filters::shopify_money::currency_style(&p.currency).is_some()
}

/// `formatPresentment`.
pub(crate) fn format_presentment(paise: i64, p: &Pricing, variant: Option<uuid::Uuid>) -> String {
    use crate::pages::data::pricing::{is_currency, presentment_minor};
    if !is_currency(&p.currency) {
        return format_currency(paise, "INR");
    }
    let fixed = variant.is_some_and(|v| p.fixed_minor.contains_key(&v));
    if rupee_pricing(p) && !fixed {
        return format_currency(paise, "INR");
    }
    format_currency(presentment_minor(paise, p, variant), &p.currency)
}

/// `formatMarketMinor`.
pub(crate) fn format_market_minor(minor: i64, p: &Pricing) -> String {
    let known = crate::pages::data::pricing::is_currency(&p.currency);
    format_currency(minor, if known { &p.currency } else { "INR" })
}

/// `presentmentCompareAtMinor`.
pub(crate) fn compare_at_minor(mrp: Option<i64>, price: i64, p: &Pricing, variant: Option<uuid::Uuid>) -> Option<i64> {
    use crate::pages::data::pricing::presentment_minor;
    let shown = presentment_minor(price, p, variant);
    let compare = match variant.filter(|v| p.fixed_minor.contains_key(v)) {
        Some(v) => p.compare_at_fixed_minor.get(&v).copied(),
        None if p.hide_compare_at || mrp.is_none_or(|m| m <= price) => None,
        None => mrp.map(|m| presentment_minor(m, p, None)),
    };
    compare.filter(|c| *c > shown)
}

fn price(c: &Ctx, v: &PlainVariant) -> String {
    let Some(p) = v.price_paise else {
        return format!("<div class=\"price\"><span class=\"price__current\">{}</span></div>", esc(COMING_SOON));
    };
    let current = format!("<span class=\"price__current\">{}</span>", esc(&c.money_of(p, Some(&v.id))));
    // In a market the catalog decides the compare-at price; the saving is the gap of the two
    // prices as shown.
    if let Some(pr) = &c.input.pricing {
        let id = uuid::Uuid::parse_str(&v.id).ok();
        let Some(compare) = compare_at_minor(v.mrp_paise, p, pr, id) else {
            return format!("<div class=\"price\">{current}</div>");
        };
        let shown = crate::pages::data::pricing::presentment_minor(p, pr, id);
        let save = if c.s().show_saving {
            format!("<span class=\"price__save\">{}</span>", esc(&format!("Save {}", format_market_minor(compare - shown, pr))))
        } else {
            String::new()
        };
        let pct = js_round((1.0 - shown as f64 / compare as f64) * 100.0);
        return format!(
            "<div class=\"price price--on-sale\">{current}<span class=\"price__compare\"><s>{}</s></span>{save}<span class=\"badge badge--sale price__badge\">{}</span></div>",
            esc(&format_market_minor(compare, pr)),
            esc(&format!("−{}%", num(pct)))
        );
    }
    let mrp = match v.mrp_paise {
        Some(m) if m > p => m,
        _ => return format!("<div class=\"price\">{current}</div>"),
    };
    let save = if c.s().show_saving {
        format!("<span class=\"price__save\">{}</span>", esc(&format!("Save {}", c.money(mrp - p))))
    } else {
        String::new()
    };
    let pct = js_round((1.0 - p as f64 / mrp as f64) * 100.0);
    format!(
        "<div class=\"price price--on-sale\">{current}<span class=\"price__compare\"><s>{}</s></span>{save}<span class=\"badge badge--sale price__badge\">{}</span></div>",
        esc(&c.money(mrp)),
        esc(&format!("−{}%", num(pct)))
    )
}

// ---- UPI offer ----

fn round_half_up(n: f64) -> f64 {
    let r = n.signum() * js_round(n.abs());
    if r == 0.0 || r.is_nan() {
        0.0
    } else {
        r
    }
}

/// `upiPricePaise`: what checkout charges after the store's UPI discount.
pub fn upi_price_paise(price: i64, d: &UpiDiscount) -> i64 {
    let p = price as f64;
    let off = if d.kind == "fixed" {
        d.value
    } else if d.value < 0.0 {
        round_half_up(p * d.value / 10_000.0 / 100.0) * 100.0
    } else {
        round_half_up(p * d.value / 10_000.0)
    };
    (p + off).max(0.0) as i64
}

fn payment_signals(c: &Ctx, price: i64) -> String {
    let s = c.s();
    let store_discount = c.input.upi_discount.as_ref().filter(|d| d.value < 0.0);
    if store_discount.is_none() && s.upi_percent > 0.0 {
        return String::new();
    }
    let upi = if s.show_upi_price { store_discount.map(|d| upi_price_paise(price, d)) } else { None };
    let inline = matches!(upi, Some(u) if price > 0 && u < price);
    let support = if s.offer_support_label.is_empty() { None } else { safe_href(&s.offer_support_url) };
    let has_panel = has_copy(&s.offer_body) || support.is_some();
    let shown = if inline {
        format!("<span class=\"offer-note__price\">{}</span> {}", esc(&c.money(upi.unwrap_or(price))), esc(UPI_PRICE))
    } else {
        esc(&s.payment_note)
    };
    let icon_html = format!("<span class=\"offer-note__icon\">{}</span>", icon("payment", 18));
    let inner = if has_panel {
        let heading_label = if s.offer_heading.is_empty() { OFFER_HOW } else { &s.offer_heading };
        let heading = if s.offer_heading.is_empty() { &s.payment_note } else { &s.offer_heading };
        format!(
            "<button type=\"button\" class=\"offer-note__button\" aria-haspopup=\"dialog\" data-wc-dialog-open>{icon_html}<span class=\"offer-note__text\">{shown}</span><span class=\"offer-note__more\">{}</span></button><dialog class=\"offer-modal\" aria-label=\"{}\"><div class=\"offer-modal__panel\"><div class=\"offer-modal__head\"><h2 class=\"offer-modal__heading\">{}</h2><button type=\"button\" class=\"offer-modal__close\" aria-label=\"{}\" data-wc-dialog-close>{}</button></div><div class=\"offer-modal__body\">{}{}</div></div></dialog>",
            esc(OFFER_HOW),
            esc(heading_label),
            esc(heading),
            esc(CLOSE),
            icon("close", 20),
            if s.offer_body.is_empty() { String::new() } else { format!("<div class=\"offer-modal__steps rte\">{}</div>", s.offer_body) },
            support
                .as_ref()
                .map(|u| format!(
                    "<a class=\"offer-modal__support\" href=\"{}\" target=\"_blank\" rel=\"noopener\">{}{}</a>",
                    esc(u),
                    esc(&s.offer_support_label),
                    icon("arrow", 14)
                ))
                .unwrap_or_default()
        )
    } else {
        format!("<p class=\"offer-note__static\">{icon_html}<span class=\"offer-note__text\">{shown}</span></p>")
    };
    format!("<div class=\"payment-signals\"><div class=\"offer-note{}\">{inner}</div></div>", if inline { " offer-note--inline" } else { "" })
}

// ---- Variant picker ----

fn value_unavailable(p: &PlainProduct, o: &super::PlainOption, selected: &[String], value_id: &str) -> bool {
    let others: Vec<&String> = selected.iter().filter(|id| !o.values.iter().any(|v| &v.id == *id)).collect();
    !p.variants.iter().any(|v| {
        v.purchasable && v.option_value_ids.iter().any(|x| x == value_id) && others.iter().all(|id| v.option_value_ids.contains(id))
    })
}

fn swatch_images(p: &PlainProduct, o: &super::PlainOption) -> Option<Vec<(String, String)>> {
    let mut images: Vec<(String, String)> = Vec::new();
    for val in &o.values {
        let url = p
            .variants
            .iter()
            .find(|v| v.option_value_ids.contains(&val.id) && v.image_url.as_deref().is_some_and(|u| !u.is_empty()))
            .and_then(|v| v.image_url.clone())?;
        // A Map keeps one entry per value id.
        if let Some(e) = images.iter_mut().find(|(id, _)| id == &val.id) {
            e.1 = url;
        } else {
            images.push((val.id.clone(), url));
        }
    }
    let mut distinct: Vec<&String> = images.iter().map(|(_, u)| u).collect();
    distinct.sort();
    distinct.dedup();
    (distinct.len() == images.len() && !images.is_empty()).then_some(images)
}

fn swatch_file(p: &PlainProduct, url: &str) -> String {
    let Some(img) = p.images.iter().find(|i| i.url == url) else { return url.to_string() };
    if img.variants.is_none() {
        return url.to_string();
    }
    widths_of(img).first().map(|(_, e)| e.webp.clone()).filter(|w| !w.is_empty()).unwrap_or_else(|| url.to_string())
}

fn picker(p: &PlainProduct, v: Option<&PlainVariant>) -> String {
    if p.options.is_empty() || p.variants.len() < 2 {
        return String::new();
    }
    let selected: Vec<String> = v.map(|v| v.option_value_ids.clone()).unwrap_or_default();
    let mut sets = String::new();
    for o in &p.options {
        let swatches = swatch_images(p, o);
        let mut values = String::new();
        for val in &o.values {
            let unavailable = value_unavailable(p, o, &selected, &val.id);
            let input_id = format!("variant-{}-{}", o.id, val.id);
            let image = swatches.as_ref().and_then(|s| s.iter().find(|(id, _)| id == &val.id).map(|(_, u)| u.clone()));
            let body = match &image {
                Some(img) => format!(
                    "<span class=\"variant-picker__swatch-circle\" style=\"background-image:url({})\" aria-hidden=\"true\"></span><span class=\"visually-hidden\">{}</span>",
                    esc(&serde_json::to_string(&swatch_file(p, img)).unwrap_or_default()),
                    esc(&val.value)
                ),
                None => format!("<span>{}</span>", esc(&val.value)),
            };
            values.push_str(&format!(
                "<input type=\"radio\" id=\"{}\" class=\"visually-hidden variant-picker__radio\" name=\"{}\" value=\"{}\"{}/><label for=\"{}\" class=\"variant-picker__pill{}{}\">{body}{}</label>",
                esc(&input_id),
                esc(&o.id),
                esc(&val.id),
                if selected.contains(&val.id) { " checked=\"\"" } else { "" },
                esc(&input_id),
                if image.is_some() { " variant-picker__swatch" } else { "" },
                if unavailable { " is-unavailable" } else { "" },
                if unavailable { format!("<span class=\"visually-hidden\"> — {}</span>", esc(SOLD_OUT)) } else { String::new() }
            ));
        }
        let current = o.values.iter().find(|x| selected.contains(&x.id)).map(|x| esc(&x.value)).unwrap_or_default();
        sets.push_str(&format!(
            "<fieldset class=\"variant-picker__option\"><legend class=\"variant-picker__option-header\"><span class=\"variant-picker__option-name\">{}</span><span class=\"variant-picker__option-value\">{current}</span></legend><div class=\"variant-picker__values{}\">{values}</div></fieldset>",
            esc(&o.name),
            if swatches.is_some() { " variant-picker__values--swatch" } else { "" }
        ));
    }
    format!("<div class=\"variant-picker\">{sets}</div>")
}

// ---- Stock bar ----

fn stock_bar(v: &PlainVariant, threshold: f64) -> String {
    if !v.purchasable || v.available <= 0 {
        return String::new();
    }
    let limit = threshold.max(1.0);
    let available = v.available as f64;
    if available > limit {
        return format!(
            "<p class=\"stock-status\"><span class=\"status-chip status-chip--in\"><span class=\"status-chip__dot\" aria-hidden=\"true\"></span>{}</span></p>",
            esc(IN_STOCK)
        );
    }
    let pct = ((available * 100.0) / limit).floor().clamp(6.0, 100.0);
    let template = if available <= URGENT_UNITS.min(limit) { STOCK_LEFT } else { STOCK_COUNT };
    let (before, after) = template.split_once("{count}").unwrap_or((template, ""));
    format!(
        "<div class=\"stock-bar{}\"><p class=\"stock-bar__label text-small\" role=\"status\">{}<span class=\"stock-bar__count\">{}</span>{}</p><div class=\"stock-bar__track\" aria-hidden=\"true\"><span class=\"stock-bar__fill\" style=\"--stock-pct:{}%\"></span></div></div>",
        if pct <= 25.0 { " is-critical" } else { "" },
        esc(before),
        v.available,
        esc(after),
        num(pct)
    )
}

// ---- Buy buttons ----

fn buy_buttons(c: &Ctx, p: &PlainProduct, v: Option<&PlainVariant>, stock_bar_shown: bool) -> String {
    let s = c.s();
    let solid = s.add_to_cart_style == "solid";
    let unpriced = v.is_some_and(|v| v.price_paise.is_none());
    let purchasable = v.is_some_and(|v| v.purchasable);
    let launch = c.input.launch.as_ref();
    let launching = launch.is_some();
    let pre = if on_preorder(c, v) { c.input.preorder.as_ref() } else { None };
    // The shopper's market sells from a catalog that leaves this product out.
    let not_sold_here = c.input.not_sold_here;
    let launch_label = launch.map(|l| format!("Launching in {}", l.countdown));
    let buy_label = if not_sold_here {
        NOT_SOLD_HERE
    } else if let Some(l) = launch_label.as_deref() {
        l
    } else if unpriced {
        PRICE_COMING_SOON
    } else if !purchasable {
        SOLD_OUT
    } else if let Some(pre) = pre {
        pre.button_label.as_str()
    } else {
        ADD_TO_CART
    };
    let sold_out = !not_sold_here && v.is_some() && !purchasable && pre.is_none() && !launching && !unpriced;
    let all_sold_out = sold_out && p.variants.iter().all(|x| !x.purchasable);
    let avail_n = v.map(|v| v.available).unwrap_or(0);
    // The store's pre-order note says it all under the button; "Available for pre-order" stands
    // in only when there is none.
    let note = pre.filter(|_| !launching).and_then(|pre| pre.note.as_deref());
    let availability = match v {
        _ if pre.is_some() => if note.is_some() { String::new() } else { AVAILABLE_PREORDER.to_string() },
        None => String::new(),
        Some(v) if v.available <= 0 => String::new(),
        Some(_) if stock_bar_shown => String::new(),
        Some(v) if v.available > 5 => IN_STOCK_SHIPS.to_string(),
        Some(v) => format!("Only {} left", v.available),
    };
    let low_stock = pre.is_none() && !stock_bar_shown && avail_n > 0 && avail_n <= 5;
    let sellable = purchasable && !launching && !unpriced;
    // A pre-order gets the quantity but not Buy it now.
    let buyable = sellable && pre.is_none();
    let updates = if pre.is_some() && s.show_preorder_link { safe_href(&s.preorder_link_url) } else { None };
    // A pre-order campaign's colours: the React box's Tailwind classes and CSS variables.
    let colours = pre.and_then(|p| p.colours.clone()).unwrap_or_default();
    let join = |parts: [Option<String>; 2], sep: &str| parts.into_iter().flatten().collect::<Vec<_>>().join(sep);
    let class_attr = |parts: [Option<String>; 2]| {
        let j = join(parts, " ");
        if j.is_empty() { j } else { format!(" {j}") }
    };
    let style_attr = |parts: [Option<String>; 2]| {
        let j = join(parts, ";");
        if j.is_empty() { j } else { format!(" style=\"{}\"", esc(&j)) }
    };
    let button_class = class_attr([
        colours.button_background.as_ref().map(|_| "bg-(--preorder-button-bg) border-(--preorder-button-bg)".to_string()),
        colours.button_text.as_ref().map(|_| "text-(--preorder-button-text)".to_string()),
    ]);
    let button_style = style_attr([
        colours.button_background.as_ref().map(|c| format!("--preorder-button-bg:{c}")),
        colours.button_text.as_ref().map(|c| format!("--preorder-button-text:{c}")),
    ]);
    let badge_class = class_attr([
        colours.badge_background.as_ref().map(|_| "bg-(--preorder-badge-bg)".to_string()),
        colours.badge_text.as_ref().map(|_| "text-(--preorder-badge-text)".to_string()),
    ]);
    let badge_style = style_attr([
        colours.badge_background.as_ref().map(|c| format!("--preorder-badge-bg:{c}")),
        colours.badge_text.as_ref().map(|c| format!("--preorder-badge-text:{c}")),
    ]);
    let body = if not_sold_here {
        format!(
            "<div class=\"product-notify\" data-buy-buttons=\"true\"><div class=\"product-notify__head\"><p class=\"product-notify__heading h4\">{}</p><p class=\"product-notify__text text-body\">{}</p></div></div>",
            esc(NOT_SOLD_HERE_HEADING),
            esc(NOT_SOLD_HERE_TEXT)
        )
    } else if sold_out {
        format!(
            "<div class=\"product-notify product-notify--sold-out\" data-buy-buttons=\"true\"><div class=\"product-notify__head\"><span class=\"status-chip status-chip--out\"><span class=\"status-chip__dot\" aria-hidden=\"true\"></span>{}</span><p class=\"product-notify__heading h4\">{}</p><p class=\"product-notify__text text-body\">{}</p></div></div>",
            esc(SOLD_OUT),
            esc(SOLD_OUT_HEADING),
            esc(if all_sold_out { SOLD_OUT_ALL } else { SOLD_OUT_ONE })
        )
    } else {
        let max = quantity_cap(v, pre.is_some());
        let quantity = if sellable {
            format!(
                "<div class=\"quantity-input buy-buttons__quantity wc-stepper\" data-wc-quantity><button type=\"button\" class=\"quantity-input__button\" aria-label=\"{}\" disabled=\"\" data-wc-step-qty=\"-1\">{}</button><input class=\"quantity-input__field\" type=\"number\" inputmode=\"numeric\" aria-label=\"{}\" min=\"1\"{} value=\"1\"/><button type=\"button\" class=\"quantity-input__button\" aria-label=\"{}\"{} data-wc-step-qty=\"1\">{}</button></div>",
                esc(QTY_DECREASE),
                icon("minus", 16),
                esc(QTY_LABEL),
                max.map(|m| format!(" max=\"{m}\"")).unwrap_or_default(),
                esc(QTY_INCREASE),
                if max.is_some_and(|m| 1 >= m) { " disabled=\"\"" } else { "" },
                icon("plus", 16)
            )
        } else {
            String::new()
        };
        let disabled = !purchasable || unpriced || launching;
        format!(
            "<div class=\"buy-buttons\" data-buy-buttons=\"true\"><div class=\"buy-buttons__row\">{quantity}<button type=\"button\" class=\"btn {} buy-buttons__submit{}{button_class}\"{button_style}{} data-wc-add>{}<span class=\"btn__label\">{}</span></button></div>{}</div>",
            if buyable && !solid { "btn--secondary" } else { "btn--primary" },
            if pre.is_some() { " buy-buttons__submit--preorder" } else { "" },
            if disabled { " disabled=\"\"" } else { "" },
            if solid { icon("cart", 18) } else { String::new() },
            esc(buy_label),
            if buyable {
                format!(
                    "<button type=\"button\" class=\"btn {} buy-buttons__buy-now\" data-wc-buy-now><span class=\"btn__label\">{}</span></button>",
                    if solid { "btn--secondary" } else { "btn--primary" },
                    esc(BUY_NOW)
                )
            } else {
                String::new()
            }
        )
    };
    // A drop not out yet: when it launches above the button (the countdown is on the button).
    let launch_line = match launch {
        Some(l) => format!("<p class=\"product-info__launch text-small product-info__launch--animate\" aria-live=\"polite\">Launches<!-- --> <!-- -->{}</p>", esc(&l.when)),
        None => String::new(),
    };
    // The pre-order's ship date and deposit above the buttons, its note and updates link below.
    let mut terms = String::new();
    if let Some(pre) = pre {
        if let Some(t) = pre.badge_text.as_deref() {
            terms.push_str(&format!("<span class=\"status-chip product-info__preorder-badge{badge_class}\"{badge_style}>{}</span>", esc(t)));
        }
        if let Some(p) = pre.price_paise {
            terms.push_str(&format!("<p class=\"product-info__preorder-price text-small\">{}</p>", esc(&format!("Pre-order price {}", c.money(p)))));
        }
        if let Some(d) = pre.ship_date.as_deref() {
            terms.push_str(&format!("<p class=\"product-info__preorder-ship text-small\">{}<!-- --> <!-- -->{}</p>", esc(EXPECTED_TO_SHIP), esc(d)));
        }
        if let Some(d) = &pre.deposit {
            terms.push_str(&format!(
                "<p class=\"product-info__preorder-deposit text-small\">{}</p>",
                esc(&format!("Pay {} now, {} later", c.money(d.pay_now_paise), c.money(d.pay_later_paise)))
            ));
            if let Some(days) = pre.non_refundable_days.filter(|d| *d != 0) {
                terms.push_str(&format!(
                    "<p class=\"product-info__preorder-deposit text-small\">{}</p>",
                    esc(&format!("The deposit is non-refundable if the balance is not paid within {days} days of our request."))
                ));
            }
        }
    }
    let note_html = note.map(|n| format!("<p class=\"product-info__preorder-note text-small\">{}</p>", esc(n))).unwrap_or_default();
    let avail = if !launching && v.is_some() && !availability.is_empty() {
        format!(
            "<p class=\"buy-buttons__availability text-small{}\">{}</p>",
            if low_stock { " buy-buttons__availability--low" } else { "" },
            esc(&availability)
        )
    } else {
        String::new()
    };
    let link = updates
        .map(|h| format!("<a href=\"{}\" class=\"product-info__preorder-link text-small\">{}{}</a>", esc(&h), esc(PREORDER_UPDATES), icon("arrow", 14)))
        .unwrap_or_default();
    format!("<div class=\"product-info__buy\">{launch_line}{terms}{body}{note_html}{avail}{link}</div>")
}

// ---- Under the buttons ----

/// `deliveryEstimateContent.heading`.
pub const DELIVERY_HEADING: &str = "Check delivery";

/// `deliveryEstimateHtml`: the PIN code check before a check (`DeliveryEstimateWidget`'s form).
pub fn delivery_estimate_html(heading: &str) -> String {
    format!(
        "<div class=\"delivery-estimate\"><p class=\"delivery-estimate__heading text-caption\">{}</p><form class=\"delivery-estimate__form\"><input class=\"field__input\" inputMode=\"numeric\" autoComplete=\"postal-code\" placeholder=\"Enter PIN code\" aria-label=\"Enter PIN code\" value=\"\"/><button type=\"submit\" class=\"btn btn--secondary btn--small\" disabled=\"\">Check</button></form></div>",
        esc(heading)
    )
}

fn note_line(icon_name: &str, text: &str, class_name: Option<&str>) -> String {
    if !has_copy(text) {
        return String::new();
    }
    format!(
        "<div class=\"delivery-estimate{}\"><span class=\"delivery-estimate__icon\">{}</span><div class=\"delivery-estimate__text\">{}</div></div>",
        class_name.map(|c| format!(" {c}")).unwrap_or_default(),
        icon(icon_name, 20),
        esc(text)
    )
}

fn spec_grid(fields: &Fields, spec: &str) -> String {
    let cells = spec_cells(fields, spec);
    if cells.is_empty() {
        return String::new();
    }
    let inner: String = cells
        .iter()
        .map(|cell| {
            format!(
                "{}<div class=\"spec-grid__item\">{}<span class=\"spec-grid__text\"><span class=\"spec-grid__label\">{}</span><span class=\"spec-grid__value\">{}</span></span></div>",
                cell.group.as_ref().map(|g| format!("<p class=\"spec-grid__group\">{}</p>", esc(g))).unwrap_or_default(),
                if is_icon_name(&cell.icon) { format!("<span class=\"spec-grid__icon\">{}</span>", icon(&cell.icon, 20)) } else { String::new() },
                esc(&cell.label),
                esc(&cell.value)
            )
        })
        .collect();
    format!("<div class=\"spec-grid\">{inner}</div>")
}

fn dispatch_words(label: &str) -> bool {
    let l = label.to_lowercase();
    l.contains("dispatch") || l.contains("ships")
}

fn trust_badges(c: &Ctx, no_dispatch: bool, wa: Option<&str>) -> String {
    let s = c.s();
    let visible: Vec<&super::Badge> =
        s.trust_badges.iter().filter(|b| has_copy(&b.label) && !(no_dispatch && dispatch_words(&b.label))).collect();
    if visible.is_empty() && wa.is_none() {
        return String::new();
    }
    let items: String = visible
        .iter()
        .map(|b| {
            format!(
                "<div class=\"trust-badges__item\"><span class=\"trust-badges__icon\">{}</span><span class=\"trust-badges__label\">{}</span></div>",
                icon(if is_icon_name(&b.icon) { &b.icon } else { "check" }, 20),
                esc(&b.label)
            )
        })
        .collect();
    let ask = wa
        .map(|wa| {
            format!(
                "<a class=\"trust-badges__item trust-badges__item--ask\" href=\"{}\" target=\"_blank\" rel=\"noopener\"><span class=\"trust-badges__icon\">{}</span><span class=\"trust-badges__label\">{}</span>{}</a>",
                esc(wa),
                icon("whatsapp", 20),
                esc(&s.trust_whatsapp_label),
                icon("arrow", 14)
            )
        })
        .unwrap_or_default();
    format!("<div class=\"trust-badges{}\">{items}{ask}</div>", if s.trust_badges_layout == "grid" { " trust-badges--grid" } else { "" })
}

const SHEET_OMITS: [&str; 2] = ["dimensions", "weight"];

enum Body {
    Rows(Vec<SpecRow>),
    Html(String),
}

fn accordions(c: &Ctx, fields: &Fields) -> String {
    let s = c.s();
    let items: &[super::Accordion] = if s.show_accordions { &s.accordions } else { &[] };
    let panels: &[super::PolicyPanel] = if s.show_policy_panels { &c.input.policy_panels } else { &[] };
    let body_of = |a: &super::Accordion| -> Option<Body> {
        let field = if a.metafield_key.is_empty() { None } else { fields.get(&a.metafield_key) };
        if a.metafield_key == "specification" {
            if let Some(f) = field.filter(|f| f.text.contains(':')) {
                return Some(Body::Rows(spec_rows(&f.text)));
            }
            let sheet = spec_table(fields, &s.spec_rows, &SHEET_OMITS);
            if !sheet.is_empty() {
                return Some(Body::Rows(sheet));
            }
        }
        if let Some(f) = field {
            return Some(Body::Html(f.html.clone()));
        }
        has_copy(&a.body).then(|| Body::Html(a.body.clone()))
    };
    let shown: Vec<(&str, Body)> =
        items.iter().filter_map(|a| if has_copy(&a.title) { body_of(a).map(|b| (a.title.as_str(), b)) } else { None }).collect();
    let written: Vec<String> = shown.iter().map(|(t, _)| t.to_lowercase()).collect();
    let policies: Vec<&super::PolicyPanel> = panels
        .iter()
        .filter(|p| {
            let first = p.title.split(' ').next().unwrap_or("").to_lowercase();
            !written.iter().any(|t| t.contains(&first))
        })
        .collect();
    if shown.is_empty() && policies.is_empty() {
        return String::new();
    }
    let summary = |title: &str| {
        format!(
            "<summary class=\"product-accordion__summary\"><span class=\"product-accordion__title\">{}</span><span class=\"product-accordion__toggle\" aria-hidden=\"true\"></span></summary>",
            esc(title)
        )
    };
    let mut out = String::new();
    for (title, body) in &shown {
        let inner = match body {
            Body::Rows(rows) => {
                let r: String = rows
                    .iter()
                    .map(|r| {
                        format!(
                            "<div class=\"spec-table__row\">{}<dd class=\"spec-table__value\">{}{}</dd></div>",
                            if r.label.is_empty() { String::new() } else { format!("<dt class=\"spec-table__label\">{}</dt>", esc(&r.label)) },
                            esc(&r.value),
                            if r.sub.is_empty() { String::new() } else { format!("<span class=\"spec-table__note\">{}</span>", esc(&r.sub)) }
                        )
                    })
                    .collect();
                format!("<div class=\"product-accordion__body rte\"><dl class=\"spec-table__list spec-table__list--rows\">{r}</dl></div>")
            }
            Body::Html(h) if !h.is_empty() => format!("<div class=\"product-accordion__body rte\">{h}</div>"),
            Body::Html(_) => String::new(),
        };
        out.push_str(&format!("<details class=\"product-accordion\">{}{inner}</details>", summary(title)));
    }
    for p in policies {
        out.push_str(&format!(
            "<details class=\"product-accordion\">{}<div class=\"product-accordion__body rte\"><p>{}</p><p><a href=\"{}\" class=\"link\">{}</a></p></div></details>",
            summary(&p.title),
            esc(&p.text),
            esc(&p.href),
            esc(&p.link_label)
        ));
    }
    out
}

// ---- The section ----

/// Extra HTML drawn inside the box by the page's apps (`PlainSlots`).
#[derive(Default)]
pub struct Slots<'a> {
    /// Under the price, for a variant (EMI offers).
    pub under_price: Option<&'a dyn Fn(&PlainVariant) -> String>,
    /// Right above the buy buttons (Quantity breaks cards).
    pub above_buy: Option<String>,
}

fn part(name: &str, html: &str) -> String {
    format!("<div class=\"wc-part\" data-wc-part=\"{name}\">{html}</div>")
}

const PART_KEYS: [&str; 9] = ["gallery", "price", "signals", "picker", "stock", "above", "buy", "after", "trust"];

fn variant_parts(c: &Ctx, v: Option<&PlainVariant>, slots: &Slots) -> Vec<(&'static str, String)> {
    let p = &c.input.product;
    let s = c.s();
    let launching = c.input.launch.is_some();
    // A pre-order, a drop not out yet or a sold-out variant cannot be dispatched.
    let no_dispatch = on_preorder(c, v) || launching || !v.is_some_and(|v| v.purchasable);
    let stock_shown = s.show_stock_bar && !launching && v.is_some();
    let wa = whatsapp_href(&s.whatsapp_number, &s.whatsapp_message, &p.title, &c.page_url);
    let order = gallery_for_variant(&p.images, v);
    let slide = slide_for_variant(&p.images, &order, v);
    let images: Vec<&PlainImage> = order.iter().map(|&i| &p.images[i]).collect();
    let under = match (v, slots.under_price) {
        (Some(v), Some(f)) if v.price_paise.is_some() => f(v),
        _ => String::new(),
    };
    let price_part = match v {
        Some(v) => format!(
            "<div class=\"product-info__price product-info__price--large\">{}{}{}</div>",
            price(c, v),
            if s.show_tax_note { format!("<p class=\"product-info__tax-note\">{}</p>", esc(INCLUSIVE_OF_TAXES)) } else { String::new() },
            if under.is_empty() { String::new() } else { format!("<div class=\"product-info__under-price\">{under}</div>") }
        ),
        None => String::new(),
    };
    let signals = match v {
        Some(v) if s.show_payment_signals && !launching && v.purchasable && has_copy(&s.payment_note) => {
            v.price_paise.map(|pp| payment_signals(c, pp)).unwrap_or_default()
        }
        _ => String::new(),
    };
    let mut parts = vec![
        ("gallery", gallery(&images, &p.title, slide)),
        ("price", price_part),
        ("signals", signals),
        ("picker", picker(p, v)),
        ("stock", if stock_shown { v.map(|v| stock_bar(v, s.stock_threshold)).unwrap_or_default() } else { String::new() }),
        ("above", if no_dispatch || c.input.not_sold_here { String::new() } else { slots.above_buy.clone().unwrap_or_default() }),
        ("buy", buy_buttons(c, p, v, stock_shown)),
        // The dispatch line, then the PIN code delivery check (`deliveryEstimateHtml`).
        ("after", if no_dispatch { String::new() } else { format!("{}{}", if s.show_dispatch_line { note_line("delivery", &s.delivery_text, None) } else { String::new() }, if s.show_delivery_estimate { delivery_estimate_html(DELIVERY_HEADING) } else { String::new() }) }),
        ("trust", if s.show_trust_badges { trust_badges(c, no_dispatch, wa.as_deref()) } else { String::new() }),
    ];
    // With pre-order on, the title's badge and the returns line follow the variant too.
    if c.input.preorder.is_some() {
        parts.push(("title", title_html(c, v)));
        if s.show_returns_line {
            parts.push(("returns", returns_line(c, v)));
        }
    }
    parts
}

/// The title, with the Pre-order badge beside it on a pre-order.
fn title_html(c: &Ctx, v: Option<&PlainVariant>) -> String {
    let s = c.s();
    let badge = if on_preorder(c, v) && s.show_preorder_badge {
        format!("<span class=\"product-info__preorder-badge\">{}</span>", esc(PREORDER_BADGE))
    } else {
        String::new()
    };
    format!("<h1 class=\"product-info__title{}\">{}{badge}</h1>", if s.uppercase_title { " h2" } else { "" }, esc(&c.input.product.title))
}

/// The returns line, in its pre-order words on a pre-order.
fn returns_line(c: &Ctx, v: Option<&PlainVariant>) -> String {
    let s = c.s();
    note_line("shield", if on_preorder(c, v) { &s.assurance_returns_preorder } else { &s.assurance_returns }, Some("returns-line"))
}

fn get<'a>(parts: &'a [(&'static str, String)], key: &str) -> &'a str {
    parts.iter().find(|(k, _)| *k == key).map(|(_, h)| h.as_str()).unwrap_or("")
}

fn json_str(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

/// The JSON the island swaps in for each variant (`variantData`).
fn variant_data(c: &Ctx, chosen: Option<usize>, shown: &[(&'static str, String)], slots: &Slots) -> String {
    let p = &c.input.product;
    let shown_order = gallery_for_variant(&p.images, chosen.map(|i| &p.variants[i]));
    let mut list = Vec::new();
    for (n, v) in p.variants.iter().enumerate() {
        let parts = if Some(n) == chosen { vec![] } else { variant_parts(c, Some(v), slots) };
        let diff: Vec<String> = parts
            .iter()
            .filter(|(k, h)| *k != "picker" && *k != "gallery" && h.as_str() != get(shown, k))
            .map(|(k, h)| format!("{}:{}", json_str(k), json_str(h)))
            .collect();
        let order = gallery_for_variant(&p.images, Some(v));
        // `shownImages.indexOf(i)` by object: the first position of the same image.
        let g: Vec<i64> = order.iter().map(|i| shown_order.iter().position(|x| x == i).map(|x| x as i64).unwrap_or(-1)).collect();
        let moved = g.iter().enumerate().any(|(n, &x)| x != n as i64);
        let o: Vec<String> = v.option_value_ids.iter().map(|x| json_str(x)).collect();
        list.push(format!(
            "{{\"id\":{},\"o\":[{}],\"a\":{},\"s\":{},\"i\":{},{}{}\"p\":{{{}}}}}",
            json_str(&v.id),
            o.join(","),
            v.purchasable,
            slide_for_variant(&p.images, &order, Some(v)),
            !variant_image_urls(Some(v)).is_empty(),
            if moved { format!("\"g\":[{}],", g.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(",")) } else { String::new() },
            // `po`: sells on pre-order, for the theme's sticky bar label.
            if on_preorder(c, Some(v)) { "\"po\":1," } else { "" },
            diff.join(",")
        ));
    }
    // `l`: a launch still ahead, for the island's countdown and the reload at launch.
    let launch = c.input.launch.as_ref().map(|l| format!(",\"l\":{}", json_str(&l.at))).unwrap_or_default();
    // `pl`: the pre-order button label the theme's sticky bar takes on a pre-order.
    let label = c.input.preorder.as_ref().map(|pre| format!(",\"pl\":{}", json_str(&pre.button_label))).unwrap_or_default();
    format!("{{\"product\":{},\"v\":[{}]{launch}{label}}}", json_str(&p.id), list.join(",")).replace('<', "\\u003c")
}

/// `mainProductHtml`: the whole `MainProduct` section inside its `.shopify-section` box.
pub fn main_product_html(input: &Input, slots: &Slots) -> String {
    let c = Ctx { input, page_url: format!("/products/{}", input.product.handle) };
    let p = &input.product;
    let s = &input.settings;
    let vi = default_variant(p);
    let v = vi.map(|i| &p.variants[i]);
    let parts = variant_parts(&c, v, slots);
    let vendor = match p.vendor.as_deref() {
        Some(vendor) if s.show_vendor && !vendor.is_empty() => format!("<p class=\"product-info__vendor\">{}</p>", esc(vendor)),
        _ => String::new(),
    };
    let title = if input.preorder.is_some() { part("title", get(&parts, "title")) } else { title_html(&c, v) };
    let stars = if s.show_rating { rating(s.rating_value, s.rating_count, s.show_rating_invite) } else { String::new() };
    let accordion = if s.show_accordions || (s.show_policy_panels && !input.policy_panels.is_empty()) {
        accordions(&c, &p.fields)
    } else {
        String::new()
    };
    let mut info = String::new();
    info.push_str(&vendor);
    info.push_str(&title);
    info.push_str(&stars);
    for k in ["price", "signals", "picker", "stock", "above", "buy", "after"] {
        info.push_str(&part(k, get(&parts, k)));
    }
    if s.show_specs {
        info.push_str(&spec_grid(&p.fields, &s.spec_fields));
    }
    info.push_str(&part("trust", get(&parts, "trust")));
    info.push_str(&accordion);
    if s.show_returns_line {
        if input.preorder.is_some() {
            info.push_str(&part("returns", get(&parts, "returns")));
        } else {
            info.push_str(&note_line("shield", &s.assurance_returns, Some("returns-line")));
        }
    }
    let _ = PART_KEYS;
    format!(
        "<div class=\"shopify-section\"><section class=\"section-product page-width{}\" data-wc-product-box>{}<div class=\"product-layout\"><div class=\"product-layout__gallery\" data-wc-part=\"gallery\">{}</div><div class=\"product-layout__info\">{info}</div></div><script type=\"application/json\" data-wc-product>{}</script></section></div>",
        if s.uppercase_title { " section-product--caps" } else { "" },
        breadcrumbs(p),
        get(&parts, "gallery"),
        variant_data(&c, vi, &parts, slots)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value as Json;

    const CASES: &str = include_str!("../generated/main-product-cases.json");

    fn input_of(c: &Json) -> Input {
        Input {
            product: serde_json::from_value(c["product"].clone()).expect("product"),
            settings: serde_json::from_value(c["settings"].clone()).expect("settings"),
            upi_discount: serde_json::from_value(c["upiDiscount"].clone()).expect("upi"),
            money_format: c["moneyFormat"].as_str().map(String::from),
            policy_panels: serde_json::from_value(c["policyPanels"].clone()).expect("panels"),
            launch: serde_json::from_value(c["launch"].clone()).expect("launch"),
            preorder: serde_json::from_value(c["preorder"].clone()).expect("preorder"),
            pricing: serde_json::from_value::<Option<super::super::PricingJson>>(c["pricing"].clone()).expect("pricing").map(|p| p.pricing()),
            not_sold_here: c["notSoldHere"].as_bool().unwrap_or(false),
        }
    }

    #[test]
    fn matches_next() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        assert!(cases.len() >= 10);
        let mut bad = Vec::new();
        for c in &cases {
            let got = main_product_html(&input_of(c), &Slots::default());
            let want = c["html"].as_str().unwrap();
            if got != want {
                let at = got.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(got.len().min(want.len()));
                let from = at.saturating_sub(120);
                bad.push(format!(
                    "case {}: differs at {at}\n  rust: {}\n  next: {}",
                    c["name"],
                    got.get(from..(at + 200).min(got.len())).unwrap_or(""),
                    want.get(from..(at + 200).min(want.len())).unwrap_or("")
                ));
            }
        }
        assert!(bad.is_empty(), "{} of {} cases differ:\n{}", bad.len(), cases.len(), bad.join("\n"));
    }

    #[test]
    fn helpers() {
        assert!(is_money_format("Rs. {{amount}}"));
        assert!(is_money_format("{{ amount_no_decimals }} INR"));
        assert!(!is_money_format("Rs. {{price}}"));
        assert_eq!(safe_href(" /pages/x "), Some("/pages/x".into()));
        assert_eq!(safe_href("//evil"), None);
        assert_eq!(safe_href("javascript:x"), None);
        assert_eq!(
            whatsapp_href("+91 93550", "Hi [product]:", "Pad & co", "/products/p"),
            Some("https://wa.me/9193550?text=Hi%20Pad%20%26%20co%3A%20%2Fproducts%2Fp".into())
        );
    }
}
