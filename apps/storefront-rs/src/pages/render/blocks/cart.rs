//! The Blocks theme's cart page over an empty cart (`sections/blocks-theme-cart.tsx`): the Cart
//! page section, its title, and the cart contents group, which an empty cart leaves out (the
//! Empty state group, `layout.rs`, shows instead). A cart with lines is handed back by the route
//! before any block is drawn, so the line, summary and checkout blocks are never met here.
use super::html::{esc, s};
use super::{block_defaults, Cx, Props, Writer};
use serde_json::{json, Value as Json};

pub fn writer(kind: &str) -> Option<Writer> {
    let (defaults, own): (fn() -> Json, bool) = match kind {
        "BlocksMainCart" => (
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
        "BlocksCartTitle" => (|| block_defaults(json!({ "heading": "Your cart", "showCount": true, "width": "fit", "alignment": "left" }), &["text"], true), false),
        "BlocksCartContents" => (|| block_defaults(json!({ "content": [] }), &[], true), false),
        _ => return None,
    };
    Some(Writer { defaults, own, render })
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(_cart) = cx.page.content.and_then(|c| c.cart.as_ref()) else {
        // No cart view: nothing on the shop (`withCart`, and the section's own early return).
        return;
    };
    match kind {
        "BlocksMainCart" => super::layout::section_frame(p, "section", "blocks-main-cart", "max-[46.8125rem]:has-[.cart-checkout-bar]:pb-22", cx, out),
        "BlocksCartTitle" => title(p, out),
        // Only while the cart has items: an empty cart draws nothing here.
        "BlocksCartContents" => {}
        _ => cx.skip(kind),
    }
}

/// `BlocksCartPageTitle` with no items: the heading alone (no count, no way back).
fn title(p: &Props, out: &mut String) {
    let tight = s(p, "look") == Some("tight");
    let heading = s(p, "heading").unwrap_or("");
    if tight {
        out.push_str(&format!(
            "<div class=\"flex items-center gap-3\"><div class=\"flex flex-wrap items-baseline gap-x-3\"><h1 class=\"{}\">{}</h1></div></div>",
            esc("m-0! font-(family-name:--font-heading)! text-[2rem]! leading-[1.1]! font-bold! tracking-[-0.02em]! normal-case! text-(--foreground)!"),
            esc(heading)
        ));
    } else {
        out.push_str(&format!(
            "<div class=\"flex items-baseline gap-3\"><h1 class=\"{}\">{}</h1></div>",
            esc("m-0! font-(family-name:--font-heading)! text-3xl! font-semibold! text-(--foreground) md:text-4xl!"),
            esc(heading)
        ));
    }
}
