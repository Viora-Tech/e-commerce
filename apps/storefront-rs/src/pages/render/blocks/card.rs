//! The product card tree of a Blocks theme (`sections/blocks-theme-card.tsx`): the Product card
//! (`BlocksProductCard` → `BlocksCardRoot`) and the blocks inside it that read its product (Card
//! image, badge, wishlist heart, title, rating, price, swatches, Quick add), and the Product grid
//! (`BlocksProductGrid`) that repeats the card tree for every product of a listing.
//!
//! Each writer is the first (server) render of its React component: client state is at its start
//! (no picture under the pointer, nothing saved to the wishlist, Quick add idle), the page has no
//! market (mod.rs hands a market page back) and is not in the theme editor.
use super::html::{bk, button, esc, n, num, s, yes, Style};
use super::{block_defaults, slot, CardProduct, Cx, Media, Props, Writer};
use crate::pages::render::main_product::html::{icon, store_money};
use serde_json::{json, Value as Json};

/// What the blocks inside one product card read (`CardScope`, set by `BlocksCardProvider` around a
/// grid cell and by `BlocksCardRoot` for the card).
pub struct Scope<'a> {
    pub product: &'a CardProduct,
    /// Inside a Product card (`inCard`): card blocks draw only there.
    pub in_card: bool,
    pub ratio: String,
    pub radius: String,
    /// The card sits in a box of its own (`boxed && layout !== 'over'`).
    pub boxed: bool,
    /// The picture's width in its grid (`sizes`).
    pub sizes: String,
}

const SIZES_DEFAULT: &str = "(min-width: 64rem) 25vw, (min-width: 48rem) 33vw, 50vw";

// ---- blocks-card-styles.ts / blocks-look-styles.ts / blocks-commerce-styles.ts ----

const SURFACE_CARD: &str = "border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) bg-(--muted) text-(--foreground) shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.05),0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)] rounded-[calc(var(--radius)*1.5)]";
const GLOW_TOP: &str = "bg-[radial-gradient(90%_70%_at_50%_18%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)]";

fn card_ratio(r: &str) -> &'static str {
    match r {
        "portrait" => "aspect-[4/5]",
        "landscape" => "aspect-[4/3]",
        "tall" => "aspect-[2/3]",
        _ => "aspect-square",
    }
}

fn card_radius(r: &str) -> &'static str {
    match r {
        "theme" => "rounded-(--radius)",
        "none" => "rounded-none",
        "round" => "rounded-[calc(var(--radius)*2+0.5rem)]",
        _ => "",
    }
}

const CARD_ROOT: &str = "group/card relative flex min-w-0 flex-col text-(--foreground) [&_a]:no-underline";
const SLOT_BELOW: &str = "relative flex min-w-0 flex-col gap-3";
const SLOT_OVER: &str = "relative isolate flex min-w-0 flex-1 flex-col justify-end gap-2 overflow-hidden p-4 text-white [--foreground:#fff] [--muted-foreground:rgb(255_255_255/0.8)] [&_[data-card-media]]:absolute! [&_[data-card-media]]:inset-0 [&_[data-card-media]]:-z-10 [&_[data-card-media]]:aspect-auto! [&_[data-card-media]]:rounded-none! after:pointer-events-none after:absolute after:inset-0 after:-z-[5] after:bg-linear-to-t after:from-black/70 after:via-black/20 after:to-transparent";
const EVEN_ROOT: &str = "flex-1";
const EVEN_SLOT: &str = "flex-1 [&>*:last-child]:mt-auto!";

mod boxed {
    pub const SLOT: &str = "gap-0! [&>[data-slot=group]]:px-4! [&>[data-slot=group]]:pt-3.5! [&>[data-slot=group]]:pb-4! max-md:[&>[data-slot=group]]:px-3! max-md:[&>[data-slot=group]]:pt-2.5! max-md:[&>[data-slot=group]]:pb-3!";
    pub const BADGE: &str = "flex top-3! left-3! max-md:top-1.5! max-md:left-1.5! [&>span]:h-6! max-md:[&>span]:h-5! [&>span]:rounded-lg! [&>span]:border! [&>span]:border-solid! [&>span]:border-white/14! [&>span]:bg-[rgb(10_10_10/0.62)]! [&>span]:px-2! max-md:[&>span]:px-1.5! [&>span]:text-[0.6875rem]! max-md:[&>span]:text-[0.625rem]! [&>span]:leading-normal! [&>span]:font-semibold! [&>span]:tracking-normal! [&>span]:text-white! [&>span]:normal-case! [&>span]:shadow-none! [&>span]:backdrop-blur-sm";
    pub const HEART: &str = "size-9 max-md:size-11 rounded-[calc(var(--radius)*0.85)]! border! border-solid! border-white/14! bg-[rgb(10_10_10/0.55)]! text-white! backdrop-blur-sm motion-safe:hover:scale-108";
    pub const TITLE: &str = "text-[0.9375rem]! leading-[1.35]! font-semibold! tracking-[-0.01em]! motion-safe:transition-colors group-hover/card:text-(--primary) max-md:text-[0.8125rem]!";
    pub const PRICE: &str = "pt-1 [&_.price.price>:first-child]:text-[1.0625rem]! max-md:[&_.price.price>:first-child]:text-[0.9375rem]! [&_.price.price>:first-child]:font-bold! [&_.price.price>:first-child]:tracking-[-0.01em]!";
    pub const ADD: &str = "z-[3]! px-4 pb-4 max-md:px-3 max-md:pb-3 [@media(hover:hover)_and_(min-width:64rem)]:absolute [@media(hover:hover)_and_(min-width:64rem)]:inset-x-3 [@media(hover:hover)_and_(min-width:64rem)]:top-[calc(100cqw-3.5rem)] [@media(hover:hover)_and_(min-width:64rem)]:translate-y-2 [@media(hover:hover)_and_(min-width:64rem)]:p-0 [@media(hover:hover)_and_(min-width:64rem)]:opacity-0 group-hover/card:translate-y-0! group-hover/card:opacity-100! group-focus-within/card:translate-y-0! group-focus-within/card:opacity-100! motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-(--ease-out)";
    pub const BUTTON: &str = "h-11! border! border-solid! border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)]! px-4! text-sm! font-semibold! text-(--foreground)! max-md:px-2! max-md:text-[0.8125rem]! hover:border-(--foreground)! hover:bg-(--foreground)! hover:text-(--background)! [@media(hover:hover)_and_(min-width:64rem)]:border-transparent! [@media(hover:hover)_and_(min-width:64rem)]:bg-(--button,var(--primary))! [@media(hover:hover)_and_(min-width:64rem)]:text-(--button-foreground,var(--primary-foreground))! [@media(hover:hover)_and_(min-width:64rem)]:hover:bg-[color-mix(in_oklab,var(--button,var(--primary))_88%,white)]! [@media(hover:hover)_and_(min-width:64rem)]:hover:text-(--button-foreground,var(--primary-foreground))!";
    pub const PILL: &str = "[@media(hover:hover)_and_(min-width:64rem)]:bottom-16!";
}

fn boxed_root() -> String {
    format!("{SURFACE_CARD} overflow-hidden [container-type:inline-size] hover:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)] motion-safe:transition-[border-color,translate] motion-safe:duration-200 motion-safe:hover:-translate-y-1")
}

fn boxed_media() -> String {
    format!("rounded-none! bg-[color-mix(in_srgb,var(--foreground)_6%,var(--muted))]! {GLOW_TOP}")
}

const MEDIA_BLEND: &str = "bg-(--color-card-media,var(--muted))! [&_img]:size-full! [&_img]:max-w-none! [&_img]:[mix-blend-mode:var(--card-media-blend,multiply)]";
const MEDIA_PLATE: &str = "size-11! shrink-0 rounded-xl! bg-white! md:size-13! in-data-film-corner:size-14! md:in-data-film-corner:size-14! [&_img]:object-contain!";

pub(super) mod strip {
    pub const FRAME: &str = "absolute inset-0 transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none";
    pub const PILL: &str = "pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-[rgb(17_17_19/0.72)] px-2.5 py-[0.4375rem]";
    pub const DOT: &str = "h-[0.4375rem] w-[0.4375rem] rounded-full bg-white/40 transition-[width,background-color] duration-200";
    /// `STRIP.dotOn`: the picture showing (set by `card_strip.rs` as the pointer moves).
    pub const DOT_ON: &str = "h-[0.4375rem] w-5 rounded-full bg-white transition-[width,background-color] duration-200";
}

mod media {
    pub const BOX: &str = "relative block w-full overflow-hidden bg-(--muted) [&_img]:absolute [&_img]:inset-0 [&_img]:size-full! [&_img]:object-cover";
    pub const LINE: &str = "border-[length:var(--border-width,0.0625rem)]! border-solid border-(--border)! bg-(--background)!";
    pub const ZOOM: &str = "[&_img]:transition-transform [&_img]:duration-500 [&_img]:ease-(--ease-out) group-hover/card:[&_img]:scale-[1.04]";
    pub const SECOND: &str = "opacity-0 transition-opacity duration-300 ease-(--ease-out) group-hover/card:opacity-100 motion-reduce:transition-none";
    pub const PLACEHOLDER: &str = "absolute inset-0 flex items-center justify-center text-(--muted-foreground) [&_svg]:size-12";
    pub const DOTS: &str = "pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1 opacity-0 transition-opacity group-hover/card:opacity-100";
    pub const DOT: &str = "size-1.5 rounded-full bg-white/60 shadow-sm";
    pub const DOT_ON: &str = "size-1.5 rounded-full bg-white shadow-sm";
}

mod title {
    pub const BASE: &str = "m-0! font-(family-name:--font-body)! text-(--foreground)";
    pub const TYPE: &str = "font-medium! leading-snug! tracking-normal! underline-offset-4 group-hover/card:underline";
    pub const LINK: &str = "text-inherit after:absolute after:inset-0 after:z-[1] after:content-[\"\"]";
    pub const LINK_AIRY: &str = "tracking-[0.01em]!";
    pub const HEADING_FONT: &str = "font-(family-name:--font-heading)! font-semibold!";
    pub const VENDOR: &str = "text-xs text-(--muted-foreground)";
    pub const RESERVE: &str = "min-h-[2.7em]";
    pub fn size(v: Option<&str>) -> &'static str {
        match v {
            Some("medium") => "text-base!",
            Some("large") => "text-lg!",
            _ => "text-sm!",
        }
    }
    pub fn lines(v: Option<&str>) -> &'static str {
        match v {
            Some("one") => "line-clamp-1!",
            Some("two") => "line-clamp-2!",
            _ => "",
        }
    }
}

mod price {
    pub const BASE: &str = r"[&_.price]:flex! [&_.price]:flex-wrap! [&_.price]:items-baseline! [&_.price]:gap-x-2! [&_.price]:m-0! [&_.price\_\_current]:font-(family-name:--font-body)! [&_.price\_\_current]:font-medium! [&_.price\_\_current]:text-(--foreground)! [&_.price\_\_compare]:text-(--muted-foreground)! [&_.price\_\_save]:hidden!";
    pub const NO_COMPARE: &str = r"[&_.price\_\_compare]:hidden!";
    pub const STATUS: &str = "text-xs text-(--muted-foreground)";
    pub const STATUS_ROW: &str = "flex items-baseline gap-1 [&_.price>:first-child]:text-xs! [&_.price>:first-child]:font-normal! [&_.price>:first-child]:text-(--muted-foreground)!";
    pub const HEADING_FONT: &str = "[&_.price>:first-child]:font-(family-name:--font-heading)! [&_.price--on-sale>:first-child]:font-semibold!";
    pub const SAVING: &str = "[&_.price]:flex-nowrap! [&_.price]:items-center! [&_.price]:gap-x-1.5! md:[&_.price]:gap-x-2! [&_.price]:overflow-hidden! [&_.price>:first-child]:whitespace-nowrap! [&_.price>:first-child]:text-sm! [&_.price>:first-child]:leading-normal! md:[&_.price>:first-child]:text-[0.9375rem]! [&_.price>:nth-child(2)]:whitespace-nowrap! [&_.price>:nth-child(2)]:text-[0.8125rem]! max-md:[&_.price>:nth-child(2)]:hidden! [&_.price>.badge]:m-0! [&_.price>.badge]:inline-flex! [&_.price>.badge]:h-5! [&_.price>.badge]:items-center! [&_.price>.badge]:rounded-full! [&_.price>.badge]:border-0! [&_.price>.badge]:bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]! [&_.price>.badge]:px-1! md:[&_.price>.badge]:px-1.5! [&_.price>.badge]:py-0! [&_.price>.badge]:font-(family-name:--font-heading)! [&_.price>.badge]:text-[0.625rem]! md:[&_.price>.badge]:text-[0.6875rem]! [&_.price>.badge]:font-semibold! [&_.price>.badge]:whitespace-nowrap! [&_.price>.badge]:text-(--primary)!";
    pub const ROOMY: &str = "[&_.price.price]:flex-wrap! [&_.price.price]:gap-2! [&_.price.price>:first-child]:text-base! [&_.price.price>:nth-child(2)]:inline! [&_.price.price>:nth-child(2)]:text-sm! [&_.price.price>.badge.badge]:ml-1! [&_.price.price>.badge.badge]:h-6! [&_.price.price>.badge.badge]:px-2! [&_.price.price>.badge.badge]:text-xs!";
    pub fn size(v: Option<&str>) -> &'static str {
        match v {
            Some("medium") => r"[&_.price\_\_current]:text-base! [&_.price\_\_compare]:text-sm!",
            Some("large") => r"[&_.price\_\_current]:text-lg! [&_.price\_\_compare]:text-sm!",
            _ => r"[&_.price\_\_current]:text-sm! [&_.price\_\_compare]:text-xs!",
        }
    }
}

mod rating {
    pub const ROW: &str = "flex items-center gap-1.5 text-xs text-(--muted-foreground)";
    pub const STARS: &str = "relative inline-flex text-(--muted-foreground)/40";
    pub const FILL: &str = "absolute inset-y-0 left-0 inline-flex overflow-hidden text-(--foreground)";
    pub const ACCENT_FILL: &str = "absolute inset-y-0 left-0 inline-flex overflow-hidden text-(--primary)";
    pub const VALUE: &str = "text-sm font-medium text-(--foreground)";
    pub const STAR: &str = "size-3.5 shrink-0";
    pub const PATH: &str = "M12 2.5l2.94 5.96 6.56.95-4.75 4.63 1.12 6.54L12 17.5l-5.87 3.08 1.12-6.54L2.5 9.41l6.56-.95L12 2.5z";
}

mod plate {
    pub const POSITION: &str = "absolute top-3 left-3 z-[2]";
    pub const BASE: &str = "inline-flex h-6 items-center rounded-full px-2 font-(family-name:--font-heading) text-xs uppercase";
    pub const DOT: &str = "size-1.5 rounded-full bg-[#a78bfa]";
    pub fn state(s: &str) -> &'static str {
        match s {
            "soldOut" => "bg-white/95 font-normal tracking-[0.01em] text-[#6b6b6e] shadow-[inset_0_0_0_1px_rgb(31_31_33/0.1)]",
            "preorder" => "gap-1.5 bg-[rgb(17_17_19/0.78)] font-semibold tracking-[0.04em] text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)]",
            "low" => "bg-(--primary) font-semibold tracking-[0.01em] text-(--background) shadow-[0_1px_6px_rgb(31_31_33/0.22)]",
            _ => "bg-(--primary) font-semibold tracking-[0.01em] text-(--background)",
        }
    }
}

const WISHLIST: &str = "group/heart absolute! top-2 right-2 z-[3] grid cursor-pointer place-items-center p-0! transition-transform duration-200 active:scale-90";
const HEART: &str = "size-8 rounded-full! border-0! bg-white/90! text-[#1f1f21]!";
const BADGE_CORNER: &str = "absolute top-2 left-2 z-[2]";
const BADGE_INLINE: &str = "relative";
const SALE_AS_BADGE: &str = "[&_.badge]:static! [&_.badge]:inline-flex! [&_.badge]:rounded-full! [&_.badge]:border-0! [&_.badge]:bg-(--primary)! [&_.badge]:px-2! [&_.badge]:py-0.5! [&_.badge]:text-xs! [&_.badge]:font-medium! [&_.badge]:text-(--primary-foreground)! [&_.badge]:shadow-none!";

mod badge {
    pub const BASE: &str = "inline-flex w-fit shrink-0 items-center justify-center gap-1 rounded-full border-(length:--border-width) border-solid px-2 py-0.5 text-xs font-medium whitespace-nowrap";
    pub const DEFAULT: &str = "border-transparent bg-(--primary) text-(--primary-foreground)";
    pub fn variant(v: &str) -> &'static str {
        match v {
            "base" => BASE,
            "secondary" => "border-transparent bg-(--muted) text-(--foreground)",
            "outline" => "border-(--border) bg-transparent text-(--foreground)",
            "pill" => "border-0! bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] px-3.5! py-1.5! leading-normal! font-bold! tracking-[0.12em] text-(--primary) uppercase max-md:whitespace-normal",
            _ => DEFAULT,
        }
    }
    pub const STATUS_BASE: &str = "inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-(family-name:--font-heading) text-[0.6875rem] leading-normal font-semibold tracking-[0.08em] whitespace-nowrap uppercase";
    pub const STATUS_DOT: &str = "size-1.5 shrink-0 rounded-full bg-current";
    pub fn tone(v: &str) -> Option<&'static str> {
        Some(match v {
            "neutral" => "bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] text-(--muted-foreground)",
            "success" => "bg-[color-mix(in_srgb,var(--color-success,#1f9254)_14%,transparent)] text-(--color-success,#1f9254)",
            "accent" => "bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] text-(--primary)",
            _ => return None,
        })
    }
}

mod swatch {
    pub const ROW: &str = "relative z-[2] flex flex-wrap items-center gap-1.5";
    pub const DOT: &str = "inline-flex shrink-0 items-center justify-center overflow-hidden border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-(--muted) text-[0.5rem] font-semibold text-(--muted-foreground) uppercase";
    pub const MORE: &str = "text-xs text-(--muted-foreground)";
    pub fn size(v: Option<&str>) -> &'static str {
        match v {
            Some("medium") => "size-5",
            Some("large") => "size-6",
            _ => "size-3.5",
        }
    }
    pub fn shape(v: Option<&str>) -> &'static str {
        match v {
            Some("square") => "rounded-[calc(var(--radius)/2)]",
            _ => "rounded-full",
        }
    }
}

const QUICK_DARK: &str = "border! border-solid! border-(--foreground)! bg-(--foreground)! text-(--background)! hover:bg-(--background)! hover:text-(--foreground)!";
const QUICK_TALL: &str = "h-12! px-4! text-xs!";
const QUICK_CAPS: &str = "font-(family-name:--font-heading)! uppercase! tracking-[0.01em]!";
const QUICK_WRAP: &str = "relative z-[2]";

// ---- copy (data/blocks-theme-card.ts, data/price.ts) ----

const SOLD_OUT: &str = "Sold out";
const PREORDER: &str = "Pre-order";
const NEW_ITEM: &str = "New";
const QUICK_ADD: &str = "Quick add";
const CHOOSE: &str = "Choose options";
const PRICE_SOON: &str = "Price coming soon";

fn stock_word(state: &str) -> &'static str {
    match state {
        "soldOut" => SOLD_OUT,
        "preorder" => PREORDER,
        "low" => "Low stock",
        _ => "Coming soon",
    }
}

/// `ProductImagePlaceholder`.
pub(super) const IMAGE_PLACEHOLDER: &str = "<svg viewBox=\"0 0 48 48\" fill=\"none\" aria-hidden=\"true\" class=\"product-image-placeholder\"><path d=\"M10 16h28l-2.2 22.4A3 3 0 0 1 32.8 41H15.2a3 3 0 0 1-3-2.6L10 16Z\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linejoin=\"round\"></path><path d=\"M18 20v-6a6 6 0 0 1 12 0v6\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\"></path></svg>";

// ---- writers ----

/// `BLOCK_COLOUR_KEYS` of each card block.
fn colour_keys(kind: &str) -> &'static [&'static str] {
    match kind {
        "BlocksProductCard" => &["background", "text"],
        "BlocksCardImage" => &["background"],
        "BlocksCardTitle" | "BlocksCardPrice" | "BlocksCardRating" => &["text"],
        "BlocksCardBadge" | "BlocksCardQuickAdd" => &["button", "buttonText"],
        "BlocksCardSwatches" => &["border"],
        "BlocksCardWishlist" => &["button"],
        _ => &[],
    }
}

fn d_card() -> Json {
    let content = json!([]);
    // The default card tree only matters to a card saved without `content`; drawing one is handed back.
    block_defaults(json!({ "productHandle": "", "ratio": "square", "radius": "theme", "layout": "below", "gap": 12, "even": false, "content": content }), colour_keys("BlocksProductCard"), true)
}
fn d_image() -> Json {
    block_defaults(json!({ "hover": "swap", "scrub": false, "scrubLook": "dots", "pictures": 2, "blend": false, "plate": false }), colour_keys("BlocksCardImage"), true)
}
fn d_title() -> Json {
    block_defaults(json!({ "showVendor": false, "size": "small", "lines": "two", "reserve": false, "hideBrand": false, "font": "body", "width": "fit", "alignment": "left" }), colour_keys("BlocksCardTitle"), true)
}
fn d_price() -> Json {
    block_defaults(json!({ "showCompare": true, "saving": false, "showFrom": true, "size": "small", "font": "body", "status": false, "width": "fit", "alignment": "left" }), colour_keys("BlocksCardPrice"), true)
}
fn d_rating() -> Json {
    block_defaults(json!({ "showValue": false, "showCount": true, "accent": false, "width": "fit", "alignment": "left" }), colour_keys("BlocksCardRating"), true)
}
fn d_badge() -> Json {
    block_defaults(json!({ "kind": "auto", "text": "", "newDays": 30, "position": "corner", "variant": "default" }), colour_keys("BlocksCardBadge"), true)
}
fn d_swatches() -> Json {
    block_defaults(json!({ "max": 5, "size": "small", "shape": "circle", "width": "fit", "alignment": "left" }), colour_keys("BlocksCardSwatches"), true)
}
fn d_quick_add() -> Json {
    block_defaults(json!({ "variant": "outline", "label": "", "preorderOpens": false, "size": "default", "caps": false, "width": "fill", "alignment": "left" }), colour_keys("BlocksCardQuickAdd"), true)
}
fn d_wishlist() -> Json {
    block_defaults(json!({}), colour_keys("BlocksCardWishlist"), true)
}

pub fn writer(kind: &str) -> Option<Writer> {
    let w = |defaults: fn() -> Json, render: fn(&str, &Props, Cx<'_>, &mut String)| Some(Writer { defaults, own: false, render });
    match kind {
        "BlocksProductCard" => w(d_card, product_card),
        "BlocksCardImage" => w(d_image, card_image),
        "BlocksCardBadge" => w(d_badge, card_badge),
        "BlocksCardWishlist" => w(d_wishlist, card_wishlist),
        "BlocksCardTitle" => w(d_title, card_title),
        "BlocksCardRating" => w(d_rating, card_rating),
        "BlocksCardPrice" => w(d_price, card_price),
        "BlocksCardQuickAdd" => w(d_quick_add, card_quick_add),
        "BlocksCardSwatches" => w(d_swatches, card_swatches),
        _ => None,
    }
}

/// The card around a card block, when it draws (`scope.inCard` and a product; never editing).
fn card_of<'a>(cx: &Cx<'a>) -> Option<&'a Scope<'a>> {
    cx.card.filter(|c| c.in_card)
}

fn product_href(p: &CardProduct) -> String {
    esc(&format!("/products/{}", p.handle))
}

/// `BlocksProductCard` → `BlocksCardRoot`: the grid cell's product (a card with its own product
/// handle is handed back: it would load its product).
fn product_card(_kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    // A card saved as the fixed card (`migrateCard`) is rebuilt by Next.
    if p.contains_key("showBadge") || p.contains_key("showVendor") {
        cx.skip("BlocksProductCard:legacy");
        return;
    }
    // A card with a product of its own draws that product (`resolved`, loaded on the home and
    // plain pages: `home_data`); none found draws nothing. Elsewhere Next loads it.
    let own = if s(p, "productHandle").is_some_and(|h| !h.trim().is_empty()) {
        let loaded = cx.page.content.and_then(|c| c.grids.get(s(p, "id").unwrap_or("")));
        let Some(found) = loaded else {
            cx.skip("BlocksProductCard:own-product");
            return;
        };
        let Some(product) = found.first() else { return };
        Some(product)
    } else {
        None
    };
    let (Some(ratio), Some(radius), Some(layout)) = (s(p, "ratio"), s(p, "radius"), s(p, "layout")) else {
        cx.skip("BlocksProductCard:setting");
        return;
    };
    let parent_sizes = cx.card.map_or(SIZES_DEFAULT, |c| c.sizes.as_str());
    let Some(product) = own.or(cx.card.map(|c| c.product)) else { return };
    let even = yes(p, "even");
    let over = layout == "over";
    let boxed = yes(p, "boxed") && !over;
    let scope = Scope {
        product,
        in_card: true,
        ratio: ratio.to_string(),
        radius: radius.to_string(),
        boxed,
        sizes: parent_sizes.to_string(),
    };
    let class = format!(
        "{CARD_ROOT}{}{} {}",
        if even { format!(" {EVEN_ROOT}") } else { String::new() },
        if boxed { format!(" {}", boxed_root()) } else { String::new() },
        if over { format!("{} {} overflow-hidden", card_ratio(ratio), card_radius(radius)) } else { String::new() }
    );
    out.push_str("<div data-slot=\"product-card\"");
    out.push_str(&super::html::attr("data-block-id", s(p, "id")));
    out.push_str(&format!(" data-layout=\"{}\" class=\"{}\">", esc(layout), esc(&class)));
    let slot_class = format!(
        "{}{}{}",
        if over { SLOT_OVER } else { SLOT_BELOW },
        if even { format!(" {EVEN_SLOT}") } else { String::new() },
        if boxed { format!(" {}", boxed::SLOT) } else { String::new() }
    );
    // `gap === 12 ? undefined : gap`, then a style only for a number.
    let mut style = Style::new();
    if let Some(g) = n(p, "gap").filter(|g| *g != 12.0) {
        style.put("gap", &format!("{}rem", num(g / 16.0)));
    }
    let inner = cx.with_card(&scope);
    slot(p.get("content"), "div", Some(&slot_class), Some(&style), inner, out);
    out.push_str("</div>");
}

/// `Picture` for a card picture: lazy, so never a blur; `fill`.
pub(super) fn picture(img: &Media, alt: &str, sizes: &str, aria_hidden: bool, hover_only: bool) -> String {
    let attr = super::html::attr;
    let tag = |src: &str| format!("<img{}{}{}{}{}/>", attr("src", Some(src)), attr("alt", Some(alt)), " loading=\"lazy\"", attr("sizes", Some(sizes)), if aria_hidden { " aria-hidden=\"true\"" } else { "" });
    let touch = if hover_only { "<source media=\"(hover: none), (pointer: coarse)\" srcSet=\"data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7\"/>".to_string() } else { String::new() };
    let variants = img.variants.as_ref().and_then(Json::as_object).filter(|v| !v.is_empty());
    let Some(v) = variants else {
        if hover_only {
            return format!("<picture style=\"display:contents\">{touch}{}</picture>", tag(&img.url));
        }
        return tag(&img.url);
    };
    let mut ws: Vec<(f64, &String)> = v
        .keys()
        .map(|k| {
            let t = k.trim();
            (if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) }, k)
        })
        .filter(|(w, _)| w.is_finite())
        .collect();
    ws.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
    let widest = ws.last().map(|w| w.0).unwrap_or(0.0);
    let original = img.width.filter(|w| *w > widest);
    let set = |format: &str| {
        let mut e: Vec<String> = ws.iter().filter_map(|(w, k)| v.get(*k).and_then(|x| x.get(format)).and_then(Json::as_str).map(|u| format!("{u} {}w", num(*w)))).collect();
        if let Some(w) = original {
            e.push(format!("{} {}w", img.url, num(w)));
        }
        e.join(", ")
    };
    let fallback = ws.last().and_then(|(_, k)| v.get(*k)).and_then(|x| x.get("webp")).and_then(Json::as_str);
    let src = if original.is_some() { img.url.as_str() } else { fallback.unwrap_or(&img.url) };
    format!(
        "<picture style=\"display:contents\">{touch}<source type=\"image/avif\" srcSet=\"{}\"{}/><source type=\"image/webp\" srcSet=\"{}\"{}/>{}</picture>",
        esc(&set("avif")),
        attr("sizes", Some(sizes)),
        esc(&set("webp")),
        attr("sizes", Some(sizes)),
        tag(src)
    )
}

/// `first.alt || product.title`.
fn alt_or<'a>(img: &'a Media, title: &'a str) -> &'a str {
    img.alt.as_deref().filter(|a| !a.is_empty()).unwrap_or(title)
}

/// `BlocksCardImage` (and `BlocksCardStrip` with Scrub on as a film strip).
fn card_image(_kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(sc) = card_of(&cx) else { return };
    let product = sc.product;
    let hover = s(p, "hover");
    let blend = yes(p, "blend");
    let boxc = format!(
        "{} {} {} {}{}{}{}{}",
        media::BOX,
        card_ratio(&sc.ratio),
        card_radius(&sc.radius),
        if hover == Some("zoom") { media::ZOOM } else { "" },
        if blend { format!(" {MEDIA_BLEND}") } else { String::new() },
        if yes(p, "plate") { format!(" {MEDIA_PLATE}") } else { String::new() },
        if yes(p, "outline") { format!(" {}", media::LINE) } else { String::new() },
        if sc.boxed { format!(" {}", boxed_media()) } else { String::new() },
    );
    let images = &product.images;
    let scrubbing = yes(p, "scrub") && images.len() > 1;
    let href = product_href(product);
    if scrubbing && s(p, "scrubLook") == Some("strip") {
        let first = &images[0];
        out.push_str(&format!("<a href=\"{href}\" data-card-media=\"\" tabindex=\"-1\" class=\"{}\">", esc(&format!("{boxc} z-[2]"))));
        out.push_str(&format!(
            "<span class=\"{}\" style=\"transform:translate3d(0%, 0, 0)\">{}</span>",
            strip::FRAME,
            picture(first, alt_or(first, &product.title), &sc.sizes, false, false)
        ));
        if images.len() > 2 {
            let pill = if sc.boxed { format!("{} {}", strip::PILL, boxed::PILL) } else { strip::PILL.to_string() };
            out.push_str(&format!("<span class=\"{}\" aria-hidden=\"true\">", esc(&pill)));
            for _ in 1..images.len() {
                out.push_str(&format!("<span class=\"{}\"></span>", strip::DOT));
            }
            out.push_str("</span>");
        }
        out.push_str("</a>");
        return;
    }
    out.push_str(&format!("<a href=\"{href}\" data-card-media=\"\" tabindex=\"-1\" class=\"{}\">", esc(&boxc)));
    match images.first() {
        Some(first) => out.push_str(&picture(first, alt_or(first, &product.title), &sc.sizes, false, false)),
        None => out.push_str(&format!("<span class=\"{}\">{IMAGE_PLACEHOLDER}</span>", esc(media::PLACEHOLDER))),
    }
    if !scrubbing && hover == Some("swap") {
        if let Some(second) = images.get(1) {
            out.push_str(&format!("<span class=\"{}\">{}</span>", esc(&format!("absolute inset-0 {}", media::SECOND)), picture(second, "", &sc.sizes, true, true)));
        }
    }
    if scrubbing {
        out.push_str(&format!("<span class=\"{}\">", media::DOTS));
        for i in 0..images.len() {
            out.push_str(&format!("<span class=\"{}\"></span>", if i == 0 { media::DOT_ON } else { media::DOT }));
        }
        out.push_str("</span>");
    }
    out.push_str("</a>");
}

/// `stockState`.
fn stock_state(p: &CardProduct) -> Option<&'static str> {
    if p.coming_soon {
        return Some("soon");
    }
    if p.available <= 0 {
        return Some(if p.preorder.is_some() { "preorder" } else { "soldOut" });
    }
    if p.preorder_on {
        return Some("preorder");
    }
    (p.available <= 5).then_some("low")
}

/// `isNew`: added within `days` days.
fn is_new(p: &CardProduct, days: f64) -> bool {
    let Some(added) = p.created_at.as_deref().and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok()) else { return false };
    let age = chrono::Utc::now().timestamp_millis() - added.timestamp_millis();
    (age as f64) <= days * 86_400_000.0
}

/// `ProductCardSaleBadge` with no market.
fn sale_badge(p: &CardProduct) -> String {
    let (Some(price), Some(mrp)) = (p.price_paise, p.mrp_paise) else { return String::new() };
    if mrp == 0 || mrp <= price {
        return String::new();
    }
    if lowest(p).is_some_and(|(paise, _)| paise != price) {
        return String::new();
    }
    let percent = js_round(((mrp - price) as f64 / mrp as f64) * 100.0);
    format!("<span class=\"badge badge--sale product-card__badge product-card__badge--sale\">−{}%</span>", num(percent))
}

/// `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `lowestPresentment` with no market: the lowest price, and whether the prices differ.
fn lowest(p: &CardProduct) -> Option<(i64, bool)> {
    let vs = p.variant_prices.as_ref()?;
    let first = vs.first()?;
    let low = vs.iter().skip(1).fold(first, |low, v| if v.1 < low.1 { v } else { low });
    Some((low.1, vs.iter().skip(1).any(|v| v.1 != first.1)))
}

/// `BlocksCardBadge`.
fn card_badge(_kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(sc) = card_of(&cx) else { return };
    let product = sc.product;
    let kind = s(p, "kind");
    let position = s(p, "position");
    if kind == Some("stock") {
        let Some(state) = stock_state(product) else { return };
        let class = if position == Some("inline") {
            BADGE_INLINE.to_string()
        } else if sc.boxed {
            format!("{} {}", plate::POSITION, boxed::BADGE)
        } else {
            plate::POSITION.to_string()
        };
        out.push_str(&format!("<div class=\"{}\"><span data-slot=\"badge\" class=\"{}\">", esc(&class), esc(&format!("{} {}", plate::BASE, plate::state(state)))));
        if state == "preorder" {
            out.push_str(&format!("<span aria-hidden=\"true\" class=\"{}\"></span>", plate::DOT));
        }
        out.push_str(stock_word(state));
        out.push_str("</span></div>");
        return;
    }
    let boxc = match position {
        Some("inline") => BADGE_INLINE,
        _ => BADGE_CORNER,
    };
    let out_of_stock = product.available <= 0;
    // `shownFor`: words (soft: the muted look), the sale badge, or nothing.
    let shown: Option<(String, bool)> = match kind {
        Some("custom") => match p.get("text") {
            Some(Json::String(t)) if !t.trim().is_empty() => Some((t.clone(), false)),
            Some(Json::String(_)) | None | Some(Json::Null) => return,
            Some(_) => {
                cx.skip("BlocksCardBadge:text");
                return;
            }
        },
        Some("new") => {
            let Some(days) = n(p, "newDays") else {
                cx.skip("BlocksCardBadge:newDays");
                return;
            };
            if is_new(product, days) {
                Some((NEW_ITEM.into(), false))
            } else {
                return;
            }
        }
        Some("soldOut") => {
            if out_of_stock {
                Some((SOLD_OUT.into(), true))
            } else {
                return;
            }
        }
        Some("auto") if out_of_stock => Some(if product.preorder.is_some() { (PREORDER.into(), false) } else { (SOLD_OUT.into(), true) }),
        _ => None,
    };
    match shown {
        None => out.push_str(&format!("<div class=\"{}\">{}</div>", esc(&format!("{boxc} {SALE_AS_BADGE}")), match cx.page.pricing {
            Some(pr) => super::market_price::sale_badge(product.price_paise, product.mrp_paise, product.quick_add_variant_id.as_deref(), product.variant_prices.as_deref(), pr),
            None => sale_badge(product),
        })),
        Some((text, soft)) => {
            let variant = if soft {
                "secondary"
            } else {
                match p.get("variant") {
                    Some(Json::String(v)) => v.as_str(),
                    None | Some(Json::Null) => "default",
                    Some(_) => {
                        cx.skip("BlocksCardBadge:variant");
                        return;
                    }
                }
            };
            out.push_str(&format!("<div class=\"{}\">", esc(boxc)));
            if !text.trim().is_empty() {
                match badge::tone(variant) {
                    Some(tone) => out.push_str(&format!(
                        "<span data-slot=\"badge\" class=\"{}\"><span aria-hidden=\"true\" class=\"{}\"></span>{}</span>",
                        esc(&format!("{} {tone}", badge::STATUS_BASE)),
                        badge::STATUS_DOT,
                        esc(&text)
                    )),
                    None => out.push_str(&format!("<span data-slot=\"badge\" class=\"{}\">{}</span>", esc(&format!("{} {}", badge::BASE, badge::variant(variant))), esc(&text))),
                }
            }
            out.push_str("</div>");
        }
    }
}

/// `BlocksCardWishlist`: nothing saved yet on the server (`aria-pressed="false"`).
fn card_wishlist(_kind: &str, _p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(sc) = card_of(&cx) else { return };
    let product = sc.product;
    out.push_str(&format!(
        "<button type=\"button\" class=\"{}\" aria-pressed=\"false\" aria-label=\"{}\" data-wishlist-toggle=\"\" data-wishlist-handle=\"{}\"><span class=\"group-aria-pressed/heart:hidden\">{}</span><span class=\"hidden text-(--primary) group-aria-pressed/heart:block\">{}</span></button>",
        esc(&format!("{WISHLIST} {} {}", if sc.boxed { boxed::HEART } else { HEART }, bk::FOCUS)),
        esc(&format!("Save {} to your wishlist", product.title)),
        esc(&product.handle),
        icon("heart", 18),
        icon("heart-filled", 18)
    ));
}

/// `withoutBrand`: the name without its brand in front; whole when nothing would be left.
fn without_brand(title: &str, vendor: Option<&str>) -> String {
    let Some(brand) = vendor.map(|v| v.trim().to_lowercase()).filter(|b| !b.is_empty()) else { return title.to_string() };
    if !title.to_lowercase().starts_with(&format!("{brand} ")) {
        return title.to_string();
    }
    // `title.slice(brand.length)` in UTF-16 units.
    let units: Vec<u16> = title.encode_utf16().collect();
    let cut = brand.encode_utf16().count().min(units.len());
    let rest = String::from_utf16_lossy(&units[cut..]);
    let rest = rest.trim();
    if rest.is_empty() {
        title.to_string()
    } else {
        rest.to_string()
    }
}

/// `BlocksCardTitle`.
fn card_title(_kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(sc) = card_of(&cx) else { return };
    let product = sc.product;
    let full = product.title.as_str();
    let vendor = product.vendor.as_deref();
    let shown = if yes(p, "hideBrand") { without_brand(full, vendor) } else { full.to_string() };
    let reserve = yes(p, "reserve");
    let kind = if sc.boxed { boxed::TITLE.to_string() } else { format!("{} {}", title::TYPE, title::size(s(p, "size"))) };
    let class = format!(
        "{} {kind} {}{}{}",
        title::BASE,
        title::lines(s(p, "lines")),
        if reserve { format!(" {}", title::RESERVE) } else { String::new() },
        if s(p, "font") == Some("heading") { format!(" {}", title::HEADING_FONT) } else { String::new() }
    );
    out.push_str("<div class=\"flex min-w-0 flex-col gap-0.5\">");
    if yes(p, "showVendor") {
        if let Some(v) = vendor.filter(|v| !v.is_empty()) {
            out.push_str(&format!("<span class=\"{}\">{}</span>", title::VENDOR, esc(v)));
        }
    }
    let link = if reserve && !sc.boxed { format!("{} {}", title::LINK, title::LINK_AIRY) } else { title::LINK.to_string() };
    out.push_str(&format!(
        "<h3 class=\"{}\" data-heading-no-mask=\"\"><a href=\"{}\" class=\"{}\"{}>{}</a></h3></div>",
        esc(&class),
        product_href(product),
        esc(&link),
        if shown == full { String::new() } else { format!(" aria-label=\"{}\"", esc(full)) },
        esc(&shown)
    ));
}

/// Five stars (`BlocksCardStars`' row).
fn stars_row() -> String {
    format!("<svg viewBox=\"0 0 24 24\" class=\"{}\" fill=\"currentColor\" aria-hidden=\"true\"><path d=\"{}\"></path></svg>", rating::STAR, rating::PATH).repeat(5)
}

/// `BlocksCardRating`.
fn card_rating(_kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(sc) = card_of(&cx) else { return };
    let Some((average, count)) = sc.product.rating else { return };
    if count <= 0 || average <= 0.0 {
        return;
    }
    let shown = num(js_round(average * 10.0) / 10.0);
    let share = format!("{}%", num(((average / 5.0) * 100.0).clamp(0.0, 100.0)));
    out.push_str(&format!(
        "<div class=\"{}\" role=\"img\" aria-label=\"{}\"><span class=\"{}\" aria-hidden=\"true\">{}<span class=\"{}\" style=\"width:{share}\">{}</span></span>",
        rating::ROW,
        esc(&format!("Rated {shown} out of 5 from {count} {}", if count == 1 { "review" } else { "reviews" })),
        rating::STARS,
        stars_row(),
        if yes(p, "accent") { rating::ACCENT_FILL } else { rating::FILL },
        stars_row()
    ));
    if yes(p, "showValue") {
        out.push_str(&format!("<span aria-hidden=\"true\" class=\"{}\">{shown}</span>", rating::VALUE));
    }
    if p.get("showCount") != Some(&Json::Bool(false)) {
        out.push_str(&format!("<span aria-hidden=\"true\">(<!-- -->{count}<!-- -->)</span>"));
    }
    out.push_str("</div>");
}

/// `Price` with no market (`showSaving` off, as the card passes it).
fn price_line(product: &CardProduct, mrp: Option<i64>, show_from: bool, percent_badge: bool, money: Option<&str>) -> String {
    let Some(price) = product.price_paise else {
        return format!("<div class=\"price\"><span class=\"price__current\">{PRICE_SOON}</span></div>");
    };
    let low = lowest(product);
    let shown_paise = low.map_or(price, |l| l.0);
    let on_sale = shown_paise == price && mrp.is_some_and(|m| m > price);
    let current = store_money(shown_paise, money);
    let current = if low.is_some_and(|l| l.1) && show_from { format!("From {current}") } else { current };
    let mut out = format!("<div class=\"price{}\"><span class=\"price__current\">{}</span>", if on_sale { " price--on-sale" } else { "" }, esc(&current));
    if on_sale {
        let m = mrp.unwrap_or(0);
        out.push_str(&format!("<span class=\"price__compare\"><s>{}</s></span>", esc(&store_money(m, money))));
        if percent_badge {
            let pct = js_round((1.0 - price as f64 / m as f64) * 100.0);
            out.push_str(&format!("<span class=\"badge badge--sale price__badge\">−{}%</span>", num(pct)));
        }
    }
    out.push_str("</div>");
    out
}

/// `BlocksCardPrice`.
fn card_price(_kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(sc) = card_of(&cx) else { return };
    let product = sc.product;
    let saving = yes(p, "saving");
    let status = yes(p, "status");
    let show_compare = p.get("showCompare") != Some(&Json::Bool(false));
    let show_from = p.get("showFrom") != Some(&Json::Bool(false));
    if status && product.available <= 0 && product.preorder.is_none() {
        out.push_str(&format!("<span class=\"{}\">{SOLD_OUT}</span>", price::STATUS));
        return;
    }
    let early = status && (product.preorder_on || product.preorder.is_some());
    let extra = format!(
        "{}{}{}",
        if saving { format!(" {}{}", price::SAVING, if yes(p, "roomy") { format!(" {}", price::ROOMY) } else { String::new() }) } else { String::new() },
        if s(p, "font") == Some("heading") { format!(" {}", price::HEADING_FONT) } else { String::new() },
        if sc.boxed { format!(" {}", boxed::PRICE) } else { String::new() }
    );
    let class = format!(
        "{} {} {}{extra}{}",
        price::BASE,
        price::size(s(p, "size")),
        if show_compare { "" } else { price::NO_COMPARE },
        if status { format!(" {}", price::STATUS_ROW) } else { String::new() }
    );
    out.push_str(&format!("<div class=\"{}\">", esc(&class)));
    if early {
        out.push_str(&format!("<span class=\"{}\">{PREORDER}<!-- --> ·</span>", price::STATUS));
    }
    let percent = saving && (product.available > 0 || product.preorder.is_some());
    let mrp = if show_compare { product.mrp_paise } else { None };
    out.push_str(&match cx.page.pricing {
        Some(pr) => super::market_price::price(
            &super::market_price::PriceArgs {
                price: product.price_paise,
                mrp,
                variant: product.quick_add_variant_id.as_deref(),
                variants: product.variant_prices.as_deref(),
                saving: false,
                badge: percent,
                show_from,
            },
            pr,
        ),
        None => price_line(product, mrp, show_from, percent, cx.page.money_format),
    });
    out.push_str("</div>");
}

/// `swatchColour`: the CSS colour of a value, or None to draw its letter.
pub(super) fn swatch_colour(value: &str) -> Option<String> {
    const NAMED: &str = "black white grey gray silver red maroon blue navy skyblue green olive lime teal cyan pink purple violet lavender yellow gold orange coral brown tan beige ivory cream khaki charcoal";
    let lower = value.to_lowercase();
    let words: Vec<&str> = lower.split(|c: char| c.is_whitespace() || c == '/' || c == '-').filter(|w| !w.is_empty()).collect();
    let joined = words.concat();
    let named = |w: &str| NAMED.split(' ').any(|x| x == w);
    let hit = if named(&joined) { joined.clone() } else { words.iter().find(|w| named(w))?.to_string() };
    Some(match hit.as_str() {
        "cream" => "#f3ead7".into(),
        "charcoal" => "#36454f".into(),
        "ivory" => "#fffff0".into(),
        _ => hit,
    })
}

/// `BlocksCardSwatches`.
fn card_swatches(_kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(sc) = card_of(&cx) else { return };
    let Some(values) = sc.product.swatches.as_ref().filter(|v| !v.is_empty()) else { return };
    let Some(max) = n(p, "max") else {
        cx.skip("BlocksCardSwatches:max");
        return;
    };
    let limit = js_round(max).clamp(1.0, 12.0) as usize;
    let dot = format!("{} {} {}", swatch::DOT, swatch::size(s(p, "size")), swatch::shape(s(p, "shape")));
    out.push_str(&format!("<div class=\"{}\" role=\"img\" aria-label=\"{}\">", swatch::ROW, esc(&format!("Colours: {}", values.join(", ")))));
    for value in values.iter().take(limit) {
        match swatch_colour(value) {
            Some(c) => out.push_str(&format!("<span title=\"{}\" class=\"{}\" style=\"background:{}\"></span>", esc(value), esc(&dot), esc(&c))),
            None => {
                // `value.slice(0, 1)`: one UTF-16 unit; a letter outside the BMP would be half of one.
                let first = value.chars().next();
                if first.is_some_and(|c| c.len_utf16() > 1) {
                    cx.skip("BlocksCardSwatches:letter");
                }
                out.push_str(&format!("<span title=\"{}\" class=\"{}\">{}</span>", esc(value), esc(&dot), esc(&first.map(String::from).unwrap_or_default())));
            }
        }
    }
    if values.len() > limit {
        out.push_str(&format!("<span class=\"{}\">+{}</span>", swatch::MORE, values.len() - limit));
    }
    out.push_str("</div>");
}

/// `BlocksCardQuickAdd`, idle. Its click is `card_script.rs`.
fn card_quick_add(_kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(sc) = card_of(&cx) else { return };
    let product = sc.product;
    let variant = match s(p, "variant") {
        Some(v @ ("default" | "dark")) => v,
        _ => "outline",
    };
    let look = if sc.boxed {
        boxed::BUTTON
    } else if variant == "dark" {
        QUICK_DARK
    } else {
        button::variant(variant)
    };
    let extra = format!("{}{}", if s(p, "size") == Some("tall") { format!(" {QUICK_TALL}") } else { String::new() }, if yes(p, "caps") { format!(" {QUICK_CAPS}") } else { String::new() });
    let classes = format!("{} {look} {} {}{extra}", button::BASE, bk::FOCUS, if s(p, "width") == Some("fit") { "" } else { "w-full" });
    let preorder_opens = yes(p, "preorderOpens");
    let sold_out = product.available <= 0 && product.preorder.is_none();
    let opens = preorder_opens && !sold_out && (product.preorder.is_some() || product.preorder_on);
    let choose = (opens || product.quick_add_variant_id.is_none()) && !(preorder_opens && sold_out);
    let label = match p.get("label") {
        Some(Json::String(l)) => l.as_str(),
        None | Some(Json::Null) => "",
        Some(_) => {
            cx.skip("BlocksCardQuickAdd:label");
            return;
        }
    };
    let words = if !label.trim().is_empty() { label } else { QUICK_ADD };
    out.push_str(&format!("<div class=\"{}\">", esc(&if sc.boxed { format!("{QUICK_WRAP} {}", boxed::ADD) } else { QUICK_WRAP.to_string() })));
    if choose {
        out.push_str(&format!("<a href=\"{}\" class=\"{}\" data-slot=\"button\">{}</a>", product_href(product), esc(&classes), if opens { PREORDER } else { CHOOSE }));
    } else {
        let text = if sold_out {
            SOLD_OUT.to_string()
        } else if let Some(b) = &product.preorder {
            b.clone()
        } else {
            words.to_string()
        };
        out.push_str(&format!(
            "<button type=\"button\" class=\"{}\" data-slot=\"button\"{}{} aria-live=\"polite\">{}</button>",
            esc(&classes),
            // What `card_script.rs` adds on a click (React's `quickAddVariantId`).
            product.quick_add_variant_id.as_deref().map(|v| format!(" data-variant-id=\"{}\"", esc(v))).unwrap_or_default(),
            if sold_out { " disabled=\"\"" } else { "" },
            esc(&text)
        ));
    }
    out.push_str("</div>");
}

// ---- the grid ----

const GRID_PHONE_CAROUSEL: &str = "max-md:flex max-md:snap-x max-md:snap-mandatory max-md:overflow-x-auto max-md:overscroll-x-contain max-md:pb-2 max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden max-md:[&>*]:shrink-0 max-md:[&>*]:basis-[70%] max-md:[&>*]:snap-start";

fn grid_columns(cols: i64) -> &'static str {
    match cols {
        2 => "md:grid-cols-2",
        3 => "md:grid-cols-3",
        4 => "md:grid-cols-3 lg:grid-cols-4",
        5 => "md:grid-cols-3 lg:grid-cols-5",
        _ => "md:grid-cols-4 lg:grid-cols-6",
    }
}

/// `sizesFor`.
fn sizes_for(columns: i64, phone: f64) -> String {
    let c = columns as f64;
    format!(
        "(min-width: 64rem) {}vw, (min-width: 48rem) {}vw, {}vw",
        num(js_round(100.0 / c)),
        num(js_round(100.0 / c.min(3.0))),
        num(js_round(100.0 / phone))
    )
}

/// `BlocksProductGrid` as the Results grid uses it (`hasCard`, no stand-ins, not editing, the
/// grid layout): every product drawn with the card tree in `content`. `phone_columns` is the
/// raw prop ("1", "2" or "carousel").
#[allow(clippy::too_many_arguments)]
pub fn product_grid(content: Option<&Json>, products: &[CardProduct], columns: f64, phone_columns: &str, gap: f64, phone_gap: Option<f64>, wide_columns: Option<f64>, cx: Cx<'_>, out: &mut String) {
    product_grid_with(content, products, columns, phone_columns, gap, phone_gap, wide_columns, &GridExtra::default(), cx, out)
}

/// The grid's settings the Results grid never sets: `rowGap` (px), `evenRows`, `numbered`.
#[derive(Default)]
pub struct GridExtra {
    pub row_gap: Option<f64>,
    pub even_rows: bool,
    pub numbered: bool,
}

/// "No." before each figure of a numbered grid (`blocksCardContent.grid.number`).
const NUMBER_PREFIX: &str = "No.";
/// `NUMBERED` (blocks-commerce-styles.ts).
mod numbered {
    pub const GRID: &str = "max-md:gap-y-8!";
    pub const ITEM: &str = "group/numbered";
    pub const PLAQUE: &str = "m-0! mb-3! flex items-end gap-1 font-(family-name:--font-heading) leading-none after:ms-2 after:h-px after:flex-1 after:self-center after:bg-(--border) after:content-['']";
    pub const PREFIX: &str = "pb-1 text-xs font-semibold tracking-[0.1em] text-(--muted-foreground) uppercase";
    pub const FIGURE: &str = "text-4xl leading-none font-bold tracking-[0.02em] text-transparent tabular-nums [-webkit-text-stroke:0.09375rem_color-mix(in_srgb,var(--foreground)_38%,transparent)] group-focus-within/numbered:text-(--primary) group-focus-within/numbered:[-webkit-text-stroke-color:var(--primary)] group-hover/numbered:text-(--primary) group-hover/numbered:[-webkit-text-stroke-color:var(--primary)] motion-safe:transition-colors motion-safe:duration-200 md:text-[2.625rem]";
}

/// `BlocksProductGrid`'s grid layout with every setting.
#[allow(clippy::too_many_arguments)]
pub fn product_grid_with(content: Option<&Json>, products: &[CardProduct], columns: f64, phone_columns: &str, gap: f64, phone_gap: Option<f64>, wide_columns: Option<f64>, extra: &GridExtra, cx: Cx<'_>, out: &mut String) {
    if products.is_empty() {
        return;
    }
    if !columns.is_finite() || !gap.is_finite() {
        cx.skip("BlocksProductGrid:setting");
        return;
    }
    // `Math.min(6, Math.max(2, Math.round(columns)))`.
    let cols = js_round(columns).clamp(2.0, 6.0) as i64;
    let carousel = phone_columns == "carousel";
    // `phoneLayoutOf`: `Number(value)`; only exactly 1 is one column.
    let phone_number = { let t = phone_columns.trim(); if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) } };
    let phone: i64 = if !carousel && phone_number == 1.0 { 1 } else { 2 };
    let mut style = Style::new();
    style.put("--grid-gap", &format!("{}rem", num(gap.min(96.0) / 16.0)));
    if let Some(pg) = phone_gap {
        style.put("--grid-phone-gap", &format!("{}rem", num(pg.min(96.0).max(0.0) / 16.0)));
    }
    let wide = match wide_columns {
        Some(w) if w == 4.0 => " min-[100rem]:grid-cols-4",
        Some(w) if w == 5.0 => " min-[100rem]:grid-cols-5",
        Some(w) if w == 6.0 => " min-[100rem]:grid-cols-6",
        _ => "",
    };
    if let Some(rg) = extra.row_gap {
        style.put("rowGap", &format!("{}rem", num(rg.min(96.0) / 16.0)));
    }
    let class = format!(
        "grid w-full gap-(--grid-gap) {} {}{wide}{}{}{}",
        if carousel { GRID_PHONE_CAROUSEL } else if phone == 1 { "grid-cols-1" } else { "grid-cols-2" },
        grid_columns(cols),
        if extra.even_rows { " auto-rows-fr" } else { "" },
        if phone_gap.is_some() { " max-md:gap-(--grid-phone-gap)!" } else { "" },
        if extra.numbered { format!(" {}", numbered::GRID) } else { String::new() }
    );
    let sizes = sizes_for(cols, if carousel { 10.0 / 7.0 } else { phone as f64 });
    out.push_str(&format!("<div data-slot=\"product-grid\" class=\"{}\"{}>", esc(&class), style.attr()));
    for (i, product) in products.iter().enumerate() {
        let scope = Scope {
            product,
            in_card: false,
            ratio: "square".into(),
            radius: "theme".into(),
            boxed: false,
            sizes: sizes.clone(),
        };
        if extra.numbered {
            out.push_str(&format!(
                "<div class=\"flex min-w-0 flex-col {}\"><p aria-hidden=\"true\" class=\"{}\"><span class=\"{}\">{NUMBER_PREFIX}</span><span class=\"{}\">{:02}</span></p>",
                numbered::ITEM,
                esc(numbered::PLAQUE),
                numbered::PREFIX,
                esc(numbered::FIGURE),
                i + 1
            ));
        } else {
            out.push_str("<div class=\"flex min-w-0 flex-col\">");
        }
        slot(content, "div", Some("contents"), None, cx.with_card(&scope), out);
        out.push_str("</div>");
    }
    out.push_str("</div>");
}

/// `BlocksProductGrid`'s `carousel` and `row` layouts: one sideways row of the same cells (no
/// row gap, even rows, numbers or wide columns there).
#[allow(clippy::too_many_arguments)]
pub fn product_line(layout: &str, content: Option<&Json>, products: &[CardProduct], columns: f64, phone_columns: &str, gap: f64, phone_gap: Option<f64>, cx: Cx<'_>, out: &mut String) {
    if products.is_empty() {
        return;
    }
    if !columns.is_finite() || !gap.is_finite() {
        cx.skip("BlocksProductGrid:setting");
        return;
    }
    let cols = js_round(columns).clamp(2.0, 6.0) as i64;
    let carousel_phone = phone_columns == "carousel";
    let phone_number = { let t = phone_columns.trim(); if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) } };
    let phone: i64 = if !carousel_phone && phone_number == 1.0 { 1 } else { 2 };
    let mut style = Style::new();
    style.put("--grid-gap", &format!("{}rem", num(gap.min(96.0) / 16.0)));
    if let Some(pg) = phone_gap {
        style.put("--grid-phone-gap", &format!("{}rem", num(pg.min(96.0).max(0.0) / 16.0)));
    }
    let sizes = sizes_for(cols, if carousel_phone { 10.0 / 7.0 } else { phone as f64 });
    let (slot_name, track, item) = if layout == "carousel" {
        let basis = match cols {
            2 => "basis-[80%] md:basis-[calc((100%-var(--grid-gap))/2)]",
            3 => "basis-[70%] md:basis-[calc((100%-2*var(--grid-gap))/3)]",
            4 => "basis-[70%] md:basis-[calc((100%-2*var(--grid-gap))/3)] lg:basis-[calc((100%-3*var(--grid-gap))/4)]",
            5 => "basis-[70%] md:basis-[calc((100%-2*var(--grid-gap))/3)] lg:basis-[calc((100%-4*var(--grid-gap))/5)]",
            _ => "basis-[60%] md:basis-[calc((100%-3*var(--grid-gap))/4)] lg:basis-[calc((100%-5*var(--grid-gap))/6)]",
        };
        ("product-carousel", "flex snap-x snap-mandatory gap-(--grid-gap) overflow-x-auto overscroll-x-contain pb-2 [scrollbar-width:thin]".to_string(), format!("shrink-0 snap-start {basis}"))
    } else {
        ("product-row", "flex snap-x snap-mandatory gap-(--grid-gap) overflow-x-auto overscroll-x-contain pb-4! [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]".to_string(), "max-w-80 min-w-[11.25rem] flex-[1_0_11.25rem] snap-start".to_string())
    };
    out.push_str(&format!("<div data-slot=\"{slot_name}\" class=\"{}\"{}>", esc(&track), style.attr()));
    for product in products {
        let scope = Scope { product, in_card: false, ratio: "square".into(), radius: "theme".into(), boxed: false, sizes: sizes.clone() };
        out.push_str(&format!("<div class=\"{}\">", esc(&item)));
        slot(content, "div", Some("contents"), None, cx.with_card(&scope), out);
        out.push_str("</div>");
    }
    out.push_str("</div>");
}

#[cfg(test)]
mod tests {
    use super::super::Page;
    use super::*;
    use std::cell::RefCell;

    fn img(url: &str, alt: &str) -> Media {
        Media { url: url.into(), alt: Some(alt.into()), ..Default::default() }
    }

    const CDN: &str = "https://cdn.shopify.com/s/files/1/0676/0824/8486/files/";

    /// The live Waimers collection template's card (Results grid content).
    fn card_tree() -> Json {
        serde_json::from_str(r#"[{"type":"BlocksProductCard","props":{"id":"BlocksProductCard-wm-main-16","gap":0,"even":true,"boxed":true,"ratio":"square","layout":"below","radius":"theme","colours":{"text":"","background":""},"content":[
            {"type":"BlocksCardImage","props":{"id":"BlocksCardImage-wm-main-8","blend":true,"hover":"none","plate":false,"scrub":true,"colours":{"background":""},"padding":{"top":0,"left":0,"right":0,"bottom":0},"pictures":4,"scrubLook":"strip"}},
            {"type":"BlocksCardBadge","props":{"id":"BlocksCardBadge-wm-main-9","kind":"stock","text":"","colours":{"button":"","buttonText":""},"newDays":30,"padding":{"top":0,"left":0,"right":0,"bottom":0},"variant":"default","position":"corner"}},
            {"type":"BlocksCardWishlist","props":{"id":"BlocksCardWishlist-wm-main-10","colours":{"button":""},"padding":{"top":0,"left":0,"right":0,"bottom":0}}},
            {"type":"BlocksGroup","props":{"id":"BlocksGroup-wm-main-14","gap":6,"link":"","wrap":false,"_name":"Details","align":"stretch","width":"fit","height":"fit","radius":"","colours":{"text":"","border":"","background":""},"content":[
                {"type":"BlocksCardTitle","props":{"id":"BlocksCardTitle-wm-main-11","font":"body","size":"small","lines":"two","width":"fit","colours":{"text":""},"padding":{"top":0,"left":0,"right":0,"bottom":0},"reserve":true,"alignment":"left","hideBrand":false,"showVendor":false}},
                {"type":"BlocksCardRating","props":{"id":"BlocksCardRating-wm-main-12","width":"fit","accent":true,"colours":{"text":""},"padding":{"top":0,"left":0,"right":0,"bottom":0},"alignment":"left","showCount":true,"showValue":true}},
                {"type":"BlocksCardPrice","props":{"id":"BlocksCardPrice-wm-main-13","font":"heading","size":"small","width":"fit","saving":true,"status":false,"colours":{"text":""},"padding":{"top":0,"left":0,"right":0,"bottom":0},"showFrom":false,"alignment":"left","showCompare":true}}
            ],"justify":"start","padding":{"top":0,"left":0,"right":0,"bottom":0},"maxWidth":0,"direction":"column","borderStyle":"none","borderWidth":1,"mobileWidth":"fit","stackOnPhone":true}},
            {"type":"BlocksCardQuickAdd","props":{"id":"BlocksCardQuickAdd-wm-main-15","caps":false,"size":"default","label":"Add to cart","width":"fill","colours":{"button":"","buttonText":""},"padding":{"top":0,"left":0,"right":0,"bottom":0},"variant":"default","alignment":"left","preorderOpens":true}}
        ],"padding":{"top":0,"left":0,"right":0,"bottom":0},"productHandle":""}}]"#).unwrap()
    }

    /// One grid cell drawn with the live card tree (as the Results grid draws it: 3 columns, 2 on
    /// a phone), and the blocks it handed back.
    fn cell(p: CardProduct) -> (String, Vec<String>) {
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: None };
        let cx = Cx { page: &page, card: None };
        let mut out = String::new();
        let tree = card_tree();
        product_grid(Some(&tree), &[p], 3.0, "2", 16.0, Some(8.0), Some(4.0), cx, &mut out);
        let skips = page.skips.borrow().clone();
        let start = out.find("<div class=\"flex min-w-0 flex-col\">").unwrap();
        (out[start..out.len() - "</div>".len()].to_string(), skips)
    }

    fn check(p: CardProduct, want: &str) {
        let (got, skips) = cell(p);
        assert!(skips.is_empty(), "handed back: {skips:?}");
        if got != want {
            let at = got.bytes().zip(want.bytes()).take_while(|(a, b)| a == b).count();
            panic!("differs at byte {at}:\n got: {}\nwant: {}", &got[at.saturating_sub(80)..(at + 200).min(got.len())], &want[at.saturating_sub(80)..(at + 200).min(want.len())]);
        }
    }

    fn four(names: [&str; 4], alt: &str) -> Vec<Media> {
        names.iter().map(|n| img(&format!("{CDN}{n}"), alt)).collect()
    }

    #[test]
    fn grid_wrapper_matches_next() {
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: None };
        let mut out = String::new();
        product_grid(Some(&json!([])), &[CardProduct::default()], 3.0, "2", 16.0, Some(8.0), Some(4.0), Cx { page: &page, card: None }, &mut out);
        assert_eq!(
            out,
            "<div data-slot=\"product-grid\" class=\"grid w-full gap-(--grid-gap) grid-cols-2 md:grid-cols-3 min-[100rem]:grid-cols-4 max-md:gap-(--grid-phone-gap)!\" style=\"--grid-gap:1rem;--grid-phone-gap:0.5rem\"><div class=\"flex min-w-0 flex-col\"><div class=\"contents\"></div></div></div>"
        );
        let mut none = String::new();
        product_grid(Some(&json!([])), &[], 3.0, "2", 16.0, None, None, Cx { page: &page, card: None }, &mut none);
        assert_eq!(none, "");
    }

    #[test]
    fn sold_out_card_matches_next() {
        let t = "1337GEAR SHION 紫苑 Glasspad";
        check(
            CardProduct {
                id: "a".into(),
                handle: "1337gear-shion-glasspad".into(),
                title: t.into(),
                vendor: Some("1337GEAR".into()),
                price_paise: Some(1_149_900),
                available: 0,
                images: four(["SHION-FRONT.jpg?v=1785156418", "SHION-FULLPICTURE.jpg?v=1785156418", "SHIONANGLED.jpg?v=1785156418", "SHIONRIGHTANGLED.jpg?v=1785156418"], t),
                quick_add_variant_id: Some("01a291d0-7dfe-733a-a83e-0bf2e182a071".into()),
                ..Default::default()
            },
            include_str!("testdata/card-sold-out.html"),
        );
    }

    #[test]
    fn sale_card_in_stock_matches_next() {
        let t = "AbyssGaming Veil Glasspad";
        check(
            CardProduct {
                id: "b".into(),
                handle: "abyss-gaming-veil-glasspad".into(),
                title: t.into(),
                vendor: Some("AbyssGaming".into()),
                price_paise: Some(749_900),
                mrp_paise: Some(999_900),
                available: 3,
                images: four(["Z1-BackgroundC.png?v=1786624027", "2e9eed213589758dcbf43e2c5331cf1c.jpg?v=1786624566", "B1-Photoroom.png?v=1786624534", "B4-Photoroom.png?v=1786624533"], t),
                quick_add_variant_id: Some("01a291d0-7e36-7000-97be-da9f5f6130d3".into()),
                ..Default::default()
            },
            include_str!("testdata/card-sale-low.html"),
        );
    }

    #[test]
    fn two_picture_card_matches_next() {
        let t = "DYSPHORIA Nico Glasspad";
        check(
            CardProduct {
                id: "c".into(),
                handle: "dysphoria-nico-glasspad".into(),
                title: t.into(),
                vendor: Some("DYSPHORIA".into()),
                price_paise: Some(699_900),
                mrp_paise: Some(799_900),
                available: 2,
                images: vec![img(&format!("{CDN}936c91e4-5d76-4722-8f86-c3bd27d9f147.png?v=1778393760"), t), img(&format!("{CDN}nico_glasspad.png?v=1778393818"), t)],
                quick_add_variant_id: Some("01a291d0-7fed-729e-a7d3-d6d2cb83e4d4".into()),
                ..Default::default()
            },
            include_str!("testdata/card-one-picture.html"),
        );
    }

    #[test]
    fn options_card_matches_next() {
        let t = "TALONGAMES ULTRAPAD P1 Glasspad";
        check(
            CardProduct {
                id: "d".into(),
                handle: "talongames-ultrapad-p1-glasspad".into(),
                title: t.into(),
                vendor: Some("TALONGAMES".into()),
                price_paise: Some(449_900),
                available: 20,
                images: four(
                    [
                        "450_x_400_mm-01-_450_x_400_mm-01-Photoroom.png?v=1786468150",
                        "360_x_300_mm-01-_360_x_300_mm-01-Photoroom.png?v=1786468151",
                        "450_x_400_mm-09-_450_x_400_mm-09.jpg?v=1786467680",
                        "360_x_300_mm-09-_360_x_300_mm-09.jpg?v=1786467714",
                    ],
                    t,
                ),
                variant_prices: Some(vec![("v1".into(), 449_900), ("v2".into(), 599_900)]),
                ..Default::default()
            },
            include_str!("testdata/card-choose.html"),
        );
    }

    #[test]
    fn rating_and_swatches_markup() {
        let product = CardProduct { title: "X".into(), handle: "x".into(), rating: Some((4.666666666666667, 3)), swatches: Some(vec!["Navy Blue".into(), "Zinc".into()]), ..Default::default() };
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: None };
        let scope = Scope { product: &product, in_card: true, ratio: "square".into(), radius: "theme".into(), boxed: false, sizes: SIZES_DEFAULT.into() };
        let cx = Cx { page: &page, card: Some(&scope) };
        let mut out = String::new();
        card_rating("", &d_rating().as_object().unwrap().clone(), cx, &mut out);
        assert!(out.starts_with("<div class=\"flex items-center gap-1.5 text-xs text-(--muted-foreground)\" role=\"img\" aria-label=\"Rated 4.7 out of 5 from 3 reviews\">"));
        assert!(out.contains("style=\"width:93.33333333333333%\""));
        assert!(out.ends_with("<span aria-hidden=\"true\">(<!-- -->3<!-- -->)</span></div>"));
        let mut sw = String::new();
        card_swatches("", &d_swatches().as_object().unwrap().clone(), cx, &mut sw);
        assert!(sw.contains("title=\"Navy Blue\" class=\"inline-flex") && sw.contains("style=\"background:navy\""));
        assert!(sw.contains("rounded-full\">Z</span>"));
        // Outside a card, a card block draws nothing.
        let mut none = String::new();
        card_title("", &d_title().as_object().unwrap().clone(), Cx { page: &page, card: None }, &mut none);
        assert_eq!(none, "");
    }

    #[test]
    fn brand_left_out() {
        assert_eq!(without_brand("Pulsar X2", Some("pulsar")), "X2");
        assert_eq!(without_brand("Pulsar", Some("Pulsar")), "Pulsar");
        assert_eq!(without_brand("Pulsarx X2", Some("Pulsar")), "Pulsarx X2");
    }
}
