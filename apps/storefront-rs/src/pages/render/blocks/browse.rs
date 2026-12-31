//! The collection page's listing blocks and their data: the Rust side of
//! `packages/blocks/src/sections/blocks-theme-browse.tsx` (Collection banner, Product count, Sort,
//! Filters, Active filters, Results grid, Paging) over `blocksBrowseView`
//! (apps/storefront/src/lib/blocks-browse-view.ts) as the collection page builds it
//! (`loadCollectionView` in app/-s/[storeId]/collections/[handle]/page.tsx).
//!
//! The React parts behind these blocks (`blocks-browse-*.tsx`) are client components; each writer
//! writes their first server render (the sheet closed, the sort menu shut). Their markup carries no
//! hooks of its own, so `script` binds by `data-slot` and structure (see there).
use super::html::{bk, button, esc, n, num, s};
use super::{block_defaults, BrowseView, CardProduct, Cx, FilterGroupView, FilterValue, PriceRange, Props, Writer};
use crate::pages::data::db::Tx;
use crate::pages::data::listing::{self, Query};
use crate::pages::render::main_product::html::icon;
use crate::pages::render::own::collection as own;
use crate::AnyErr;
use serde_json::{json, Value as Json};

pub struct Loaded {
    pub view: BrowseView,
    /// The collection's template suffix.
    pub suffix: String,
    /// The page title (SEO, without the store name) and canonical path.
    pub title: String,
    pub canonical: String,
    /// The whole head: title, description, canonical, robots, share pictures, `collectionGraph`.
    pub seo: own::Seo,
}

/// `COLLECTION_PER_PAGE`.
const PER_PAGE: i64 = 24;

// ---- copy (`blocksBrowseContent.ui`) ----

const FILTERS_WORD: &str = "Filters";
const FILTER_WORD: &str = "Filter";
const APPLY: &str = "Apply";
const CLEAR_ALL: &str = "Clear all";
const CLOSE: &str = "Close";
const SORT_BY: &str = "Sort by";
const FROM: &str = "From";
const TO: &str = "To";
const PREVIOUS: &str = "Previous";
const NEXT: &str = "Next";
const LOAD_MORE: &str = "Load more";

fn count_text(n: i64) -> String {
    format!("{n} {}", if n == 1 { "product" } else { "products" })
}
fn results_text(n: i64, q: &str) -> String {
    format!("{n} {} for “{q}”", if n == 1 { "result" } else { "results" })
}
fn page_of(page: i64, pages: i64) -> String {
    format!("Page {page} of {pages}")
}

// ---- class strings (blocks-browse-styles.ts, blocks-listing-styles.ts, blocks-look-styles.ts) ----

macro_rules! line { () => { "border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid!" }; }
macro_rules! strong { () => { "border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]!" }; }
macro_rules! soft { () => { "bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]!" }; }
macro_rules! quiet_small {
    () => {
        concat!(
            "inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-(--radius)! ",
            line!(), " ", strong!(), " ", soft!(),
            " px-4! text-sm! font-semibold! whitespace-nowrap text-(--foreground)! no-underline transition-[background-color,scale] hover:bg-[color-mix(in_srgb,var(--foreground)_10%,transparent)]! active:scale-[0.97]"
        )
    };
}
macro_rules! surface_base {
    () => {
        "border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) bg-(--muted) text-(--foreground) shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.05),0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]"
    };
}
macro_rules! card_clear { () => { "text-sm text-(--muted-foreground)! underline underline-offset-4 hover:text-(--foreground)!" }; }
macro_rules! square { () => { "inline-flex size-11 items-center justify-center rounded-(--radius) text-sm font-medium no-underline" }; }

const QUIET_SMALL: &str = quiet_small!();

struct Banner {
    root: &'static str,
    words: &'static str,
    title: &'static str,
    /// The description's class: kept for when `RichTextRenderer` is ported.
    #[allow(dead_code)]
    text: &'static str,
}

const BANNER: Banner = Banner {
    root: "flex w-full flex-col gap-4 md:flex-row md:items-end md:justify-between",
    words: "flex max-w-[45rem] flex-col gap-3",
    title: "m-0 font-(family-name:--font-heading) text-3xl font-semibold text-(--foreground) md:text-4xl",
    text: "text-sm leading-relaxed text-(--muted-foreground) [&_p]:m-0 [&_p+p]:mt-2",
};
const BANNER_PANEL: Banner = Banner {
    root: concat!(
        surface_base!(),
        " rounded-[calc(var(--radius)*2)]",
        " flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-3 overflow-hidden bg-[radial-gradient(55%_140%_at_92%_0%,color-mix(in_srgb,var(--primary)_16%,transparent),transparent_70%),radial-gradient(40%_90%_at_0%_100%,color-mix(in_srgb,var(--primary)_16%,transparent),transparent_70%)] px-[clamp(1.25rem,3vw,3rem)] py-[clamp(1.25rem,2vw,2rem)]"
    ),
    words: "flex max-w-full min-w-0 flex-col gap-3",
    title: "m-0! max-w-full font-(family-name:--font-heading)! text-[clamp(2.5rem,1.5rem+5vw,6.5rem)]! leading-[1.12]! font-bold! tracking-[-0.04em]! text-(--foreground)! normal-case! wrap-anywhere",
    text: "max-w-[45rem] text-base leading-relaxed text-(--muted-foreground) [&_p]:m-0 [&_p+p]:mt-2",
};
const BANNER_PANEL_COUNT: &str = concat!(
    "m-0 shrink-0 rounded-[calc(var(--radius)*0.85)] ",
    line!(), " ", strong!(), " ", soft!(),
    " px-3 py-1.5 text-[0.8125rem] leading-normal font-medium whitespace-nowrap text-(--muted-foreground)"
);

const COUNT: &str = "m-0 text-sm text-(--muted-foreground)";
const COUNT_LARGE: &str = "m-0 text-xl leading-[1.2] font-semibold tracking-[-0.015em] wrap-anywhere text-(--foreground)";

const SORT_ROOT: &str = "flex items-center gap-2 text-sm text-(--muted-foreground)";
const SORT_SELECT: &str = "h-10 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) bg-transparent px-3 pr-8 text-sm text-(--foreground)";

const SORT_MENU_ROOT: &str = "group/sort relative max-w-full";
const SORT_MENU_BUTTON: &str = concat!(
    "flex min-h-11 max-w-full cursor-pointer list-none items-center gap-2 rounded-(--radius) ",
    line!(), " ", strong!(),
    " bg-(--muted) px-3 text-sm whitespace-nowrap text-(--foreground) [&::-webkit-details-marker]:hidden"
);
const SORT_MENU_LABEL: &str = "text-(--muted-foreground)";
const SORT_MENU_VALUE: &str = "truncate font-medium";
const SORT_MENU_CHEVRON: &str = "shrink-0 motion-safe:transition-transform motion-safe:duration-150 group-open/sort:rotate-180";
const SORT_MENU_LIST: &str = concat!(
    "absolute top-[calc(100%+0.5rem)] left-0 z-20 m-0 w-max max-w-[calc(100vw-2rem)] min-w-full origin-top list-none group-data-end/sort:right-0 group-data-end/sort:left-auto motion-safe:transition-[opacity,scale] motion-safe:duration-150 motion-safe:ease-(--ease-out) starting:scale-[0.97] starting:opacity-0 ",
    "rounded-[calc(var(--radius)*1.15)] ", line!(), " ", strong!(),
    " bg-[color-mix(in_srgb,var(--foreground)_3%,var(--muted))] p-1 shadow-[0_1rem_2.5rem_-0.75rem_rgb(10_10_10/0.35)]"
);
const SORT_MENU_ROW: &str = "flex min-h-10 items-center justify-between gap-4 rounded-[calc(var(--radius)*0.85)] px-3 text-sm whitespace-nowrap text-(--foreground)! no-underline hover:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)] hover:text-(--primary)! aria-[current=true]:font-medium";

/// `FILTERS` / `FILTERS_CARD`.
struct F {
    sidebar: &'static str,
    head: &'static str,
    bar: &'static str,
    bar_heading: &'static str,
    menus: &'static str,
    menu: &'static str,
    menu_button: &'static str,
    menu_panel: &'static str,
    drawer: &'static str,
    phone_button: &'static str,
    sheet: &'static str,
    sheet_head: &'static str,
    sheet_body: &'static str,
    close: &'static str,
    group: &'static str,
    summary: &'static str,
    values: &'static str,
    check: &'static str,
    box_: &'static str,
    count_num: &'static str,
    price: &'static str,
    price_input: &'static str,
    apply: &'static str,
    heading: &'static str,
}

const FILTERS: F = F {
    sidebar: "hidden w-full flex-col md:flex",
    head: "flex w-full flex-wrap items-center justify-between gap-3 md:pb-3",
    bar: "hidden w-full flex-wrap items-center gap-x-4 gap-y-3 md:flex",
    bar_heading: "text-sm font-medium text-(--foreground)",
    menus: "flex flex-wrap items-center gap-2",
    menu: "group/menu relative",
    menu_button: "flex h-10 cursor-pointer list-none items-center gap-2 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) px-4 text-sm font-medium text-(--foreground) group-open/menu:border-(--foreground) [&::-webkit-details-marker]:hidden",
    menu_panel: "absolute top-[calc(100%+0.375rem)] left-0 z-20 group-data-end/menu:right-0 group-data-end/menu:left-auto flex max-h-80 w-64 flex-col gap-2 overflow-y-auto rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-(--background) p-4 shadow-lg",
    drawer: "md:mt-0! md:mr-0! md:ml-auto! md:h-dvh! md:w-[24rem]! md:rounded-none!",
    phone_button: "inline-flex h-10 items-center gap-2 rounded-(--radius)! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! border-(--border)! bg-transparent! px-4 text-sm font-medium text-(--foreground)",
    sheet: "fixed inset-0 m-0 mt-auto h-[85dvh] max-h-none w-full max-w-none rounded-t-[calc(var(--radius)*2+0.75rem)] border-0 bg-(--background) p-0 text-(--foreground) backdrop:bg-black/50",
    sheet_head: "sticky top-0 z-[1] flex items-center justify-between border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-(--background) px-5 py-4",
    sheet_body: "flex flex-col px-5 pb-6",
    close: "inline-flex size-9 items-center justify-center rounded-full border-0! bg-(--muted)! text-(--foreground)",
    group: "border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) py-3",
    summary: "flex cursor-pointer list-none items-center justify-between py-1 text-sm font-medium text-(--foreground) [&::-webkit-details-marker]:hidden",
    values: "flex flex-col gap-2 pt-3",
    check: "flex cursor-pointer items-center gap-3 text-sm text-(--foreground)",
    box_: "size-4 accent-(--foreground)",
    count_num: "ml-auto text-xs text-(--muted-foreground)",
    price: "flex items-center gap-2",
    price_input: "h-10 w-full min-w-0 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) bg-transparent px-3 text-sm text-(--foreground)",
    apply: "mt-4 inline-flex h-10 w-full items-center justify-center rounded-(--radius)! border-0! bg-(--primary)! text-sm font-medium text-(--primary-foreground)!",
    heading: "m-0! pb-2 text-base! font-semibold! text-(--foreground)",
};

const FILTERS_CARD: F = F {
    phone_button: QUIET_SMALL,
    sheet: "fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none border-0 bg-(--background) p-0 text-(--foreground) backdrop:bg-black/60",
    drawer: "md:mr-auto! md:w-[24rem]!",
    sheet_body: "flex flex-col px-5",
    close: "inline-flex size-11 cursor-pointer items-center justify-center rounded-full border-0! bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]! text-(--foreground)",
    group: "group/fold border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) py-2 last-of-type:border-b-0!",
    summary: "flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-(--foreground) [&::-webkit-details-marker]:hidden",
    values: "flex flex-col gap-1 pt-1 pb-2",
    check: "flex min-h-9 cursor-pointer items-center gap-3 py-1 text-sm text-(--foreground) hover:text-(--primary)",
    box_: "m-0 size-4 shrink-0 accent-(--button,var(--primary))",
    count_num: "ml-auto! text-sm text-(--muted-foreground)",
    price_input: "h-11 w-full min-w-0 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) bg-transparent px-3 text-sm text-(--foreground)",
    apply: concat!("mt-2 w-full ", quiet_small!()),
    heading: "m-0! text-base! leading-[1.1]! font-bold! tracking-[-0.01em]! text-(--foreground)!",
    ..FILTERS
};

const FILTER_CARD_ROOT: &str = concat!(
    surface_base!(),
    " rounded-[calc(var(--radius)*1.5)]",
    " w-full overflow-y-auto overscroll-y-contain px-[1.125rem] py-4 [scrollbar-width:thin] lg:max-h-[calc(100svh-var(--header-sticky-height,4.75rem)-2.5rem)]"
);
const FILTER_CARD_HEAD: &str = "flex items-center justify-between gap-3 border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) pb-3";
const FILTER_CARD_CLEAR: &str = card_clear!();
const FILTER_CARD_CHEVRON: &str = "shrink-0 motion-safe:transition-transform motion-safe:duration-150 group-open/fold:rotate-180";
const FILTER_CARD_APPLY_SHEET: &str = "sticky bottom-0 bg-(--background) pt-1 pb-[calc(1rem+env(safe-area-inset-bottom,0rem))]";

struct Chips {
    root: &'static str,
    chip: &'static str,
    clear: &'static str,
}
const CHIPS: Chips = Chips {
    root: "m-0 flex list-none flex-wrap items-center gap-2 p-0",
    chip: "inline-flex h-8 items-center gap-2 rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) px-3 text-xs text-(--foreground) no-underline hover:border-(--foreground)",
    clear: "text-xs text-(--muted-foreground) underline underline-offset-4",
};
const CHIPS_SOFT: Chips = Chips {
    root: "m-0 flex min-w-0 list-none flex-wrap items-center gap-2 p-0",
    chip: concat!("inline-flex min-h-8 items-center gap-2 rounded-(--radius) ", line!(), " border-(--border) bg-(--muted) px-3 text-sm text-(--foreground)! no-underline hover:border-(--foreground)!"),
    clear: concat!("inline-flex min-h-8 items-center ", card_clear!()),
};

struct Pages {
    root: &'static str,
    page: &'static str,
    current: &'static str,
    edge: &'static str,
    gap: &'static str,
}
const PAGES: Pages = Pages {
    root: "flex w-full items-center justify-center gap-1 pt-4",
    page: "inline-flex size-10 items-center justify-center rounded-(--radius) text-sm text-(--foreground) no-underline hover:bg-(--muted)",
    current: "inline-flex size-10 items-center justify-center rounded-(--radius) bg-(--foreground) text-sm font-medium text-(--background)",
    edge: "inline-flex h-10 items-center px-3 text-sm text-(--foreground) no-underline hover:underline",
    gap: "inline-flex size-10 items-center justify-center text-sm text-(--muted-foreground)",
};
const PAGES_STATUS: &str = "text-xs text-(--muted-foreground)";
const PAGES_SQUARE: Pages = Pages {
    root: "flex w-full flex-wrap items-center justify-center gap-1 pt-4",
    page: concat!(square!(), " text-(--foreground)! hover:bg-(--muted)"),
    current: concat!(square!(), " bg-(--foreground) text-(--background)!"),
    edge: concat!(square!(), " ", line!(), " border-(--border) text-(--foreground)! hover:border-(--foreground)!"),
    gap: concat!(square!(), " text-(--muted-foreground)"),
};

// ---- small helpers ----

/// `n.toLocaleString('en-IN')` for a whole number: Indian digit groups (`1,23,456`).
pub(super) fn en_in(v: f64) -> String {
    if !v.is_finite() || v.fract() != 0.0 || v.abs() >= 1e15 {
        return num(v);
    }
    let neg = v < 0.0;
    let digits = format!("{}", v.abs() as i64);
    let mut out = String::new();
    let len = digits.len();
    if len <= 3 {
        out.push_str(&digits);
    } else {
        let (head, tail) = digits.split_at(len - 3);
        let hb = head.as_bytes();
        for (i, c) in hb.iter().enumerate() {
            if i > 0 && (hb.len() - i) % 2 == 0 {
                out.push(',');
            }
            out.push(*c as char);
        }
        out.push(',');
        out.push_str(tail);
    }
    if neg {
        format!("-{out}")
    } else {
        out
    }
}

/// JS truthiness of the listing's description (`view.description`).
fn truthy(v: &Json) -> bool {
    match v {
        Json::Null => false,
        Json::Bool(b) => *b,
        Json::String(t) => !t.is_empty(),
        Json::Number(x) => x.as_f64().is_some_and(|f| f != 0.0),
        _ => true,
    }
}

/// `isColourOption`.
fn is_colour_option(name: &str) -> bool {
    matches!(name.trim().to_lowercase().as_str(), "colour" | "color" | "colours" | "colors" | "rang" | "shade")
}

/// `pageLink`.
fn page_link(view: &BrowseView, n: i64) -> String {
    view.page_href.replace("{page}", &n.to_string())
}

/// `sortHref`: the listing's address with another sort, filters and words kept, page back to 1.
fn sort_href(view: &BrowseView, sort: &str) -> String {
    let first = view.page_href.replace("{page}", "1");
    let (path, query) = match first.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (first.clone(), String::new()),
    };
    let mut pairs: Vec<(String, String)> = form_urlencoded::parse(query.as_bytes()).into_owned().filter(|(k, _)| k != "page").collect();
    match pairs.iter().position(|(k, _)| k == "sort_by") {
        Some(at) => {
            pairs[at].1 = sort.to_string();
            let mut seen = false;
            pairs.retain(|(k, _)| {
                if k != "sort_by" {
                    return true;
                }
                let keep = !seen;
                seen = true;
                keep
            });
        }
        None => pairs.push(("sort_by".into(), sort.to_string())),
    }
    let mut ser = form_urlencoded::Serializer::new(String::new());
    for (k, v) in &pairs {
        ser.append_pair(k, v);
    }
    let qs = ser.finish();
    if qs.is_empty() {
        path
    } else {
        format!("{path}?{qs}")
    }
}

/// `withView` with editing false: the listing, or nothing on a page without one.
fn view_of<'a>(cx: &Cx<'a>) -> Option<&'a BrowseView> {
    cx.page.browse
}

// ---- writers ----

pub fn writer(kind: &str) -> Option<Writer> {
    let (defaults, render): (fn() -> Json, fn(&str, &Props, Cx<'_>, &mut String)) = match kind {
        "BlocksCollectionBanner" => (
            || block_defaults(json!({ "showTitle": true, "showDescription": true, "showImage": true, "width": "fill", "alignment": "left" }), &["text", "background"], true),
            banner,
        ),
        "BlocksProductCount" => (|| block_defaults(json!({ "width": "fit", "alignment": "left" }), &["text"], true), product_count),
        "BlocksSortSelect" => (|| block_defaults(json!({ "width": "fit", "alignment": "left" }), &["text", "input"], true), sort_select),
        "BlocksFacetFilters" => (
            || block_defaults(json!({ "heading": FILTERS_WORD, "width": "fill", "alignment": "left" }), &["text", "border", "button", "buttonText"], true),
            facet_filters,
        ),
        "BlocksActiveFilters" => (|| block_defaults(json!({ "width": "fit", "alignment": "left" }), &["text", "border"], true), active_filters),
        // `content: defaultGridCard()`: a grid saved without its card hands back (see `results_grid`).
        "BlocksResultsGrid" => (|| block_defaults(json!({ "columns": 3, "phoneColumns": "2", "gap": 24, "content": null }), &["text"], true), results_grid),
        "BlocksPagination" => (|| block_defaults(json!({ "look": "numbers", "width": "fill", "alignment": "left" }), &["text"], true), pagination),
        _ => return None,
    };
    Some(Writer { defaults, own: false, render })
}

/// `BlocksBrowseBanner`.
fn banner(_: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(view) = view_of(&cx) else { return };
    let show_title = p.get("showTitle") != Some(&Json::Bool(false));
    let show_description = p.get("showDescription") != Some(&Json::Bool(false));
    let show_image = p.get("showImage") != Some(&Json::Bool(false));
    let panel = s(p, "look") == Some("panel");
    let show_count = p.get("showCount") == Some(&Json::Bool(true));
    if show_description && truthy(&view.description) {
        // `RichTextRenderer` over the collection's description: not ported.
        cx.skip("BlocksCollectionBanner:description");
        return;
    }
    if show_image && view.image_url.as_deref().is_some_and(|u| !u.is_empty()) {
        // `Picture` (variants, srcset): not ported.
        cx.skip("BlocksCollectionBanner:image");
        return;
    }
    let b = if panel { &BANNER_PANEL } else { &BANNER };
    out.push_str(&format!("<div class=\"{}\" data-slot=\"collection-banner\"><div class=\"{}\">", esc(b.root), esc(b.words)));
    if show_title {
        out.push_str(&format!("<h1 class=\"{}\">{}</h1>", esc(b.title), esc(&view.title)));
    }
    out.push_str("</div>");
    if panel && show_count {
        out.push_str(&format!("<p class=\"{}\">{}</p>", esc(BANNER_PANEL_COUNT), count_text(view.total)));
    }
    out.push_str("</div>");
}

/// `BlocksBrowseCount`.
fn product_count(_: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(view) = view_of(&cx) else { return };
    out.push_str(&count_html(view, s(p, "look").unwrap_or("plain")));
}

fn count_html(view: &BrowseView, look: &str) -> String {
    let text = match view.q.as_deref() {
        Some(q) if look != "short" && view.kind == "search" && !q.is_empty() => {
            if look == "large" && view.total == 0 {
                format!("No results for “{q}”")
            } else {
                results_text(view.total, q)
            }
        }
        _ => count_text(view.total),
    };
    let mut out = format!("<div class=\"flex flex-col gap-1\"><p class=\"{}\" aria-live=\"polite\">{}</p>", esc(if look == "large" { COUNT_LARGE } else { COUNT }), esc(&text));
    if let Some(c) = view.corrected.as_deref() {
        if !c.is_empty() {
            out.push_str(&format!("<p class=\"{}\">{}</p>", esc(COUNT), esc(&format!("Showing results for “{c}”"))));
        }
    }
    out.push_str("</div>");
    out
}

/// `BlocksBrowseSort`: the select (nothing with fewer than two orders).
fn sort_plain(view: &BrowseView) -> String {
    if view.sorts.len() < 2 {
        return String::new();
    }
    let mut out = format!("<label class=\"{}\"><span>{SORT_BY}</span><select class=\"{}\">", esc(SORT_ROOT), esc(&format!("{SORT_SELECT} {}", bk::FOCUS)));
    for (value, label) in &view.sorts {
        out.push_str(&format!("<option value=\"{}\"{}>{}</option>", esc(value), if *value == view.sort { " selected=\"\"" } else { "" }, esc(label)));
    }
    out.push_str("</select></label>");
    out
}

/// `BlocksBrowseSortMenu`, shut.
fn sort_menu(view: &BrowseView) -> String {
    let label = view.sorts.iter().find(|(v, _)| *v == view.sort).map(|(_, l)| l.as_str()).unwrap_or("");
    let mut out = format!(
        "<details class=\"{}\" data-slot=\"sort-menu\"><summary class=\"{}\"><span class=\"{}\">{SORT_BY}</span><span class=\"{}\">{}</span><span aria-hidden=\"true\" class=\"{}\">{}</span></summary><ul class=\"{}\">",
        esc(SORT_MENU_ROOT),
        esc(&format!("{SORT_MENU_BUTTON} {}", bk::FOCUS)),
        esc(SORT_MENU_LABEL),
        esc(SORT_MENU_VALUE),
        esc(label),
        esc(SORT_MENU_CHEVRON),
        icon("chevron-down", 14),
        esc(SORT_MENU_LIST),
    );
    for (value, label) in &view.sorts {
        let current = *value == view.sort;
        out.push_str(&format!(
            "<li><a href=\"{}\" rel=\"nofollow\"{} class=\"{}\">{}{}</a></li>",
            esc(&sort_href(view, value)),
            if current { " aria-current=\"true\"" } else { "" },
            esc(&format!("{SORT_MENU_ROW} {}", bk::FOCUS)),
            esc(label),
            if current { icon("check", 14) } else { String::new() },
        ));
    }
    out.push_str("</ul></details>");
    out
}

fn sort_select(_: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(view) = view_of(&cx) else { return };
    if s(p, "look") != Some("menu") {
        out.push_str(&sort_plain(view));
    } else if view.sorts.len() > 1 {
        out.push_str(&sort_menu(view));
    }
}

/// `BlocksBrowseFilterForm`; `look` is 'plain', 'card' or 'sheet'.
fn filter_form(view: &BrowseView, id_prefix: &str, show_counts: bool, menus: bool, look: &str) -> String {
    let card = look != "plain";
    let st = if card { &FILTERS_CARD } else { &FILTERS };
    let mut out = format!("<form action=\"{}\" method=\"get\"{}>", esc(&view.path), if menus { format!(" class=\"{}\"", esc(st.menus)) } else { String::new() });
    if let Some(q) = view.q.as_deref().filter(|q| !q.is_empty()) {
        out.push_str(&format!("<input type=\"hidden\" name=\"q\" value=\"{}\"/>", esc(q)));
    }
    if let Some(sp) = view.sort_param.as_deref().filter(|v| !v.is_empty()) {
        out.push_str(&format!("<input type=\"hidden\" name=\"sort_by\" value=\"{}\"/>", esc(sp)));
    }
    for g in &view.groups {
        out.push_str("<details");
        if !menus && g.open {
            out.push_str(" open=\"\"");
        }
        if menus {
            out.push_str(&format!(" name=\"{}\"", esc(&format!("{id_prefix}-menus"))));
        }
        out.push_str(&format!(" class=\"{}\"><summary class=\"{}\">{}", esc(if menus { st.menu } else { st.group }), esc(if menus { st.menu_button } else { st.summary }), esc(&g.title)));
        if menus {
            out.push_str(&icon("chevron-down", 14));
        } else if card {
            out.push_str(&format!("<span aria-hidden=\"true\" class=\"{}\">{}</span>", esc(FILTER_CARD_CHEVRON), icon("chevron-down", 16)));
        } else {
            out.push_str("<span aria-hidden=\"true\">+</span>");
        }
        out.push_str(&format!("</summary><div class=\"{}\">", esc(if menus { st.menu_panel } else { st.values })));
        if let Some(pr) = &g.price {
            out.push_str(&price_fields(st, id_prefix, &g.id, pr, menus));
        } else {
            for v in &g.values {
                out.push_str(&value_row(st, &g.param, v, show_counts, card));
            }
        }
        out.push_str("</div></details>");
    }
    if !menus {
        let class = if card { format!("{} {}", st.apply, bk::FOCUS) } else { st.apply.to_string() };
        let b = format!("<button type=\"submit\" class=\"{}\">{APPLY}</button>", esc(&class));
        if look == "sheet" {
            out.push_str(&format!("<div class=\"{}\">{b}</div>", esc(FILTER_CARD_APPLY_SHEET)));
        } else {
            out.push_str(&b);
        }
    }
    out.push_str("</form>");
    out
}

fn price_fields(st: &F, id_prefix: &str, id: &str, pr: &PriceRange, menus: bool) -> String {
    let input = |which: &str, name: &str, placeholder: &str, label: &str, value: Option<f64>| {
        format!(
            "<input id=\"{}\" class=\"{}\" type=\"number\" min=\"0\" inputMode=\"numeric\" placeholder=\"{}\" aria-label=\"{}\" name=\"{}\" value=\"{}\"/>",
            esc(&format!("{id_prefix}-{id}-{which}")),
            esc(st.price_input),
            esc(placeholder),
            esc(label),
            esc(name),
            value.map(num).unwrap_or_default(),
        )
    };
    let mut out = format!(
        "<div class=\"flex flex-col gap-2\"><p class=\"m-0 text-xs text-(--muted-foreground)\">The highest price is ₹{}</p><div class=\"{}\">",
        en_in(pr.max),
        esc(st.price)
    );
    out.push_str(&input("min", &pr.min_param, FROM, FROM, pr.min));
    out.push_str("<span aria-hidden=\"true\">–</span>");
    out.push_str(&input("max", &pr.max_param, &num(pr.max), TO, pr.to));
    out.push_str("</div>");
    if menus {
        out.push_str(&format!("<button type=\"submit\" class=\"{}\">{APPLY}</button>", esc(st.apply)));
    }
    out.push_str("</div>");
    out
}

fn value_row(st: &F, param: &str, v: &FilterValue, show_counts: bool, card: bool) -> String {
    let mut out = format!(
        "<label class=\"{}\"><input type=\"checkbox\" class=\"{}\" name=\"{}\"{} value=\"{}\"/><span>{}</span>",
        esc(st.check),
        esc(st.box_),
        esc(param),
        if v.checked { " checked=\"\"" } else { "" },
        esc(&v.value),
        esc(&v.label),
    );
    if show_counts {
        let c = if card { format!("({})", v.count) } else { v.count.to_string() };
        out.push_str(&format!("<span class=\"{}\">{c}</span>", esc(st.count_num)));
    }
    out.push_str("</label>");
    out
}

/// `BlocksBrowseFilters` (and `BlocksBrowseFilterCard` for the card sidebar).
fn facet_filters(_: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(view) = view_of(&cx) else { return };
    let heading = s(p, "heading").unwrap_or("");
    let layout: &str = match p.get("layout") {
        None => "sidebar",
        Some(Json::String(l)) => l.as_str(),
        Some(_) => "",
    };
    let show_sort = p.get("showSort") == Some(&Json::Bool(true));
    let show_counts = p.get("showCounts") != Some(&Json::Bool(false));
    let swatches = p.get("swatches") == Some(&Json::Bool(true));
    let card = s(p, "look") == Some("card");
    if view.groups.is_empty() {
        if show_sort {
            out.push_str(&sort_plain(view));
        }
        return;
    }
    if swatches && view.groups.iter().any(|g| g.price.is_none() && !g.values.is_empty() && is_colour_option(&g.title)) {
        // `FilterSwatch` (`swatchColour`'s colour names): not ported.
        cx.skip("BlocksFacetFilters:swatches");
        return;
    }
    if card && layout == "sidebar" {
        let h = if heading.is_empty() { FILTERS_WORD } else { heading };
        out.push_str(&format!(
            "<aside class=\"{}\" aria-label=\"{}\" data-slot=\"filters\" data-look=\"card\"><div class=\"{}\"><h2 class=\"{}\">{}</h2>",
            esc(FILTER_CARD_ROOT),
            esc(h),
            esc(FILTER_CARD_HEAD),
            esc(FILTERS_CARD.heading),
            esc(h)
        ));
        if !view.active.is_empty() {
            out.push_str(&format!("<a href=\"{}\" class=\"{}\">{CLEAR_ALL}</a>", esc(&view.clear_href), esc(&format!("{FILTER_CARD_CLEAR} {}", bk::FOCUS))));
        }
        out.push_str("</div>");
        out.push_str(&filter_form(view, "side", show_counts, false, "card"));
        out.push_str("</aside>");
        return;
    }
    let picked = view.active.len();
    let drawer = layout == "drawer";
    let st = if card { &FILTERS_CARD } else { &FILTERS };
    let button = format!(
        "<button type=\"button\" class=\"{}\">{}{}</button>",
        esc(&format!("{} {}", st.phone_button, if card { bk::FOCUS } else if drawer { "" } else { "md:hidden" })),
        if card { FILTERS_WORD } else { FILTER_WORD },
        if picked > 0 { format!("<span>(<!-- -->{picked}<!-- -->)</span>") } else { String::new() },
    );
    out.push_str(&format!(
        "<div class=\"{}\" data-slot=\"filters\"{}>",
        if card { "shrink-0" } else { "w-full" },
        if card || layout == "sidebar" { "" } else { " data-filters-wide=\"\"" }
    ));
    if show_sort {
        out.push_str(&format!("<div class=\"{}\">{button}{}</div>", esc(&format!("{} {}", FILTERS.head, if layout == "bar" { "md:hidden" } else { "" })), sort_plain(view)));
    } else {
        out.push_str(&button);
    }
    if layout == "sidebar" {
        out.push_str(&format!("<div class=\"{}\">", esc(FILTERS.sidebar)));
        if !heading.is_empty() {
            out.push_str(&format!("<h2 class=\"{}\">{}</h2>", esc(FILTERS.heading), esc(heading)));
        }
        out.push_str(&filter_form(view, "side", show_counts, false, "plain"));
        out.push_str("</div>");
    }
    if layout == "bar" {
        out.push_str(&format!("<div class=\"{}\">", esc(FILTERS.bar)));
        if !heading.is_empty() {
            out.push_str(&format!("<span class=\"{}\">{}</span>", esc(FILTERS.bar_heading), esc(heading)));
        }
        out.push_str(&filter_form(view, "bar", show_counts, true, "plain"));
        if show_sort {
            out.push_str(&format!("<div class=\"ml-auto\">{}</div>", sort_plain(view)));
        }
        out.push_str("</div>");
    }
    out.push_str(&format!(
        "<dialog class=\"{}\" aria-label=\"{FILTERS_WORD}\"><div class=\"{}\"><span class=\"{}text-base font-semibold\">{FILTERS_WORD}{}</span><button type=\"button\" class=\"{}\" aria-label=\"{CLOSE}\">{}</button></div><div class=\"{}\">{}</div></dialog></div>",
        esc(&format!("{} {}", st.sheet, if drawer { st.drawer } else { "" })),
        esc(FILTERS.sheet_head),
        if card { "flex flex-col " } else { "" },
        if card { format!("<span class=\"{}\">{}</span>", esc(COUNT), count_text(view.total)) } else { String::new() },
        esc(st.close),
        if card { icon("close", 18) } else { "×".to_string() },
        esc(st.sheet_body),
        filter_form(view, "sheet", show_counts, false, if card { "sheet" } else { "plain" }),
    ));
}

/// `BlocksBrowseChips`.
fn active_filters(_: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(view) = view_of(&cx) else { return };
    if view.active.is_empty() {
        return;
    }
    let look = s(p, "look").unwrap_or("pills");
    if look == "clear" {
        out.push_str(&format!("<a href=\"{}\" class=\"{}\">{CLEAR_ALL}</a>", esc(&view.clear_href), esc(&format!("{QUIET_SMALL} {}", bk::FOCUS))));
        return;
    }
    let c = if look == "soft" { &CHIPS_SOFT } else { &CHIPS };
    out.push_str(&format!("<ul class=\"{}\" data-slot=\"active-filters\">", esc(c.root)));
    for (label, href) in &view.active {
        out.push_str(&format!(
            "<li><a href=\"{}\" class=\"{}\" aria-label=\"{}\">{}<span aria-hidden=\"true\">×</span></a></li>",
            esc(href),
            esc(c.chip),
            esc(&format!("Remove filter {label}")),
            esc(label)
        ));
    }
    out.push_str(&format!("<li><a href=\"{}\" class=\"{}\">{CLEAR_ALL}</a></li></ul>", esc(&view.clear_href), esc(c.clear)));
}

/// The Results grid: every product drawn with the card tree.
fn results_grid(_: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(view) = view_of(&cx) else { return };
    let content = p.get("content");
    if matches!(content, None | Some(Json::Null)) {
        // `defaultGridCard()`: the code default card tree is not copied here.
        cx.skip("BlocksResultsGrid:default-card");
        return;
    }
    let phone = match p.get("phoneColumns") {
        Some(Json::String(t)) => t.clone(),
        Some(Json::Number(x)) => num(x.as_f64().unwrap_or(f64::NAN)),
        _ => String::new(),
    };
    out.push_str("<div class=\"w-full\" data-slot=\"results-grid\">");
    super::card::product_grid(content, &view.products, n(p, "columns").unwrap_or(f64::NAN), &phone, n(p, "gap").unwrap_or(f64::NAN), n(p, "phoneGap"), n(p, "wideColumns"), cx, out);
    out.push_str("</div>");
}

/// `BlocksBrowsePages`.
fn pagination(_: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(view) = view_of(&cx) else { return };
    out.push_str(&pages_html(view, s(p, "look").unwrap_or("numbers")));
}

/// The pages to list: the first, the last and two either side of this one; 0 is a gap.
fn pages_around(page: i64, pages: i64) -> Vec<i64> {
    let mut out: Vec<i64> = vec![];
    for k in 1..=pages {
        if k == 1 || k == pages || (k - page).abs() <= 2 {
            out.push(k);
        } else if out.last() != Some(&0) {
            out.push(0);
        }
    }
    out
}

pub(super) fn pages_html(view: &BrowseView, look: &str) -> String {
    if view.pages <= 1 {
        return String::new();
    }
    let last = view.page >= view.pages;
    if look == "button" {
        let mut out = format!(
            "<div class=\"{}\"><p class=\"{}\">{}</p>",
            esc(&format!("{} flex-col gap-2", PAGES.root)),
            esc(&format!("m-0 {PAGES_STATUS}")),
            page_of(view.page, view.pages)
        );
        if !last {
            out.push_str(&format!(
                "<a href=\"{}\" class=\"{}\" rel=\"next\">{LOAD_MORE}</a>",
                esc(&page_link(view, view.page + 1)),
                esc(&format!("{} {}", button::BASE, button::OUTLINE))
            ));
        }
        out.push_str("</div>");
        return out;
    }
    let squares = look == "squares";
    let st = if squares { &PAGES_SQUARE } else { &PAGES };
    let ring = if squares { format!(" {}", bk::FOCUS) } else { String::new() };
    let edge = |word: &str, rotate: &str| {
        if squares {
            format!("<span class=\"sr-only\">{word}</span><span aria-hidden=\"true\" class=\"{rotate}\">{}</span>", icon("chevron-down", 16))
        } else {
            word.to_string()
        }
    };
    let mut out = format!("<nav class=\"{}\" aria-label=\"{}\">", esc(st.root), page_of(view.page, view.pages));
    if view.page > 1 {
        out.push_str(&format!("<a href=\"{}\" class=\"{}\" rel=\"prev\">{}</a>", esc(&page_link(view, view.page - 1)), esc(&format!("{}{ring}", st.edge)), edge(PREVIOUS, "rotate-90")));
    }
    for k in pages_around(view.page, view.pages) {
        if k == 0 {
            out.push_str(&format!("<span class=\"{}\">…</span>", esc(st.gap)));
        } else if k == view.page {
            out.push_str(&format!("<span class=\"{}\" aria-current=\"page\">{k}</span>", esc(st.current)));
        } else {
            out.push_str(&format!("<a href=\"{}\" class=\"{}\" aria-label=\"Page {k}\">{k}</a>", esc(&page_link(view, k)), esc(&format!("{}{ring}", st.page))));
        }
    }
    if !last {
        out.push_str(&format!("<a href=\"{}\" class=\"{}\" rel=\"next\">{}</a>", esc(&page_link(view, view.page + 1)), esc(&format!("{}{ring}", st.edge)), edge(NEXT, "-rotate-90")));
    }
    out.push_str("</nav>");
    out
}

// ---- data ----

/// `loadCollectionView` + `blocksBrowseView` for a collection page on a Blocks theme; `Err` with
/// the reason Next draws it (`not-found`: Next answers 404).
pub async fn load(tx: &Tx<'_>, raw_handle: &str, query: &str, origin: &str, store_name: &str, money_format: Option<&str>) -> Result<Result<Loaded, &'static str>, AnyErr> {
    let q: Query = listing::listing_query(query);
    let values = |k: &str| q.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone());
    if values("view").is_some() {
        return Ok(Err("blocks:collection-view"));
    }
    let handle = crate::liquid::filters::url::decode_uri_component(raw_handle).unwrap_or_else(|_| raw_handle.to_string());
    if handle.chars().any(|c| !(' '..='~').contains(&c)) {
        return Ok(Err("blocks:collection-handle"));
    }
    let one = |k: &str| values(k).filter(|v| v.len() == 1).map(|v| v[0].clone());
    let page = listing::parse_page(one("page").as_deref());
    let filters = listing::parse_filters(&q);

    // `getCollectionByHandle`: the decoded handle, its lower case, its slug; the earliest wins.
    let mut tries: Vec<String> = vec![];
    for t in [handle.clone(), handle.to_lowercase(), own::slugify(&handle)] {
        if !t.is_empty() && !tries.contains(&t) {
            tries.push(t);
        }
    }
    let rows = tx
        .query(
            "select c.id, c.handle, c.title, c.description, c.seo_title, c.sort_order, c.template_suffix, m.url, m.variants, c.seo_description \
             from collection c left join media m on m.id = c.image_media_id \
             where c.handle = any($1) and c.status = 'active' limit 10",
            &[&tries],
        )
        .await?;
    let best = rows.iter().filter_map(|r| tries.iter().position(|t| *t == r.get::<_, String>(1)).map(|i| (i, r))).min_by_key(|(i, _)| *i).map(|(_, r)| r);
    struct Found {
        id: Option<uuid::Uuid>,
        handle: String,
        title: String,
        description: Json,
        seo_title: String,
        sort_order: String,
        suffix: String,
        image: Option<String>,
        variants: Option<Json>,
        seo_description: String,
    }
    let found = match best {
        Some(r) => Found {
            id: Some(r.get(0)),
            handle: r.get(1),
            title: r.get(2),
            description: r.get::<_, Option<Json>>(3).unwrap_or(Json::Null),
            seo_title: r.get::<_, Option<String>>(4).unwrap_or_default(),
            sort_order: r.get(5),
            suffix: r.get::<_, Option<String>>(6).unwrap_or_default(),
            image: r.get(7),
            variants: r.get::<_, Option<Json>>(8).filter(|v| !v.is_null()),
            seo_description: r.get::<_, Option<String>>(9).unwrap_or_default(),
        },
        None if handle == "all" => Found {
            id: None,
            handle: "all".into(),
            title: "All products".into(),
            description: Json::Null,
            seo_title: String::new(),
            sort_order: "title_asc".into(),
            suffix: String::new(),
            image: None,
            variants: None,
            seo_description: String::new(),
        },
        None => return Ok(Err("not-found")),
    };
    let Some(default) = own::default_sort(&found.sort_order) else { return Ok(Err("blocks:collection-sort")) };
    // `parseBrowseSort(query.sort_by ?? legacy, COLLECTION_SORTS, defaultSort)`.
    let sort: String = match values("sort_by") {
        Some(v) => v.first().filter(|s| v.len() == 1 && own::SORTS.contains(&s.as_str())).cloned().unwrap_or_else(|| default.to_string()),
        None => one("sort").and_then(|s| own::default_sort(&s)).filter(|s| own::SORTS.contains(s)).unwrap_or(default).to_string(),
    };
    let id_s = found.id.map(|i| i.to_string());
    let data = listing::browse_with(tx, id_s.as_deref(), &q, PER_PAGE, None, Some((&sort, page))).await?;
    // `pastLastPage`.
    if page > 1 && data.products.is_empty() {
        return Ok(Err("not-found"));
    }
    let handles: Vec<String> = data.products.iter().map(|p| p.handle.clone()).collect();
    // The page's head (`generateMetadata`) and its `collectionGraph`, before the listing moves on.
    let plain = {
        let raw = match &found.description {
            Json::Null => String::new(),
            Json::String(t) => t.clone(),
            other => other.to_string(),
        };
        crate::pages::render::document::rich_plain(&raw)
    };
    let plain_one_line = plain.split_whitespace().collect::<Vec<_>>().join(" ");
    let own_words = if found.seo_description.is_empty() { plain.trim().to_string() } else { found.seo_description.clone() };
    let lead: Vec<String> = if own_words.is_empty() { own::lead_titles(tx, found.id, &found.sort_order).await? } else { vec![] };
    let variant = own::has_active(&filters) || values("sort_by").is_some();
    let listed: Vec<(&str, &str)> = data.products.iter().map(|p| (p.handle.as_str(), p.title.as_str())).collect();
    let ld_description = if found.seo_description.is_empty() { plain_one_line.as_str() } else { found.seo_description.as_str() };
    let seo_path = format!("/collections/{}", found.handle);
    let json_ld = own::graph(origin, &seo_path, &found.title, ld_description, data.total, (page - 1) * PER_PAGE + 1, &listed);
    let seo_title = if found.seo_title.is_empty() { found.title.clone() } else { found.seo_title.clone() };
    let seo = own::Seo {
        title: crate::pages::render::merchant_ld::paged_title(&seo_title, page),
        description: own::description(Some(&own_words), &found.title, store_name, &lead),
        canonical: if page > 1 { format!("{seo_path}?page={page}") } else { seo_path.clone() },
        json_ld,
        noindex_follow: variant || (!variant && data.total == 0),
        images: found.image.clone().map(|u| vec![(u, found.title.clone())]),
    };
    // The route's own count; a template whose Card image scrubs through more pictures needs the
    // cards again with `card_data::pictures_wanted(<template>)` (Next's second load), see mod.rs.
    let products: Vec<CardProduct> = super::card_data::load(tx, &handles, super::card_data::COLLECTION_PICTURES).await?;

    let sort_param = (sort != default).then(|| sort.clone());
    let path = format!("/collections/{}", found.handle);
    // The chips with their links, as the older listing words them (`chipLabel`).
    let (_, active) = own::listing_parts(&data, &filters, &path, None, sort_param.as_deref(), money_format);
    let groups = filter_groups(&data, &filters);
    let entries = listing::filter_entries(&filters);
    let total = data.total;
    let view = BrowseView {
        kind: "collection",
        path: path.clone(),
        title: found.title.clone(),
        description: found.description,
        image_url: found.image,
        image_variants: found.variants,
        q: None,
        corrected: data.corrected.clone(),
        products,
        total,
        page,
        pages: ((total + PER_PAGE - 1) / PER_PAGE).max(1),
        sort: sort.clone(),
        sort_param: sort_param.clone(),
        sorts: own::SORTS.iter().map(|s| (s.to_string(), own::sort_label(s).to_string())).collect(),
        groups,
        active,
        clear_href: own::href_of(&path, None, &[], sort_param.as_deref(), 1),
        page_href: own::href_of(&path, None, &entries, sort_param.as_deref(), 987654321).replace("987654321", "{page}"),
    };
    let own_title = if found.seo_title.is_empty() { &found.title } else { &found.seo_title };
    Ok(Ok(Loaded {
        title: crate::pages::render::merchant_ld::paged_title(own_title, page),
        canonical: if page > 1 { format!("{path}?page={page}") } else { path },
        suffix: found.suffix,
        view,
        seo,
    }))
}

/// `blocksBrowseView`'s `groups`: the store's filter settings over the listing's facets, each
/// value named and ticked as the request picked it (collection and search listings alike).
pub(crate) fn filter_groups(data: &crate::pages::data::model::BrowseData, filters: &listing::Filters) -> Vec<FilterGroupView> {
    listing::resolve_groups(&data.facets, data.filter_config.as_ref(), true)
        .into_iter()
        .map(|g| {
            let picked = listing::picked(filters, &g.slot);
            let price = g.kind == "price_range";
            FilterGroupView {
                title: g.label.clone().or_else(|| own::theme_title(&g.source).map(String::from)).unwrap_or_else(|| g.id.clone()),
                open: g.source == "availability" || if price { filters.price_min.is_some() || filters.price_max.is_some() } else { !picked.is_empty() },
                values: g
                    .values
                    .iter()
                    .map(|(v, count, l)| FilterValue {
                        value: v.clone(),
                        label: l.clone().or_else(|| own::value_label(&g.source, g.kind, v).map(String::from)).unwrap_or_else(|| v.clone()),
                        count: *count,
                        checked: picked.contains(v),
                    })
                    .collect(),
                price: price.then(|| PriceRange {
                    max: (g.price_max.unwrap_or(0) as f64 / 100.0).ceil(),
                    min: filters.price_min.map(|p| p as f64 / 100.0),
                    to: filters.price_max.map(|p| p as f64 / 100.0),
                    min_param: "filter.v.price.gte".into(),
                    max_param: "filter.v.price.lte".into(),
                }),
                id: g.id,
                param: g.param,
                kind: g.kind.to_string(),
            }
        })
        .collect()
}

// ---- script ----

/// The listing's small script after the page. React's parts bind their handlers on hydration and
/// write no hooks into the markup, so this binds by `data-slot` and structure:
/// - every filter form inside `[data-slot=filters]`: a tick goes straight to the clean address
///   (`urlFor`: blank fields dropped), Apply too; a row of menus (`details[name]`) shuts on a click
///   elsewhere or Escape and opens towards the left near the right edge (`data-end`);
/// - the Filter button (the first button of `[data-slot=filters]`, or of its head row) opens the
///   `<dialog>` beside it with `showModal()`, the dialog's head button closes it;
/// - the plain Sort select (`label > select` whose options are this listing's orders) goes to that
///   order's address (`sortHref`, worked out here, as the markup holds no page address);
/// - the Sort menu (`details[data-slot=sort-menu]`, a native disclosure whose rows are links) shuts
///   on a click outside, Escape or focus leaving, takes the arrow keys and opens leftwards near
///   the right edge.
pub fn script(view: &BrowseView) -> String {
    format!("<script>{}</script>", script_body(view))
}

/// The script's body alone (the document adds the tag with the page's nonce).
pub fn script_body(view: &BrowseView) -> String {
    let map: serde_json::Map<String, Json> = view.sorts.iter().map(|(v, _)| (v.clone(), Json::String(sort_href(view, v)))).collect();
    let sorts = Json::Object(map).to_string().replace('<', "\\u003c");
    SCRIPT.replace("__SORTS__", &sorts)
}

const SCRIPT: &str = r#"(()=>{const S=__SORTS__,W=()=>document.documentElement.clientWidth;const url=f=>{const p=new URLSearchParams();for(const[k,v]of new FormData(f))if(typeof v==='string'&&v.trim()!=='')p.append(k,v);const q=p.toString(),a=f.getAttribute('action')||'';return q?a+'?'+q:a};const edge=(d,m)=>{d.removeAttribute('data-end');const r=d.lastElementChild?.getBoundingClientRect().right??0;if(d.open&&r>W()-m)d.setAttribute('data-end','')};for(const w of document.querySelectorAll('[data-slot=filters]')){for(const f of w.querySelectorAll('form')){f.addEventListener('change',e=>{const t=e.target;if(t instanceof HTMLInputElement&&t.type==='number')return;location.assign(url(f))});f.addEventListener('submit',e=>{e.preventDefault();location.assign(url(f))});const ms=f.querySelectorAll(':scope>details[name]');if(ms.length){for(const d of ms)d.addEventListener('toggle',()=>edge(d,0));const shut=k=>{for(const d of f.querySelectorAll('details[open]'))if(!k||!d.contains(k))d.removeAttribute('open')};document.addEventListener('pointerdown',e=>shut(e.target));document.addEventListener('keydown',e=>{if(e.key==='Escape')shut(null)})}}const g=w.querySelector(':scope>dialog');if(!g)continue;w.querySelector(':scope>button,:scope>div:first-child>button[type=button]')?.addEventListener('click',()=>g.showModal());g.querySelector(':scope>div>button')?.addEventListener('click',()=>g.close())}for(const s of document.querySelectorAll('label>select'))if(s.options.length&&[...s.options].every(o=>Object.hasOwn(S,o.value)))s.addEventListener('change',()=>location.assign(S[s.value]));for(const m of document.querySelectorAll('details[data-slot=sort-menu]')){document.addEventListener('pointerdown',e=>{if(m.open&&!m.contains(e.target))m.open=false});m.addEventListener('toggle',()=>edge(m,8));m.addEventListener('focusout',e=>{if(e.relatedTarget&&!m.contains(e.relatedTarget))m.open=false});for(const a of m.querySelectorAll('a'))a.addEventListener('click',()=>{m.open=false});m.addEventListener('keydown',e=>{if(e.key==='Escape'&&m.open){m.open=false;m.querySelector('summary')?.focus();return}const st=e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0;if(!st)return;e.preventDefault();m.open=true;const l=[...m.querySelectorAll('a')],at=l.indexOf(document.activeElement),s0=l.findIndex(a=>a.getAttribute('aria-current')==='true');l[at<0?Math.max(0,s0):(at+st+l.length)%l.length]?.focus()})}})()"#;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pages::render::blocks::{draw, Page};
    use std::cell::RefCell;

    fn group(id: &str, title: &str, param: &str, values: &[(&str, &str, i64)], open: bool) -> FilterGroupView {
        FilterGroupView {
            id: id.into(),
            title: title.into(),
            param: param.into(),
            kind: "list".into(),
            values: values.iter().map(|(v, l, c)| FilterValue { value: v.to_string(), label: l.to_string(), count: *c, checked: false }).collect(),
            price: None,
            open,
        }
    }

    /// The glasspads listing (21 products, sorted A to Z by default).
    fn glasspads() -> BrowseView {
        let mut price = group("price", "Price", "filter.v.price", &[], false);
        price.kind = "price_range".into();
        price.price = Some(PriceRange { max: 13499.0, min: None, to: None, min_param: "filter.v.price.gte".into(), max_param: "filter.v.price.lte".into() });
        let path = "/collections/glasspads".to_string();
        BrowseView {
            kind: "collection",
            title: "Glasspads".into(),
            total: 21,
            page: 1,
            pages: 1,
            sort: "title-ascending".into(),
            sorts: own::SORTS.iter().map(|s| (s.to_string(), own::sort_label(s).to_string())).collect(),
            groups: vec![
                group("availability", "Availability", "filter.v.availability", &[("1", "In stock", 19), ("0", "Out of stock", 2)], true),
                price,
                group("option:colour", "Colour", "filter.v.option.colour", &[("Black; Geometric", "Black; Geometric", 1), ("Coloured", "Coloured", 1), ("White", "White", 1), ("Black", "Black", 1), ("Monochrome", "Monochrome", 1)], false),
                group(
                    "vendor",
                    "Brand",
                    "filter.p.vendor",
                    &[("1337GEAR", "1337GEAR", 1), ("AbyssGaming", "AbyssGaming", 1), ("Aeperion", "Aeperion", 1), ("DYSPHORIA", "DYSPHORIA", 9), ("Hachiware", "Hachiware", 3), ("TALONGAMES", "TALONGAMES", 5), ("Tekkusai", "Tekkusai", 1)],
                    false,
                ),
            ],
            clear_href: path.clone(),
            page_href: format!("{path}?page={{page}}"),
            path,
            ..Default::default()
        }
    }

    fn render(view: &BrowseView, item: Json) -> (String, Vec<String>) {
        let page = Page { browse: Some(view), money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: None };
        let mut out = String::new();
        draw(&item, Cx { page: &page, card: None }, &mut out);
        let skips = page.skips.borrow().clone();
        (out, skips)
    }

    fn reference(name: &str) -> String {
        std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/pages/render/blocks/testdata").join(name)).unwrap().trim_end().to_string()
    }

    const PAD: &str = r#""padding":{"top":0,"left":0,"right":0,"bottom":0}"#;

    fn item(kind: &str, props: &str) -> Json {
        serde_json::from_str(&format!(r#"{{"type":"{kind}","props":{{{props},{PAD}}}}}"#)).unwrap()
    }

    #[test]
    fn banner_panel_with_count() {
        let (out, skips) = render(&glasspads(), item("BlocksCollectionBanner", r#""id":"BlocksCollectionBanner-wm-main-2","look":"panel","width":"fill","colours":{"text":"","background":""},"alignment":"left","showCount":true,"showImage":false,"showTitle":true,"showDescription":false"#));
        assert!(skips.is_empty(), "{skips:?}");
        assert_eq!(out, reference("banner.html"));
    }

    #[test]
    fn filters_card_sidebar() {
        let (out, skips) = render(&glasspads(), item("BlocksFacetFilters", r#""id":"BlocksFacetFilters-wm-main-24","look":"card","width":"fill","layout":"sidebar","colours":{"text":"","border":"","button":"","buttonText":""},"heading":"Filters","alignment":"left""#));
        assert!(skips.is_empty(), "{skips:?}");
        assert_eq!(out, reference("filters-card.html"));
    }

    #[test]
    fn filters_drawer_button_and_sort_menu() {
        let v = glasspads();
        let (a, _) = render(&v, item("BlocksFacetFilters", r#""id":"BlocksFacetFilters-wm-main-3","look":"card","width":"fit","layout":"drawer","colours":{"text":"","border":"","button":"","buttonText":""},"heading":"Filters","alignment":"left""#));
        assert_eq!(a, reference("filters-drawer.html"));
        // No chips with nothing picked, and no box around them either.
        let (c, _) = render(&v, item("BlocksActiveFilters", r#""id":"BlocksActiveFilters-wm-main-5","look":"soft","width":"fit","colours":{"text":"","border":""},"alignment":"left""#));
        assert_eq!(c, "");
        let (s, _) = render(&v, item("BlocksSortSelect", r#""id":"BlocksSortSelect-wm-main-6","look":"menu","width":"fit","colours":{"text":"","input":""},"alignment":"left""#));
        assert_eq!(s, reference("sort-menu.html"));
        // One page: the box alone.
        let (p, _) = render(&v, item("BlocksPagination", r#""id":"BlocksPagination-wm-main-22","look":"squares","width":"fill","colours":{"text":""},"alignment":"left""#));
        assert_eq!(p, r#"<div data-block-id="BlocksPagination-wm-main-22" style="display:flex;flex-direction:column;min-width:0;align-self:stretch;width:100%"></div>"#);
    }

    #[test]
    fn chips_and_picked_count() {
        let mut v = glasspads();
        v.path = "/collections/mousepads".into();
        v.clear_href = v.path.clone();
        v.total = 0;
        v.active = vec![("NoSuch".into(), "/collections/mousepads".into())];
        let (c, _) = render(&v, item("BlocksActiveFilters", r#""id":"BlocksActiveFilters-wm-main-5","look":"soft","width":"fit","colours":{"text":"","border":""},"alignment":"left""#));
        assert_eq!(c, reference("chips-soft.html"));
        let (clear, _) = render(&v, item("BlocksActiveFilters", r#""id":"BlocksActiveFilters-wm-main-20","look":"clear","width":"fit","colours":{"text":"","border":""},"alignment":"left""#));
        assert!(clear.starts_with("<a href=\"/collections/mousepads\" class=\"inline-flex h-11 shrink-0 cursor-pointer"), "{clear}");
        assert!(clear.ends_with("focus-visible:ring-offset-(--background)\">Clear all</a>"), "{clear}");
        let (b, _) = render(&v, item("BlocksFacetFilters", r#""id":"x","look":"card","width":"fit","layout":"drawer","heading":"Filters""#));
        assert!(b.contains("\">Filters<span>(<!-- -->1<!-- -->)</span></button>"), "{b}");
        assert!(b.contains("<span class=\"m-0 text-sm text-(--muted-foreground)\">0 products</span>"), "{b}");
    }

    #[test]
    fn pagination_squares() {
        let mut v = glasspads();
        v.path = "/collections/mousepads".into();
        v.page = 2;
        v.pages = 3;
        v.page_href = "/collections/mousepads?page={page}".into();
        let (p, _) = render(&v, item("BlocksPagination", r#""id":"BlocksPagination-wm-main-22","look":"squares","width":"fill","colours":{"text":""},"alignment":"left""#));
        assert_eq!(p, reference("pages-squares.html"));
    }

    #[test]
    fn sort_href_keeps_filters_and_drops_page() {
        let mut v = glasspads();
        v.page_href = "/collections/x?filter.p.vendor=A+B&sort_by=price-ascending&page={page}".into();
        assert_eq!(sort_href(&v, "manual"), "/collections/x?filter.p.vendor=A+B&sort_by=manual");
        v.page_href = "/collections/x?page={page}".into();
        assert_eq!(sort_href(&v, "best-selling"), "/collections/x?sort_by=best-selling");
    }

    #[test]
    fn indian_digit_groups() {
        assert_eq!(en_in(13499.0), "13,499");
        assert_eq!(en_in(999.0), "999");
        assert_eq!(en_in(123456.0), "1,23,456");
        assert_eq!(en_in(12345678.0), "1,23,45,678");
    }

    #[test]
    fn plain_sort_select_and_numbers() {
        let mut v = glasspads();
        v.page = 1;
        v.pages = 9;
        let sel = sort_plain(&v);
        assert!(sel.contains("<option value=\"title-ascending\" selected=\"\">Alphabetically, A to Z</option>"), "{sel}");
        let pages = pages_html(&v, "numbers");
        assert!(pages.contains("aria-current=\"page\">1</span>"), "{pages}");
        assert!(pages.contains("<span class=\"inline-flex size-10 items-center justify-center text-sm text-(--muted-foreground)\">…</span><a href=\"/collections/glasspads?page=9\""), "{pages}");
        assert!(pages.ends_with(">Next</a></nav>"), "{pages}");
    }

    #[test]
    fn no_listing_writes_nothing() {
        let page = Page { browse: None, money_format: None, skips: RefCell::new(vec![]), chrome: None, product: None, pricing: None, content: None };
        let mut out = String::new();
        draw(&item("BlocksProductCount", r#""id":"c""#), Cx { page: &page, card: None }, &mut out);
        assert_eq!(out, "");
    }
}
