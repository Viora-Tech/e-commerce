//! The kit's Product block (`KitProduct`, `components/blocks-kit/kit-product.tsx` over
//! `KitProductScope`): one chosen product sold on any page with the product page's own blocks,
//! each reading this product instead of the page's. Its data is the product page's load
//! (`main_product::load::load_chosen`, by block id in `Content::chosen`), drawn with the product
//! page's writers (`product_parts.rs`) where React draws the same, and here for the looks only a
//! Product block uses on "Waimers native v2": the plain gallery (`BlocksPdpGallery`, framed or
//! not, with its rail and zoom), the button and swatch pickers (`BlocksPdpVariants`), the compact
//! buy buttons (`BlocksPdpBuy` without `full`), Share (`BlocksPdpShare`), the Product picture
//! (`KitProductPicture`) and link (`KitProductLink`).
//!
//! What the scope leaves out (`selling` is the product page's only): no UPI line, EMI strip or
//! Quantity breaks; no rating (`rating={null}`); no description or fields. So the EMI strip and
//! UPI line draw nothing, nor does the spec sheet off a product page (it reads the page's fields);
//! the stock bar (`KitProductStock`) and trust tiles follow the picked variant; the folds show
//! their written rows. Other blocks that read the product page's data inside a Product (trail;
//! the spec sheet and folds on a product page), and the looks with their own page script (lit
//! gallery, soft picker, full buttons), hand back (`blocks:KitProduct:<Type>`). A product with a variant that cannot be
//! bought hands back when the Back in stock form may show (`blocks:BlocksBuyButtons:notify`); with
//! every variant purchasable React never draws that form, so the buttons are drawn here.
//!
//! The browser part (`product_kit_script.js`, data from `script_body`): each variant's
//! variant-dependent parts written ahead, swapped in on a pick, the quantity stepper, Add to
//! cart, the gallery's slide, arrows, thumbnails, swipe and zoom, the Share links.

use super::content::Content;
use super::html::{attr, bk, esc, s, yes};
use super::product::{Pdp, CHOSEN};
use super::product_parts as parts;
use super::{Cx, Props};
use crate::pages::render::main_product::html::icon;
use crate::pages::render::main_product::load::Loaded;
use crate::pages::render::main_product::{PlainImage, PlainProduct, PlainVariant};
use serde_json::{json, Value as Json};

// ---- Copy (`blocksProductContent.ui`) ----

const ADD: &str = "Add to cart";
const BUY_NOW: &str = "Buy it now";
const SOLD_OUT: &str = "Sold out";
const COMING_SOON: &str = "Coming soon";
const NOT_SOLD_HERE: &str = "Not available in your country";
const UNAVAILABLE: &str = "Unavailable";
const PREVIOUS: &str = "Previous picture";
const NEXT: &str = "Next picture";
const ZOOM_LABEL: &str = "Zoom picture";
const CLOSE: &str = "Close";
const COPY_LINK: &str = "Copy link";
const SHARE_LABEL: &str = "Share";

// ---- Looks (`blocks-pdp-styles.ts`, `product-piece-styles.ts`) ----

pub const KIT_SLOT: &str = "flex min-w-0 flex-col [&_[data-block-id^=BlocksVariantPicker]:empty]:hidden!";

mod g {
    pub const ROOT: &str = "flex w-full min-w-0 flex-col gap-3";
    pub const TRACK: &str = "flex w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain rounded-(--radius) bg-(--muted) [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
    pub const SLIDE: &str = "relative w-full shrink-0 snap-center overflow-hidden";
    pub const MEDIA: &str = "[&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover";
    pub const NATURAL: &str = "[&_img]:object-contain";
    pub const ZOOM_BUTTON: &str = "absolute inset-0 z-[1] cursor-zoom-in border-0! bg-transparent! p-0 focus-visible:outline-2 focus-visible:outline-(--ring)";
    pub const STACKED: &str = "hidden md:grid md:grid-cols-2 md:gap-3";
    pub const STACKED_ITEM: &str = "relative overflow-hidden rounded-(--radius) bg-(--muted)";
    pub const THUMBS: &str = "flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]";
    pub const THUMB: &str = "relative size-16 shrink-0 overflow-hidden rounded-(--radius)! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! bg-(--muted)! p-0 [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover";
    pub const THUMB_ON: &str = "border-(--foreground)!";
    pub const THUMB_OFF: &str = "border-transparent! opacity-70 hover:opacity-100";
    pub const DOTS: &str = "flex justify-center gap-1.5 md:hidden";
    pub const DOT: &str = "size-1.5 rounded-full bg-(--muted-foreground)/40";
    pub const DOT_ON: &str = "size-1.5 rounded-full bg-(--foreground)";
    pub const PLACEHOLDER: &str = "flex aspect-square w-full items-center justify-center rounded-(--radius) bg-(--muted) text-(--muted-foreground) [&_svg]:size-16";
    pub fn ratio(r: &str) -> &'static str {
        match r {
            "natural" | "portrait" => "aspect-[4/5]",
            "wide" => "aspect-[4/3]",
            _ => "aspect-square",
        }
    }
}

mod frame {
    pub const ROOT: &str = "gap-4!";
    pub const STAGE: &str = "group/stage relative after:pointer-events-none after:absolute after:inset-0 after:rounded-(--radius) after:border after:border-solid after:border-(--border) after:content-[\"\"]";
    pub const TRACK: &str = "bg-(--background)!";
    pub const DOTS: &str = "pt-6 -mb-3.25! gap-2!";
    pub const CONTAIN: &str = "[&_img]:size-full! [&_img]:object-contain!";
    pub const NAV: &str = "absolute! top-1/2 z-[3] inline-flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full! border! border-solid! border-(--border)! bg-(--background)! p-0! text-(--foreground)! opacity-0 transition-[opacity,background-color,color] group-hover/stage:opacity-100 focus-visible:opacity-100 hover:bg-(--foreground)! hover:text-(--background)! disabled:opacity-0! group-hover/stage:disabled:opacity-30! max-md:hidden";
}

mod rail {
    pub const ROOT: &str = "hidden min-w-0 items-center gap-2 md:flex";
    pub const STRIP: &str = "flex min-w-0 flex-1 gap-3 overflow-x-auto p-[0.1875rem] [mask-image:linear-gradient(to_right,#000_calc(100%-2.25rem),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
    pub const THUMB: &str = "relative size-20 shrink-0 cursor-pointer overflow-hidden rounded-(--radius)! border! border-solid! border-transparent! bg-(--border)! p-0! transition-opacity [&_img]:size-full! [&_img]:object-cover";
    pub const ON: &str = "shadow-[0_0_0_2px_var(--primary)]!";
    pub const OFF: &str = "opacity-60 hover:border-(--foreground)! hover:opacity-100";
}

mod zoom {
    pub const DIALOG: &str = "m-auto h-dvh max-h-none w-dvw max-w-none border-0 bg-(--background) p-0 backdrop:bg-black/60 [&_img]:size-full [&_img]:object-contain";
    pub const CLOSE: &str = "absolute top-4 right-4 z-[1] inline-flex size-10 items-center justify-center rounded-full border-0! bg-(--muted)! text-(--foreground)";
}

mod fine {
    pub const OPTION: &str = "m-0 flex min-w-0 flex-col border-0 p-0";
    pub const LEGEND: &str = "mb-2! flex items-baseline gap-2 p-0 text-sm text-(--foreground)";
    pub const NAME: &str = "font-medium tracking-[0.01em] uppercase";
    pub const CHOSEN: &str = "text-(--muted-foreground)";
    pub const SWATCHES: &str = "flex flex-wrap gap-3";
    pub const BUTTON: &str = "inline-flex h-11 min-w-12 cursor-pointer items-center justify-center rounded-(--radius)! border! border-solid! px-3! text-sm! transition-[background-color,border-color,color]";
    pub const GONE: &str = "line-through";
    pub const GONE_OFF: &str = "text-(--muted-foreground)!";
    pub const SWATCH: &str = "relative inline-flex size-9 cursor-pointer items-center justify-center overflow-visible rounded-full! border! border-solid! bg-transparent! p-0! transition-[border-color,box-shadow]";
    pub const SWATCH_ON: &str = "border-(--primary)! shadow-[0_0_0_2px_var(--background),0_0_0_3px_var(--primary)]!";
    pub const SWATCH_GONE: &str = "opacity-55 [&>span]:after:absolute [&>span]:after:top-1/2 [&>span]:after:left-1/2 [&>span]:after:h-0.5 [&>span]:after:w-[142%] [&>span]:after:-translate-1/2 [&>span]:after:-rotate-45 [&>span]:after:bg-(--foreground) [&>span]:after:shadow-[0_-1px_0_var(--background),0_1px_0_var(--background)] [&>span]:after:content-['']";
    pub const FILL: &str = "relative inline-flex size-full items-center justify-center overflow-hidden rounded-full text-[0.625rem] [&_img]:size-full! [&_img]:object-cover! font-semibold text-(--muted-foreground) uppercase";
}

mod variants {
    pub const ROOT: &str = "flex flex-col gap-4";
    pub const OPTION: &str = "m-0 flex min-w-0 flex-col gap-2 border-0 p-0";
    pub const LEGEND: &str = "p-0 text-sm text-(--muted-foreground)";
    pub const CHOSEN: &str = "font-medium text-(--foreground)";
    pub const BUTTONS: &str = "flex flex-wrap gap-2";
    pub const BUTTON: &str = "inline-flex h-10 min-w-12 items-center justify-center rounded-(--radius)! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! px-4 text-sm font-medium transition-[background-color,border-color,color]";
    pub const ON: &str = "border-(--foreground)! bg-(--foreground)! text-(--background)!";
    pub const OFF: &str = "border-(--border)! bg-transparent! text-(--foreground)! hover:border-(--foreground)!";
    pub const GONE: &str = "line-through opacity-50";
    pub const SWATCH: &str = "relative inline-flex size-9 items-center justify-center rounded-full! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! bg-transparent! p-0.5 transition-[border-color]";
    pub const SWATCH_FILL: &str = "inline-flex size-full items-center justify-center rounded-full bg-(--muted) text-[0.625rem] font-semibold text-(--muted-foreground) uppercase";
    pub const SELECT: &str = "h-10 w-full rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) bg-transparent px-3 text-sm text-(--foreground)";
}

mod buy {
    pub const ROOT: &str = "flex w-full flex-col gap-3";
    pub const ROW: &str = "flex w-full flex-wrap gap-3";
    pub const GROW: &str = "flex-[1_1_10.75rem]";
    pub const FULL: &str = "w-full";
    pub const STEPPER: &str = "inline-flex h-10 shrink-0 items-center rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input)";
    pub const PILL: &str = "h-12! rounded-full! border! border-solid! border-(--border)!";
    pub const STEP_TALL: &str = "h-full! cursor-pointer disabled:opacity-100!";
    pub const COUNT_TALL: &str = "text-base!";
    pub const DARK: &str = "h-14! gap-2! px-6! text-sm! font-(family-name:--font-heading)! font-semibold! tracking-[0.01em]! uppercase! border! border-solid! border-(--foreground)! bg-(--foreground)! text-(--background)! hover:bg-(--background)! hover:text-(--foreground)!";
    pub const STEP: &str = "inline-flex size-10 items-center justify-center border-0! bg-transparent! text-lg text-(--foreground) disabled:opacity-40";
    pub const COUNT: &str = "w-10 border-0 bg-transparent text-center text-sm text-(--foreground) [appearance:textfield]";
    pub const ERROR: &str = "text-sm text-[color-mix(in_oklab,#dc2626_85%,var(--foreground))]";
}

mod share {
    pub const ROOT: &str = "flex flex-wrap items-center gap-2 text-sm text-(--muted-foreground)";
    pub const PLAIN: &str = "inline-flex size-7 items-center justify-center text-(--foreground)! hover:text-(--primary)!";
    pub const COPY: &str = "h-9 rounded-full! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! border-(--border)! bg-transparent! px-3 text-sm text-(--foreground) hover:border-(--foreground)";
    pub const LINK: &str = "inline-flex size-9 items-center justify-center rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-transparent text-(--foreground) transition-[border-color] hover:border-(--foreground) [&_svg]:size-4";
}

mod pic {
    pub const ROOT: &str = "group/pic relative w-full overflow-hidden";
    pub const GROUND: &str = "rounded-[calc(var(--radius)*2)] bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] p-6 md:p-10";
    pub const BOX: &str = "relative block size-full [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-contain";
    pub const FIRST: &str = "motion-safe:[&_img]:transition-opacity motion-safe:[&_img]:duration-300";
    pub const FADES: &str = "group-hover/pic:[&_img]:opacity-0";
    pub const SECOND: &str = "absolute inset-0 opacity-0 group-hover/pic:opacity-100 motion-safe:transition-opacity motion-safe:duration-300";
    pub fn ratio(r: &str) -> &'static str {
        match r {
            "portrait" => "aspect-[4/5]",
            "wide" => "aspect-video",
            _ => "aspect-square",
        }
    }
}

const SIZES: &str = "(min-width: 64rem) 50vw, 100vw";

// ---- The block ----

/// `KitProduct`: nothing without a product (`resolved` null or unset); else its blocks in the
/// product's scope.
pub fn kit_product(p: &Props, cx: Cx<'_>, out: &mut String) {
    if p.get("resolved").is_none_or(Json::is_null) {
        return;
    }
    let id = s(p, "id").unwrap_or("");
    if cx.page.content.and_then(|c| c.chosen.get(id)).is_none() {
        // Found, but its product was not loaded here (`resolve_products` did not run).
        cx.skip("KitProduct:product");
        return;
    }
    out.push_str(&format!("<div{} data-slot=\"kit-product\" class=\"min-w-0\">", attr("data-block-id", s(p, "id"))));
    let was = CHOSEN.with(|c| c.replace(Some(id.to_string())));
    super::slot(p.get("content"), "div", Some(KIT_SLOT), None, cx, out);
    CHOSEN.with(|c| c.replace(was));
    out.push_str("</div>");
}

/// Whether the Back in stock form could take the buttons' place (`signup`: `showNotify &&
/// notify && blocked === soldOut`). `blocked` is "Sold out" only for a variant that cannot be
/// bought, and a shopper can only pick one of the product's variants: with every variant
/// purchasable React draws the plain buttons whether or not the app is installed, so Rust draws
/// them too and only a product with a variant that cannot be bought hands back.
fn notify_may_show(l: &Loaded) -> bool {
    l.input.product.variants.iter().any(|v| !v.purchasable)
}

/// A product block inside a Product block.
pub fn render_chosen(kind: &str, p: &Props, l: &Loaded, cx: Cx<'_>, out: &mut String) {
    let pdp = Pdp::first(l);
    match kind {
        "BlocksProductTitle" => parts::title_block(p, &pdp, out),
        "BlocksProductPrice" => parts::price_block(p, &pdp, cx, out),
        "BlocksProductRating" => parts::rating_block(p, &pdp, out),
        "BlocksStockNote" => parts::note_block(p, &pdp, cx, out),
        "BlocksProductGallery" if !yes(p, "lit") => match gallery(p, &pdp) {
            Some(h) => out.push_str(&h),
            None => cx.skip("BlocksProductGallery:blur"),
        },
        "BlocksVariantPicker" if s(p, "look") != Some("soft") => out.push_str(&picker(p, &pdp)),
        "BlocksBuyButtons" if !yes(p, "full") => {
            if yes(p, "showNotify") && cx.page.content.is_some_and(|c| c.notify_app) && notify_may_show(l) {
                cx.skip("BlocksBuyButtons:notify");
                return;
            }
            out.push_str(&format!("<div class=\"{}\" data-slot=\"buy-buttons\">{}</div>", BUY_ROOT, buy_inner(p, &pdp)));
        }
        "BlocksProductShare" => share_block(p, &pdp, out),
        "KitProductStock" => parts::stock_block(p, &pdp, out),
        // `KitProductScope` hands its blocks no `selling`: the EMI strip and the UPI line draw
        // nothing (`Strip` unset, `!selling`).
        "KitProductEmi" | "KitProductUpi" => {}
        // The spec sheet and the rows read the page's product fields and policies
        // (`fieldsOf(meta)`, `productPage.policyPanels`), not the block's product: a product
        // page's, none elsewhere.
        "KitProductSpecs" => match cx.page.product {
            Some(page) => parts::specs_block(p, &Pdp::first(page), out),
            None => {}
        },
        // The tiles follow the picked variant (no dispatch promise while it cannot be sent).
        "KitProductTrust" => parts::trust_block(p, &pdp, out),
        "KitProductFolds" => match cx.page.product {
            Some(page) => parts::folds_block(p, &Pdp::first(page), cx, out),
            None => parts::folds_alone(p, cx, out),
        },
        _ => cx.skip(&format!("KitProduct:{kind}")),
    }
}

/// `KitProductPicture` / `KitProductLink` inside a Product block.
pub fn piece(kind: &str, p: &Props, l: &Loaded, out: &mut String) {
    let pdp = Pdp::first(l);
    match kind {
        "KitProductPicture" => {
            if let Some(inner) = picture_inner(p, &pdp) {
                out.push_str(&format!("<div{} class=\"{}\">{inner}</div>", attr("data-block-id", s(p, "id")), esc(&picture_class(p))));
            }
        }
        _ => {
            let mut props = p.clone();
            props.remove("editing");
            props.insert("href".into(), Json::String(format!("/products/{}", pdp.product().handle)));
            super::layout::button_block(&props, out);
        }
    }
}

// ---- Pictures (`picture.tsx`) ----

/// `NO_BLUR_FILE`.
fn no_blur_file(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let path = lower.split('?').next().unwrap_or("");
    [".png", ".webp", ".gif", ".svg"].iter().any(|e| path.ends_with(e))
}

struct Opts<'a> {
    alt: &'a str,
    sizes: &'a str,
    /// `loading="eager"` (else lazy).
    eager: bool,
    /// `fetchPriority`, when set.
    fetch: Option<&'a str>,
    aria_hidden: bool,
    /// `placeholder` (a blur under an eager picture).
    blur: bool,
}

/// `Picture` with `fill` over a product image, or None where React draws a ThumbHash blur.
fn picture(img: &PlainImage, o: Opts) -> Option<String> {
    if o.blur && o.eager {
        if let Some(hash) = img.thumbhash.as_deref().filter(|h| !h.is_empty() && !no_blur_file(&img.url)) {
            use base64::Engine;
            let see_through = base64::engine::general_purpose::STANDARD.decode(hash).ok().map(|b| b.get(2).copied().unwrap_or(0) & 0x80 != 0);
            if see_through == Some(false) {
                return None;
            }
        }
    }
    let mut widths: Vec<(f64, &crate::pages::render::main_product::ImageCopy)> = img
        .variants
        .iter()
        .flatten()
        .filter_map(|(k, v)| {
            let t = crate::pages::render::main_product::html::js_trim(k);
            let w: f64 = if t.is_empty() { 0.0 } else { t.parse().ok()? };
            w.is_finite().then_some((w, v))
        })
        .collect();
    widths.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
    let has = img.variants.as_ref().is_some_and(|v| !v.is_empty());
    let widest = widths.last().map(|x| x.0).unwrap_or(0.0);
    let original = img.width.filter(|w| *w != 0 && (*w as f64) > widest);
    let src = if !has || original.is_some() { img.url.as_str() } else { widths.last().map(|x| x.1.webp.as_str()).unwrap_or(&img.url) };
    let tag = format!(
        "<img src=\"{}\" alt=\"{}\" loading=\"{}\"{} sizes=\"{}\"{}/>",
        esc(src),
        esc(o.alt),
        if o.eager { "eager" } else { "lazy" },
        o.fetch.map(|f| format!(" fetchPriority=\"{f}\"")).unwrap_or_default(),
        esc(o.sizes),
        if o.aria_hidden { " aria-hidden=\"true\"" } else { "" }
    );
    if !has {
        return Some(tag);
    }
    let set = |avif: bool| {
        let mut e: Vec<String> = widths.iter().map(|(w, c)| format!("{} {}w", if avif { &c.avif } else { &c.webp }, super::html::num(*w))).collect();
        if let Some(w) = original {
            e.push(format!("{} {w}w", img.url));
        }
        e.join(", ")
    };
    Some(format!(
        "<picture style=\"display:contents\"><source type=\"image/avif\" srcSet=\"{}\" sizes=\"{}\"/><source type=\"image/webp\" srcSet=\"{}\" sizes=\"{}\"/>{tag}</picture>",
        esc(&set(true)),
        esc(o.sizes),
        esc(&set(false)),
        esc(o.sizes)
    ))
}

fn alt_of<'a>(img: &'a PlainImage, title: &'a str) -> &'a str {
    img.alt.as_deref().filter(|a| !a.is_empty()).unwrap_or(title)
}

fn thumb_pic(img: &PlainImage, sizes: &str) -> String {
    if img.is_video() {
        return String::new();
    }
    picture(img, Opts { alt: "", sizes, eager: false, fetch: None, aria_hidden: true, blur: true }).unwrap_or_default()
}

// ---- Gallery (`BlocksPdpGallery`, not lit) ----

/// `GalleryMedia`, or None where the picture would have a blur.
fn media(img: &PlainImage, eager: bool, title: &str, zoom: bool) -> Option<String> {
    if img.is_video() {
        return Some(format!("<video src=\"{}\" class=\"absolute inset-0 size-full object-cover\" muted=\"\" loop=\"\" playsInline=\"\" autoPlay=\"\"></video>", esc(&img.url)));
    }
    let pic = picture(img, Opts { alt: alt_of(img, title), sizes: SIZES, eager, fetch: Some(if eager { "high" } else { "auto" }), aria_hidden: false, blur: true })?;
    let button = if zoom { format!("<button type=\"button\" class=\"{}\" aria-label=\"{ZOOM_LABEL}\"></button>", g::ZOOM_BUTTON) } else { String::new() };
    Some(format!("{pic}{button}"))
}

fn gallery_class(p: &Props) -> String {
    if yes(p, "framed") {
        format!("{} {}", g::ROOT, frame::ROOT)
    } else {
        g::ROOT.to_string()
    }
}

/// The gallery for the picked variant (its picture order and `slide`), or None for a blur.
pub fn gallery(p: &Props, pdp: &Pdp) -> Option<String> {
    let order = pdp.order();
    let slide = pdp.slide(&order);
    let images: Vec<&PlainImage> = order.iter().map(|&i| &pdp.product().images[i]).collect();
    if images.is_empty() {
        return Some(format!("<div class=\"{}\">{}</div>", esc(g::PLACEHOLDER), super::card::IMAGE_PLACEHOLDER));
    }
    Some(format!("<div class=\"{}\" data-slot=\"product-gallery\">{}</div>", esc(&gallery_class(p)), gallery_inner(p, pdp.product(), &images, slide)?))
}

/// The gallery's inside for these pictures with picture `slide` on show.
fn gallery_inner(p: &Props, product: &PlainProduct, images: &[&PlainImage], slide: usize) -> Option<String> {
    let layout = if s(p, "layout") == Some("stacked") { "stacked" } else { "thumbnails" };
    let ratio = s(p, "ratio").unwrap_or("square");
    let zoom = !super::html::no(p, "zoom");
    let framed = yes(p, "framed");
    let title = product.title.as_str();
    let many = images.len() > 1;
    let boxed = format!("{} {} {}{}", g::ratio(ratio), g::MEDIA, if ratio == "natural" { g::NATURAL } else { "" }, if framed { format!(" {}", frame::CONTAIN) } else { String::new() });
    let mut out = String::new();
    if layout == "stacked" {
        out.push_str(&format!("<div class=\"{}\">", g::STACKED));
        for (i, img) in images.iter().enumerate() {
            out.push_str(&format!("<div class=\"{}\">{}</div>", esc(&format!("{} {boxed}", g::STACKED_ITEM)), media(img, i < 2, title, zoom)?));
        }
        out.push_str("</div>");
    }
    let mut swipe = format!(
        "<div class=\"{}\">",
        esc(&format!("{} {}{}", g::TRACK, if layout == "stacked" { "md:hidden" } else { "" }, if framed { format!(" {}", frame::TRACK) } else { String::new() }))
    );
    for (i, img) in images.iter().enumerate() {
        swipe.push_str(&format!("<div class=\"{}\">{}</div>", esc(&format!("{} {boxed}", g::SLIDE)), media(img, i == 0 && !framed, title, zoom)?));
    }
    swipe.push_str("</div>");
    if framed {
        out.push_str(&format!("<div class=\"{}\">{swipe}", esc(frame::STAGE)));
        if many {
            for step in [-1i64, 1] {
                let to = slide as i64 + step;
                let arrow = icon("arrow", 16);
                out.push_str(&format!(
                    "<button type=\"button\" class=\"{}\" aria-label=\"{}\"{}>{}</button>",
                    esc(&format!("{} {}", if step < 0 { "left-4" } else { "right-4" }, frame::NAV)),
                    if step < 0 { PREVIOUS } else { NEXT },
                    if to < 0 || to >= images.len() as i64 { " disabled=\"\"" } else { "" },
                    if step < 0 { format!("<span class=\"inline-flex rotate-180\">{arrow}</span>") } else { format!("<span class=\"inline-flex\">{arrow}</span>") }
                ));
            }
        }
        out.push_str("</div>");
    } else {
        out.push_str(&swipe);
    }
    if many {
        out.push_str(&format!("<div class=\"{}\" aria-hidden=\"true\">", esc(&if framed { format!("{} {}", g::DOTS, frame::DOTS) } else { g::DOTS.to_string() })));
        for i in 0..images.len() {
            out.push_str(&format!("<span class=\"{}\"></span>", esc(if i == slide { g::DOT_ON } else { g::DOT })));
        }
        out.push_str("</div>");
    }
    let n = images.len();
    if framed && many {
        out.push_str(&format!("<div class=\"{}\"><div class=\"{}\">", rail::ROOT, esc(rail::STRIP)));
        for (i, img) in images.iter().enumerate() {
            out.push_str(&format!(
                "<button type=\"button\" class=\"{}\" aria-label=\"Picture {} of {n}\" aria-current=\"{}\">{}</button>",
                esc(&format!("{} {}", rail::THUMB, if i == slide { rail::ON } else { rail::OFF })),
                i + 1,
                i == slide,
                thumb_pic(img, "5rem")
            ));
        }
        out.push_str("</div></div>");
    }
    if layout == "thumbnails" && !framed && many {
        out.push_str(&format!("<div class=\"{} hidden md:flex\">", esc(g::THUMBS)));
        for (i, img) in images.iter().enumerate() {
            out.push_str(&format!(
                "<button type=\"button\" class=\"{}\" aria-label=\"Picture {} of {n}\" aria-current=\"{}\">{}</button>",
                esc(&format!("{} {}", g::THUMB, if i == slide { g::THUMB_ON } else { g::THUMB_OFF })),
                i + 1,
                i == slide,
                thumb_pic(img, "4rem")
            ));
        }
        out.push_str("</div>");
    }
    if zoom {
        out.push_str(&format!(
            "<dialog class=\"{}\" aria-label=\"{}\"><button type=\"button\" class=\"{}\" aria-label=\"{CLOSE}\">×</button></dialog>",
            esc(zoom::DIALOG),
            esc(title),
            esc(zoom::CLOSE)
        ));
    }
    Some(out)
}

// ---- Variant picker (`BlocksPdpVariants`, not soft) ----

/// `isColourOption`.
fn is_colour_option(name: &str) -> bool {
    let n = crate::pages::render::main_product::html::js_trim(name).to_lowercase();
    matches!(n.as_str(), "color" | "colour" | "colors" | "colours" | "rang" | "shade")
}

/// `withValue`: the value ids `variant` holds, one per option, with `option_id`'s set to `value_id`.
fn with_value(product: &PlainProduct, v: Option<&PlainVariant>, option_id: &str, value_id: &str) -> Vec<String> {
    product
        .options
        .iter()
        .map(|o| {
            if o.id == option_id {
                value_id.to_string()
            } else {
                o.values.iter().find(|x| v.is_some_and(|v| v.option_value_ids.contains(&x.id))).map(|x| x.id.clone()).unwrap_or_default()
            }
        })
        .collect()
}

fn holds(v: &PlainVariant, ids: &[String]) -> bool {
    ids.iter().all(|id| id.is_empty() || v.option_value_ids.contains(id))
}

/// `valueBuyable`.
fn value_buyable(product: &PlainProduct, v: Option<&PlainVariant>, option_id: &str, value_id: &str) -> bool {
    let ids = with_value(product, v, option_id, value_id);
    product.variants.iter().any(|x| x.purchasable && holds(x, &ids))
}

/// `pictureOf`: a value's own picture, the first of a variant that has it.
fn picture_of<'a>(product: &'a PlainProduct, value_id: &str) -> Option<&'a PlainImage> {
    let first = product.variants.iter().filter(|v| v.option_value_ids.iter().any(|x| x == value_id)).flat_map(|v| super::product::variant_image_urls(Some(v))).next()?;
    product.images.iter().find(|i| i.url == first)
}

/// The first letter (`value.slice(0, 1)`, one UTF-16 unit).
fn first_letter(v: &str) -> String {
    let units: Vec<u16> = v.encode_utf16().take(1).collect();
    String::from_utf16(&units).unwrap_or_default()
}

/// The picker block for the picked variant ('' where React draws nothing).
pub fn picker(p: &Props, pdp: &Pdp) -> String {
    let product = pdp.product();
    if product.variants.len() <= 1 || !product.options.iter().any(|o| !o.values.is_empty()) {
        return String::new();
    }
    format!("<div class=\"{}\" data-slot=\"variant-picker\">{}</div>", variants::ROOT, picker_inner(p, pdp))
}

/// The picker's options (inside its root).
pub fn picker_inner(p: &Props, pdp: &Pdp) -> String {
    let product = pdp.product();
    let v = pdp.v;
    let look = s(p, "look").unwrap_or("buttons");
    let fine = yes(p, "fine");
    let mut out = String::new();
    for o in product.options.iter().filter(|o| !o.values.is_empty()) {
        let chosen = o.values.iter().find(|x| v.is_some_and(|v| v.option_value_ids.contains(&x.id)));
        let swatches = look == "swatches" && is_colour_option(&o.name);
        out.push_str(&format!("<fieldset class=\"{}\"><legend class=\"{}\">", if fine { fine::OPTION } else { variants::OPTION }, esc(if fine { fine::LEGEND } else { variants::LEGEND })));
        if fine {
            out.push_str(&format!("<span class=\"{}\">{}</span>", esc(fine::NAME), esc(&o.name)));
        } else {
            out.push_str(&esc(&o.name));
        }
        if let Some(c) = chosen {
            if fine {
                out.push_str(&format!("<span class=\"{}\">{}</span>", esc(fine::CHOSEN), esc(&c.value)));
            } else {
                out.push_str(&format!("<span class=\"{}\">{}</span>", esc(variants::CHOSEN), esc(&format!(": {}", c.value))));
            }
        }
        out.push_str("</legend>");
        if look == "dropdown" {
            out.push_str(&format!("<select class=\"{}\" aria-label=\"{}\">", esc(&format!("{} {}", variants::SELECT, bk::FOCUS)), esc(&o.name)));
            let current = chosen.map(|c| c.id.as_str()).unwrap_or("");
            for x in &o.values {
                // Two text nodes side by side: React writes `<!-- -->` between them.
                let suffix = if value_buyable(product, v, &o.id, &x.id) { String::new() } else { format!("<!-- --> ({SOLD_OUT})") };
                out.push_str(&format!("<option value=\"{}\"{}>{}{suffix}</option>", esc(&x.id), if x.id == current { " selected=\"\"" } else { "" }, esc(&x.value)));
            }
            out.push_str("</select>");
        } else {
            out.push_str(&format!("<div class=\"{}\">", if fine && swatches { fine::SWATCHES } else { variants::BUTTONS }));
            for x in &o.values {
                let on = chosen.is_some_and(|c| c.id == x.id);
                let gone = !value_buyable(product, v, &o.id, &x.id);
                if swatches {
                    let colour = super::card::swatch_colour(&x.value);
                    let pic = if fine { picture_of(product, &x.id) } else { None };
                    let class = if fine {
                        format!("{} {} {} {}", fine::SWATCH, if on { fine::SWATCH_ON } else { "border-(--border)!" }, if gone { fine::SWATCH_GONE } else { "" }, bk::FOCUS)
                    } else {
                        format!("{} {} {} {}", variants::SWATCH, if on { "border-(--foreground)" } else { "border-(--border)" }, if gone { "opacity-50" } else { "" }, bk::FOCUS)
                    };
                    let style = match (&colour, pic) {
                        (Some(c), None) => format!(" style=\"background:{}\"", esc(c)),
                        _ => String::new(),
                    };
                    let inner = match (pic, &colour) {
                        (Some(img), _) => thumb_pic(img, "2.25rem"),
                        (None, Some(_)) => String::new(),
                        (None, None) => esc(&first_letter(&x.value)),
                    };
                    out.push_str(&format!(
                        "<button type=\"button\" title=\"{v}\" aria-label=\"{v}\" aria-pressed=\"{on}\" class=\"{}\"><span class=\"{}\"{style}>{inner}</span></button>",
                        esc(&class),
                        esc(if fine { fine::FILL } else { variants::SWATCH_FILL }),
                        v = esc(&x.value),
                    ));
                } else {
                    let class = if fine {
                        format!("{} {} {} {} {}", fine::BUTTON, if on { variants::ON } else { variants::OFF }, if gone { fine::GONE } else { "" }, if gone && !on { fine::GONE_OFF } else { "" }, bk::FOCUS)
                    } else {
                        format!("{} {} {} {}", variants::BUTTON, if on { variants::ON } else { variants::OFF }, if gone { variants::GONE } else { "" }, bk::FOCUS)
                    };
                    out.push_str(&format!("<button type=\"button\" aria-pressed=\"{on}\" class=\"{}\">{}</button>", esc(&class), esc(&x.value)));
                }
            }
            out.push_str("</div>");
        }
        out.push_str("</fieldset>");
    }
    out
}

// ---- Buy buttons (`BlocksPdpBuy`, compact) ----

/// `variantOnPreorder`.
fn on_preorder(pdp: &Pdp) -> bool {
    pdp.input().preorder.is_some() && pdp.v.is_none_or(|v| v.preorder && v.available <= 0)
}

/// What stops a sale: not sold here, coming soon, no variant, sold out.
fn blocked(pdp: &Pdp) -> Option<&'static str> {
    if pdp.input().not_sold_here {
        Some(NOT_SOLD_HERE)
    } else if pdp.launching() {
        Some(COMING_SOON)
    } else {
        match pdp.v {
            None => Some(UNAVAILABLE),
            Some(v) if !v.purchasable => Some(SOLD_OUT),
            _ => None,
        }
    }
}

/// `buttonClass(look)`.
fn button_class(look: &str) -> String {
    let v = match look {
        "dark" => buy::DARK,
        "raised" => super::html::button::RAISED,
        "outline" => super::html::button::OUTLINE,
        _ => super::html::button::DEFAULT,
    };
    format!("{} {v} {}", super::html::button::BASE, bk::FOCUS)
}

fn add_style(p: &Props) -> &str {
    match s(p, "addStyle") {
        Some(a @ ("default" | "dark" | "raised")) => a,
        _ => "outline",
    }
}

/// The class names the scripts read and write on the swipe-row gallery, the compact buttons and
/// the parts they find by class (this block's script and the product page's).
pub fn script_classes() -> Json {
    json!({
        "note": parts::note_class(),
        "stock": parts::stock_class(),
        "trust": parts::trust_class(),
        "track": g::TRACK,
        "thumb": [format!("{} {}", g::THUMB, g::THUMB_ON), format!("{} {}", g::THUMB, g::THUMB_OFF)],
        "rail": [format!("{} {}", rail::THUMB, rail::ON), format!("{} {}", rail::THUMB, rail::OFF)],
        "dot": [g::DOT_ON, g::DOT],
        "error": format!("m-0 {}", buy::ERROR),
        "add": ADD,
    })
}

/// The swipe-row gallery's inside for this variant's picture order (`data-slot` box left out),
/// or None for a product with no pictures (a placeholder with no box) or a blur.
pub fn gallery_inside(p: &Props, pdp: &Pdp) -> Option<String> {
    let order = pdp.order();
    let images: Vec<&PlainImage> = order.iter().map(|&i| &pdp.product().images[i]).collect();
    if images.is_empty() {
        return None;
    }
    gallery_inner(p, pdp.product(), &images, pdp.slide(&order))
}

/// What the scripts need of a variant beyond its parts: its quantity cap, whether a sale is
/// stopped, and whether it sells on pre-order.
pub fn variant_facts(pdp: &Pdp) -> (Option<i64>, bool, bool) {
    let preorder = on_preorder(pdp);
    (parts::quantity_cap(pdp.v, preorder), blocked(pdp).is_some(), preorder)
}

/// The compact buttons' box (`BUY.root`).
pub const BUY_ROOT: &str = buy::ROOT;

/// The buttons' inside (in the `buy::ROOT` box) at quantity 1, idle.
pub fn buy_inner(p: &Props, pdp: &Pdp) -> String {
    let preorder = on_preorder(pdp);
    let cap = parts::quantity_cap(pdp.v, preorder);
    let count = cap.map_or(1, |c| c.min(1));
    let blocked = blocked(pdp);
    let label = match pdp.input().preorder.as_ref().filter(|_| preorder) {
        Some(pre) if !pre.button_label.is_empty() => pre.button_label.as_str(),
        _ => ADD,
    };
    let look = add_style(p);
    let dark = look == "dark" || look == "raised";
    let raised = look == "raised";
    let glyph = if raised { 14 } else { 16 };
    let step = if dark { format!("{} {}", buy::STEP, buy::STEP_TALL) } else { buy::STEP.to_string() };
    let mut out = format!("<div class=\"{}\">", buy::ROW);
    if !super::html::no(p, "showQuantity") && blocked.is_none() {
        out.push_str(&format!(
            "<fieldset class=\"{}\" aria-label=\"Quantity\"><button type=\"button\" class=\"{}\" aria-label=\"Decrease quantity\"{}>{}</button><output class=\"{}\" aria-live=\"polite\">{count}</output><button type=\"button\" class=\"{}\" aria-label=\"Increase quantity\"{}>{}</button></fieldset>",
            esc(&format!("{} {} {}", buy::STEPPER, if dark { buy::PILL } else { "" }, parts::STEPPER_UNDER_BREAKS)),
            esc(&step),
            if count <= 1 { " disabled=\"\"" } else { "" },
            if dark { icon("minus", glyph) } else { "−".into() },
            esc(&if dark { format!("{} {}", buy::COUNT, buy::COUNT_TALL) } else { buy::COUNT.to_string() }),
            esc(&step),
            if cap.is_some_and(|c| count >= c) { " disabled=\"\"" } else { "" },
            if dark { icon("plus", glyph) } else { "+".into() },
        ));
    }
    out.push_str(&format!(
        "<button type=\"button\" class=\"{}\"{} aria-live=\"polite\">{}{}</button></div>",
        esc(&format!("{} {}", button_class(if blocked.is_some() && !dark { "outline" } else { look }), buy::GROW)),
        if blocked.is_some() { " disabled=\"\"" } else { "" },
        if dark && blocked.is_none() { icon("cart", if raised { 18 } else { 16 }) } else { String::new() },
        esc(blocked.unwrap_or(label))
    ));
    if !super::html::no(p, "showBuyNow") && blocked.is_none() && !preorder {
        out.push_str(&format!("<button type=\"button\" class=\"{}\">{BUY_NOW}</button>", esc(&format!("{} {}", button_class(if look == "outline" { "default" } else { "outline" }), buy::FULL))));
    }
    out
}

// ---- Share (`BlocksPdpShare`) ----

/// The networks in their order, with their icons.
fn networks(plain: bool) -> &'static [(&'static str, &'static str)] {
    if plain {
        &[("whatsapp", "whatsapp"), ("x", "twitter"), ("facebook", "facebook"), ("telegram", "telegram")]
    } else {
        &[("whatsapp", "whatsapp"), ("facebook", "facebook"), ("x", "twitter")]
    }
}

/// `BlocksPdpShare`: the links get their addresses in the browser (the page's origin).
pub(super) fn share_block(p: &Props, _pdp: &Pdp, out: &mut String) {
    let label = s(p, "label").unwrap_or("");
    let plain = p.get("plain") == Some(&Json::Bool(true));
    out.push_str(&format!("<div class=\"{}\" data-slot=\"share\">", share::ROOT));
    if !label.is_empty() {
        out.push_str(&format!("<span>{}</span>", esc(label)));
    }
    let named = if label.is_empty() { SHARE_LABEL } else { label };
    for (key, glyph) in networks(plain) {
        out.push_str(&format!(
            "<a target=\"_blank\" rel=\"noopener noreferrer\" class=\"{}\" aria-label=\"{}\">{}</a>",
            esc(if plain { share::PLAIN } else { share::LINK }),
            esc(&format!("{named}: {key}")),
            icon(glyph, 16)
        ));
    }
    if !plain {
        out.push_str(&format!("<button type=\"button\" class=\"{}\" aria-live=\"polite\">{COPY_LINK}</button>", esc(share::COPY)));
    }
    out.push_str("</div>");
}

// ---- Product picture (`KitProductPicture`) ----

fn picture_class(p: &Props) -> String {
    format!("{} {} {}", pic::ROOT, pic::ratio(s(p, "ratio").unwrap_or("square")), if super::html::truthy(p, "ground") { pic::GROUND } else { "" })
}

/// The picture's inside for the picked variant's first (and second) picture, None without one.
pub fn picture_inner(p: &Props, pdp: &Pdp) -> Option<String> {
    let order = pdp.order();
    let images = &pdp.product().images;
    let first = &images[*order.first()?];
    let next = order.get(1).map(|&i| &images[i]).filter(|_| super::html::truthy(p, "second"));
    let sizes = "(min-width: 990px) 55vw, 100vw";
    let one = picture(first, Opts { alt: alt_of(first, &pdp.product().title), sizes, eager: false, fetch: None, aria_hidden: false, blur: false }).unwrap_or_default();
    let mut out = format!("<span class=\"{}\"><span class=\"{}\">{one}</span>", esc(pic::BOX), esc(&format!("{} {}", pic::FIRST, if next.is_some() { pic::FADES } else { "" })));
    if let Some(n) = next {
        let two = picture(n, Opts { alt: "", sizes, eager: false, fetch: None, aria_hidden: false, blur: false }).unwrap_or_default();
        out.push_str(&format!("<span aria-hidden=\"true\" class=\"{}\">{two}</span>", esc(pic::SECOND)));
    }
    out.push_str("</span>");
    Some(out)
}

// ---- The page script ----

/// The parts that follow the picked variant, in the data's order.
const KINDS: [&str; 8] = ["BlocksProductPrice", "BlocksVariantPicker", "BlocksBuyButtons", "BlocksProductGallery", "BlocksStockNote", "KitProductPicture", "KitProductStock", "KitProductTrust"];

/// Every shown block of these kinds inside a Product block's slot (not inside another Product).
fn inside<'j>(v: &'j Json, out: &mut Vec<(&'j str, Props)>) {
    match v {
        Json::Array(a) => a.iter().for_each(|x| inside(x, out)),
        Json::Object(o) => {
            if super::hidden(v) {
                return;
            }
            let kind = o.get("type").and_then(Json::as_str);
            if kind == Some("KitProduct") {
                return;
            }
            if let (Some(k), true) = (kind, o.contains_key("props")) {
                if KINDS.contains(&k) {
                    let props = if k == "KitProductPicture" {
                        let mut p: Props = json!({ "ratio": "square", "ground": true, "second": true }).as_object().cloned().unwrap_or_default();
                        if let Some(saved) = o.get("props").and_then(Json::as_object) {
                            p.extend(saved.clone());
                        }
                        Some(p)
                    } else {
                        super::product::props_of(v)
                    };
                    if let Some(p) = props {
                        out.push((k, p));
                    }
                }
            }
            o.values().for_each(|x| inside(x, out));
        }
        _ => {}
    }
}

/// Every Product block with a chosen product, in page order.
fn products<'j>(v: &'j Json, content: &Content, out: &mut Vec<(&'j str, &'j Json)>) {
    match v {
        Json::Array(a) => a.iter().for_each(|x| products(x, content, out)),
        Json::Object(o) => {
            if super::hidden(v) {
                return;
            }
            if o.get("type").and_then(Json::as_str) == Some("KitProduct") {
                if let Some(id) = v.pointer("/props/id").and_then(Json::as_str).filter(|id| content.chosen.contains_key(*id)) {
                    out.push((id, v.pointer("/props/content").unwrap_or(&Json::Null)));
                }
                return;
            }
            o.values().for_each(|x| products(x, content, out));
        }
        _ => {}
    }
}

/// The Product blocks' script body (no tag), or "" without one.
pub fn script_body(items: &[&[Json]], content: &Content) -> String {
    let mut found = vec![];
    for list in items {
        for item in list.iter() {
            products(item, content, &mut found);
        }
    }
    if found.is_empty() {
        return String::new();
    }
    let mut table: Vec<String> = vec![];
    let mut index = |s: String| -> i64 {
        match table.iter().position(|x| *x == s) {
            Some(i) => i as i64,
            None => {
                table.push(s);
                (table.len() - 1) as i64
            }
        }
    };
    let mut list = serde_json::Map::new();
    for (id, slot) in found {
        let Some(l) = content.chosen.get(id) else { continue };
        let product = &l.input.product;
        if product.variants.is_empty() {
            continue;
        }
        let mut blocks = vec![];
        inside(slot, &mut blocks);
        let first = |k: &str| blocks.iter().find(|(kind, _)| *kind == k).map(|(_, p)| p);
        let first_pdp = Pdp::first(l);
        let first_at = first_pdp.v.and_then(|f| product.variants.iter().position(|v| std::ptr::eq(v, f))).unwrap_or(0);
        let mut vs = vec![];
        for v in &product.variants {
            let pdp = Pdp::with(l, v);
            let order = pdp.order();
            let part = |k: usize| -> Option<String> {
                let p = first(KINDS[k])?;
                match k {
                    0 => parts::price_inner(p, &pdp),
                    1 => Some(picker_inner(p, &pdp)).filter(|_| product.variants.len() > 1),
                    2 => Some(buy_inner(p, &pdp)),
                    3 => {
                        let images: Vec<&PlainImage> = order.iter().map(|&i| &product.images[i]).collect();
                        if images.is_empty() || yes(p, "lit") {
                            None
                        } else {
                            gallery_inner(p, product, &images, 0)
                        }
                    }
                    4 => parts::note_inner(p, &pdp),
                    5 => picture_inner(p, &pdp),
                    6 => parts::stock_inner(p, &pdp),
                    _ => Some(parts::trust_inner(p, &pdp)),
                }
            };
            let ids: Vec<Json> = (0..KINDS.len()).map(|k| part(k).map(|s| json!(index(s))).unwrap_or(json!(-1))).collect();
            let preorder = on_preorder(&pdp);
            vs.push(json!({
                "id": v.id,
                "o": v.option_value_ids,
                "s": pdp.slide(&order),
                "own": !super::product::variant_image_urls(Some(v)).is_empty(),
                "cap": parts::quantity_cap(Some(v), preorder),
                "b": blocked(&pdp).is_some(),
                "pre": preorder,
                "p": ids,
            }));
        }
        let options: Vec<Json> = product.options.iter().filter(|o| !o.values.is_empty()).map(|o| json!({ "id": o.id, "v": o.values.iter().map(|x| x.id.clone()).collect::<Vec<_>>() })).collect();
        let label = l.input.preorder.as_ref().map(|p| p.button_label.clone()).filter(|b| !b.is_empty());
        list.insert(
            id.to_string(),
            json!({ "pid": product.id, "h": product.handle, "t": product.title, "f": first_at, "v": vs, "opts": options, "pre": label }),
        );
    }
    if list.is_empty() {
        return String::new();
    }
    let data = json!({ "s": table, "k": list, "c": script_classes() });
    let data = data.to_string().replace('<', "\\u003c").replace("\u{2028}", "\\u2028").replace("\u{2029}", "\\u2029");
    include_str!("product_kit_script.js").replace("__DATA__", &data)
}

#[cfg(test)]
#[path = "product_kit_tests.rs"]
mod tests;
