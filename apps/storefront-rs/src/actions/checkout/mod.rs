//! Checkout steps before the order exists (Rust plan part 2, step 3). Off like every action.
//!
//! - `POST /rs/actions/checkout/contact` `{email?, phone?, name?}`: `captureContactAction`
//!   (`captureCartContact`, cart/abandoned.ts) on the checkout's cart (`checkoutCartId`). Next
//!   also warms its courier connections after it (`openCheckoutCouriers`); nothing to copy here.
//! - `POST /rs/actions/checkout/gst` `{totalPaise, reductionPaise, stateCode}`:
//!   `checkoutGstAction` → `previewCartGst` (60 a minute per IP), `null` or the four figures.
//!
//! - `POST /rs/actions/checkout/delivery-quote` `{pincode, stateCode, insure?, quoteId?}`:
//!   `checkoutDelivery`, with live courier rate calls (live.rs) and carts split by location or by
//!   product rules (split.rs); see quote.rs for what hands back.
//! - `POST /rs/actions/checkout/methods` `{currency?}`: `storeCheckoutMethods` (methods.rs), the
//!   ways to pay the summary offers.
//! - `POST /rs/actions/checkout/discount` `{contact?: {email, phone}}`: `cartDiscountView`
//!   (discount_view.rs), the summary's discount line.
//!
//! - `POST /rs/actions/checkout/place-plan` `{...placeOrder input}`: placeOrder as a plan that
//!   writes nothing (place_plan.rs), for Next's shadow compare (`STOREFRONT_RS_PLACE_SHADOW`).
//!
//! - `POST /rs/actions/checkout/place-decision` `{...placeOrder input}`: what the Pay press would
//!   decide (order / draft / refused / replay, money, refusal reason, the gateway attempt), read
//!   only (place_decision.rs, step 11), for `STOREFRONT_RS_PLACE_ORDER_SHADOW`.
//!
//! - `POST /rs/actions/checkout/place` `{...placeOrder input}`: placeOrder that writes, in one
//!   transaction (place_write.rs): `{placed}` committed, `{refused}` or 501 nothing written.
//!   Next asks it only with `STOREFRONT_RS_PLACE=1`; the gateway is still started by Next.
//!
//! - `POST /rs/actions/checkout/return-plan` and `checkout/recover-plan`: the redirects of
//!   `/checkout/return/<provider>` and `/checkout/recover/<token>` as read-only plans for Next's
//!   shadow compare (`STOREFRONT_RS_CHECKOUT_ROUTES_SHADOW`, step 9, return_routes.rs).
//!
//! - `POST /rs/actions/checkout/back-plan` and `checkout/start-plan`: the redirects of
//!   `/checkout/back/<number>` and `/checkout/start`, the same way (back_start.rs, step 9b).
//!
//! - `POST /rs/actions/checkout/page-plan` `{path, marketPricing, props}`: the checkout form page
//!   drawn from the props Next gave it, with Rust's own ways to pay and discount line compared,
//!   for Next's shadow compare (`STOREFRONT_RS_CHECKOUT_PAGE_SHADOW`, step 10, page_plan.rs).
//!
//! See docs/actions-plan.md.
pub mod back_start;
pub mod delivery_db;
pub mod discount_view;
pub mod gateway_start;
pub mod handoff;
pub mod gst;
pub mod live;
pub mod methods;
pub mod page_plan;
pub mod pay_settings;
pub mod pay_actions;
pub mod place_decision;
pub mod place_plan;
pub mod place_write;
pub mod return_routes;
pub mod split;
pub mod quote;
pub mod store_credit;
pub mod summary;
pub mod zone;

use super::{db::write_tx, json_res, parse_json, visitor, Ctx};
use crate::{text, AnyErr};
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::{json, Value};

/// Routes under `checkout/`; None when the path is not one of them.
pub(super) async fn route(ctx: &Ctx, method: &str, action: &str, body: &[u8]) -> Option<Result<Response, AnyErr>> {
    Some(match (method, action) {
        ("POST", "checkout/contact") => contact(ctx, body).await,
        ("POST", "checkout/gst") => gst_preview(ctx, body).await,
        ("POST", "checkout/gift-card") => gift_card(ctx, body).await,
        ("POST", "checkout/summary") => Ok(summary_route(body)),
        ("POST", "checkout/store-credit") => store_credit_route(ctx).await,
        ("POST", "checkout/delivery-facts") => delivery_facts(ctx, body).await,
        ("POST", "checkout/delivery-quote") => delivery_quote(ctx, body).await,
        ("POST", "checkout/methods") => methods_route(ctx, body).await,
        ("POST", "checkout/discount") => discount_route(ctx, body).await,
        ("POST", "checkout/place-plan") => place_plan_route(ctx, body).await,
        ("POST", "checkout/place-decision") => place_decision_route(ctx, body).await,
        ("POST", "checkout/place") => place_route(ctx, body).await,
        ("POST", "checkout/pay-plan") => pay_plan_route(ctx, body).await,
        ("POST", "checkout/pay") => pay_route(ctx, body).await,
        ("POST", "checkout/return-plan") => return_plan_route(ctx, body).await,
        ("POST", "checkout/recover-plan") => recover_plan_route(ctx, body).await,
        ("POST", "checkout/back-plan") => back_plan_route(ctx, body).await,
        ("POST", "checkout/start-plan") => start_plan_route(ctx, body).await,
        ("POST", "checkout/page-plan") => page_plan::route(ctx, body).await,
        _ => return None,
    })
}

/// A contact field: absent / null → None; a string → its JS-trimmed text; anything else is
/// a 500 in Next (`.trim` of a non-string throws).
fn field(b: &Value, k: &str) -> Result<Option<String>, ()> {
    match b.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(gst::js_trim(s).to_string())),
        Some(_) => Err(()),
    }
}

/// `captureContactAction`: `{}` (Next answers nothing) after the open cart keeps the contact.
async fn contact(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let b = parse_json(body).unwrap_or(Value::Null);
    // Next looks for the cart before it reads a field.
    let Some(cart) = visitor::checkout_cart_id(&ctx.headers, &ctx.st.secret)? else { return Ok(json_res(StatusCode::OK, &json!({}))) };
    let (Ok(email), Ok(phone), Ok(name)) = (field(&b, "email"), field(&b, "phone"), field(&b, "name")) else {
        return Ok(text(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "Internal error".into()));
    };
    let email = email.map(|e| e.to_lowercase()).filter(|e| !e.is_empty());
    let phone = phone.filter(|p| !p.is_empty());
    let name = name.filter(|n| !n.is_empty());
    let c = ctx.st.pool.get().await?;
    let r: Result<u64, AnyErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        tx.execute(
            "update cart set email = $2, phone = $3, customer_name = $4, updated_at = now() \
             where (cart.id = $1 and cart.status = 'open')",
            &[&cart, &email, &phone, &name],
        )
        .await
    });
    r?;
    Ok(json_res(StatusCode::OK, &json!({})))
}

/// `POST checkout/summary`: `checkoutTotals` on the form's own inputs (preview only, like the
/// browser's; `placeOrder` re-prices everything). 500 for a body that is not JSON.
fn summary_route(body: &[u8]) -> Response {
    match parse_json(body) {
        Some(b) if b.is_object() => json_res(StatusCode::OK, &summary::checkout_totals(&b)),
        _ => text(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "Internal error".into()),
    }
}

/// `POST checkout/store-credit`: `{balancePaise}` the summary offers (0 for a guest).
async fn store_credit_route(ctx: &Ctx) -> Result<Response, AnyErr> {
    let token = super::cookie(&ctx.headers, "wc_customer").map(str::to_string);
    let c = ctx.st.pool.get().await?;
    let secret = ctx.st.secret.clone();
    let r: Result<i64, AnyErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        match store_credit::session_customer(tx, token.as_deref(), &secret).await? {
            Some(id) => store_credit::spendable(tx, id).await,
            None => Ok(0),
        }
    });
    Ok(json_res(StatusCode::OK, &json!({ "balancePaise": r? })))
}

/// `GST_RULE`: 60 a minute per IP (in memory per process; Next shares it through Dragonfly).
fn gst_limited(ip: &str) -> bool {
    limited(&format!("ratelimit:checkout-gst:ip:{ip}"), 60, 60_000)
}

/// A sliding-window count per key, like `rateLimited` (true once over `LIMIT` in `WINDOW` ms).
fn limited(key: &str, limit: usize, window: u64) -> bool {
    use std::collections::{HashMap, VecDeque};
    use std::sync::{Mutex, OnceLock};
    static HITS: OnceLock<Mutex<HashMap<String, VecDeque<u64>>>> = OnceLock::new();
    #[allow(non_snake_case)]
    let (LIMIT, WINDOW) = (limit, window);
    let now = crate::platform::now_ms();
    let mut map = HITS.get_or_init(Default::default).lock().unwrap();
    if map.len() > 50_000 {
        map.retain(|_, q| q.back().is_some_and(|t| *t > now.saturating_sub(WINDOW)));
    }
    let q = map.entry(key.to_string()).or_default();
    while q.front().is_some_and(|t| *t <= now.saturating_sub(WINDOW)) {
        q.pop_front();
    }
    q.push_back(now);
    if q.len() > LIMIT * 4 {
        q.pop_front();
    }
    q.len() > LIMIT
}

/// `Number.isFinite(v) ? Math.round(v) : 0`.
fn rounded(v: Option<&Value>) -> f64 {
    match v.and_then(Value::as_f64) {
        Some(f) if f.is_finite() => super::discounts::js_round(f),
        _ => 0.0,
    }
}

/// `checkoutGstAction`.
async fn gst_preview(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let b = parse_json(body).unwrap_or(Value::Null);
    let Some(cart) = visitor::checkout_cart_id(&ctx.headers, &ctx.st.secret)? else { return Ok(json_res(StatusCode::OK, &Value::Null)) };
    let ip = crate::platform::rate_limit::client_ip(&ctx.headers, ctx.st.trusted_proxy, None);
    if gst_limited(&ip) {
        return Ok(json_res(StatusCode::OK, &Value::Null));
    }
    if !b.is_object() {
        // `input.totalPaise` of a missing input throws in Next.
        return Ok(text(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "Internal error".into()));
    }
    let total = rounded(b.get("totalPaise"));
    let reduction = rounded(b.get("reductionPaise"));
    let state = b.get("stateCode").and_then(Value::as_str).filter(|s| s.encode_utf16().count() <= 4).map(str::to_string);
    let c = ctx.st.pool.get().await?;
    let r: Result<[f64; 4], AnyErr> =
        write_tx!(&c, ctx.store, ctx.catalog, |tx| async { gst::preview_cart_gst(tx, cart, total, reduction, state.as_deref()).await });
    let [tax, cgst, sgst, igst] = r?;
    Ok(json_res(StatusCode::OK, &json!({ "taxPaise": tax as i64, "cgstPaise": cgst as i64, "sgstPaise": sgst as i64, "igstPaise": igst as i64 })))
}

/// `checkGiftCardAction` → `findRedeemableGiftCard`: the balance of a typed code, or why not
/// (`not_found`, `disabled`, `expired`, `empty`, `not_allowed`, `rate_limited`: 10 a minute per IP).
async fn gift_card(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    use sha2::{Digest, Sha256};
    let b = parse_json(body).unwrap_or(Value::Null);
    let ip = crate::platform::rate_limit::client_ip(&ctx.headers, ctx.st.trusted_proxy, None);
    if limited(&format!("ratelimit:gift-card-check:ip:{ip}"), 10, 60_000) {
        return Ok(json_res(StatusCode::OK, &json!({ "ok": false, "reason": "rate_limited" })));
    }
    let Some(raw) = b.get("code").and_then(Value::as_str).map(str::to_string) else {
        // `rawCode.toUpperCase()` of a non-string throws in Next.
        return Ok(text(StatusCode::INTERNAL_SERVER_ERROR, "text/plain", "Internal error".into()));
    };
    let refuse = |reason: &str| Ok(json_res(StatusCode::OK, &json!({ "ok": false, "reason": reason })));
    // `normaliseGiftCardCode`: upper case, then only A-Z and 0-9.
    let code: String = raw.to_uppercase().chars().filter(|c| c.is_ascii_uppercase() || c.is_ascii_digit()).collect();
    if code.len() < 8 {
        return refuse("not_found");
    }
    let hash: String = Sha256::digest(format!("{}:{code}", ctx.store).as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    let c = ctx.st.pool.get().await?;
    let r: Result<Option<(String, i32, Option<String>, bool, Option<i32>, i32, String)>, AnyErr> =
        write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
            let rows = tx
                .query(
                    "select last_characters, balance_paise, expires_on::text, disabled_at is not null, usage_limit, use_count, \
                       (select to_char(now() at time zone coalesce(store.timezone, 'Asia/Kolkata'), 'YYYY-MM-DD') from store where store.id = $2) \
                     from gift_card where gift_card.code_hash = $1",
                    &[&hash, &tx.store],
                )
                .await?;
            Ok(rows.first().map(|r| (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4), r.get(5), r.get::<_, Option<String>>(6).unwrap_or_default())))
        });
    let Some((last, balance, expires, disabled, usage_limit, use_count, today)) = r? else { return refuse("not_found") };
    if disabled {
        return refuse("disabled");
    }
    if expires.as_deref().is_some_and(|e| e < today.as_str()) {
        return refuse("expired");
    }
    if balance <= 0 {
        return refuse("empty");
    }
    if usage_limit.is_some_and(|l| use_count >= l) {
        return refuse("not_allowed");
    }
    Ok(json_res(StatusCode::OK, &json!({ "ok": true, "card": { "code": raw, "lastCharacters": last, "balancePaise": balance } })))
}

/// `POST checkout/delivery-facts` `{pincode, stateCode, countryCode?}`: what `checkoutDelivery`
/// reads before any courier is asked (the active Delivery options config with its version,
/// the zone quote, the shipping policy, the cart's line keys, parcel and rule facts), for the
/// parity harness and the quote route to come. `null` with no checkout cart.
async fn delivery_facts(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    use super::zodish::J;
    let b = parse_json(body).unwrap_or(Value::Null);
    let Some(cart) = visitor::checkout_cart_id(&ctx.headers, &ctx.st.secret)? else { return Ok(json_res(StatusCode::OK, &Value::Null)) };
    let to = zone::To {
        pincode: b.get("pincode").and_then(Value::as_str).unwrap_or_default().to_string(),
        state_code: b.get("stateCode").and_then(Value::as_str).map(String::from),
        country_code: b.get("countryCode").and_then(Value::as_str).map(String::from),
    };
    let c = ctx.st.pool.get().await?;
    let r: Result<J, AnyErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        let config = delivery_db::active_delivery_config(tx).await?;
        let zone = zone::quote_cart_shipping(tx, cart, &to).await?;
        let settings = delivery_db::load_shipping_settings(tx).await?;
        let lines = delivery_db::cart_line_keys(tx, cart).await?;
        let parcel = delivery_db::cart_parcel_for(tx, &lines, &settings).await?;
        let ids: Vec<uuid::Uuid> = lines.iter().map(|l| l.0).collect();
        let items = delivery_db::cart_item_facts(tx, &ids).await?;
        let mut o = J::obj();
        o.set("config", config.unwrap_or(J::Null));
        o.set("zone", zone.json);
        o.set("policy", delivery_db::shipping_policy(&settings));
        o.set("cartKey", zone.measure.map_or(J::Null, |m| J::Str(delivery_db::cart_key_of(&lines, m.0))));
        o.set(
            "lines",
            J::Arr(lines.iter().map(|(v, q)| {
                let mut l = J::obj();
                l.set("variantId", J::Str(v.to_string()));
                l.set("quantity", J::Num(*q as f64));
                l
            }).collect()),
        );
        o.set("parcel", parcel.to_j());
        o.set("items", J::Arr(items));
        Ok(o)
    });
    Ok(text(StatusCode::OK, "application/json", r?.stringify()))
}

/// `POST checkout/delivery-quote` `{pincode, stateCode, insure?, quoteId?}`: `checkoutDelivery`
/// (see quote.rs), or 501 + `x-rs-fallback` where Next must do it.
async fn delivery_quote(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let b = parse_json(body).unwrap_or(Value::Null);
    let Some(cart) = visitor::checkout_cart_id(&ctx.headers, &ctx.st.secret)? else { return Ok(json_res(StatusCode::OK, &Value::Null)) };
    let to = zone::To {
        pincode: b.get("pincode").and_then(Value::as_str).unwrap_or_default().to_string(),
        state_code: b.get("stateCode").and_then(Value::as_str).map(String::from),
        country_code: None,
    };
    let insure = b.get("insure").and_then(Value::as_bool);
    let quote_id = b.get("quoteId").and_then(Value::as_str).map(String::from);
    let secret = ctx.st.secret.clone();
    let c = ctx.st.pool.get().await?;
    let r: Result<quote::Quote, AnyErr> =
        write_tx!(&c, ctx.store, ctx.catalog, |tx| async { quote::checkout_delivery(tx, cart, &to, insure, quote_id.as_deref(), &secret).await });
    Ok(match r? {
        quote::Quote::Answer(j) => text(StatusCode::OK, "application/json", j.stringify()),
        quote::Quote::Fallback(why) => {
            let mut res = text(StatusCode::NOT_IMPLEMENTED, "text/plain", "Not ported".into());
            res.headers_mut().insert("x-rs-fallback", axum::http::HeaderValue::from_static(why));
            res
        }
    })
}

/// `POST checkout/methods` `{currency?}`: `storeCheckoutMethods` for the checkout page (who is
/// paying as `isStaffShopper` reads it: the `wc_staff_as` marker), or 501 + `x-rs-fallback`.
async fn methods_route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let b = parse_json(body).unwrap_or(Value::Null);
    let currency = match b.get("currency") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(s.clone()),
        Some(_) => return Ok(super::fallback("currency not a string")),
    };
    let marker = super::cookie(&ctx.headers, "wc_staff_as") == Some("1");
    let secret = ctx.st.secret.clone();
    let c = ctx.st.pool.get().await?;
    let r: Result<methods::Inputs, AnyErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async { methods::read_inputs(tx, ctx.store, marker).await });
    Ok(match methods::checkout_methods(&r?, currency.as_deref(), &secret) {
        methods::Methods::Answer(j) => text(StatusCode::OK, "application/json", j.stringify()),
        methods::Methods::Fallback(why) => super::fallback(why),
    })
}

/// `POST checkout/discount` `{contact?}`: `cartDiscountView(cart, contact)` on the checkout's
/// cart (null without one), or 501 + `x-rs-fallback`.
async fn discount_route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let b = parse_json(body).unwrap_or(Value::Null);
    let Some(cart) = visitor::checkout_cart_id(&ctx.headers, &ctx.st.secret)? else { return Ok(json_res(StatusCode::OK, &Value::Null)) };
    let s = |v: Option<&Value>| v.and_then(Value::as_str).map(String::from);
    let contact = b.get("contact").filter(|c| c.is_object()).map(|c| discount_view::Contact { email: s(c.get("email")), phone: s(c.get("phone")) });
    let token = super::cookie(&ctx.headers, "wc_customer").map(str::to_string);
    let secret = ctx.st.secret.clone();
    let c = ctx.st.pool.get().await?;
    let r: Result<discount_view::View, AnyErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        let me = store_credit::session_shopper(tx, token.as_deref(), &secret).await?.map(|(_, email)| email);
        discount_view::cart_discount_view(tx, cart, contact.as_ref(), me).await
    });
    Ok(match r {
        Ok(discount_view::View::Answer(j)) => text(StatusCode::OK, "application/json", j.stringify()),
        Ok(discount_view::View::Fallback(why)) => super::fallback(why),
        Err(e) if e.to_string() == super::deals::NOT_PORTED_DISPLACED => super::fallback("discount segments"),
        Err(e) => return Err(e),
    })
}

/// `POST checkout/pay-plan`: what a payment button would do (pay_actions.rs), on one read-only
/// snapshot that is always rolled back; or 501 + `x-rs-fallback`.
async fn pay_plan_route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let Some(input) = parse_json(body).filter(Value::is_object) else { return Ok(super::fallback("body not an object")) };
    let c = ctx.st.pool.get().await?;
    let tx = super::db::WTx::begin_snapshot(&c, ctx.store, ctx.catalog).await?;
    let session = super::cookie(&ctx.headers, "wc_customer");
    let r = pay_actions::pay_plan(&tx, &input, session, &ctx.st.secret).await;
    tx.rollback().await;
    Ok(match r? {
        pay_actions::Plan::Answer(v) => json_res(StatusCode::OK, &v),
        pay_actions::Plan::Fallback(why) => super::fallback(&why),
    })
}

/// `POST checkout/pay`: a payment button's database part (pay_actions.rs), committed only on an
/// answer; a hand-back or an error rolls back (nothing written). Only a failed commit is a 500.
async fn pay_route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let Some(input) = parse_json(body).filter(Value::is_object) else { return Ok(super::fallback("body not an object")) };
    let c = ctx.st.pool.get().await?;
    let tx = super::db::WTx::begin(&c, ctx.store, ctx.catalog).await?;
    let session = super::cookie(&ctx.headers, "wc_customer");
    match pay_actions::pay_write(&tx, &input, session, &ctx.st.secret).await {
        Ok(pay_actions::Plan::Answer(v)) => {
            tx.commit().await?;
            Ok(json_res(StatusCode::OK, &v))
        }
        Ok(pay_actions::Plan::Fallback(why)) => {
            tx.rollback().await;
            Ok(super::fallback(&why))
        }
        Err(e) => {
            tx.rollback().await;
            eprintln!("storefront-rs: pay: rolled back: {e}");
            Ok(super::fallback("rust error"))
        }
    }
}

/// `POST checkout/place-plan`: what placeOrder would write for this input (place_plan.rs), on
/// one read-only snapshot that is always rolled back; or 501 + `x-rs-fallback`.
async fn place_plan_route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let Some(input) = parse_json(body).filter(Value::is_object) else { return Ok(super::fallback("body not an object")) };
    let c = ctx.st.pool.get().await?;
    let tx = super::db::WTx::begin_snapshot(&c, ctx.store, ctx.catalog).await?;
    let r = place_plan::place_plan(&tx, &input).await;
    tx.rollback().await;
    Ok(match r? {
        place_plan::Plan::Answer(v) => json_res(StatusCode::OK, &v),
        place_plan::Plan::Fallback(why) => super::fallback(why),
    })
}

/// `POST checkout/place-decision`: what the Pay press would decide (place_decision.rs), on one
/// read-only snapshot that is always rolled back; or 501 + `x-rs-fallback`.
async fn place_decision_route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let Some(input) = parse_json(body).filter(Value::is_object) else { return Ok(super::fallback("body not an object")) };
    let c = ctx.st.pool.get().await?;
    let tx = super::db::WTx::begin_snapshot(&c, ctx.store, ctx.catalog).await?;
    let r = place_decision::place_decision(&tx, &input).await;
    tx.rollback().await;
    Ok(match r? {
        place_plan::Plan::Answer(v) => json_res(StatusCode::OK, &v),
        place_plan::Plan::Fallback(why) => super::fallback(why),
    })
}

/// `POST checkout/place`: placeOrder that writes (place_write.rs), in one transaction committed
/// only when the order is placed. `{placed}` = committed; `{refused}` and 501 + `x-rs-fallback`
/// = nothing written (Next places the order itself). An error before the commit is handed back
/// too (rolled back, so nothing was written); only a failed commit answers 500, the one outcome
/// Next cannot know.
async fn place_route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let Some(input) = parse_json(body).filter(Value::is_object) else { return Ok(super::fallback("body not an object")) };
    let secret = ctx.st.secret.clone();
    // Checkout always encrypts the customer's phone (`input.secret`); without the secret Rust
    // would store it plain.
    if secret.is_empty() {
        return Ok(super::fallback("no settings secret"));
    }
    // Nothing was sent to the database yet: every failure here is a clean hand-back.
    let c = match ctx.st.pool.get().await {
        Ok(c) => c,
        Err(e) => {
            eprintln!("storefront-rs: place: no connection: {e}");
            return Ok(super::fallback("rust error"));
        }
    };
    let tx = match super::db::WTx::begin(&c, ctx.store, ctx.catalog).await {
        Ok(tx) => tx,
        Err(e) => {
            eprintln!("storefront-rs: place: begin failed: {e}");
            return Ok(super::fallback("rust error"));
        }
    };
    match place_write::place_write(&tx, &input, &secret).await {
        Ok(place_write::Placed::Answer(v)) => {
            tx.commit().await?;
            Ok(json_res(StatusCode::OK, &json!({ "placed": v })))
        }
        Ok(place_write::Placed::Refused(v)) => {
            tx.rollback().await;
            Ok(json_res(StatusCode::OK, &json!({ "refused": v.get("refused").cloned().unwrap_or(Value::Null) })))
        }
        Ok(place_write::Placed::Fallback(why)) => {
            tx.rollback().await;
            Ok(super::fallback(&why))
        }
        Err(e) => {
            tx.rollback().await;
            eprintln!("storefront-rs: place: rolled back: {e}");
            Ok(super::fallback("rust error"))
        }
    }
}

/// `POST checkout/return-plan`: the redirect `/checkout/return/<provider>` chose
/// (return_routes.rs), on one read-only snapshot that is always rolled back.
async fn return_plan_route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let Some(input) = parse_json(body).filter(Value::is_object) else { return Ok(super::fallback("body not an object")) };
    let c = ctx.st.pool.get().await?;
    let tx = super::db::WTx::begin_snapshot(&c, ctx.store, ctx.catalog).await?;
    let r = return_routes::return_plan(&tx, &input, &ctx.st.secret, pay_now_ms()).await;
    tx.rollback().await;
    Ok(match r? {
        return_routes::Plan::Answer(v) => json_res(StatusCode::OK, &v),
        return_routes::Plan::Fallback(why) => super::fallback(&why),
    })
}

/// `POST checkout/recover-plan`: the redirect `/checkout/recover/<token>` chose, reading the
/// forwarded `wc_cart` cookie; read-only, always rolled back.
async fn recover_plan_route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let Some(input) = parse_json(body).filter(Value::is_object) else { return Ok(super::fallback("body not an object")) };
    let c = ctx.st.pool.get().await?;
    let tx = super::db::WTx::begin_snapshot(&c, ctx.store, ctx.catalog).await?;
    let own = super::cookie(&ctx.headers, super::CART_COOKIE);
    let r = return_routes::recover_plan(&tx, &input, own, &ctx.st.secret, pay_now_ms() as f64).await;
    tx.rollback().await;
    Ok(match r? {
        return_routes::Plan::Answer(v) => json_res(StatusCode::OK, &v),
        return_routes::Plan::Fallback(why) => super::fallback(&why),
    })
}

/// `POST checkout/back-plan`: the redirect `/checkout/back/<number>` chose, from the stored rows
/// and the forwarded `wc_ov` / `wc_customer` cookies (back_start.rs); read-only, always rolled back.
async fn back_plan_route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let Some(input) = parse_json(body).filter(Value::is_object) else { return Ok(super::fallback("body not an object")) };
    let c = ctx.st.pool.get().await?;
    let tx = super::db::WTx::begin_snapshot(&c, ctx.store, ctx.catalog).await?;
    let cookies = back_start::Cookies {
        order_view: super::cookie(&ctx.headers, "wc_ov"),
        customer: super::cookie(&ctx.headers, "wc_customer"),
        cart: None,
    };
    let r = back_start::back_plan(&tx, &input, &cookies, &ctx.st.secret, pay_now_ms()).await;
    tx.rollback().await;
    Ok(match r? {
        return_routes::Plan::Answer(v) => json_res(StatusCode::OK, &v),
        return_routes::Plan::Fallback(why) => super::fallback(&why),
    })
}

/// `POST checkout/start-plan`: the redirect `/checkout/start` chose, from the forwarded `wc_cart`
/// and `wc_customer` cookies (back_start.rs); read-only, always rolled back.
async fn start_plan_route(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let Some(input) = parse_json(body).filter(Value::is_object) else { return Ok(super::fallback("body not an object")) };
    let c = ctx.st.pool.get().await?;
    let tx = super::db::WTx::begin_snapshot(&c, ctx.store, ctx.catalog).await?;
    let cookies = back_start::Cookies {
        order_view: None,
        customer: super::cookie(&ctx.headers, "wc_customer"),
        cart: return_routes::own_cart_cookie(super::cookie(&ctx.headers, super::CART_COOKIE)),
    };
    let r = back_start::start_plan(&tx, &input, &cookies, &ctx.st.secret, pay_now_ms()).await;
    tx.rollback().await;
    Ok(match r? {
        return_routes::Plan::Answer(v) => json_res(StatusCode::OK, &v),
        return_routes::Plan::Fallback(why) => super::fallback(&why),
    })
}

fn pay_now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
