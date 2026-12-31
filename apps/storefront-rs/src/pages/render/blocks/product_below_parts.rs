//! The product page's lower blocks other than the tabs (sections/kit-added/product.tsx,
//! zero-drift/sticky-atc.tsx, blocks-theme-commerce.tsx), each the first server render of its
//! React component:
//! - `KitSizeGuide` / `KitSizeTable`: nothing without rows in the product's field; with rows the
//!   page goes to Next (`ProductSizeGuide` / `ProductSizeTable`, not ported).
//! - `KitProductWriteUp`: the description as an opening and numbered parts (`writeUp`,
//!   write-up.ts), "in the box" from the `package_contents` field.
//! - `KitProductReviews`: with the Reviews app, the app's widget (`product_reviews.rs`); without
//!   it, the block's own copy in its card, or nothing.
//! - `KitAddOns`: the ticks (`kit-add-ons.tsx`), from `product_below_data::accessories`.
//! - `StickyAtc`: the hidden bar (`components/sticky-atc.tsx`) in its glass box.
//! - `BlocksProductGrid` with `source: 'closest'` (other sources hand back).
use super::html::{esc, n, s};
use super::product_below_data::{AddOn, AddOnVariant};
use super::{Cx, Props};
use crate::pages::render::main_product::html::{js_trim, store_money};
use crate::pages::render::main_product::load::Loaded;
use crate::pages::render::main_product::PlainImage;
use serde_json::Value as Json;

/// `Math.round`.
pub(super) fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// The id this port gives in place of React's `useId` (which numbers the whole page tree): the
/// block's own letters, so both ends (button and panel, label and box) agree.
pub(super) fn use_id(parts: &[&str]) -> String {
    let tail: String = parts.concat().chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_lowercase()).collect();
    format!("_R_{tail}_")
}

// ---- Picture and Price (private copies of main_product/html.rs's, which are private) ----

fn widths_of(img: &PlainImage) -> Vec<(f64, &crate::pages::render::main_product::ImageCopy)> {
    let mut out: Vec<_> = img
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

fn src_set(img: &PlainImage, avif: bool, original: Option<(&str, i64)>) -> String {
    let mut entries: Vec<String> = widths_of(img).into_iter().map(|(w, e)| format!("{} {}w", if avif { &e.avif } else { &e.webp }, super::html::num(w))).collect();
    if let Some((url, width)) = original {
        entries.push(format!("{url} {width}w"));
    }
    entries.join(", ")
}

/// `Picture` with no placeholder, lazy, not filling its box.
pub(super) fn picture(img: &PlainImage, class: Option<&str>, alt: &str, size: u32, sizes: &str) -> String {
    let widths = widths_of(img);
    let has = img.variants.as_ref().is_some_and(|v| !v.is_empty());
    let widest = widths.last();
    let original = match img.width {
        Some(w) if has && w != 0 && (w as f64) > widest.map(|x| x.0).unwrap_or(0.0) => Some((img.url.as_str(), w)),
        _ => None,
    };
    let src = if !has || original.is_some() { img.url.as_str() } else { widest.map(|x| x.1.webp.as_str()).unwrap_or(&img.url) };
    let tag = format!(
        "<img{} src=\"{}\" alt=\"{}\" width=\"{size}\" height=\"{size}\" loading=\"lazy\" sizes=\"{}\"/>",
        class.map(|c| format!(" class=\"{}\"", esc(c))).unwrap_or_default(),
        esc(src),
        esc(alt),
        esc(sizes)
    );
    if !has {
        return tag;
    }
    format!(
        "<picture><source type=\"image/avif\" srcset=\"{}\" sizes=\"{}\"/><source type=\"image/webp\" srcset=\"{}\" sizes=\"{}\"/>{tag}</picture>",
        esc(&src_set(img, true, original)),
        esc(sizes),
        esc(&src_set(img, false, original)),
        esc(sizes)
    )
}

/// `Price` outside a market (`pricing` none): the price, the MRP struck through when higher,
/// then the saving and/or the percent badge.
pub(super) fn price(price: Option<i64>, mrp: Option<i64>, money: Option<&str>, saving: bool, badge: bool) -> String {
    let Some(p) = price else {
        return "<div class=\"price\"><span class=\"price__current\">Price coming soon</span></div>".into();
    };
    let current = format!("<span class=\"price__current\">{}</span>", esc(&store_money(p, money)));
    let Some(m) = mrp.filter(|m| *m > p) else {
        return format!("<div class=\"price\">{current}</div>");
    };
    let mut out = format!("<div class=\"price price--on-sale\">{current}<span class=\"price__compare\"><s>{}</s></span>", esc(&store_money(m, money)));
    if saving {
        out.push_str(&format!("<span class=\"price__save\">{}</span>", esc(&format!("Save {}", store_money(m - p, money)))));
    }
    if badge {
        let pct = js_round((1.0 - p as f64 / m as f64) * 100.0);
        out.push_str(&format!("<span class=\"badge badge--sale price__badge\">{}</span>", esc(&format!("−{}%", super::html::num(pct)))));
    }
    out.push_str("</div>");
    out
}

/// `Price` for one variant: in the market's money with a pricing (`market_price`), else `price`.
pub(super) fn variant_price(pricing: Option<&crate::pages::data::pricing::MarketPricing>, id: &str, price_paise: Option<i64>, mrp: Option<i64>, money: Option<&str>, saving: bool, badge: bool) -> String {
    match pricing {
        Some(pr) => super::market_price::price(&super::market_price::PriceArgs { price: price_paise, mrp, variant: Some(id), variants: None, saving, badge, show_from: true }, pr),
        None => price(price_paise, mrp, money, saving, badge),
    }
}

/// The product's field text (`fieldsOf(meta)?.[key]?.text`).
fn field_text<'a>(product: Option<&'a Loaded>, key: &str) -> Option<&'a str> {
    product?.input.product.fields.get(key).map(|f| f.text.as_str())
}

/// `lines(text)`: trimmed, non-blank lines.
fn lines(text: &str) -> Vec<&str> {
    text.split('\n').map(|l| js_trim(l.strip_suffix('\r').unwrap_or(l))).filter(|l| !l.is_empty()).collect()
}

// ---- Size guide and size table ----

pub(super) fn size_guide(p: &Props, cx: Cx<'_>, _out: &mut String) {
    let field = s(p, "field").unwrap_or("");
    let text = field_text(cx.page.product, field).unwrap_or("");
    // `sizeGuideRows(...).filter((s) => s.name)`.
    if lines(text).iter().any(|l| !js_trim(l.split('|').next().unwrap_or("")).is_empty()) {
        cx.skip("KitSizeGuide:sizes");
    }
}

pub(super) fn size_table(p: &Props, cx: Cx<'_>, _out: &mut String) {
    let field = s(p, "field").unwrap_or("");
    if !lines(field_text(cx.page.product, field).unwrap_or("")).is_empty() {
        cx.skip("KitSizeTable:rows");
    }
}

// ---- Write-up ----

mod write_up {
    pub const ROOT: &str = "grid w-full gap-14 text-(--foreground)";
    pub const PART: &str = "grid grid-cols-[3rem_minmax(0,1fr)] items-start gap-3 not-first:border-t not-first:border-solid not-first:border-(--border) not-first:pt-8";
    pub const NUMBER: &str = "pt-1.5 font-(family-name:--font-heading) text-[0.8125rem] font-bold tracking-[0.1em] text-(--primary)";
    pub const BODY: &str = "grid max-w-[78ch] gap-4 text-base min-[61.875rem]:pr-[20rem]";
    pub const TITLE: &str = "m-0! text-[clamp(1.375rem,2vw,1.75rem)]! leading-[1.2]! font-bold! tracking-[-0.02em]! normal-case!";
    const PROSE: &str = "grid gap-4 text-base leading-[1.7] [&_a]:underline [&_img]:h-auto [&_img]:max-w-full [&_img]:rounded-(--radius) [&_ol]:m-0 [&_ol]:list-decimal [&_ol]:pl-[1.2em] [&_p]:m-0! [&_table]:block [&_table]:h-auto! [&_table]:max-w-full [&_table]:overflow-x-auto [&_ul]:m-0 [&_ul]:list-disc [&_ul]:pl-[1.2em]";
    pub fn intro() -> String {
        format!("{PROSE} [&_p]:max-w-[68ch]")
    }
    pub fn prose() -> String {
        format!("{PROSE} [&_p]:max-w-[64ch]")
    }
    pub const ROWS: &str = "m-0 w-full text-[0.9375rem]";
    pub const ROW: &str = "flex gap-4 border-b border-solid border-(--border) px-2 py-3";
    pub const LABEL: &str = "m-0 w-[34%] shrink-0 text-[0.8125rem] font-semibold text-(--primary) max-md:w-[40%]";
    pub const VALUE: &str = "m-0 tabular-nums";
}

struct Row {
    label: String,
    value: String,
}

struct Part {
    title: String,
    nodes: Vec<Json>,
    rows: Vec<Row>,
}

fn text_of(n: &Json) -> String {
    if let Some(t) = n.get("text").and_then(Json::as_str) {
        return t.to_string();
    }
    n.get("children").and_then(Json::as_array).map(|a| a.iter().map(text_of).collect()).unwrap_or_default()
}

fn ty(n: &Json) -> &str {
    n.get("type").and_then(Json::as_str).unwrap_or("")
}

/// `labelRow`: "Label: value", a bullet before it dropped.
fn label_row(line: &str) -> Option<Row> {
    static BULLET: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = BULLET.get_or_init(|| regex::Regex::new(r"^\s*[-•]\s*").unwrap());
    let clean = re.replace(line, "");
    let clean = js_trim(&clean);
    if clean.is_empty() {
        return None;
    }
    match clean.find(':') {
        Some(c) if c > 0 => Some(Row { label: js_trim(&clean[..c]).to_string(), value: js_trim(&clean[c + 1..]).to_string() }),
        _ => Some(Row { label: String::new(), value: clean.to_string() }),
    }
}

fn label_rows(text: &str) -> Vec<Row> {
    text.split('\n').filter_map(|l| label_row(l.strip_suffix('\r').unwrap_or(l))).collect()
}

/// `Number(n.format) & IS_BOLD`.
fn is_bold(n: &Json) -> bool {
    let f = match n.get("format") {
        Some(Json::Number(x)) => x.as_f64().unwrap_or(f64::NAN),
        Some(Json::String(t)) => {
            let t = js_trim(t);
            if t.is_empty() {
                0.0
            } else {
                t.parse().unwrap_or(f64::NAN)
            }
        }
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::Null) => 0.0,
        _ => f64::NAN,
    };
    f.is_finite() && (f.trunc() as i64) & 1 != 0
}

/// `titled`: a paragraph that opens with a bold line and a break.
fn titled(node: &Json) -> Option<(String, Vec<Row>)> {
    if ty(node) != "paragraph" {
        return None;
    }
    let mut lines: Vec<Vec<&Json>> = vec![vec![]];
    for child in node.get("children").and_then(Json::as_array).map(|a| a.as_slice()).unwrap_or(&[]) {
        if ty(child) == "linebreak" {
            lines.push(vec![]);
        } else {
            lines.last_mut().unwrap().push(child);
        }
    }
    let first = &lines[0];
    let words: Vec<&&Json> = first.iter().filter(|n| !js_trim(&text_of(n)).is_empty()).collect();
    let bold = !words.is_empty() && words.iter().all(|n| is_bold(n));
    if !bold || lines.len() == 1 {
        return None;
    }
    let title = js_trim(&words.iter().map(|n| text_of(n)).collect::<String>()).to_string();
    let rows = lines[1..].iter().filter_map(|line| label_row(&line.iter().map(|n| text_of(n)).collect::<String>())).collect();
    Some((title, rows))
}

fn write_up_of(doc: &Json) -> (Vec<Json>, Vec<Part>) {
    let mut intro = vec![];
    let mut parts: Vec<Part> = vec![];
    for node in doc.pointer("/root/children").and_then(Json::as_array).map(|a| a.as_slice()).unwrap_or(&[]) {
        let bold = titled(node);
        if ty(node) == "heading" {
            parts.push(Part { title: js_trim(&text_of(node)).to_string(), nodes: vec![], rows: vec![] });
        } else if let Some((title, rows)) = bold {
            parts.push(Part { title, nodes: vec![], rows });
        } else if ty(node) != "paragraph" || !js_trim(&text_of(node)).is_empty() {
            match parts.last_mut() {
                Some(p) => p.nodes.push(node.clone()),
                None => intro.push(node.clone()),
            }
        }
    }
    (intro, parts)
}

/// `plainTextToRichText`.
fn plain_doc(text: &str) -> Json {
    let paragraphs: Vec<Json> = text
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .map(|line| {
            let children = if line.is_empty() { vec![] } else { vec![serde_json::json!({ "type": "text", "text": line, "format": 0 })] };
            serde_json::json!({ "type": "paragraph", "children": children })
        })
        .collect();
    serde_json::json!({ "root": { "type": "root", "children": paragraphs } })
}

/// `descriptionDoc(product.description)`; the stored jsonb text.
pub(super) fn description_doc(stored: &str) -> Option<Json> {
    let raw: Json = serde_json::from_str(stored).unwrap_or(Json::Null);
    // `parseRichText`.
    let parsed = match &raw {
        Json::Null => None,
        Json::String(t) if t.is_empty() => None,
        Json::Object(o) if o.contains_key("root") => Some(raw.clone()),
        Json::String(t) => {
            let trimmed = js_trim(t);
            if trimmed.starts_with('{') {
                serde_json::from_str::<Json>(trimmed).ok().filter(|v| v.is_object() && v.get("root").is_some())
            } else {
                Some(plain_doc(trimmed))
            }
        }
        _ => None,
    };
    parsed.or_else(|| match &raw {
        Json::String(t) if !js_trim(t).is_empty() => Some(plain_doc(t)),
        _ => None,
    })
}

/// Whether React would put `<!-- -->` between two text runs somewhere in these nodes (the server
/// render marks adjacent text; this port's rich text writer does not).
pub(super) fn adjacent_text(nodes: &[Json]) -> bool {
    let plain = |n: &Json| ty(n) == "text" && n.get("format").and_then(Json::as_f64).is_none_or(|f| f == 0.0);
    nodes.windows(2).any(|w| plain(&w[0]) && plain(&w[1])) || nodes.iter().any(|n| adjacent_text(n.get("children").and_then(Json::as_array).map(|a| a.as_slice()).unwrap_or(&[])))
}

pub(super) fn rich(nodes: &[Json]) -> String {
    nodes.iter().map(crate::pages::render::own::richtext::node).collect()
}

fn rows_html(rows: &[Row]) -> String {
    if rows.is_empty() {
        return String::new();
    }
    let mut out = format!("<dl class=\"{}\">", esc(write_up::ROWS));
    for r in rows {
        out.push_str(&format!("<div class=\"{}\">", esc(write_up::ROW)));
        if !r.label.is_empty() {
            out.push_str(&format!("<dt class=\"{}\">{}</dt>", esc(write_up::LABEL), esc(&r.label)));
        }
        out.push_str(&format!("<dd class=\"{}\">{}</dd></div>", esc(write_up::VALUE), esc(&r.value)));
    }
    out.push_str("</dl>");
    out
}

pub(super) fn product_write_up(p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(product) = cx.page.product else { return };
    let contents = if p.get("contents") == Some(&Json::Bool(false)) { String::new() } else { field_text(Some(product), "package_contents").map(|t| js_trim(t).to_string()).unwrap_or_default() };
    let (intro, parts) = description_doc(&product.description).map(|d| write_up_of(&d)).unwrap_or_default();
    static SAID: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let said_re = SAID.get_or_init(|| regex::Regex::new(r"(?i)package content|in the box").unwrap());
    let said = parts.iter().any(|p| said_re.is_match(&p.title));
    let boxed = if said { vec![] } else { label_rows(&contents) };
    if intro.len() + parts.len() + boxed.len() == 0 {
        return;
    }
    if adjacent_text(&intro) || parts.iter().any(|p| adjacent_text(&p.nodes)) {
        cx.skip("KitProductWriteUp:text-runs");
        return;
    }
    out.push_str(&format!("<div class=\"{}\">", esc(write_up::ROOT)));
    if !intro.is_empty() {
        out.push_str(&format!("<div class=\"{}\">{}</div>", esc(&write_up::intro()), rich(&intro)));
    }
    for (i, part) in parts.iter().enumerate() {
        out.push_str(&format!(
            "<section class=\"{}\"><span class=\"{}\" aria-hidden=\"true\">{:02}</span><div class=\"{}\"><h3 class=\"{}\">{}</h3>{}",
            esc(write_up::PART),
            esc(write_up::NUMBER),
            i + 1,
            esc(write_up::BODY),
            esc(write_up::TITLE),
            esc(&part.title),
            rows_html(&part.rows)
        ));
        if !part.nodes.is_empty() {
            out.push_str(&format!("<div class=\"{}\">{}</div>", esc(&write_up::prose()), rich(&part.nodes)));
        }
        out.push_str("</div></section>");
    }
    if !boxed.is_empty() {
        out.push_str(&format!(
            "<section class=\"{}\"><span class=\"{}\" aria-hidden=\"true\"></span><div class=\"{}\"><h3 class=\"{}\">In the box</h3>{}</div></section>",
            esc(write_up::PART),
            esc(write_up::NUMBER),
            esc(write_up::BODY),
            esc(write_up::TITLE),
            rows_html(&boxed)
        ));
    }
    out.push_str("</div>");
}

// ---- Reviews ----

const REVIEWS_CARD: &str = "w-full rounded-[calc(var(--radius)*2)] border border-solid border-(--border) bg-(--muted) p-[clamp(1rem,2.5vw,2rem)] text-(--foreground) shadow-[0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]";

pub(super) fn product_reviews(p: &Props, cx: Cx<'_>, out: &mut String) {
    if let Some(below) = cx.page.chrome.map(|c| &c.below).filter(|b| b.reviews_app) {
        match &below.reviews {
            Some(Ok(w)) => out.push_str(&format!("<div id=\"reviews\" class=\"scroll-mt-28 {}\">{}</div>", esc(REVIEWS_CARD), super::product_reviews::widget(w))),
            Some(Err(why)) => cx.skip(why),
            None => cx.skip("KitProductReviews:reviews"),
        }
        return;
    }
    let text = match p.get("text") {
        None | Some(Json::Null) => return,
        Some(Json::String(t)) if js_trim(t).is_empty() => return,
        Some(Json::String(t)) => t,
        Some(_) => {
            cx.skip("KitProductReviews:lexical");
            return;
        }
    };
    let Some(html) = crate::pages::render::main_product::sanitize::richtext_html(text) else {
        cx.skip("KitProductReviews:richtext");
        return;
    };
    let body = if html.is_empty() { String::new() } else { format!("<div class=\"rte\">{html}</div>") };
    out.push_str(&format!("<div id=\"reviews\" class=\"scroll-mt-28 {}\">{body}</div>", esc(REVIEWS_CARD)));
}

// ---- Accessories ----

mod add_ons {
    pub const ROOT: &str = "overflow-hidden rounded-[calc(var(--radius)*1.5)] border border-solid border-(--border) bg-(--muted) text-(--foreground) shadow-[0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]";
    pub const HEADING: &str = "m-0! border-b border-solid border-(--border) bg-[color-mix(in_srgb,var(--border)_26%,var(--background))] px-4! py-3! text-xs! leading-normal! tracking-[0.06em]! text-(--muted-foreground)! uppercase!";
    pub const LIST: &str = "m-0! flex list-none! flex-col p-0!";
    pub const ROW: &str = "m-0! flex items-center gap-3 px-4! py-3! not-first:border-t not-first:border-solid not-first:border-(--border) hover:bg-[color-mix(in_srgb,var(--border)_20%,var(--background))] has-[input:checked]:bg-[color-mix(in_srgb,var(--primary)_8%,var(--background))] has-[input:checked]:shadow-[inset_0.125rem_0_0_var(--primary)] motion-safe:transition-[background-color] motion-safe:duration-200 max-[29.9375rem]:flex-wrap";
    pub const LABEL: &str = "flex min-w-0 flex-auto cursor-pointer items-center gap-3";
    pub const CHECK: &str = "m-0! size-[1.125rem]! flex-none cursor-pointer accent-(--primary)";
    pub const PICTURE: &str = "size-10 flex-none overflow-hidden rounded-[calc(var(--radius)*0.5)] [&_img]:size-full! [&_img]:object-cover!";
    pub const TITLE: &str = "line-clamp-2 text-sm leading-[1.35]";
    pub const SELECT: &str = "h-auto! max-w-[40%] flex-none rounded-[calc(var(--radius)*0.5)]! border! border-solid! border-(--border)! bg-(--background)! px-2! py-1! text-[0.8125rem]! text-(--foreground)! max-[29.9375rem]:order-3 max-[29.9375rem]:max-w-full max-[29.9375rem]:min-w-0 max-[29.9375rem]:flex-[1_1_100%]";
    pub const PRICE: &str = "shopify-section [&_.badge]:rounded-full! [&_.badge]:bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]! [&_.badge]:px-2! [&_.badge]:py-[0.1875rem]! [&_.badge]:text-xs! [&_.badge]:leading-[1.5]! [&_.badge]:font-semibold! [&_.badge]:tracking-[0.01em]! [&_.badge]:text-(--primary)! w-auto! flex-none text-base font-medium tabular-nums";
}

/// `pickedOf(item, null)`: the first in stock, else the first.
pub(super) fn picked_of(item: &AddOn) -> Option<&AddOnVariant> {
    item.variants.iter().find(|v| v.purchasable).or(item.variants.first())
}

/// The tick box id of one accessory row.
pub(super) fn add_on_input_id(block: &str, item: &AddOn) -> String {
    use_id(&[block, &item.id])
}

pub(super) fn add_ons_html(block: &str, heading: &str, items: &[AddOn], money: Option<&str>, pricing: Option<&crate::pages::data::pricing::MarketPricing>, out: &mut String) {
    if items.is_empty() {
        return;
    }
    out.push_str(&format!("<div class=\"{}\">", esc(add_ons::ROOT)));
    if !heading.is_empty() {
        out.push_str(&format!("<p class=\"{}\">{}</p>", esc(add_ons::HEADING), esc(heading)));
    }
    out.push_str(&format!("<ul class=\"{}\">", esc(add_ons::LIST)));
    for item in items {
        let Some(variant) = picked_of(item) else { continue };
        let id = add_on_input_id(block, item);
        out.push_str(&format!(
            "<li class=\"{}\"><label class=\"{}\" for=\"{id}\"><input id=\"{id}\" type=\"checkbox\" class=\"{}\"/>",
            esc(add_ons::ROW),
            esc(add_ons::LABEL),
            esc(add_ons::CHECK)
        ));
        if let Some(img) = &item.image {
            out.push_str(&format!("<span class=\"{}\">{}</span>", esc(add_ons::PICTURE), picture(img, None, "", 48, "3rem")));
        }
        out.push_str(&format!("<span class=\"{}\">{}</span></label>", esc(add_ons::TITLE), esc(&item.title)));
        if item.variants.len() > 1 {
            out.push_str(&format!("<select class=\"{}\" aria-label=\"{}\">", esc(add_ons::SELECT), esc(&item.title)));
            for v in &item.variants {
                let label = if v.purchasable { v.title.clone() } else { format!("{} (Sold out)", v.title) };
                out.push_str(&format!(
                    "<option value=\"{}\"{}{}>{}</option>",
                    esc(&v.id),
                    if v.purchasable { "" } else { " disabled=\"\"" },
                    if v.id == variant.id { " selected=\"\"" } else { "" },
                    esc(&label)
                ));
            }
            out.push_str("</select>");
        }
        out.push_str(&format!("<span class=\"{}\">{}</span></li>", esc(add_ons::PRICE), variant_price(pricing, &variant.id, variant.price_paise, variant.mrp_paise, money, false, true)));
    }
    out.push_str("</ul></div>");
}

pub(super) fn kit_add_ons(p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(product) = cx.page.product else { return };
    let id = s(p, "id").unwrap_or("");
    match cx.page.chrome.and_then(|c| c.below.add_ons.get(id)) {
        None => cx.skip("KitAddOns:not-loaded"),
        Some(Err(why)) => cx.skip(why),
        Some(Ok(items)) => {
            let heading = match p.get("heading") {
                Some(Json::String(t)) => t.as_str(),
                _ => "",
            };
            add_ons_html(id, heading, items, cx.page.money_format, product.input.pricing.as_ref(), out);
        }
    }
}

// ---- Sticky add to cart ----

const GLASS_BAR: &str = r"shopify-section [&_.sticky-atc]:border-0! [&_.sticky-atc]:bg-transparent! [&_.sticky-atc]:shadow-none! [&_.sticky-atc]:backdrop-filter-none! [&_.sticky-atc\_\_inner]:rounded-[calc(var(--radius)*1.5)]! [&_.sticky-atc\_\_inner]:border! [&_.sticky-atc\_\_inner]:border-solid! [&_.sticky-atc\_\_inner]:border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! [&_.sticky-atc\_\_inner]:bg-[color-mix(in_srgb,var(--muted)_86%,transparent)]! [&_.sticky-atc\_\_inner]:shadow-[0_1rem_2.5rem_-0.75rem_rgb(10_10_10/0.2)]! [&_.sticky-atc\_\_inner]:backdrop-blur-[1.25rem]! [&_.sticky-atc\_\_inner]:backdrop-saturate-150! [&_.price\_\_save]:hidden! [&_.sticky-atc\_\_image]:rounded-[calc(var(--radius)*0.6667)]! [&_.sticky-atc\_\_submit]:rounded-(--radius)! max-[46.8125rem]:[&_.sticky-atc\_\_submit]:px-3! [&_.sticky-atc\_\_submit]:border-(--button,var(--primary))! [&_.sticky-atc\_\_submit]:bg-(--button,var(--primary))! [&_.sticky-atc\_\_submit]:font-semibold! [&_.sticky-atc\_\_submit]:tracking-normal! [&_.sticky-atc\_\_submit]:text-(--button-foreground,var(--primary-foreground))! [&_.sticky-atc\_\_submit]:normal-case!";

/// A label setting (`addLabel ?? fallback`); None for a value this port cannot draw.
pub(super) fn label_of<'a>(p: &'a Props, k: &str, fallback: &'a str) -> Option<&'a str> {
    match p.get(k) {
        None | Some(Json::Null) => Some(fallback),
        Some(Json::String(t)) => Some(t),
        Some(_) => None,
    }
}

pub(super) fn sticky_atc(p: &Props, cx: Cx<'_>, out: &mut String) {
    let Some(product) = cx.page.product else { return };
    let (Some(add), Some(sold)) = (label_of(p, "addLabel", "Add to cart"), label_of(p, "soldOutLabel", "Sold out")) else {
        cx.skip("StickyAtc:label");
        return;
    };
    let pr = &product.input.product;
    let placement = if s(p, "placement") == Some("bar") { "bar" } else { "corner" };
    let variant = pr.variants.iter().find(|v| v.purchasable).or(pr.variants.first());
    let glass = s(p, "look") == Some("glass");
    if glass {
        out.push_str(&format!("<div class=\"{}\">", esc(GLASS_BAR)));
    }
    out.push_str(&format!(
        "<aside class=\"sticky-atc sticky-atc--{placement}\" hidden=\"\" aria-label=\"{}\"><div class=\"sticky-atc__inner\"><a class=\"sticky-atc__link\" href=\"{}\">",
        esc(&pr.title),
        esc(&format!("/products/{}", pr.handle))
    ));
    if let Some(img) = pr.images.iter().find(|i| !i.is_video()) {
        out.push_str(&picture(img, Some("sticky-atc__image"), img.alt.as_deref().unwrap_or(""), 56, "3.5rem"));
    }
    out.push_str(&format!("<span class=\"sticky-atc__text\"><span class=\"sticky-atc__title text-small\">{}</span>", esc(&pr.title)));
    let shown_title = if pr.variants.len() > 1 { variant.map(|v| v.title.as_str()).unwrap_or("") } else { "" };
    out.push_str(&format!("<span class=\"sticky-atc__variant text-caption\">{}</span>", esc(shown_title)));
    if let Some(v) = variant {
        out.push_str(&format!("<span class=\"sticky-atc__price\">{}</span>", variant_price(product.input.pricing.as_ref(), &v.id, v.price_paise, v.mrp_paise, cx.page.money_format, true, false)));
    }
    let buyable = variant.is_some_and(|v| v.purchasable);
    out.push_str(&format!(
        "</span></a><button type=\"button\" class=\"btn btn--primary sticky-atc__submit\"{}><span>{}</span></button></div></aside>",
        if buyable { "" } else { " disabled=\"\"" },
        esc(if buyable { add } else { sold })
    ));
    if glass {
        out.push_str("</div>");
    }
}

// ---- Product grid ----

/// `clampLimit`.
pub(super) fn clamp_limit(v: Option<&Json>) -> i64 {
    match v.and_then(Json::as_f64) {
        Some(x) if x.is_finite() => js_round(x).clamp(1.0, 24.0) as i64,
        _ => 4,
    }
}

pub(super) fn product_grid(p: &Props, cx: Cx<'_>, out: &mut String) {
    // A collection's products are loaded with the page's blocks (`home_data.rs`); the closest
    // ones with a product page's.
    let source = match p.get("source") {
        None => "collection",
        Some(v) => v.as_str().unwrap_or("?"),
    };
    // On a page with no product, related, recommended and closest are the store's products,
    // loaded with the page's blocks like a collection's.
    // Picked products and (off a product page) the shopper's recently viewed ones too.
    let off_product = cx.page.product.is_none() && cx.page.content.is_some_and(|c| !c.product_page);
    let store_list = (matches!(source, "related" | "recommended" | "closest" | "recent") && off_product) || source == "picked";
    let collection = (source == "collection" || store_list) && cx.page.content.is_some();
    if source != "closest" && !collection {
        cx.skip(&format!("BlocksProductGrid:{source}"));
        return;
    }
    if !collection && cx.page.product.is_none() {
        cx.skip("BlocksProductGrid:no-product");
        return;
    }
    let line = match s(p, "layout") {
        Some(l @ ("row" | "carousel")) => Some(l),
        _ => None,
    };
    // The block passes `rowGap || undefined`, `evenRows === true`, `numbered === true`, and no
    // `wideColumns` (that one is the Results grid's).
    if line.is_none() && s(p, "layout").is_some_and(|l| l != "grid") {
        cx.skip("BlocksProductGrid:setting");
        return;
    }
    // A grid saved with the fixed card (`migrateGridCard`) or none (`hasCard` false).
    if p.contains_key("showBadge") || !p.get("content").and_then(Json::as_array).is_some_and(|a| !a.is_empty()) {
        cx.skip("BlocksProductGrid:card");
        return;
    }
    let id = s(p, "id").unwrap_or("");
    let found = if collection { cx.page.content.and_then(|c| c.grids.get(id)) } else { cx.page.chrome.and_then(|c| c.below.related.get(id)) };
    let Some(products) = found else {
        cx.skip("BlocksProductGrid:not-loaded");
        return;
    };
    if products.is_empty() {
        return;
    }
    let columns = match p.get("columns") {
        None | Some(Json::Null) => 4.0,
        Some(v) => v.as_f64().unwrap_or(f64::NAN),
    };
    let gap = match p.get("gap") {
        None | Some(Json::Null) => 24.0,
        Some(v) => v.as_f64().unwrap_or(f64::NAN),
    };
    let phone = match p.get("phoneColumns") {
        Some(Json::String(t)) => t.clone(),
        Some(Json::Number(x)) => x.to_string(),
        _ => "2".into(),
    };
    out.push_str("<div class=\"w-full\">");
    match line {
        Some(layout) => super::card::product_line(layout, p.get("content"), products, columns, &phone, gap, n(p, "phoneGap"), cx, out),
        None => {
            let yes = |k: &str| p.get(k) == Some(&Json::Bool(true));
            let extra = super::card::GridExtra { row_gap: n(p, "rowGap").filter(|g| *g != 0.0), even_rows: yes("evenRows"), numbered: yes("numbered") };
            super::card::product_grid_with(p.get("content"), products, columns, &phone, gap, n(p, "phoneGap"), None, &extra, cx, out)
        }
    }
    out.push_str("</div>");
}
