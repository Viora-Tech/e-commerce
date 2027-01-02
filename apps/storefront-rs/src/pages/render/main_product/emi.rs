//! The EMI & offers widget under the plain buy box's price: the Rust side of
//! `apps/storefront/src/lib/plain-html/main-product/emi.ts` and `emi-draw.ts`.
//!
//! - `load`: `storeEmiOffers` (`parseEmiWidgetSettings`, `emiOffersConfig`), `emiConfigWhere`
//!   (product page) and `plainEmiOf` for a store with the app installed. Snapmint's plans and
//!   Razorpay's banks are read as Next reads them (`emi_plans.rs`); Razorpay without its banks
//!   is estimated and the sheet shows Razorpay's own widget (`w`, the island loads it), Velocity
//!   on Sandbox keys shows to staff only (`main-product:emi-staff`). The app's Offers card and tab read their
//!   data in `deals.rs` (`productEmiDeals`).
//! - `cards`: `emCards` for a variant's price (with `emDeals`' Offers line); `data_script`: the
//!   island's data in Next's key order.
//!
//! Settings Rust is unsure Zod would read the same way hand back with
//! `main-product:rust-emi-settings`.

use super::deals::{DealDiscount, DealSettings, Deals};
use super::html::{esc, icon, js_trim};
use super::load::{emi_method_on, Payments};
use super::emi_plans::{self, RazorpayBank, SnapmintTerms};
use crate::liquid::filters::shopify_money::{currency_style, format_money, js_round};
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::{Map, Value as Json};
use uuid::Uuid;

pub const APP_ID: &str = "emi-pay-later";
const EMBED: &str = "emi-pay-later/Offers";
const PROVIDERS: [&str; 4] = ["razorpay", "snapmint", "velocity", "cashfree"];

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Provider {
    /// `cashfree`, `velocity`, `snapmint` or `razorpay`.
    pub id: &'static str,
    pub parts: Option<i64>,
    pub min: Option<i64>,
    pub max: Option<i64>,
    pub fee: bool,
    /// Snapmint: the merchant's plans; None when they could not be read (an estimate).
    pub terms: Option<Vec<SnapmintTerms>>,
    /// Razorpay: the public key id and the merchant's banks.
    pub key: Option<String>,
    pub banks: Option<Vec<RazorpayBank>>,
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
    /// Razorpay tenures shown as No Cost EMI, and the card kinds shoppers can use.
    pub no_cost_months: Vec<i64>,
    pub credit: bool,
    pub debit: bool,
    /// Razorpay's affordability script when Razorpay's banks could not be read (`w`).
    pub widget_src: Option<String>,
    /// The app's Offers card and tab (`productEmiDeals`); None when nothing shows.
    pub deals: Option<Deals>,
}

/// `razorpay-affordability.ts`'s script; `RAZORPAY_WIDGET_SRC` points tests at a local fake.
fn widget_src() -> String {
    std::env::var("RAZORPAY_WIDGET_SRC").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| "https://cdn.razorpay.com/widgets/affordability/affordability.js".into())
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
    cart: bool,
    offers_line: bool,
    secured_by: bool,
    offers_text: String,
    deals: DealSettings,
    rz_min: i64,
    no_cost_months: Vec<i64>,
    credit: bool,
    debit: bool,
    sm_min: i64,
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
    let credit = flag(rz, "credit", true)?;
    let debit = flag(rz, "debit", true)?;
    let rz_min = price(rz, "minOrderPaise", 300_000)?;
    // `noCostList`: the listed tenures, each once, in [3, 6, 9, 12] order.
    let no_cost_months: Vec<i64> = match rz.get("noCostMonths") {
        None => vec![],
        Some(Json::Array(a)) if a.len() <= 8 && a.iter().all(|m| int_in(m, 3.0, 12.0).is_some_and(|n| [3, 6, 9, 12].contains(&n))) => {
            let given: Vec<i64> = a.iter().filter_map(|m| int_in(m, 3.0, 12.0)).collect();
            [3, 6, 9, 12].into_iter().filter(|m| given.contains(m)).collect()
        }
        _ => return Err(UNSURE),
    };
    let sm = object(o, "snapmint")?.unwrap_or(&empty);
    let sm_min = price(sm, "minOrderPaise", 150_000)?;
    let pl = object(o, "placements")?.unwrap_or(&empty);
    for (k, d) in [("checkout", true), ("tiles", false)] {
        flag(pl, k, d)?;
    }
    let deals = object(o, "offers")?.unwrap_or(&empty);
    let mut bank_offers = vec![];
    match deals.get("bankOffers") {
        None => {}
        Some(Json::Array(a)) if a.len() <= 8 => {
            for b in a {
                let b = b.as_object().ok_or(UNSURE)?;
                let title = text_max(b.get("title").ok_or(UNSURE)?, 80)?;
                let detail = match b.get("detail") {
                    Some(d) => text_max(d, 120)?,
                    None => String::new(),
                };
                // Rows with no title are dropped (the schema's transform).
                if !title.is_empty() {
                    bank_offers.push((title, detail));
                }
            }
        }
        _ => return Err(UNSURE),
    }
    let mut code_ids: Vec<String> = vec![];
    match deals.get("codeIds") {
        None => {}
        Some(Json::Array(a)) if a.len() <= 20 && a.iter().all(|v| v.as_str().is_some_and(|s| Uuid::parse_str(s).is_ok() && s.len() == 36)) => {
            for v in a.iter().filter_map(Json::as_str) {
                if !code_ids.iter().any(|c| c == v) {
                    code_ids.push(v.to_string());
                }
            }
        }
        _ => return Err(UNSURE),
    }
    let deals = DealSettings {
        payment: flag(deals, "payment", false)?,
        bank_offers,
        discounts: flag(deals, "discounts", false)?,
        code_ids,
        free_shipping: flag(deals, "freeShipping", false)?,
    };
    Ok(Settings {
        enabled: flag(o, "enabled", true)?,
        providers,
        min_price: price(o, "minPricePaise", 100_000)?,
        cardless: flag(rz, "cardless", true)?,
        pay_later: flag(rz, "payLater", false)?,
        show_down_payment: flag(sm, "showDownPayment", true)?,
        product_page: flag(pl, "productPage", true)?,
        cart: flag(pl, "cart", true)?,
        offers_line: flag(pl, "offersLine", false)?,
        secured_by: flag(pl, "securedBy", true)?,
        offers_text: match o.get("offersText") {
            None => String::new(),
            Some(v) => text_max(v, 120)?,
        },
        deals,
        rz_min,
        no_cost_months,
        credit,
        debit,
        sm_min,
    })
}

use emi_plans::snapmint_id;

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
/// The widget's data for one product (`product`, its id; `upi`, the store's UPI discount).
pub(super) async fn load(
    tx: &Tx<'_>,
    title: &str,
    payments: &Payments,
    product: Uuid,
    installed: &[String],
    upi: Option<(&str, f64)>,
) -> Result<Result<Option<Emi>, &'static str>, AnyErr> {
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
    // `withEmiPlans`: Snapmint's plans and Razorpay's banks, read side by side (each cached).
    let merchant = field(payments, "snapmint", "merchantId").map(js_trim).filter(|_| on.contains(&"snapmint"));
    let key = field(payments, "razorpay", "keyId").filter(|k| k.starts_with("rzp_") && s.providers.contains(&"razorpay"));
    let (terms, banks) = tokio::join!(
        async {
            match merchant {
                Some(m) => emi_plans::snapmint_terms(m).await,
                None => None,
            }
        },
        async {
            if on.contains(&"razorpay") {
                emi_plans::razorpay_banks(key).await
            } else {
                None
            }
        }
    );
    let providers = match providers_of(&s, payments, &on, key, terms, banks, "main-product:emi-staff") {
        Ok(p) => p,
        Err(why) => return Ok(Err(why)),
    };
    let deals = super::deals::product_deals(tx, &s.deals, product, installed, upi).await?;
    Ok(Ok(Some(emi_of(&s, title, providers, deals))))
}

/// `PlainEmi` from the settings and the providers (`plainEmiOf`).
fn emi_of(s: &Settings, title: &str, providers: Vec<Provider>, deals: Option<Deals>) -> Emi {
    let text = js_trim(&s.offers_text).to_string();
    let widget = providers.iter().any(|p| p.id == "razorpay" && p.banks.is_none()).then(widget_src);
    Emi {
        title: title.to_string(),
        min: s.min_price,
        offers_text: (s.offers_line && !text.is_empty()).then_some(text),
        secured_by: s.secured_by,
        show_down_payment: s.show_down_payment,
        later_at_payment: s.cardless || s.pay_later,
        no_cost_months: s.no_cost_months.clone(),
        credit: s.credit,
        debit: s.debit,
        widget_src: widget,
        providers,
        deals,
    }
}

/// `emiOffersConfig`'s providers (the ready ones, in the store's order) with Snapmint's plans and
/// Razorpay's banks as read; `staff`: the reason Rust hands back for Velocity on its Sandbox keys
/// (React shows it to the store's staff only, `emiForBuyer`).
fn providers_of(
    s: &Settings,
    payments: &Payments,
    on: &[&'static str],
    key: Option<&str>,
    terms: Option<Vec<SnapmintTerms>>,
    banks: Option<Vec<RazorpayBank>>,
    staff: &'static str,
) -> Result<Vec<Provider>, &'static str> {
    let mut providers = vec![];
    for &id in on {
        match id {
            "razorpay" => {
                // Without its banks the page estimates and the sheet shows Razorpay's own widget.
                providers.push(Provider { id: "razorpay", min: Some(s.rz_min), key: key.map(str::to_string), banks: banks.clone(), ..Default::default() });
            }
            "snapmint" => providers.push(Provider {
                id: "snapmint",
                min: Some(s.sm_min),
                fee: payments.fees.iter().any(|(k, v)| k == "snapmint" && *v > 0.0),
                terms: terms.clone(),
                ..Default::default()
            }),
            "velocity" => {
                if field(payments, "velocity", "mode") != Some("live") {
                    return Err(staff);
                }
                let kind = field(payments, "velocity", "emiType").unwrap_or("");
                let parts = kind.strip_prefix("pay_in_").filter(|d| d.len() == 1).and_then(|d| d.parse::<i64>().ok()).filter(|n| [3, 4, 6].contains(n)).unwrap_or(3);
                providers.push(Provider {
                    id: "velocity",
                    parts: Some(parts),
                    min: rupees_field(field(payments, "velocity", "minOrderRupees")),
                    max: rupees_field(field(payments, "velocity", "maxOrderRupees")),
                    fee: payments.fees.iter().any(|(k, v)| k == "velocity" && *v > 0.0),
                    ..Default::default()
                });
            }
            _ => providers.push(Provider { id: "cashfree", ..Default::default() }),
        }
    }
    Ok(providers)
}

/// The cart's EMI line data (`storeKeptEmi` + `emiConfigWhere(…, 'cart')` as `PlainEmi`, no
/// title, no Offers): None where the line cannot show (the app not installed or off, its Cart
/// placement off, no provider ready). Snapmint's plans and Razorpay's banks are only what this
/// process already holds (`kept_*`, as Next's cart never waits on a provider: a cold copy shows
/// the estimate). Hands back `cart:emi` for settings the parse is unsure of and
/// `cart:emi-staff` for Velocity on its Sandbox keys.
pub fn cart_config(apps: Option<&Json>, payments_raw: Option<&Json>, installed: &[String]) -> Result<Option<Emi>, &'static str> {
    if !installed.iter().any(|a| a == APP_ID) {
        return Ok(None);
    }
    let raw = apps.and_then(|a| a.get("settings")).and_then(|s| s.get(APP_ID));
    let s = settings(raw).map_err(|_| "cart:emi")?;
    if !s.enabled || !s.cart {
        return Ok(None);
    }
    let payments = super::load::payments(payments_raw);
    let on: Vec<&'static str> = s.providers.iter().copied().filter(|id| ready(id, &payments)).collect();
    if on.is_empty() {
        return Ok(None);
    }
    let merchant = field(&payments, "snapmint", "merchantId").map(js_trim).filter(|_| on.contains(&"snapmint"));
    let key = field(&payments, "razorpay", "keyId").filter(|k| k.starts_with("rzp_") && s.providers.contains(&"razorpay"));
    let terms = merchant.and_then(emi_plans::kept_snapmint_terms);
    let banks = if on.contains(&"razorpay") { emi_plans::kept_razorpay_banks(key) } else { None };
    let providers = providers_of(&s, &payments, &on, key, terms, banks, "cart:emi-staff")?;
    Ok(Some(emi_of(&s, "", providers, None)))
}

/// The Help page's "EMI on product pages" fact: `storeEmiOffers(...).config !== null &&
/// emiForBuyer(config, { staff: false }) !== null`, the app on with a ticked provider ready that an
/// ordinary shopper may see (Velocity on its Sandbox keys is the store staff's only). Placements
/// do not count. `help:emi` for settings the parse is unsure of.
pub fn offered_to_buyers(apps: Option<&Json>, payments_raw: Option<&Json>, installed: &[String]) -> Result<bool, &'static str> {
    if !installed.iter().any(|a| a == APP_ID) {
        return Ok(false);
    }
    let raw = apps.and_then(|a| a.get("settings")).and_then(|s| s.get(APP_ID));
    let s = settings(raw).map_err(|_| "help:emi")?;
    if !s.enabled {
        return Ok(false);
    }
    let payments = super::load::payments(payments_raw);
    Ok(s.providers.iter().copied().filter(|id| ready(id, &payments)).any(|id| id != "velocity" || field(&payments, "velocity", "mode") == Some("live")))
}

// ---- Drawing (`emCards`) ----

#[derive(Clone)]
struct Plan {
    months: i64,
    monthly: i64,
    down: Option<i64>,
    no_cost: Option<bool>,
}

struct BankOffer {
    code: String,
    plans: Vec<Plan>,
}

struct Offer {
    id: &'static str,
    monthly: i64,
    plans: Vec<Plan>,
    banks: Option<Vec<BankOffer>>,
    /// Worked out from common tenures, not the provider's own terms.
    estimate: bool,
}

/// `formatRupees`: whole rupees.
fn rupees(paise: i64) -> String {
    let whole = ((paise as f64 / 100.0 + 0.5).floor() * 100.0) as i64;
    format_money(whole as f64, currency_style("INR").expect("INR"))
}

fn ceil_div(a: i64, b: i64) -> i64 {
    (a + b - 1).div_euclid(b)
}

/// `rupeesOf`: paise rounded to whole rupees.
fn rupee(p: f64) -> i64 {
    (js_round(p / 100.0) * 100.0) as i64
}

fn min_monthly(plans: &[Plan]) -> i64 {
    plans.iter().map(|p| p.monthly).min().unwrap_or(0)
}

/// `snapmintPlansFor`.
fn snapmint_plans(price: i64, terms: &[SnapmintTerms]) -> Vec<Plan> {
    if price <= 0 {
        return vec![];
    }
    let paise = price as f64;
    let rupees = paise / 100.0;
    let mut by: Vec<Plan> = vec![];
    for t in terms {
        if rupees < t[3] || rupees > t[4] {
            continue;
        }
        let monthly = rupee(paise * t[2] / 100.0);
        if monthly <= 0 {
            continue;
        }
        let total = t[1] + t[2] * t[0];
        let no_cost = total <= 100.0 + 0.01;
        let plan = Plan { months: t[0] as i64, monthly, down: (t[1] > 0.0).then(|| rupee(paise * t[1] / 100.0)), no_cost: Some(no_cost) };
        match by.iter_mut().find(|p| p.months == plan.months) {
            Some(p) => *p = plan,
            None => by.push(plan),
        }
    }
    by.sort_by_key(|p| p.months);
    by
}

/// `razorpayMonthlyPaise`.
fn razorpay_monthly(price: i64, rate: f64, months: i64) -> i64 {
    if rate <= 0.0 {
        return ceil_div(price, months);
    }
    let r = rate / 1200.0;
    let grow = (1.0 + r).powf(months as f64);
    js_round(price as f64 * r * grow / (grow - 1.0)) as i64
}

/// `noCostPlan`.
fn no_cost_plan(p: &Plan, price: i64) -> Plan {
    Plan { monthly: ceil_div(price, p.months), no_cost: Some(true), ..p.clone() }
}

/// `razorpayBanksFor`, then `shownBanks`.
fn razorpay_banks(price: i64, banks: &[RazorpayBank], e: &Emi) -> Vec<BankOffer> {
    banks
        .iter()
        .filter(|b| price as f64 >= b.1)
        .filter(|b| if b.0.to_uppercase().ends_with("_DC") { e.debit } else { e.credit })
        .map(|b| {
            let plans = b
                .2
                .iter()
                .map(|&(m, rate)| {
                    let p = Plan { months: m, monthly: razorpay_monthly(price, rate, m), down: None, no_cost: Some(rate == 0.0) };
                    if e.no_cost_months.contains(&m) {
                        no_cost_plan(&p, price)
                    } else {
                        p
                    }
                })
                .collect();
            BankOffer { code: b.0.clone(), plans }
        })
        .collect()
}

/// `bestPlanPerTenure`.
fn best_per_tenure(banks: &[BankOffer]) -> Vec<Plan> {
    let mut best: Vec<Plan> = vec![];
    for plan in banks.iter().flat_map(|b| b.plans.iter()) {
        match best.iter_mut().find(|p| p.months == plan.months) {
            Some(kept) if plan.monthly < kept.monthly => *kept = plan.clone(),
            Some(_) => {}
            None => best.push(plan.clone()),
        }
    }
    best.sort_by_key(|p| p.months);
    best
}

/// `providerOfferFor`.
fn plan_for(price: i64, p: &Provider, e: &Emi) -> Option<Offer> {
    if p.min.is_some_and(|m| m > 0 && price < m) {
        return None;
    }
    if p.id == "velocity" {
        if p.max.is_some_and(|m| price > m) {
            return None;
        }
        let parts = p.parts.unwrap_or(3);
        let part = ceil_div(price, parts * 100) * 100;
        return Some(Offer { id: "velocity", monthly: part, plans: vec![Plan { months: parts, monthly: part, down: None, no_cost: Some(!p.fee) }], banks: None, estimate: false });
    }
    if let (true, Some(banks)) = (p.id == "razorpay", &p.banks) {
        let banks = razorpay_banks(price, banks, e);
        let plans = best_per_tenure(&banks);
        if plans.is_empty() {
            return None;
        }
        return Some(Offer { id: "razorpay", monthly: min_monthly(&plans), plans, banks: Some(banks), estimate: false });
    }
    let own = if p.id == "snapmint" { p.terms.as_deref() } else { None };
    let tenures: &[i64] = if p.id == "snapmint" { &[3, 6] } else { &[3, 6, 9, 12] };
    let plans: Vec<Plan> = match own {
        Some(t) => snapmint_plans(price, t),
        None => tenures.iter().map(|&m| Plan { months: m, monthly: ceil_div(price, m), down: None, no_cost: None }).collect(),
    }
    .into_iter()
    .map(|q| if p.id == "razorpay" && e.no_cost_months.contains(&q.months) { no_cost_plan(&q, price) } else { q })
    .map(|q| if p.id == "snapmint" && p.fee && q.no_cost == Some(true) { Plan { no_cost: Some(false), ..q } } else { q })
    .collect();
    if plans.is_empty() {
        return None;
    }
    Some(Offer { id: p.id, monthly: min_monthly(&plans), plans, banks: None, estimate: own.is_none() })
}

/// `leadPlan`: the lowest monthly amount, and the first plan with it.
struct Lead {
    monthly: i64,
    months: Option<i64>,
    down: Option<i64>,
    zero: bool,
}

fn lead(list: &[&Offer]) -> Lead {
    let monthly = list.iter().map(|p| p.monthly).min().unwrap_or(0);
    let plan = list
        .iter()
        .flat_map(|p| p.plans.iter().chain(p.banks.iter().flatten().flat_map(|b| b.plans.iter())))
        .find(|x| x.monthly == monthly);
    Lead { monthly, months: plan.map(|p| p.months), down: plan.and_then(|p| p.down), zero: plan.is_some_and(|p| p.no_cost == Some(true)) }
}

const FEATURED: [&str; 4] = ["HDFC", "ICIC", "SBIN", "UTIB"];
const POPULAR: [&str; 5] = ["HDFC", "ICIC", "SBIN", "UTIB", "KKBK"];
const MARKS: [(&str, &str); 10] = [
    ("AMEX", "AMEX.svg"),
    ("HDFC", "HDFC.png"),
    ("ICIC", "ICIC.png"),
    ("SBIN", "SBIN.png"),
    ("UTIB", "UTIB.png"),
    ("KKBK", "KKBK.png"),
    ("INDB", "INDB.png"),
    ("BARB", "BARB.png"),
    ("FDRL", "FDRL.png"),
    ("CITI", "CITI.svg"),
];
const WORDMARKS: [&str; 25] = [
    "AMEX", "AUBL", "BARB", "CITI", "CNRB", "FDRL", "HDFC", "ICIC", "IDFB", "IDIB", "INDB", "IOBA", "KARB", "KKBK", "MAHB", "PSIB", "PUNB", "RATN",
    "SBIN", "SCBL", "SIBL", "UBIN", "UCBA", "UTIB", "YESB",
];
/// `emiOffersContent.banks`.
const BANK_NAMES: [(&str, &str); 31] = [
    ("HDFC", "HDFC Bank"),
    ("ICIC", "ICICI Bank"),
    ("UTIB", "Axis Bank"),
    ("SBIN", "SBI"),
    ("KKBK", "Kotak Mahindra Bank"),
    ("INDB", "IndusInd Bank"),
    ("RATN", "RBL Bank"),
    ("YESB", "Yes Bank"),
    ("BARB", "Bank of Baroda"),
    ("SCBL", "Standard Chartered"),
    ("CITI", "Citibank"),
    ("HSBC", "HSBC"),
    ("AMEX", "American Express"),
    ("IDFB", "IDFC FIRST Bank"),
    ("FDRL", "Federal Bank"),
    ("AUBL", "AU Small Finance Bank"),
    ("BKID", "Bank of India"),
    ("PUNB", "Punjab National Bank"),
    ("DBSS", "DBS Bank"),
    ("JAKA", "J&K Bank"),
    ("BAJAJ", "Bajaj Finserv"),
    ("ONECARD", "OneCard"),
    ("CNRB", "Canara Bank"),
    ("IDIB", "Indian Bank"),
    ("IOBA", "Indian Overseas Bank"),
    ("KARB", "Karnataka Bank"),
    ("MAHB", "Bank of Maharashtra"),
    ("PSIB", "Punjab & Sind Bank"),
    ("SIBL", "South Indian Bank"),
    ("UBIN", "Union Bank of India"),
    ("UCBA", "UCO Bank"),
];

fn base_code(code: &str) -> String {
    let up = code.to_uppercase();
    up.strip_suffix("_DC").map(str::to_string).unwrap_or(up)
}

/// `bankLogo`: the mark (square) or wordmark (wide) of a bank.
fn bank_logo(code: &str) -> Option<(String, bool)> {
    let b = base_code(code);
    if let Some((_, f)) = MARKS.iter().find(|(c, _)| *c == b) {
        return Some((format!("/emi-logos/marks/{f}"), false));
    }
    WORDMARKS.contains(&b.as_str()).then(|| (format!("/emi-logos/banks/{b}.svg"), true))
}

fn bank_name(code: &str) -> String {
    let b = base_code(code);
    BANK_NAMES.iter().find(|(c, _)| *c == b).map_or_else(|| code.to_string(), |(_, n)| n.to_string())
}

fn bank_tier(code: &str) -> usize {
    let b = base_code(code);
    match POPULAR.iter().position(|c| *c == b) {
        Some(i) => i,
        None if b == "AMEX" => 1000,
        None => 100,
    }
}

/// `compareBanks`: popular banks first, AMEX last, the rest by name (`localeCompare`, close
/// enough for bank names: case and then code points).
fn compare_banks(a: &str, b: &str) -> std::cmp::Ordering {
    bank_tier(a).cmp(&bank_tier(b)).then_with(|| {
        let (x, y) = (bank_name(a), bank_name(b));
        x.to_lowercase().cmp(&y.to_lowercase()).then_with(|| y.cmp(&x))
    })
}

/// `cardBankTiles`: up to four bank marks for the card line, and how many more banks.
fn bank_tiles(offers: &[Offer]) -> (Vec<String>, Option<usize>) {
    let Some(banks) = offers.iter().find(|o| o.id == "razorpay").and_then(|o| o.banks.as_ref()) else {
        return (FEATURED.iter().map(|c| c.to_string()).collect(), None);
    };
    let mut codes: Vec<String> = vec![];
    for b in banks {
        let c = base_code(&b.code);
        if !codes.contains(&c) {
            codes.push(c);
        }
    }
    codes.sort_by(|a, b| compare_banks(a, b));
    let marked = codes.iter().filter(|c| bank_logo(c).is_some_and(|l| !l.1));
    let shown: Vec<String> = FEATURED
        .iter()
        .filter(|c| codes.iter().any(|x| x == *c))
        .map(|c| c.to_string())
        .chain(marked.filter(|c| !FEATURED.contains(&c.as_str())).cloned())
        .take(4)
        .collect();
    let more = codes.len() - shown.len();
    (shown, (more > 0).then_some(more))
}

/// `EmiLogo`'s initials when a bank has no logo.
fn initials(name: &str) -> String {
    name.split_whitespace()
        .filter(|w| w.starts_with(|c: char| c.is_ascii_alphabetic()) && !["bank", "of", "the", "and", "&"].contains(&w.to_lowercase().as_str()))
        .take(2)
        .filter_map(|w| w.chars().next())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

fn logo(src: &str, size: &str) -> String {
    format!("<span class=\"emi-logo emi-logo--{size}\" aria-hidden=\"true\"><img src=\"{}\" alt=\"\" loading=\"lazy\" decoding=\"async\"/></span>", esc(src))
}

fn bank_marks(codes: &[String]) -> String {
    codes
        .iter()
        .map(|c| match bank_logo(c) {
            Some((src, _)) => logo(&src, "xs"),
            None => format!("<span class=\"emi-logo emi-logo--xs\" aria-hidden=\"true\"><span class=\"emi-logo__name\">{}</span></span>", esc(&initials(&bank_name(c)))),
        })
        .collect()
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
/// `formatRupees` for an amount that may not be whole paise.
fn rupees_f(paise: f64) -> String {
    format_money(js_round(paise / 100.0) * 100.0, currency_style("INR").expect("INR"))
}

/// `roundHalfUp` (`product-payment-signals.tsx`).
fn half_up(n: f64) -> f64 {
    let r = n.signum() * js_round(n.abs());
    if r == 0.0 { 0.0 } else { r }
}

/// `upiPricePaise`.
fn upi_price(price: f64, kind: &str, value: f64) -> f64 {
    let off = if kind == "fixed" {
        value
    } else if value < 0.0 {
        half_up(price * value / 10_000.0 / 100.0) * 100.0
    } else {
        half_up(price * value / 10_000.0)
    };
    (price + off).max(0.0)
}

/// `discountSavingPaise`.
fn deal_saving(d: &DealDiscount, price: f64) -> Option<f64> {
    if d.method == "free_shipping" || price <= 0.0 {
        return None;
    }
    if d.min_subtotal.is_some_and(|m| price < m) || d.min_quantity.is_some_and(|q| q > 1.0) {
        return None;
    }
    let off = if d.method == "percent" {
        let m = price * d.value / 10_000.0;
        m.signum() * js_round(m.abs() / 100.0) * 100.0
    } else {
        d.value
    };
    let saving = off.min(price).max(0.0);
    (saving > 0.0).then_some(saving)
}

/// `dealItems` reduced to what the Offers line needs: each row's saving (None for none).
fn deal_savings(deals: Option<&Deals>, price: i64) -> Vec<Option<f64>> {
    let Some(d) = deals else { return vec![] };
    let price = price as f64;
    let mut out = vec![];
    if let Some((kind, value)) = d.upi.as_ref().filter(|u| u.1 < 0.0) {
        let saving = price - upi_price(price, kind, *value);
        out.push((saving > 0.0).then_some(saving));
    }
    out.extend(d.bank_offers.iter().map(|_| None));
    out.extend(d.discounts.iter().map(|x| deal_saving(x, price)));
    if let Some((charged, above)) = d.shipping {
        if !charged || above.is_some() {
            out.push(None);
        }
    }
    out
}

pub fn cards(e: &Emi, price: i64) -> String {
    if price <= 0 || price < e.min {
        return String::new();
    }
    let offers: Vec<Offer> = e.providers.iter().filter_map(|p| plan_for(price, p, e)).collect();
    if offers.is_empty() {
        return String::new();
    }
    let card_list: Vec<&Offer> = offers.iter().filter(|o| o.id != "velocity" && o.id != "snapmint").collect();
    let card = (!card_list.is_empty()).then(|| (lead(&card_list), card_list.iter().any(|p| p.plans.iter().any(|x| x.no_cost == Some(true)))));
    let upi = offers.iter().find(|o| o.id == "snapmint").map(|v| lead(&[v]));
    let parts = if upi.is_some() { None } else { offers.iter().find(|o| o.id == "velocity").map(|v| lead(&[v])) };
    let (tiles, more) = bank_tiles(&offers);
    let razorpay = offers.iter().any(|o| o.id == "razorpay");
    let Some(lead) = upi.as_ref().or(parts.as_ref()).or(card.as_ref().map(|c| &c.0)) else { return String::new() };
    let parts_text = parts.as_ref().and_then(|p| {
        p.months.map(|n| {
            (
                format!("Pay in {n} of {} with Velocity. View plans", rupees(p.monthly)),
                format!("Pay in {n} of"),
                ["with Velocity", if p.zero { "No cost" } else { "" }].iter().filter(|x| !x.is_empty()).copied().collect::<Vec<_>>().join(" \u{b7} "),
            )
        })
    });
    let kind = if upi.is_some() {
        "EMI on UPI"
    } else if card.as_ref().is_some_and(|c| c.1) {
        "No Cost EMI"
    } else {
        "EMI on cards"
    };
    let tab = if upi.is_some() {
        "Recommended"
    } else if parts_text.is_some() {
        "Pay later"
    } else if card.as_ref().is_some_and(|c| c.0.zero) {
        "No Cost EMI"
    } else {
        "Easy EMI"
    };
    let label = match &parts_text {
        Some(t) => t.0.clone(),
        None => format!("{kind}, from {} a month. View plans", rupees(lead.monthly)),
    };
    let pay_now = upi.as_ref().and_then(|u| u.down.filter(|d| *d != 0)).filter(|_| e.show_down_payment).map(|d| format!("Pay {} now", rupees(d)));
    let mut h = format!("<div class=\"emi-offers emi-offers--cards\" data-emi-amount=\"{price}\"><div class=\"emi-widget\">");
    h += &format!(
        "<button type=\"button\" class=\"emi-banner{}\" aria-haspopup=\"dialog\" aria-label=\"{}\" data-emi-open=\"{}\">",
        if upi.is_some() { " emi-banner--upi" } else { "" },
        esc(&label),
        if upi.is_some() {
            "cardless"
        } else if parts.is_some() {
            "parts"
        } else {
            "card"
        }
    );
    h += &format!("<span class=\"emi-banner__tab\">{}</span>", esc(tab));
    h += &match (parts.as_ref().and_then(|p| p.months), lead.zero) {
        (Some(n), _) => mark(&format!("{n}x"), None),
        (None, true) => mark("0%", Some("EMI")),
        _ => mark("EMI", None),
    };
    h += &format!("<span class=\"emi-banner__text\"><span class=\"emi-banner__from\">{}</span>", esc(parts_text.as_ref().map_or("From", |t| t.1.as_str())));
    h += &format!("<span class=\"emi-banner__amount\"><strong>{}{}</strong> ", esc(&rupees(lead.monthly)), if parts_text.is_some() { "" } else { "/month" });
    if let (Some(m), None) = (lead.months.filter(|m| *m != 0), &parts_text) {
        h += &format!("<span class=\"emi-banner__months\">({m} months)</span>");
    }
    h += "</span><span class=\"emi-banner__sub\">";
    h += &if upi.is_some() {
        let words: Vec<&str> = [pay_now.as_deref(), Some("No credit card")].into_iter().flatten().collect();
        logo("/emi-logos/snapmint-mark.png", "xs") + &format!("<span>{}</span>", esc(&words.join(" \u{b7} ")))
    } else if let Some(t) = &parts_text {
        logo("/emi-logos/velocity-mark.svg", "xs") + &format!("<span>{}</span>", esc(&t.2))
    } else if razorpay {
        let four: Vec<String> = tiles.iter().take(4).cloned().collect();
        format!("<span>Credit cards</span><span class=\"emi-banner__banks\">{}</span>", bank_marks(&four))
    } else {
        logo("/emi-logos/cashfree-mark.png", "xs") + "<span>Credit and debit cards</span>"
    };
    h += &format!(
        "</span></span><span class=\"emi-banner__cta\"><span>{}</span>{}</span></button>",
        if upi.is_some() {
            "Buy on EMI with Snapmint"
        } else if parts_text.is_some() {
            "Buy with Velocity"
        } else {
            "View EMI plans"
        },
        icon("arrow-right", 16)
    );
    if let (true, Some((c, no_cost))) = (upi.is_some() || parts.is_some(), &card) {
        let m = rupees(c.monthly);
        h += &format!(
            "<button type=\"button\" class=\"emi-card-line\" aria-haspopup=\"dialog\" aria-label=\"{}\" data-emi-open=\"card\">",
            esc(&format!("Card EMI from {m} a month. View plans"))
        );
        h += &format!("<span class=\"emi-card-line__body\"><span class=\"emi-card-line__text\">Card EMI from <strong>{}/month</strong></span>", esc(&m));
        if *no_cost {
            h += "<span class=\"emi-badge emi-badge--good\">No cost</span>";
        }
        if razorpay {
            h += &format!(
                "<span class=\"emi-card__logos\">{}{}</span>",
                bank_marks(&tiles),
                more.map_or(String::new(), |n| format!("<span class=\"emi-card__more\">+{n}</span>"))
            );
        }
        h += "</span><span class=\"emi-card-line__key\">View plans</span></button>";
    }
    let deals = deal_savings(e.deals.as_ref(), price);
    if !deals.is_empty() {
        let best = deals.iter().flatten().copied().filter(|v| *v > 0.0).fold(None, |a: Option<f64>, v| Some(a.map_or(v, |a| a.max(v))));
        let count = if deals.len() == 1 { "1 offer".to_string() } else { format!("{} offers", deals.len()) };
        let save = best.map(|b| format!("save up to {}", rupees_f(b)));
        let label = match &save {
            Some(sv) => format!("{count}, {sv}. View offers"),
            None => format!("{count}. View offers"),
        };
        h += &format!(
            "<button type=\"button\" class=\"emi-deals-line\" aria-haspopup=\"dialog\" aria-label=\"{}\" data-emi-open=\"offers\"><span class=\"emi-deals-line__mark\" aria-hidden=\"true\">%</span><span class=\"emi-deals-line__text\"><strong>{count}</strong>",
            esc(&label)
        );
        if let Some(sv) = &save {
            h += &format!("<span aria-hidden=\"true\"> \u{b7} </span><span class=\"emi-deals-line__save\">{}</span>", esc(sv));
        }
        h += &format!("</span><span class=\"emi-banner__go\">View offers{}</span></button>", icon("arrow-right", 14));
    }
    if let Some(t) = &e.offers_text {
        h += &format!("<p class=\"emi-offers-line\"><span class=\"emi-offers-line__icon\" aria-hidden=\"true\">%</span><span>{}</span></p>", esc(t));
    }
    if e.secured_by && razorpay {
        h += "<p class=\"emi-secured\">Secured by<img src=\"/emi-logos/razorpay-mark.svg\" alt=\"\" class=\"emi-secured__mark\"/><strong>Razorpay</strong><span aria-hidden=\"true\">\u{b7}</span><span>Your bank sets the final plan at payment</span></p>";
    }
    let sheet_title = if deals.is_empty() { "EMI options" } else { "EMI &amp; offers" };
    h += &format!("</div><dialog class=\"emi-sheet\" aria-label=\"{sheet_title}\"><div class=\"emi-sheet__panel\"><div class=\"emi-sheet__head\"><div class=\"emi-sheet__titles\"><h2 class=\"emi-sheet__title\">{sheet_title}</h2>");
    let subtitle = if e.title.is_empty() { rupees(price) } else { format!("{} \u{b7} {}", e.title, rupees(price)) };
    h += &format!("<p class=\"emi-sheet__subtitle\">{}</p></div>", esc(&subtitle));
    h += &format!("<button type=\"button\" class=\"emi-sheet__close\" aria-label=\"Close\" data-emi-close>{}</button></div></div></dialog></div>", icon("close", 18));
    h
}

/// `cheapestOffer`: the lowest monthly amount; on a tie a provider's own terms beat an estimate,
/// then the store's order. Velocity only when no provider has a monthly plan.
fn cheapest(offers: &[Offer]) -> Option<&Offer> {
    let monthly: Vec<&Offer> = offers.iter().filter(|o| o.id != "velocity").collect();
    let list: Vec<&Offer> = if monthly.is_empty() { offers.iter().collect() } else { monthly };
    let mut best: Option<&Offer> = None;
    for o in list {
        if best.is_none_or(|b| o.monthly < b.monthly || (o.monthly == b.monthly && b.estimate && !o.estimate)) {
            best = Some(o);
        }
    }
    best
}

/// `emiOfferFor(config, price)?.monthlyPaise`: the cheapest monthly amount the line names, or
/// None where `line` draws nothing (the checkout summary's "Or pay in EMIs from ₹X/month").
pub fn cheapest_monthly(e: &Emi, price: i64) -> Option<i64> {
    if price <= 0 || price < e.min {
        return None;
    }
    let offers: Vec<Offer> = e.providers.iter().filter_map(|p| plan_for(price, p, e)).collect();
    cheapest(&offers).map(|o| o.monthly)
}

/// `EmiOffersBlock` with `layout="line"` for a cart total (`emiOfferFor` + `offerLineText`), as
/// React's server render writes it: "or ₹X/month with EMI · View plans" and the closed sheet.
/// '' where React draws nothing (below the minimum, no plan for the price).
pub fn line(e: &Emi, price: i64) -> String {
    if price <= 0 || price < e.min {
        return String::new();
    }
    let offers: Vec<Offer> = e.providers.iter().filter_map(|p| plan_for(price, p, e)).collect();
    let Some(best) = cheapest(&offers) else { return String::new() };
    let text = if best.id == "velocity" {
        // `cheapestPlan`: the first plan with the lowest monthly amount.
        let plan = best.plans.iter().fold(None, |a: Option<&Plan>, p| if a.is_none_or(|a| p.monthly < a.monthly) { Some(p) } else { a });
        match plan {
            Some(p) => format!("or pay in {} of {} with Velocity", p.months, rupees(p.monthly)),
            None => format!("or {}/month with EMI", rupees(best.monthly)),
        }
    } else {
        let card_no_cost = offers.iter().filter(|o| o.id != "velocity" && o.id != "snapmint").any(|o| o.plans.iter().any(|p| p.no_cost == Some(true)));
        format!("or {}/month with {}EMI", rupees(best.monthly), if card_no_cost { "No Cost " } else { "" })
    };
    format!(
        "<div class=\"emi-offers emi-offers--line\"><button type=\"button\" class=\"emi-line\" aria-haspopup=\"dialog\"><span>{}</span><span class=\"emi-line__go\">View plans{}</span></button><dialog class=\"emi-sheet\" aria-label=\"EMI options\"><div class=\"emi-sheet__panel\"><div class=\"emi-sheet__head\"><div class=\"emi-sheet__titles\"><h2 class=\"emi-sheet__title\">EMI options</h2><p class=\"emi-sheet__subtitle\">{}</p></div><button type=\"button\" class=\"emi-sheet__close\" aria-label=\"Close\">{}</button></div></div></dialog></div>",
        esc(&text),
        icon("arrow-right", 14),
        esc(&rupees(price)),
        icon("close", 18)
    )
}

/// The hooks the plain sheet script (`EMI_ISLAND`) reads, added in the browser to React's line:
/// the page is the box, the line's root carries the amount, its button opens the sheet on the
/// cheapest plan and its close button closes it; then the data (`data_script`'s JSON). No
/// `box.wcEmi`: the sheet lists the plans without "Buy with EMI", as React's cart does.
pub fn line_script(e: &Emi, price: i64) -> String {
    let tag = data_script(e);
    let start = tag.find('>').map_or(0, |i| i + 1);
    let end = tag.rfind("</script>").unwrap_or(tag.len());
    let data = serde_json::to_string(&tag[start..end]).unwrap_or_else(|_| "\"{}\"".into()).replace('<', "\\u003c");
    format!(
        "(function () {{\n  var roots = document.querySelectorAll('.emi-offers--line');\n  if (!roots.length) return;\n  roots.forEach(function (root) {{\n    root.setAttribute('data-emi-amount', '{price}');\n    var open = root.querySelector('.emi-line');\n    if (open) open.setAttribute('data-emi-open', 'cheapest');\n    var close = root.querySelector('.emi-sheet__close');\n    if (close) close.setAttribute('data-emi-close', '');\n  }});\n  document.body.setAttribute('data-wc-product-box', '');\n  var data = document.createElement('script');\n  data.type = 'application/json';\n  data.setAttribute('data-emi-data', '');\n  data.textContent = {data};\n  document.body.appendChild(data);\n}})();\n{}",
        super::seo::EMI_ISLAND
    )
}

fn js(v: &str) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into())
}

fn num(v: Option<i64>) -> String {
    v.map_or("null".into(), |n| n.to_string())
}

/// A number as `JSON.stringify` writes it.
fn jsnum(f: f64) -> String {
    if f.fract() == 0.0 && f.abs() < 1e21 {
        format!("{}", f as i64)
    } else {
        format!("{f}")
    }
}

fn provider_json(p: &Provider) -> String {
    match p.id {
        "snapmint" => format!(
            "{{\"id\":\"snapmint\",\"min\":{},\"fee\":{},\"terms\":{}}}",
            p.min.unwrap_or(0),
            p.fee,
            p.terms.as_ref().map_or("null".into(), |t| format!(
                "[{}]",
                t.iter().map(|x| format!("[{}]", x.iter().map(|v| jsnum(*v)).collect::<Vec<_>>().join(","))).collect::<Vec<_>>().join(",")
            ))
        ),
        "razorpay" => format!(
            "{{\"id\":\"razorpay\",\"min\":{},\"key\":{},\"banks\":{}}}",
            p.min.unwrap_or(0),
            p.key.as_deref().map_or("null".into(), js),
            p.banks.as_ref().map_or("null".into(), |banks| format!(
                "[{}]",
                banks
                    .iter()
                    .map(|(c, min, plans)| format!(
                        "[{},{},[{}]]",
                        js(c),
                        jsnum(*min),
                        plans.iter().map(|(m, r)| format!("[{m},{}]", jsnum(*r))).collect::<Vec<_>>().join(",")
                    ))
                    .collect::<Vec<_>>()
                    .join(",")
            ))
        ),
        _ => format!("{{\"id\":{},\"parts\":{},\"min\":{},\"max\":{},\"fee\":{}}}", js(p.id), num(p.parts), num(p.min), num(p.max), p.fee),
    }
}

/// `emiDataScript`: the island's data, keys in Next's order.
pub fn data_script(e: &Emi) -> String {
    let p: Vec<String> = e.providers.iter().map(provider_json).collect();
    let json = format!(
        "{{\"t\":{},\"min\":{},\"p\":[{}],\"d\":{{\"offersText\":{},\"securedBy\":{},\"showDownPayment\":{},\"laterAtPayment\":{},\"noCostMonths\":[{}],\"credit\":{},\"debit\":{}}}}}",
        js(&e.title),
        e.min,
        p.join(","),
        e.offers_text.as_deref().map_or("null".into(), js),
        e.secured_by,
        e.show_down_payment,
        e.later_at_payment,
        e.no_cost_months.iter().map(|m| m.to_string()).collect::<Vec<_>>().join(","),
        e.credit,
        e.debit
    );
    // Razorpay without its banks: its affordability script for the sheet's widget.
    let json = match &e.widget_src {
        Some(w) => format!("{},\"w\":{}}}", &json[..json.len() - 1], js(w)),
        None => json,
    };
    let json = match &e.deals {
        Some(d) => format!("{},\"deals\":{}}}", &json[..json.len() - 1], deals_json(d)),
        None => json,
    };
    format!("<script type=\"application/json\" data-emi-data>{}</script>", json.replace('<', "\\u003c"))
}

/// `EmiDeals` as `JSON.stringify` writes it.
fn deals_json(d: &Deals) -> String {
    let opt = |v: Option<f64>| v.map_or("null".into(), jsnum);
    format!(
        "{{\"upi\":{},\"bankOffers\":[{}],\"discounts\":[{}],\"shipping\":{}}}",
        d.upi.as_ref().map_or("null".into(), |(k, v)| format!("{{\"type\":{},\"value\":{}}}", js(k), jsnum(*v))),
        d.bank_offers.iter().map(|(t, x)| format!("{{\"title\":{},\"detail\":{}}}", js(t), js(x))).collect::<Vec<_>>().join(","),
        d.discounts
            .iter()
            .map(|x| format!(
                "{{\"code\":{},\"method\":{},\"value\":{},\"minSubtotalPaise\":{},\"minQuantity\":{}}}",
                x.code.as_deref().map_or("null".into(), js),
                js(&x.method),
                jsnum(x.value),
                opt(x.min_subtotal),
                opt(x.min_quantity)
            ))
            .collect::<Vec<_>>()
            .join(","),
        d.shipping.map_or("null".into(), |(c, a)| format!("{{\"charged\":{c},\"freeAbovePaise\":{}}}", opt(a)))
    )
}

fn deals_from_json(v: &Json) -> Option<Deals> {
    if !v.is_object() {
        return None;
    }
    let s = |x: &Json| x.as_str().unwrap_or("").to_string();
    Some(Deals {
        upi: v["upi"].as_object().map(|u| (u.get("type").map(s).unwrap_or_default(), u.get("value").and_then(Json::as_f64).unwrap_or(0.0))),
        bank_offers: v["bankOffers"].as_array().into_iter().flatten().map(|b| (s(&b["title"]), s(&b["detail"]))).collect(),
        discounts: v["discounts"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|d| DealDiscount {
                code: d["code"].as_str().map(str::to_string),
                method: s(&d["method"]),
                value: d["value"].as_f64().unwrap_or(0.0),
                min_subtotal: d["minSubtotalPaise"].as_f64(),
                min_quantity: d["minQuantity"].as_f64(),
            })
            .collect(),
        shipping: v["shipping"].as_object().map(|x| (x.get("charged").and_then(Json::as_bool).unwrap_or(false), x.get("freeAbovePaise").and_then(Json::as_f64))),
    })
}

/// `PlainEmi` from the JSON Next writes (the generated cases).
pub fn from_json(v: &Json) -> Emi {
    let f = |x: &Json| x.as_f64().unwrap_or(0.0);
    let providers = v["p"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| {
            let id = PROVIDERS.iter().chain(["cashfree"].iter()).find(|x| p["id"].as_str() == Some(**x)).copied().unwrap_or("cashfree");
            Provider {
                id,
                parts: p["parts"].as_i64(),
                min: p["min"].as_i64(),
                max: p["max"].as_i64(),
                fee: p["fee"].as_bool().unwrap_or(false),
                terms: p["terms"].as_array().map(|t| {
                    t.iter().map(|x| { let a = x.as_array().cloned().unwrap_or_default(); [f(&a[0]), f(&a[1]), f(&a[2]), f(&a[3]), f(&a[4])] }).collect()
                }),
                key: p["key"].as_str().map(str::to_string),
                banks: p["banks"].as_array().map(|b| {
                    b.iter()
                        .map(|x| {
                            let plans = x[2].as_array().into_iter().flatten().map(|q| (q[0].as_i64().unwrap_or(0), f(&q[1]))).collect();
                            (x[0].as_str().unwrap_or("").to_string(), f(&x[1]), plans)
                        })
                        .collect()
                }),
            }
        })
        .collect();
    let d = &v["d"];
    Emi {
        title: v["t"].as_str().unwrap_or("").to_string(),
        min: v["min"].as_i64().unwrap_or(0),
        providers,
        offers_text: d["offersText"].as_str().map(str::to_string),
        secured_by: d["securedBy"].as_bool().unwrap_or(true),
        show_down_payment: d["showDownPayment"].as_bool().unwrap_or(true),
        later_at_payment: d["laterAtPayment"].as_bool().unwrap_or(false),
        no_cost_months: d["noCostMonths"].as_array().into_iter().flatten().filter_map(Json::as_i64).collect(),
        credit: d["credit"].as_bool().unwrap_or(true),
        debit: d["debit"].as_bool().unwrap_or(true),
        widget_src: v["w"].as_str().map(str::to_string),
        deals: deals_from_json(&v["deals"]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The cart's line data: what shows, where it does not, and why Rust hands back.
    #[test]
    fn cart_config_cases() {
        let installed = vec![APP_ID.to_string()];
        let apps = |s: Json| json!({ "settings": { APP_ID: s } });
        let cf = json!({ "enabled": ["cashfree"], "methods": [{ "id": "emi", "on": true }] });
        let vel = |mode: &str| json!({ "enabled": ["velocity"], "providers": { "velocity": { "merchantId": "m1", "mode": mode } } });
        let on = apps(json!({ "providers": ["cashfree", "velocity"] }));
        assert_eq!(cart_config(Some(&on), Some(&cf), &[]), Ok(None), "app not installed");
        let e = cart_config(Some(&on), Some(&cf), &installed).unwrap().unwrap();
        assert_eq!((e.title.as_str(), e.providers.len(), e.providers[0].id, e.deals.is_none()), ("", 1, "cashfree", true));
        let off = apps(json!({ "providers": ["cashfree"], "placements": { "cart": false } }));
        assert_eq!(cart_config(Some(&off), Some(&cf), &installed), Ok(None), "cart placement off");
        assert_eq!(cart_config(Some(&apps(json!({ "enabled": "yes" }))), Some(&cf), &installed), Err("cart:emi"));
        assert_eq!(cart_config(Some(&on), Some(&vel("sandbox")), &installed), Err("cart:emi-staff"));
        let live = cart_config(Some(&on), Some(&vel("live")), &installed).unwrap().unwrap();
        assert_eq!(live.providers[0].id, "velocity");
        assert_eq!(cart_config(Some(&on), Some(&json!({ "enabled": ["cod"] })), &installed), Ok(None), "none ready");
    }

    #[test]
    fn cart_line_and_its_script() {
        let e = from_json(&json!({ "t": "", "min": 100000, "p": [{ "id": "cashfree" }], "d": {} }));
        assert_eq!(line(&e, 99900), "");
        let html = line(&e, 120000);
        assert!(html.contains("<span>or ₹100/month with EMI</span>"), "{html}");
        let js = line_script(&e, 120000);
        assert!(js.contains("'data-emi-amount', '120000'") && js.contains("data-wc-product-box") && js.ends_with(super::super::seo::EMI_ISLAND), "{js}");
    }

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
    fn matches_next_cards() {
        let cases: Json = serde_json::from_str(include_str!("../generated/main-product-emi-cases.json")).expect("cases");
        let mut bad = vec![];
        for c in cases.as_array().unwrap() {
            let e = from_json(&c["emi"]);
            let price = c["price"].as_i64().unwrap();
            if cards(&e, price) != c["html"].as_str().unwrap() {
                bad.push(format!("{}\n rust: {}\n next: {}", c["name"], cards(&e, price), c["html"].as_str().unwrap()));
            }
            if data_script(&e) != c["data"].as_str().unwrap() {
                bad.push(format!("{} (data)\n rust: {}\n next: {}", c["name"], data_script(&e), c["data"].as_str().unwrap()));
            }
        }
        assert!(bad.is_empty(), "{} of {} differ:\n{}", bad.len(), cases.as_array().unwrap().len(), bad.join("\n\n"));
    }

    #[test]
    fn rupees_and_plans() {
        assert_eq!(rupees(399_950), "₹4,000");
        assert_eq!(rupees(133_300), "₹1,333");
        assert_eq!(rupees_field(Some("₹ 1,500")), Some(150_000));
        let e = from_json(&json!({"t": "", "min": 0, "p": [], "d": {}}));
        let v = Provider { id: "velocity", parts: Some(3), ..Default::default() };
        assert_eq!(plan_for(1_000_000, &v, &e).unwrap().monthly, 333_400);
        let c = Provider { id: "cashfree", ..Default::default() };
        assert_eq!(plan_for(1_000_000, &c, &e).unwrap().monthly, 83_334);
    }
}
