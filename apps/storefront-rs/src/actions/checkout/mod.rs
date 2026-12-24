//! Checkout steps before the order exists (Rust plan part 2, step 3). Off like every action.
//!
//! - `POST /rs/actions/checkout/contact` `{email?, phone?, name?}`: `captureContactAction`
//!   (`captureCartContact`, cart/abandoned.ts) on the checkout's cart (`checkoutCartId`). Next
//!   also warms its courier connections after it (`openCheckoutCouriers`); nothing to copy here.
//! - `POST /rs/actions/checkout/gst` `{totalPaise, reductionPaise, stateCode}`:
//!   `checkoutGstAction` → `previewCartGst` (60 a minute per IP), `null` or the four figures.
//!
//! Not here yet (in order): the delivery quote (Delivery options engine and zone rates, with the
//! courier rate APIs faked as the TS tests fake them), payment fees, gift cards and store credit,
//! then placing the order. See docs/actions-plan.md.
pub mod gst;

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

/// `GST_RULE`: 60 a minute per IP (in memory per process; Next shares it through Dragonfly).
fn gst_limited(ip: &str) -> bool {
    use std::collections::{HashMap, VecDeque};
    use std::sync::{Mutex, OnceLock};
    static HITS: OnceLock<Mutex<HashMap<String, VecDeque<u64>>>> = OnceLock::new();
    const LIMIT: usize = 60;
    const WINDOW: u64 = 60_000;
    let now = crate::platform::now_ms();
    let mut map = HITS.get_or_init(Default::default).lock().unwrap();
    if map.len() > 50_000 {
        map.retain(|_, q| q.back().is_some_and(|t| *t > now.saturating_sub(WINDOW)));
    }
    let q = map.entry(format!("ratelimit:checkout-gst:ip:{ip}")).or_default();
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
