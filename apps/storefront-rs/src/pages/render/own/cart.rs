//! The cart page's `MainCart` (`apps/storefront/src/app/-s/[storeId]/cart/cart-contents.tsx`) on
//! a plain page. Next has no plain version of this page: this is a port of the React page's
//! server HTML, empty (`empty_html`) or with lines (`html`, React's `CartContentsView`, checked
//! byte for byte on `testdata/cart_cases.json` from `tools/page_parity/gen_cart_page.tsx`).
//!
//! The parts React makes live (the quantity steppers and Remove, the discount code field, the
//! order note and the checkout links that carry a typed code) are one small script (`island`)
//! posting to Next's `/theme-actions/` (`cart-quantity`, `discount-apply`, `discount-remove`):
//! the same server actions React's page calls, so the cart changes exactly as there. It reloads
//! the page after a change, as React's `revalidatePath('/cart')` redraws it.
//!
//! `load` reads what `CartContents` reads, or says why Next draws the page:
//! - `cart:reprice`: `getCart`'s re-price write (`repriceCartLines`, the same write the Rust cart
//!   actions run, `actions::cart::get_cart`) failed or could not get a connection, or after it
//!   the cart still reads as needing one (Rust's read of the re-price disagrees with the write).
//! - `cart:preorder`: a pre-order line whose variant override has a ship date or days Rust
//!   reads differently from JavaScript's `new Date` (anything but an ISO time or a plain date).
//! - `cart:emi`: the EMI & pay later app's settings are in a shape Rust is unsure of (its line,
//!   `emi::line`, is drawn on both pages);
//!   `cart:emi-staff`: Velocity on its Sandbox keys (React shows it to staff only).
//! - `cart:discount`: the discount view's own fallback (`cartDiscountView` parts not ported).
//! - Markets: a subfolder market in rupees keeps "Continue shopping" in the market; a country
//!   abroad draws React's abroad cart (no UPI or EMI, the abroad ways to pay, no free shipping
//!   hint). A market with its own pricing (`MarketPricing`: another currency, or rupees with an
//!   adjustment) draws every amount as React's `useFormatPaise` / `useFormatCart` do (`Money`).
//!   `cart:market` is left only for a currency the money writer cannot word as Node does.
//! - `cart:settings`: Theme settings → Cart in a shape the theme schema would refuse.
use super::super::main_product::html::{esc, icon, store_money};
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde::Deserialize;
use serde_json::Value as Json;
use std::collections::HashMap;
use uuid::Uuid;

/// `CartContents` with no cart, or no lines in an open one. `collections`: the back-to-shop link
/// in the shopper's market (`marketPath(prefix, '/collections')`; Rust draws no subfolder market).
pub fn empty_html(collections: &str) -> String {
    format!(
        "<section class=\"section-cart page-width\"><h1 class=\"cart-page__title\">Cart</h1><div class=\"empty-state\"><span class=\"empty-state__icon\" aria-hidden=\"true\">{}</span><p class=\"empty-state__title\">Your cart is empty</p><p class=\"empty-state__body\">Find something worth gliding on.</p><a href=\"{}\" class=\"btn btn--primary empty-state__action\">Continue shopping</a></div></section>",
        icon("bag", 20),
        esc(collections)
    )
}

/// The head: `cartContent.title`, `NO_INDEX` (noindex, nofollow).
pub fn seo() -> super::OwnSeo {
    super::OwnSeo {
        title: "Your cart".into(),
        description: None,
        canonical: String::new(),
        json_ld: None,
        og_type: "website",
        extra_head: String::new(),
        images: None,
        noindex: true,
        noindex_follow: false,
    }
}

// ---- The page's data ----

/// One line as `getCart` shows it (`CartLineView`, the fields the page reads).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageLine {
    pub id: String,
    pub variant: String,
    pub handle: String,
    pub title: String,
    pub variant_title: String,
    pub image_url: Option<String>,
    /// The picture's copies (`media.variants`), for `lineThumb`.
    pub image_variants: Option<Json>,
    pub quantity: i64,
    pub unit_paise: i64,
    /// `available`: what the stepper may reach.
    pub available: i64,
    /// `saleEndedFromPaise` is set: the price went up since it was added.
    pub sale_ended: bool,
    /// A deal's gift or add-on (`dealExtra.kind`).
    pub extra: Option<String>,
    /// `listPricePaise`: the variant's own price, for a gift or add-on's struck price.
    pub list_paise: i64,
    /// A pre-order line (`preorder`): its campaign's badge words and colours, and its note.
    #[serde(default)]
    pub preorder: Option<LinePreorder>,
}

/// `preorderBadge`, `preorderColours` (badge part) and `preorderNote` of a pre-order line.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinePreorder {
    /// The campaign's badge words; None shows "Pre-order".
    pub badge: Option<String>,
    pub note: Option<String>,
    /// `campaignColours(design)`, only where the campaign has badge words.
    #[serde(default)]
    pub badge_background: Option<String>,
    #[serde(default)]
    pub badge_text: Option<String>,
}

/// `cartContent.preorder`: a pre-order line's badge without campaign words.
pub const PREORDER_BADGE: &str = "Pre-order";

impl PageLine {
    pub(crate) fn line_paise(&self) -> i64 {
        self.quantity * self.unit_paise
    }
}

/// `CartLineBreak`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Break {
    pub items: f64,
    pub percent: Option<f64>,
    pub saved_paise: f64,
    pub group_saved_paise: f64,
}

/// `CartNudge`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Nudge {
    pub needed: f64,
    #[serde(default)]
    pub gift_needed: Option<f64>,
    pub product: Option<String>,
    pub percent: Option<f64>,
    pub amount_paise: f64,
}

/// `CartDiscountView`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Discount {
    pub label: String,
    pub code: Option<String>,
    pub amount_paise: f64,
    pub free_shipping: bool,
    pub code_rejected: Option<String>,
    #[serde(default)]
    pub breaks: Option<HashMap<String, Break>>,
    #[serde(default)]
    pub nudge: Option<Nudge>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Skipped {
    pub titles: Vec<String>,
    pub more: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Upi {
    pub total_paise: i64,
    pub save_paise: i64,
}

/// `CartContentsView`'s props, in the shape the Rust page has them.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CartPage {
    pub lines: Vec<PageLine>,
    pub subtotal_paise: i64,
    pub collections: String,
    pub skipped: Option<Skipped>,
    pub discount: Option<Discount>,
    pub total_paise: i64,
    pub shipping_label: String,
    pub free_shipping_paise: Option<i64>,
    pub order_note: bool,
    pub upi: Option<Upi>,
    pub payment_labels: Vec<String>,
    pub abroad: bool,
    pub price_note: String,
    pub money_format: Option<String>,
    /// The page's market pricing (`MarketPricingContext`): every amount converts. None: rupees in
    /// the store's own format.
    #[serde(default, deserialize_with = "pricing_json")]
    pub pricing: Option<Pricing>,
    /// The EMI & pay later app's data for the line under the total (`storeKeptEmi`), where the
    /// page shows one; `emi::line` draws it for `total_paise` (nothing below the app's minimum).
    #[serde(skip)]
    pub emi: Option<super::super::main_product::emi::Emi>,
}

type Pricing = crate::pages::data::pricing::MarketPricing;

/// `MarketPricing` as the generated cases write it (variant ids as keys).
fn pricing_json<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Pricing>, D::Error> {
    let p: Option<super::super::main_product::PricingJson> = Option::deserialize(d)?;
    Ok(p.map(|p| p.pricing()))
}

/// What `load` reads from the request beside the cart.
pub struct LoadCtx<'a> {
    pub query: &'a str,
    pub money_format: Option<&'a str>,
    /// `x-market-locale`, `x-market-country`, `x-market-prefix`.
    pub locale: Option<&'a str>,
    pub country: Option<&'a str>,
    pub prefix: Option<&'a str>,
    /// The page's market pricing (`requestMarketPricing`), None for rupees.
    pub pricing: Option<&'a Pricing>,
    pub installed: &'a [String],
    pub theme_settings: &'a Json,
    /// The signed-in shopper's email (`Some(None)` signed in without one), None for a guest.
    pub me: Option<Option<String>>,
    /// For the Blocks theme's cart blocks (`blocksCartView`): Theme settings → Cart is not read
    /// (its free shipping bar is a block of its own, and there is no order note setting).
    pub blocks: bool,
    /// The page could draw the EMI & pay later line (always on the Liquid page; on a Blocks
    /// theme only where a Cart summary block shows it).
    pub emi_shown: bool,
    /// The pool and the request's catalog for `getCart`'s re-price, written in its own
    /// transaction as Next's `inStore(getCart)` does. None: a cart it would change hands back.
    pub reprice: Option<(&'a deadpool_postgres::Pool, Option<Uuid>)>,
}

/// `getCart`'s re-price of an open cart (`repriceCartLines`), committed in its own write
/// transaction on another connection, as Next's `inStore(storeId, tx => getCart(...))` does
/// before the page reads the cart. The page's read-only transaction is READ COMMITTED, so its
/// next reads see the new prices.
async fn reprice_write(pool: &deadpool_postgres::Pool, store: Uuid, catalog: Option<Uuid>, cart: Uuid) -> Result<(), AnyErr> {
    // Never wait long on the pool while this page holds a connection of its own.
    let c = match tokio::time::timeout(std::time::Duration::from_secs(2), pool.get()).await {
        Ok(c) => c?,
        Err(_) => return Err("no connection for the cart re-price".into()),
    };
    crate::actions::db::write_tx!(&c, store, catalog, |w| async { crate::actions::cart::get_cart(w, cart).await.map(|_| ()) })
}

/// `cartContent.paymentsAbroad`.
const PAYMENTS_ABROAD: [&str; 2] = ["Cards", "UPI for Indian addresses"];
const PRICE_CHANGED: &str = "The price of this item has changed since you added it.";
const PRICE_CHANGED_HI: &str = "आपके जोड़ने के बाद इस सामान की कीमत बदल गई है।";

/// JavaScript's `Number.parseInt(v, 10)` for the digits at the start (None for NaN).
fn js_parse_int(v: &str) -> Option<i64> {
    let t = v.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let (neg, rest) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() {
        return None;
    }
    let n: i64 = digits.parse().unwrap_or(i64::MAX);
    Some(if neg { -n } else { n })
}

/// `reorderSkipped` from `?skipped=` (up to five) and `?skipped_more=`.
fn skipped_of(query: &str) -> Option<Skipped> {
    let q = crate::pages::data::listing::listing_query(query);
    let titles: Vec<String> = q.iter().find(|(k, _)| k == "skipped").map(|(_, v)| v.iter().take(5).cloned().collect()).unwrap_or_default();
    // A repeated `skipped_more` reaches `parseInt` as an array: its values joined by commas.
    let more = q.iter().find(|(k, _)| k == "skipped_more").map(|(_, v)| v.join(",")).and_then(|v| js_parse_int(&v)).unwrap_or(0).max(0);
    (!titles.is_empty()).then_some(Skipped { titles, more })
}

/// Theme settings → Cart: (free shipping bar, order note), or None when the schema would refuse it.
fn cart_settings(theme: &Json) -> Option<(bool, bool)> {
    match theme.get("cart") {
        None | Some(Json::Null) => Some((true, false)),
        Some(Json::Object(c)) => {
            let kind_ok = matches!(c.get("type").and_then(Json::as_str), Some("drawer" | "page"));
            let bar = c.get("freeShippingBar").and_then(Json::as_bool)?;
            let note = match c.get("orderNote") {
                None => false,
                Some(Json::Bool(b)) => *b,
                Some(_) => return None,
            };
            kind_ok.then_some((bar, note))
        }
        Some(_) => None,
    }
}

/// `paymentAdjustmentPaise` (a percent discount in whole rupees, half away from zero).
fn adjustment(total: i64, kind: &str, value: f64) -> i64 {
    if value == 0.0 {
        return 0;
    }
    if kind == "fixed" {
        return value as i64;
    }
    let raw = total as f64 * value / 10_000.0;
    let half_up = |n: f64| n.signum() * n.abs().round();
    let out = if value < 0.0 { half_up(raw / 100.0) * 100.0 } else { half_up(raw) };
    if out == 0.0 { 0 } else { out as i64 }
}

/// What the page shows for the cookie's open cart with lines, or why Next draws it.
pub async fn load(tx: &Tx<'_>, cart: Uuid, c: &LoadCtx<'_>) -> Result<Result<CartPage, &'static str>, AnyErr> {
    if c.pricing.is_some_and(|p| !super::super::main_product::html::market_money_known(p)) {
        return Ok(Err("cart:market"));
    }
    // `isAbroad(country ?? 'IN')`.
    let abroad = super::super::main_product::load::abroad(Some(c.country.unwrap_or("IN")));
    let settings = if c.blocks { Some((true, false)) } else { cart_settings(c.theme_settings) };
    let Some((bar, order_note)) = settings else { return Ok(Err("cart:settings")) };
    // `getCart` re-prices an open cart on every read (a write). Rust writes the same when the
    // cart needs it, then checks its own read agrees nothing is left to change.
    if crate::pages::data::cart::reprice_changes(tx, cart).await? {
        let Some((pool, catalog)) = c.reprice else { return Ok(Err("cart:reprice")) };
        if reprice_write(pool, tx.store, catalog, cart).await.is_err() || crate::pages::data::cart::reprice_changes(tx, cart).await? {
            return Ok(Err("cart:reprice"));
        }
    }
    let store = tx.query("select apps, payments, preorder from store where id = $1", &[&tx.store]).await?;
    let (apps, payments): (Option<Json>, Option<Json>) = store.first().map(|r| (r.get(0), r.get(1))).unwrap_or((None, None));
    let store_preorder: Option<Json> = store.first().and_then(|r| r.get(2));
    // EMI & pay later: India only.
    let emi = if c.emi_shown && !abroad {
        match super::super::main_product::emi::cart_config(apps.as_ref(), payments.as_ref(), c.installed) {
            Err(why) => return Ok(Err(why)),
            Ok(e) => e,
        }
    } else {
        None
    };
    let rows = tx
        .query(
            "select l.id, l.variant_id, l.quantity, l.unit_price_paise, l.sale_ended_from_paise, l.deal_extra, v.price_paise, \
               l.preorder, p.id, p.handle, p.title, v.title, m.url, m.variants, \
               l.preorder_campaign_id, v.preorder_override, p.preorder_ship_date, p.preorder_ships_in_days, \
               p.preorder_own, p.preorder_note \
             from cart_line l inner join cart c on c.id = l.cart_id and c.status = 'open' \
             inner join variant v on v.id = l.variant_id inner join product p on p.id = v.product_id \
             left join media m on m.id = v.media_id where l.cart_id = $1 order by l.id",
            &[&cart],
        )
        .await?;
    if rows.is_empty() {
        return Ok(Err("cart:empty"));
    }
    // `getCart`'s pre-order parts: each pre-order line's badge, colours and note.
    let mut preorders: HashMap<Uuid, LinePreorder> = HashMap::new();
    if rows.iter().any(|r| r.get::<_, bool>(7)) {
        match preorder_parts(tx, &rows, store_preorder.as_ref(), chrono::Utc::now()).await? {
            Some(p) => preorders = p,
            None => return Ok(Err("cart:preorder")),
        }
    }
    // `productFirstPictures` for lines whose variant has no picture of its own.
    let missing: Vec<Uuid> = rows.iter().filter(|r| r.get::<_, Option<String>>(12).is_none()).map(|r| r.get(8)).collect();
    let mut first: HashMap<Uuid, (String, Option<Json>)> = HashMap::new();
    if !missing.is_empty() {
        for r in tx
            .query(
                "select pm.product_id, m.url, m.variants from product_media pm inner join media m on m.id = pm.media_id \
                 where pm.product_id = any($1) order by pm.position asc",
                &[&missing],
            )
            .await?
        {
            first.entry(r.get(0)).or_insert((r.get(1), r.get(2)));
        }
    }
    // The lines' `available` and the discount view: the actions' read helpers, on this page's
    // read-only transaction inside a savepoint (an error there hands the page back unharmed).
    let client = tx.client();
    client.batch_execute("savepoint rs_cart_page").await?;
    let w = crate::actions::db::WTx::over(client, tx.store);
    let read = async {
        let views = crate::actions::tier::cart_lines_view(&w, cart).await?;
        let discount = crate::actions::checkout::discount_view::cart_discount_view(&w, cart, None, c.me.clone()).await?;
        Ok::<_, AnyErr>((views, discount))
    }
    .await;
    let (views, discount) = match read {
        Ok(v) => {
            client.batch_execute("release savepoint rs_cart_page").await?;
            v
        }
        Err(_) => {
            client.batch_execute("rollback to savepoint rs_cart_page").await?;
            return Ok(Err("cart:discount"));
        }
    };
    let discount: Option<Discount> = match discount {
        crate::actions::checkout::discount_view::View::Fallback(_) => return Ok(Err("cart:discount")),
        crate::actions::checkout::discount_view::View::Answer(j) => match serde_json::from_str::<Json>(&j.stringify()) {
            Ok(Json::Null) => None,
            Ok(v) => match serde_json::from_value(v) {
                Ok(d) => Some(d),
                Err(_) => return Ok(Err("cart:discount")),
            },
            Err(_) => return Ok(Err("cart:discount")),
        },
    };
    let mut lines = vec![];
    for r in &rows {
        let id: Uuid = r.get(0);
        let Some(view) = views.iter().find(|v| v.id == id) else { return Ok(Err("cart:lines")) };
        let product: Uuid = r.get(8);
        let own: Option<String> = r.get(12);
        let (image_url, image_variants) = match own {
            Some(u) => (Some(u), r.get::<_, Option<Json>>(13)),
            None => match first.get(&product) {
                Some((u, v)) => (Some(u.clone()), v.clone()),
                None => (None, None),
            },
        };
        let unit = r.get::<_, i32>(3) as i64;
        let extra: Option<Json> = r.get(5);
        let kind = extra.as_ref().map(|e| if e.get("kind").and_then(Json::as_str) == Some("gift") { "gift".to_string() } else { "addon".to_string() });
        lines.push(PageLine {
            id: id.to_string(),
            variant: r.get::<_, Uuid>(1).to_string(),
            handle: r.get(9),
            title: r.get(10),
            variant_title: r.get(11),
            image_url,
            image_variants,
            quantity: r.get::<_, i32>(2) as i64,
            unit_paise: unit,
            available: view.available,
            sale_ended: r.get::<_, Option<i32>>(4).is_some(),
            list_paise: r.get::<_, Option<i32>>(6).map(i64::from).unwrap_or(unit),
            extra: kind,
            preorder: preorders.remove(&id),
        });
    }
    let subtotal: i64 = lines.iter().map(PageLine::line_paise).sum();
    let discount_paise = discount.as_ref().map_or(0, |d| d.amount_paise as i64);
    let total = (subtotal - discount_paise).max(0);
    // `cartShippingHint`: nothing promised under the Delivery options app. A market abroad ships
    // on its own zone's rates, priced at checkout.
    let (charged, free_above) = if abroad {
        (true, None)
    } else {
        super::super::main_product::deals::shipping_hint(tx, c.installed, super::super::main_product::deals::HintFor::Cart(cart))
            .await?
            .map_or((true, None), |(charged, free)| (charged, free.map(|f| f as i64)))
    };
    let free_shipping = discount.as_ref().is_some_and(|d| d.free_shipping);
    let threshold = if free_shipping { None } else { free_above };
    let free_now = free_shipping || threshold.is_some_and(|t| total >= t);
    let (methods, upi) = super::super::main_product::load::cart_payments(payments.as_ref());
    let upi = upi.filter(|_| !abroad).and_then(|(kind, value)| {
        let adj = adjustment(total, &kind, value);
        (adj < 0).then(|| Upi { total_paise: (total + adj).max(0), save_paise: -adj })
    });
    let payment_labels = if abroad {
        PAYMENTS_ABROAD.iter().map(|s| s.to_string()).collect()
    } else {
        methods
        .iter()
        .filter_map(|m| match m.as_str() {
            "upi" => Some("UPI"),
            "card" => Some("Cards"),
            "cod" => Some("Cash on delivery"),
            "emi" => Some("EMI"),
            _ => None,
        })
        .map(String::from)
        .collect()
    };
    Ok(Ok(CartPage {
        lines,
        subtotal_paise: subtotal,
        // `marketPath(prefix, '/collections')`: the way back stays in the shopper's market.
        collections: super::super::market_path(c.prefix.unwrap_or(""), "/collections"),
        skipped: skipped_of(c.query),
        discount,
        total_paise: total,
        shipping_label: if !charged || free_now { "Free" } else { "Calculated at checkout" }.into(),
        free_shipping_paise: if bar && charged { threshold } else { None },
        order_note,
        upi,
        payment_labels,
        abroad,
        price_note: if c.locale == Some("hi") { PRICE_CHANGED_HI } else { PRICE_CHANGED }.into(),
        money_format: c.money_format.map(String::from),
        pricing: c.pricing.cloned(),
        emi,
    }))
}

/// A line's campaign as `campaignsByIds` + `activeOf` read it, the parts the cart shows.
struct LineCampaign {
    ship_date: Option<chrono::DateTime<chrono::Utc>>,
    ships_in_days: Option<i64>,
    content: Json,
    design: Json,
}

impl LineCampaign {
    /// A content text, trimmed; None when blank or not a string.
    fn text(&self, key: &str) -> Option<String> {
        self.content.get(key).and_then(Json::as_str).map(super::super::main_product::html::js_trim).filter(|t| !t.is_empty()).map(String::from)
    }

    /// `campaignColours(design)`: `#rgb` / `#rrggbb` only, trimmed.
    fn colour(&self, key: &str) -> Option<String> {
        let v = self.design.get(key).and_then(Json::as_str).map(super::super::main_product::html::js_trim)?;
        let hex = v.strip_prefix('#')?;
        ((hex.len() == 3 || hex.len() == 6) && hex.chars().all(|c| c.is_ascii_hexdigit())).then(|| v.to_string())
    }
}

/// The override's `shipDate` as `parseDate` reads it: `Ok(None)` blank or null, `Err` for a string
/// Rust does not read as JavaScript's `new Date` would (only ISO times and plain dates are read).
fn override_date(v: &Json) -> Result<Option<chrono::DateTime<chrono::Utc>>, ()> {
    match v {
        Json::Null => Ok(None),
        Json::String(t) if t.is_empty() => Ok(None),
        Json::String(_) => super::super::main_product::load::parse_date(v).map(Some).ok_or(()),
        _ => Err(()),
    }
}

/// `noteOf`, `badgeOf` and `campaignColours` for each pre-order line (by line id), as `getCart`
/// gives them; None where an override's ship date or days might read differently in JavaScript.
async fn preorder_parts(
    tx: &Tx<'_>,
    rows: &[tokio_postgres::Row],
    store_preorder: Option<&Json>,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<Option<HashMap<Uuid, LinePreorder>>, AnyErr> {
    let ids: Vec<Uuid> = {
        let mut v: Vec<Uuid> = rows.iter().filter_map(|r| r.get::<_, Option<Uuid>>(14)).collect();
        v.sort();
        v.dedup();
        v
    };
    let mut campaigns: HashMap<Uuid, LineCampaign> = HashMap::new();
    if !ids.is_empty() {
        for r in tx.query("select id, status, ship_date, ships_in_days, content, design from preorder_campaign where id = any($1)", &[&ids]).await? {
            // `activeOf`: a paused campaign no longer shapes the line.
            if r.get::<_, String>(1) != "active" {
                continue;
            }
            campaigns.insert(
                r.get(0),
                LineCampaign {
                    ship_date: r.get(2),
                    ships_in_days: r.get::<_, Option<i32>>(3).map(i64::from),
                    content: r.get::<_, Option<Json>>(4).unwrap_or(Json::Null),
                    design: r.get::<_, Option<Json>>(5).unwrap_or(Json::Null),
                },
            );
        }
    }
    let (store_note, _) = super::super::main_product::load::store_preorder(store_preorder);
    let mut out = HashMap::new();
    for r in rows.iter().filter(|r| r.get::<_, bool>(7)) {
        let id: Uuid = r.get(0);
        let campaign = r.get::<_, Option<Uuid>>(14).and_then(|c| campaigns.get(&c));
        let over: Option<Json> = r.get(15);
        let own: Vec<String> = r.get::<_, Option<Vec<String>>>(18).unwrap_or_default();
        let keeps = |f: &str| own.iter().any(|o| o == f);
        // `resolvePreorderSettings`: the campaign's base (`campaignBase`) or the product's, then the
        // variant's override; only the ship date and days matter here.
        let (mut ship_date, mut ships_in_days): (Option<chrono::DateTime<chrono::Utc>>, Option<i64>) = match campaign {
            Some(c) if !keeps("shipping") => (c.ship_date, c.ships_in_days),
            _ => (r.get(16), r.get::<_, Option<i32>>(17).map(i64::from)),
        };
        if let Some(o) = over.as_ref().filter(|o| !o.is_null()) {
            let Some(o) = o.as_object() else { return Ok(None) };
            if let Some(v) = o.get("shipDate") {
                match override_date(v) {
                    Ok(d) => ship_date = d,
                    Err(()) => return Ok(None),
                }
            }
            if let Some(v) = o.get("shipsInDays") {
                ships_in_days = match v {
                    Json::Null => None,
                    Json::Number(n) => match n.as_i64() {
                        Some(d) => Some(d),
                        None => return Ok(None),
                    },
                    _ => return Ok(None),
                };
            }
        }
        // `resolveShipDate`.
        let ship = ship_date.or_else(|| ships_in_days.filter(|d| *d >= 0).map(|d| now + chrono::Duration::milliseconds(d * 86_400_000)));
        // `campaignNoteSource` (place `cart`): the product's own note when it keeps one, else the
        // campaign's cart line text, else the product's.
        let product_note: Option<String> =
            r.get::<_, Option<String>>(19).map(|n| super::super::main_product::html::js_trim(&n).to_string()).filter(|n| !n.is_empty());
        let source = match campaign {
            Some(c) if !keeps("note") => c.text("cartLineText").or(product_note),
            _ => product_note,
        };
        let note = super::super::main_product::preorder_note_text(source.as_deref(), store_note.as_deref(), ship);
        let badge = campaign.and_then(|c| c.text("badgeText"));
        let (bg, fg) = match (&badge, campaign) {
            (Some(_), Some(c)) => (c.colour("badgeBackground"), c.colour("badgeText")),
            _ => (None, None),
        };
        out.insert(id, LinePreorder { badge, note, badge_background: bg, badge_text: fg });
    }
    Ok(Some(out))
}

/// `badgeLook`: the badge's colour classes and style, or none without campaign colours.
pub(crate) fn badge_look(p: &LinePreorder) -> (String, String) {
    if p.badge_background.is_none() && p.badge_text.is_none() {
        return (String::new(), String::new());
    }
    let class = format!(
        "{} {}",
        if p.badge_background.is_some() { "bg-(--preorder-badge-bg)" } else { "" },
        if p.badge_text.is_some() { "text-(--preorder-badge-text)" } else { "" }
    );
    let mut style: Vec<String> = vec![];
    if let Some(b) = &p.badge_background {
        style.push(format!("--preorder-badge-bg:{b}"));
    }
    if let Some(t) = &p.badge_text {
        style.push(format!("--preorder-badge-text:{t}"));
    }
    (class, format!(" style=\"{}\"", esc(&style.join(";"))))
}

// ---- The HTML ----

// The Tailwind utilities the writer names outside a `class=\"...\"` string (`gen_own_sections.ts`
// compiles them into the cart's stylesheet):
// tw: inline-flex w-fit max-w-full items-center rounded-full px-2 py-0.5 text-[0.75rem] leading-snug font-semibold tabular-nums
// tw: bg-[color-mix(in_srgb,var(--color-success,#1f7a3d)_14%,transparent)] text-[color-mix(in_srgb,var(--color-success,#1f7a3d)_45%,currentColor)]
// tw: bg-[color-mix(in_srgb,var(--color-primary,#7c3aed)_18%,transparent)] text-[color-mix(in_srgb,var(--color-primary,#7c3aed)_55%,currentColor)]
// tw: rounded-(--radius-card,0.75rem) bg-[color-mix(in_srgb,var(--color-success,#1f7a3d)_12%,transparent)] px-4 py-2.5 text-center text-[0.875rem] font-medium text-pretty mb-4!
// tw: flex flex-col items-end gap-0.5 uppercase text-[0.8125rem] font-normal opacity-70 sr-only text-[0.75rem]
// tw: mb-6 gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-4 list-disc pl-5 text-muted h-auto! resize-none py-2
// tw: bg-(--preorder-badge-bg) text-(--preorder-badge-text)
const CHIP: &str = "inline-flex w-fit max-w-full items-center rounded-full px-2 py-0.5 text-[0.75rem] leading-snug font-semibold tabular-nums";
const CHIP_SAVE: &str = "bg-[color-mix(in_srgb,var(--color-success,#1f7a3d)_14%,transparent)] text-[color-mix(in_srgb,var(--color-success,#1f7a3d)_45%,currentColor)]";
const CHIP_EXTRA: &str = "bg-[color-mix(in_srgb,var(--color-primary,#7c3aed)_18%,transparent)] text-[color-mix(in_srgb,var(--color-primary,#7c3aed)_55%,currentColor)]";
const NUDGE: &str = "rounded-(--radius-card,0.75rem) bg-[color-mix(in_srgb,var(--color-success,#1f7a3d)_12%,transparent)] px-4 py-2.5 text-center text-[0.875rem] leading-snug font-medium text-pretty mb-4!";
const STRUCK: &str = "<s class=\"text-[0.8125rem] font-normal opacity-70\"><span class=\"sr-only\">Usual price<!-- --> </span>";

/// `discountFieldContent.errors`, by reason.
const ERRORS: [(&str, &str); 7] = [
    ("invalid", "That code is not valid."),
    ("not_applicable", "That code does not apply to the items in your cart."),
    ("min_subtotal", "Your order is below the minimum for that code."),
    ("limit_reached", "That code has reached its usage limit."),
    ("min_quantity", "Add more items to use that code."),
    ("not_eligible", "That code is not available for your account."),
    ("first_order_only", "That code is for first orders only, and you have ordered with us before."),
];

/// `discountFieldContent.errors` as the cart scripts read them.
pub(crate) fn error_words() -> serde_json::Map<String, Json> {
    ERRORS.iter().map(|(k, v)| (k.to_string(), Json::String(v.to_string()))).collect()
}

fn error_text(reason: &str) -> &'static str {
    ERRORS.iter().find(|(k, _)| *k == reason).map_or(ERRORS[0].1, |(_, v)| v)
}

/// How the cart's amounts read: in a market with its own pricing, @commerce/money's
/// `formatPresentment` (`useFormatPaise`), `formatPresentmentLine` and `formatPresentmentCart`
/// (`useFormatCart`, where a catalog's fixed unit prices decide the lines and the sums built on
/// the subtotal); else the store's own format (`formatStoreMoney`).
pub(crate) struct Money<'a> {
    format: Option<&'a str>,
    pricing: Option<&'a Pricing>,
}

impl<'a> Money<'a> {
    pub(crate) fn of(c: &'a CartPage) -> Self {
        Money { format: c.money_format.as_deref(), pricing: c.pricing.as_ref() }
    }

    /// `useFormatPaise()(paise)`: no variant, so no fixed price.
    pub(crate) fn paise(&self, paise: i64) -> String {
        match self.pricing {
            Some(p) => super::super::main_product::html::format_presentment(paise, p, None),
            None => store_money(paise, self.format),
        }
    }

    /// `useFormatCart().line(line)`.
    pub(crate) fn line(&self, l: &PageLine) -> String {
        let Some(p) = self.pricing else { return store_money(l.line_paise(), self.format) };
        if !crate::pages::data::pricing::is_currency(&p.currency) || fixed_of(l, p).is_none() {
            return super::super::main_product::html::format_presentment(l.line_paise(), p, None);
        }
        super::super::main_product::html::format_currency(line_minor(l, p), &p.currency)
    }

    /// `useFormatCart().cart(paise, lines, subtotalPaise)`.
    pub(crate) fn cart(&self, paise: i64, lines: &[PageLine], subtotal: i64) -> String {
        use crate::pages::data::pricing::{is_currency, presentment_minor};
        let Some(p) = self.pricing else { return store_money(paise, self.format) };
        if !is_currency(&p.currency) || !lines.iter().any(|l| fixed_of(l, p).is_some()) {
            return super::super::main_product::html::format_presentment(paise, p, None);
        }
        // `presentmentCartMinor`: the lines added up, the amount moved by as much as the subtotal.
        let sum: i64 = lines.iter().map(|l| line_minor(l, p)).sum();
        let shift = sum - presentment_minor(subtotal, p, None);
        let minor = (presentment_minor(paise, p, None) + shift).max(0);
        super::super::main_product::html::format_currency(minor, &p.currency)
    }
}

/// `hasFixedPrice`: the line's variant id when the market's catalog fixes its price.
fn fixed_of(l: &PageLine, p: &Pricing) -> Option<Uuid> {
    Uuid::parse_str(&l.variant).ok().filter(|v| p.fixed_minor.contains_key(v))
}

/// `presentmentLineMinor`: the fixed unit price × quantity, else the line converted.
fn line_minor(l: &PageLine, p: &Pricing) -> i64 {
    use crate::pages::data::pricing::presentment_minor;
    match fixed_of(l, p) {
        Some(v) => presentment_minor(l.unit_paise, p, Some(v)) * l.quantity,
        None => presentment_minor(l.line_paise(), p, None),
    }
}

/// A JavaScript number as `String(n)` writes it.
pub(crate) fn js_num(n: f64) -> String {
    super::num(n)
}

/// `lineThumb`: the WebP copy at least 360 wide (the widest when none is), else the picture.
pub(crate) fn line_thumb(url: &str, variants: Option<&Json>) -> String {
    let mut widths: Vec<(f64, &str)> = variants
        .and_then(Json::as_object)
        .map(|o| o.keys().filter_map(|k| k.parse::<f64>().ok().filter(|w| w.is_finite()).map(|w| (w, k.as_str()))).collect())
        .unwrap_or_default();
    widths.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let wanted = widths.iter().find(|(w, _)| *w >= 360.0).or(widths.last());
    wanted
        .filter(|(w, _)| *w != 0.0)
        .and_then(|(_, k)| variants?.get(*k)?.get("webp")?.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(url)
        .to_string()
}

/// `QuantityInput` (min 1).
fn quantity_input(value: i64, max: i64) -> String {
    let off = |b: bool| if b { " disabled=\"\"" } else { "" };
    format!(
        "<div class=\"quantity-input cart-line__quantity\"><button type=\"button\" class=\"quantity-input__button\" aria-label=\"Decrease quantity\"{}>{}</button><input class=\"quantity-input__field\" type=\"number\" inputMode=\"numeric\" aria-label=\"Quantity\" min=\"1\" max=\"{max}\" value=\"{value}\"/><button type=\"button\" class=\"quantity-input__button\" aria-label=\"Increase quantity\"{}>{}</button></div>",
        off(value <= 1),
        icon("minus", 16),
        off(value >= max),
        icon("plus", 16)
    )
}

/// `CartBreak` part `chip` (None draws nothing).
pub(crate) fn break_chip(l: &PageLine, tier: Option<&Break>, money: &Money<'_>) -> String {
    if let Some(kind) = l.extra.as_deref() {
        let gift = kind == "gift";
        return format!(
            "<span class=\"flex flex-col gap-0.5\"><span class=\"{CHIP} {CHIP_EXTRA}\">{}</span>{}</span>",
            if gift { "Free gift" } else { "Add-on price" },
            if gift { "<span class=\"text-[0.75rem] opacity-70\">Goes away if you drop below the tier</span>" } else { "" }
        );
    }
    let Some(t) = tier else { return String::new() };
    let saved = match t.percent {
        None => money.paise(t.group_saved_paise as i64),
        Some(p) => format!("{}%", js_num(p)),
    };
    format!("<span class=\"{CHIP} {CHIP_SAVE}\">{} items · Save {}</span>", js_num(t.items), esc(&saved))
}

/// `CartBreak` part `total`.
pub(crate) fn break_total(l: &PageLine, tier: Option<&Break>, money: &Money<'_>) -> String {
    if let Some(kind) = l.extra.as_deref() {
        let gift = kind == "gift";
        let usual = l.list_paise * l.quantity;
        return format!(
            "<span class=\"flex flex-col items-end gap-0.5\"><span{}>{}</span>{}</span>",
            if gift { " class=\"uppercase\"" } else { "" },
            if gift { "Free".to_string() } else { esc(&money.line(l)) },
            if usual > l.line_paise() { format!("{STRUCK}{}</s>", esc(&money.paise(usual))) } else { String::new() }
        );
    }
    match tier {
        None => esc(&money.line(l)),
        Some(t) => format!(
            "<span class=\"flex flex-col items-end gap-0.5\"><span>{}</span>{STRUCK}{}</s></span>",
            esc(&money.cart(l.line_paise() - t.saved_paise as i64, std::slice::from_ref(l), l.line_paise())),
            esc(&money.line(l))
        ),
    }
}

/// `CartBreakNudge` with `mb-4!`.
pub(crate) fn nudge_html(n: Option<&Nudge>, money: &Money<'_>) -> String {
    let Some(n) = n else { return String::new() };
    let amount = money.paise(n.amount_paise as i64);
    let product = n.product.as_deref().map(|p| format!(" {p}")).unwrap_or_default();
    let text = if n.needed < 1.0 {
        String::new()
    } else {
        match n.percent {
            None => format!("Add {} more{product} and save {amount}", js_num(n.needed)),
            Some(p) => format!("Add {} more{product} and save {}% ({amount} off)", js_num(n.needed), js_num(p)),
        }
    };
    let gift = match n.gift_needed {
        Some(g) if g != 0.0 && !g.is_nan() => format!("<span class=\"block\">Add {} more to get your free gift</span>", js_num(g)),
        _ => String::new(),
    };
    format!("<p role=\"status\" class=\"{NUDGE}\">{}{gift}</p>", esc(&text))
}

/// `DiscountCodeField` before anything is typed.
pub(crate) fn discount_field(d: Option<&Discount>) -> String {
    let applied = d.filter(|d| !d.label.is_empty());
    let code = applied.and_then(|d| d.code.as_deref()).filter(|c| !c.is_empty());
    let mut out = String::from("<div class=\"discount-field\">");
    if applied.is_some() {
        out.push_str("<div class=\"discount-field__chip text-small\"><span>");
        match code {
            Some(c) => out.push_str(&esc(&format!("{c} applied"))),
            None => out.push_str("Offer applied"),
        }
        out.push_str("</span>");
        if code.is_some() {
            out.push_str("<button type=\"button\" class=\"discount-field__remove\">Remove</button>");
        }
        out.push_str("</div>");
    }
    if code.is_none() {
        out.push_str("<div class=\"discount-field__form\"><label class=\"field discount-field__input\"><span class=\"field__label text-small\">Discount code</span><input class=\"field__input\" placeholder=\"Enter code\" autoComplete=\"off\" autoCapitalize=\"characters\" data-pending-code=\"discount\" value=\"\"/></label><button type=\"button\" class=\"btn btn--secondary btn--small discount-field__apply\" disabled=\"\">Apply</button></div>");
    }
    if let Some(r) = d.and_then(|d| d.code_rejected.as_deref()).filter(|_| applied.is_none()) {
        out.push_str(&format!("<p class=\"discount-field__error text-small\" role=\"status\">{}</p>", esc(error_text(r))));
    }
    out.push_str("</div>");
    out
}

/// `useId`'s id for the order note box on the server (React's `_R_…_`, normalised in tests).
const NOTE_ID: &str = "_R_aj_";

/// `CartContentsView`: the section once the cart has lines.
pub fn html(c: &CartPage) -> String {
    let money = Money::of(c);
    let d = c.discount.as_ref();
    let count: i64 = c.lines.iter().map(|l| l.quantity).sum();
    let mut out = String::with_capacity(8192);
    out.push_str(&format!(
        "<section class=\"section-cart page-width\"><div class=\"cart-page__head\"><a href=\"{}\" class=\"cart-page__back\" aria-label=\"Continue shopping\">{}</a><h1 class=\"cart-page__title\">Cart<span class=\"cart-page__count\">{count} {}</span></h1></div>",
        esc(&c.collections),
        icon("chevron-down", 18),
        if count == 1 { "item" } else { "items" }
    ));
    if let Some(s) = c.skipped.as_ref().filter(|s| !s.titles.is_empty()) {
        out.push_str("<div role=\"status\" class=\"mb-6 flex flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-4\"><p class=\"text-body\">Some items from your order could not be added, as they are sold out or no longer sold here:</p><ul class=\"list-disc pl-5 text-small text-muted\">");
        for t in &s.titles {
            out.push_str(&format!("<li>{}</li>", esc(t)));
        }
        if s.more > 0 {
            out.push_str(&format!("<li>{}</li>", if s.more == 1 { "and 1 more".to_string() } else { format!("and {} more", s.more) }));
        }
        out.push_str("</ul></div>");
    }
    out.push_str("<div class=\"cart-layout\"><div class=\"cart-layout__lines\">");
    out.push_str(&nudge_html(d.and_then(|d| d.nudge.as_ref()), &money));
    out.push_str("<ul class=\"cart-items__list\" aria-busy=\"false\">");
    for l in &c.lines {
        let tier = d.and_then(|d| d.breaks.as_ref()).and_then(|b| b.get(&l.id));
        let href = esc(&format!("/products/{}", l.handle));
        out.push_str(&format!("<li class=\"cart-line\"><a href=\"{href}\" class=\"cart-line__image-link\">"));
        match l.image_url.as_deref().filter(|u| !u.is_empty()) {
            Some(u) => out.push_str(&format!("<img class=\"cart-line__image\" src=\"{}\" alt=\"\" width=\"120\" height=\"120\"/>", esc(&line_thumb(u, l.image_variants.as_ref())))),
            None => out.push_str("<span class=\"cart-line__image\"></span>"),
        }
        out.push_str(&format!("</a><div class=\"cart-line__info\"><a href=\"{href}\" class=\"cart-line__title\">{}</a>", esc(&l.title)));
        if l.variant_title != "Default" {
            out.push_str(&format!("<p class=\"cart-line__variant\">{}</p>", esc(&l.variant_title)));
        }
        out.push_str(&break_chip(l, tier, &money));
        if let Some(p) = &l.preorder {
            let (class, style) = badge_look(p);
            out.push_str(&format!(
                "<span class=\"cart-line__preorder-badge {class}\"{style}>{}</span>",
                esc(p.badge.as_deref().unwrap_or(PREORDER_BADGE))
            ));
            if let Some(n) = p.note.as_deref().filter(|n| !n.is_empty()) {
                out.push_str(&format!("<p class=\"cart-line__preorder-note\">{}</p>", esc(n)));
            }
        }
        if l.sale_ended {
            out.push_str(&format!("<p class=\"cart-line__preorder-note\" role=\"status\">{}</p>", esc(&c.price_note)));
        }
        let max = if l.extra.is_some() { l.quantity } else { l.available };
        out.push_str(&format!(
            "<div class=\"cart-line__actions\">{}<button type=\"button\" class=\"cart-line__remove\">Remove</button></div></div><span class=\"cart-line__total-price\">{}</span></li>",
            quantity_input(l.quantity, max),
            break_total(l, tier, &money)
        ));
    }
    out.push_str("</ul></div><aside class=\"cart-layout__summary\"><div class=\"cart-summary\"><h2 class=\"cart-summary__heading\">Order summary</h2>");
    out.push_str(&discount_field(d));
    out.push_str(&format!("<div class=\"cart-summary__row\"><span>Subtotal</span><span>{}</span></div>", esc(&money.cart(c.subtotal_paise, &c.lines, c.subtotal_paise))));
    if let Some(d) = d.filter(|d| !d.label.is_empty() && d.amount_paise > 0.0) {
        out.push_str(&format!(
            "<div class=\"cart-summary__row cart-summary__row--discount\"><span>{}</span><span>−<!-- -->{}</span></div>",
            esc(&d.label),
            esc(&money.paise(d.amount_paise as i64))
        ));
    }
    out.push_str(&format!("<div class=\"cart-summary__row\"><span>Shipping</span><span>{}</span></div>", esc(&c.shipping_label)));
    if let Some(t) = c.free_shipping_paise {
        let remaining = (t - c.total_paise).max(0);
        let percent = if t > 0 { (100f64).min(c.total_paise as f64 / t as f64 * 100.0) } else { 100.0 };
        let text = if remaining > 0 { format!("Add {} more for free shipping", money.paise(remaining)) } else { "Your order ships free".into() };
        out.push_str(&format!(
            "<div class=\"free-shipping\"><p class=\"free-shipping__text text-small\">{}</p><progress class=\"free-shipping__bar\" max=\"100\" value=\"{}\" aria-label=\"Progress towards free shipping\"></progress></div>",
            esc(&text),
            js_num(percent)
        ));
    }
    out.push_str(&format!("<div class=\"cart-summary__row cart-summary__row--total\"><span>Total</span><span>{}</span></div>", esc(&money.cart(c.total_paise, &c.lines, c.subtotal_paise))));
    if let Some(u) = &c.upi {
        out.push_str(&format!(
            "<div class=\"cart-summary__upi\"><span>Pay<!-- --> <!-- -->{}<!-- --> <!-- -->with UPI</span><span class=\"cart-summary__upi-save\">Save<!-- --> <!-- -->{}</span></div>",
            esc(&money.paise(u.total_paise)),
            esc(&money.paise(u.save_paise))
        ));
    }
    // `EmiOffersBlock layout="line"` for the total, as the Blocks summary draws it.
    if let Some(e) = &c.emi {
        out.push_str(&super::super::main_product::emi::line(e, c.total_paise));
    }
    if c.order_note {
        out.push_str(&format!(
            "<div class=\"field\"><label for=\"{NOTE_ID}\" class=\"field__label\">Order note</label><textarea id=\"{NOTE_ID}\" rows=\"2\" maxLength=\"500\" placeholder=\"Anything we should know about this order?\" class=\"field__input h-auto! resize-none py-2\"></textarea></div>"
        ));
    }
    let arrow = icon("arrow-right", 16);
    out.push_str(&format!(
        "<p class=\"text-caption\">{}</p><a href=\"/checkout/start\" class=\"btn btn--primary cart-summary__checkout\">Check out{arrow}</a><ul class=\"cart-summary__methods\" aria-label=\"Ways to pay\">",
        if c.abroad { "Shipping calculated at checkout." } else { "Taxes included. Shipping calculated at checkout." }
    ));
    for p in &c.payment_labels {
        out.push_str(&format!("<li class=\"cart-summary__method\">{}</li>", esc(p)));
    }
    out.push_str(&format!(
        "</ul></div></aside></div><div class=\"cart-checkout-bar\" data-chat-tuck=\"\"><div class=\"cart-checkout-bar__total\"><span class=\"cart-checkout-bar__label\">Total</span><span class=\"cart-checkout-bar__amount\">{}</span></div><a href=\"/checkout/start\" class=\"btn btn--primary cart-checkout-bar__button\">Check out{arrow}</a></div></section>",
        esc(&money.cart(c.total_paise, &c.lines, c.subtotal_paise))
    ));
    out
}

/// The picture preloads React hoists into the head for the lines' `<img>`s, in order.
pub fn preloads(c: &CartPage) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for l in &c.lines {
        if let Some(u) = l.image_url.as_deref().filter(|u| !u.is_empty()) {
            let src = line_thumb(u, l.image_variants.as_ref());
            if !out.contains(&src) {
                out.push(src);
            }
        }
    }
    out
}

/// Whether the summary draws the EMI line (its sheet's rules and script then come too).
pub fn shows_emi_line(c: &CartPage) -> bool {
    c.emi.as_ref().is_some_and(|e| !super::super::main_product::emi::line(e, c.total_paise).is_empty())
}

/// The script that makes the lines, the code field, the note and the checkout links work: the
/// line ids and stepper caps in page order, then the shared body (`CART_ISLAND`); then the EMI
/// line's sheet (`emi::line_script`, the plain page's sheet script), where the line shows.
pub fn island(c: &CartPage) -> String {
    let lines: Vec<Json> = c
        .lines
        .iter()
        .map(|l| Json::Array(vec![Json::String(l.id.clone()), Json::from(if l.extra.is_some() { l.quantity } else { l.available })]))
        .collect();
    let errors = error_words();
    let data = serde_json::to_string(&Json::Array(lines)).unwrap_or_else(|_| "[]".into()).replace('<', "\\u003c");
    let errors = serde_json::to_string(&errors).unwrap_or_else(|_| "{}".into());
    let emi = match &c.emi {
        Some(e) if shows_emi_line(c) => format!("\n{}", super::super::main_product::emi::line_script(e, c.total_paise)),
        _ => String::new(),
    };
    format!("{}({data},{errors});{emi}", CART_ISLAND.trim_end().trim_end_matches(';'))
}

/// Delegated from the cart section. `L`: [line id, stepper cap] per line in page order; `E`: the
/// code field's error words. A change posts to Next's theme action and reloads the page.
const CART_ISLAND: &str = r#"(function (L, E) {
  var root = document.querySelector('.section-cart');
  if (!root) return;
  var busy = false;
  function post(action, body) {
    return fetch('/theme-actions/' + action, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body), credentials: 'same-origin'})
      .then(function (r) { return r.ok ? r.json() : null; });
  }
  function reload() { location.reload(); }
  function lineOf(el) {
    var li = el.closest('.cart-line');
    if (!li) return null;
    var i = Array.prototype.indexOf.call(li.parentNode.children, li);
    return L[i] ? {li: li, id: L[i][0], max: L[i][1]} : null;
  }
  function setQty(line, q) {
    if (busy) return;
    busy = true;
    var list = line.li.parentNode;
    list.setAttribute('aria-busy', 'true');
    list.querySelectorAll('.quantity-input button, .quantity-input input').forEach(function (b) { b.disabled = true; });
    post('cart-quantity', {lineId: line.id, quantity: q}).then(reload, reload);
  }
  var code = root.querySelector('[data-pending-code="discount"]');
  var apply = root.querySelector('.discount-field__apply');
  function clearError() {
    var p = root.querySelector('.discount-field__error[role=alert]');
    if (p) p.remove();
  }
  function showError(msg) {
    clearError();
    var p = document.createElement('p');
    p.className = 'discount-field__error text-small';
    p.setAttribute('role', 'alert');
    p.textContent = msg;
    var form = root.querySelector('.discount-field__form');
    if (form) form.after(p);
  }
  function applyCode() {
    var c = code && code.value.trim();
    if (!c) return;
    clearError();
    code.disabled = true;
    apply.disabled = true;
    post('discount-apply', {code: c}).then(function (r) {
      if (r && r.ok) return reload();
      code.disabled = false;
      apply.disabled = !code.value.trim();
      showError(E[r && r.reason] || E.invalid);
    }, function () {
      code.disabled = false;
      apply.disabled = !code.value.trim();
      showError(E.invalid);
    });
  }
  root.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('button');
    if (!t || t.disabled) return;
    var line;
    if (t.classList.contains('quantity-input__button') && (line = lineOf(t))) {
      var input = t.parentNode.querySelector('.quantity-input__field');
      var v = parseInt(input.value, 10) || 1;
      var q = Math.max(1, Math.min(line.max, v + (t === t.parentNode.firstElementChild ? -1 : 1)));
      if (q !== v) setQty(line, q);
    } else if (t.classList.contains('cart-line__remove') && (line = lineOf(t))) {
      setQty(line, 0);
    } else if (t === apply) {
      applyCode();
    } else if (t.classList.contains('discount-field__remove')) {
      t.disabled = true;
      post('discount-remove', {}).then(reload, reload);
    }
  });
  root.addEventListener('change', function (e) {
    var input = e.target;
    if (!input.classList || !input.classList.contains('quantity-input__field')) return;
    var line = lineOf(input);
    var n = parseInt(input.value, 10);
    if (!line || isNaN(n)) return;
    setQty(line, Math.max(1, Math.min(line.max, n)));
  });
  if (code && apply) {
    code.addEventListener('input', function () {
      var at = code.selectionStart;
      code.value = code.value.toUpperCase();
      try { code.setSelectionRange(at, at); } catch (_) {}
      apply.disabled = !code.value.trim();
    });
    code.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      applyCode();
    });
  }
  root.querySelectorAll('a[href="/checkout/start"]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      var c = code && code.value.trim();
      if (!c) return;
      e.preventDefault();
      location.assign('/checkout/start?discount=' + encodeURIComponent(c));
    });
  });
  var note = root.querySelector('textarea.field__input');
  if (note) {
    try { note.value = (localStorage.getItem('cu-order-note') || '').trim().slice(0, 500); } catch (_) {}
    note.addEventListener('input', function () {
      try {
        if (note.value.trim()) localStorage.setItem('cu-order-note', note.value);
        else localStorage.removeItem('cu-order-note');
      } catch (_) {}
    });
  }
})"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_cart() {
        let h = empty_html("/collections");
        assert!(h.starts_with("<section class=\"section-cart page-width\"><h1 class=\"cart-page__title\">Cart</h1>"));
        assert!(h.contains("icon--bag") && h.contains("href=\"/collections\""));
    }

    /// React's `useId` ids and the picture preloads it hoists, out of the way.
    fn norm(html: &str) -> String {
        let id = regex::Regex::new(r"_R_[0-9a-zA-Z]+_").unwrap();
        let pre = regex::Regex::new(r#"<link rel="preload" as="image" href="[^"]*"/>"#).unwrap();
        id.replace_all(&pre.replace_all(html, ""), "@ID").into_owned()
    }

    #[test]
    fn cart_with_lines_matches_react() {
        let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/cart_cases.json")).unwrap();
        let mut failed = vec![];
        for (i, case) in cases.iter().enumerate() {
            let mut page: CartPage = serde_json::from_value(case["input"].clone()).unwrap();
            page.emi = case.get("emi").filter(|e| !e.is_null()).map(super::super::super::main_product::emi::from_json);
            let want_raw = case["html"].as_str().unwrap();
            let want = norm(want_raw);
            let got = norm(&html(&page));
            // React hoists one preload per picture, in line order.
            let pre = regex::Regex::new(r#"<link rel="preload" as="image" href="([^"]*)"/>"#).unwrap();
            let hoisted: Vec<String> = pre.captures_iter(want_raw).map(|c| c[1].replace("&amp;", "&")).collect();
            // The EMI line's sheet script follows the cart's own, only where the line shows.
            if island(&page).contains("data-emi-amount") != want_raw.contains("emi-offers--line") {
                failed.push(format!("case {i}: EMI sheet script"));
            }
            if hoisted != preloads(&page) {
                failed.push(format!("case {i}: preloads {hoisted:?} vs {:?}", preloads(&page)));
            }
            if got != want {
                let at = got.bytes().zip(want.bytes()).position(|(a, b)| a != b).unwrap_or(got.len().min(want.len()));
                let lo = at.saturating_sub(100);
                let cut = |s: &str| String::from_utf8_lossy(&s.as_bytes()[lo.min(s.len())..(at + 160).min(s.len())]).into_owned();
                failed.push(format!("case {i} at {at}\n  rust:  {}\n  react: {}", cut(&got), cut(&want)));
            }
        }
        println!("cart cases: {} of {} equal", cases.len() - failed.len(), cases.len());
        assert!(failed.is_empty(), "{}", failed.join("\n"));
    }

    #[test]
    fn delivery_widget_matches_next() {
        let cases: Vec<Json> = serde_json::from_str(include_str!("testdata/delivery_cases.json")).unwrap();
        for case in &cases {
            let got = super::super::super::main_product::html::delivery_estimate_html(case["heading"].as_str().unwrap());
            assert_eq!(got, case["html"].as_str().unwrap());
        }
        assert_eq!(cases.len(), 3);
    }

    #[test]
    fn island_data_and_helpers() {
        assert_eq!(js_parse_int(" 12abc"), Some(12));
        assert_eq!(js_parse_int("-3"), Some(-3));
        assert_eq!(js_parse_int("x"), None);
        let s = skipped_of("?skipped=A&skipped=B&skipped_more=3,4").unwrap();
        assert_eq!((s.titles.len(), s.more), (2, 3));
        assert!(skipped_of("?skipped_more=2").is_none());
        assert_eq!(adjustment(269900, "percent", -200.0), -5400);
        assert_eq!(adjustment(9999, "percent", -200.0), -200);
        assert_eq!(adjustment(100000, "fixed", -5000.0), -5000);
        assert_eq!(cart_settings(&serde_json::json!({})), Some((true, false)));
        assert_eq!(cart_settings(&serde_json::json!({"cart": {"type": "page", "freeShippingBar": false, "orderNote": true}})), Some((false, true)));
        assert_eq!(cart_settings(&serde_json::json!({"cart": {"type": "page"}})), None);
    }

    #[test]
    fn preorder_helpers() {
        use serde_json::json;
        assert_eq!(override_date(&json!(null)), Ok(None));
        assert_eq!(override_date(&json!("")), Ok(None));
        assert!(override_date(&json!("2027-01-15")).unwrap().is_some());
        assert!(override_date(&json!("2027-01-15T10:00:00.000Z")).unwrap().is_some());
        // `new Date('15 Jan 2027')` reads; Rust does not, so the page goes back to Next.
        assert_eq!(override_date(&json!("15 Jan 2027")), Err(()));
        assert_eq!(override_date(&json!(5)), Err(()));
        let plain = LinePreorder::default();
        assert_eq!(badge_look(&plain), (String::new(), String::new()));
        let one = LinePreorder { badge_text: Some("#000".into()), ..Default::default() };
        assert_eq!(badge_look(&one), (" text-(--preorder-badge-text)".into(), " style=\"--preorder-badge-text:#000\"".into()));
    }
}
