//! `loadMainProduct` (apps/storefront/src/lib/plain-html/main-product/load.ts): the buy box's
//! data for `/products/<handle>` and the section's saved props, or the reason the box cannot be
//! drawn plain yet (`main-product:<why>`, the same reasons Next gives). Queries follow
//! `getProductByHandle` (catalog.ts), `loadProductPageExtras` (product-fields.ts),
//! `storeUpiDiscount` / `storeOffersEmi` (payments.ts), `policyPanels` (related.ts) and
//! `productDeals` (quantity-breaks/product-deal.ts).
//!
//! Where Rust is unsure it hands back with a reason Next never gives (`main-product:rust-*`),
//! so the page goes to Next: never a different byte, at worst a page Next draws.

use super::settings::{plain_settings, unsupported};
use super::{Crumb, FieldText, Input, OptionValue, PlainImage, PlainOption, PlainProduct, PlainVariant, PolicyPanel, UpiDiscount};
use crate::pages::data::db::{sold_in_catalog, Tx};
use crate::pages::data::model::FieldData;
use crate::pages::data::source;
use crate::AnyErr;
use chrono::{DateTime, Utc};
use regex::Regex;
use serde_json::Value as Json;
use std::collections::{BTreeMap, HashSet};
use std::sync::OnceLock;
use uuid::Uuid;

/// One variant as the product head reads it (`productGraph`), beyond the writer's fields.
#[derive(Clone, Debug)]
pub struct LdVariant {
    pub sku: Option<String>,
    pub barcode: Option<String>,
}

/// What the page needs besides the writer's input.
pub struct Loaded {
    pub input: Input,
    pub rating: Option<(f64, i64)>,
    /// The first published reviews (Reviews app), for the structured data.
    pub reviews: Vec<super::reviews::LdReview>,
    pub product_id: Uuid,
    /// `product.description` as stored (jsonb text).
    pub description: String,
    pub seo_title: Option<String>,
    pub seo_description: Option<String>,
    /// Same order as `input.product.variants`.
    pub ld: Vec<LdVariant>,
    /// The Quantity breaks cards above the buttons (`breaks.rs`); None without a deal shown here.
    pub breaks: Option<super::breaks::Breaks>,
    /// The deal's A/B test visit to note once the page goes out (`recordDealVisit`).
    pub visit: Option<super::breaks::Visit>,
    /// The EMI & offers widget under the price (`emi.rs`); None where it does not show.
    pub emi: Option<super::emi::Emi>,
    /// Pre-order on (`product.preorder`), for the offers' `PreOrder` availability.
    pub preorder_on: bool,
    /// The expected ship date as `toISOString` writes it, for `availabilityStarts`.
    pub preorder_ship_iso: Option<String>,
    /// Back in stock's sign-up for a sold-out variant (`notify.rs`); None where the app's
    /// campaign does not show on this product.
    pub notify: Option<super::notify::Notify>,
}

/// `parsePreorderStoreSettings` as the buy box reads it: the store's note and, where an unpaid
/// balance forfeits the deposit (`cancel_keep`), the days to pay it. A field that breaks the
/// schema gives the defaults (no note, refundable), as zod's `safeParse` does.
pub(crate) fn store_preorder(raw: Option<&Json>) -> (Option<String>, Option<i64>) {
    let (note, unpaid, days) = preorder_settings(raw);
    (note, (unpaid == "cancel_keep").then_some(days))
}

/// `parsePreorderStoreSettings`' balance rules: `unpaidAction` and `payWithinDays` (defaults
/// `none` and 10 when a field breaks the schema), for `balancePayBy` / `depositIsNonRefundable`.
pub(crate) fn preorder_balance_rules(raw: Option<&Json>) -> (&'static str, i64) {
    let (_, unpaid, days) = preorder_settings(raw);
    (unpaid, days)
}

/// The note, `unpaidAction` and `payWithinDays` as zod reads them; the defaults when any field
/// breaks the schema.
fn preorder_settings(raw: Option<&Json>) -> (Option<String>, &'static str, i64) {
    let defaults = (None, "none", 10);
    let empty = serde_json::Map::new();
    let o = match raw {
        None | Some(Json::Null) => &empty,
        Some(Json::Object(o)) => o,
        Some(_) => return defaults,
    };
    let int_in = |v: &Json, lo: f64, hi: f64| v.as_f64().is_some_and(|n| n.fract() == 0.0 && n >= lo && n <= hi);
    if let Some(v) = o.get("autoRequestDaysBeforeShip") {
        if !(v.is_null() || int_in(v, 0.0, 90.0)) {
            return defaults;
        }
    }
    if let Some(v) = o.get("reminderDays") {
        match v.as_array() {
            Some(a) if a.len() <= 2 && a.iter().all(|d| int_in(d, 1.0, 90.0)) => {}
            _ => return defaults,
        }
    }
    let unpaid: &'static str = match o.get("unpaidAction") {
        None => "none",
        Some(Json::String(a)) => match ["none", "cancel_refund", "cancel_keep"].into_iter().find(|k| k == a) {
            Some(k) => k,
            None => return defaults,
        },
        Some(_) => return defaults,
    };
    let days = match o.get("payWithinDays") {
        None => 10,
        Some(v) if int_in(v, 1.0, 90.0) => v.as_f64().unwrap_or(10.0) as i64,
        Some(_) => return defaults,
    };
    let note = match o.get("note") {
        None | Some(Json::Null) => None,
        Some(Json::String(n)) => {
            let n = n.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
            if n.encode_utf16().count() > 500 {
                return defaults;
            }
            Some(n.to_string())
        }
        Some(_) => return defaults,
    };
    (note, unpaid, days)
}

/// A variant's pre-order terms outside a campaign (`resolvePreorderSettings`): the product's,
/// with what the variant's override sets on top.
struct Terms {
    enabled: bool,
    ship_date: Option<DateTime<Utc>>,
    ships_in_days: Option<i64>,
    limit: Option<i64>,
    button_label: String,
    payment_mode: String,
    deposit_paise: Option<i64>,
    deposit_percent: Option<i64>,
}

/// `new Date(value)` for the override's ship date (ISO time or a plain date); None when blank or
/// not a date.
pub(crate) fn parse_date(v: &Json) -> Option<DateTime<Utc>> {
    let t = v.as_str()?.trim();
    if let Ok(d) = DateTime::parse_from_rfc3339(t) {
        return Some(d.with_timezone(&Utc));
    }
    chrono::NaiveDate::parse_from_str(t, "%Y-%m-%d").ok().and_then(|d| d.and_hms_opt(0, 0, 0)).map(|d| d.and_utc())
}

impl Terms {
    fn with(&self, over: Option<&Json>) -> Terms {
        let Some(o) = over.and_then(Json::as_object) else {
            return Terms { button_label: self.button_label.clone(), payment_mode: self.payment_mode.clone(), ..*self };
        };
        let int = |v: &Json| v.as_f64().map(|f| f as i64);
        Terms {
            enabled: self.enabled && o.get("enabled") != Some(&Json::Bool(false)),
            ship_date: match o.get("shipDate") { Some(v) => parse_date(v), None => self.ship_date },
            ships_in_days: match o.get("shipsInDays") { Some(v) => int(v), None => self.ships_in_days },
            limit: o.get("limit").and_then(int).or(self.limit),
            button_label: o.get("buttonLabel").and_then(Json::as_str).map(String::from).unwrap_or_else(|| self.button_label.clone()),
            payment_mode: o.get("paymentMode").and_then(Json::as_str).map(String::from).unwrap_or_else(|| self.payment_mode.clone()),
            deposit_paise: match o.get("depositPaise") { Some(v) => int(v), None => self.deposit_paise },
            deposit_percent: match o.get("depositPercent") { Some(v) => int(v), None => self.deposit_percent },
        }
    }

    /// `resolveShipDate`.
    fn ship(&self, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
        self.ship_date.or_else(|| self.ships_in_days.filter(|d| *d >= 0).map(|d| now + chrono::Duration::milliseconds(d * 86_400_000)))
    }

    /// `computeDepositFromSettings` for one unit: None when it is paid in full.
    fn deposit(&self, line: i64) -> Option<super::Deposit> {
        let now = match self.payment_mode.as_str() {
            "full" => return None,
            "fixed" => self.deposit_paise.unwrap_or(0).min(line),
            _ => {
                // `roundToWholeUnit`: to the nearest whole rupee, halves up.
                let x = (line as f64 * self.deposit_percent.unwrap_or(0) as f64) / 100.0;
                let r = x.signum() * ((x.abs() / 100.0) + 0.5).floor() * 100.0;
                (r as i64).max(0).min(line)
            }
        };
        Some(super::Deposit { pay_now_paise: now, pay_later_paise: line - now })
    }
}

/// A product's pre-order campaign (Products › Pre-orders) that sells on the online store now.
struct Campaign {
    limit: Option<i64>,
    ship_date: Option<DateTime<Utc>>,
    ships_in_days: Option<i64>,
    payment_mode: String,
    deposit_paise: Option<i64>,
    deposit_percent: Option<i64>,
    discount_type: String,
    discount_value: Option<i64>,
    content: Json,
    design: Json,
}

impl Campaign {
    /// `campaignBase`: pre-order on, each setting the campaign's unless the product keeps its own
    /// (`preorder_own`); a blank campaign button text keeps the product's label.
    fn base(&self, own: &Terms, keeps: &[String]) -> Terms {
        let keeps = |f: &str| keeps.iter().any(|k| k == f);
        let button = self.text("buttonText");
        Terms {
            enabled: true,
            ship_date: if keeps("shipping") { own.ship_date } else { self.ship_date },
            ships_in_days: if keeps("shipping") { own.ships_in_days } else { self.ships_in_days },
            limit: if keeps("limit") { own.limit } else { self.limit },
            button_label: match button {
                Some(b) if !keeps("button") => b,
                _ => own.button_label.clone(),
            },
            payment_mode: if keeps("payment") { own.payment_mode.clone() } else { self.payment_mode.clone() },
            deposit_paise: if keeps("payment") { own.deposit_paise } else { self.deposit_paise },
            deposit_percent: if keeps("payment") { own.deposit_percent } else { self.deposit_percent },
        }
    }

    #[cfg(test)]
    fn clone_terms(&self) -> Campaign {
        Campaign {
            limit: self.limit,
            ship_date: self.ship_date,
            ships_in_days: self.ships_in_days,
            payment_mode: self.payment_mode.clone(),
            deposit_paise: self.deposit_paise,
            deposit_percent: self.deposit_percent,
            discount_type: self.discount_type.clone(),
            discount_value: self.discount_value,
            content: self.content.clone(),
            design: self.design.clone(),
        }
    }

    /// A content text, trimmed; None when blank or missing.
    fn text(&self, key: &str) -> Option<String> {
        self.content.get(key).and_then(Json::as_str).map(super::html::js_trim).filter(|t| !t.is_empty()).map(String::from)
    }

    /// `preorderUnitPrice`: its percent (at most 90) or fixed amount off, never below zero.
    fn unit_price(&self, price: i64) -> i64 {
        let value = match self.discount_value {
            Some(v) if v > 0 && self.discount_type != "none" => v,
            _ => return price,
        };
        if self.discount_type == "percentage" {
            let pct = value.min(90);
            // `Math.round` (halves up) of a non-negative product.
            let off = ((price * pct) as f64 / 100.0 + 0.5).floor() as i64;
            return (price - off).max(0);
        }
        (price - value).max(0)
    }

    /// `campaignColours`: only `#rgb` / `#rrggbb`, trimmed.
    fn colours(&self) -> super::Colours {
        let pick = |key: &str| {
            let v = self.design.get(key).and_then(Json::as_str).map(super::html::js_trim)?;
            let hex = v.strip_prefix('#')?;
            ((hex.len() == 3 || hex.len() == 6) && hex.chars().all(|c| c.is_ascii_hexdigit())).then(|| v.to_string())
        };
        super::Colours {
            button_background: pick("buttonBackground"),
            button_text: pick("buttonText"),
            badge_background: pick("badgeBackground"),
            badge_text: pick("badgeText"),
        }
    }
}

/// The Cart drawer app's id in `store.apps`.
const CART_APP: &str = "cart-upsell";

/// `productCartOffers(storeId, productId) != null`, read wide: a live drawer version (A or B)
/// whose product offers name this product (a bundle with items, or a quantity bar). Its offer
/// cards under the buttons are not drawn here, so such a page is Next's
/// (`main-product:cart-offers`); without any, the app adds nothing to the buy box.
fn drawer_offers_name(live: &Json, product: &str) -> bool {
    let po = live.get("productOffers");
    let list = |k: &str| po.and_then(|p| p.get(k)).and_then(Json::as_array).cloned().unwrap_or_default();
    let bundle = list("bundles").iter().any(|b| {
        b.get("productId").and_then(Json::as_str) == Some(product) && b.get("itemIds").and_then(Json::as_array).is_some_and(|i| !i.is_empty())
    });
    let bars = list("breaks").iter().any(|o| o.get("productIds").and_then(Json::as_array).is_some_and(|ids| ids.iter().any(|i| i.as_str() == Some(product))));
    bundle || bars
}

/// Merchandising lists the breadcrumb skips (`CATCH_ALL` in product-fields.ts).
const CATCH_ALL: [&str; 7] = ["all", "frontpage", "best-sellers", "new-arrivals", "sale", "holidays-sale", "preorder"];

fn re(cell: &'static OnceLock<Regex>, src: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(src).unwrap())
}

/// `isAbroad`: a two-letter country other than India.
pub(crate) fn abroad(country: Option<&str>) -> bool {
    let c = country.map(|c| c.trim().to_uppercase()).unwrap_or_default();
    c.len() == 2 && c.bytes().all(|b| b.is_ascii_uppercase()) && c != "IN"
}

/// JavaScript `String(number)` for the values fields hold.
fn js_number(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

/// `scalarText`.
fn scalar_text(v: &Json) -> Option<String> {
    match v {
        Json::String(s) => {
            let t = s.trim();
            (!t.is_empty()).then(|| t.to_string())
        }
        Json::Number(n) => n.as_f64().filter(|f| f.is_finite()).map(js_number),
        Json::Bool(b) => Some(if *b { "Yes" } else { "No" }.to_string()),
        Json::Object(o) if o.contains_key("value") => {
            let head = scalar_text(&o["value"])?;
            match o.get("unit") {
                Some(Json::String(u)) if !u.is_empty() => Some(format!("{head} {}", u.to_lowercase())),
                _ => Some(head),
            }
        }
        _ => None,
    }
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// `stripTags`.
fn strip_tags(html: &str) -> String {
    static BLOCK: OnceLock<Regex> = OnceLock::new();
    static TAG: OnceLock<Regex> = OnceLock::new();
    static LINES: OnceLock<Regex> = OnceLock::new();
    let s = re(&BLOCK, r"(?i)</(p|li|h[1-6]|div)>|<br\s*/?>").replace_all(html, "\n");
    let s = re(&TAG, r"<[^>]*>").replace_all(&s, "");
    let s = s.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'");
    let s = re(&LINES, r"\n{2,}").replace_all(&s, "\n");
    super::html::js_trim(&s).to_string()
}

/// `fieldText`.
fn field_text(f: &FieldData) -> Option<FieldText> {
    if f.kind == "rich_text" {
        if let Json::String(v) = &f.value {
            let text = strip_tags(v);
            return (!text.is_empty()).then(|| FieldText { text, html: v.clone() });
        }
    }
    if let Json::Array(items) = &f.value {
        let items: Vec<String> = items.iter().filter_map(scalar_text).collect();
        if items.is_empty() {
            return None;
        }
        let lis: String = items.iter().map(|i| format!("<li>{}</li>", escape_html(i))).collect();
        return Some(FieldText { text: items.join("\n"), html: format!("<ul>{lis}</ul>") });
    }
    let text = scalar_text(&f.value)?;
    let html = escape_html(&text).replace("\r\n", "<br>").replace('\n', "<br>");
    Some(FieldText { text, html })
}

/// `ratingNumber`: JavaScript `Number(...)` of the value (or its `value`).
fn rating_number(v: &Json) -> Option<f64> {
    let raw = match v {
        Json::Object(o) if o.contains_key("value") => &o["value"],
        other => other,
    };
    match raw {
        Json::Number(n) => n.as_f64().filter(|f| f.is_finite()),
        Json::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                Some(0.0)
            } else {
                t.parse::<f64>().ok().filter(|f| f.is_finite() && !t.contains(['e', 'E', 'i', 'I', 'n', 'N', 'x', 'X']))
            }
        }
        _ => None,
    }
}

/// `productDisplayFields`: `custom` fields as text and HTML, and the imported rating.
fn display_fields(list: &[crate::pages::data::model::MetafieldData]) -> (BTreeMap<String, FieldText>, Option<(f64, i64)>) {
    let mut fields = BTreeMap::new();
    let (mut value, mut count) = (None, None);
    for f in list {
        match (f.namespace.as_str(), f.field.key.as_str()) {
            ("custom", _) => {
                if let Some(shown) = field_text(&f.field) {
                    fields.insert(f.field.key.clone(), shown);
                }
            }
            ("reviews", "rating") => value = rating_number(&f.field.value),
            ("reviews", "rating_count") => count = rating_number(&f.field.value),
            _ => {}
        }
    }
    let rating = match (value, count) {
        (Some(v), Some(c)) if v > 0.0 && c > 0.0 => Some((v.min(5.0), (c + 0.5).floor() as i64)),
        _ => None,
    };
    (fields, rating)
}

/// `parsePaymentSettings` (the parts read here): `None` when the stored value would fail the
/// schema these parts check (Next then reads the defaults: no UPI discount, no EMI).
pub(super) struct Payments {
    pub(super) enabled: Vec<String>,
    manual: Option<(String, f64)>,
    razorpay_emi: bool,
    methods: Option<Vec<(String, bool)>>,
    /// `providers` as stored (each a map of strings), for the EMI providers' fields.
    pub(super) providers: serde_json::Map<String, Json>,
    /// Each adjustment's `value`, by provider (`snapmint`, `velocity`: a fee when above 0).
    pub(super) fees: Vec<(String, f64)>,
}

pub(super) fn payments(raw: Option<&Json>) -> Payments {
    let default = Payments { enabled: vec!["cod".into()], manual: None, razorpay_emi: false, methods: None, providers: serde_json::Map::new(), fees: vec![] };
    let Some(Json::Object(p)) = raw else { return default };
    let enabled = match p.get("enabled") {
        None => vec!["cod".to_string()],
        Some(Json::Array(a)) if a.iter().all(|v| v.as_str().is_some_and(|s| !s.is_empty())) => a.iter().map(|v| v.as_str().unwrap().to_string()).collect(),
        _ => return default,
    };
    let providers_ok = match p.get("providers") {
        None => true,
        Some(Json::Object(m)) => m.values().all(|v| v.as_object().is_some_and(|o| o.values().all(Json::is_string))),
        _ => false,
    };
    if !providers_ok {
        return default;
    }
    let mut manual = None;
    let mut fees = vec![];
    match p.get("adjustments") {
        None => {}
        Some(Json::Object(m)) => {
            for (k, a) in m {
                let Some(o) = a.as_object() else { return default };
                let kind = o.get("type").and_then(Json::as_str);
                let value = o.get("value").and_then(Json::as_f64);
                let label_ok = match o.get("label") {
                    None => true,
                    Some(Json::String(s)) => s.encode_utf16().count() <= 60,
                    _ => false,
                };
                match (kind, value) {
                    (Some(t @ ("fixed" | "percent")), Some(v)) if v.fract() == 0.0 && (-10_000_000.0..=10_000_000.0).contains(&v) && label_ok => {
                        if k == "manual" {
                            manual = Some((t.to_string(), v));
                        }
                        fees.push((k.clone(), v));
                    }
                    _ => return default,
                }
            }
        }
        _ => return default,
    }
    const IDS: [&str; 6] = ["upi", "card", "netbanking", "wallet", "emi", "cod"];
    let methods = match p.get("methods") {
        None => None,
        Some(Json::Array(a)) if a.len() <= 12 => {
            let mut out = Vec::new();
            for m in a {
                match (m.get("id").and_then(Json::as_str), m.get("on").and_then(Json::as_bool)) {
                    (Some(id), Some(on)) if IDS.contains(&id) => out.push((id.to_string(), on)),
                    _ => return default,
                }
            }
            Some(out)
        }
        _ => return default,
    };
    let razorpay_emi = p.get("providers").and_then(|v| v.pointer("/razorpay/enableEmi")).and_then(Json::as_str) == Some("true");
    let providers = p.get("providers").and_then(Json::as_object).cloned().unwrap_or_default();
    Payments { enabled, manual, razorpay_emi, methods, providers, fees }
}

/// `checkoutMethodsOf(payments)`'s EMI row is on (before the row existed: Razorpay's EMI switch).
pub(super) fn emi_method_on(p: &Payments) -> bool {
    match &p.methods {
        Some(saved) if !saved.is_empty() => saved.iter().find(|(id, _)| id == "emi").is_some_and(|(_, on)| *on),
        _ => p.razorpay_emi,
    }
}

/// `gatewayOffersEmi`.
fn offers_emi(p: &Payments) -> bool {
    if !p.enabled.iter().any(|e| e == "razorpay" || e == "cashfree") {
        return false;
    }
    // `checkoutMethodsOf` keeps the first of each id; EMI missing is off.
    emi_method_on(p)
}

/// `storeUpiDiscount`.
fn upi_discount(p: &Payments) -> Option<UpiDiscount> {
    let (kind, value) = p.manual.clone()?;
    (p.enabled.iter().any(|e| e == "manual") && value < 0.0).then_some(UpiDiscount { kind, value })
}

/// The cart page's payment parts from `store.payments`: `storeCartMethods` (the method row's ids
/// that are on, cash on delivery only while it is enabled, the rest only with a gateway) and
/// `storeUpiDiscount` (type, value).
pub fn cart_payments(raw: Option<&Json>) -> (Vec<String>, Option<(String, f64)>) {
    let p = payments(raw);
    const DEFAULTS: [(&str, bool); 6] = [("upi", true), ("card", true), ("netbanking", true), ("wallet", false), ("emi", false), ("cod", false)];
    let row: Vec<(String, bool)> = match &p.methods {
        Some(saved) if !saved.is_empty() => {
            let mut out: Vec<(String, bool)> = vec![];
            for (id, on) in saved {
                if !out.iter().any(|(x, _)| x == id) {
                    out.push((id.clone(), *on));
                }
            }
            for (id, _) in DEFAULTS {
                if !out.iter().any(|(x, _)| x == id) {
                    out.push((id.to_string(), false));
                }
            }
            out
        }
        _ => DEFAULTS
            .iter()
            .map(|(id, on)| {
                let on = match *id {
                    "cod" => p.enabled.iter().any(|e| e == "cod"),
                    "emi" => p.razorpay_emi,
                    _ => *on,
                };
                (id.to_string(), on)
            })
            .collect(),
    };
    let gateway = p.enabled.iter().any(|e| e == "razorpay" || e == "cashfree");
    let methods = row
        .into_iter()
        .filter(|(id, on)| *on && if id == "cod" { p.enabled.iter().any(|e| e == "cod") } else { gateway })
        .map(|(id, _)| id)
        .collect();
    (methods, upi_discount(&p).map(|u| (u.kind, u.value)))
}

/// The buy box's data, or why Next draws it.
#[allow(clippy::too_many_arguments)]
pub async fn load(
    tx: &Tx<'_>,
    store: Uuid,
    handle: &str,
    props: &Json,
    pricing: Option<&crate::pages::data::pricing::MarketPricing>,
    country: Option<&str>,
    installed: &[String],
    theme_id: Uuid,
    theme_settings: &Json,
    who: super::breaks::Who<'_>,
) -> Result<Result<Loaded, &'static str>, AnyErr> {
    load_as(tx, store, handle, props, pricing, country, installed, theme_id, theme_settings, who, false).await
}

/// A Blocks kit Product's chosen product (`loadProductDetail`: `getProductByHandle` without the
/// store's pre-order note, inside `KitProductScope`): the same product data, with none of what
/// only the product page sells with (`selling`: UPI line, EMI strip, Quantity breaks; its rating
/// and fields; the apps the product page waits on). `not-found` when there is no such product.
pub async fn load_chosen(
    tx: &Tx<'_>,
    store: Uuid,
    handle: &str,
    pricing: Option<&crate::pages::data::pricing::MarketPricing>,
    country: Option<&str>,
    theme_id: Uuid,
    theme_settings: &Json,
) -> Result<Result<Loaded, &'static str>, AnyErr> {
    let props = serde_json::json!({ "showDescription": false, "galleryLayout": "rail" });
    let who = super::breaks::Who { visitor: None, bot: true };
    load_as(tx, store, handle, &props, pricing, country, &[], theme_id, theme_settings, who, true).await
}

#[allow(clippy::too_many_arguments)]
async fn load_as(
    tx: &Tx<'_>,
    store: Uuid,
    handle: &str,
    props: &Json,
    pricing: Option<&crate::pages::data::pricing::MarketPricing>,
    country: Option<&str>,
    installed: &[String],
    theme_id: Uuid,
    theme_settings: &Json,
    who: super::breaks::Who<'_>,
    chosen: bool,
) -> Result<Result<Loaded, &'static str>, AnyErr> {
    // A shopper abroad sees no EMI or UPI (Indian ways to pay); a market's prices convert.
    let is_abroad = abroad(Some(country.unwrap_or("IN")));
    if pricing.is_some_and(|p| !super::html::market_money_known(p)) {
        return Ok(Err("main-product:rust-currency"));
    }
    let srow = tx.query("select money_format, payments, preorder from store where id = $1", &[&store]).await?;
    let money_format: Option<String> = srow.first().and_then(|r| r.get(0));
    let pay = payments(srow.first().and_then(|r| r.get::<_, Option<Json>>(1)).as_ref());
    let (store_note, keep_days) = store_preorder(srow.first().and_then(|r| r.get::<_, Option<Json>>(2)).as_ref());
    // `loadProductDetail` asks `getProductByHandle` without the store's note.
    let store_note = if chosen { None } else { store_note };

    let sql = format!(
        "select p.id, p.handle, p.title, p.vendor, p.product_type, p.description::text, p.launch_at, p.preorder_enabled, p.preorder_limit, \
         p.preorder_own, p.preorder_campaign_id, p.seo_title, p.seo_description, p.is_gift_card, {}, \
         p.preorder_ship_date, p.preorder_ships_in_days, p.preorder_button_label, p.preorder_payment_mode, p.preorder_deposit_paise, \
         p.preorder_deposit_percent, p.preorder_note \
         from product p where p.handle = $1 and p.status = 'active'",
        sold_in_catalog("p.id")
    );
    let rows = tx.query(&sql, &[&handle]).await?;
    let Some(p) = rows.first() else { return Ok(Err("not-found")) };
    let id: Uuid = p.get(0);
    let found_handle: String = p.get(1);
    // Only the exact handle: an old link's ASCII slug finds the product on Next's page.
    if found_handle != handle {
        return Ok(Err("main-product:handle"));
    }
    // The Cart drawer app's offer cards for this product (`belowBuy`) are React's.
    if installed.iter().any(|a| a == CART_APP) {
        let live = tx.query("select live from cart_drawer where role in ('a', 'b') and live is not null", &[]).await?;
        if live.iter().any(|r| drawer_offers_name(&r.get::<_, Json>(0), &id.to_string())) {
            return Ok(Err("main-product:cart-offers"));
        }
    }
    // Back in stock: its campaign on this product (`backInStockContext`), for the sold-out form.
    let notify = if installed.iter().any(|a| a == super::notify::APP_ID) { super::notify::load(tx, store, id).await? } else { None };
    let title: String = p.get(2);
    let vendor: Option<String> = p.get(3);
    let product_type: Option<String> = p.get(4);
    let description: Option<String> = p.get(5);
    let launch_at: Option<DateTime<Utc>> = p.get(6);
    let pre_enabled: bool = p.get(7);
    let pre_limit: Option<i64> = p.get::<_, Option<i32>>(8).map(i64::from);
    let pre_own: Vec<String> = p.get(9);
    let campaign_id: Option<Uuid> = p.get(10);
    let seo_title: Option<String> = p.get(11);
    let seo_description: Option<String> = p.get(12);
    let gift_card: bool = p.get(13);
    let sold_here: bool = p.get(14);
    let own_terms = Terms {
        enabled: pre_enabled,
        ship_date: p.get(15),
        ships_in_days: p.get::<_, Option<i32>>(16).map(i64::from),
        limit: pre_limit,
        button_label: p.get(17),
        payment_mode: p.get(18),
        deposit_paise: p.get::<_, Option<i32>>(19).map(i64::from),
        deposit_percent: p.get::<_, Option<i32>>(20).map(i64::from),
    };
    let product_note: Option<String> = p.get(21);
    let launched = launch_at.is_none_or(|t| Utc::now() >= t);

    // Its pre-order campaign, when it sells on the online store now (`storefrontCampaigns`).
    let campaign: Option<Campaign> = match campaign_id {
        None => None,
        Some(c) => tx
            .query(
                "select status, channels, \"limit\", ship_date, ships_in_days, payment_mode, deposit_paise, deposit_percent, \
                 discount_type, discount_value, content, design from preorder_campaign where id = $1 limit 1",
                &[&c],
            )
            .await?
            .first()
            .filter(|r| r.get::<_, String>(0) == "active" && r.get::<_, Vec<String>>(1).iter().any(|x| x == "online_store"))
            .map(|r| Campaign {
                limit: r.get::<_, Option<i32>>(2).map(i64::from),
                ship_date: r.get(3),
                ships_in_days: r.get::<_, Option<i32>>(4).map(i64::from),
                payment_mode: r.get(5),
                deposit_paise: r.get::<_, Option<i32>>(6).map(i64::from),
                deposit_percent: r.get::<_, Option<i32>>(7).map(i64::from),
                discount_type: r.get(8),
                discount_value: r.get::<_, Option<i32>>(9).map(i64::from),
                content: r.get(10),
                design: r.get(11),
            }),
    };
    let campaign_limit: Option<Option<i64>> = campaign.as_ref().map(|c| c.limit);
    let own_limit = pre_own.iter().any(|f| f == "limit");
    // `resolvePreorderSettings` (enabled, limit) with the campaign's base.
    let pre_of = |over: Option<&Json>| -> (bool, Option<i64>) {
        let (enabled, limit) = match campaign_limit {
            Some(cl) => (true, if own_limit { pre_limit } else { cl }),
            None => (pre_enabled, pre_limit),
        };
        let Some(o) = over.filter(|o| !o.is_null()) else { return (enabled, limit) };
        let off = o.get("enabled") == Some(&Json::Bool(false));
        (enabled && !off, o.get("limit").and_then(Json::as_f64).map(|f| f as i64).or(limit))
    };

    let images = tx
        .query(
            "select m.url, m.alt, m.content_type, m.variants, m.width, m.compact_url, m.thumbhash from product_media pm inner join media m on m.id = pm.media_id \
             where pm.product_id = $1 order by pm.position asc",
            &[&id],
        )
        .await?;
    let mut plain_images = Vec::new();
    for r in &images {
        let variants: Option<Json> = r.get(3);
        let variants = match variants {
            None | Some(Json::Null) => None,
            Some(v) => match serde_json::from_value(v) {
                Ok(m) => Some(m),
                Err(_) => return Ok(Err("main-product:rust-media")),
            },
        };
        plain_images.push(PlainImage { url: r.get(0), alt: r.get(1), content_type: r.get(2), variants, width: r.get::<_, Option<i32>>(4).map(i64::from), compact_url: r.get(5), thumbhash: r.get(6) });
    }

    let options = tx.query("select id, name from product_option where product_id = $1 order by position asc", &[&id]).await?;
    let option_ids: Vec<Uuid> = options.iter().map(|r| r.get(0)).collect();
    let values = if option_ids.is_empty() {
        vec![]
    } else {
        tx.query("select id, option_id, value from product_option_value where option_id = any($1) order by position asc", &[&option_ids]).await?
    };
    let vs = tx
        .query(
            "select v.id, v.title, v.sku, v.barcode, v.price_paise, v.mrp_paise, ss.on_hand, ss.reserved, v.track_inventory, m.url, v.preorder_override \
             from variant v \
             left join (select variant_id, sum(on_hand)::int as on_hand, sum(reserved)::int as reserved from inventory_level where fulfils_online = true group by variant_id) ss \
               on ss.variant_id = v.id \
             left join media m on m.id = v.media_id \
             where v.product_id = $1 and v.archived_at is null and v.hidden_on_store = false order by v.position asc",
            &[&id],
        )
        .await?;
    let vids: Vec<Uuid> = vs.iter().map(|r| r.get(0)).collect();
    let (links, variant_images) = if vids.is_empty() {
        (vec![], vec![])
    } else {
        (
            tx.query("select variant_id, option_value_id from variant_option_value where variant_id = any($1)", &[&vids]).await?,
            tx.query(
                "select vm.variant_id, m.url from variant_media vm inner join media m on m.id = vm.media_id where vm.variant_id = any($1) order by vm.position asc",
                &[&vids],
            )
            .await?,
        )
    };
    let used: HashSet<Uuid> = links.iter().map(|l| l.get(1)).collect();
    let shown = |vid: &Uuid| used.contains(vid) || (links.is_empty() && !vs.is_empty());

    struct V {
        id: Uuid,
        title: String,
        price: Option<i64>,
        mrp: Option<i64>,
        available: i64,
        purchasable: bool,
        pre: bool,
        room: Option<i64>,
        over: Option<Json>,
        image: Option<String>,
        ld: LdVariant,
    }
    let mut list: Vec<V> = Vec::new();
    for r in &vs {
        let on_hand: Option<i64> = r.get::<_, Option<i32>>(6).map(i64::from);
        let reserved: Option<i64> = r.get::<_, Option<i32>>(7).map(i64::from);
        let track: bool = r.get(8);
        let over: Option<Json> = r.get(10);
        let available = if track { (on_hand.unwrap_or(0) - reserved.unwrap_or(0)).max(0) } else { 999 };
        let price: Option<i64> = r.get::<_, Option<i32>>(4).map(i64::from);
        let (pre, limit) = pre_of(over.as_ref());
        // `purchasableFor`.
        let beyond = available > 0
            || (pre && match limit {
                None => true,
                Some(l) => (reserved.unwrap_or(0) - on_hand.unwrap_or(0)).max(0) < l,
            });
        // `preorderRoom`: units left under the limit beyond stock; None when unlimited or off.
        let room = match limit {
            Some(l) if track && pre => Some((l - (reserved.unwrap_or(0) - on_hand.unwrap_or(0)).max(0)).max(0)),
            _ => None,
        };
        list.push(V {
            id: r.get(0),
            title: r.get(1),
            price,
            mrp: r.get::<_, Option<i32>>(5).map(i64::from),
            available,
            purchasable: sold_here && price.is_some() && launched && beyond,
            pre,
            room,
            over,
            image: r.get(9),
            ld: LdVariant { sku: r.get(2), barcode: r.get(3) },
        });
    }
    // The product's pre-order switch, from the first variant that sells on pre-order.
    let first = list.iter().find(|v| v.purchasable && v.pre).or_else(|| list.iter().find(|v| v.purchasable)).or(list.first());
    let preorder = match first {
        Some(v) => v.pre,
        None => pre_of(None).0,
    };
    // The pre-order's words from the first variant's terms (`getProductByHandle`).
    let now = Utc::now();
    let (plain_preorder, ship_iso) = if preorder {
        let base = match &campaign {
            Some(c) => c.base(&own_terms, &pre_own),
            None => own_terms.with(None),
        };
        let terms = base.with(first.and_then(|v| v.over.as_ref()));
        let ship = terms.ship(now);
        let first_price = first.and_then(|v| v.price);
        // The campaign's pre-order price after its discount (#143), at the first variant's price;
        // deposits are a share of it.
        let pre_price = match (&campaign, first_price) {
            (Some(c), Some(p)) => Some(c.unit_price(p)),
            _ => None,
        };
        let deposit = pre_price.or(first_price).and_then(|base| terms.deposit(base));
        // `campaignNoteSource`: the product's own note when it keeps one, else the campaign's.
        let note_source = match &campaign {
            Some(c) if !pre_own.iter().any(|f| f == "note") => {
                c.text("productNote").or_else(|| product_note.as_deref().map(super::html::js_trim).filter(|n| !n.is_empty()).map(String::from))
            }
            _ => product_note.as_deref().map(super::html::js_trim).filter(|n| !n.is_empty()).map(String::from),
        };
        let pre = super::Preorder {
            button_label: terms.button_label.clone(),
            ship_date: ship.map(super::date_ist),
            note: super::preorder_note_text(note_source.as_deref(), store_note.as_deref(), ship),
            non_refundable_days: if deposit.is_some() { keep_days } else { None },
            deposit,
            badge_text: campaign.as_ref().and_then(|c| c.text("badgeText")),
            price_paise: pre_price.filter(|p| Some(*p) != first_price),
            colours: campaign.as_ref().map(Campaign::colours),
        };
        (Some(pre), ship.map(|d| d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()))
    } else {
        (None, None)
    };

    // `loadProductPageExtras`.
    let data = source::metafields(tx, "product", &[id]).await?;
    let (fields_raw, rating) = display_fields(data.metafields.get(&id).map(Vec::as_slice).unwrap_or(&[]));
    // A Product block sends neither the fields nor a rating (`rating={null}`, `fields: undefined`).
    let (fields_raw, rating) = if chosen { (Default::default(), None) } else { (fields_raw, rating) };
    let collections = tx
        .query(
            "select c.handle, c.title from collection_product cp inner join collection c on c.id = cp.collection_id \
             where cp.product_id = $1 and c.status = 'active' order by c.title asc",
            &[&id],
        )
        .await?;
    let brand = vendor.as_deref().map(|v| v.trim().to_lowercase()).filter(|v| !v.is_empty());
    let crumb = brand
        .as_ref()
        .and_then(|b| collections.iter().find(|c| c.get::<_, String>(1).trim().to_lowercase() == *b))
        .or_else(|| collections.iter().find(|c| !CATCH_ALL.contains(&c.get::<_, String>(0).as_str())))
        .or(collections.first())
        .map(|c| Crumb { title: c.get(1), url: format!("/collections/{}", c.get::<_, String>(0)) });

    // The Reviews app's published figure for the stars, else the imported one, and its first
    // reviews for the structured data (`productReviews`).
    let (rating, reviews) = if installed.iter().any(|a| a == super::reviews::APP_ID) {
        match super::reviews::load(tx, id).await? {
            Ok((Some(r), list)) => (Some(r), list),
            Ok((None, list)) => (rating, list),
            Err(why) => return Ok(Err(why)),
        }
    } else {
        (rating, vec![])
    };
    let mut settings = match plain_settings(props, rating) {
        Ok(s) => s,
        Err(why) => return Ok(Err(why)),
    };
    // Indian GST is inside rupee prices: an export price abroad carries no tax note (#210).
    if pricing.is_some_and(|p| p.currency != "INR") {
        settings.show_tax_note = false;
    }
    if is_abroad {
        settings.show_payment_signals = false;
    }
    if let Some(why) = unsupported(&settings) {
        return Ok(Err(why));
    }
    // The line under the price shows where the theme's EMI offers embed puts it (React sets the
    // box's `showEmiHint` to this): the older built-in hint before the app is installed, else the
    // app's widget.
    let emi_app = installed.iter().any(|a| a == super::emi::APP_ID);
    let emi_under = super::emi::under_price(tx, theme_id, theme_settings).await?;
    if !chosen && !is_abroad && !emi_app && offers_emi(&pay) && emi_under {
        return Ok(Err("main-product:emi-hint"));
    }
    let emi = if emi_app && emi_under && !is_abroad {
        let upi = upi_discount(&pay);
        match super::emi::load(tx, &title, &pay, id, installed, upi.as_ref().map(|u| (u.kind.as_str(), u.value))).await? {
            Ok(e) => e,
            Err(why) => return Ok(Err(why)),
        }
    } else {
        None
    };
    // The UPI price is one of the app's offers then: no "… with UPI" line under the price.
    let upi_in_offers = emi.as_ref().is_some_and(|e| e.deals.as_ref().is_some_and(|d| d.upi.is_some()));
    if upi_in_offers {
        settings.show_payment_signals = false;
    }
    // EMI tiles stay in rupees at the rupee price in a market (React's `EmiOffers` too); abroad
    // they hide.
    // `policyPanels`: Returns, then Shipping, for published policies.
    let published: HashSet<String> = tx
        .query("select handle from page where handle = any($1) and published_at is not null", &[&vec!["shipping-policy", "refund-policy"]])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    let mut panels = Vec::new();
    if published.contains("refund-policy") {
        panels.push(PolicyPanel {
            title: "Returns & refunds".into(),
            text: "How to return or exchange an item, and when refunds reach you.".into(),
            href: "/policies/refund-policy".into(),
            link_label: "Read the returns policy".into(),
        });
    }
    if published.contains("shipping-policy") {
        panels.push(PolicyPanel {
            title: "Shipping & delivery".into(),
            text: "Delivery times, charges and cash on delivery are in our shipping policy.".into(),
            href: "/policies/shipping-policy".into(),
            link_label: "Read the shipping policy".into(),
        });
    }

    let mut fields = BTreeMap::new();
    for (k, f) in fields_raw {
        let html = match super::sanitize::rich(&f.html) {
            Some(h) => h,
            None => return Ok(Err(super::settings::UNSURE)),
        };
        fields.insert(k, FieldText { text: f.text, html });
    }
    let plain_options: Vec<PlainOption> = options
        .iter()
        .map(|o| {
            let oid: Uuid = o.get(0);
            PlainOption {
                id: oid.to_string(),
                name: o.get(1),
                values: values
                    .iter()
                    .filter(|v| v.get::<_, Uuid>(1) == oid && shown(&v.get::<_, Uuid>(0)))
                    .map(|v| OptionValue { id: v.get::<_, Uuid>(0).to_string(), value: v.get(2) })
                    .collect(),
            }
        })
        .filter(|o| !o.values.is_empty())
        .collect();
    let variants: Vec<PlainVariant> = list
        .iter()
        .map(|v| {
            let listed: Vec<String> = variant_images.iter().filter(|r| r.get::<_, Uuid>(0) == v.id).map(|r| r.get(1)).collect();
            PlainVariant {
                id: v.id.to_string(),
                title: v.title.clone(),
                price_paise: v.price,
                mrp_paise: v.mrp,
                available: v.available,
                purchasable: v.purchasable,
                option_value_ids: links.iter().filter(|l| l.get::<_, Uuid>(0) == v.id).map(|l| l.get::<_, Uuid>(1).to_string()).collect(),
                image_url: v.image.clone(),
                image_urls: if listed.is_empty() { v.image.clone().into_iter().collect() } else { listed },
                preorder: v.pre,
                preorder_room: v.room,
            }
        })
        .collect();
    let ld = list.iter().map(|v| v.ld.clone()).collect();
    let product = PlainProduct {
                id: id.to_string(),
                handle: found_handle,
                title,
                vendor,
                product_type,
                collection: crumb,
                images: plain_images,
                options: plain_options,
                variants,
                fields,
            };
    // `productBreaks` (under an A/B test the visitor's version) and the theme's embed look.
    let mut visit = None;
    let breaks = match super::breaks::load(
        tx,
        installed,
        super::breaks::ProductFacts { id, gift_card, product: &product },
        super::breaks::ThemeFacts { theme_id, settings: theme_settings },
        who,
        &mut visit,
    )
    .await?
    {
        Ok(b) => b,
        Err(why) => return Ok(Err(why)),
    };
    // In a market the cards convert every amount, a catalog's fixed prices summed per line; with
    // a currency the page cannot word (rupees) fixed prices are React's, and a currency whose
    // locale the island cannot name is Next's.
    if let Some(b) = &breaks {
        if super::breaks::fixed_price(b, pricing) && pricing.is_some_and(|p| !crate::pages::data::pricing::is_currency(&p.currency)) {
            return Ok(Err("main-product:market-breaks-fixed"));
        }
        if pricing.is_some_and(|p| super::breaks::market_json(p, &[]).is_none()) {
            return Ok(Err("main-product:rust-currency"));
        }
    }
    // A sold-out variant's form with a part this port does not draw (WhatsApp, newsletter).
    if let Some(why) = notify.as_ref().and_then(super::notify::Notify::unsupported) {
        if product.variants.iter().any(|v| !v.purchasable) {
            return Ok(Err(why));
        }
    }
    Ok(Ok(Loaded {
        input: Input {
            product,
            settings,
            upi_discount: if chosen || is_abroad || upi_in_offers { None } else { upi_discount(&pay) },
            money_format,
            policy_panels: if chosen { vec![] } else { panels },
            launch: super::Launch::of(launch_at, Utc::now()),
            preorder: plain_preorder,
            pricing: pricing.cloned(),
            not_sold_here: !sold_here,
        },
        rating,
        reviews,
        product_id: id,
        description: description.unwrap_or_default(),
        seo_title,
        seo_description,
        ld,
        breaks,
        visit,
        emi,
        preorder_on: preorder,
        preorder_ship_iso: ship_iso,
        notify,
    }))
}

#[cfg(test)]
mod tests {
    /// The Cart drawer app hands back only a product its live offers name.
    #[test]
    fn drawer_offers_name_the_product() {
        use serde_json::json;
        let p = "01a1a2b9-56cc-751c-964a-3256fe14ec7b";
        assert!(!drawer_offers_name(&json!({}), p));
        assert!(!drawer_offers_name(&json!({ "productOffers": { "bundles": [{ "productId": p, "itemIds": [] }], "breaks": [] } }), p));
        assert!(drawer_offers_name(&json!({ "productOffers": { "bundles": [{ "productId": p, "itemIds": ["x"] }] } }), p));
        assert!(drawer_offers_name(&json!({ "productOffers": { "breaks": [{ "productIds": ["y", p] }] } }), p));
        assert!(!drawer_offers_name(&json!({ "productOffers": { "breaks": [{ "productIds": ["y"] }] } }), p));
    }

    use super::*;
    use serde_json::json;

    #[test]
    fn field_texts() {
        let f = |kind: &str, value: Json| FieldData { key: "k".into(), kind: kind.into(), list: false, measure: None, value };
        let t = field_text(&f("single_line_text_field", json!("  PAW3395 "))).unwrap();
        assert_eq!((t.text.as_str(), t.html.as_str()), ("PAW3395", "PAW3395"));
        let t = field_text(&f("weight", json!({"value": 54, "unit": "G"}))).unwrap();
        assert_eq!(t.text, "54 g");
        let t = field_text(&f("list.single_line_text_field", json!(["Pad", "Cloth & co"]))).unwrap();
        assert_eq!(t.html, "<ul><li>Pad</li><li>Cloth &amp; co</li></ul>");
        let t = field_text(&f("rich_text", json!("<p>One</p><p>Two &amp; three</p>"))).unwrap();
        assert_eq!(t.text, "One\nTwo & three");
        let t = field_text(&f("multi_line_text_field", json!("a\nb<"))).unwrap();
        assert_eq!(t.html, "a<br>b&lt;");
        assert_eq!(rating_number(&json!({"value": "4.6", "scale_max": "5"})), Some(4.6));
        assert_eq!(js_number(4.5), "4.5");
    }

    #[test]
    fn payment_reads() {
        let p = payments(Some(&json!({"enabled": ["razorpay", "manual"], "adjustments": {"manual": {"type": "percent", "value": -3}}})));
        assert_eq!(upi_discount(&p).map(|u| u.value), Some(-3.0));
        assert!(!offers_emi(&p));
        let p = payments(Some(&json!({"enabled": ["razorpay"], "methods": [{"id": "emi", "on": true}]})));
        assert!(offers_emi(&p));
        // A broken adjustment fails the whole schema: defaults.
        let p = payments(Some(&json!({"enabled": ["manual"], "adjustments": {"manual": {"type": "percent", "value": -3.5}}})));
        assert!(upi_discount(&p).is_none());
        assert!(abroad(Some("ae")) && !abroad(Some("IN")) && !abroad(Some("xyz")));
    }

    #[test]
    fn campaign_terms() {
        let own = Terms {
            enabled: false,
            ship_date: None,
            ships_in_days: Some(5),
            limit: Some(3),
            button_label: "Pre-order".into(),
            payment_mode: "full".into(),
            deposit_paise: None,
            deposit_percent: None,
        };
        let c = Campaign {
            limit: Some(50),
            ship_date: None,
            ships_in_days: Some(20),
            payment_mode: "percentage".into(),
            deposit_paise: None,
            deposit_percent: Some(25),
            discount_type: "percentage".into(),
            discount_value: Some(15),
            content: serde_json::json!({"buttonText": "  Reserve ", "badgeText": "  ", "productNote": " Soon "}),
            design: serde_json::json!({"buttonBackground": " #112233 ", "buttonText": "red", "badgeBackground": "#abc", "badgeText": "#abcd"}),
        };
        let t = c.base(&own, &[]);
        assert!(t.enabled);
        assert_eq!((t.ships_in_days, t.limit, t.button_label.as_str(), t.payment_mode.as_str(), t.deposit_percent), (Some(20), Some(50), "Reserve", "percentage", Some(25)));
        let kept = c.base(&own, &["shipping".into(), "button".into(), "payment".into(), "limit".into()]);
        assert_eq!((kept.ships_in_days, kept.limit, kept.button_label.as_str(), kept.payment_mode.as_str()), (Some(5), Some(3), "Pre-order", "full"));
        // `preorderUnitPrice`: 15% off, halves up; at most 90%; a fixed amount never below zero.
        assert_eq!(c.unit_price(235_299), 200_004);
        let most = Campaign { discount_value: Some(95), ..c.clone_terms() };
        assert_eq!(most.unit_price(10_000), 1_000);
        let fixed = Campaign { discount_type: "fixed".into(), discount_value: Some(50_000), ..c.clone_terms() };
        assert_eq!((fixed.unit_price(80_000), fixed.unit_price(30_000)), (30_000, 0));
        let none = Campaign { discount_type: "none".into(), ..c.clone_terms() };
        assert_eq!(none.unit_price(80_000), 80_000);
        assert_eq!(c.text("buttonText").as_deref(), Some("Reserve"));
        assert_eq!(c.text("badgeText"), None);
        let k = c.colours();
        assert_eq!(
            (k.button_background.as_deref(), k.button_text.as_deref(), k.badge_background.as_deref(), k.badge_text.as_deref()),
            (Some("#112233"), None, Some("#abc"), None)
        );
    }

    #[test]
    fn preorder_reads() {
        assert_eq!(store_preorder(None), (None, None));
        assert_eq!(store_preorder(Some(&json!({"note": "  Soon  ", "unpaidAction": "cancel_keep"}))), (Some("Soon".into()), Some(10)));
        assert_eq!(store_preorder(Some(&json!({"note": "x", "unpaidAction": "cancel_keep", "payWithinDays": 7}))), (Some("x".into()), Some(7)));
        // A field that breaks the schema gives the defaults.
        assert_eq!(store_preorder(Some(&json!({"note": "x", "reminderDays": [1, 2, 3]}))), (None, None));
        assert_eq!(store_preorder(Some(&json!({"note": "x", "payWithinDays": 0}))), (None, None));
        let t = Terms {
            enabled: true,
            ship_date: None,
            ships_in_days: Some(10),
            limit: None,
            button_label: "Pre-order".into(),
            payment_mode: "percentage".into(),
            deposit_paise: None,
            deposit_percent: Some(25),
        };
        let d = t.deposit(249_900).unwrap();
        assert_eq!((d.pay_now_paise, d.pay_later_paise), (62_500, 187_400));
        let o = t.with(Some(&json!({"enabled": false, "buttonLabel": "Reserve", "paymentMode": "fixed", "depositPaise": 50000, "shipDate": "2027-01-30"})));
        assert!(!o.enabled);
        assert_eq!(o.button_label, "Reserve");
        assert_eq!(o.deposit(249_900).map(|d| d.pay_now_paise), Some(50_000));
        assert_eq!(o.ship(Utc::now()).map(super::super::date_ist).as_deref(), Some("30 Jan 2027"));
        let full = t.with(Some(&json!({"paymentMode": "full"})));
        assert!(full.deposit(100).is_none());
    }
}
