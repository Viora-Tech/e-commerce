//! The EMI & offers widget under the plain buy box's price: the Rust side of
//! `apps/storefront/src/lib/plain-html/main-product/emi.ts` and `emi-draw.ts`.
//!
//! - `load`: `storeEmiOffers` (`parseEmiWidgetSettings`, `emiOffersConfig`), `emiConfigWhere`
//!   (product page) and `plainEmiOf` for a store with the app installed. Snapmint and Razorpay
//!   read their plans over the network (`main-product:emi-network`), Velocity on Sandbox keys
//!   shows to staff only (`main-product:emi-staff`), and the app's Offers card is Next's
//!   (`main-product:emi-offers`: Rust hands back whenever one of its switches is on).
//! - `cards`: `emCards` for a variant's price; `json`: the island's data in Next's key order.
//!
//! Settings Rust is unsure Zod would read the same way hand back with
//! `main-product:rust-emi-settings`.

use super::html::{esc, icon, js_trim};
use super::load::{emi_method_on, Payments};
use crate::liquid::filters::shopify_money::{currency_style, format_money};
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::{Map, Value as Json};
use uuid::Uuid;

pub const APP_ID: &str = "emi-pay-later";
const EMBED: &str = "emi-pay-later/Offers";
const PROVIDERS: [&str; 4] = ["razorpay", "snapmint", "velocity", "cashfree"];

#[derive(Clone, Debug, PartialEq)]
pub struct Provider {
    /// `cashfree` or `velocity`.
    pub id: &'static str,
    pub parts: Option<i64>,
    pub min: Option<i64>,
    pub max: Option<i64>,
    pub fee: bool,
}

/// `PlainEmi`.
#[derive(Clone, Debug, PartialEq)]
pub struct Emi {
    pub title: String,
    pub min: i64,
    pub providers: Vec<Provider>,
    pub offers_text: Option<String>,
    pub secured_by: bool,
    pub show_down_payment: bool,
    pub later_at_payment: bool,
}

/// The parts of `EmiWidgetSettings` the widget reads, after Zod's defaults.
#[derive(Debug, PartialEq)]
struct Settings {
    enabled: bool,
    providers: Vec<&'static str>,
    min_price: i64,
    cardless: bool,
    pay_later: bool,
    show_down_payment: bool,
    product_page: bool,
    offers_line: bool,
    secured_by: bool,
    offers_text: String,
    deals_on: bool,
}

type Unsure = &'static str;
const UNSURE: Unsure = "main-product:rust-emi-settings";

fn int_in(v: &Json, lo: f64, hi: f64) -> Option<i64> {
    let n = v.as_f64()?;
    (n.fract() == 0.0 && n >= lo && n <= hi).then_some(n as i64)
}

/// A boolean field: absent → the default; anything but a boolean → unsure.
fn flag(o: &Map<String, Json>, k: &str, default: bool) -> Result<bool, Unsure> {
    match o.get(k) {
        None => Ok(default),
        Some(Json::Bool(b)) => Ok(*b),
        _ => Err(UNSURE),
    }
}

fn object<'a>(o: &'a Map<String, Json>, k: &str) -> Result<Option<&'a Map<String, Json>>, Unsure> {
    match o.get(k) {
        None => Ok(None),
        Some(Json::Object(m)) => Ok(Some(m)),
        _ => Err(UNSURE),
    }
}

fn price(o: &Map<String, Json>, k: &str, default: i64) -> Result<i64, Unsure> {
    match o.get(k) {
        None => Ok(default),
        Some(v) => int_in(v, 0.0, 100_000_000.0).ok_or(UNSURE),
    }
}

fn text_max(v: &Json, max: usize) -> Result<String, Unsure> {
    let s = v.as_str().ok_or(UNSURE)?;
    let t = js_trim(s);
    if t.encode_utf16().count() > max {
        return Err(UNSURE);
    }
    Ok(t.to_string())
}

/// `parseEmiWidgetSettings`: Zod's defaults for what is missing; anything Zod might refuse (and
/// then read every default instead) is unsure.
fn settings(raw: Option<&Json>) -> Result<Settings, Unsure> {
    let empty = Map::new();
    let o = match raw {
        None | Some(Json::Null) => &empty,
        Some(Json::Object(o)) => o,
        _ => return Err(UNSURE),
    };
    // `migrated`: a config from before the provider list names one gateway.
    let providers: Vec<&'static str> = match o.get("providers") {
        Some(Json::Array(list)) if list.len() <= 8 => {
            let mut named = vec![];
            for v in list {
                let id = v.as_str().and_then(|s| PROVIDERS.iter().find(|p| **p == s)).ok_or(UNSURE)?;
                named.push(*id);
            }
            PROVIDERS.iter().copied().filter(|p| named.contains(p)).collect()
        }
        Some(_) => return Err(UNSURE),
        None => match o.get("gateway") {
            Some(Json::String(g)) if g == "razorpay" || g == "cashfree" => vec![if g == "razorpay" { "razorpay" } else { "cashfree" }],
            _ => vec!["razorpay"],
        },
    };
    let rz = object(o, "razorpay")?.unwrap_or(&empty);
    for k in ["credit", "debit"] {
        flag(rz, k, true)?;
    }
    price(rz, "minOrderPaise", 300_000)?;
    match rz.get("noCostMonths") {
        None => {}
        Some(Json::Array(a)) if a.len() <= 8 && a.iter().all(|m| int_in(m, 3.0, 12.0).is_some_and(|n| [3, 6, 9, 12].contains(&n))) => {}
        _ => return Err(UNSURE),
    }
    let sm = object(o, "snapmint")?.unwrap_or(&empty);
    price(sm, "minOrderPaise", 150_000)?;
    let pl = object(o, "placements")?.unwrap_or(&empty);
    for (k, d) in [("cart", true), ("checkout", true), ("tiles", false)] {
        flag(pl, k, d)?;
    }
    let deals = object(o, "offers")?.unwrap_or(&empty);
    match deals.get("bankOffers") {
        None => {}
        Some(Json::Array(a)) if a.len() <= 8 => {
            for b in a {
                let b = b.as_object().ok_or(UNSURE)?;
                text_max(b.get("title").ok_or(UNSURE)?, 80)?;
                if let Some(d) = b.get("detail") {
                    text_max(d, 120)?;
                }
            }
        }
        _ => return Err(UNSURE),
    }
    match deals.get("codeIds") {
        None => {}
        Some(Json::Array(a)) if a.len() <= 20 && a.iter().all(|v| v.as_str().is_some_and(|s| Uuid::parse_str(s).is_ok() && s.len() == 36)) => {}
        _ => return Err(UNSURE),
    }
    let deals_on = flag(deals, "payment", false)? | flag(deals, "discounts", false)? | flag(deals, "freeShipping", false)?;
    Ok(Settings {
        enabled: flag(o, "enabled", true)?,
        providers,
        min_price: price(o, "minPricePaise", 100_000)?,
        cardless: flag(rz, "cardless", true)?,
        pay_later: flag(rz, "payLater", false)?,
        show_down_payment: flag(sm, "showDownPayment", true)?,
        product_page: flag(pl, "productPage", true)?,
        offers_line: flag(pl, "offersLine", false)?,
        secured_by: flag(pl, "securedBy", true)?,
        offers_text: match o.get("offersText") {
            None => String::new(),
            Some(v) => text_max(v, 120)?,
        },
        deals_on,
    })
}

/// `isSnapmintMerchantId`.
fn snapmint_id(v: &str) -> bool {
    !v.is_empty() && v.len() <= 40 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn field<'a>(p: &'a Payments, provider: &str, k: &str) -> Option<&'a str> {
    p.providers.get(provider).and_then(|o| o.get(k)).and_then(Json::as_str)
}

/// `emiProviderStatus(id) === 'ready'`.
fn ready(id: &str, p: &Payments) -> bool {
    if !p.enabled.iter().any(|e| e == id) {
        return false;
    }
    match id {
        "snapmint" => field(p, "snapmint", "merchantId").is_some_and(|m| snapmint_id(js_trim(m))),
        "velocity" => field(p, "velocity", "merchantId").is_some_and(|m| !js_trim(m).is_empty()),
        _ => emi_method_on(p),
    }
}

/// `rupeesFieldPaise`.
fn rupees_field(raw: Option<&str>) -> Option<i64> {
    let text: String = raw.unwrap_or("").chars().filter(|c| !matches!(c, ',' | '₹') && !c.is_whitespace()).collect();
    if text.is_empty() || text.len() > 9 || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let rupees: i64 = text.parse().ok()?;
    (rupees > 0).then_some(rupees * 100)
}

/// `templateEmiHint` of the theme's product template.
async fn template_hint(tx: &Tx<'_>, theme: Uuid) -> Result<bool, AnyErr> {
    let rows = tx.query("select sections from theme_template where theme_id = $1 and template = 'product' and suffix = '' limit 1", &[&theme]).await?;
    let sections: Option<Json> = rows.first().and_then(|r| r.get(0));
    Ok(sections.as_ref().and_then(|s| s.get("content")).and_then(Json::as_array).is_some_and(|c| {
        c.iter().any(|s| s.get("type").and_then(Json::as_str) == Some("MainProduct") && s.pointer("/props/showEmiHint") == Some(&Json::Bool(true)))
    }))
}

/// `emiPlacement(theme).underPrice`, with a theme from before the embed carried over
/// (`withCarriedEmi`: the product template's old `showEmiHint`).
pub async fn under_price(tx: &Tx<'_>, theme: Uuid, theme_settings: &Json) -> Result<bool, AnyErr> {
    match theme_settings.get("appEmbeds").and_then(|e| e.get(EMBED)) {
        Some(state) => Ok(state.get("enabled") == Some(&Json::Bool(true)) && state.pointer("/settings/underPrice") != Some(&Json::Bool(false))),
        None => template_hint(tx, theme).await,
    }
}

/// The widget's data for a store with the app installed and the embed showing it under the
/// price: None where it shows nothing, or why Rust hands back.
pub(super) async fn load(tx: &Tx<'_>, title: &str, payments: &Payments) -> Result<Result<Option<Emi>, &'static str>, AnyErr> {
    let rows = tx.query("select apps from store limit 1", &[]).await?;
    let apps: Option<Json> = rows.first().and_then(|r| r.get(0));
    let raw = apps.as_ref().and_then(|a| a.get("settings")).and_then(|s| s.get(APP_ID));
    let s = match settings(raw) {
        Ok(s) => s,
        Err(why) => return Ok(Err(why)),
    };
    // `emiReadiness` / `emiOffersConfig`, then `emiConfigWhere(…, 'productPage')`.
    if !s.enabled || !s.product_page {
        return Ok(Ok(None));
    }
    let on: Vec<&str> = s.providers.iter().copied().filter(|id| ready(id, payments)).collect();
    if on.is_empty() {
        return Ok(Ok(None));
    }
    let mut providers = vec![];
    for id in on {
        match id {
            "snapmint" | "razorpay" => return Ok(Err("main-product:emi-network")),
            "velocity" => {
                if field(payments, "velocity", "mode") != Some("live") {
                    return Ok(Err("main-product:emi-staff"));
                }
                let kind = field(payments, "velocity", "emiType").unwrap_or("");
                let parts = kind.strip_prefix("pay_in_").filter(|d| d.len() == 1).and_then(|d| d.parse::<i64>().ok()).filter(|n| [3, 4, 6].contains(n)).unwrap_or(3);
                providers.push(Provider {
                    id: "velocity",
                    parts: Some(parts),
                    min: rupees_field(field(payments, "velocity", "minOrderRupees")),
                    max: rupees_field(field(payments, "velocity", "maxOrderRupees")),
                    fee: payments.fees.iter().any(|(k, v)| k == "velocity" && *v > 0.0),
                });
            }
            _ => providers.push(Provider { id: "cashfree", parts: None, min: None, max: None, fee: false }),
        }
    }
    if s.deals_on {
        return Ok(Err("main-product:emi-offers"));
    }
    let text = js_trim(&s.offers_text).to_string();
    Ok(Ok(Some(Emi {
        title: title.to_string(),
        min: s.min_price,
        providers,
        offers_text: (s.offers_line && !text.is_empty()).then_some(text),
        secured_by: s.secured_by,
        show_down_payment: s.show_down_payment,
        later_at_payment: s.cardless || s.pay_later,
    })))
}

// ---- Drawing (`emCards`) ----

struct Plan {
    months: i64,
    monthly: i64,
    no_cost: Option<bool>,
}

struct Offer {
    id: &'static str,
    monthly: i64,
    plans: Vec<Plan>,
}

/// `formatRupees`: whole rupees.
fn rupees(paise: i64) -> String {
    let whole = ((paise as f64 / 100.0 + 0.5).floor() * 100.0) as i64;
    format_money(whole as f64, currency_style("INR").expect("INR"))
}

fn ceil_div(a: i64, b: i64) -> i64 {
    (a + b - 1).div_euclid(b)
}

fn plan_for(price: i64, p: &Provider) -> Option<Offer> {
    if p.min.is_some_and(|m| m > 0 && price < m) {
        return None;
    }
    if p.id == "velocity" {
        if p.max.is_some_and(|m| price > m) {
            return None;
        }
        let parts = p.parts.unwrap_or(3);
        let part = ceil_div(price, parts * 100) * 100;
        return Some(Offer { id: "velocity", monthly: part, plans: vec![Plan { months: parts, monthly: part, no_cost: Some(!p.fee) }] });
    }
    let plans: Vec<Plan> = [3, 6, 9, 12].iter().map(|&m| Plan { months: m, monthly: ceil_div(price, m), no_cost: None }).collect();
    let low = plans.iter().map(|x| x.monthly).min().unwrap_or(0);
    Some(Offer { id: p.id, monthly: low, plans })
}

fn lead(list: &[&Offer]) -> (i64, Option<i64>, bool) {
    let monthly = list.iter().map(|p| p.monthly).min().unwrap_or(0);
    let plan = list.iter().flat_map(|p| p.plans.iter()).find(|x| x.monthly == monthly);
    (monthly, plan.map(|p| p.months), plan.is_some_and(|p| p.no_cost == Some(true)))
}

fn logo(src: &str, size: &str) -> String {
    format!("<span class=\"emi-logo emi-logo--{size}\" aria-hidden=\"true\"><img src=\"{}\" alt=\"\" loading=\"lazy\" decoding=\"async\"/></span>", esc(src))
}

fn mark(text: &str, tag: Option<&str>) -> String {
    let size = if text.chars().count() > 2 { 34 } else { 42 };
    let mut h = String::from("<svg class=\"emi-mark\" viewBox=\"0 0 100 80\" aria-hidden=\"true\" focusable=\"false\"><defs><linearGradient id=\"wc-emi-face\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop class=\"emi-mark__light\"></stop><stop class=\"emi-mark__mid\" offset=\"1\"></stop></linearGradient></defs>");
    h += "<ellipse class=\"emi-mark__base\" cx=\"50\" cy=\"68\" rx=\"44\" ry=\"10\"></ellipse><ellipse class=\"emi-mark__rim\" cx=\"50\" cy=\"63\" rx=\"44\" ry=\"10\"></ellipse><ellipse class=\"emi-mark__top\" cx=\"50\" cy=\"62\" rx=\"36\" ry=\"7\"></ellipse>";
    h += "<g class=\"emi-mark__text\" text-anchor=\"middle\" transform=\"rotate(-6 50 40)\">";
    for d in [4, 3, 2, 1] {
        h += &format!("<text class=\"emi-mark__depth\" x=\"{}\" y=\"{}\" font-size=\"{size}\">{}</text>", 50 + d, 48 + d, esc(text));
    }
    h += &format!("<text x=\"50\" y=\"48\" font-size=\"{size}\" fill=\"url(#wc-emi-face)\" stroke=\"#ffffff\" stroke-width=\"0.8\">{}</text></g>", esc(text));
    if let Some(tag) = tag {
        h += &format!("<g class=\"emi-mark__text\" text-anchor=\"middle\" transform=\"rotate(-6 68 62)\"><rect class=\"emi-mark__tag\" x=\"48\" y=\"53\" width=\"40\" height=\"18\" rx=\"5\"></rect><text class=\"emi-mark__tag-text\" x=\"68\" y=\"66.5\" font-size=\"12.5\">{}</text></g>", esc(tag));
    }
    h + "</svg>"
}

/// `emCards`: a variant's widget, '' below the minimum price or with no plan.
pub fn cards(e: &Emi, price: i64) -> String {
    if price <= 0 || price < e.min {
        return String::new();
    }
    let offers: Vec<Offer> = e.providers.iter().filter_map(|p| plan_for(price, p)).collect();
    if offers.is_empty() {
        return String::new();
    }
    let card: Vec<&Offer> = offers.iter().filter(|o| o.id != "velocity" && o.id != "snapmint").collect();
    let card = (!card.is_empty()).then(|| {
        let (monthly, months, zero) = lead(&card);
        let no_cost = card.iter().any(|p| p.plans.iter().any(|x| x.no_cost == Some(true)));
        (monthly, months, zero, no_cost)
    });
    let parts = offers.iter().find(|o| o.id == "velocity").map(|v| lead(&[v]));
    let (lead_monthly, lead_months, lead_zero) = match (parts, card) {
        (Some(p), _) => p,
        (None, Some((m, n, z, _))) => (m, n, z),
        (None, None) => return String::new(),
    };
    let parts_text = parts.and_then(|(m, n, z)| {
        n.map(|n| {
            (
                format!("Pay in {n} of {} with Velocity. View plans", rupees(m)),
                format!("Pay in {n} of"),
                ["with Velocity", if z { "No cost" } else { "" }].iter().filter(|x| !x.is_empty()).copied().collect::<Vec<_>>().join(" \u{b7} "),
            )
        })
    });
    let kind = if card.is_some_and(|c| c.3) { "No Cost EMI" } else { "EMI on cards" };
    let tab = if parts_text.is_some() {
        "Pay later"
    } else if card.is_some_and(|c| c.2) {
        "No Cost EMI"
    } else {
        "Easy EMI"
    };
    let label = match &parts_text {
        Some(t) => t.0.clone(),
        None => format!("{kind}, from {} a month. View plans", rupees(lead_monthly)),
    };
    let mut h = format!("<div class=\"emi-offers emi-offers--cards\" data-emi-amount=\"{price}\"><div class=\"emi-widget\">");
    h += &format!(
        "<button type=\"button\" class=\"emi-banner\" aria-haspopup=\"dialog\" aria-label=\"{}\" data-emi-open=\"{}\">",
        esc(&label),
        if parts.is_some() { "parts" } else { "card" }
    );
    h += &format!("<span class=\"emi-banner__tab\">{}</span>", esc(tab));
    h += &match (parts, lead_zero) {
        (Some((_, Some(n), _)), _) => mark(&format!("{n}x"), None),
        (_, true) => mark("0%", Some("EMI")),
        _ => mark("EMI", None),
    };
    h += &format!("<span class=\"emi-banner__text\"><span class=\"emi-banner__from\">{}</span>", esc(parts_text.as_ref().map_or("From", |t| t.1.as_str())));
    h += &format!("<span class=\"emi-banner__amount\"><strong>{}{}</strong> ", esc(&rupees(lead_monthly)), if parts_text.is_some() { "" } else { "/month" });
    if let (Some(m), None) = (lead_months.filter(|m| *m != 0), &parts_text) {
        h += &format!("<span class=\"emi-banner__months\">({m} months)</span>");
    }
    h += "</span><span class=\"emi-banner__sub\">";
    h += &match &parts_text {
        Some(t) => logo("/emi-logos/velocity-mark.svg", "xs") + &format!("<span>{}</span>", esc(&t.2)),
        None => logo("/emi-logos/cashfree-mark.png", "xs") + "<span>Credit and debit cards</span>",
    };
    h += &format!(
        "</span></span><span class=\"emi-banner__cta\"><span>{}</span>{}</span></button>",
        if parts_text.is_some() { "Buy with Velocity" } else { "View EMI plans" },
        icon("arrow-right", 16)
    );
    if let (Some(_), Some(c)) = (parts, card) {
        let m = rupees(c.0);
        h += &format!(
            "<button type=\"button\" class=\"emi-card-line\" aria-haspopup=\"dialog\" aria-label=\"{}\" data-emi-open=\"card\">",
            esc(&format!("Card EMI from {m} a month. View plans"))
        );
        h += &format!("<span class=\"emi-card-line__body\"><span class=\"emi-card-line__text\">Card EMI from <strong>{}/month</strong></span>", esc(&m));
        if c.3 {
            h += "<span class=\"emi-badge emi-badge--good\">No cost</span>";
        }
        h += "</span><span class=\"emi-card-line__key\">View plans</span></button>";
    }
    if let Some(t) = &e.offers_text {
        h += &format!("<p class=\"emi-offers-line\"><span class=\"emi-offers-line__icon\" aria-hidden=\"true\">%</span><span>{}</span></p>", esc(t));
    }
    h += "</div><dialog class=\"emi-sheet\" aria-label=\"EMI options\"><div class=\"emi-sheet__panel\"><div class=\"emi-sheet__head\"><div class=\"emi-sheet__titles\"><h2 class=\"emi-sheet__title\">EMI options</h2>";
    let subtitle = if e.title.is_empty() { rupees(price) } else { format!("{} \u{b7} {}", e.title, rupees(price)) };
    h += &format!("<p class=\"emi-sheet__subtitle\">{}</p></div>", esc(&subtitle));
    h += &format!("<button type=\"button\" class=\"emi-sheet__close\" aria-label=\"Close\" data-emi-close>{}</button></div></div></dialog></div>", icon("close", 18));
    h
}

fn js(v: &str) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into())
}

fn num(v: Option<i64>) -> String {
    v.map_or("null".into(), |n| n.to_string())
}

/// `emiDataScript`: the island's data, keys in Next's order.
pub fn data_script(e: &Emi) -> String {
    let p: Vec<String> = e
        .providers
        .iter()
        .map(|p| format!("{{\"id\":{},\"parts\":{},\"min\":{},\"max\":{},\"fee\":{}}}", js(p.id), num(p.parts), num(p.min), num(p.max), p.fee))
        .collect();
    let json = format!(
        "{{\"t\":{},\"min\":{},\"p\":[{}],\"d\":{{\"offersText\":{},\"securedBy\":{},\"showDownPayment\":{},\"laterAtPayment\":{}}}}}",
        js(&e.title),
        e.min,
        p.join(","),
        e.offers_text.as_deref().map_or("null".into(), js),
        e.secured_by,
        e.show_down_payment,
        e.later_at_payment
    );
    format!("<script type=\"application/json\" data-emi-data>{}</script>", json.replace('<', "\\u003c"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn settings_defaults_and_doubts() {
        let s = settings(None).unwrap();
        assert_eq!((s.enabled, s.providers.clone(), s.min_price, s.product_page), (true, vec!["razorpay"], 100_000, true));
        let s = settings(Some(&json!({"providers": ["cashfree", "velocity"], "offersText": "  Hi  "}))).unwrap();
        assert_eq!(s.providers, vec!["velocity", "cashfree"]);
        assert_eq!(s.offers_text, "Hi");
        assert_eq!(settings(Some(&json!({"gateway": "cashfree"}))).unwrap().providers, vec!["cashfree"]);
        assert!(settings(Some(&json!({"enabled": "yes"}))).is_err());
        assert!(settings(Some(&json!({"providers": ["paytm"]}))).is_err());
    }

    #[test]
    fn rupees_and_plans() {
        assert_eq!(rupees(399_950), "₹4,000");
        assert_eq!(rupees(133_300), "₹1,333");
        assert_eq!(rupees_field(Some("₹ 1,500")), Some(150_000));
        let v = Provider { id: "velocity", parts: Some(3), min: None, max: None, fee: false };
        assert_eq!(plan_for(1_000_000, &v).unwrap().monthly, 333_400);
        let c = Provider { id: "cashfree", parts: None, min: None, max: None, fee: false };
        assert_eq!(plan_for(1_000_000, &c).unwrap().monthly, 83_334);
    }
}
