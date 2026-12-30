//! The Quantity breaks app's tier cards in the Blocks buy box, as React's server render writes
//! `QuantityBreakCards` (`packages/blocks/src/components/quantity-breaks/quantity-break-cards.tsx`,
//! `quantity-break-card.tsx`, `quantity-break-items.tsx`, `break-gift.tsx`, `break-addons.tsx`,
//! the sums of `use-break-cards.ts`, `use-break-extras.ts`, `break-math.ts`) for the page's
//! variant: the default tier picked, nothing chosen per item, no add-on ticked. The product page
//! passes it as `productPage.aboveBuy` and `BlocksPdpBuyFull` draws it first in the buy box.
//!
//! The data is the plain buy box's load (`main_product::breaks::load`: the deal without an A/B
//! test running, the tiers in their words' order, gifts and add-ons with their stock, the look
//! from the theme's `quantity-breaks/Offer` embed and the `--qb-*` colours of the imported
//! shell); only the markup is React's here. `client` is the same data for the script
//! (`SCRIPT`, spliced into product_script.rs), which redraws the cards with the same markup on
//! every pick and sends what React's actions send.

use super::html::esc;
use super::product::Pdp;
use crate::actions::discounts::{tier_amount, Line, Tier as MoneyTier};
use crate::pages::render::main_product::breaks::{BVariant, Breaks, Gift, Tier};
use crate::pages::render::main_product::load::Loaded;
use serde_json::{json, Value as Json};

// ---- Classes (`CARD`, break-styles.ts) ----

const BOX: &str = "group relative rounded-(--qb-radius) bg-(--qb-bg) text-(--qb-ink) transition-[box-shadow,background-color] duration-150 ease-out motion-reduce:transition-none";
const IDLE: &str = "shadow-[inset_0_0_0_0.0625rem_var(--qb-line)] hover:shadow-[inset_0_0_0_0.0625rem_var(--qb-muted)]";
const PICKED: &str = "bg-[color-mix(in_srgb,var(--qb-accent)_8%,var(--qb-bg))] shadow-[inset_0_0_0_0.125rem_var(--qb-accent)]";
const OFF: &str = "opacity-55";
const ROW: &str = "relative m-0! flex min-h-11 w-full items-center gap-3 px-4! py-3.5! text-left! normal-case! tracking-normal!";
const RADIO: &str = "grid size-5 shrink-0 place-items-center rounded-full border-[0.09375rem] border-solid border-(--qb-muted) group-data-picked:border-(--qb-accent) after:size-2.5 after:scale-0 after:rounded-full after:bg-(--qb-accent) after:transition-transform after:duration-150 group-data-picked:after:scale-100 motion-reduce:after:transition-none";
const COUNT: &str = "hidden size-11 shrink-0 place-items-center rounded-[0.5rem] bg-[color-mix(in_srgb,var(--qb-ink)_6%,var(--qb-bg))] text-[0.8125rem] font-bold tabular-nums min-[22rem]:grid";
const TITLE: &str = "text-[0.9375rem] leading-snug font-semibold";
const PILL: &str = "rounded-full bg-[color-mix(in_srgb,var(--qb-save)_14%,var(--qb-bg))] px-2 py-0.5 text-[0.75rem] leading-snug font-semibold whitespace-nowrap text-[color-mix(in_srgb,var(--qb-save)_80%,var(--qb-ink))]";
const SUB: &str = "text-[0.8125rem] leading-snug text-(--qb-muted)";
const PRICE: &str = "text-base leading-snug font-bold whitespace-nowrap tabular-nums";
const WAS: &str = "text-[0.8125rem] leading-snug whitespace-nowrap text-(--qb-muted) tabular-nums line-through";
const BADGE: &str = "absolute -top-2.5 right-3 z-1 rounded-full bg-(--qb-accent) px-2.5 py-0.5 text-[0.6875rem] leading-normal font-semibold whitespace-nowrap text-(--qb-accent-ink)";
const SELECT: &str = "h-11! min-h-0! w-auto! min-w-0 max-w-full flex-1 cursor-pointer appearance-auto rounded-[0.5rem]! border! border-solid! border-(--qb-line)! bg-(--qb-bg)! px-2! py-0! text-[0.8125rem]! text-(--qb-ink)! shadow-none! focus-visible:outline-2! focus-visible:outline-(--qb-accent)! sm:h-8!";
const FOCUS: &str = "has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-(--qb-accent)";
const FIELDSET: &str = "m-0! flex w-full min-w-0 flex-col gap-3 border-0! p-0! text-left antialiased";
const HEADING: &str = "m-0! flex items-center gap-3 text-[0.75rem]! leading-normal! font-semibold tracking-[0.08em]! text-(--qb-ink)! uppercase before:h-px before:flex-1 before:bg-(--qb-line) after:h-px after:flex-1 after:bg-(--qb-line)";
const GIFT_SVG: &str = "<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\" class=\"size-5\" fill=\"none\" stroke=\"currentColor\"><path stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\" d=\"M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7Zm0 0h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7Z\"></path></svg>";

/// The radio group's name on the server: React's `useId` there (`_R_…_`); the script keeps
/// whatever name the page came with.
pub const GROUP: &str = "_R_qb_";

/// JavaScript `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `String(n)` of a percent.
fn js_num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

/// The variants as `breakProduct` gives them: a variant on pre-order is not one a tier takes.
pub fn variants(b: &Breaks, l: &Loaded) -> Vec<BVariant> {
    let input = &l.input;
    b.variants
        .iter()
        .map(|bv| {
            let pre = input.preorder.is_some() && input.product.variants.iter().find(|v| v.id == bv.id).is_some_and(|v| v.preorder && v.available <= 0);
            BVariant { purchasable: bv.purchasable && !pre, ..bv.clone() }
        })
        .collect()
}

struct Price {
    gross: i64,
    saved: i64,
    total: i64,
    each: Option<i64>,
    percent: f64,
}

/// `tierPrice`: the cart's own tier sum over one line per item.
fn tier_price(product_id: &str, tier: &Tier, picks: &[&BVariant]) -> Price {
    let lines: Vec<Line> = picks.iter().map(|v| Line { product: product_id.to_string(), variant: Some(v.id.clone()), collections: vec![], quantity: 1.0, unit: v.price as f64 }).collect();
    let gross: i64 = picks.iter().map(|v| v.price).sum();
    let amount = tier_amount(&lines, &MoneyTier { quantity: tier.quantity as f64, method: tier.method.clone(), value: tier.value as f64 });
    let saved = gross.min(amount as i64);
    let total = gross - saved;
    let same = picks.iter().all(|v| Some(v.price) == picks.first().map(|f| f.price));
    Price {
        gross,
        saved,
        total,
        each: same.then(|| js_round(total as f64 / picks.len().max(1) as f64) as i64),
        percent: if tier.method == "percent" { tier.value as f64 / 100.0 } else { js_round(saved as f64 / gross.max(1) as f64 * 100.0) },
    }
}

/// `itemPicks` with nothing chosen per item: the page's variant, then others in stock.
fn item_picks<'a>(vs: &'a [BVariant], count: i64, page: &'a BVariant) -> Vec<&'a BVariant> {
    let mut picks: Vec<&BVariant> = vec![];
    for _ in 0..count {
        let free = |v: &BVariant, picks: &[&BVariant]| v.purchasable && v.cap.is_none_or(|c| (picks.iter().filter(|p| p.id == v.id).count() as i64) < c);
        let next = if free(page, &picks) { page } else { vs.iter().find(|v| free(v, &picks)).unwrap_or(page) };
        picks.push(next);
    }
    picks
}

/// `stockLeft`.
fn stock_left(vs: &[BVariant], any: bool, page: &BVariant) -> Option<i64> {
    let from: Vec<&BVariant> = if any { vs.iter().filter(|v| v.purchasable).collect() } else { vec![page] };
    if from.iter().any(|v| v.cap.is_none()) {
        None
    } else {
        Some(from.iter().map(|v| v.cap.unwrap_or(0)).sum())
    }
}

/// `overStock`.
fn over_stock<'a>(picks: &[&'a BVariant]) -> Option<&'a BVariant> {
    picks.iter().copied().find(|v| v.cap.is_some_and(|c| picks.iter().filter(|p| p.id == v.id).count() as i64 > c))
}

fn first_upper(s: &str, upper: bool) -> String {
    let mut c = s.chars();
    let head = c.next().map(|h| if upper { h.to_uppercase().to_string() } else { h.to_lowercase().to_string() }).unwrap_or_default();
    format!("{head}{}", c.as_str())
}

/// `tierLine`.
fn tier_line(label: &str, each: Option<&str>, saved: Option<&str>) -> Option<String> {
    use crate::pages::render::main_product::html::js_trim;
    let words: Option<String> = if !label.is_empty() { Some(js_trim(&label.replace("{saved}", saved.unwrap_or(""))).to_string()) } else { saved.map(|s| format!("you save {s}")) };
    if saved.is_none() {
        return words.filter(|w| !w.is_empty()).or(each.map(str::to_string));
    }
    let Some(words) = words.filter(|w| !w.is_empty()) else { return each.map(str::to_string) };
    Some(match each {
        Some(e) => format!("{e} \u{b7} {}", first_upper(&words, false)),
        None => first_upper(&words, true),
    })
}

struct View {
    quantity: i64,
    title: String,
    pill: Option<String>,
    line: Option<String>,
    price: String,
    was: Option<String>,
    badge: Option<String>,
    unavailable: Option<String>,
}

fn was(text: &str) -> String {
    format!("<s class=\"{WAS}\"><span class=\"sr-only\">Usual price<!-- --> </span>{}</s>", esc(text))
}

/// `QuantityBreakCards` for the page's variant (`pdp.v`), '' where it draws nothing (no variant
/// a tier can take). The buy box leaves it out on a variant that does not dispatch.
pub fn cards(b: &Breaks, pdp: &Pdp) -> String {
    let vs = variants(b, pdp.l);
    if !vs.iter().any(|v| v.purchasable) {
        return String::new();
    }
    let money = |p: i64| pdp.money(p);
    let page_id = pdp.v.map(|v| v.id.as_str()).unwrap_or(b.first_variant_id.as_str());
    let Some(page) = vs.iter().find(|v| v.id == page_id).filter(|v| v.purchasable) else { return String::new() };
    let look = &b.look;
    let pickable = look.show_picker && !b.options.is_empty() && vs.len() > 1;
    let left = stock_left(&vs, pickable, page);
    let amounts = |tier: &Tier| {
        let picks = item_picks(&vs, tier.quantity, page);
        let p = tier_price(&b.product_id, tier, &picks);
        (picks, p)
    };
    // In a market whose catalog fixes some prices: `formatPresentmentCart` over the picks for the
    // price and the usual price (`useFormatCart`), and no "each" (`hasFixedPrice`).
    let pricing = pdp.input().pricing.as_ref();
    let fixed_of = |v: &BVariant| pricing.and_then(|m| v.id.parse::<uuid::Uuid>().ok().filter(|id| m.fixed_minor.contains_key(id)));
    let cart = |paise: i64, picks: &[&BVariant], gross: i64| -> String {
        let Some(m) = pricing.filter(|m| crate::pages::data::pricing::is_currency(&m.currency) && picks.iter().any(|v| fixed_of(v).is_some())) else {
            return money(paise);
        };
        use crate::pages::data::pricing::presentment_minor;
        let sub: i64 = picks.iter().map(|v| presentment_minor(v.price, m, fixed_of(v))).sum();
        let shift = sub - presentment_minor(gross, m, None);
        crate::pages::render::main_product::html::format_currency((presentment_minor(paise, m, None) + shift).max(0), &m.currency)
    };
    let views: Vec<View> = b
        .tiers
        .iter()
        .map(|tier| {
            let (picks, p) = amounts(tier);
            let saves = p.saved > 0;
            let saved = if look.savings == "amount" { money(p.saved) } else { format!("{}%", js_num(p.percent)) };
            let fixed = picks.iter().any(|v| fixed_of(v).is_some());
            let each = if look.show_each && !fixed { p.each.map(|e| format!("{} each", money(e))) } else { None };
            View {
                quantity: tier.quantity,
                title: if tier.name.is_empty() { if tier.quantity == 1 { "Single".into() } else { format!("Pack of {}", tier.quantity) } } else { tier.name.clone() },
                pill: saves.then(|| format!("Save {saved}")),
                line: tier_line(&tier.label, each.as_deref(), saves.then(|| money(p.saved)).as_deref()),
                price: cart(p.total, &picks, p.gross),
                was: saves.then(|| cart(p.gross, &picks, p.gross)),
                badge: (look.show_badge && !tier.badge.is_empty()).then(|| tier.badge.clone()),
                unavailable: left.filter(|l| *l < tier.quantity).map(|l| format!("Only {l} left")),
            }
        })
        .collect();
    let open: Vec<&View> = views.iter().filter(|v| v.unavailable.is_none()).collect();
    let want = b.default_quantity;
    let shown = open.iter().find(|v| v.quantity == want).or_else(|| open.iter().filter(|v| v.quantity < want).max_by_key(|v| v.quantity)).or(open.first()).copied();
    let Some(shown) = shown else { return String::new() };
    let tier = b.tiers.iter().find(|t| t.quantity == shown.quantity).expect("shown tier");
    let (now_picks, _) = amounts(tier);
    let short = over_stock(&now_picks);

    // `useBreakExtras`.
    let x = b.extras.as_ref();
    let gifts: &[Gift] = x.map_or(&[], |x| x.gifts.as_slice());
    let gift_of = |q: i64| gifts.iter().find(|g| g.quantity == q);
    let show_locked = x.is_some_and(|x| x.show_locked);
    let next_gift = if show_locked { gifts.iter().filter(|g| g.quantity > shown.quantity && !g.variants.is_empty()).min_by_key(|g| g.quantity) } else { None };
    let next_line = next_gift.filter(|_| gift_of(shown.quantity).is_none()).map(|g| format!("Add {} more and get {} free", g.quantity - shown.quantity, g.title));

    let mut h = format!(
        "<fieldset class=\"{FIELDSET}\" style=\"{}\" data-quantity-breaks=\"{}\"{}>",
        esc(&b.style),
        esc(&b.deal_id),
        if look.hide_stepper { " data-hide-stepper=\"true\"" } else { "" }
    );
    h += &format!("<legend class=\"sr-only\">{}</legend>", esc(if look.heading.is_empty() { &b.deal_title } else { &look.heading }));
    if !look.heading.is_empty() {
        h += &format!("<p aria-hidden=\"true\" class=\"{HEADING}\">{}</p>", esc(&look.heading));
    }
    for v in &views {
        let picked = v.quantity == shown.quantity;
        let off = v.unavailable.is_some();
        let gift = gift_of(v.quantity).filter(|_| v.quantity == shown.quantity || show_locked);
        let tag = gift.filter(|g| !g.variants.is_empty()).map(|_| x.map(|x| x.gift_tag.as_str()).filter(|t| !t.is_empty()).unwrap_or("Free gift"));
        h += &format!(
            "<div class=\"{BOX} {} {} {FOCUS}\"{}>",
            if picked { PICKED } else { IDLE },
            if off { OFF } else { "" },
            if picked { " data-picked=\"true\"" } else { "" }
        );
        if let Some(bd) = &v.badge {
            h += &format!("<span class=\"{BADGE}\">{}</span>", esc(bd));
        }
        if let Some(t) = tag {
            h += &format!("<span class=\"{BADGE} right-auto! left-3 uppercase\">{}</span>", esc(t));
        }
        h += &format!(
            "<label class=\"{ROW} {}\"><input type=\"radio\"{} class=\"absolute! m-0! size-px! opacity-0!\" name=\"{GROUP}\"{} value=\"{}\"/>",
            if off { "cursor-not-allowed" } else { "cursor-pointer" },
            if off { " disabled=\"\"" } else { "" },
            if picked { " checked=\"\"" } else { "" },
            v.quantity
        );
        h += &format!("<span class=\"{RADIO}\" aria-hidden=\"true\"></span><span class=\"{COUNT}\" aria-hidden=\"true\">\u{d7}<!-- -->{}</span>", v.quantity);
        h += &format!("<span class=\"flex min-w-0 flex-1 flex-col gap-0.5\"><span class=\"flex flex-wrap items-center gap-x-2 gap-y-1\"><span class=\"{TITLE}\">{}</span>", esc(&v.title));
        if let Some(p) = &v.pill {
            h += &format!("<span class=\"{PILL}\">{}</span>", esc(p));
        }
        h += "</span>";
        if let Some(t) = v.unavailable.as_ref().or(v.line.as_ref()) {
            h += &format!("<span class=\"{SUB}\">{}</span>", esc(t));
        }
        h += &format!("</span><span class=\"flex shrink-0 flex-col items-end\"><span class=\"{PRICE}\">{}</span>", esc(&v.price));
        if let Some(w) = &v.was {
            h += &was(w);
        }
        h += "</span></label>";
        if picked && pickable && v.quantity > 1 {
            h += &items(b, &vs, &now_picks);
        }
        if let Some(g) = gift {
            h += &gift_html(g, x.map_or("", |x| x.gift_line.as_str()), g.quantity == shown.quantity, &money);
        }
        if let (true, Some(n)) = (picked, &next_line) {
            h += &format!("<p class=\"mx-4! mb-3.5! rounded-[0.5rem] border border-dashed border-(--qb-muted) px-3 py-2 min-[22rem]:ml-12! {SUB}\">{}</p>", esc(n));
        }
        h += "</div>";
    }
    if let Some(x) = x.filter(|x| !x.addons.is_empty() && shown.quantity >= x.addon_from.unwrap_or(1)) {
        let tag = if x.addon_tag.is_empty() { "Add-on deal" } else { x.addon_tag.as_str() };
        h += "<fieldset class=\"m-0! flex flex-col gap-2 border-0! p-0!\"><legend class=\"sr-only\">Add-ons</legend>";
        for a in &x.addons {
            h += &format!("<div class=\"{BOX} border border-dashed border-(--qb-muted)  {FOCUS}\">");
            h += &format!("<span class=\"{BADGE} right-auto! left-3 uppercase\">{}</span>", esc(tag));
            let title = if x.addons.len() == 1 && !x.addon_title.is_empty() { x.addon_title.clone() } else { format!("Add {}", a.title) };
            h += &format!(
                "<label class=\"{ROW} cursor-pointer\"><input type=\"checkbox\" class=\"size-5! shrink-0 cursor-pointer accent-(--qb-accent)\"/><span class=\"flex min-w-0 flex-1 flex-col gap-0.5\"><span class=\"text-[0.875rem] leading-snug font-semibold\">{}</span>{}</span>",
                esc(&title),
                if x.addon_line.is_empty() { String::new() } else { format!("<span class=\"{SUB}\">{}</span>", esc(&x.addon_line)) }
            );
            h += &format!("<span class=\"flex shrink-0 flex-col items-end\"><span class=\"text-[0.875rem] leading-snug font-bold tabular-nums\">{}</span>", esc(&money(a.deal_price)));
            if a.deal_price < a.price {
                h += &was(&money(a.price));
            }
            h += "</span></label></div>";
        }
        h += "</fieldset>";
    }
    if let Some(s) = short {
        h += &format!(
            "<p role=\"alert\" class=\"m-0! text-[0.8125rem]! font-medium text-[color-mix(in_srgb,#dc2626_85%,var(--qb-ink))]!\">{}</p>",
            esc(&format!("Only {} left in {}. Pick another one.", s.cap.unwrap_or(0), s.title))
        );
    }
    h += "</fieldset>";
    h
}

/// `QuantityBreakItems`: one row of option lists per item of the picked tier.
fn items(b: &Breaks, vs: &[BVariant], picks: &[&BVariant]) -> String {
    let names: Vec<String> = b.options.iter().map(|o| o.1.to_lowercase()).collect();
    let mut joined = names.join(", ");
    if let Some(i) = joined.rfind(", ") {
        joined = format!("{} and {}", &joined[..i], &joined[i + 2..]);
    }
    let many = b.options.len() > 2;
    let sells = |id: &str| vs.iter().any(|v| v.purchasable && v.option_value_ids.iter().any(|x| x == id));
    let mut h = format!("<div class=\"@container flex flex-col gap-2 px-4 pb-3.5 min-[22rem]:pl-12\"><p class=\"m-0! {SUB}\">{}</p>", esc(&format!("Pick {joined} for each item")));
    for (i, pick) in picks.iter().enumerate() {
        h += &format!(
            "<div class=\"flex items-center gap-2 {}\"><span class=\"w-5 shrink-0 tabular-nums {SUB}\" aria-hidden=\"true\">#<!-- -->{}</span>",
            if many { "@max-sm:flex-wrap" } else { "" },
            i + 1
        );
        for (_, name, values) in &b.options {
            let selected = values.iter().find(|(id, _)| pick.option_value_ids.contains(id)).map(|(id, _)| id.as_str());
            h += &format!(
                "<select class=\"{SELECT} {}\" aria-label=\"{}\">",
                if many { "nth-[2]:grow-[1.8] @max-sm:nth-[2]:basis-[calc(100%-1.75rem)] @max-sm:nth-[3]:ml-7!" } else { "" },
                esc(&format!("{name} for item {}", i + 1))
            );
            for (id, value) in values {
                let ok = sells(id);
                h += &format!(
                    "<option value=\"{}\"{}{}>{}</option>",
                    esc(id),
                    if ok { "" } else { " disabled=\"\"" },
                    if selected == Some(id.as_str()) { " selected=\"\"" } else { "" },
                    esc(&if ok { value.clone() } else { format!("{value} (sold out)") })
                );
            }
            h += "</select>";
        }
        h += "</div>";
    }
    h + "</div>"
}

/// `BreakGift` with nothing picked yet (its first colour).
fn gift_html(g: &Gift, gift_line: &str, given: bool, money: &dyn Fn(i64) -> String) -> String {
    let title = if g.count > 1 { format!("{} \u{d7} {}", g.count, g.title) } else { g.title.clone() };
    let worth = money(g.worth);
    let out = g.variants.is_empty();
    let line = if gift_line.is_empty() { format!("Unlocks at {} \u{b7} worth {worth}", g.quantity) } else { gift_line.to_string() };
    let mut h = String::from("<div class=\"mx-4! mb-3.5! flex flex-col gap-2 rounded-[0.5rem] bg-[color-mix(in_srgb,var(--qb-accent)_10%,var(--qb-bg))] p-2.5 min-[22rem]:ml-12!\"><div class=\"flex items-center gap-3\">");
    h += &format!("<span class=\"grid size-9 shrink-0 place-items-center rounded-[0.375rem] bg-(--qb-accent) text-(--qb-accent-ink)\">{GIFT_SVG}</span>");
    h += &format!(
        "<span class=\"flex min-w-0 flex-1 flex-col\"><span class=\"text-[0.8125rem] leading-snug font-semibold\">{}</span><span class=\"{SUB}\">{}</span></span>",
        esc(&title),
        esc(if out { "Gift out of stock" } else { &line })
    );
    if !out {
        h += &format!("<span class=\"flex shrink-0 flex-col items-end\"><span class=\"text-[0.8125rem] leading-snug font-bold text-(--qb-save) uppercase\">Free</span>{}</span>", was(&worth));
    }
    h += "</div>";
    if given && g.variants.len() > 1 {
        h += &format!("<select class=\"{SELECT}\" aria-label=\"{}\">", esc(&format!("Colour or size of the free {title}")));
        for (i, (id, t)) in g.variants.iter().enumerate() {
            h += &format!("<option value=\"{}\"{}>{}</option>", esc(id), if i == 0 { " selected=\"\"" } else { "" }, esc(t));
        }
        h += "</select>";
    }
    h + "</div>"
}

/// The cards' data for the script: the deal, the product as the cards read it, the look, the
/// colours, the money format, the market (`m`, as the Liquid island's `breaksMarket`) and the
/// variants on which the buy box draws no cards. None in a market whose currency has no locale
/// the script can word it in (the caller hands back).
pub fn client(b: &Breaks, l: &Loaded) -> Option<Json> {
    let vs = variants(b, l);
    let market = match &l.input.pricing {
        Some(p) => Some(serde_json::from_str::<Json>(&crate::pages::render::main_product::breaks::market_json(p, &vs)?).ok()?),
        None => None,
    };
    let x = b.extras.as_ref().map(|x| {
        json!({
            "gifts": x.gifts.iter().map(|g| json!({
                "quantity": g.quantity, "productId": g.product_id, "title": g.title, "worthPaise": g.worth, "count": g.count,
                "variants": g.variants.iter().map(|(id, t)| json!({ "id": id, "title": t })).collect::<Vec<_>>(),
            })).collect::<Vec<_>>(),
            "showLocked": x.show_locked, "giftLine": x.gift_line, "giftTag": x.gift_tag,
            "addons": x.addons.iter().map(|a| json!({ "productId": a.product_id, "variantId": a.variant_id, "title": a.title, "pricePaise": a.price, "dealPricePaise": a.deal_price })).collect::<Vec<_>>(),
            "addonFrom": x.addon_from, "addonTitle": x.addon_title, "addonLine": x.addon_line, "addonTag": x.addon_tag,
        })
    });
    let nd: Vec<&str> = l.input.product.variants.iter().filter(|v| l.input.not_sold_here || Pdp::with(l, v).no_dispatch()).map(|v| v.id.as_str()).collect();
    Some(json!({
        "deal": {
            "id": b.deal_id, "title": b.deal_title, "defaultQuantity": b.default_quantity, "extras": x,
            "tiers": b.tiers.iter().map(|t| json!({ "quantity": t.quantity, "method": t.method, "value": t.value, "name": t.name, "label": t.label, "badge": t.badge })).collect::<Vec<_>>(),
        },
        "product": {
            "id": b.product_id, "firstVariantId": b.first_variant_id,
            "options": b.options.iter().map(|(id, name, values)| json!({ "id": id, "name": name, "values": values.iter().map(|(vid, v)| json!({ "id": vid, "value": v })).collect::<Vec<_>>() })).collect::<Vec<_>>(),
            "variants": vs.iter().map(|v| json!({ "id": v.id, "title": v.title, "pricePaise": v.price, "cap": v.cap, "purchasable": v.purchasable, "optionValueIds": v.option_value_ids })).collect::<Vec<_>>(),
        },
        "look": {
            "heading": b.look.heading, "savings": b.look.savings, "showEach": b.look.show_each, "showPicker": b.look.show_picker,
            "showBadge": b.look.show_badge, "hideStepper": b.look.hide_stepper,
        },
        "style": b.style,
        "f": l.input.money_format,
        "m": market,
        "nd": nd,
    }))
}

/// The cards' script, spliced into the buy box's (product_script.rs, inside its function: it
/// reads `root`, `picked`, `q`, `field`, `step` and `post` there). `QB` is the data (`client`).
/// It redraws the cards with React's markup on each pick (tier, an item's option, the gift's
/// colour, an add-on), follows the picked variant, shows the pick on the Add button
/// ("Add 2 to cart · ₹4,498") and, while the pick stands (`breakFor`: the stepper is hidden or
/// shows the tier's count), adds or buys it as React's actions do: `POST
/// /theme-actions/break-add` / `break-buy-now` with `{ dealId, productId, lines, extras }`
/// (`extras`: the gift's colour and the ticked add-ons, null when the deal has neither), the
/// routes that call `addBreakAction` / `buyBreakNowAction`.
pub const SCRIPT: &str = r#"
  var qb = (function (QB) {
    if (!QB) return null;
    var deal = QB.deal, product = QB.product, look = QB.look, x = deal.extras || null;
    var C = {
      box: 'group relative rounded-(--qb-radius) bg-(--qb-bg) text-(--qb-ink) transition-[box-shadow,background-color] duration-150 ease-out motion-reduce:transition-none',
      idle: 'shadow-[inset_0_0_0_0.0625rem_var(--qb-line)] hover:shadow-[inset_0_0_0_0.0625rem_var(--qb-muted)]',
      picked: 'bg-[color-mix(in_srgb,var(--qb-accent)_8%,var(--qb-bg))] shadow-[inset_0_0_0_0.125rem_var(--qb-accent)]',
      row: 'relative m-0! flex min-h-11 w-full items-center gap-3 px-4! py-3.5! text-left! normal-case! tracking-normal!',
      radio: 'grid size-5 shrink-0 place-items-center rounded-full border-[0.09375rem] border-solid border-(--qb-muted) group-data-picked:border-(--qb-accent) after:size-2.5 after:scale-0 after:rounded-full after:bg-(--qb-accent) after:transition-transform after:duration-150 group-data-picked:after:scale-100 motion-reduce:after:transition-none',
      count: 'hidden size-11 shrink-0 place-items-center rounded-[0.5rem] bg-[color-mix(in_srgb,var(--qb-ink)_6%,var(--qb-bg))] text-[0.8125rem] font-bold tabular-nums min-[22rem]:grid',
      title: 'text-[0.9375rem] leading-snug font-semibold',
      pill: 'rounded-full bg-[color-mix(in_srgb,var(--qb-save)_14%,var(--qb-bg))] px-2 py-0.5 text-[0.75rem] leading-snug font-semibold whitespace-nowrap text-[color-mix(in_srgb,var(--qb-save)_80%,var(--qb-ink))]',
      sub: 'text-[0.8125rem] leading-snug text-(--qb-muted)',
      price: 'text-base leading-snug font-bold whitespace-nowrap tabular-nums',
      was: 'text-[0.8125rem] leading-snug whitespace-nowrap text-(--qb-muted) tabular-nums line-through',
      badge: 'absolute -top-2.5 right-3 z-1 rounded-full bg-(--qb-accent) px-2.5 py-0.5 text-[0.6875rem] leading-normal font-semibold whitespace-nowrap text-(--qb-accent-ink)',
      select: 'h-11! min-h-0! w-auto! min-w-0 max-w-full flex-1 cursor-pointer appearance-auto rounded-[0.5rem]! border! border-solid! border-(--qb-line)! bg-(--qb-bg)! px-2! py-0! text-[0.8125rem]! text-(--qb-ink)! shadow-none! focus-visible:outline-2! focus-visible:outline-(--qb-accent)! sm:h-8!',
      focus: 'has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-(--qb-accent)'
    };
    var GIFT = '<svg viewBox="0 0 24 24" aria-hidden="true" class="size-5" fill="none" stroke="currentColor"><path stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" d="M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7Zm0 0h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7Z"></path></svg>';
    function esc(v) { return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;'); }
    // A market (`m`): `formatPresentment` (rate, adjustment and rounding, then the currency's own
    // words, `formatMoney`), and `formatPresentmentCart` over a tier's picks where the market's
    // catalog fixes some prices (`cart`), as React's `useFormatPaise` / `useFormatCart`.
    var M = QB.m || null, FX = (M && M.fixed) || {};
    function minorOf(paise) {
      if ((M.currency === 'INR' && M.rate === 1 && M.adjustmentBp === 0) || paise === 0) return paise;
      var scale = Math.pow(10, M.digits), major = (Math.abs(paise) / 100) * M.rate * (1 + M.adjustmentBp / 10000), units;
      if (M.rounding === 'whole') units = Math.round(major) * scale;
      else if (M.rounding === 'x99') units = M.digits === 0 ? Math.ceil(major) : (Math.floor(major + 1e-9) + 1) * scale - scale / 100;
      else units = Math.round(major * scale);
      return (paise < 0 ? -1 : 1) * Math.max(units, 0);
    }
    function wordMinor(minor) {
      var value = minor / Math.pow(10, M.digits), d = Number.isInteger(value) ? 0 : M.digits;
      return new Intl.NumberFormat(M.locale, { style: 'currency', currency: M.currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(value);
    }
    function fixed(v) { return Boolean(M) && FX[v.id] !== undefined; }
    function cart(paise, picks, gross) {
      if (!picks.some(fixed)) return money(paise);
      var sub = picks.reduce(function (n, v) { return n + (fixed(v) && v.pricePaise > 0 ? FX[v.id] : minorOf(v.pricePaise)); }, 0);
      return wordMinor(Math.max(0, minorOf(paise) + sub - minorOf(gross)));
    }
    // `formatStoreMoney`: the store's Shopify money format, else rupees (a market: its currency).
    function money(p) {
      if (M) return wordMinor(minorOf(p));
      var f = QB.f, m = p / 100;
      if (f && f.length <= 60 && /{{\s*amount\w*\s*}}/.test(f)) {
        var parts = function (d, t, pt) { var s = Math.abs(m).toFixed(d).split('.'); return (m < 0 ? '-' : '') + s[0].replace(/\B(?=(\d{3})+(?!\d))/g, t) + (s[1] ? pt + s[1] : ''); };
        return f.replace(/{{\s*(\w+)\s*}}/g, function (_, n) {
          return n === 'amount_no_decimals' ? parts(0, ',', '.') : n === 'amount_with_comma_separator' ? parts(2, '.', ',') : n === 'amount_no_decimals_with_comma_separator' ? parts(0, '.', ',') : n === 'amount_with_apostrophe_separator' ? parts(2, "'", '.') : n === 'amount_no_decimals_with_space_separator' ? parts(0, ' ', '.') : n === 'amount_with_space_separator' ? parts(2, ' ', ',') : parts(2, ',', '.');
        });
      }
      var d = Number.isInteger(m) ? 0 : 2;
      return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: d, maximumFractionDigits: d }).format(m);
    }
    function whole(minor) { return Math.sign(minor) * Math.round(Math.abs(minor) / 100) * 100; }
    // `tierAmount` (@commerce/money), the cart's own sum.
    function tierAmount(lines, tier) {
      var gross = 0, items = 0, i;
      for (i = 0; i < lines.length; i++) { gross += lines[i].quantity * lines[i].unitPricePaise; items += lines[i].quantity; }
      if (tier.method === 'percent') return Math.max(0, Math.min(gross, whole((gross * tier.value) / 10000)));
      if (tier.method === 'fixed') { var off = 0; for (i = 0; i < lines.length; i++) off += Math.min(tier.value, lines[i].unitPricePaise) * lines[i].quantity; return off; }
      var total = items === tier.quantity ? tier.value : whole((tier.value * items) / Math.max(1, tier.quantity));
      return Math.max(0, gross - total);
    }
    function tierPrice(tier, picks) {
      var lines = picks.map(function (v) { return { quantity: 1, unitPricePaise: v.pricePaise }; });
      var gross = lines.reduce(function (n, l) { return n + l.unitPricePaise; }, 0);
      var saved = Math.min(gross, tierAmount(lines, tier)), total = gross - saved;
      var same = picks.every(function (v) { return v.pricePaise === (picks[0] && picks[0].pricePaise); });
      return { gross: gross, saved: saved, total: total, each: same ? Math.round(total / Math.max(1, picks.length)) : null, percent: tier.method === 'percent' ? tier.value / 100 : Math.round((saved / Math.max(1, gross)) * 100) };
    }
    function itemPicks(count, page, chosen) {
      var picks = [];
      var taken = function (id) { return picks.filter(function (p) { return p.id === id; }).length; };
      var reserved = Object.keys(chosen).filter(function (i) { return Number(i) < count; }).map(function (i) { return [i, chosen[i]]; });
      var free = function (v) { return v.purchasable && (v.cap === null || taken(v.id) + reserved.filter(function (r) { return Number(r[0]) >= picks.length && r[1] === v.id; }).length < v.cap); };
      for (var i = 0; i < count; i++) {
        var own = product.variants.filter(function (v) { return v.id === chosen[i]; })[0];
        picks.push(own || (free(page) ? page : (product.variants.filter(free)[0] || page)));
      }
      return picks;
    }
    function withOption(from, optionId, valueId) {
      var opt = product.options.filter(function (o) { return o.id === optionId; })[0];
      var own = opt ? opt.values.map(function (v) { return v.id; }) : [];
      var keep = from.optionValueIds.filter(function (id) { return own.indexOf(id) === -1; });
      var score = function (v) { return keep.filter(function (id) { return v.optionValueIds.indexOf(id) !== -1; }).length; };
      var best = product.variants.filter(function (v) { return v.purchasable && v.optionValueIds.indexOf(valueId) !== -1; });
      best.sort(function (a, b) { return score(b) - score(a); });
      return best[0] || null;
    }
    function tierLine(label, each, saved) {
      var words = label ? label.split('{saved}').join(saved || '').trim() : saved && 'you save ' + saved;
      if (!saved) return words || each;
      if (!words) return each;
      return each ? each + ' \u00b7 ' + words.charAt(0).toLowerCase() + words.slice(1) : words.charAt(0).toUpperCase() + words.slice(1);
    }
    function was(t) { return '<s class="' + C.was + '"><span class="sr-only">Usual price<!-- --> </span>' + esc(t) + '</s>'; }
    var fromUrl = new URLSearchParams(location.search).get('variant');
    var state = { variantId: product.variants.some(function (v) { return v.id === fromUrl; }) ? fromUrl : null, quantity: deal.defaultQuantity, chosen: {}, gifts: {}, ticked: [] };
    var first = root.querySelector('[data-quantity-breaks] input[type=radio]');
    var group = first ? first.name : 'qb-' + deal.id;
    var pick = null;
    // `QuantityBreakCards` for the state: { html, pick } ('' and null where it draws nothing).
    function draw() {
      var pageId = state.variantId || product.firstVariantId;
      if (QB.nd.indexOf(pageId) >= 0) return { html: '', pick: null };
      var onPage = pageId ? product.variants.filter(function (v) { return v.id === pageId; })[0] : product.variants.filter(function (v) { return v.purchasable; })[0];
      var page = onPage && onPage.purchasable ? onPage : null;
      if (!page) return { html: '', pick: null };
      var pickable = look.showPicker && product.options.length > 0 && product.variants.length > 1;
      var chosen = pickable ? state.chosen : {};
      var from = pickable ? product.variants.filter(function (v) { return v.purchasable; }) : [page];
      var left = from.some(function (v) { return v.cap === null; }) ? null : from.reduce(function (n, v) { return n + (v.cap || 0); }, 0);
      var amounts = function (tier) { var picks = itemPicks(tier.quantity, page, chosen); return { picks: picks, p: tierPrice(tier, picks) }; };
      var views = deal.tiers.map(function (tier) {
        var a = amounts(tier), p = a.p, saves = p.saved > 0;
        var saved = look.savings === 'amount' ? money(p.saved) : p.percent + '%';
        var each = look.showEach && p.each !== null && !a.picks.some(fixed) ? money(p.each) + ' each' : null;
        return {
          quantity: tier.quantity,
          title: tier.name || (tier.quantity === 1 ? 'Single' : 'Pack of ' + tier.quantity),
          pill: saves ? 'Save ' + saved : null,
          line: tierLine(tier.label, each, saves ? money(p.saved) : null),
          price: cart(p.total, a.picks, p.gross), was: saves ? cart(p.gross, a.picks, p.gross) : null,
          badge: look.showBadge && tier.badge ? tier.badge : null,
          unavailable: left !== null && left < tier.quantity ? 'Only ' + left + ' left' : null
        };
      });
      var open = views.filter(function (v) { return !v.unavailable; });
      var below = open.filter(function (v) { return v.quantity < state.quantity; }).sort(function (a, b) { return b.quantity - a.quantity; });
      var shown = open.filter(function (v) { return v.quantity === state.quantity; })[0] || below[0] || open[0];
      if (!shown) return { html: '', pick: null };
      var tier = deal.tiers.filter(function (t) { return t.quantity === shown.quantity; })[0];
      var now = amounts(tier);
      var short = now.picks.filter(function (v) { return v.cap !== null && now.picks.filter(function (p) { return p.id === v.id; }).length > v.cap; })[0] || null;
      var gifts = x ? x.gifts : [];
      var giftOf = function (q) { return gifts.filter(function (g) { return g.quantity === q; })[0] || null; };
      var nextGift = x && x.showLocked ? gifts.filter(function (g) { return g.quantity > shown.quantity && g.variants.length > 0; }).sort(function (a, b) { return a.quantity - b.quantity; })[0] || null : null;
      var nextLine = nextGift && !giftOf(shown.quantity) ? 'Add ' + (nextGift.quantity - shown.quantity) + ' more and get ' + nextGift.title + ' free' : null;
      var addonsOpen = x && x.addons.length > 0 && shown.quantity >= (x.addonFrom === null ? 1 : x.addonFrom);
      var addons = addonsOpen ? x.addons.map(function (a) { return { a: a, ticked: state.ticked.indexOf(a.variantId) !== -1 }; }) : [];
      var ticked = addons.filter(function (a) { return a.ticked; });
      var h = '<fieldset class="m-0! flex w-full min-w-0 flex-col gap-3 border-0! p-0! text-left antialiased" style="' + esc(QB.style) + '" data-quantity-breaks="' + esc(deal.id) + '"' + (look.hideStepper ? ' data-hide-stepper="true"' : '') + '>';
      h += '<legend class="sr-only">' + esc(look.heading || deal.title) + '</legend>';
      if (look.heading) h += '<p aria-hidden="true" class="m-0! flex items-center gap-3 text-[0.75rem]! leading-normal! font-semibold tracking-[0.08em]! text-(--qb-ink)! uppercase before:h-px before:flex-1 before:bg-(--qb-line) after:h-px after:flex-1 after:bg-(--qb-line)">' + esc(look.heading) + '</p>';
      views.forEach(function (v) {
        var picked = v.quantity === shown.quantity, off = v.unavailable !== null;
        var g = giftOf(v.quantity);
        if (g && v.quantity !== shown.quantity && !(x && x.showLocked)) g = null;
        var tag = g && g.variants.length > 0 ? (x && x.giftTag) || 'Free gift' : null;
        h += '<div class="' + C.box + ' ' + (picked ? C.picked : C.idle) + ' ' + (off ? 'opacity-55' : '') + ' ' + C.focus + '"' + (picked ? ' data-picked="true"' : '') + '>';
        if (v.badge) h += '<span class="' + C.badge + '">' + esc(v.badge) + '</span>';
        if (tag) h += '<span class="' + C.badge + ' right-auto! left-3 uppercase">' + esc(tag) + '</span>';
        h += '<label class="' + C.row + ' ' + (off ? 'cursor-not-allowed' : 'cursor-pointer') + '"><input type="radio"' + (off ? ' disabled=""' : '') + ' class="absolute! m-0! size-px! opacity-0!" name="' + esc(group) + '"' + (picked ? ' checked=""' : '') + ' value="' + v.quantity + '"/>';
        h += '<span class="' + C.radio + '" aria-hidden="true"></span><span class="' + C.count + '" aria-hidden="true">\u00d7<!-- -->' + v.quantity + '</span>';
        h += '<span class="flex min-w-0 flex-1 flex-col gap-0.5"><span class="flex flex-wrap items-center gap-x-2 gap-y-1"><span class="' + C.title + '">' + esc(v.title) + '</span>' + (v.pill ? '<span class="' + C.pill + '">' + esc(v.pill) + '</span>' : '') + '</span>';
        if (off || v.line) h += '<span class="' + C.sub + '">' + esc(v.unavailable !== null ? v.unavailable : v.line) + '</span>';
        h += '</span><span class="flex shrink-0 flex-col items-end"><span class="' + C.price + '">' + esc(v.price) + '</span>' + (v.was ? was(v.was) : '') + '</span></label>';
        if (picked && pickable && v.quantity > 1) {
          var names = product.options.map(function (o) { return o.name.toLowerCase(); }).join(', ').replace(/, ([^,]*)$/, ' and $1');
          var many = product.options.length > 2;
          var sells = function (id) { return product.variants.some(function (pv) { return pv.purchasable && pv.optionValueIds.indexOf(id) !== -1; }); };
          h += '<div class="@container flex flex-col gap-2 px-4 pb-3.5 min-[22rem]:pl-12"><p class="m-0! ' + C.sub + '">' + esc('Pick ' + names + ' for each item') + '</p>';
          now.picks.forEach(function (pk, i) {
            h += '<div class="flex items-center gap-2 ' + (many ? '@max-sm:flex-wrap' : '') + '"><span class="w-5 shrink-0 tabular-nums ' + C.sub + '" aria-hidden="true">#<!-- -->' + (i + 1) + '</span>';
            product.options.forEach(function (o) {
              var sel = o.values.filter(function (val) { return pk.optionValueIds.indexOf(val.id) !== -1; })[0];
              h += '<select class="' + C.select + ' ' + (many ? 'nth-[2]:grow-[1.8] @max-sm:nth-[2]:basis-[calc(100%-1.75rem)] @max-sm:nth-[3]:ml-7!' : '') + '" aria-label="' + esc(o.name + ' for item ' + (i + 1)) + '">';
              o.values.forEach(function (val) {
                var ok = sells(val.id);
                h += '<option value="' + esc(val.id) + '"' + (ok ? '' : ' disabled=""') + (sel && sel.id === val.id ? ' selected=""' : '') + '>' + esc(ok ? val.value : val.value + ' (sold out)') + '</option>';
              });
              h += '</select>';
            });
            h += '</div>';
          });
          h += '</div>';
        }
        if (g) {
          var gt = g.count > 1 ? g.count + ' \u00d7 ' + g.title : g.title, worth = money(g.worthPaise), out = g.variants.length === 0;
          var gpicked = state.gifts[g.quantity] || (g.variants[0] ? g.variants[0].id : null);
          h += '<div class="mx-4! mb-3.5! flex flex-col gap-2 rounded-[0.5rem] bg-[color-mix(in_srgb,var(--qb-accent)_10%,var(--qb-bg))] p-2.5 min-[22rem]:ml-12!"><div class="flex items-center gap-3"><span class="grid size-9 shrink-0 place-items-center rounded-[0.375rem] bg-(--qb-accent) text-(--qb-accent-ink)">' + GIFT + '</span>';
          h += '<span class="flex min-w-0 flex-1 flex-col"><span class="text-[0.8125rem] leading-snug font-semibold">' + esc(gt) + '</span><span class="' + C.sub + '">' + esc(out ? 'Gift out of stock' : (x && x.giftLine) || 'Unlocks at ' + g.quantity + ' \u00b7 worth ' + worth) + '</span></span>';
          if (!out) h += '<span class="flex shrink-0 flex-col items-end"><span class="text-[0.8125rem] leading-snug font-bold text-(--qb-save) uppercase">Free</span>' + was(worth) + '</span>';
          h += '</div>';
          if (g.quantity === shown.quantity && g.variants.length > 1) {
            h += '<select class="' + C.select + '" aria-label="' + esc('Colour or size of the free ' + gt) + '">';
            g.variants.forEach(function (gv) { h += '<option value="' + esc(gv.id) + '"' + (gv.id === gpicked ? ' selected=""' : '') + '>' + esc(gv.title) + '</option>'; });
            h += '</select>';
          }
          h += '</div>';
        }
        if (picked && nextLine) h += '<p class="mx-4! mb-3.5! rounded-[0.5rem] border border-dashed border-(--qb-muted) px-3 py-2 min-[22rem]:ml-12! ' + C.sub + '">' + esc(nextLine) + '</p>';
        h += '</div>';
      });
      if (addons.length > 0) {
        var atag = x.addonTag || 'Add-on deal';
        h += '<fieldset class="m-0! flex flex-col gap-2 border-0! p-0!"><legend class="sr-only">Add-ons</legend>';
        addons.forEach(function (o) {
          var a = o.a;
          h += '<div class="' + C.box + ' border border-dashed border-(--qb-muted) ' + (o.ticked ? C.picked : '') + ' ' + C.focus + '"' + (o.ticked ? ' data-picked="true"' : '') + '>';
          h += '<span class="' + C.badge + ' right-auto! left-3 uppercase">' + esc(atag) + '</span>';
          h += '<label class="' + C.row + ' cursor-pointer"><input type="checkbox"' + (o.ticked ? ' checked=""' : '') + ' class="size-5! shrink-0 cursor-pointer accent-(--qb-accent)"/>';
          h += '<span class="flex min-w-0 flex-1 flex-col gap-0.5"><span class="text-[0.875rem] leading-snug font-semibold">' + esc(addons.length === 1 && x.addonTitle ? x.addonTitle : 'Add ' + a.title) + '</span>' + (x.addonLine ? '<span class="' + C.sub + '">' + esc(x.addonLine) + '</span>' : '') + '</span>';
          h += '<span class="flex shrink-0 flex-col items-end"><span class="text-[0.875rem] leading-snug font-bold tabular-nums">' + esc(money(a.dealPricePaise)) + '</span>' + (a.dealPricePaise < a.pricePaise ? was(money(a.pricePaise)) : '') + '</span></label></div>';
        });
        h += '</fieldset>';
      }
      var problem = short ? 'Only ' + (short.cap || 0) + ' left in ' + short.title + '. Pick another one.' : null;
      if (problem) h += '<p role="alert" class="m-0! text-[0.8125rem]! font-medium text-[color-mix(in_srgb,#dc2626_85%,var(--qb-ink))]!">' + esc(problem) + '</p>';
      h += '</fieldset>';
      // What the buy buttons add and say (`setBreakSelection`).
      var counts = {}, order = [];
      now.picks.forEach(function (v) { if (!counts[v.id]) { counts[v.id] = 0; order.push(v.id); } counts[v.id]++; });
      var addonPaise = ticked.reduce(function (n, o) { return n + o.a.dealPricePaise; }, 0);
      var shownGift = giftOf(shown.quantity);
      return {
        html: h,
        pick: {
          count: shown.quantity,
          total: ticked.length > 0 ? money(now.p.total + addonPaise) : shown.price,
          problem: problem,
          picks: now.picks.map(function (v) { return v.id; }),
          addons: addons.map(function (o) { return o.a.variantId; }),
          gift: shownGift ? shownGift.quantity : null,
          body: {
            dealId: deal.id,
            productId: product.id,
            lines: order.map(function (id) { return { variantId: id, quantity: counts[id] }; }),
            extras: x ? { giftVariantId: shownGift ? state.gifts[shownGift.quantity] || (shownGift.variants[0] ? shownGift.variants[0].id : null) : null, addonVariantIds: ticked.map(function (o) { return o.a.variantId; }) } : null
          }
        }
      };
    }
    function qty() { var f = field(); var n = f ? parseInt(f.value, 10) : 1; return n > 0 ? n : 1; }
    // `breakFor`: the pick stands while the stepper is hidden or shows the tier's count.
    function active() { return Boolean(pick) && (look.hideStepper || pick.count === qty()); }
    // The Add button says the pick ("Add 2 to cart · ₹4,498"), off while it cannot be bought.
    function buttons() {
      var add = root.querySelector('.buy-buttons__submit'), now = root.querySelector('.buy-buttons__buy-now');
      var label = add && add.querySelector('.btn__label');
      if (label) {
        if (label.qbWas === undefined) label.qbWas = label.textContent;
        label.textContent = active() ? 'Add ' + pick.count + ' to cart \u00b7 ' + pick.total : label.qbWas;
      }
      var bad = Boolean(active() && pick.problem);
      [add, now].forEach(function (b) {
        if (!b) return;
        if (b.qbWas === undefined) b.qbWas = b.disabled;
        b.disabled = bad || b.qbWas;
      });
    }
    function redraw(focus) {
      var out = draw(), had = pick;
      pick = out.pick;
      q('[data-slot="buy-buttons"]').forEach(function (slot) {
        var el = slot.querySelector('[data-quantity-breaks]');
        if (el) { if (out.html) el.outerHTML = out.html; else el.remove(); }
        else if (out.html) slot.insertAdjacentHTML('afterbegin', out.html);
      });
      // A shown stepper follows the picked tier (`useBreakPick`).
      if (pick && !look.hideStepper && (!had || had.count !== pick.count)) { var f = field(); if (f) { f.value = '1'; step(f, pick.count - 1); } }
      buttons();
      if (focus) { var t = focus(); if (t && t.focus) t.focus(); }
    }
    function cardOf(el) { var fs = el.closest('[data-quantity-breaks]'); return fs ? Array.prototype.slice.call(fs.children).filter(function (c) { return c.contains(el); })[0] : null; }
    function change(t) {
      var fs = t.closest('[data-quantity-breaks]');
      if (!fs) return false;
      var focus = null;
      if (t.type === 'radio') {
        state.quantity = Number(t.value);
        focus = function () { return root.querySelector('[data-quantity-breaks] input[type=radio][value="' + t.value + '"]'); };
      } else if (t.type === 'checkbox') {
        var boxes = Array.prototype.slice.call(fs.querySelectorAll('input[type=checkbox]')), i = boxes.indexOf(t), id = pick && pick.addons[i];
        if (!id) return true;
        var at = state.ticked.indexOf(id);
        if (at === -1) state.ticked.push(id); else state.ticked.splice(at, 1);
        focus = function () { return root.querySelectorAll('[data-quantity-breaks] input[type=checkbox]')[i]; };
      } else if (t.tagName === 'SELECT') {
        var label = t.getAttribute('aria-label') || '';
        var item = /for item (\d+)$/.exec(label);
        if (item && pick) {
          var n = Number(item[1]) - 1, from = product.variants.filter(function (v) { return v.id === pick.picks[n]; })[0];
          var opt = product.options.filter(function (o) { return o.values.some(function (v) { return v.id === t.value; }); })[0];
          var next = from && opt ? withOption(from, opt.id, t.value) : null;
          if (next) state.chosen[n] = next.id;
        } else {
          var card = cardOf(t), radio = card && card.querySelector('input[type=radio]');
          if (radio) state.gifts[Number(radio.value)] = t.value;
        }
        focus = function () { return Array.prototype.slice.call(root.querySelectorAll('[data-quantity-breaks] select')).filter(function (s) { return s.getAttribute('aria-label') === label; })[0]; };
      } else return true;
      redraw(focus);
      return true;
    }
    redraw(null);
    return {
      active: active,
      buttons: buttons,
      change: change,
      variant: function (id) { state.variantId = id; redraw(null); },
      redraw: function () { redraw(null); },
      add: function () { return post('/theme-actions/break-add', pick.body).then(function (r) { return r.json(); }); },
      buy: function (pay) { return post('/theme-actions/break-buy-now', pay ? Object.assign({}, pick.body, { pay: pay }) : pick.body).then(function (r) { return r.json(); }); }
    };
  })(D.qb || null);
"#;

#[cfg(test)]
#[path = "product_breaks_tests.rs"]
mod tests;
