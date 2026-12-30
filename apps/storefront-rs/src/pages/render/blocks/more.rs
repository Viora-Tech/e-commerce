//! The last Blocks theme blocks with plain writers: the blog post page's More posts section and
//! its Post grid (`sections/blocks-theme-article.tsx` over `blocks-post-grid.tsx`), the 404
//! section (`blocks-theme-not-found.tsx`), Predictive search (`blocks-theme-search.tsx` over
//! `blocks-predictive-search.tsx`, its browser part in `more_script.js`) and the product's
//! Description (`blocks-theme-product.tsx` over `blocks-pdp-description.tsx`).
//!
//! The Post grid's posts are loaded with the page's blocks (`home_data.rs`, `resolved`).
use super::home::{picture, Pic, PicOpts};
use super::html::{bk, esc, s, yes};
use super::sections::{frame, Frame};
use super::{Cx, Props, Writer};
use crate::blocks_defaults;
use crate::pages::render::main_product::html::icon;
use serde_json::Value as Json;

pub fn writer(kind: &str) -> Option<Writer> {
    let own = |defaults: fn() -> Json| Some(Writer { defaults, own: true, render });
    let leaf = |defaults: fn() -> Json| Some(Writer { defaults, own: false, render });
    match kind {
        "BlocksMorePosts" => own(blocks_defaults!("BlocksMorePosts")),
        "BlocksMainNotFound" => own(blocks_defaults!("BlocksMainNotFound")),
        "BlocksPostGrid" => leaf(blocks_defaults!("BlocksPostGrid")),
        "BlocksPredictiveSearch" => leaf(blocks_defaults!("BlocksPredictiveSearch")),
        "BlocksProductDescription" => leaf(blocks_defaults!("BlocksProductDescription")),
        "BlocksDeliveryEstimate" => leaf(blocks_defaults!("BlocksDeliveryEstimate")),
        "BlocksCartLines" => leaf(blocks_defaults!("BlocksCartLines")),
        "BlocksCartNote" => leaf(blocks_defaults!("BlocksCartNote")),
        "BlocksCartSummary" => leaf(blocks_defaults!("BlocksCartSummary")),
        "BlocksCheckoutButton" => leaf(blocks_defaults!("BlocksCheckoutButton")),
        "BlocksFreeShipping" => leaf(blocks_defaults!("BlocksFreeShipping")),
        _ => None,
    }
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "BlocksMorePosts" => frame(p, &Frame { tag: "section", slot: "blocks-more-posts", class: "not-has-data-[slot=post-grid]:hidden", ..Frame::default() }, cx, out),
        "BlocksMainNotFound" => frame(p, &Frame { tag: "section", slot: "blocks-main-not-found", ..Frame::default() }, cx, out),
        "BlocksPostGrid" => post_grid(p, cx, out),
        "BlocksPredictiveSearch" => predictive(p, out),
        "BlocksProductDescription" => description(p, cx, out),
        // Only the product page hands it the delivery checker (`appBlockContext`); elsewhere it
        // draws nothing.
        "BlocksDeliveryEstimate" => {
            if cx.page.product.is_some() || cx.page.content.is_some_and(|c| c.product_page) {
                delivery(p, out);
            }
        }
        // The cart's blocks read the cart page's cart (`cartView`); elsewhere they draw nothing.
        // The cart page itself (an empty cart; one with lines is handed back by the route) is not
        // ported for them.
        "BlocksCartLines" | "BlocksCartNote" | "BlocksCartSummary" | "BlocksCheckoutButton" | "BlocksFreeShipping" => {
            if cx.page.content.is_none_or(|c| c.cart.is_some()) {
                cx.skip(&format!("{kind}:cart-page"));
            }
        }
        _ => cx.skip(kind),
    }
}

// ---- Delivery estimate ----

/// `DELIVERY.root` (blocks-pdp-styles.ts).
const DELIVERY_ROOT: &str = r"flex flex-col gap-2 text-sm [&_.delivery-estimate]:m-0! [&_.delivery-estimate]:border-0! [&_.delivery-estimate]:bg-transparent! [&_.delivery-estimate]:p-0! [&_.delivery-estimate]:flex! [&_.delivery-estimate]:flex-col! [&_.delivery-estimate]:gap-2! [&_.delivery-estimate\_\_heading]:m-0! [&_.delivery-estimate\_\_heading]:text-sm! [&_.delivery-estimate\_\_heading]:font-medium! [&_.delivery-estimate\_\_heading]:text-(--foreground)! [&_.delivery-estimate\_\_form]:flex! [&_.delivery-estimate\_\_form]:gap-2! [&_input]:h-10! [&_input]:min-w-0! [&_input]:flex-1! [&_input]:rounded-(--radius)! [&_input]:border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! [&_input]:border-solid! [&_input]:border-(--input)! [&_input]:bg-transparent! [&_input]:px-3! [&_input]:text-(--foreground)! [&_button]:h-10! [&_button]:rounded-(--radius)! [&_button]:border-0! [&_button]:bg-(--primary)! [&_button]:px-4! [&_button]:text-sm! [&_button]:font-medium! [&_button]:text-(--primary-foreground)! [&_button:disabled]:opacity-50! [&_.delivery-estimate\_\_result_p]:m-0! [&_.delivery-estimate\_\_result_p]:text-(--muted-foreground)! [&_.delivery-estimate\_\_change]:h-auto! [&_.delivery-estimate\_\_change]:bg-transparent! [&_.delivery-estimate\_\_change]:px-0! [&_.delivery-estimate\_\_change]:text-(--foreground)! [&_.delivery-estimate\_\_change]:underline!";

/// `BlocksPdpDelivery` over `DeliveryCheckerBlock` before a check: the heading (`heading ||` the
/// block's default words), the PIN code field and Check, off until six digits. The plain box's
/// script (`main_product::seo::DELIVERY_ISLAND`) answers it with the block's words.
fn delivery(p: &Props, out: &mut String) {
    let heading = match p.get("heading") {
        Some(Json::String(h)) if !h.is_empty() => h.clone(),
        Some(Json::Number(n)) if n.as_f64().is_some_and(|f| f != 0.0) => n.to_string(),
        _ => "Check delivery".to_string(),
    };
    out.push_str(&format!(
        "<div class=\"{}\" data-slot=\"delivery-estimate\"><div class=\"delivery-estimate app-block-delivery-checker\"><p class=\"delivery-estimate__heading text-caption\">{}</p><form class=\"delivery-estimate__form\"><input class=\"field__input\" inputMode=\"numeric\" autoComplete=\"postal-code\" placeholder=\"Enter PIN code\" aria-label=\"Enter PIN code\" value=\"\"/><button type=\"submit\" class=\"btn btn--secondary btn--small\" disabled=\"\">Check</button></form></div></div>",
        esc(DELIVERY_ROOT),
        esc(&heading)
    ));
}

// ---- Post grid ----

/// `Number(v)` as a key of `GRID_COLUMNS` / `GRID_PHONE` (an integer, else none).
fn key(v: Option<&Json>) -> Option<i64> {
    let x = super::kit_section::js_number(v);
    (x.is_finite() && x.fract() == 0.0).then_some(x as i64)
}

fn post_grid(p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(resolved) = p.get("resolved") else {
        cx.skip("BlocksPostGrid:not-loaded");
        return;
    };
    let posts: Vec<&Json> = resolved.as_array().map(|a| a.iter().collect()).unwrap_or_default();
    if posts.is_empty() {
        return;
    }
    let columns = super::kit_section::js_number(p.get("columns"));
    let cols = match key(p.get("columns")) {
        Some(1) => "md:grid-cols-1",
        Some(2) => "md:grid-cols-2",
        Some(4) => "md:grid-cols-3 lg:grid-cols-4",
        Some(5) => "md:grid-cols-3 lg:grid-cols-5",
        Some(6) => "md:grid-cols-4 lg:grid-cols-6",
        _ => "md:grid-cols-3",
    };
    let phone = if key(p.get("phoneColumns")) == Some(2) { "grid-cols-2" } else { "grid-cols-1" };
    let show_pictures = p.get("showPictures") != Some(&Json::Bool(false));
    let show_dates = p.get("showDates") != Some(&Json::Bool(false));
    let url_of = |post: &Json| post.get("imageUrl").and_then(Json::as_str).filter(|u| !u.is_empty()).map(str::to_string);
    let pictures = show_pictures && posts.iter().any(|post| url_of(post).is_some());
    const PICTURE: &str = "block aspect-video w-full rounded-(--radius) bg-(--muted) object-cover";
    let sizes = if columns == 1.0 { "100vw" } else { "(min-width: 48rem) 50vw, 100vw" };
    out.push_str(&format!("<div class=\"grid gap-x-6 gap-y-8 {phone} {cols}\" data-slot=\"post-grid\">"));
    for post in posts {
        let text = |k: &str| post.get(k).and_then(Json::as_str).unwrap_or("");
        out.push_str(&format!("<a href=\"{}\" class=\"flex flex-col gap-3 text-(--foreground)! no-underline! [&amp;:hover_h3]:underline\">", esc(text("href"))));
        if pictures {
            match url_of(post) {
                Some(url) => {
                    let img = Pic { url: &url, variants: post.get("imageVariants").and_then(Json::as_object), thumbhash: None, width: None };
                    let o = PicOpts { alt: "", class: Some(PICTURE), fill: true, sizes: Some(sizes), ..Default::default() };
                    out.push_str(&picture(&img, &o).unwrap_or_default());
                }
                None => out.push_str(&format!("<span aria-hidden=\"true\" class=\"{PICTURE}\"></span>")),
            }
        }
        out.push_str("<span class=\"flex flex-col gap-1\">");
        if show_dates {
            out.push_str(&format!("<time dateTime=\"{}\" class=\"text-sm {}\">{}</time>", esc(text("publishedAt")), bk::MUTED, esc(text("dateLabel"))));
        }
        out.push_str(&format!("<h3 class=\"{} m-0 text-base! leading-snug!\">{}</h3></span></a>", bk::HEADING, esc(text("title"))));
    }
    out.push_str("</div>");
}

// ---- Predictive search ----

fn predictive(p: &Props, out: &mut String) {
    let placeholder = s(p, "placeholder").filter(|v| !v.is_empty()).unwrap_or("Search products");
    out.push_str(&format!(
        "<div class=\"relative w-full min-w-[12rem]\" data-slot=\"predictive-search\"><form class=\"flex w-full items-center gap-2\" action=\"/search\" method=\"get\"><label class=\"{}\">{}<input type=\"search\" autoComplete=\"off\" placeholder=\"{}\" aria-label=\"Search\" aria-controls=\"{}\" class=\"{}\" name=\"q\" value=\"\"/></label></form></div>",
        esc("flex h-10 w-full min-w-0 items-center gap-2 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) px-3 text-(--muted-foreground) focus-within:border-(--foreground)"),
        icon("search", 16),
        esc(placeholder),
        esc(&list_id(p)),
        esc("h-full w-full min-w-0 border-0! bg-transparent! p-0 text-sm text-(--foreground) outline-none placeholder:text-(--muted-foreground) [&::-webkit-search-cancel-button]:hidden"),
    ));
}

/// `Math.max(1, limit)` (the browser part slices the suggestions with it).
fn limit_of(v: Option<&Json>) -> f64 {
    let x = super::kit_section::js_number(v);
    if x.is_nan() {
        1.0
    } else {
        x.max(1.0)
    }
}

/// The list's id in place of React's `useId` (which counts the whole tree); it carries the
/// block's limit for the browser part (`bk-suggest-<limit>-<id>`).
fn list_id(p: &Props) -> String {
    format!("bk-suggest-{}-{}", super::html::num(limit_of(p.get("limit"))), s(p, "id").unwrap_or("search"))
}

// ---- Description ----

/// `richTextToPlainText(doc).length` (UTF-16 units).
fn plain_len(doc: &Json) -> usize {
    const BLOCKS: [&str; 8] = ["paragraph", "heading", "quote", "listitem", "tablerow", "code", "collapsible-title", "collapsible-content"];
    fn collect(n: &Json, out: &mut String) {
        if let Some(t) = n.get("text").and_then(Json::as_str) {
            out.push_str(t);
        }
        let ty = n.get("type").and_then(Json::as_str).unwrap_or("");
        if ty == "linebreak" {
            out.push('\n');
        }
        for c in n.get("children").and_then(Json::as_array).into_iter().flatten() {
            collect(c, out);
        }
        if BLOCKS.contains(&ty) {
            out.push('\n');
        }
    }
    let Some(root) = doc.get("root") else { return 0 };
    let mut raw = String::new();
    collect(root, &mut raw);
    static TRAIL: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static LINES: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let t = TRAIL.get_or_init(|| regex::Regex::new(r"[ \t]+\n").unwrap()).replace_all(&raw, "\n");
    let t = LINES.get_or_init(|| regex::Regex::new(r"\n{2,}").unwrap()).replace_all(&t, "\n");
    crate::pages::render::main_product::html::js_trim(&t).encode_utf16().count()
}

fn description(p: &Props, cx: Cx<'_>, out: &mut String) {
    // A Product block's product comes without its description (`KitProduct`): nothing.
    let Some((product, false)) = super::product::scope(cx) else {
        return;
    };
    let Some(doc) = super::product_below_parts::description_doc(&product.description) else { return };
    let nodes: Vec<Json> = doc.pointer("/root/children").and_then(Json::as_array).cloned().unwrap_or_default();
    if super::product_below_parts::adjacent_text(&nodes) {
        cx.skip("BlocksProductDescription:text-runs");
        return;
    }
    let long = yes(p, "clamp") && plain_len(&doc) > 280;
    out.push_str(&format!(
        "<div class=\"flex flex-col gap-2\"><div class=\"{}\">{}</div>",
        esc(&format!(
            "{} text-sm leading-relaxed [&_a]:underline [&_li]:ml-5 [&_ol]:list-decimal [&_p]:m-0 [&_p+p]:mt-3 [&_ul]:list-disc {}",
            bk::BODY,
            if long { "line-clamp-5" } else { "" }
        )),
        super::product_below_parts::rich(&nodes)
    ));
    if long {
        out.push_str("<button type=\"button\" class=\"w-fit border-0! bg-transparent! p-0 text-sm text-(--foreground) underline underline-offset-4\">Read more</button>");
    }
    out.push_str("</div>");
}

/// What the browser does for these blocks (Predictive search's suggestions, Description's
/// Read more), when the page has any of them.
pub fn script_body(groups: &[&[Json]]) -> String {
    let text: String = groups.iter().flat_map(|g| g.iter()).map(|i| i.to_string()).collect();
    if !text.contains("\"BlocksPredictiveSearch\"") && !text.contains("\"BlocksProductDescription\"") {
        return String::new();
    }
    format!("({})();", include_str!("more_script.js").trim().trim_end_matches(';'))
}
