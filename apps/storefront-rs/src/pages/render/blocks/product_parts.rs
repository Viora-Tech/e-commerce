//! The product page blocks' HTML, as React's server render writes it (`components/blocks-theme/
//! blocks-pdp-*.tsx`, `components/blocks-kit/product-page/kit-product-*.tsx` over the shared buy
//! box parts `product-gallery.tsx`, `product-variant-picker.tsx`, `price.tsx`,
//! `product-buy-buttons.tsx`, `product-stock-bar.tsx`, `product-payment-signals.tsx`,
//! `product-trust-badges.tsx`, `product-spec-grid.tsx`, `product-accordions.tsx`). React writes
//! `<!-- -->` between two text nodes side by side; so does this.
//!
//! The parts that follow the picked variant (`price`, `upi`, `stock`, `note`, `buy`, `trust`,
//! the gallery) are also written on their own (`*_inner`), for the script's per-variant copies.
//! Private copies of the plain buy box's helpers (`main_product/html.rs`) live here where
//! React's markup differs from the plain writer's (no `data-wc-*` hooks, React's attribute
//! order and casing, `<!-- -->`).

use super::html::{bk, esc, n, s, yes};
use super::product::{str_of, Pdp};
use super::{Cx, Props};
use crate::liquid::filters::shopify_money::{js_round, js_to_fixed};
use crate::pages::render::main_product::html::{has_copy, icon, is_icon_name, safe_href, spec_cells, spec_rows, spec_table, upi_price_paise, whatsapp_href, SpecRow};
use crate::pages::render::main_product::{sanitize, PlainImage, PlainProduct, PlainVariant};
use serde_json::Value as Json;

// ---- Copy ----

const TAX_NOTE: &str = "Inclusive of all taxes";
const RATING_INVITE: &str = "Be the first to review";
const SOLD_OUT: &str = "Sold out";
const ZOOM: &str = "Zoom in on image";
const PREVIOUS: &str = "Previous image";
const NEXT: &str = "Next image";
const LIGHTBOX: &str = "Product image";
const CLOSE: &str = "Close";
const STOCK_IN: &str = "In stock, ready to ship";
const STOCK_OUT: &str = "Out of stock";
const STOCK_PREORDER: &str = "Available to pre-order";
const UPI_PRICE: &str = "with UPI";
const OFFER_HOW: &str = "How?";
pub const SPEC_LINES: &str = "Sensor | spec_sensor | sensor\nWeight | spec_weight | weight\nConnection | spec_connection | usb\nBattery | spec_battery | battery";
pub const SHEET_LINES: &str = "sensor | Sensor\nweight | Weight\nconnection | Connection\nbattery | Battery";

// ---- Looks (`blocks-kit/product-page-styles.ts`, `blocks-pdp-styles.ts`) ----

pub const LIT_GALLERY: &str = r"shopify-section w-full min-w-0 [&_.product-gallery\_\_stage]:overflow-hidden! [&_.product-gallery\_\_stage]:rounded-[calc(var(--radius)*1.5)]! [&_.product-gallery\_\_stage]:border! [&_.product-gallery\_\_stage]:border-solid! [&_.product-gallery\_\_stage]:border-(--border)! [&_.product-gallery\_\_stage]:bg-(--muted)! [&_.product-gallery\_\_stage]:bg-[image:radial-gradient(70%_60%_at_50%_42%,color-mix(in_srgb,var(--primary)_12%,transparent),transparent_75%)]! [&_.product-gallery\_\_stage]:shadow-[0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]! min-[61.875rem]:[&_.product-gallery\_\_stage]:rounded-[calc(var(--radius)*2)]! [&_.product-gallery\_\_main]:bg-transparent! [&_.product-gallery\_\_nav]:size-11! [&_.product-gallery\_\_nav]:rounded-(--radius)! [&_.product-gallery\_\_nav]:border! [&_.product-gallery\_\_nav]:border-solid! [&_.product-gallery\_\_nav]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.product-gallery\_\_nav]:bg-[color-mix(in_srgb,var(--muted)_86%,transparent)]! [&_.product-gallery\_\_nav]:text-(--foreground)! [&_.product-gallery\_\_rail]:mt-3! [&_.product-gallery\_\_thumb]:overflow-hidden! [&_.product-gallery\_\_thumb]:rounded-(--radius)! [&_.product-gallery\_\_thumb]:border! [&_.product-gallery\_\_thumb]:border-solid! [&_.product-gallery\_\_thumb]:border-(--border)! [&_.product-gallery\_\_thumb]:bg-(--muted)! [&_.product-gallery\_\_thumb.is-active]:border-(--primary)! [&_.product-gallery\_\_thumb.is-active]:shadow-[0_0_0_0.125rem_color-mix(in_srgb,var(--primary)_30%,transparent)]!";
pub const LIT_RATING: &str = r"shopify-section flex! text-(--foreground) [&_.product-info\_\_rating--invite_svg]:text-[color-mix(in_srgb,var(--foreground)_22%,transparent)]! [&_.product-info\_\_rating--invite>:last-child]:underline! [&_.product-info\_\_rating--invite>:last-child]:underline-offset-2!";
pub const LIT_PRICE: &str = r"shopify-section [&_.badge]:rounded-full! [&_.badge]:bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]! [&_.badge]:px-2! [&_.badge]:py-[0.1875rem]! [&_.badge]:text-xs! [&_.badge]:leading-[1.5]! [&_.badge]:font-semibold! [&_.badge]:tracking-[0.01em]! [&_.badge]:text-(--primary)! [&_.price\_\_current]:text-[clamp(1.75rem,1.5rem+0.8vw,2.25rem)]! [&_.price\_\_current]:font-bold! [&_.price\_\_current]:tracking-[-0.03em]! [&_.price\_\_current]:text-(--foreground)! [&_.price\_\_compare]:text-[color-mix(in_srgb,var(--foreground)_50%,var(--background))]!";
pub const LIT_UPI: &str = "shopify-section [&_.payment-signals]:m-0! [&_.payment-signals]:rounded-(--radius)! [&_.payment-signals]:bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)]! [&_.payment-signals]:px-3! [&_.payment-signals]:py-2.5!";
pub const LIT_PICKER: &str = r"shopify-section [&_.variant-picker\_\_option-name]:font-semibold! [&_.variant-picker\_\_option-name]:tracking-normal! [&_.variant-picker\_\_option-name]:normal-case! [&_.variant-picker\_\_pill:not(.variant-picker\_\_swatch)]:min-h-11! [&_.variant-picker\_\_pill:not(.variant-picker\_\_swatch)]:rounded-[calc(var(--radius)*0.8333)]! [&_.variant-picker\_\_pill:not(.variant-picker\_\_swatch)]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.variant-picker\_\_pill:not(.variant-picker\_\_swatch)]:bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)]! [&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill:not(.variant-picker\_\_swatch):not(.is-unavailable)]:border-(--primary)! [&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill:not(.variant-picker\_\_swatch):not(.is-unavailable)]:bg-[color-mix(in_srgb,var(--primary)_16%,transparent)]! [&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill:not(.variant-picker\_\_swatch):not(.is-unavailable)]:text-(--foreground)! [&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill.is-unavailable:not(.variant-picker\_\_swatch)]:border-(--foreground)! [&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill.is-unavailable:not(.variant-picker\_\_swatch)]:bg-(--foreground)! [&_.variant-picker\_\_radio:checked+.variant-picker\_\_pill.is-unavailable:not(.variant-picker\_\_swatch)]:text-(--background)!";
pub const LIT_STOCK: &str = "shopify-section";
pub const LIT_BUY: &str = r"shopify-section w-full [&>[data-quantity-breaks]]:mb-4! [&_.quantity-input]:h-13! [&_.quantity-input]:min-h-13! [&_.quantity-input]:rounded-(--radius)! [&_.quantity-input]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.quantity-input:has(.quantity-input\_\_field:focus-visible)]:[outline:0.125rem_solid_var(--foreground)]! [&_.quantity-input:has(.quantity-input\_\_field:focus-visible)]:outline-offset-[0.125rem]! [&_.quantity-input\_\_button:focus-visible]:[outline:0.125rem_solid_var(--foreground)]! [&_.quantity-input\_\_button:focus-visible]:outline-offset-[-0.125rem]! [&_.buy-buttons\_\_submit]:h-13! [&_.buy-buttons\_\_submit]:rounded-(--radius)! [&_.buy-buttons\_\_submit]:text-[0.9375rem]! [&_.buy-buttons\_\_submit]:font-semibold! [&_.buy-buttons\_\_submit]:normal-case! [&_.buy-buttons\_\_submit]:tracking-normal! [&_.buy-buttons\_\_submit:not(:disabled)]:border-0! [&_.buy-buttons\_\_submit:not(:disabled,.buy-buttons\_\_submit--preorder)]:bg-(--button,var(--primary))! [&_.buy-buttons\_\_submit:not(:disabled)]:bg-[image:linear-gradient(to_bottom,rgb(255_255_255/0.1),transparent)]! [&_.buy-buttons\_\_submit:not(:disabled)]:shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.18),0_0.0625rem_0.125rem_rgb(0_0_0/0.3),0_0.5rem_1.5rem_-0.5rem_color-mix(in_oklab,var(--button,var(--primary))_60%,transparent)]! [&_.buy-buttons\_\_buy-now]:h-12! [&_.buy-buttons\_\_buy-now]:rounded-(--radius)! [&_.buy-buttons\_\_buy-now]:border! [&_.buy-buttons\_\_buy-now]:border-solid! [&_.buy-buttons\_\_buy-now]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.buy-buttons\_\_buy-now]:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]! [&_.buy-buttons\_\_buy-now]:text-sm! [&_.buy-buttons\_\_buy-now]:font-semibold! [&_.buy-buttons\_\_buy-now]:tracking-normal! [&_.buy-buttons\_\_buy-now]:normal-case! [&_.buy-buttons\_\_buy-now]:text-(--foreground)!";
pub const LIT_SPECS: &str = r"shopify-section [&_.spec-grid]:m-0! [&_.spec-grid]:gap-2! [&_.spec-grid]:bg-transparent! [&_.spec-grid]:p-0! [&_.spec-grid\_\_group]:px-0! [&_.spec-grid\_\_item]:rounded-(--radius)! [&_.spec-grid\_\_item]:border! [&_.spec-grid\_\_item]:border-solid! [&_.spec-grid\_\_item]:border-(--border)! [&_.spec-grid\_\_item]:bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)]! [&_.spec-grid\_\_item]:p-3! [&_.spec-grid\_\_label]:text-xs/[1.5]! [&_.spec-grid\_\_label]:font-medium! [&_.spec-grid\_\_label]:tracking-normal! [&_.spec-grid\_\_label]:text-[color-mix(in_srgb,var(--foreground)_50%,var(--background))]! [&_.spec-grid\_\_label]:normal-case! [&_.spec-grid\_\_value]:text-sm/[1.5]! [&_.spec-grid\_\_value]:font-semibold! [&_.spec-grid\_\_value]:tracking-[-0.01em]! [&_.spec-grid\_\_icon]:text-(--primary)!";
pub const LIT_TRUST: &str = r"shopify-section [&_.trust-badges]:m-0! [&_.trust-badges]:rounded-(--radius)! [&_.trust-badges]:border-(--border)! [&_.trust-badges\_\_item]:border-(--border)! [&_.trust-badges\_\_item]:text-[0.8125rem]! [&_.trust-badges\_\_item:not(.trust-badges\_\_item--ask)_.trust-badges\_\_icon]:text-(--primary)!";
pub const LIT_FOLDS: &str = r"shopify-section flex flex-col [&_.product-accordion]:m-0! [&_.product-accordion]:rounded-none! [&_.product-accordion]:bg-transparent! [&_.product-accordion]:px-0! [&_.product-accordion]:shadow-[inset_0_-0.0625rem_0_var(--border)]! [&_.product-accordion\_\_title]:text-[0.9375rem]! [&_.product-accordion\_\_title]:font-semibold! [&_.product-accordion\_\_title]:tracking-normal! [&_.product-accordion\_\_title]:normal-case! [&_.product-accordion\_\_toggle]:relative [&_.product-accordion\_\_toggle]:size-7! [&_.product-accordion\_\_toggle]:flex-none [&_.product-accordion\_\_toggle]:rounded-full! [&_.product-accordion\_\_toggle]:border! [&_.product-accordion\_\_toggle]:border-solid! [&_.product-accordion\_\_toggle]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.product-accordion\_\_toggle]:bg-transparent! [&_.product-accordion\_\_toggle]:text-[0]! [&_.product-accordion\_\_toggle]:text-(--muted-foreground)! [&_.product-accordion\_\_toggle]:motion-safe:transition-colors [&_.product-accordion\_\_toggle]:before:absolute [&_.product-accordion\_\_toggle]:before:top-1/2 [&_.product-accordion\_\_toggle]:before:left-1/2 [&_.product-accordion\_\_toggle]:before:h-0.5 [&_.product-accordion\_\_toggle]:before:w-3 [&_.product-accordion\_\_toggle]:before:[transform:translate(-50%,-50%)]! [&_.product-accordion\_\_toggle]:before:rounded-[0.0625rem] [&_.product-accordion\_\_toggle]:before:bg-current [&_.product-accordion\_\_toggle]:before:content-['']! [&_.product-accordion\_\_toggle]:after:absolute [&_.product-accordion\_\_toggle]:after:top-1/2 [&_.product-accordion\_\_toggle]:after:left-1/2 [&_.product-accordion\_\_toggle]:after:h-0.5 [&_.product-accordion\_\_toggle]:after:w-3 [&_.product-accordion\_\_toggle]:after:[transform:translate(-50%,-50%)_rotate(90deg)]! [&_.product-accordion\_\_toggle]:after:rounded-[0.0625rem] [&_.product-accordion\_\_toggle]:after:bg-current [&_.product-accordion\_\_toggle]:after:content-['']! [&_.product-accordion\_\_toggle]:motion-safe:after:transition-transform [&_.product-accordion\_\_toggle]:motion-safe:after:duration-300 [&_.product-accordion[open]_.product-accordion\_\_toggle]:border-(--primary)! [&_.product-accordion[open]_.product-accordion\_\_toggle]:bg-(--primary)! [&_.product-accordion[open]_.product-accordion\_\_toggle]:text-(--background)! [&_.product-accordion[open]_.product-accordion\_\_toggle]:after:[transform:translate(-50%,-50%)_rotate(0deg)]!";

const PRICE_ROOT: &str = "flex flex-col gap-1";
const PRICE_ROW: &str = r"[&_.price]:m-0! [&_.price]:flex! [&_.price]:flex-wrap! [&_.price]:items-baseline! [&_.price]:gap-x-3! [&_.price\_\_current]:font-(family-name:--font-body)! [&_.price\_\_current]:font-semibold! [&_.price\_\_current]:text-(--foreground)! [&_.price\_\_compare]:text-(--muted-foreground)! [&_.price\_\_save]:text-sm! [&_.price\_\_save]:font-medium! [&_.price\_\_save]:text-(--foreground)! [&_.price\_\_badge]:rounded-full! [&_.price\_\_badge]:bg-(--primary)! [&_.price\_\_badge]:px-2! [&_.price\_\_badge]:py-0.5! [&_.price\_\_badge]:text-xs! [&_.price\_\_badge]:text-(--primary-foreground)!";
const PRICE_NO_COMPARE: &str = r"[&_.price\_\_compare]:hidden! [&_.price\_\_save]:hidden! [&_.price\_\_badge]:hidden!";
const PRICE_NO_SAVING: &str = r"[&_.price\_\_save]:hidden!";
const PRICE_TAX: &str = "text-xs text-(--muted-foreground)";

fn price_size(size: &str) -> &'static str {
    match size {
        "small" => r"[&_.price\_\_current]:text-lg! [&_.price\_\_compare]:text-sm!",
        "large" => r"[&_.price\_\_current]:text-3xl! [&_.price\_\_compare]:text-lg!",
        _ => r"[&_.price\_\_current]:text-2xl! [&_.price\_\_compare]:text-base!",
    }
}

fn title_size(size: &str) -> &'static str {
    match size {
        "small" => "text-xl! md:text-2xl!",
        "large" => "text-3xl! md:text-4xl!",
        "heading" => "text-2xl leading-[1.2]! text-balance",
        "tight" => "text-[clamp(1.875rem,1.3rem+2.5vw,3.5rem)]! leading-[1.1]! font-bold! tracking-[-0.03em]! normal-case! text-balance",
        "buyBox" => "m-0! text-[clamp(1.75rem,1.25rem+1.7vw,3rem)]! leading-[1.06]! font-bold! tracking-[-0.035em]! normal-case!",
        _ => "text-2xl! md:text-3xl!",
    }
}

const STOCK_ROOT: &str = "flex items-center gap-2 text-sm";
const STOCK_DOT: &str = "size-2 shrink-0 rounded-full";
pub const STEPPER_UNDER_BREAKS: &str = "[body:has([data-hide-stepper])_&]:hidden!";

/// The stock wrapper's class (`w-full empty:hidden ${LIT_STOCK}`), which the script finds.
pub fn stock_class() -> String {
    format!("w-full empty:hidden {LIT_STOCK}")
}
pub fn upi_class() -> String {
    format!("w-full {LIT_UPI}")
}
pub fn trust_class() -> String {
    format!("w-full empty:hidden {LIT_TRUST}")
}
pub fn note_class() -> String {
    format!("m-0 {STOCK_ROOT}")
}

fn num(v: f64) -> String {
    crate::liquid::value::num_to_string(v)
}

// ---- Trail ----

/// `KitProductTrail` with the product: Home, its collection (else its type), its name.
pub fn trail(pdp: &Pdp, out: &mut String) {
    let p = pdp.product();
    let mut steps: Vec<(&str, Option<&str>)> = vec![("Home", Some("/"))];
    if let Some(c) = &p.collection {
        steps.push((&c.title, Some(&c.url)));
    } else if let Some(t) = p.product_type.as_deref().filter(|t| !t.is_empty()) {
        steps.push((t, None));
    }
    steps.push((&p.title, None));
    out.push_str("<div class=\"w-full [&amp;_.breadcrumbs]:m-0! [&amp;_.breadcrumbs]:p-0! [&amp;_ol]:text-[0.8125rem]!\">");
    out.push_str("<nav class=\"breadcrumbs\" aria-label=\"Breadcrumb\"><ol class=\"breadcrumbs__list\">");
    let last = steps.len() - 1;
    for (i, (label, href)) in steps.iter().enumerate() {
        out.push_str("<li class=\"breadcrumbs__item\">");
        if i > 0 {
            out.push_str("<span class=\"breadcrumbs__separator\" aria-hidden=\"true\"></span>");
        }
        match href.filter(|_| i != last) {
            Some(h) => out.push_str(&format!("<a href=\"{}\" class=\"breadcrumbs__link\">{}</a>", esc(h), esc(label))),
            None => out.push_str(&format!("<span class=\"breadcrumbs__current\"{}>{}</span>", if i == last { " aria-current=\"page\"" } else { "" }, esc(label))),
        }
        out.push_str("</li>");
    }
    out.push_str("</ol></nav></div>");
}

// ---- Pictures (`picture.tsx`, placeholder off) ----

fn widths_of(img: &PlainImage) -> Vec<(f64, &crate::pages::render::main_product::ImageCopy)> {
    let mut out: Vec<_> = img
        .variants
        .iter()
        .flatten()
        .filter_map(|(k, v)| {
            let t = crate::pages::render::main_product::html::js_trim(k);
            let w: f64 = if t.is_empty() { 0.0 } else { t.parse().ok()? };
            w.is_finite().then_some((w, v))
        })
        .collect();
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
    out
}

struct Pic<'a> {
    alt: &'a str,
    class: Option<&'a str>,
    style: Option<String>,
    size: u32,
    fill: bool,
    eager: bool,
    high: bool,
    sizes: &'a str,
}

/// `Picture`, as React writes it: `fetchPriority` and `srcSet` in camel case.
fn picture(img: &PlainImage, o: Pic) -> String {
    let widths = widths_of(img);
    let has = img.variants.as_ref().is_some_and(|v| !v.is_empty());
    let widest = widths.last().map(|x| x.0).unwrap_or(0.0);
    let original = img.width.filter(|w| *w != 0 && (*w as f64) > widest);
    let src = if !has || original.is_some() { img.url.as_str() } else { widths.last().map(|x| x.1.webp.as_str()).unwrap_or(&img.url) };
    let tag = format!(
        "<img{}{} src=\"{}\" alt=\"{}\" width=\"{}\" height=\"{}\" loading=\"{}\"{} sizes=\"{}\"/>",
        o.class.map(|c| format!(" class=\"{}\"", esc(c))).unwrap_or_default(),
        o.style.as_ref().map(|s| format!(" style=\"{}\"", esc(s))).unwrap_or_default(),
        esc(src),
        esc(o.alt),
        o.size,
        o.size,
        if o.eager { "eager" } else { "lazy" },
        if o.high { " fetchPriority=\"high\"" } else { "" },
        esc(o.sizes)
    );
    if !has {
        return tag;
    }
    let set = |avif: bool| {
        let mut e: Vec<String> = widths.iter().map(|(w, c)| format!("{} {}w", if avif { &c.avif } else { &c.webp }, num(*w))).collect();
        if let Some(w) = original {
            e.push(format!("{} {w}w", img.url));
        }
        e.join(", ")
    };
    format!(
        "<picture{}><source type=\"image/avif\" srcSet=\"{}\" sizes=\"{}\"/><source type=\"image/webp\" srcSet=\"{}\" sizes=\"{}\"/>{tag}</picture>",
        if o.fill { " style=\"display:contents\"" } else { "" },
        esc(&set(true)),
        esc(o.sizes),
        esc(&set(false)),
        esc(o.sizes)
    )
}

fn alt_of<'a>(img: &'a PlainImage, title: &'a str) -> &'a str {
    img.alt.as_deref().filter(|a| !a.is_empty()).unwrap_or(title)
}

fn video_src(img: &PlainImage) -> &str {
    img.compact_url.as_deref().filter(|u| !u.is_empty()).unwrap_or(&img.url)
}

// ---- Gallery ----

const PLACEHOLDER: &str = "<svg viewBox=\"0 0 48 48\" fill=\"none\" aria-hidden=\"true\" class=\"product-image-placeholder\"><path d=\"M10 16h28l-2.2 22.4A3 3 0 0 1 32.8 41H15.2a3 3 0 0 1-3-2.6L10 16Z\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linejoin=\"round\"></path><path d=\"M18 20v-6a6 6 0 0 1 12 0v6\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\"></path></svg>";

/// `BlocksProductGallery`: the lit look (`BlocksPdpGalleryLit` over `ProductGallery`), or the
/// swipe-row looks.
pub fn gallery_block(p: &Props, pdp: &Pdp, cx: Cx<'_>, out: &mut String) {
    // The swipe-row looks: as inside a Product block (the same component, the page's scope).
    if !yes(p, "lit") {
        match super::product_kit::gallery(p, pdp) {
            Some(h) => out.push_str(&h),
            None => cx.skip("BlocksProductGallery:blur"),
        }
        return;
    }
    out.push_str(&format!("<div class=\"{}\" data-slot=\"product-gallery\">", esc(LIT_GALLERY)));
    out.push_str(&gallery_inner(p, pdp));
    out.push_str("</div>");
}

/// `ProductGallery` (rail layout) for the picked variant's order and picture.
pub fn gallery_inner(p: &Props, pdp: &Pdp) -> String {
    let lens = yes(p, "lens");
    let product = pdp.product();
    let order = pdp.order();
    let slide = pdp.slide(&order);
    let images: Vec<&PlainImage> = order.iter().map(|&i| &product.images[i]).collect();
    let title = product.title.as_str();
    if images.is_empty() {
        return format!("<div class=\"product-gallery product-gallery--placeholder\"><div class=\"product-gallery__main\">{PLACEHOLDER}</div></div>");
    }
    // `layout="stacked"`: every picture in a column, nothing to step through.
    if s(p, "layout") == Some("stacked") {
        let mut out = String::from("<div class=\"stacked-gallery\">");
        for (i, img) in images.iter().enumerate() {
            out.push_str("<figure class=\"stacked-gallery__frame\">");
            if img.is_video() {
                out.push_str(&format!("<video src=\"{}\" controls=\"\" muted=\"\" loop=\"\" playsInline=\"\" preload=\"metadata\"></video>", esc(video_src(img))));
            } else {
                out.push_str(&picture(
                    img,
                    Pic { alt: alt_of(img, title), class: None, style: None, size: 1400, fill: false, eager: i == 0, high: i == 0, sizes: "(min-width: 990px) 58vw, 100vw" },
                ));
            }
            out.push_str("</figure>");
        }
        out.push_str("</div>");
        return out;
    }
    let many = images.len() > 1;
    let mut slides = String::new();
    for (i, img) in images.iter().enumerate() {
        let on = i == slide;
        slides.push_str(&format!("<div class=\"product-gallery__slide{}\" aria-hidden=\"{}\">", if on { " is-active" } else { "" }, if on { "false" } else { "true" }));
        if img.is_video() {
            slides.push_str(&format!(
                "<video src=\"{}\" controls=\"\" muted=\"\" playsInline=\"\" preload=\"{}\" aria-label=\"{}\"></video>",
                esc(video_src(img)),
                if i == 0 { "metadata" } else { "none" },
                esc(alt_of(img, title))
            ));
        } else {
            let pic = picture(
                img,
                Pic {
                    alt: alt_of(img, title),
                    class: None,
                    style: img.width.filter(|w| *w != 0).map(|w| format!("--photo-width:{w}px")),
                    size: 1200,
                    fill: true,
                    eager: on,
                    high: on,
                    sizes: "(min-width: 990px) 50vw, 100vw",
                },
            );
            let inner = if lens { format!("<div class=\"relative overflow-hidden product-gallery__lens h-full w-full\">{pic}</div>") } else { pic };
            slides.push_str(&format!(
                "<button type=\"button\" class=\"product-gallery__zoom\" aria-label=\"{}\" tabindex=\"{}\">{inner}</button>",
                esc(ZOOM),
                if on { "0" } else { "-1" }
            ));
        }
        slides.push_str("</div>");
    }
    let mut out = format!("<div class=\"product-gallery\"><div class=\"product-gallery__stage\"><div class=\"product-gallery__main\" data-direction=\"forward\">{slides}</div>");
    if many {
        out.push_str(&format!(
            "<button type=\"button\" class=\"product-gallery__nav product-gallery__nav--prev\" aria-label=\"{}\">{}</button><button type=\"button\" class=\"product-gallery__nav product-gallery__nav--next\" aria-label=\"{}\">{}</button>",
            esc(PREVIOUS),
            icon("arrow", 18),
            esc(NEXT),
            icon("arrow", 18)
        ));
    }
    out.push_str("</div>");
    if many {
        out.push_str("<div class=\"product-gallery__rail\"><div class=\"product-gallery__thumbs\">");
        for (i, img) in images.iter().enumerate() {
            let inner = if img.is_video() {
                format!("<video src=\"{}\" muted=\"\" playsInline=\"\" preload=\"metadata\"></video>", esc(video_src(img)))
            } else {
                let src = img.variants.as_ref().and_then(|v| v.get("320")).map(|e| e.webp.as_str()).unwrap_or(&img.url);
                format!("<img src=\"{}\" alt=\"\" width=\"80\" height=\"80\" loading=\"lazy\"/>", esc(src))
            };
            out.push_str(&format!(
                "<button type=\"button\" class=\"product-gallery__thumb{}\" aria-label=\"View image {}\" aria-current=\"{}\">{inner}</button>",
                if i == slide { " is-active" } else { "" },
                i + 1,
                i == slide
            ));
        }
        out.push_str("</div></div><div class=\"product-gallery__dots\">");
        for i in 0..images.len() {
            out.push_str(&format!("<button type=\"button\" class=\"product-gallery__dot{}\" aria-label=\"View image {}\"></button>", if i == slide { " is-active" } else { "" }, i + 1));
        }
        out.push_str("</div>");
    }
    // The lightbox steps through the pictures only (videos play in place).
    let pictures: Vec<&&PlainImage> = images.iter().filter(|i| !i.is_video()).collect();
    let nav = |prev: bool| {
        if pictures.len() < 2 {
            return String::new();
        }
        let dir = if prev { "prev" } else { "next" };
        format!(
            "<button type=\"button\" class=\"product-gallery__lightbox-nav product-gallery__lightbox-nav--{dir}\" aria-label=\"{}\">{}</button>",
            esc(if prev { PREVIOUS } else { NEXT }),
            icon("arrow", 20)
        )
    };
    let stage: String = pictures
        .iter()
        .map(|img| {
            picture(
                img,
                Pic {
                    alt: alt_of(img, title),
                    class: Some("product-gallery__lightbox-image"),
                    style: None,
                    size: 1600,
                    fill: false,
                    eager: false,
                    high: false,
                    sizes: "(min-width: 990px) 100vw, 200vw",
                },
            )
        })
        .collect();
    out.push_str(&format!(
        "<dialog class=\"product-gallery__lightbox\" aria-label=\"{}\"><button type=\"button\" class=\"product-gallery__lightbox-close\" aria-label=\"{}\">{}</button>{}<div class=\"product-gallery__lightbox-stage\">{stage}</div>{}</dialog></div>",
        esc(LIGHTBOX),
        esc(CLOSE),
        icon("close", 16),
        nav(true),
        nav(false)
    ));
    out
}

// ---- Title, rating, price ----

/// `BlocksPdpTitle`.
pub fn title_block(p: &Props, pdp: &Pdp, out: &mut String) {
    let product = pdp.product();
    let tag = if s(p, "level") == Some("h2") { "h2" } else { "h1" };
    out.push_str("<div class=\"flex flex-col gap-1\">");
    if yes(p, "showVendor") {
        if let Some(v) = product.vendor.as_deref().filter(|v| !v.is_empty()) {
            out.push_str(&format!("<p class=\"m-0 text-sm {}\">{}</p>", bk::MUTED, esc(v)));
        }
    }
    out.push_str(&format!(
        "<{tag} class=\"{}\">{}</{tag}>",
        esc(&format!("{} {} leading-tight", bk::HEADING, title_size(s(p, "size").unwrap_or("medium")))),
        esc(&product.title)
    ));
    out.push_str("</div>");
}

/// `ProductRating`.
fn product_rating(value: f64, count: i64, invite: bool) -> String {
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
    let stars: String = (1..=5).map(|n| format!("<span{}>{star}</span>", if n as f64 > filled { " class=\"product-info__rating-star--empty\"" } else { "" })).collect();
    let fixed = js_to_fixed(value, 1);
    format!(
        "<div class=\"product-info__rating\"><span class=\"product-info__rating-stars\" role=\"img\" aria-label=\"{}\">{stars}</span><span class=\"product-info__rating-value\">{fixed}</span>{}</div>",
        esc(&format!("Rated {fixed} out of 5")),
        if count > 0 { format!("<span>({count})</span>") } else { String::new() }
    )
}

/// `BlocksPdpRating`: with `invite`, the theme's stars or its invite; else the card stars line
/// (nothing without reviews).
pub fn rating_block(p: &Props, pdp: &Pdp, out: &mut String) {
    let rating = pdp.l.rating;
    if yes(p, "invite") {
        let (value, count) = rating.unwrap_or((0.0, 0));
        out.push_str(&format!("<div class=\"{}\">{}</div>", esc(LIT_RATING), product_rating(value, count, true)));
        return;
    }
    let Some((value, count)) = rating.filter(|(_, c)| *c > 0) else { return };
    let shown = num(js_round(value * 10.0) / 10.0);
    let share = format!("{}%", num(((value / 5.0) * 100.0).clamp(0.0, 100.0)));
    let row = format!("<svg viewBox=\"0 0 24 24\" class=\"size-3.5 shrink-0\" fill=\"currentColor\" aria-hidden=\"true\"><path d=\"{STAR_PATH}\"></path></svg>").repeat(5);
    let reviews = format!("{count} {}", if count == 1 { "review" } else { "reviews" });
    out.push_str(&format!(
        "<a href=\"#reviews\" class=\"inline-flex w-fit items-center gap-2 text-sm text-(--muted-foreground) no-underline hover:text-(--foreground)\" aria-label=\"{}\"><span class=\"relative inline-flex text-(--muted-foreground)/40\" aria-hidden=\"true\">{row}<span class=\"absolute inset-y-0 left-0 inline-flex overflow-hidden text-(--foreground)\" style=\"width:{share}\">{row}</span></span><span aria-hidden=\"true\">{shown}</span>{}</a>",
        esc(&format!("Rated {shown} out of 5 from {reviews}")),
        if super::html::no(p, "showCount") { String::new() } else { format!("<span aria-hidden=\"true\">(<!-- -->{reviews}<!-- -->)</span>") }
    ));
}

/// `BlocksCardStars`' star.
const STAR_PATH: &str = "M12 2.5l2.94 5.96 6.56.95-4.75 4.63 1.12 6.54L12 17.5l-5.87 3.08 1.12-6.54L2.5 9.41l6.56-.95L12 2.5z";

/// `Price` for the picked variant: compare-at when `show_compare`, the saving when `show_saving`.
pub fn price_html(pdp: &Pdp, v: &PlainVariant, show_compare: bool, show_saving: bool) -> String {
    use crate::pages::data::pricing::presentment_minor;
    use crate::pages::render::main_product::html::{compare_at_minor, format_market_minor};
    let Some(price) = v.price_paise else {
        return "<div class=\"price\"><span class=\"price__current\">Price coming soon</span></div>".into();
    };
    let mrp = if show_compare { v.mrp_paise } else { None };
    let id = uuid::Uuid::parse_str(&v.id).ok();
    let pricing = pdp.input().pricing.as_ref();
    let market_compare = pricing.and_then(|pr| compare_at_minor(mrp, price, pr, id));
    let market_price = match (pricing, market_compare) {
        (Some(pr), Some(_)) => Some(presentment_minor(price, pr, id)),
        _ => None,
    };
    let on_sale = if pricing.is_some() { market_compare.is_some() } else { mrp.is_some_and(|m| m > price) };
    let current = pdp.money_of(price, Some(&v.id));
    let mut out = format!("<div class=\"price{}\"><span class=\"price__current\">{}</span>", if on_sale { " price--on-sale" } else { "" }, esc(&current));
    if on_sale {
        let m = mrp.unwrap_or(0);
        let compare = match (pricing, market_compare) {
            (Some(pr), Some(c)) => format_market_minor(c, pr),
            _ => pdp.money(m),
        };
        out.push_str(&format!("<span class=\"price__compare\"><s>{}</s></span>", esc(&compare)));
        if show_saving {
            let save = match (pricing, market_compare, market_price) {
                (Some(pr), Some(c), Some(mp)) => format_market_minor(c - mp, pr),
                _ => pdp.money(m - price),
            };
            out.push_str(&format!("<span class=\"price__save\">{}</span>", esc(&format!("Save {save}"))));
        }
        if show_compare {
            let pct = match (market_compare, market_price) {
                (Some(c), Some(mp)) => js_round((1.0 - mp as f64 / c as f64) * 100.0),
                _ => js_round((1.0 - price as f64 / mrp.unwrap_or(price) as f64) * 100.0),
            };
            out.push_str(&format!("<span class=\"badge badge--sale price__badge\">{}</span>", esc(&format!("−{}%", num(pct)))));
        }
    }
    out.push_str("</div>");
    out
}

fn price_flags(p: &Props) -> (bool, bool) {
    (!super::html::no(p, "showCompare"), !super::html::no(p, "showSaving"))
}

/// The price part (the `Price` inside its look), or None without a variant.
pub fn price_inner(p: &Props, pdp: &Pdp) -> Option<String> {
    let (compare, saving) = price_flags(p);
    pdp.v.map(|v| price_html(pdp, v, compare, saving))
}

/// `BlocksPdpPrice`.
pub fn price_block(p: &Props, pdp: &Pdp, cx: Cx<'_>, out: &mut String) {
    let Some(inner) = price_inner(p, pdp) else { return };
    let (compare, saving) = price_flags(p);
    if !compare && pdp.input().pricing.is_some() {
        // A catalog's fixed compare-at price with the badge off: not ported.
        cx.skip("BlocksProductPrice:market-no-compare");
    }
    let size = s(p, "size").unwrap_or("medium");
    let buy_box = size == "buyBox";
    let classes = if buy_box {
        LIT_PRICE.to_string()
    } else {
        format!("{PRICE_ROW} {} {} {}", price_size(size), if compare { "" } else { PRICE_NO_COMPARE }, if saving { "" } else { PRICE_NO_SAVING })
    };
    out.push_str(&format!("<div class=\"{}\">", if buy_box { format!("{PRICE_ROOT} -mt-2!") } else { PRICE_ROOT.to_string() }));
    if yes(p, "plain") {
        out.push_str("<div>");
    } else {
        out.push_str(&format!("<div class=\"{}\">", esc(&classes)));
    }
    out.push_str(&inner);
    out.push_str("</div>");
    if !super::html::no(p, "showTaxNote") {
        out.push_str(&format!("<p class=\"m-0 {PRICE_TAX}\">{TAX_NOTE}</p>"));
    }
    out.push_str("</div>");
}

// ---- EMI and UPI ----

/// `KitProductEmi`: the EMI & offers strip for the picked variant's price (product_emi.rs);
/// nothing without the app's strip or without a price.
pub fn emi_inner(pdp: &Pdp) -> Option<String> {
    let e = pdp.l.emi.as_ref()?;
    super::product_emi::block(e, pdp.v.and_then(|v| v.price_paise))
}

pub fn emi_block(pdp: &Pdp, out: &mut String) {
    if let Some(h) = emi_inner(pdp) {
        out.push_str(&h);
    }
}

/// `richtextNode` + `hasCopy`: None for blank copy; else the sanitised HTML (possibly empty),
/// or Err when the sanitiser here is unsure. Lexical JSON (a string or a saved object) goes
/// through `lexicalToHtml` first, as `richtextHtml` does.
fn rich_node(v: Option<&Json>) -> Result<Option<String>, ()> {
    if let Some(doc) = v.and_then(crate::pages::render::main_product::lexical::as_lexical_value) {
        return sanitize::lexical_html(doc).map(Some).ok_or(());
    }
    let Some(t) = v.and_then(Json::as_str) else { return Ok(None) };
    if t.trim().is_empty() {
        return Ok(None);
    }
    sanitize::richtext_html(t).map(Some).ok_or(())
}

/// `ProductPaymentSignals` at the store's UPI discount (`upiPrice` on).
fn payment_signals(p: &Props, pdp: &Pdp, price: i64, d: &crate::pages::render::main_product::UpiDiscount, body: Option<&str>) -> String {
    let note = str_of(p, "note");
    let heading = str_of(p, "heading");
    let help_label = str_of(p, "helpLabel");
    let upi = upi_price_paise(price, d);
    let inline = price > 0 && upi < price;
    let support = if help_label.is_empty() { None } else { safe_href(str_of(p, "helpLink")) };
    let has_panel = body.is_some() || support.is_some();
    let shown = if inline { format!("<span class=\"offer-note__price\">{}</span> <!-- -->{UPI_PRICE}", esc(&pdp.money(upi))) } else { esc(note) };
    let icon_html = format!("<span class=\"offer-note__icon\">{}</span>", icon("payment", 18));
    let inner = if has_panel {
        let steps = body.filter(|b| !b.is_empty()).map(|b| format!("<div class=\"offer-modal__steps rte\">{b}</div>")).unwrap_or_default();
        let link = support
            .map(|u| format!("<a class=\"offer-modal__support\" href=\"{}\" target=\"_blank\" rel=\"noopener\">{}{}</a>", esc(&u), esc(help_label), icon("arrow", 14)))
            .unwrap_or_default();
        format!(
            "<button type=\"button\" class=\"offer-note__button\" aria-haspopup=\"dialog\">{icon_html}<span class=\"offer-note__text\">{shown}</span><span class=\"offer-note__more\">{OFFER_HOW}</span></button><dialog class=\"offer-modal\" aria-label=\"{}\"><div class=\"offer-modal__panel\"><div class=\"offer-modal__head\"><h2 class=\"offer-modal__heading\">{}</h2><button type=\"button\" class=\"offer-modal__close\" aria-label=\"{CLOSE}\">{}</button></div><div class=\"offer-modal__body\">{steps}{link}</div></div></dialog>",
            esc(if heading.is_empty() { OFFER_HOW } else { heading }),
            esc(if heading.is_empty() { note } else { heading }),
            icon("close", 20)
        )
    } else {
        format!("<p class=\"offer-note__static\">{icon_html}<span class=\"offer-note__text\">{shown}</span></p>")
    };
    format!("<div class=\"payment-signals\"><div class=\"offer-note{}\">{inner}</div></div>", if inline { " offer-note--inline" } else { "" })
}

/// The UPI part (inside `w-full LIT_UPI`), None where the block draws nothing; Err when the
/// sheet's copy is beyond the sanitiser here.
pub fn upi_inner(p: &Props, pdp: &Pdp) -> Result<Option<String>, ()> {
    let Some(d) = pdp.input().upi_discount.as_ref().filter(|d| d.value < 0.0) else { return Ok(None) };
    let Some(v) = pdp.v.filter(|v| v.purchasable && !pdp.launching()) else { return Ok(None) };
    let Some(price) = v.price_paise else { return Ok(None) };
    let body = rich_node(p.get("body"))?;
    Ok(Some(payment_signals(p, pdp, price, d, body.as_deref())))
}

/// `KitProductUpi`.
pub fn upi_block(p: &Props, pdp: &Pdp, cx: Cx<'_>, out: &mut String) {
    match upi_inner(p, pdp) {
        Ok(Some(h)) => out.push_str(&format!("<div class=\"{}\">{h}</div>", esc(&upi_class()))),
        Ok(None) => {}
        Err(()) => cx.skip("KitProductUpi:richtext"),
    }
}

// ---- Variant picker (`ProductVariantPicker`) ----

fn value_unavailable(p: &PlainProduct, o: &crate::pages::render::main_product::PlainOption, selected: &[String], value_id: &str) -> bool {
    let others: Vec<&String> = selected.iter().filter(|id| !o.values.iter().any(|v| &v.id == *id)).collect();
    !p.variants.iter().any(|v| v.purchasable && v.option_value_ids.iter().any(|x| x == value_id) && others.iter().all(|id| v.option_value_ids.contains(id)))
}

fn swatch_images(p: &PlainProduct, o: &crate::pages::render::main_product::PlainOption) -> Option<Vec<(String, String)>> {
    let mut images: Vec<(String, String)> = Vec::new();
    for val in &o.values {
        let url = p.variants.iter().find(|v| v.option_value_ids.contains(&val.id) && v.image_url.as_deref().is_some_and(|u| !u.is_empty())).and_then(|v| v.image_url.clone())?;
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

/// `ProductVariantPicker` for the picked variant.
pub fn picker_html(p: &PlainProduct, v: Option<&PlainVariant>) -> String {
    if p.options.is_empty() || p.variants.len() < 2 {
        return String::new();
    }
    let selected: Vec<String> = v.map(|v| v.option_value_ids.clone()).unwrap_or_default();
    let mut out = String::from("<div class=\"variant-picker\">");
    for o in &p.options {
        let swatches = swatch_images(p, o);
        let current = o.values.iter().find(|x| selected.contains(&x.id)).map(|x| esc(&x.value)).unwrap_or_default();
        out.push_str(&format!(
            "<fieldset class=\"variant-picker__option\"><legend class=\"variant-picker__option-header\"><span class=\"variant-picker__option-name\">{}</span><span class=\"variant-picker__option-value\">{current}</span></legend><div class=\"variant-picker__values{}\">",
            esc(&o.name),
            if swatches.is_some() { " variant-picker__values--swatch" } else { "" }
        ));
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
            out.push_str(&format!(
                "<input type=\"radio\" id=\"{id}\" class=\"visually-hidden variant-picker__radio\" name=\"{}\"{} value=\"{}\"/><label for=\"{id}\" class=\"variant-picker__pill{}{}\">{body}{}</label>",
                esc(&o.id),
                if selected.contains(&val.id) { " checked=\"\"" } else { "" },
                esc(&val.id),
                if image.is_some() { " variant-picker__swatch" } else { "" },
                if unavailable { " is-unavailable" } else { "" },
                if unavailable { format!("<span class=\"visually-hidden\"> — <!-- -->{SOLD_OUT}</span>") } else { String::new() },
                id = esc(&input_id),
            ));
        }
        out.push_str("</div></fieldset>");
    }
    out.push_str("</div>");
    out
}

/// `BlocksPdpVariants`: the soft look (`BlocksPdpPickerLit`), else buttons, a dropdown or
/// swatches as inside a Product block (the same component in the page's product scope).
pub fn picker_block(p: &Props, pdp: &Pdp, _cx: Cx<'_>, out: &mut String) {
    let product = pdp.product();
    if product.variants.len() <= 1 || !product.options.iter().any(|o| !o.values.is_empty()) {
        return;
    }
    let look = s(p, "look").unwrap_or("buttons");
    if look != "soft" {
        out.push_str(&super::product_kit::picker(p, pdp));
        return;
    }
    if product.options.is_empty() || product.variants.len() < 2 {
        return;
    }
    out.push_str(&format!("<div class=\"{}\" data-slot=\"variant-picker\">{}</div>", esc(&format!("w-full {LIT_PICKER}")), picker_html(product, pdp.v)));
}

// ---- Stock ----

/// `ProductStockBar`.
fn stock_bar(v: &PlainVariant, threshold: f64, preorder: bool) -> String {
    if preorder || !v.purchasable || v.available <= 0 {
        return String::new();
    }
    let limit = threshold.max(1.0);
    let available = v.available as f64;
    if available > limit {
        return "<p class=\"stock-status\"><span class=\"status-chip status-chip--in\"><span class=\"status-chip__dot\" aria-hidden=\"true\"></span>In stock</span></p>".into();
    }
    let pct = ((available * 100.0) / limit).floor().clamp(6.0, 100.0);
    let (before, after) = if available <= 10f64.min(limit) { ("Only ", " left") } else { ("", " in stock") };
    format!(
        "<div class=\"stock-bar{}\"><p class=\"stock-bar__label text-small\" role=\"status\">{before}<span class=\"stock-bar__count\">{}</span>{after}</p><div class=\"stock-bar__track\" aria-hidden=\"true\"><span class=\"stock-bar__fill\" style=\"--stock-pct:{}%\"></span></div></div>",
        if pct <= 25.0 { " is-critical" } else { "" },
        v.available,
        num(pct)
    )
}

/// `Number(p.threshold) || fallback`.
fn threshold(p: &Props, fallback: f64) -> f64 {
    let t = super::kit_section::js_number(p.get("threshold"));
    if t.is_nan() || t == 0.0 {
        fallback
    } else {
        t
    }
}

/// The stock part (inside `w-full empty:hidden shopify-section`), None where the block draws
/// nothing.
pub fn stock_inner(p: &Props, pdp: &Pdp) -> Option<String> {
    let v = pdp.v.filter(|_| !pdp.launching())?;
    Some(stock_bar(v, threshold(p, 1.0), pdp.preorder()))
}

/// `KitProductStock`.
pub fn stock_block(p: &Props, pdp: &Pdp, out: &mut String) {
    if let Some(h) = stock_inner(p, pdp) {
        out.push_str(&format!("<div class=\"{}\">{h}</div>", esc(&stock_class())));
    }
}

/// The stock note's inside (its dot and words), None without a variant.
pub fn note_inner(p: &Props, pdp: &Pdp) -> Option<String> {
    let v = pdp.v?;
    let limit = n(p, "threshold").unwrap_or(5.0);
    let low = v.available > 0 && (v.available as f64) <= limit;
    let (tone, text) = if pdp.preorder() {
        ("bg-[#f59e0b]", STOCK_PREORDER.to_string())
    } else if v.available <= 0 && !v.purchasable {
        ("bg-(--muted-foreground)", STOCK_OUT.to_string())
    } else if low {
        ("bg-[#f59e0b]", format!("Only {} left", v.available))
    } else {
        ("bg-[#16a34a]", STOCK_IN.to_string())
    };
    Some(format!("<span class=\"{STOCK_DOT} {tone}\" aria-hidden=\"true\"></span>{}", esc(&text)))
}

/// `BlocksPdpStock`.
pub fn note_block(p: &Props, pdp: &Pdp, cx: Cx<'_>, out: &mut String) {
    if p.get("threshold").is_some_and(|t| !t.is_number()) {
        cx.skip("BlocksStockNote:threshold");
        return;
    }
    if let Some(h) = note_inner(p, pdp) {
        out.push_str(&format!("<p class=\"{}\" aria-live=\"polite\">{h}</p>", note_class()));
    }
}

// ---- Buy buttons (`BlocksPdpBuyFull` over `ProductBuyButtons`, `solid`) ----

/// `quantityCap`: the stock, or on a pre-order with a limit the stock plus the room left.
pub fn quantity_cap(v: Option<&PlainVariant>, preorder: bool) -> Option<i64> {
    let v = v?;
    if preorder {
        return v.preorder_room.map(|room| (v.available + room).max(1));
    }
    (v.available > 0 && v.available < 999).then_some(v.available)
}

/// `ProductBuyButtons` with `solid`, Back in stock's form where its campaign shows, no updates link.
pub fn buy_buttons(pdp: &Pdp, stock_bar_shown: bool) -> String {
    let input = pdp.input();
    let p = pdp.product();
    let v = pdp.v;
    let launch = input.launch.as_ref();
    let launching = launch.is_some();
    let is_pre = pdp.preorder();
    let pre = if is_pre { input.preorder.as_ref() } else { None };
    let unpriced = v.is_some_and(|v| v.price_paise.is_none());
    let purchasable = v.is_some_and(|v| v.purchasable);
    let not_sold_here = input.not_sold_here;
    let launch_label = launch.map(|l| format!("Launching in {}", l.countdown));
    let buy_label = if not_sold_here {
        "Not available".to_string()
    } else if let Some(l) = launch_label {
        l
    } else if unpriced {
        "Price coming soon".to_string()
    } else if !purchasable {
        SOLD_OUT.to_string()
    } else if is_pre {
        pre.map(|p| p.button_label.clone()).unwrap_or_else(|| "Pre-order".into())
    } else {
        "Add to cart".to_string()
    };
    let sold_out = !not_sold_here && v.is_some() && !purchasable && !is_pre && !launching && !unpriced;
    let all_sold_out = sold_out && p.variants.iter().all(|x| !x.purchasable);
    let note = if is_pre && !launching { pre.and_then(|p| p.note.clone()) } else { None };
    let availability = if is_pre {
        if note.is_some() { String::new() } else { "Available for pre-order".to_string() }
    } else {
        match v {
            None => String::new(),
            Some(v) if v.available <= 0 => String::new(),
            Some(_) if stock_bar_shown => String::new(),
            Some(v) if v.available > 5 => "In stock, ships today if ordered before 12 pm".to_string(),
            Some(v) => format!("Only {} left", v.available),
        }
    };
    let units = v.map(|v| v.available).unwrap_or(0);
    let low_stock = !is_pre && !stock_bar_shown && units > 0 && units <= 5;
    let sellable = purchasable && !launching && !unpriced;
    let buyable = sellable && !is_pre;
    let colours = pre.and_then(|p| p.colours.clone()).unwrap_or_default();
    let mut out = String::from("<div class=\"product-info__buy\">");
    if let Some(l) = launch {
        out.push_str(&format!("<p class=\"product-info__launch text-small product-info__launch--animate\" aria-live=\"polite\">Launches<!-- --> <!-- -->{}</p>", esc(&l.when)));
    }
    if let Some(t) = pre.and_then(|p| p.badge_text.as_deref()) {
        let class: Vec<&str> = [colours.badge_background.as_ref().map(|_| "bg-(--preorder-badge-bg)"), colours.badge_text.as_ref().map(|_| "text-(--preorder-badge-text)")].into_iter().flatten().collect();
        let style: Vec<String> = [
            colours.badge_background.as_ref().map(|c| format!("--preorder-badge-bg:{c}")),
            colours.badge_text.as_ref().map(|c| format!("--preorder-badge-text:{c}")),
        ]
        .into_iter()
        .flatten()
        .collect();
        out.push_str(&format!(
            "<span class=\"status-chip product-info__preorder-badge {}\"{}>{}</span>",
            class.join(" "),
            if style.is_empty() { String::new() } else { format!(" style=\"{}\"", esc(&style.join(";"))) },
            esc(t)
        ));
    }
    if let Some(pp) = pre.and_then(|p| p.price_paise) {
        out.push_str(&format!("<p class=\"product-info__preorder-price text-small\">{}</p>", esc(&format!("Pre-order price {}", pdp.money(pp)))));
    }
    if let Some(d) = pre.and_then(|p| p.ship_date.as_deref()) {
        out.push_str(&format!("<p class=\"product-info__preorder-ship text-small\">Expected to ship<!-- --> <!-- -->{}</p>", esc(d)));
    }
    if let Some(d) = pre.and_then(|p| p.deposit.as_ref()) {
        out.push_str(&format!(
            "<p class=\"product-info__preorder-deposit text-small\">{}</p>",
            esc(&format!("Pay {} now, {} later", pdp.money(d.pay_now_paise), pdp.money(d.pay_later_paise)))
        ));
        if let Some(days) = pre.and_then(|p| p.non_refundable_days).filter(|d| *d != 0) {
            out.push_str(&format!(
                "<p class=\"product-info__preorder-deposit text-small\">The deposit is non-refundable if the balance is not paid within {days} days of our request.</p>"
            ));
        }
    }
    if not_sold_here {
        out.push_str("<div class=\"product-notify\" data-buy-buttons=\"true\"><div class=\"product-notify__head\"><p class=\"product-notify__heading h4\">Not available in your country</p><p class=\"product-notify__text text-body\">This product is not sold where you are shopping from.</p></div></div>");
    } else if sold_out {
        // Back in stock's sign-up for this variant (`NotifyMe` with `notifyMeProps`), its words above.
        let notify = pdp.l.notify.as_ref().zip(v);
        let text = match (notify.is_some(), all_sold_out) {
            (true, true) => "Every variant is gone. Leave your details and we'll let you know when it's back.",
            (true, false) => "This option is gone. Leave your details and we'll let you know when it's back.",
            (false, true) => "Every variant is gone for now.",
            (false, false) => "This option is gone for now. Another one may still be in stock.",
        };
        out.push_str(&format!(
            "<div class=\"product-notify product-notify--sold-out\" data-buy-buttons=\"true\"><div class=\"product-notify__head\"><span class=\"status-chip status-chip--out\"><span class=\"status-chip__dot\" aria-hidden=\"true\"></span>{SOLD_OUT}</span><p class=\"product-notify__heading h4\">Currently out of stock</p><p class=\"product-notify__text text-body\">{}</p></div>{}</div>",
            esc(text),
            notify.map(|(n, v)| crate::pages::render::main_product::notify::form_html(n, &p.title, &v.id, &v.title)).unwrap_or_default()
        ));
    } else {
        out.push_str("<div class=\"buy-buttons\" data-buy-buttons=\"true\"><div class=\"buy-buttons__row\">");
        if sellable {
            let max = quantity_cap(v, is_pre);
            out.push_str(&format!(
                "<div class=\"quantity-input buy-buttons__quantity {}\"><button type=\"button\" class=\"quantity-input__button\" aria-label=\"Decrease quantity\" disabled=\"\">{}</button><input class=\"quantity-input__field\" type=\"number\" inputMode=\"numeric\" aria-label=\"Quantity\" min=\"1\"{} value=\"1\"/><button type=\"button\" class=\"quantity-input__button\" aria-label=\"Increase quantity\"{}>{}</button></div>",
                esc(STEPPER_UNDER_BREAKS),
                icon("minus", 16),
                max.map(|m| format!(" max=\"{m}\"")).unwrap_or_default(),
                if max.is_some_and(|m| 1 >= m) { " disabled=\"\"" } else { "" },
                icon("plus", 16)
            ));
        }
        let colour_class: Vec<&str> = [
            colours.button_background.as_ref().map(|_| "bg-(--preorder-button-bg) border-(--preorder-button-bg)"),
            colours.button_text.as_ref().map(|_| "text-(--preorder-button-text)"),
        ]
        .into_iter()
        .flatten()
        .collect();
        let style: Vec<String> = [
            colours.button_background.as_ref().map(|c| format!("--preorder-button-bg:{c}")),
            colours.button_text.as_ref().map(|c| format!("--preorder-button-text:{c}")),
        ]
        .into_iter()
        .flatten()
        .collect();
        let disabled = !purchasable || unpriced || launching;
        out.push_str(&format!(
            "<button type=\"button\" class=\"btn btn--primary buy-buttons__submit{} {}\"{}{}>{}<span class=\"btn__label\">{}</span></button></div>",
            if is_pre { " buy-buttons__submit--preorder" } else { "" },
            colour_class.join(" "),
            if style.is_empty() { String::new() } else { format!(" style=\"{}\"", esc(&style.join(";"))) },
            if disabled { " disabled=\"\"" } else { "" },
            icon("cart", 18),
            esc(&buy_label)
        ));
        if buyable {
            out.push_str("<button type=\"button\" class=\"btn btn--secondary buy-buttons__buy-now\"><span class=\"btn__label\">Buy it now</span></button>");
        }
        out.push_str("</div>");
    }
    if let Some(n) = note {
        out.push_str(&format!("<p class=\"product-info__preorder-note text-small\">{}</p>", esc(&n)));
    }
    if !launching && v.is_some() && !availability.is_empty() {
        out.push_str(&format!(
            "<p class=\"buy-buttons__availability text-small{}\">{}</p>",
            if low_stock { " buy-buttons__availability--low" } else { "" },
            esc(&availability)
        ));
    }
    out.push_str("</div>");
    out
}

/// The buy part (inside the `LIT_BUY` box): the buttons. The tier cards above them are drawn by
/// `buy_block` (and by the script for another variant).
pub fn buy_inner(p: &Props, pdp: &Pdp) -> String {
    buy_buttons(pdp, yes(p, "stockAbove"))
}

/// The Quantity breaks cards above the buttons (`selling.aboveBuy`), '' where the buy box leaves
/// them out (`noDispatch`, not sold here) or they draw nothing.
pub fn breaks_inner(pdp: &Pdp) -> String {
    match &pdp.l.breaks {
        Some(b) if !pdp.no_dispatch() && !pdp.input().not_sold_here => super::product_breaks::cards(b, pdp),
        _ => String::new(),
    }
}

/// `BlocksPdpBuy` with `full` (`BlocksPdpBuyFull`), else the compact buttons as inside a
/// Product block. The compact ones with a Quantity breaks deal (its cards above, its tier on the
/// button) hand back.
pub fn buy_block(p: &Props, pdp: &Pdp, cx: Cx<'_>, out: &mut String) {
    if !yes(p, "full") {
        if pdp.l.breaks.is_some() {
            cx.skip("BlocksBuyButtons:compact-breaks");
            return;
        }
        out.push_str(&format!("<div class=\"{}\" data-slot=\"buy-buttons\">{}</div>", super::product_kit::BUY_ROOT, super::product_kit::buy_inner(p, pdp)));
        return;
    }
    // In a market the cards' script converts as React's does (`m` in `product_breaks::client`);
    // a currency it has no locale for stays with Next.
    if let (Some(b), Some(p)) = (&pdp.l.breaks, &pdp.input().pricing) {
        if crate::pages::render::main_product::breaks::market_json(p, &super::product_breaks::variants(b, pdp.l)).is_none() {
            cx.skip("BlocksBuyButtons:breaks-market");
            return;
        }
    }
    out.push_str(&format!("<div class=\"{}\" data-slot=\"buy-buttons\">{}{}</div>", esc(LIT_BUY), breaks_inner(pdp), buy_inner(p, pdp)));
}

// ---- Specs, trust, folds ----

/// `ProductSpecGrid`.
fn spec_grid(fields: &std::collections::BTreeMap<String, crate::pages::render::main_product::FieldText>, lines: &str) -> String {
    let cells = spec_cells(fields, lines);
    if cells.is_empty() {
        return String::new();
    }
    let mut out = String::from("<div class=\"spec-grid\">");
    for c in &cells {
        if let Some(g) = &c.group {
            out.push_str(&format!("<p class=\"spec-grid__group\">{}</p>", esc(g)));
        }
        out.push_str(&format!(
            "<div class=\"spec-grid__item\">{}<span class=\"spec-grid__text\"><span class=\"spec-grid__label\">{}</span><span class=\"spec-grid__value\">{}</span></span></div>",
            if is_icon_name(&c.icon) { format!("<span class=\"spec-grid__icon\">{}</span>", icon(&c.icon, 20)) } else { String::new() },
            esc(&c.label),
            esc(&c.value)
        ));
    }
    out.push_str("</div>");
    out
}

/// `KitProductSpecs`: nothing for a product with none of the details.
pub fn specs_block(p: &Props, pdp: &Pdp, out: &mut String) {
    let grid = spec_grid(&pdp.product().fields, str_of(p, "lines"));
    if !grid.is_empty() {
        out.push_str(&format!("<div class=\"w-full empty:hidden {LIT_SPECS}\">", LIT_SPECS = esc(LIT_SPECS)));
        out.push_str(&grid);
        out.push_str("</div>");
    }
}

/// The trust part (`ProductTrustBadges`, grid): dispatch tiles stand down with `noDispatch`.
pub fn trust_inner(p: &Props, pdp: &Pdp) -> String {
    let product = pdp.product();
    trust_html(p, pdp.no_dispatch(), &product.title, &product.handle)
}

/// `KitProductTrust` with no product around it (`useBuyState` empty: no dispatch, no name).
pub fn trust_alone(p: &Props, out: &mut String) {
    out.push_str(&format!("<div class=\"{}\">{}</div>", esc(&trust_class()), trust_html(p, true, "", "")));
}

/// The tiles and the WhatsApp row for a product's name and handle (the server knows no origin).
fn trust_html(p: &Props, no_dispatch: bool, title: &str, handle: &str) -> String {
    let ask_label = str_of(p, "askLabel");
    let wa = if ask_label.is_empty() { None } else { whatsapp_href(str_of(p, "askNumber"), str_of(p, "askMessage"), title, &format!("/products/{handle}")) };
    let tiles: Vec<(&str, &str)> = p
        .get("tiles")
        .and_then(Json::as_array)
        .map(|a| a.iter().map(|t| (t.get("icon").and_then(Json::as_str).unwrap_or(""), t.get("label").and_then(Json::as_str).unwrap_or(""))).collect())
        .unwrap_or_default();
    let visible: Vec<&(&str, &str)> = tiles
        .iter()
        .filter(|(_, l)| {
            let lower = l.to_lowercase();
            has_copy(l) && !(no_dispatch && (lower.contains("dispatch") || lower.contains("ships")))
        })
        .collect();
    if visible.is_empty() && wa.is_none() {
        return String::new();
    }
    let mut out = String::from("<div class=\"trust-badges trust-badges--grid\">");
    for (ic, label) in visible {
        out.push_str(&format!(
            "<div class=\"trust-badges__item\"><span class=\"trust-badges__icon\">{}</span><span class=\"trust-badges__label\">{}</span></div>",
            icon(if is_icon_name(ic) { ic } else { "check" }, 20),
            esc(label)
        ));
    }
    if let Some(h) = wa {
        out.push_str(&format!(
            "<a class=\"trust-badges__item trust-badges__item--ask\" href=\"{}\" target=\"_blank\" rel=\"noopener\"><span class=\"trust-badges__icon\">{}</span><span class=\"trust-badges__label\">{}</span>{}</a>",
            esc(&h),
            icon("whatsapp", 20),
            esc(ask_label),
            icon("arrow", 14)
        ));
    }
    out.push_str("</div>");
    out
}

/// `KitProductTrust`.
pub fn trust_block(p: &Props, pdp: &Pdp, out: &mut String) {
    out.push_str(&format!("<div class=\"{}\">{}</div>", esc(&trust_class()), trust_inner(p, pdp)));
}

enum Body {
    Rows(Vec<SpecRow>),
    Html(String),
}

const SHEET_OMITS: [&str; 2] = ["dimensions", "weight"];

/// `KitProductFolds` over `ProductAccordions`.
pub fn folds_block(p: &Props, pdp: &Pdp, cx: Cx<'_>, out: &mut String) {
    folds_with(p, &pdp.product().fields, &pdp.input().policy_panels, cx, out)
}

/// `KitProductFolds` off a product page (`fieldsOf(meta)` and the policy panels are the page's:
/// none), inside a Product block or with no product.
pub fn folds_alone(p: &Props, cx: Cx<'_>, out: &mut String) {
    folds_with(p, &std::collections::BTreeMap::new(), &[], cx, out)
}

fn folds_with(p: &Props, fields: &std::collections::BTreeMap<String, crate::pages::render::main_product::FieldText>, page_panels: &[crate::pages::render::main_product::PolicyPanel], cx: Cx<'_>, out: &mut String) {
    let spec_lines = str_of(p, "specLines");
    let mut shown: Vec<(String, Body)> = vec![];
    for r in p.get("rows").and_then(Json::as_array).map(Vec::as_slice).unwrap_or(&[]) {
        let title = r.get("title").and_then(Json::as_str).unwrap_or("");
        if !has_copy(title) {
            continue;
        }
        let key = crate::pages::render::main_product::html::js_trim(r.get("field").and_then(Json::as_str).unwrap_or(""));
        let field = if key.is_empty() { None } else { fields.get(key) };
        if key == "specification" {
            if let Some(f) = field.filter(|f| f.text.contains(':')) {
                shown.push((title.into(), Body::Rows(spec_rows(&f.text))));
                continue;
            }
            let sheet = spec_table(fields, spec_lines, &SHEET_OMITS);
            if !sheet.is_empty() {
                shown.push((title.into(), Body::Rows(sheet)));
                continue;
            }
        }
        if let Some(f) = field {
            shown.push((title.into(), Body::Html(f.html.clone())));
            continue;
        }
        match r.get("text") {
            // `richtextNode` hands a number on as it is (`hasCopy`): `RichCopy` writes its text.
            Some(Json::Number(x)) => {
                shown.push((title.into(), Body::Html(super::html::num(x.as_f64().unwrap_or(f64::NAN)))));
                continue;
            }
            // `true` would be an empty body div; `false` is no copy.
            Some(Json::Bool(true)) => {
                cx.skip("KitProductFolds:richtext");
                return;
            }
            _ => {}
        }
        match rich_node(r.get("text")) {
            // Written copy the sanitiser empties is still a `RichHtml` element (`hasCopy`): the
            // row is drawn, with no body (`RichHtml` draws nothing for empty HTML).
            Ok(Some(h)) => shown.push((title.into(), Body::Html(h))),
            Ok(None) => {}
            Err(()) => {
                cx.skip("KitProductFolds:richtext");
                return;
            }
        }
    }
    let panels: &[crate::pages::render::main_product::PolicyPanel] = if super::html::no(p, "policies") { &[] } else { page_panels };
    let written: Vec<String> = shown.iter().map(|(t, _)| t.to_lowercase()).collect();
    let policies: Vec<_> = panels
        .iter()
        .filter(|pp| {
            let first = pp.title.split(' ').next().unwrap_or("").to_lowercase();
            !written.iter().any(|t| t.contains(&first))
        })
        .collect();
    out.push_str(&format!("<div class=\"w-full empty:hidden {}\">", esc(LIT_FOLDS)));
    let summary = |t: &str| format!("<summary class=\"product-accordion__summary\"><span class=\"product-accordion__title\">{}</span><span class=\"product-accordion__toggle\" aria-hidden=\"true\"></span></summary>", esc(t));
    if !shown.is_empty() || !policies.is_empty() {
        for (title, body) in &shown {
            out.push_str("<details class=\"product-accordion\">");
            out.push_str(&summary(title));
            match body {
                Body::Rows(rows) => {
                    out.push_str("<div class=\"product-accordion__body rte\"><dl class=\"spec-table__list spec-table__list--rows\">");
                    for r in rows {
                        out.push_str(&format!(
                            "<div class=\"spec-table__row\">{}<dd class=\"spec-table__value\">{}{}</dd></div>",
                            if r.label.is_empty() { String::new() } else { format!("<dt class=\"spec-table__label\">{}</dt>", esc(&r.label)) },
                            esc(&r.value),
                            if r.sub.is_empty() { String::new() } else { format!("<span class=\"spec-table__note\">{}</span>", esc(&r.sub)) }
                        ));
                    }
                    out.push_str("</dl></div>");
                }
                Body::Html(h) if !h.is_empty() => out.push_str(&format!("<div class=\"product-accordion__body rte\">{h}</div>")),
                Body::Html(_) => {}
            }
            out.push_str("</details>");
        }
        for pp in policies {
            out.push_str(&format!(
                "<details class=\"product-accordion\">{}<div class=\"product-accordion__body rte\"><p>{}</p><p><a href=\"{}\" class=\"link\">{}</a></p></div></details>",
                summary(&pp.title),
                esc(&pp.text),
                esc(&pp.href),
                esc(&pp.link_label)
            ));
        }
    }
    out.push_str("</div>");
}
