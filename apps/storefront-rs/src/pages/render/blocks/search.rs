//! The Blocks theme's search page (`sections/blocks-theme-search.tsx`): the Search page section
//! and its Search box, over the route's search listing (`browseView`, kind `search`). The listing
//! blocks inside it are the collection page's (`browse.rs`, `layout.rs`); the route draws the page
//! before a search only (no words yet), and hands back one with words.
use super::html::{bk, button, esc, s};
use super::{block_defaults, BrowseView, Cx, Props, Writer};
use crate::pages::render::main_product::html::icon;
use serde_json::{json, Value as Json};

pub fn writer(kind: &str) -> Option<Writer> {
    let (defaults, own): (fn() -> Json, bool) = match kind {
        "BlocksMainSearch" => (
            || {
                let mut d = super::layout::section_group_defaults();
                d["gap"] = json!(32);
                d["paddingTop"] = json!(40);
                d["paddingBottom"] = json!(64);
                // Its starting blocks are the editor's; a saved section has its own.
                d["content"] = json!([]);
                block_defaults(d, &["background", "text"], false)
            },
            true,
        ),
        "BlocksSearchBox" => (
            || block_defaults(json!({ "placeholder": "Search products", "button": "Search", "width": "fill", "alignment": "left" }), &["input", "button", "buttonText"], true),
            false,
        ),
        _ => return None,
    };
    Some(Writer { defaults, own, render })
}

const FILTERS_WIDE: &str = "[&_:has([data-filters-wide]):has([data-slot=results-grid])]:flex-col! [&_:has([data-filters-wide]):has([data-slot=results-grid])]:items-stretch! [&_:has([data-filters-wide]):not(:has([data-slot=results-grid]))]:max-w-none! [&_:has([data-filters-wide]):not(:has([data-slot=results-grid]))]:w-full!";

fn view<'a>(cx: &Cx<'a>) -> Option<&'a BrowseView> {
    cx.page.browse.filter(|v| v.kind == "search")
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    match kind {
        "BlocksMainSearch" => {
            if view(&cx).is_some() {
                super::layout::section_frame(p, "section", "blocks-main-search", FILTERS_WIDE, cx, out);
            }
        }
        "BlocksSearchBox" => search_box(p, view(&cx).and_then(|v| v.q.as_deref()).unwrap_or(""), out),
        _ => cx.skip(kind),
    }
}

/// `BlocksSearchBox`: a GET form to /search that keeps the words searched.
fn search_box(p: &Props, q: &str, out: &mut String) {
    let large = s(p, "look") == Some("field");
    let placeholder = s(p, "placeholder").filter(|v| !v.is_empty()).unwrap_or("Search products");
    let input_class = if large {
        "h-full w-full min-w-0 border-0! bg-transparent! p-0! text-base! text-(--foreground)! shadow-none! outline-none! placeholder:text-(--muted-foreground)".to_string()
    } else {
        format!("h-11 w-full min-w-0 rounded-(--radius)! border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! border-(--input)! bg-transparent! px-4 text-sm text-(--foreground) placeholder:text-(--muted-foreground) {}", bk::FOCUS)
    };
    // React writes an input's name and value after its other attributes.
    let input = format!("<input type=\"search\" placeholder=\"{}\" aria-label=\"Search\" class=\"{}\" name=\"q\" value=\"{}\"/>", esc(placeholder), esc(&input_class), esc(q));
    let form_class = if large { "flex w-full items-center gap-2" } else { "flex w-full max-w-[40rem] items-center gap-2" };
    // ... and a form's action and method after its class.
    out.push_str(&format!("<form class=\"{form_class}\" action=\"/search\" method=\"get\">"));
    if large {
        out.push_str(&format!(
            "<span class=\"{}\">{}{input}</span>",
            esc("flex h-12 min-w-0 flex-1 items-center gap-2 rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! border-(--border) bg-(--background) px-3.5 text-(--muted-foreground) focus-within:border-(--foreground)! focus-within:ring-2 focus-within:ring-(--ring)"),
            icon("search", 16)
        ));
    } else {
        out.push_str(&input);
    }
    let label = match s(p, "button").filter(|b| !b.is_empty()) {
        Some(b) => esc(b),
        None => icon("search", 18),
    };
    out.push_str(&format!(
        "<button type=\"submit\" class=\"{}\" aria-label=\"Search\">{label}</button></form>",
        esc(&format!("{} {} {}", button::BASE, if large { button::RAISED } else { button::DEFAULT }, bk::FOCUS))
    ));
}

/// `blocksBrowseView` for the search page before any words are searched (`result` null): no
/// products, nothing picked; only the words (none) and the kind are read by its blocks.
pub fn start_view() -> BrowseView {
    BrowseView {
        kind: "search",
        path: "/search".into(),
        title: "Search".into(),
        q: Some(String::new()),
        page: 1,
        pages: 1,
        sort: "relevance".into(),
        ..Default::default()
    }
}
