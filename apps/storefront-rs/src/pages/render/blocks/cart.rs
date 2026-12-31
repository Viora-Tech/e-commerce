//! The Blocks theme's cart page (`sections/blocks-theme-cart.tsx`): the Cart page section, its
//! title, and the cart contents group, which an empty cart leaves out (the Empty state group,
//! `layout.rs`, shows instead). Once the cart has lines the contents group draws its blocks: the
//! lines with their steppers and Remove, the note, the free shipping bar, the summary (with the
//! route's discount code field) and Check out (`blocks-cart-page-*.tsx`), byte-equal with React's
//! server render on `testdata/blocks_cart_cases.json` (`tools/page_parity/gen_blocks_cart.tsx`).
//!
//! The cart is the Liquid cart page's own load (`own::cart::load`, with `blocks: true`), so the
//! two pages hand back for the same reasons. What React makes live is one script (`script`):
//! the steppers and Remove, the code field and the checkout links that carry a typed code post to
//! Next's `/theme-actions/` (the same server actions) and reload; the note waits in this browser.
use super::html::{esc, s, yes};
use super::{block_defaults, Cx, Props, Writer};
use crate::blocks_defaults;
use crate::pages::render::main_product::emi;
use crate::pages::render::main_product::html::icon;
use crate::pages::render::own::cart::{self as own, CartPage, PageLine};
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
        "BlocksCartLines" => (blocks_defaults!("BlocksCartLines"), false),
        "BlocksCartNote" => (blocks_defaults!("BlocksCartNote"), false),
        "BlocksCartSummary" => (blocks_defaults!("BlocksCartSummary"), false),
        "BlocksCheckoutButton" => (blocks_defaults!("BlocksCheckoutButton"), false),
        "BlocksFreeShipping" => (blocks_defaults!("BlocksFreeShipping"), false),
        _ => return None,
    };
    Some(Writer { defaults, own, render })
}

fn render(kind: &str, p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(view) = cx.page.content.and_then(|c| c.cart.as_ref()) else {
        // No cart view: nothing on the shop (`withCart`, and the section's own early return).
        return;
    };
    let cart = view.page.as_ref().filter(|c| !c.lines.is_empty());
    match (kind, cart) {
        ("BlocksMainCart", _) => super::layout::section_frame(p, "section", "blocks-main-cart", "max-[46.8125rem]:has-[.cart-checkout-bar]:pb-22", cx, out),
        ("BlocksCartTitle", _) => title(p, cart, out),
        // Only while the cart has items: an empty cart draws nothing here.
        ("BlocksCartContents", Some(_)) => {
            out.push_str("<div class=\"w-full\" data-slot=\"cart-contents\">");
            super::slot(p.get("content"), "div", Some("flex w-full flex-col"), None, cx, out);
            out.push_str("</div>");
        }
        ("BlocksCartLines", Some(c)) => lines(p, c, out),
        ("BlocksCartNote", Some(_)) => note(p, out),
        ("BlocksFreeShipping", Some(c)) => free(c, out),
        ("BlocksCartSummary", Some(c)) => summary(p, c, out),
        ("BlocksCheckoutButton", Some(c)) => checkout(p, c, out),
        (_, None) => {}
        _ => cx.skip(kind),
    }
}

/// The cart's amounts as React's `Money` / `useFormatPaise` / `useFormatCart` draw them: the
/// store's own format, or the market's currency where the page has its pricing.
fn money_of(c: &CartPage) -> own::Money<'_> {
    own::Money::of(c)
}

const FOCUS: &str = "outline-none focus-visible:ring-2 focus-visible:ring-(--ring) focus-visible:ring-offset-2 focus-visible:ring-offset-(--background)";
const LINE: &str = "border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid!";

// ---- Title ----

/// `BlocksCartPageTitle`: the heading, the item count and (tight, asked for) the way back.
fn title(p: &Props, cart: Option<&CartPage>, out: &mut String) {
    let tight = s(p, "look") == Some("tight");
    let heading = s(p, "heading").unwrap_or("");
    let items: i64 = cart.map_or(0, |c| c.lines.iter().map(|l| l.quantity).sum());
    let show_count = p.get("showCount") != Some(&Json::Bool(false));
    let (root, h1, count) = if tight {
        (
            "flex items-center gap-3",
            "m-0! font-(family-name:--font-heading)! text-[2rem]! leading-[1.1]! font-bold! tracking-[-0.02em]! normal-case! text-(--foreground)!",
            "text-base text-(--muted-foreground)",
        )
    } else {
        ("flex items-baseline gap-3", "m-0! font-(family-name:--font-heading)! text-3xl! font-semibold! text-(--foreground) md:text-4xl!", "text-sm text-(--muted-foreground)")
    };
    out.push_str(&format!("<div class=\"{root}\">"));
    if let (true, Some(c), true) = (p.get("showBack") == Some(&Json::Bool(true)), cart, items > 0) {
        out.push_str(&format!(
            "<a href=\"{}\" class=\"{}\"><span class=\"sr-only\">Continue shopping</span><span aria-hidden=\"true\" class=\"rotate-90\">{}</span></a>",
            esc(&c.collections),
            esc(&format!("grid size-10 shrink-0 place-items-center rounded-full {LINE} border-(--border) text-(--foreground)! no-underline hover:border-(--foreground)! {FOCUS}")),
            icon("chevron-down", 18)
        ));
    }
    let mut words = format!("<h1 class=\"{}\">{}</h1>", esc(h1), esc(heading));
    if show_count && items > 0 {
        words.push_str(&format!("<span class=\"{count}\">{items} {}</span>", if items == 1 { "item" } else { "items" }));
    }
    if tight {
        out.push_str(&format!("<div class=\"flex flex-wrap items-baseline gap-x-3\">{words}</div>"));
    } else {
        out.push_str(&words);
    }
    out.push_str("</div>");
}

// ---- Lines ----

/// `LINES` / `LINES_SOFT` (blocks-cart-styles.ts, blocks-cart-look-styles.ts).
struct LineStyles {
    line: &'static str,
    image: &'static str,
    info: &'static str,
    title: &'static str,
    badge: &'static str,
    note: &'static str,
    actions: &'static str,
    stepper: &'static str,
    step: &'static str,
    qty: &'static str,
    remove: &'static str,
}

const LIST: &str = "m-0 flex w-full list-none flex-col p-0";
const IMAGE: &str = "relative shrink-0 overflow-hidden rounded-(--radius) bg-(--muted) [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover";
const VARIANT: &str = "m-0 text-xs text-(--muted-foreground)";
const PRICE: &str = "shrink-0 text-sm font-medium text-(--foreground)";

const PLAIN: LineStyles = LineStyles {
    line: "flex gap-4 max-[24rem]:gap-3 border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) py-5 first:pt-0",
    image: IMAGE,
    info: "flex min-w-0 flex-1 flex-col gap-1",
    title: "text-sm font-medium text-(--foreground) no-underline hover:underline underline-offset-4",
    badge: "w-fit rounded-full bg-(--muted) px-2 py-0.5 text-[0.6875rem] font-medium text-(--foreground)",
    note: "m-0 text-xs text-(--muted-foreground)",
    actions: "mt-2 flex flex-wrap items-center gap-x-4 gap-y-2",
    stepper: "inline-flex h-9 items-center rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input)",
    step: "inline-flex size-9 items-center justify-center border-0! bg-transparent! text-base text-(--foreground) disabled:opacity-40",
    qty: "w-8 text-center text-sm text-(--foreground)",
    remove: "border-0! bg-transparent! p-0 text-xs text-(--muted-foreground) underline underline-offset-4 hover:text-(--foreground)",
};

const SOFT: LineStyles = LineStyles {
    line: "grid grid-cols-[5rem_minmax(0,1fr)_auto] gap-4 max-[24rem]:gap-3 border-0 border-b-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) py-6 first:pt-0 last:border-b-0 last:pb-0",
    image: "relative shrink-0 overflow-hidden rounded-(--radius) bg-(--muted) [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover size-20! rounded-[calc(var(--radius)*1.15)]!",
    info: "flex min-w-0 flex-col gap-1.5",
    title: "line-clamp-2 text-[0.9375rem] leading-normal font-medium text-(--foreground)! no-underline hover:underline underline-offset-4",
    badge: "my-0.5 w-fit rounded-full bg-(--primary) px-2 py-0.5 text-[0.6875rem] leading-normal font-semibold text-(--primary-foreground)",
    note: "m-0 text-[0.8125rem] leading-[1.45] text-(--foreground)",
    actions: "mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1",
    stepper: "inline-flex h-9 items-center overflow-hidden rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))]! border-solid! border-(--border)",
    step: "inline-flex size-9 cursor-pointer items-center justify-center rounded-full border-0! bg-transparent! text-(--foreground)! hover:bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]! disabled:cursor-default disabled:opacity-40",
    qty: "min-w-8 text-center text-base text-(--foreground)",
    remove: "min-h-9 cursor-pointer border-0! bg-transparent! p-0! text-xs! text-(--muted-foreground)! underline underline-offset-4 hover:text-(--foreground)!",
};

const CART_SKIPPED: &str = "mb-6 flex flex-col gap-2 rounded-[calc(var(--radius)*1.5)] border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) bg-(--muted) p-4 text-base text-(--foreground) [&_ul]:m-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:text-sm [&_ul]:text-(--muted-foreground)";

/// What the stepper may reach (`available`, a deal's gift or add-on its own quantity).
pub fn cap(l: &PageLine) -> i64 {
    if l.extra.is_some() {
        l.quantity
    } else {
        l.available
    }
}

/// `BlocksCartSkipped`, then `BlocksCartPageLines`.
fn lines(p: &Props, c: &CartPage, out: &mut String) {
    let soft = s(p, "look") == Some("soft");
    let st = if soft { &SOFT } else { &PLAIN };
    let size = match s(p, "imageSize") {
        Some("small") => "size-16",
        Some("large") => "size-32 max-[24rem]:size-24",
        _ => "size-24",
    };
    let money = money_of(c);
    let d = c.discount.as_ref();
    if soft {
        if let Some(sk) = c.skipped.as_ref().filter(|s| !s.titles.is_empty()) {
            out.push_str(&format!("<div role=\"status\" class=\"{}\"><p class=\"m-0\">Some items from your order could not be added, as they are sold out or no longer sold here:</p><ul>", esc(CART_SKIPPED)));
            for t in &sk.titles {
                out.push_str(&format!("<li>{}</li>", esc(t)));
            }
            if sk.more > 0 {
                out.push_str(&format!("<li>{}</li>", if sk.more == 1 { "and 1 more".to_string() } else { format!("and {} more", sk.more) }));
            }
            out.push_str("</ul></div>");
        }
    }
    out.push_str(&own::nudge_html(d.and_then(|d| d.nudge.as_ref()), &money));
    out.push_str(&format!("<ul class=\"{LIST}\" aria-busy=\"false\" data-slot=\"cart-lines\">"));
    let off = |b: bool| if b { " disabled=\"\"" } else { "" };
    for l in &c.lines {
        let tier = d.and_then(|d| d.breaks.as_ref()).and_then(|b| b.get(&l.id));
        let href = esc(&format!("/products/{}", l.handle));
        out.push_str(&format!("<li class=\"{}\"><a href=\"{href}\" class=\"{} {size}\" tabindex=\"-1\">", esc(st.line), esc(st.image)));
        if let Some(u) = l.image_url.as_deref().filter(|u| !u.is_empty()) {
            out.push_str(&format!("<img src=\"{}\" alt=\"{}\" loading=\"lazy\"/>", esc(&own::line_thumb(u, l.image_variants.as_ref())), esc(&l.title)));
        }
        out.push_str(&format!("</a><div class=\"{}\"><a href=\"{href}\" class=\"{}\">{}</a>", esc(st.info), esc(st.title), esc(&l.title)));
        if l.variant_title != "Default" && !l.variant_title.is_empty() {
            out.push_str(&format!("<p class=\"{VARIANT}\">{}</p>", esc(&l.variant_title)));
        }
        out.push_str(&own::break_chip(l, tier, &money));
        // `preorder: { badge: preorderBadge ?? cartContent.preorder, note }` (no colours here).
        if let Some(pre) = &l.preorder {
            out.push_str(&format!("<span class=\"{}\">{}</span>", esc(st.badge), esc(pre.badge.as_deref().unwrap_or(own::PREORDER_BADGE))));
            if let Some(n) = pre.note.as_deref().filter(|n| !n.is_empty()) {
                out.push_str(&format!("<p class=\"{}\">{}</p>", esc(st.note), esc(n)));
            }
        }
        if l.sale_ended {
            out.push_str(&format!("<p class=\"{}\" role=\"status\">{}</p>", esc(st.note), esc(&c.price_note)));
        }
        let max = cap(l);
        let (minus, plus) = if soft { (icon("minus", 16), icon("plus", 16)) } else { ("−".to_string(), "+".to_string()) };
        let step = esc(&format!("{} {FOCUS}", st.step));
        out.push_str(&format!(
            "<div class=\"{}\"><fieldset class=\"m-0 p-0 {}\" aria-label=\"{}\"><button type=\"button\" class=\"{step}\" aria-label=\"Decrease quantity\"{}>{minus}</button><output class=\"{}\">{}</output><button type=\"button\" class=\"{step}\" aria-label=\"Increase quantity\"{}>{plus}</button></fieldset><button type=\"button\" class=\"{}\">Remove</button></div></div><span class=\"{PRICE}\">{}</span></li>",
            esc(st.actions),
            esc(st.stepper),
            esc(&format!("Quantity of {}", l.title)),
            off(l.quantity <= 1),
            esc(st.qty),
            l.quantity,
            off(max > 0 && l.quantity >= max),
            esc(&format!("{} {FOCUS}", st.remove)),
            own::break_total(l, tier, &money)
        ));
    }
    out.push_str("</ul>");
}

// ---- Note ----

/// `BlocksCartPageNote` before the browser fills it from storage.
fn note(p: &Props, out: &mut String) {
    out.push_str(&format!(
        "<div class=\"flex w-full flex-col gap-2\"><label for=\"blocks-cart-note\" class=\"text-sm font-medium text-(--foreground)\">{}</label><textarea id=\"blocks-cart-note\" rows=\"3\" maxLength=\"500\" placeholder=\"{}\" class=\"{}\"></textarea></div>",
        esc(&text(p.get("label"))),
        esc(&text(p.get("placeholder"))),
        esc("min-h-[5rem] w-full resize-y rounded-(--radius) border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--input) bg-transparent px-3 py-2 text-sm text-(--foreground) placeholder:text-(--muted-foreground)")
    ));
}

/// A setting drawn as React writes `{value as string}` (strings and numbers; nothing else).
fn text(v: Option<&Json>) -> String {
    match v {
        Some(Json::String(t)) => t.clone(),
        Some(Json::Number(n)) => super::html::num(n.as_f64().unwrap_or(0.0)),
        _ => String::new(),
    }
}

// ---- Free shipping bar ----

/// `BlocksCartPageFree`: nothing without a threshold.
fn free_html(c: &CartPage) -> Option<String> {
    let t = c.free_shipping_paise?;
    let money = money_of(c);
    let remaining = (t - c.total_paise).max(0);
    let percent = if t > 0 { (100f64).min(c.total_paise as f64 / t as f64 * 100.0) } else { 100.0 };
    let words = if remaining > 0 { format!("Add {} more for free shipping", money.paise(remaining)) } else { "Your order ships free".into() };
    Some(format!(
        "<div class=\"flex w-full flex-col gap-2\" data-slot=\"free-shipping\"><p class=\"m-0 text-sm text-(--foreground)\">{}</p><div class=\"h-1.5 w-full overflow-hidden rounded-full bg-(--muted)\" role=\"progressbar\" aria-label=\"Progress towards free shipping\" aria-valuemin=\"0\" aria-valuemax=\"100\" aria-valuenow=\"{}\"><div class=\"h-full rounded-full bg-(--primary) transition-[width] duration-500 ease-(--ease-out)\" style=\"width:{}%\"></div></div></div>",
        esc(&words),
        (percent + 0.5).floor() as i64,
        own::js_num(percent)
    ))
}

fn free(c: &CartPage, out: &mut String) {
    if let Some(h) = free_html(c) {
        out.push_str(&h);
    }
}

// ---- Summary ----

const SUMMARY_CODE: &str = r"w-full [&_.discount-field]:mt-0! [&_.discount-field]:mb-3! [&_.field\_\_label]:static! [&_.field\_\_label]:size-auto! [&_.field\_\_label]:overflow-visible! [&_.field\_\_label]:[clip-path:none]! [&_.field\_\_label]:text-sm! [&_.field\_\_label]:text-(--muted-foreground)! [&_input]:h-12! [&_input]:w-full! [&_input]:min-w-0! [&_input]:rounded-[calc(var(--radius)*0.85)]! [&_input]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_input]:bg-(--muted)! [&_input]:text-base! [&_input]:text-(--foreground)! [&_label]:min-w-0 [&_.discount-field\_\_form]:items-end! [&_.discount-field\_\_apply]:h-12! [&_.discount-field\_\_apply]:rounded-(--radius)! [&_.discount-field\_\_apply]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.discount-field\_\_apply]:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]! [&_.discount-field\_\_apply]:text-sm! [&_.discount-field\_\_apply]:font-semibold! [&_.discount-field\_\_apply]:text-(--foreground)! [&_.discount-field\_\_chip]:border-(--border)! [&_.discount-field\_\_chip]:min-h-12 [&_.discount-field\_\_chip]:rounded-(--radius)!";
const SUMMARY_UPI: &str = "flex flex-wrap justify-between gap-2 rounded-(--radius) border border-solid border-[color-mix(in_srgb,var(--color-success,#1f9254)_45%,transparent)] bg-[color-mix(in_srgb,var(--color-success,#1f9254)_12%,transparent)] px-4 py-3 text-sm font-semibold text-(--foreground)";
const TAX_NOTE: &str = "Taxes included. Shipping calculated at checkout.";
/// `cartContent.taxesAtCheckoutAbroad`: the view's `taxNote` for a shopper abroad.
const TAX_NOTE_ABROAD: &str = "Shipping calculated at checkout.";

/// `BlocksCartPageSummary`; the code field is the route's `DiscountCodeField`, the EMI line is
/// the app's `EmiOffersBlock` line (`emi::line`) for the cart's total.
fn summary(p: &Props, c: &CartPage, out: &mut String) {
    let large = s(p, "look") == Some("large");
    let (root, value, total, tax) = if large {
        (
            "m-0 flex w-full flex-col gap-4 text-[0.9375rem] leading-normal",
            "text-right text-(--foreground)",
            "mt-2 flex items-baseline justify-between gap-4 border-0 border-t-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) pt-3 text-base font-semibold text-(--foreground)",
            "m-0 text-xs text-(--foreground)",
        )
    } else {
        (
            "m-0 flex w-full flex-col gap-2 text-sm",
            "text-(--foreground)",
            "mt-1 flex items-baseline justify-between gap-4 border-0 border-t-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) pt-3 text-base font-semibold text-(--foreground)",
            "m-0 text-xs text-(--muted-foreground)",
        )
    };
    const ROW: &str = "flex items-baseline justify-between gap-4 text-(--muted-foreground)";
    let tax_note = if c.abroad { TAX_NOTE_ABROAD } else { TAX_NOTE };
    let money = money_of(c);
    let (code, show_free, show_upi, show_emi) = (yes(p, "showCode"), yes(p, "showFree"), yes(p, "showUpi"), yes(p, "showEmi"));
    let extras = code || show_upi || show_emi;
    let mut rows = format!(
        "<dl class=\"{}\" data-slot=\"cart-summary\"><div class=\"{ROW}\"><dt>Subtotal</dt><dd class=\"m-0 {value}\">{}</dd></div>",
        esc(root),
        esc(&money.cart(c.subtotal_paise, &c.lines, c.subtotal_paise))
    );
    if let Some(d) = c.discount.as_ref().filter(|d| !d.label.is_empty() && d.amount_paise > 0.0) {
        rows.push_str(&format!("<div class=\"{ROW}\"><dt>{}</dt><dd class=\"m-0 {value}\">−<!-- -->{}</dd></div>", esc(&d.label), esc(&money.paise(d.amount_paise as i64))));
    }
    rows.push_str(&format!("<div class=\"{ROW}\"><dt>Shipping</dt><dd class=\"m-0 {value}\">{}</dd></div>", esc(&c.shipping_label)));
    if show_free {
        if let Some(bar) = free_html(c) {
            rows.push_str(&format!("<div><dt class=\"sr-only\">Progress towards free shipping</dt><dd class=\"m-0\">{bar}</dd></div>"));
        }
    }
    rows.push_str(&format!("<div class=\"{}\"><dt>Total</dt><dd class=\"m-0\">{}</dd></div>", esc(total), esc(&money.cart(c.total_paise, &c.lines, c.subtotal_paise))));
    if !extras {
        rows.push_str(&format!("<p class=\"{tax}\">{tax_note}</p>"));
    }
    rows.push_str("</dl>");
    if !extras {
        out.push_str(&rows);
        return;
    }
    out.push_str("<div class=\"flex w-full flex-col gap-4\">");
    if code {
        out.push_str(&format!("<div class=\"{}\">{}</div>", esc(SUMMARY_CODE), own::discount_field(c.discount.as_ref())));
    }
    out.push_str(&rows);
    if let (true, Some(u)) = (show_upi, c.upi.as_ref()) {
        out.push_str(&format!(
            "<p class=\"m-0 {}\"><span>Pay<!-- --> <!-- -->{}<!-- --> <!-- -->with UPI</span><span>Save<!-- --> <!-- -->{}</span></p>",
            esc(SUMMARY_UPI),
            esc(&money.paise(u.total_paise)),
            esc(&money.paise(u.save_paise))
        ));
    }
    if let (true, Some(e)) = (show_emi, c.emi.as_ref()) {
        out.push_str(&emi::line(e, c.total_paise));
    }
    out.push_str(&format!("<p class=\"{tax}\">{tax_note}</p></div>"));
}

// ---- Check out ----

const BUTTON_BASE: &str = "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-(--radius)! px-4 text-sm font-medium whitespace-nowrap no-underline transition-[background-color,border-color,color,opacity] disabled:pointer-events-none disabled:opacity-50";
const BUTTON_DEFAULT: &str = "border-0! bg-(--button,var(--primary))! text-(--button-foreground,var(--primary-foreground))! hover:opacity-90";
const BUTTON_RAISED: &str = "h-12! border-0! bg-(--button,var(--primary))! bg-[image:linear-gradient(to_bottom,rgb(255_255_255/0.1),transparent)]! px-[1.5625rem]! text-sm! font-semibold! text-(--button-foreground,var(--primary-foreground))! shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.18),0_0.0625rem_0.125rem_rgb(0_0_0/0.3),0_0.5rem_1.5rem_-0.5rem_color-mix(in_oklab,var(--button,var(--primary))_60%,transparent)] transition-[background-color,translate,scale]! hover:bg-[color-mix(in_oklab,var(--button,var(--primary))_88%,white)]! hover:bg-none! active:scale-[0.97] motion-safe:hover:-translate-y-px";
const TILE: &str = "flex h-[1.875rem] items-center justify-center gap-2 overflow-hidden rounded-[0.375rem] bg-white px-[0.36rem] py-[0.3rem] shadow-[inset_0_0_0_0.0625rem_rgb(0_0_0/0.08)]";

/// `BlocksCartCheckoutLink`.
fn checkout_link(raised: bool, class: &str, words: &str) -> String {
    format!(
        "<a href=\"/checkout/start\" class=\"{}\" data-slot=\"checkout\">{words}</a>",
        esc(&format!("{BUTTON_BASE} {} {FOCUS} {class}", if raised { BUTTON_RAISED } else { BUTTON_DEFAULT }))
    )
}

/// `/\bcards?\b/i` of `marksOf`.
fn names_cards(label: &str) -> bool {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"(?i)\bcards?\b").unwrap()).is_match(label)
}

/// `BlocksCartPayMarks`.
fn pay_marks(labels: &[String]) -> String {
    let mut out = String::from("<ul class=\"m-0 flex list-none flex-wrap items-center justify-center gap-1.5 p-0\" aria-label=\"Pay with\">");
    for label in labels {
        let named: &[&str] = if names_cards(label) {
            &["Visa", "Mastercard"]
        } else if label == "UPI" {
            &["UPI"]
        } else {
            &[]
        };
        let marks: Vec<&str> = named.iter().filter_map(|n| super::footer_leaves::mark_of(n)).collect();
        if marks.is_empty() {
            out.push_str(&format!(
                "<li class=\"flex min-h-[1.875rem] items-center rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) px-2 text-xs whitespace-nowrap text-(--muted-foreground)\">{}</li>",
                esc(label)
            ));
            continue;
        }
        let tile = if marks.len() > 1 { format!("{TILE} w-[5.25rem]") } else { format!("{TILE} w-12") };
        out.push_str(&format!("<li class=\"{}\"><span class=\"sr-only\">{}</span>", esc(&tile), esc(label)));
        for svg in marks {
            out.push_str(&format!("<span aria-hidden=\"true\" class=\"{}\">{svg}</span>", esc("block h-full min-w-0 flex-1 [&>svg]:block [&>svg]:size-full!")));
        }
        out.push_str("</li>");
    }
    out.push_str("</ul>");
    out
}

/// `BlocksCartPageCheckout`.
fn checkout(p: &Props, c: &CartPage, out: &mut String) {
    let raised = s(p, "look") == Some("raised");
    let phone_bar = yes(p, "phoneBar");
    let mut words = esc(&text(p.get("label")));
    if raised {
        words.push_str(&icon("arrow-right", 16));
    }
    let methods = p.get("showMethods") != Some(&Json::Bool(false)) && !c.payment_labels.is_empty();
    out.push_str(if raised { "<div class=\"flex w-full flex-col gap-4\">" } else { "<div class=\"flex w-full flex-col gap-3\">" });
    out.push_str(&checkout_link(raised, if phone_bar { "w-full max-[46.8125rem]:hidden!" } else { "w-full" }, &words));
    if methods && raised {
        out.push_str(&pay_marks(&c.payment_labels));
    }
    if methods && !raised {
        out.push_str("<ul class=\"m-0 flex list-none flex-wrap items-center gap-1.5 p-0\" aria-label=\"Pay with\">");
        for m in &c.payment_labels {
            out.push_str(&format!(
                "<li class=\"rounded-full border-[length:max(0.0625rem,var(--border-width,0.0625rem))] border-solid border-(--border) px-2 py-0.5 text-[0.6875rem] text-(--muted-foreground)\">{}</li>",
                esc(m)
            ));
        }
        out.push_str("</ul>");
    }
    if phone_bar {
        out.push_str(&format!(
            "<div class=\"cart-checkout-bar border-t-(--border)! bg-(--background)! text-(--foreground)!\" data-chat-tuck=\"\" data-slot=\"checkout-bar\"><div class=\"flex min-w-0 flex-col\"><span class=\"text-xs text-(--muted-foreground)\">Total</span><span class=\"font-bold whitespace-nowrap\">{}</span></div>{}</div>",
            esc(&money_of(c).cart(c.total_paise, &c.lines, c.subtotal_paise)),
            checkout_link(raised, "min-w-0 flex-1", &words)
        ));
    }
    out.push_str("</div>");
}

/// Whether a shown Cart summary block of the template asks for the EMI line (`showEmi`).
pub fn shows_emi(items: &[Json]) -> bool {
    items.iter().any(|i| {
        if super::hidden(i) {
            return false;
        }
        let props = i.get("props").and_then(Json::as_object);
        if i.get("type").and_then(Json::as_str) == Some("BlocksCartSummary") && props.and_then(|p| p.get("showEmi")) == Some(&Json::Bool(true)) {
            return true;
        }
        props.is_some_and(|p| p.values().any(|v| v.as_array().is_some_and(|a| shows_emi(a))))
    })
}

// ---- The page's script ----

/// The script that makes the cart blocks work: the line ids and stepper caps in page order, the
/// code field's error words, then the shared body (`SCRIPT`). Empty without lines.
pub fn script_body(c: Option<&CartPage>) -> String {
    let Some(c) = c.filter(|c| !c.lines.is_empty()) else { return String::new() };
    // The EMI line's sheet: the plain sheet script over React's line (it finds no line where
    // no shown summary draws one, and does nothing).
    let emi_script = c.emi.as_ref().filter(|e| !emi::line(e, c.total_paise).is_empty()).map(|e| format!("\n{}", emi::line_script(e, c.total_paise))).unwrap_or_default();
    let lines: Vec<Json> = c.lines.iter().map(|l| json!([l.id, cap(l)])).collect();
    let data = serde_json::to_string(&lines).unwrap_or_else(|_| "[]".into()).replace('<', "\\u003c");
    let errors = serde_json::to_string(&own::error_words()).unwrap_or_else(|_| "{}".into());
    format!("{}({data},{errors});{emi_script}", SCRIPT.trim_end().trim_end_matches(';'))
}

/// `L`: [line id, stepper cap] per line in page order (every Lines block lists the same lines);
/// `E`: the code field's error words. A change posts to Next's theme action and reloads the page,
/// as React's `revalidatePath('/cart')` redraws it.
const SCRIPT: &str = include_str!("cart_script.js");
