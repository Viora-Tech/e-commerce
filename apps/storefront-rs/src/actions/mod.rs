//! Shopper actions in Rust (Rust plan part 2), under `/rs/actions/...`. Off: nothing forwards
//! here yet. Same trust rules as every other path: only Next's signed forward (`x-hono-forward`)
//! is answered, or any request when `RS_ALLOW_UNSIGNED=1` (local checks only; then the store
//! comes from `x-store-id`, else the Host).
//!
//! Ported (see docs/actions-plan.md for parity numbers):
//! - `POST /rs/actions/theme/cart-add`: the imported theme's `/cart/add(.js)` (Next's
//!   `theme-actions/cart-add` route), JSON or form body, Shopify's 422 shape on a refusal.
//! - `GET  /rs/actions/theme/cart`: `/cart.js` (count and total in the market's hundredths).
//! - `POST /rs/actions/cart/add-line`: `addLineAction` (`{variantId, quantity}` → `{}` or `{error}`).
//! - `POST /rs/actions/cart/set-quantity`: `setQuantityAction` (`{lineId, quantity}`).
//! - `POST /rs/actions/discount/apply`: `applyDiscountAction` (discount engine in discounts.rs).
//! - `POST /rs/actions/discount/remove`: `removeDiscountAction`.
//! - `POST /rs/actions/quantity-breaks/add`: `addBreakAction` (a tier, its gift and add-ons).
//! - `POST /rs/actions/checkout/contact` and `checkout/gst`: see checkout/mod.rs.
//! - `POST /rs/actions/theme/delivery`: `estimateDeliveryAction` (delivery_estimate.rs).
//! - `POST /rs/actions/forms/<slug>/submit`: a built form's post (`submitCustomForm`, forms.rs).
//! - `GET  /rs/actions/theme/cart-drawer`: `cartUpsellDrawerAction`'s drawer data (drawer/).
//! - `POST /rs/actions/theme/contact`, `theme/newsletter`: a theme's contact and signup forms
//!   (theme_forms.rs).
//! - `POST /rs/actions/theme/notify`: Back in stock's Notify me (`notifyMeAction`, notify.rs).
//! - `POST /rs/actions/theme/unsubscribe`, `theme/resubscribe`, `theme/track-order`: the
//!   unsubscribe page's buttons and the track-order form (theme_links.rs); `theme/cod-answer`
//!   the COD confirm page's confirm button (cancel is Next's).
//! - `POST /rs/actions/theme/localization`, `GET theme/market-suggestion`: the country and
//!   language selector and the "Shopping from …?" banner (localization.rs).
//!
//! Adds read `wc_attr` / `wc_ref` / `wc_vid` and Buy it now / checkout-session carts (visitor.rs).
//! Anything that needs a piece of Next not ported here answers `501` with
//! `x-rs-fallback: <why>` so a caller hands the request to Next: a `wc_chat` cookie Rust cannot
//! read like Next, a discount limited to customer segments, the theme editor. With `wc_ab=1` an
//! add also counts for the A/B rollouts the visitor is in (`noteAbAddToCart`, visitor.rs); with
//! `wc_chat` adds and quantity changes post Inbox's cart line (`postChatCartLine`, chat.rs).
pub mod account;
pub mod buy_now;
pub mod cart;
pub mod chat;
pub mod checkout;
pub mod db;
pub mod deals;
pub mod delivery;
pub mod delivery_estimate;
pub mod discounts;
pub mod drawer;
pub mod forms;
pub mod localization;
pub mod notify;
pub mod preorder;
pub mod redis;
pub mod segments;
pub mod theme_forms;
pub mod theme_links;
pub mod tier;
pub mod visitor;
pub mod webhooks;
pub mod zodish;

use crate::platform::forward::{self, Check};
use crate::{market, text, AnyErr, AppState};
use db::write_tx;
use axum::body::{to_bytes, Body};
use axum::extract::Request;
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::Response;
use cart::CartErr;
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

/// `newIdSql` (@commerce/db schema.ts): a uuid v7 made by Postgres, like `newId()`.
pub const NEW_ID: &str = "encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) \
  placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) \
  from 1 for 6), 52, 1), 53, 1), 'hex')::uuid";

pub const PREFIX: &str = "/rs/actions/";
const CART_COOKIE: &str = "wc_cart";
const MAX_BODY: usize = 64 * 1024;

/// The chat cookie for a cart change: `Ok(None)` without one, `Err(why)` when Next must do it
/// (a `wc_chat` value Rust cannot read exactly like Next's cookie jar).
fn chat_token(headers: &HeaderMap) -> Result<Option<String>, String> {
    match chat::chat_cookie(headers) {
        chat::ChatCookie::None => Ok(None),
        chat::ChatCookie::Token(t) => Ok(Some(t)),
        chat::ChatCookie::Unsure => Err("cookie wc_chat".into()),
    }
}

pub fn is_action(path: &str) -> bool {
    path.starts_with(PREFIX)
}

fn json_res(status: StatusCode, v: &Value) -> Response {
    text(status, "application/json", v.to_string())
}

fn fallback(why: &str) -> Response {
    let mut r = text(StatusCode::NOT_IMPLEMENTED, "text/plain", format!("not ported: {why}"));
    r.headers_mut().insert("x-rs-fallback", HeaderValue::from_str(why).unwrap_or(HeaderValue::from_static("other")));
    r
}

/// A cookie's value from the Cookie header.
fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get_all(header::COOKIE).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(';')).find_map(|kv| {
        let (k, v) = kv.trim().split_once('=')?;
        (k == name).then_some(v)
    })
}

/// `readCartId`: only one of our ids reaches SQL.
fn cart_cookie(headers: &HeaderMap) -> Option<Uuid> {
    let v = cookie(headers, CART_COOKIE)?;
    (v.len() == 36).then(|| Uuid::parse_str(v).ok()).flatten()
}

/// `writeCartId`'s cookie.
fn set_cart_cookie(res: &mut Response, id: Uuid) {
    let v = format!("{CART_COOKIE}={id}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax");
    res.headers_mut().append(header::SET_COOKIE, HeaderValue::from_str(&v).unwrap());
}

/// The refusal words (`cartContent.refused`, `data/cart.ts`; Hindi overlay `data/hi/cart.ts`).
struct Words {
    sold_out: &'static str,
    preorder_full: &'static str,
    at_most: &'static str,
    not_on_sale: &'static str,
    hidden: &'static str,
    not_sold_in_market: &'static str,
    failed: &'static str,
    hindi: bool,
}

const EN: Words = Words {
    sold_out: "This item has just sold out, so it was not added to your cart.",
    preorder_full: "Pre-orders for this item are full, so it was not added to your cart.",
    at_most: "Your cart already has the most of this item you can order.",
    not_on_sale: "This item is not on sale yet.",
    hidden: "This item is no longer sold here.",
    not_sold_in_market: "This item is not sold in your country.",
    failed: "This item could not be added to your cart. Please try again.",
    hindi: false,
};

const HI: Words = Words {
    sold_out: "यह सामान अभी-अभी बिक गया, इसलिए आपके कार्ट में नहीं जुड़ा।",
    preorder_full: "इस सामान के प्री-ऑर्डर पूरे हो गए हैं, इसलिए यह आपके कार्ट में नहीं जुड़ा।",
    at_most: "आपके कार्ट में यह सामान पहले से उतना है जितना आप ऑर्डर कर सकते हैं।",
    not_on_sale: "यह सामान अभी बिक्री पर नहीं है।",
    hidden: "यह सामान अब यहाँ नहीं बिकता।",
    not_sold_in_market: "यह सामान आपके देश में नहीं बिकता।",
    failed: "यह सामान आपके कार्ट में नहीं जुड़ सका। कृपया फिर कोशिश करें।",
    hindi: true,
};

/// `cartContent.preorderMixedCart` (English in both languages, as Next).
const PREORDER_MIXED_CART: &str =
    "Pre-orders ship on their own. Check out your cart first, or remove the in-stock items, then add this.";

impl Words {
    fn cart_limit(&self, title: &str, max: i64) -> String {
        if self.hindi {
            let t = if title.is_empty() { "इस सामान" } else { title };
            format!("एक ऑर्डर में {t} के {max} तक ही खरीदे जा सकते हैं, और आपके कार्ट में उतने हैं।")
        } else {
            let t = if title.is_empty() { "this item" } else { title };
            format!("You can buy up to {max} of {t} in one order, and your cart has that many.")
        }
    }
}

fn words(headers: &HeaderMap) -> &'static Words {
    if headers.get("x-market-locale").and_then(|v| v.to_str().ok()) == Some("hi") {
        &HI
    } else {
        &EN
    }
}

/// `cartRefusal`: the shopper's words, or None for an error that is not theirs to see.
fn refusal(e: &CartErr, w: &Words) -> Option<String> {
    Some(match e {
        CartErr::PreorderMixedCart { message } => message.clone().unwrap_or_else(|| PREORDER_MIXED_CART.into()),
        CartErr::PreorderLimitReached => w.preorder_full.into(),
        CartErr::OutOfStock => w.sold_out.into(),
        CartErr::CartLimitExceeded { title, max } => w.cart_limit(title, *max),
        CartErr::NotLaunchedYet | CartErr::PriceNotSet => w.not_on_sale.into(),
        CartErr::VariantHidden => w.hidden.into(),
        CartErr::NotSoldInMarket => w.not_sold_in_market.into(),
        _ => return None,
    })
}

/// One request's context once trust and store are settled.
struct Ctx {
    st: Arc<AppState>,
    store: Uuid,
    headers: HeaderMap,
    market: Option<Uuid>,
    catalog: Option<Uuid>,
    /// The request's query (`GET theme/market-suggestion?path=`), without the `?`.
    query: String,
}

/// Entry from main.rs for every `/rs/actions/` path (any method).
pub async fn handle(st: Arc<AppState>, req: Request) -> (Response, Option<Uuid>) {
    let mut headers = req.headers().clone();
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let query = req.uri().query().unwrap_or("").to_string();
    let forwarded = match forward::check(&st.secret, st.allow_unsigned, &mut headers) {
        Check::Forwarded(f) => Some(f.store),
        Check::Direct => None,
        Check::Refused => return (text(StatusCode::FORBIDDEN, "text/plain", "Forbidden".into()), None),
    };
    // A built form's post may carry a drawn signature and long answers (`forms.rs`); one too
    // big for Rust (files) is Next's, never a 413.
    let form_post = path[PREFIX.len()..].starts_with("forms/");
    let limit = if form_post { forms::MAX_BODY } else { MAX_BODY };
    let body = match to_bytes(req.into_body(), limit).await {
        Ok(b) => b,
        Err(_) if form_post => return (fallback("forms:large"), forwarded),
        Err(_) => return (text(StatusCode::PAYLOAD_TOO_LARGE, "text/plain", "Too large".into()), forwarded),
    };
    // Its own task: a client hanging up never leaves a transaction open on a pooled connection.
    let work = tokio::spawn(async move {
        let store = match forwarded {
            Some(s) => s,
            None => {
                // Unsigned local runs: `x-store-id` (the parity harness), else the Host.
                let given = headers.get("x-store-id").and_then(|v| v.to_str().ok()).and_then(|v| Uuid::parse_str(v).ok());
                match given {
                    Some(s) => s,
                    None => match st.store_for(&headers).await? {
                        Some(s) => s,
                        None => return Ok((text(StatusCode::NOT_FOUND, "text/plain", "No store".into()), None)),
                    },
                }
            }
        };
        let (market, _) = market::resolve(&st, store, &headers, "/", forwarded.is_some()).await?;
        let catalog = market::catalog_for(&st, store, market).await?;
        let ctx = Ctx { st, store, headers, market, catalog, query };
        let res = route(&ctx, &method, &path[PREFIX.len()..], &body).await?;
        Ok::<_, AnyErr>((res, Some(store)))
    });
    match work.await {
        Ok(Ok((r, s))) => (r, s.or(forwarded)),
        Ok(Err(e)) => {
            eprintln!("actions error: {e}");
            (text(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "Internal error".into()), forwarded)
        }
        Err(e) => {
            eprintln!("actions task: {e}");
            (text(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "Internal error".into()), forwarded)
        }
    }
}

async fn route(ctx: &Ctx, method: &Method, action: &str, body: &[u8]) -> Result<Response, AnyErr> {
    if let Some(r) = checkout::route(ctx, method.as_str(), action, body).await {
        return r;
    }
    // A form the merchant built (Next's `forms/<slug>/submit`, `forms.rs`).
    if let Some(slug) = action.strip_prefix("forms/").and_then(|r| r.strip_suffix("/submit")) {
        if method == Method::POST {
            return forms::submit(ctx, slug, body).await;
        }
    }
    match (method.as_str(), action) {
        ("POST", "discount/apply") => apply_discount(ctx, body).await,
        ("POST", "theme/cart-add") => theme_cart_add(ctx, body).await,
        ("GET", "theme/cart") => theme_cart(ctx).await,
        ("POST", "cart/add-line") => add_line(ctx, body).await,
        ("POST", "cart/set-quantity") => set_quantity(ctx, body).await,
        ("POST", "discount/remove") => remove_discount(ctx).await,
        ("POST", "quantity-breaks/add") => add_break(ctx, body).await,
        // The plain product page's Quantity breaks add and its Buy it now buttons (Next's
        // `theme-actions/break-add`, `break-buy-now`, `buy-now`).
        ("POST", "theme/break-add") => add_break(ctx, body).await,
        ("POST", "theme/break-buy-now") => buy_now::break_buy_now(ctx, body).await,
        ("POST", "theme/buy-now") => buy_now::buy_now(ctx, body).await,
        // The product page's PIN code check (Next's `theme-actions/island-delivery`).
        ("POST", "theme/delivery") => delivery_estimate::estimate(ctx, body).await,
        // The Cart drawer & upsells app's drawer data (Next's `theme-actions/cart-drawer`).
        ("GET", "theme/cart-drawer") => drawer::drawer(ctx).await,
        // An imported theme's contact and newsletter forms (Next's `theme-actions/contact`,
        // `theme-actions/newsletter`, theme_forms.rs).
        ("POST", "theme/contact") => theme_forms::contact(ctx, body).await,
        ("POST", "theme/newsletter") => theme_forms::newsletter(ctx, body).await,
        // Back in stock's Notify me on a page drawn without React (Next's
        // `theme-actions/island-notify`, notify.rs).
        ("POST", "theme/notify") => notify::notify(ctx, body).await,
        // The stop-review-emails button (Next's `theme-actions/review-stop`, theme_forms.rs).
        ("POST", "theme/review-stop") => theme_forms::review_stop(ctx, body).await,
        // The unsubscribe page's buttons and the track-order form (Next's `theme-actions/unsubscribe`,
        // `resubscribe`, `track-order`, theme_links.rs).
        ("POST", "theme/unsubscribe") => theme_links::subscription(ctx, body, true).await,
        ("POST", "theme/resubscribe") => theme_links::subscription(ctx, body, false).await,
        ("POST", "theme/track-order") => theme_links::track_order(ctx, body).await,
        ("POST", "theme/cod-answer") => theme_links::cod_answer(ctx, body).await,
        // The theme's country and language selector and the "Shopping from …?" banner (Next's
        // `theme-actions/localization`, `market-suggestion`, localization.rs).
        ("POST", "theme/localization") => localization::localization(ctx, body).await,
        ("GET", "theme/market-suggestion") => localization::market_suggestion_get(ctx, &ctx.query).await,
        // The account pages' plain forms (Next's `theme-actions/address-*`, account.rs).
        ("POST", "account/address-save" | "account/address-delete" | "account/address-default") => {
            account::address(ctx, &action["account/".len()..], body).await
        }
        _ => Ok(text(StatusCode::NOT_FOUND, "text/plain", "Not found".into())),
    }
}

/// What one add did: units added, a refusal in words, or a fallback to Next.
enum Added {
    Units(i64),
    Refused(String),
    Failed(CartErr),
    Fallback(String),
}

/// `addToOwnCart` + `addToCart`: one transaction that re-prices (writes) the cart in the cookie,
/// opens a new one when there is none open, then adds. A refusal rolls it all back.
async fn add_to_own_cart(ctx: &Ctx, cart_id: &mut Option<Uuid>, variant: Uuid, quantity: i64) -> Result<Added, AnyErr> {
    if let Err(why) = chat_token(&ctx.headers) {
        return Ok(Added::Fallback(why));
    }
    let attribution = match visitor::read_attribution(&ctx.headers) {
        Ok(a) => a,
        Err(visitor::Unsure(why)) => return Ok(Added::Fallback(why.into())),
    };
    let c = ctx.st.pool.get().await?;
    let existing = *cart_id;
    let market = ctx.market;
    let headers = &ctx.headers;
    let out: Result<(Uuid, i64, Option<String>), CartErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        let visitor_id = visitor::discovery_visitor(tx, headers).await?;
        let id = open_own_cart(tx, existing, attribution.as_ref(), visitor_id.as_deref()).await?;
        let n = cart::add_to_cart(tx, id, variant, quantity, market).await?;
        Ok::<_, CartErr>((id, n, visitor_id))
    });
    match out {
        Ok((id, n, visitor_id)) => {
            *cart_id = Some(id);
            note_ab_add(ctx).await;
            if let Some(v) = visitor_id {
                discovery_adds(ctx, &v, &[variant]).await;
            }
            Ok(Added::Units(n))
        }
        Err(CartErr::Other(e)) if e.to_string() == deals::NOT_PORTED_DISPLACED => Ok(Added::Fallback("discount segments".into())),
        Err(e) => Ok(match refusal(&e, words(&ctx.headers)) {
            Some(w) => Added::Refused(w),
            None => Added::Failed(e),
        }),
    }
}

/// `addToOwnCart`'s cart: the open one in the cookie (re-priced, written), else a new one
/// stamped with the shopper's touch and visitor id.
async fn open_own_cart(
    tx: &db::WTx<'_>,
    existing: Option<Uuid>,
    attribution: Option<&serde_json::Map<String, Value>>,
    visitor_id: Option<&str>,
) -> Result<Uuid, AnyErr> {
    let current = match existing {
        Some(id) => cart::get_cart(tx, id).await?,
        None => None,
    };
    Ok(match (existing, current) {
        (Some(id), Some(s)) if s.status == "open" => id,
        _ => {
            let id = cart::create_cart(tx, None).await?;
            visitor::set_cart_attribution(tx, id, attribution).await?;
            visitor::set_cart_visitor(tx, id, visitor_id).await?;
            id
        }
    })
}

/// `noteAbAddToCart` (lib/rollout-ab.ts): an add counts for the A/B rollouts the visitor is in.
/// Next writes it after the response; a failure is only logged.
async fn note_ab_add(ctx: &Ctx) {
    let r: Result<(), AnyErr> = async {
        let c = ctx.st.pool.get().await?;
        write_tx!(&c, ctx.store, None, |tx| async { visitor::note_ab_add_to_cart(tx, &ctx.headers).await })
    }
    .await;
    if let Err(e) = r {
        eprintln!("could not record a rollout add to cart: {e}");
    }
}

/// `recordDiscoveryCartAdd` (Next runs it after the response; a failure is only logged).
async fn discovery_adds(ctx: &Ctx, visitor_id: &str, variants: &[Uuid]) {
    for v in variants {
        let r: Result<(), AnyErr> = async {
            let c = ctx.st.pool.get().await?;
            write_tx!(&c, ctx.store, None, |tx| async { visitor::record_discovery_add(tx, visitor_id, *v).await })
        }
        .await;
        if let Err(e) = r {
            eprintln!("could not record a search & discovery add: {e}");
        }
    }
}

/// `z.uuid()`: an RFC 9562 UUID (versions 1-8, the variant bits), or the nil / max UUID.
fn zod_uuid(v: Option<&Value>) -> Option<Uuid> {
    let s = v?.as_str()?;
    let b = s.as_bytes();
    if b.len() != 36 {
        return None;
    }
    let lower = s.to_ascii_lowercase();
    if lower == "00000000-0000-0000-0000-000000000000" || lower == "ffffffff-ffff-ffff-ffff-ffffffffffff" {
        return Uuid::parse_str(s).ok();
    }
    let ok = (b'1'..=b'8').contains(&b[14]) && matches!(b[19], b'8' | b'9' | b'a' | b'b' | b'A' | b'B');
    if !ok {
        return None;
    }
    Uuid::parse_str(s).ok()
}

/// The Quantity breaks words (`quantityBreaksContent`, packages/blocks/src/data/quantity-breaks.ts).
const QB_FAILED: &str = "Could not add these to your cart. Please try again.";
const QB_SOLD_OUT_NOW: &str = "One of these has just sold out. Pick another one.";
const QB_CHANGED: &str = "This offer has just changed. Reload the page to see the new price.";

/// `addBreakAction`'s request (`RequestSchema` + `ExtrasSchema`), None where zod refuses it.
struct BreakReq {
    deal: Uuid,
    product: Uuid,
    lines: Vec<(Uuid, i64)>,
    /// The picked gift and the ticked add-ons.
    extras: Option<(Option<Uuid>, Vec<Uuid>)>,
}

fn break_request(body: &[u8]) -> Option<BreakReq> {
    let b = parse_json(body).unwrap_or(Value::Null);
    // RequestSchema
    let (Some(deal), Some(product)) = (zod_uuid(b.get("dealId")), zod_uuid(b.get("productId"))) else { return None };
    let Some(raw) = b.get("lines").and_then(Value::as_array).filter(|a| (1..=100).contains(&a.len())) else { return None };
    let mut lines = vec![];
    for l in raw {
        let q = l.get("quantity").and_then(Value::as_f64).filter(|q| q.fract() == 0.0 && (1.0..=100.0).contains(q));
        let (Some(v), Some(q)) = (zod_uuid(l.get("variantId")), q) else { return None };
        lines.push((v, q as i64));
    }
    // ExtrasSchema: null / absent, or both keys.
    let extras = match b.get("extras") {
        None | Some(Value::Null) => None,
        Some(e) => {
            let gift = match e.get("giftVariantId") {
                Some(Value::Null) => None,
                g @ Some(_) => match zod_uuid(g) {
                    Some(u) => Some(u),
                    None => return None,
                },
                None => return None,
            };
            let Some(list) = e.get("addonVariantIds").and_then(Value::as_array).filter(|a| a.len() <= 3) else { return None };
            let mut addons = vec![];
            for a in list {
                match zod_uuid(Some(a)) {
                    Some(u) => addons.push(u),
                    None => return None,
                }
            }
            Some((gift, addons))
        }
    };
    Some(BreakReq { deal, product, lines, extras })
}

/// `addBreakAction`: `{}` when the tier went in, else `{error}` in words.
async fn add_break(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let failed = || Ok(json_res(StatusCode::OK, &json!({ "error": QB_FAILED })));
    // No chat cookie check: `addBreakAction` posts no Inbox cart line.
    let attribution = match visitor::read_attribution(&ctx.headers) {
        Ok(a) => a,
        Err(visitor::Unsure(why)) => return Ok(fallback(why)),
    };
    let Some(BreakReq { deal, product, lines, extras }) = break_request(body) else { return failed() };
    let before = cart_cookie(&ctx.headers);
    let existing = before;
    let market = ctx.market;
    let c = ctx.st.pool.get().await?;
    let headers = &ctx.headers;
    let out: Result<(Uuid, Option<String>), CartErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        let visitor_id = visitor::discovery_visitor(tx, headers).await?;
        let id = open_own_cart(tx, existing, attribution.as_ref(), visitor_id.as_deref()).await?;
        let ok = tier::tier_lines(tx, deal, product, &lines, visitor_id.as_deref()).await?;
        tier::add_tier_to_cart(tx, id, &ok, market).await?;
        if let Some((gift, addons)) = &extras {
            tier::add_deal_extras(tx, id, deal, *gift, addons).await?;
        }
        Ok::<_, CartErr>((id, visitor_id))
    });
    let res = match out {
        Ok((id, visitor_id)) => {
            note_ab_add(ctx).await;
            if let Some(v) = visitor_id {
                let variants: Vec<Uuid> = lines.iter().map(|l| l.0).collect();
                discovery_adds(ctx, &v, &variants).await;
            }
            return Ok(with_cookie(json_res(StatusCode::OK, &json!({})), before, Some(id)));
        }
        Err(CartErr::Other(e)) if e.to_string() == deals::NOT_PORTED_DISPLACED => return Ok(fallback("discount segments")),
        Err(CartErr::DealChanged) => QB_CHANGED.to_string(),
        Err(CartErr::TierOutOfStock { title, left }) => format!("Only {left} left in {title}. Pick another one."),
        // PreorderLimitReached is a kind of OutOfStock in TS, so it reads the same here.
        Err(CartErr::OutOfStock | CartErr::PreorderLimitReached) => QB_SOLD_OUT_NOW.to_string(),
        Err(e) => match refusal(&e, words(&ctx.headers)) {
            Some(w) => w,
            None => {
                eprintln!("quantity break add failed: {e}");
                QB_FAILED.to_string()
            }
        },
    };
    Ok(json_res(StatusCode::OK, &json!({ "error": res })))
}

fn parse_json(body: &[u8]) -> Option<Value> {
    serde_json::from_slice(body).ok()
}

/// `addLineAction`: `{}` when added, `{error}` in words, 500 for anything else (Next rethrows).
async fn add_line(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let b = parse_json(body).unwrap_or(Value::Null);
    let Some(variant) = b.get("variantId").and_then(Value::as_str).and_then(|v| Uuid::parse_str(v).ok()) else {
        return Ok(text(StatusCode::BAD_REQUEST, "text/plain", "variantId".into()));
    };
    let quantity = b.get("quantity").and_then(Value::as_i64).unwrap_or(1).max(1);
    let before = cart_cookie(&ctx.headers);
    let mut cart_id = before;
    let res = match add_to_own_cart(ctx, &mut cart_id, variant, quantity).await? {
        Added::Fallback(why) => return Ok(fallback(&why)),
        Added::Units(n) if n < 1 => json_res(StatusCode::OK, &json!({ "error": words(&ctx.headers).at_most })),
        Added::Units(_) => {
            // A title lookup that fails throws in Next too (500).
            chat_add(ctx, cart_id, variant, quantity).await?;
            json_res(StatusCode::OK, &json!({}))
        }
        Added::Refused(w) => json_res(StatusCode::OK, &json!({ "error": w })),
        Added::Failed(e) => return Err(e.to_string().into()),
    };
    Ok(with_cookie(res, before, cart_id))
}

/// `chatCartLine(storeId, cartId, 'add', variantId, count)` after an add that put something
/// in: the title from the cart (`getCart`), then `postChatCartLine`. Only with a chat cookie.
async fn chat_add(ctx: &Ctx, cart_id: Option<Uuid>, variant: Uuid, quantity: i64) -> Result<(), AnyErr> {
    let (Ok(Some(token)), Some(cart)) = (chat_token(&ctx.headers), cart_id) else { return Ok(()) };
    let title = chat::line_title(ctx, cart, variant).await?;
    chat::post_cart_line(ctx, &token, chat::CartEvent { action: "add", variant, title, quantity, cart }).await;
    Ok(())
}

fn with_cookie(mut res: Response, before: Option<Uuid>, now: Option<Uuid>) -> Response {
    if let Some(id) = now.filter(|id| Some(*id) != before) {
        set_cart_cookie(&mut res, id);
    }
    res
}

/// `setQuantityAction`.
async fn set_quantity(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let token = match chat_token(&ctx.headers) {
        Ok(t) => t,
        Err(why) => return Ok(fallback(&why)),
    };
    let b = parse_json(body).unwrap_or(Value::Null);
    let line = b.get("lineId").and_then(Value::as_str).unwrap_or("");
    // The editor's sample lines (`isSampleLine`) are a picture: no cart holds them.
    let Ok(line) = Uuid::parse_str(line) else { return Ok(json_res(StatusCode::OK, &json!({}))) };
    let quantity = b.get("quantity").and_then(Value::as_f64).unwrap_or(0.0);
    if quantity.fract() != 0.0 {
        return Ok(text(StatusCode::BAD_REQUEST, "text/plain", "quantity".into()));
    }
    let Some(cart_id) = cart_cookie(&ctx.headers) else { return Ok(json_res(StatusCode::OK, &json!({}))) };
    // A browser that chatted: the line as it was (its own `getCart`, written) for Inbox's line.
    let before = match &token {
        Some(_) => chat::line_before(ctx, cart_id, line).await?,
        None => None,
    };
    let c = ctx.st.pool.get().await?;
    let r: Result<(), AnyErr> =
        write_tx!(&c, ctx.store, ctx.catalog, |tx| async { cart::set_line_quantity(tx, cart_id, line, quantity as i64).await });
    r?;
    drop(c);
    if let (Some(token), Some((variant, title))) = (token, before) {
        let q = quantity as i64;
        let action = if q <= 0 { "remove" } else { "quantity" };
        chat::post_cart_line(ctx, &token, chat::CartEvent { action, variant, title, quantity: q, cart: cart_id }).await;
    }
    Ok(json_res(StatusCode::OK, &json!({})))
}

/// `removeDiscountAction` (the cart is `checkoutCartId`: Buy it now's, the checkout session's,
/// else the plain cart cookie).
async fn remove_discount(ctx: &Ctx) -> Result<Response, AnyErr> {
    let Some(cart_id) = visitor::checkout_cart_id(&ctx.headers, &ctx.st.secret)? else {
        return Ok(json_res(StatusCode::OK, &json!({})));
    };
    let c = ctx.st.pool.get().await?;
    let r: Result<(), AnyErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async { cart::clear_discount_code(tx, cart_id).await });
    r?;
    Ok(json_res(StatusCode::OK, &json!({})))
}

/// `APPLY_DISCOUNT_RULE`: 20 tries per 10 minutes, per IP and per cart (sliding window, in
/// memory per process; Next shares its window through Dragonfly).
const APPLY_LIMIT: usize = 20;
const APPLY_WINDOW_MS: u64 = 10 * 60_000;

fn apply_limited(key: &str) -> bool {
    use std::collections::{HashMap, VecDeque};
    use std::sync::{Mutex, OnceLock};
    static HITS: OnceLock<Mutex<HashMap<String, VecDeque<u64>>>> = OnceLock::new();
    let now = crate::platform::now_ms();
    let mut map = HITS.get_or_init(Default::default).lock().unwrap();
    if map.len() > 50_000 {
        map.retain(|_, q| q.back().is_some_and(|t| *t > now.saturating_sub(APPLY_WINDOW_MS)));
    }
    let q = map.entry(key.to_string()).or_default();
    while q.front().is_some_and(|t| *t <= now.saturating_sub(APPLY_WINDOW_MS)) {
        q.pop_front();
    }
    q.push_back(now);
    if q.len() > APPLY_LIMIT * 4 {
        q.pop_front();
    }
    q.len() > APPLY_LIMIT
}

/// `applyDiscountAction`: `{ok:true}` once the code is kept on the cart, else
/// `{ok:false, reason}` (coarse: an unknown code never says why).
async fn apply_discount(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let b = parse_json(body).unwrap_or(Value::Null);
    let Some(code) = b.get("code").and_then(Value::as_str).map(str::to_string) else {
        return Ok(text(StatusCode::BAD_REQUEST, "text/plain", "code".into()));
    };
    let refused = |reason: &str| Ok(json_res(StatusCode::OK, &json!({ "ok": false, "reason": reason })));
    let Some(cart_id) = visitor::checkout_cart_id(&ctx.headers, &ctx.st.secret)? else { return refused("invalid") };
    // The theme editor's sample cart (`editorSampleCart`) is Next's.
    if ctx.headers.get("x-theme-design-mode").and_then(|v| v.to_str().ok()) == Some("1") {
        return Ok(fallback("theme editor"));
    }
    let ip = crate::platform::rate_limit::client_ip(&ctx.headers, ctx.st.trusted_proxy, None);
    let by_ip = apply_limited(&format!("ratelimit:discount-apply:ip:{}:{ip}", ctx.store));
    let by_cart = apply_limited(&format!("ratelimit:discount-apply:cart:{}:{cart_id}", ctx.store));
    if by_ip || by_cart {
        return refused("invalid");
    }
    let c = ctx.st.pool.get().await?;
    let shopper = discounts::Shopper::default();
    let out: Result<Result<(), &'static str>, AnyErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        match discounts::check_code(tx, cart_id, &code, &shopper).await? {
            Ok(_) => {
                tx.execute("update cart set discount_code = $2 where cart.id = $1", &[&cart_id, &discounts::normalise_code(&code)]).await?;
                Ok(Ok(()))
            }
            Err(reason) => Ok(Err(reason)),
        }
    });
    match out? {
        Ok(()) => Ok(json_res(StatusCode::OK, &json!({ "ok": true }))),
        Err(reason) => refused(reason),
    }
}

/// `/cart.js`: `cartCountAction` (getCart, which re-prices an open cart) and the total in the
/// market's currency (`requestPriceCents`).
async fn theme_cart(ctx: &Ctx) -> Result<Response, AnyErr> {
    let (count, subtotal) = match cart_cookie(&ctx.headers) {
        None => (0, 0),
        Some(id) => {
            let c = ctx.st.pool.get().await?;
            let r: Result<Option<cart::Summary>, AnyErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async { cart::get_cart(tx, id).await });
            match r {
                Ok(Some(s)) if s.status == "open" => (s.item_count, s.subtotal),
                Ok(_) => (0, 0),
                Err(e) if e.to_string() == deals::NOT_PORTED_DISPLACED => return Ok(fallback("discount segments")),
                Err(e) => return Err(e),
            }
        }
    };
    let total = price_cents(ctx, subtotal).await?;
    Ok(json_res(StatusCode::OK, &json!({ "item_count": count, "total_price": total, "items": [] })))
}

/// `requestPriceCents`: rupees to the market's currency, in hundredths.
async fn price_cents(ctx: &Ctx, paise: i64) -> Result<i64, AnyErr> {
    use crate::pages::data::{db::Tx, pricing};
    let c = ctx.st.pool.get().await?;
    let tx = Tx::begin(&c, ctx.store, ctx.catalog).await?;
    let p = pricing::market_pricing_for(&tx, ctx.market).await;
    tx.end().await;
    Ok(pricing::presentment_cents(paise, p?.as_ref(), None))
}

/// The theme form's lines: `id` + `quantity`, or `items[]` (JSON or `items[0][id]` form fields).
fn theme_lines(ctype: &str, body: &[u8]) -> Option<Vec<(String, f64)>> {
    let qty = |v: Option<&Value>| -> f64 {
        let n = match v {
            Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
            Some(Value::String(s)) => js_number(s),
            Some(Value::Bool(true)) => 1.0,
            _ => 0.0,
        };
        if n == 0.0 || n.is_nan() {
            1.0
        } else {
            n
        }
    };
    if ctype.contains("application/json") {
        let Some(b) = parse_json(body) else { return Some(vec![]) };
        if b.is_null() {
            return Some(vec![]);
        }
        let items: Vec<Value> = match b.get("items") {
            None | Some(Value::Null) => vec![b.clone()],
            Some(Value::Array(a)) => a.clone(),
            Some(_) => vec![],
        };
        return Some(
            items
                .iter()
                .filter_map(|i| {
                    let id = match i.get("id") {
                        Some(Value::String(s)) => s.clone(),
                        Some(Value::Number(n)) => js_num_string(n),
                        _ => return None,
                    };
                    Some((id, qty(i.get("quantity"))))
                })
                .collect(),
        );
    }
    let fields = form_fields(ctype, body)?;
    let get = |k: &str| fields.iter().find(|(f, _)| f == k).map(|(_, v)| v.clone());
    let mut items = vec![];
    for (k, v) in &fields {
        let Some(at) = k.strip_prefix("items[").and_then(|r| r.strip_suffix("][id]")) else { continue };
        if at.is_empty() || !at.bytes().all(|b| b.is_ascii_digit()) || v.is_empty() {
            continue;
        }
        let q = get(&format!("items[{at}][quantity]")).map(Value::String);
        items.push((v.clone(), qty(q.as_ref())));
    }
    if !items.is_empty() {
        return Some(items);
    }
    Some(match get("id").filter(|v| !v.is_empty()) {
        Some(id) => vec![(id, qty(get("quantity").map(Value::String).as_ref()))],
        None => vec![],
    })
}

/// `req.formData()`'s text fields: a urlencoded body, or a browser `FormData` post (an imported
/// theme's card Quick add posts `new FormData(form)`, local end-to-end check 1 Jan 2027: Rust
/// answered "Choose a product"). A file part is not a string to `formData().get`, so it is left
/// out. None for a multipart body Rust does not read: Next does it.
fn form_fields(ctype: &str, body: &[u8]) -> Option<Vec<(String, String)>> {
    if !ctype.trim_start().to_ascii_lowercase().starts_with("multipart/form-data") {
        return Some(form_urlencoded::parse(body).into_owned().collect());
    }
    let parts = forms::parse_multipart(ctype, body).ok()?;
    Some(
        parts
            .into_iter()
            .filter_map(|(k, v)| match v {
                forms::PartValue::Text(t) => Some((k, t)),
                forms::PartValue::File { .. } => None,
            })
            .collect(),
    )
}

/// `Number(s)` for a form value.
fn js_number(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() {
        return 0.0;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// `String(n)` for a JSON number id (whole numbers print without a decimal point).
fn js_num_string(n: &serde_json::Number) -> String {
    if let Some(i) = n.as_i64() {
        return i.to_string();
    }
    if let Some(u) = n.as_u64() {
        return u.to_string();
    }
    let f = n.as_f64().unwrap_or(0.0);
    if f.fract() == 0.0 && f.abs() < 1e21 {
        format!("{f:.0}")
    } else {
        f.to_string()
    }
}

/// `resolveThemeVariantId`: a UUID as is, else the whole-number id a theme was shown (the
/// first 12 hex digits of the UUID, as `uuidPrefixOf` reads them), when exactly one matches.
async fn theme_variant(ctx: &Ctx, raw: &str) -> Result<Option<Uuid>, AnyErr> {
    if raw.len() == 36 {
        if let Ok(u) = Uuid::parse_str(raw) {
            return Ok(Some(u));
        }
    }
    let Some(prefix) = uuid_prefix_of(raw) else { return Ok(None) };
    let c = ctx.st.pool.get().await?;
    let tx = crate::pages::data::db::Tx::begin(&c, ctx.store, ctx.catalog).await?;
    let rows = tx.query("select id from variant where id::text like $1 limit 2", &[&format!("{prefix}%")]).await;
    tx.end().await;
    let rows = rows?;
    Ok((rows.len() == 1).then(|| rows[0].get(0)))
}

/// `uuidPrefixOf` (theme-import/numeric-id.ts): 41 bits of ms since 2020 and 12 random bits.
fn uuid_prefix_of(raw: &str) -> Option<String> {
    let n = js_number(raw);
    if !(n.fract() == 0.0 && n >= 0.0 && n <= 9_007_199_254_740_991.0) {
        return None;
    }
    let n = n as u64;
    let rand = n % 4096;
    let ms = (n - rand) / 4096 + 1_577_836_800_000;
    let hex = format!("{ms:012x}");
    Some(format!("{}-{}-7{rand:03x}-", &hex[..8], &hex[8..12]))
}

/// Next's `theme-actions/cart-add` route.
async fn theme_cart_add(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let ctype = ctx.headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let wants_json = ctx.headers.get(header::ACCEPT).and_then(|v| v.to_str().ok()).unwrap_or("").contains("application/json");
    let Some(lines) = theme_lines(&ctype, body) else { return Ok(fallback("cart:multipart")) };
    if lines.is_empty() {
        return Ok(text(StatusCode::UNPROCESSABLE_ENTITY, "text/plain", "Choose a product".into()));
    }
    let before = cart_cookie(&ctx.headers);
    let mut cart_id = before;
    let w = words(&ctx.headers);
    let mut reason: Option<String> = None;
    let mut at = String::new();
    for (raw, quantity) in lines.iter().take(20) {
        at = raw.clone();
        let Some(variant) = theme_variant(ctx, raw).await? else {
            reason = Some(w.failed.into());
            break;
        };
        // `addLineAction(variantId, Math.min(quantity, 99))` → `Math.max(1, quantity)`.
        let q = quantity.min(99.0).max(1.0);
        if q.fract() != 0.0 {
            // A fraction reaches Postgres' integer column in Next and fails there.
            reason = Some(w.failed.into());
            break;
        }
        match add_to_own_cart(ctx, &mut cart_id, variant, q as i64).await? {
            Added::Fallback(why) => return Ok(fallback(&why)),
            Added::Units(n) if n < 1 => {
                reason = Some(w.at_most.into());
                break;
            }
            Added::Units(_) => {
                // `addLineAction`'s chat line; a failed title lookup is caught by the route.
                if chat_add(ctx, cart_id, variant, q as i64).await.is_err() {
                    reason = Some(w.failed.into());
                    break;
                }
            }
            Added::Refused(r) => {
                reason = Some(r);
                break;
            }
            Added::Failed(_) => {
                reason = Some(w.failed.into());
                break;
            }
        }
    }
    let res = match reason {
        Some(reason) if wants_json => {
            json_res(StatusCode::UNPROCESSABLE_ENTITY, &json!({ "status": 422, "message": reason, "description": reason }))
        }
        Some(reason) => {
            let mut r = back_to(&ctx.headers);
            let v = format!(
                "wc_cart_refused={}; Path=/; Max-Age=60; SameSite=Lax",
                encode_uri_component(&format!("{at}|{reason}"))
            );
            r.headers_mut().append(header::SET_COOKIE, HeaderValue::from_str(&v)?);
            r
        }
        None if wants_json => json_res(StatusCode::OK, &json!({ "ok": true })),
        None => see_other("/cart"),
    };
    Ok(with_cookie(res, before, cart_id))
}

fn see_other(location: &str) -> Response {
    Response::builder()
        .status(StatusCode::SEE_OTHER)
        .header(header::LOCATION, location)
        .body(Body::empty())
        .unwrap()
}

/// `backTo(req, null)`: the referring page on this host, else `/`.
fn back_to(headers: &HeaderMap) -> Response {
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
    let target = headers
        .get(header::REFERER)
        .and_then(|v| v.to_str().ok())
        .and_then(|r| url::Url::parse(r).ok())
        .filter(|u| {
            let h = match u.port() {
                Some(p) => format!("{}:{p}", u.host_str().unwrap_or("")),
                None => u.host_str().unwrap_or("").to_string(),
            };
            h == host
        })
        .map(|u| format!("{}{}", u.path(), u.query().map(|q| format!("?{q}")).unwrap_or_default()))
        .unwrap_or_else(|| "/".into());
    see_other(&target)
}

/// JS `encodeURIComponent`.
fn encode_uri_component(s: &str) -> String {
    const KEEP: &[u8] = b"-_.!~*'()";
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || KEEP.contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn theme_lines_shapes() {
        let theme_lines = |c: &str, b: &[u8]| theme_lines(c, b).expect("read");
        assert_eq!(theme_lines("application/json", br#"{"id":123,"quantity":"2"}"#), vec![("123".into(), 2.0)]);
        assert_eq!(
            theme_lines("application/json", br#"{"items":[{"id":"a","quantity":0},{"id":null}]}"#),
            vec![("a".into(), 1.0)]
        );
        assert_eq!(
            theme_lines("application/x-www-form-urlencoded", b"items[0][id]=v1&items[0][quantity]=3&items[1][id]=v2"),
            vec![("v1".into(), 3.0), ("v2".into(), 1.0)]
        );
        assert_eq!(theme_lines("application/x-www-form-urlencoded", b"id=9&quantity=x"), vec![("9".into(), 1.0)]);
        assert!(theme_lines("application/json", b"null").is_empty());
    }

    #[test]
    fn theme_lines_from_a_browser_form_data_post() {
        // An imported theme's card Quick add: `fetch(form.action, { body: new FormData(form) })`.
        let ct = "multipart/form-data; boundary=----WebKitFormBoundaryAbC123";
        let body = "------WebKitFormBoundaryAbC123\r\nContent-Disposition: form-data; name=\"form_type\"\r\n\r\nproduct\r\n\
            ------WebKitFormBoundaryAbC123\r\nContent-Disposition: form-data; name=\"id\"\r\n\r\n900734524809216\r\n\
            ------WebKitFormBoundaryAbC123\r\nContent-Disposition: form-data; name=\"quantity\"\r\n\r\n2\r\n\
            ------WebKitFormBoundaryAbC123--\r\n";
        assert_eq!(theme_lines(ct, body.as_bytes()), Some(vec![("900734524809216".into(), 2.0)]));
        // Not one Rust reads (no boundary): handed to Next, never "Choose a product".
        assert_eq!(theme_lines("multipart/form-data", body.as_bytes()), None);
    }

    #[test]
    fn numeric_ids() {
        // numericId('0190a8f2-1c2d-7e3f-...'): (0x0190a8f21c2d - EPOCH) * 4096 + 0xe3f
        let ms = 0x0190a8f21c2du64 - 1_577_836_800_000;
        let n = ms * 4096 + 0xe3f;
        assert_eq!(uuid_prefix_of(&n.to_string()).as_deref(), Some("0190a8f2-1c2d-7e3f-"));
        assert_eq!(uuid_prefix_of("-1"), None);
        assert_eq!(uuid_prefix_of("abc"), None);
    }

    #[test]
    fn uri_component() {
        assert_eq!(encode_uri_component("a b|ç"), "a%20b%7C%C3%A7");
    }
}
