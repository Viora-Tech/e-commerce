//! Money round 16 (26 Dec, unswept): the order page's refund dialog options, "Cancel order" with
//! its refund choice, and settling a received return with a refund or with store credit.
//!
//! Sources: routers/order-edit.ts (`refundOptions`, `cancel`), services/order-edit.service.ts,
//! core order/refund-routes.ts (`refundOptions`, `refundOrderAmount`), order/refund.ts
//! (`refundPayment`), order/staff-cancel.ts (`cancelOrderByStaff`), order/status.ts
//! (`cancelOrder`, `returnGiftCardPayments`), order/fulfillment-orders.ts
//! (`ensureFulfillmentOrders`, `releaseFulfillmentOrders`), order/committed-stock.ts
//! (`releaseCommittedStock`, `writeOffCommittedStock`), customers/store-credit-checkout.ts
//! (`releaseHeldStoreCredit`), discounts/usage.ts (`uncountOrderDiscountUses`);
//! routers/returns.ts (`refund`, `storeCredit`), core returns/resolve.ts (`refundReturn`,
//! `storeCreditReturn`, `payBack`, `returnValue`).
//!
//! Money safety: a gateway refund is an outside call that cannot be undone. Every case that would
//! hand the call back to TS is checked BEFORE the first gateway call (unknown gateway, a store
//! credit holder TS would create, a return holding exchange stock, a UTF-16 cut). After the first
//! gateway call, `seal` turns any later hand-back into a plain 500 (the transaction rolls back,
//! as TS's does when a later step throws), so TS never runs the same refund a second time.
//!
//! Hands back to TS (before any write or outside call):
//! - cancel: an imported order (TS takes it over first), an order with no parcels yet (TS plans
//!   them), a parcel with no location, "Also cancel courier label" (`cancelShipmentId`: the
//!   courier is asked), store credit without SETTINGS_SECRET, a missing or approval-held
//!   `orders.refund` grant;
//! - any refund through a gateway other than Razorpay, Cashfree, Snapmint, Velocity, Decentro;
//! - store credit whose holder would be a new customer made from the order's email or phone;
//! - a return holding exchange stock (TS releases the hold).
//!
//! Duplicated on purpose (to fold later): `refund_payment` is `orders_refund`'s core
//! (kit_writes_money.rs) made callable; `refund_presentment`, `slice16`, `ensure_parcels` are
//! copies of private helpers in kit_writes_money.rs and kit_writes_wave_o3.rs.

use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_money::{change_store_credit, format_inr, gift_card_balance, refund_to_store_credit, spent_return, Change};
use super::kit_writes_money2::{admin_razorpay, rzp_refund_once, Rzp};
use super::kit_writes_money3::{admin_gateway, Gw, RefundCtx, OTHER_GATEWAYS};
use super::kit_writes_orders1::{lock_return, return_row, ReturnRow};
use super::kit_writes_orders4::{bundle_note, bundle_of};
use super::mo_values::js_trim;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

fn store_of(ctx: &Ctx<'_>) -> Uuid {
    ctx.scope.member.store_id
}

/// A `CommerceError` from the core: its code and message. Each router maps it its own way.
#[derive(Debug, Clone)]
pub(super) struct Refusal {
    code: &'static str,
    msg: String,
}

pub(super) fn refusal(code: &'static str, msg: impl Into<String>) -> Refusal {
    Refusal { code, msg: msg.into() }
}

/// order-edit.service `asRpcError`: a CommerceError is a 400 with its words and `data.code`.
pub(super) fn edit_err(r: Refusal) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, r.msg).with_data(json!({ "code": r.code })))
}

/// returns.service `run`: a CommerceError is a 400 with its words only.
pub(super) fn returns_err(r: Refusal) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, r.msg))
}

fn internal(why: &str) -> Out {
    eprintln!("[money16] hand-back after a gateway refund turned into a 500: {why}");
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

/// After the first gateway call nothing may hand back (TS would run the refund again): a
/// hand-back becomes a 500 and the transaction rolls back, as a later throw does in TS.
pub(super) fn seal<T>(r: R<T>, outside: bool) -> R<T> {
    match r {
        Err(Out::Fallback(why)) if outside => Err(internal(&why)),
        other => other,
    }
}

/// `formatMoney(paise, 'INR', { showZeroDecimals: true })`.
fn inr2(paise: i64) -> String {
    let s = format_inr(paise);
    if paise % 100 == 0 {
        format!("{s}.00")
    } else {
        s
    }
}

/// JS `Math.round` for positive money maths.
fn js_round(x: f64) -> i64 {
    (x + 0.5).floor() as i64
}

/// JS `s.slice(0, n)` on UTF-16 units; a cut through a surrogate pair hands back.
fn slice16(s: &str, n: usize) -> R<String> {
    let mut out = String::new();
    let mut used = 0;
    for c in s.chars() {
        let w = c.len_utf16();
        if used + w > n {
            if used < n {
                return Err(back("refund note cut through a surrogate pair"));
            }
            break;
        }
        out.push(c);
        used += w;
    }
    Ok(out)
}

/// `refundPresentment(p, already, paise)`; None on a rupee payment.
fn refund_presentment(currency: &str, amount_minor: Option<i64>, payment_paise: i64, already: i64, paise: i64) -> Option<(String, i64)> {
    let cur = currency.to_ascii_uppercase();
    let minor = amount_minor?;
    if cur == "INR" {
        return None;
    }
    let to_minor = |p: i64| -> i64 {
        if p >= payment_paise {
            minor
        } else {
            js_round((minor as f64 * p as f64) / payment_paise as f64)
        }
    };
    Some((cur, (to_minor(already + paise) - to_minor(already)).max(0)))
}

const SPLIT_TENDER: [&str; 2] = ["gift_card", "store_credit"];
pub(super) const OFFLINE: [&str; 2] = ["cod", "manual"];

pub(super) fn is_split(p: &str) -> bool {
    SPLIT_TENDER.contains(&p)
}

// ---- gateways ---------------------------------------------------------------------------------

/// A connected gateway a refund can go through (`resolvePaymentProviders(...).providers` entry).
enum Gate {
    Razorpay(Rzp),
    Other(Gw),
}

/// `providers.find((p) => p.id === provider)`: the store's enabled, switched-on, valid gateway,
/// or None. A provider Rust has no adapter for hands back (before anything is written).
async fn gate_for(ctx: &Ctx<'_>, provider: &str) -> R<Option<Gate>> {
    if provider == "razorpay" || provider == "razorpay_upi" {
        return Ok(admin_razorpay(ctx, provider).await?.map(Gate::Razorpay));
    }
    if OTHER_GATEWAYS.contains(&provider) {
        return Ok(admin_gateway(ctx, provider).await?.map(Gate::Other));
    }
    Err(back(format!("gateway {provider} (no Rust adapter)")))
}

// ---- refundPayment ----------------------------------------------------------------------------

/// One `refundPayment` call (`RefundInput` plus the provider TS passes).
struct RefundArgs<'a> {
    payment: Uuid,
    amount: i64,
    reason: Option<String>,
    manual: bool,
    method: Option<&'a str>,
    created_by: Option<String>,
    sc_reason: Option<String>,
    /// None: left out (spent credit keeps its dates); Some(None): never; Some(Some(day)).
    sc_expires: Option<Option<String>>,
}

struct Refunded {
    id: Uuid,
    status: &'static str,
    /// A gateway was asked (money moved outside the database).
    outside: bool,
}

/// `refundPayment(ctx, provider, input)`. `gate` is the provider TS passes (None: null).
/// Ok(Err) is TS's `RefundNotAllowed` / `OrderPaymentInAnotherStore`.
async fn refund_payment(ctx: &Ctx<'_>, a: &RefundArgs<'_>, gate: Option<&Gate>) -> R<Result<Refunded, Refusal>> {
    const RNA: &str = "REFUND_NOT_ALLOWED";
    if a.amount <= 0 {
        return Ok(Err(refusal(RNA, "Refund amount must be a positive whole number of paise")));
    }
    let Some(head) = query_opt_c(ctx, r#"select "order_id" from "payment" where "payment"."id" = $1"#, &[&a.payment]).await? else {
        return Ok(Err(refusal(RNA, "Payment not found")));
    };
    let order: Uuid = head.get(0);
    query_c(ctx, r#"select "id" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let Some(p) = query_opt_c(
        ctx,
        r#"select "store_id", "status", "amount_paise", "provider", "provider_payment_id", "currency", "amount_minor"::int8, "provider_ref" from "payment" where "payment"."id" = $1 for update"#,
        &[&a.payment],
    )
    .await?
    else {
        return Ok(Err(refusal(RNA, "Payment not found")));
    };
    if p.get::<_, Uuid>(0) != store_of(ctx) {
        return Ok(Err(refusal("ORDER_PAYMENT_OTHER_STORE", "This order's payment belongs to another store; choose Refund: Later")));
    }
    let status: String = p.get(1);
    if status != "captured" && status != "refunded" {
        return Ok(Err(refusal(RNA, "Only captured payments can be refunded")));
    }
    let paid = i64::from(p.get::<_, i32>(2));
    let provider: String = p.get(3);
    let ppid: Option<String> = p.get(4);
    let currency: String = p.get(5);
    let amount_minor: Option<i64> = p.get(6);
    let provider_ref: Option<String> = p.get(7);
    let already = refunded_paise(ctx, a.payment).await?;
    let remaining = paid - already;
    if a.amount > remaining {
        return Ok(Err(refusal(RNA, format!("Only {remaining} paise left to refund on this payment"))));
    }
    let to_gift_card = provider == "gift_card";
    let store_credit = (a.method == Some("store_credit") || provider == "store_credit") && !to_gift_card;
    let offline = OFFLINE.contains(&provider.as_str()) || ((a.manual || store_credit) && !to_gift_card);
    let row_method: Option<String> = if store_credit {
        Some("store_credit".into())
    } else if offline {
        a.method.map(String::from)
    } else {
        None
    };
    if store_credit {
        let exp = a.sc_expires.as_ref().map(|o| o.as_deref());
        if let Err(e) = refund_to_store_credit(ctx, order, a.amount, a.created_by.clone(), a.sc_reason.clone(), exp, provider == "store_credit").await? {
            return Ok(Err(refusal(RNA, e.msg)));
        }
    }
    let mut refund_status: &'static str = "manual";
    let mut provider_refund_id: Option<String> = None;
    let mut presentment: Option<(String, i64)> = None;
    let mut outside = false;
    if to_gift_card {
        let Some(card) = ppid.clone() else {
            return Ok(Err(refusal(RNA, "Gift card payment has no card")));
        };
        refund_status = "processed";
        provider_refund_id = Some(card);
    } else if !offline {
        let Some(gate) = gate else {
            return Ok(Err(refusal(RNA, format!("Payment provider {provider} is not installed"))));
        };
        let Some(pp) = ppid.clone() else {
            return Ok(Err(refusal(RNA, "Gateway has not reported a payment id for this payment yet")));
        };
        presentment = refund_presentment(&currency, amount_minor, paid, already, a.amount);
        if presentment.as_ref().is_some_and(|(_, m)| *m <= 0) {
            return Ok(Err(refusal(RNA, "This refund is less than one unit of the payment currency")));
        }
        let key = format!("rf_{}_{already}", a.payment.simple().to_string().chars().take(20).collect::<String>());
        let (rid, st) = match gate {
            Gate::Razorpay(gw) => {
                let note = match &a.reason {
                    Some(r) => Some(slice16(r, 256)?),
                    None => None,
                };
                let send = presentment.as_ref().map(|(_, m)| *m).unwrap_or(a.amount);
                outside = true;
                rzp_refund_once(gw, &pp, send, note, &key).await.map_err(super::kit_writes_money::gateway_refused)?
            }
            Gate::Other(gw) => {
                let c = RefundCtx { provider_ref: provider_ref.as_deref(), refund_key: &key, whole: already == 0 && a.amount >= paid, note: a.reason.as_deref() };
                outside = true;
                super::kit_writes_money3::refund(gw, &pp, a.amount, &c).await.map_err(super::kit_writes_money::gateway_refused)?
            }
        };
        refund_status = st;
        provider_refund_id = Some(rid);
    } else if !store_credit {
        presentment = refund_presentment(&currency, amount_minor, paid, already, a.amount);
    }
    let (cur, minor): (Option<String>, Option<i64>) = match &presentment {
        Some((c, m)) => (Some(c.clone()), Some(*m)),
        None => (None, None),
    };
    let row = seal(
        query_one_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "refund" ("id", "store_id", "order_id", "payment_id", "amount_paise", "reason", "status", "provider_refund_id", "method", "gift_card_id", "currency", "amount_minor") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, null, coalesce($9, 'INR'), $10) returning "id""#),
            &[&store_of(ctx), &order, &a.payment, &(a.amount as i32), &a.reason, &refund_status, &provider_refund_id, &row_method, &cur, &minor],
        )
        .await,
        outside,
    )?;
    let refund_id: Uuid = row.get(0);
    if to_gift_card {
        let card = seal(ppid.as_deref().map(uid).transpose(), outside)?;
        let Some(card) = card else { return Ok(Err(refusal(RNA, "Gift card payment has no card"))) };
        if let Err(e) = gift_card_balance(ctx, card, a.amount, "refund", Some(order), Some(a.payment), a.reason.as_deref(), None).await? {
            return Err(back(format!("gift card refund refused: {}", e.msg)));
        }
    }
    if already + a.amount >= paid {
        seal(exec_c(ctx, r#"update "payment" set "status" = 'refunded' where "payment"."id" = $1"#, &[&a.payment]).await, outside)?;
    }
    seal(super::order_recompute::recompute(ctx, order).await, outside)?;
    Ok(Ok(Refunded { id: refund_id, status: refund_status, outside }))
}

/// `refundedPaise`: what already went back on a payment (failed refunds left out).
async fn refunded_paise(ctx: &Ctx<'_>, payment: Uuid) -> R<i64> {
    Ok(query_one_c(
        ctx,
        r#"select coalesce(sum("amount_paise"), 0)::int8 from "refund" where ("refund"."payment_id" = $1 and "refund"."status" <> 'failed')"#,
        &[&payment],
    )
    .await?
    .get::<_, i64>(0))
}

/// `refundToStoreCredit` would make a customer from the order's email or phone (Rust hands that
/// back): checked before any gateway call, when some refund in the plan lands on store credit.
async fn guard_new_credit_holder(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    let Some(o) = query_opt_c(ctx, r#"select "customer_id", "email", "phone" from "order" where "order"."id" = $1"#, &[&order]).await? else {
        return Ok(());
    };
    if o.get::<_, Option<Uuid>>(0).is_some() {
        return Ok(());
    }
    let has = |s: Option<String>| s.as_deref().is_some_and(|x| !js_trim(x).is_empty());
    if has(o.get(1)) || has(o.get(2)) {
        return Err(back("store credit holder would be made from the order's email or phone (createCustomer stays on TS)"));
    }
    Ok(())
}

// ---- refundOptions / refundOrderAmount ----------------------------------------------------------

pub(super) struct Held {
    id: Uuid,
    pub(super) provider: String,
    ppid: Option<String>,
    pub(super) remaining: i64,
}

/// `heldPayments`: captured money on the order not yet given back (this store's rows only),
/// gift cards and store credit last, then largest first.
pub(super) async fn held_payments(ctx: &Ctx<'_>, order: Uuid) -> R<Vec<Held>> {
    let rows = query_c(
        ctx,
        r#"select "id", "provider", "provider_payment_id", "amount_paise" from "payment" where ("payment"."order_id" = $1 and "payment"."store_id" = $2 and "payment"."status" in ('captured', 'refunded'))"#,
        &[&order, &store_of(ctx)],
    )
    .await?;
    let mut held = Vec::new();
    for r in &rows {
        let id: Uuid = r.get(0);
        let remaining = i64::from(r.get::<_, i32>(3)) - refunded_paise(ctx, id).await?;
        if remaining <= 0 {
            continue;
        }
        held.push(Held { id, provider: r.get(1), ppid: r.get(2), remaining });
    }
    held.sort_by(|a, b| (is_split(&a.provider) as i64 - is_split(&b.provider) as i64).cmp(&0).then(b.remaining.cmp(&a.remaining)));
    Ok(held)
}

/// `viaOriginal(p, providers)`.
async fn via_original(ctx: &Ctx<'_>, p: &Held) -> R<bool> {
    if OFFLINE.contains(&p.provider.as_str()) || is_split(&p.provider) {
        return Ok(true);
    }
    if p.ppid.is_none() {
        return Ok(false);
    }
    Ok(gate_for(ctx, &p.provider).await?.is_some())
}

pub(super) struct Options {
    pub(super) refundable: i64,
    pub(super) original: bool,
    pub(super) providers: Vec<String>,
}

/// `refundOptions(ctx, orderId, providers)`.
pub(super) async fn refund_options(ctx: &Ctx<'_>, order: Uuid) -> R<Options> {
    let held = held_payments(ctx, order).await?;
    let mut original = !held.is_empty();
    for p in &held {
        if !via_original(ctx, p).await? {
            original = false;
            break;
        }
    }
    let mut providers: Vec<String> = Vec::new();
    for p in &held {
        if !providers.contains(&p.provider) {
            providers.push(p.provider.clone());
        }
    }
    Ok(Options { refundable: held.iter().map(|p| p.remaining).sum(), original, providers })
}

/// `orders.refundOptions`: how much can go back and whether to the original payment. A read
/// (in TS's NOT_A_CHANGE list): no activity row.
pub async fn orders_refund_options(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m16_refund_options"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let o = refund_options(ctx, order).await?;
    Ok(V::obj()
        .set("refundablePaise", o.refundable)
        .set("original", o.original)
        .set("providers", V::A(o.providers.into_iter().map(V::S).collect()))
        .build())
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Route {
    Original,
    Manual,
    StoreCredit,
    None,
}

pub(super) fn route_of(s: Option<&str>) -> R<Route> {
    Ok(match s {
        Some("original") => Route::Original,
        Some("manual") => Route::Manual,
        Some("store_credit") => Route::StoreCredit,
        Some("none") => Route::None,
        _ => return Err(back("input: refund route")),
    })
}

/// `order_payment_elsewhere`: one of this order's payment rows sits in another store.
async fn payment_elsewhere(ctx: &Ctx<'_>, order: Uuid) -> R<bool> {
    Ok(query_one_c(ctx, "select coalesce(order_payment_elsewhere($1::uuid, $2::uuid), false)", &[&store_of(ctx), &order]).await?.get::<_, bool>(0))
}

const PAYMENT_ELSEWHERE: &str = "This order's payment belongs to another store; choose Refund: Later";

/// `refundOrderAmount`: `amount` back over the order's payments (gateway money first) the
/// chosen way. Ok(Err) is a core refusal. `outside` is set once a gateway was asked.
#[allow(clippy::too_many_arguments)]
pub(super) async fn refund_order_amount(
    ctx: &Ctx<'_>,
    order: Uuid,
    amount: i64,
    route: Route,
    reason: &str,
    store_credit: Option<(String, Option<String>)>,
    returned_credit: Option<Option<String>>,
    outside: &mut bool,
) -> R<Result<Vec<Uuid>, Refusal>> {
    if route == Route::None || amount <= 0 {
        return Ok(Ok(vec![]));
    }
    if payment_elsewhere(ctx, order).await? {
        return Ok(Err(refusal("ORDER_PAYMENT_OTHER_STORE", PAYMENT_ELSEWHERE)));
    }
    let held = held_payments(ctx, order).await?;
    let total: i64 = held.iter().map(|p| p.remaining).sum();
    if amount > total {
        return Ok(Err(refusal("REFUND_NOT_ALLOWED", format!("Only {total} paise is left to refund on this order"))));
    }
    let mut plan: Vec<(&Held, i64)> = Vec::new();
    let mut left = amount;
    for p in &held {
        if left <= 0 {
            break;
        }
        let take = left.min(p.remaining);
        plan.push((p, take));
        left -= take;
    }
    // Every gateway resolved before anything moves (a provider without an adapter hands back).
    let mut gates: Vec<Option<Gate>> = Vec::new();
    for (p, _) in &plan {
        let needs = route == Route::Original && !OFFLINE.contains(&p.provider.as_str()) && !is_split(&p.provider);
        // No payment id: refused as blocked below (`viaOriginal` is false), whatever the gateway.
        gates.push(if needs && p.ppid.is_some() { gate_for(ctx, &p.provider).await? } else { None });
    }
    if route == Route::Original {
        for ((p, _), g) in plan.iter().zip(&gates) {
            let ok = OFFLINE.contains(&p.provider.as_str()) || is_split(&p.provider) || (p.ppid.is_some() && g.is_some());
            if !ok {
                return Ok(Err(refusal("REFUND_NOT_ALLOWED", format!("The {} payment cannot be refunded from here; record the refund by hand", p.provider))));
            }
        }
    }
    if route == Route::StoreCredit && store_credit.is_none() {
        return Ok(Err(refusal("REFUND_NOT_ALLOWED", "Store credit could not be given")));
    }
    if route == Route::StoreCredit || plan.iter().any(|(p, _)| p.provider == "store_credit") {
        guard_new_credit_holder(ctx, order).await?;
    }
    if reason.encode_utf16().count() > 256 {
        slice16(reason, 256)?;
    }
    let mut ids = Vec::new();
    for ((p, take), gate) in plan.iter().zip(&gates) {
        let (created_by, sc_expires) = match (&store_credit, route) {
            (Some((by, exp)), Route::StoreCredit) => (Some(by.clone()), Some(exp.clone())),
            _ => (None, None),
        };
        // The order's own store credit always keeps staff's returned-credit choice (left out:
        // its original dates), whatever the route.
        let sc_expires = if p.provider == "store_credit" { returned_credit.clone() } else { sc_expires };
        let a = RefundArgs {
            payment: p.id,
            amount: *take,
            reason: Some(reason.to_string()),
            manual: route == Route::Manual,
            method: (route == Route::StoreCredit).then_some("store_credit"),
            created_by,
            sc_reason: None,
            sc_expires,
        };
        let g = if route == Route::Original { gate.as_ref() } else { None };
        let r = seal(refund_payment(ctx, &a, g).await, *outside)?;
        let done = match r {
            Ok(d) => d,
            Err(e) => return Ok(Err(e)),
        };
        *outside |= done.outside;
        ids.push(done.id);
        if done.status != "failed" {
            seal(outbox(ctx, "refund.created", json!({ "orderId": order.to_string(), "refundId": done.id.to_string() })).await, *outside)?;
        }
    }
    Ok(Ok(ids))
}

// ---- cancelOrder ------------------------------------------------------------------------------

async fn has_parcels(ctx: &Ctx<'_>, order: Uuid) -> R<bool> {
    Ok(query_opt_c(ctx, r#"select "id" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 limit 1"#, &[&order]).await?.is_some())
}

/// `ensureFulfillmentOrders`: parcels already there (or adopted from another store) are kept;
/// planning new ones hands back (TS's `groupIntoParcels`).
pub(super) async fn ensure_parcels(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    let Some(o) = query_opt_c(ctx, r#"select "status" from "order" where "order"."id" = $1 for update"#, &[&order]).await? else {
        return Ok(());
    };
    if o.get::<_, String>(0) == "draft" || has_parcels(ctx, order).await? {
        return Ok(());
    }
    let adopted: i64 = query_opt_c(ctx, r#"select coalesce(adopt_order_parcels($1::uuid, $2::uuid), 0)::bigint"#, &[&store_of(ctx), &order])
        .await?
        .map(|r| r.get(0))
        .unwrap_or(0);
    if adopted > 0 || has_parcels(ctx, order).await? {
        return Ok(());
    }
    let lines = query_c(ctx, r#"select 1 from "order_line" where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false) limit 1"#, &[&order]).await?;
    if lines.is_empty() {
        return Ok(());
    }
    Err(back("cancel: the order has no parcels yet (TS plans them)"))
}

/// `releaseCommittedStock` (restock) or `writeOffCommittedStock` (no restock) for one parcel line.
async fn release_units(ctx: &Ctx<'_>, variant: Uuid, quantity: i32, location: Uuid, restock: bool) -> R<()> {
    if quantity <= 0 {
        return Ok(());
    }
    let tracked = query_opt_c(ctx, r#"select "track_inventory" from "variant" where "variant"."id" = $1"#, &[&variant])
        .await?
        .and_then(|x| x.get::<_, Option<bool>>(0))
        .unwrap_or(false);
    if !tracked {
        return Ok(());
    }
    const NOTE: &str = "Order cancelled without restocking";
    let note: Option<&str> = if restock { None } else { Some(NOTE) };
    let lands: Vec<(Uuid, i32, Option<String>)> = match bundle_of(ctx, variant).await? {
        None => vec![(variant, quantity, note.map(String::from))],
        Some(b) => b.components.iter().map(|(c, per)| (*c, quantity * per, Some(bundle_note(note, &b.title, *per)))).collect(),
    };
    for (v, q, n) in lands {
        if restock {
            exec_c(
                ctx,
                r#"update "inventory_level" set "reserved" = greatest(0, "inventory_level"."reserved" - $1) where ("inventory_level"."variant_id" = $2 and "inventory_level"."location_id" = $3)"#,
                &[&q, &v, &location],
            )
            .await?;
            continue;
        }
        let level = query_opt_c(
            ctx,
            r#"update "inventory_level" set "on_hand" = greatest(0, "inventory_level"."on_hand" - $1), "reserved" = greatest(0, "inventory_level"."reserved" - $1) where ("inventory_level"."variant_id" = $2 and "inventory_level"."location_id" = $3) returning "location_id""#,
            &[&q, &v, &location],
        )
        .await?;
        let Some(l) = level else { continue };
        let loc: Uuid = l.get(0);
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "inventory_adjustment" ("id", "store_id", "variant_id", "location_id", "delta", "reason", "note") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'other', $5)"#),
            &[&store_of(ctx), &v, &loc, &(-q), &n],
        )
        .await?;
    }
    Ok(())
}

/// `releaseFulfillmentOrders`: each live parcel gives back its unpacked units at its location.
async fn release_parcels(ctx: &Ctx<'_>, order: Uuid, restock: bool) -> R<()> {
    ensure_parcels(ctx, order).await?;
    let rows = query_c(
        ctx,
        r#"select "fulfillment_order_line"."fulfillment_order_id", "order_line"."variant_id", "fulfillment_order_line"."quantity", "fulfillment_order_line"."fulfilled_quantity", "fulfillment_order"."location_id", "fulfillment_order"."status" from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" asc, "fulfillment_order_line"."id" asc for update of "fulfillment_order_line""#,
        &[&order],
    )
    .await?;
    // A parcel without a location would move the variant's primary selling row: not ported.
    for r in &rows {
        let unpacked = r.get::<_, i32>(2) - r.get::<_, i32>(3);
        if r.get::<_, String>(5) != "cancelled" && unpacked > 0 && r.get::<_, Option<Uuid>>(4).is_none() {
            return Err(back("cancel: a parcel with no location"));
        }
    }
    let mut touched: Vec<Uuid> = Vec::new();
    for r in &rows {
        if r.get::<_, String>(5) == "cancelled" {
            continue;
        }
        let unpacked = r.get::<_, i32>(2) - r.get::<_, i32>(3);
        if unpacked <= 0 {
            continue;
        }
        let Some(loc) = r.get::<_, Option<Uuid>>(4) else { continue };
        release_units(ctx, r.get(1), unpacked, loc, restock).await?;
        let fo: Uuid = r.get(0);
        if !touched.contains(&fo) {
            touched.push(fo);
        }
    }
    if !touched.is_empty() {
        exec_c(ctx, r#"update "fulfillment_order" set "status" = 'cancelled', "updated_at" = $1 where "fulfillment_order"."id" = any($2)"#, &[&now(), &touched]).await?;
    }
    Ok(())
}

/// `releaseHeldStoreCredit`: store credit held for a payment that never came goes back.
async fn release_held_store_credit(ctx: &Ctx<'_>, order: Uuid, expires_on: Option<Option<&str>>) -> R<()> {
    let released = query_c(
        ctx,
        r#"update "payment" set "status" = 'cancelled', "error" = 'Order cancelled before it was paid' where ("payment"."order_id" = $1 and "payment"."provider" = 'store_credit' and "payment"."status" = 'pending') returning "amount_paise", "provider_payment_id""#,
        &[&order],
    )
    .await?;
    if released.is_empty() {
        return Ok(());
    }
    let o = query_opt_c(ctx, r#"select "number", "customer_id" from "order" where "order"."id" = $1"#, &[&order]).await?;
    let number: String = o.as_ref().map(|r| r.get::<_, i32>(0).to_string()).unwrap_or_default();
    let order_customer: Option<Uuid> = o.as_ref().and_then(|r| r.get(1));
    let mut open: i64 = released.iter().map(|r| i64::from(r.get::<_, i32>(0))).sum();
    for r in &released {
        let amount = i64::from(r.get::<_, i32>(0));
        let customer = match r.get::<_, Option<String>>(1) {
            Some(c) => Some(uid(&c)?),
            None => order_customer,
        };
        let Some(customer) = customer else { continue };
        let pieces = spent_return(ctx, order, customer, amount, expires_on, open).await?;
        open -= amount;
        for piece in pieces {
            let c = Change {
                customer,
                amount: piece.amount,
                kind: if piece.points { "loyalty".into() } else { "release".into() },
                reason: format!("Order #{number} was not paid: store credit returned"),
                order: Some(order),
                expires: piece.expires,
                restores_spent: piece.restores_spent,
                ..Default::default()
            };
            if let Err(e) = change_store_credit(ctx, &c, now()).await? {
                return Err(back(format!("held store credit release refused: {}", e.msg)));
            }
        }
    }
    Ok(())
}

/// `uncountOrderDiscountUses`: the coupon uses go back.
async fn uncount_discount_uses(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    let uses = query_c(
        ctx,
        r#"update "discount_usage" set "counted" = false where ("discount_usage"."order_id" = $1 and "discount_usage"."counted" = true) returning "discount_id""#,
        &[&order],
    )
    .await?;
    for u in &uses {
        let d: Uuid = u.get(0);
        exec_c(ctx, r#"update "discount" set "used_count" = greatest("discount"."used_count" - 1, 0) where "discount"."id" = $1"#, &[&d]).await?;
    }
    Ok(())
}

/// `returnGiftCardPayments`: gift card and store credit money goes back onto the same balances.
async fn return_gift_card_payments(ctx: &Ctx<'_>, order: Uuid, expires_on: &Option<Option<String>>) -> R<()> {
    let rows = query_c(
        ctx,
        r#"select "id", "amount_paise" from "payment" where ("payment"."order_id" = $1 and "payment"."store_id" = $2 and "payment"."provider" in ('gift_card', 'store_credit') and "payment"."status" = 'captured')"#,
        &[&order, &store_of(ctx)],
    )
    .await?;
    for p in &rows {
        let id: Uuid = p.get(0);
        let left = i64::from(p.get::<_, i32>(1)) - refunded_paise(ctx, id).await?;
        if left <= 0 {
            continue;
        }
        let a = RefundArgs {
            payment: id,
            amount: left,
            reason: Some("Order cancelled".into()),
            manual: false,
            method: None,
            created_by: None,
            sc_reason: None,
            sc_expires: expires_on.clone(),
        };
        if let Err(e) = refund_payment(ctx, &a, None).await? {
            // A refusal inside cancelOrder throws out of the whole cancel (TS's 400).
            return Err(edit_err(e));
        }
    }
    Ok(())
}

/// Settings → Checkout → "Archive orders automatically when they're cancelled" (on by default).
async fn archives_on_cancel(ctx: &Ctx<'_>) -> R<bool> {
    let prefs: Value = query_opt_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&store_of(ctx)])
        .await?
        .and_then(|r| r.get::<_, Option<Value>>(0))
        .unwrap_or(Value::Null);
    let raw = match &prefs {
        Value::Object(o) => o.get("checkout").cloned().filter(|v| !v.is_null()).unwrap_or(json!({})),
        _ => json!({}),
    };
    let s = super::zparse::parse_or(zprog!("checkout_settings"), &raw, &json!({})).map_err(|w| back(format!("checkout settings: {w}")))?;
    Ok(s.get("archiveCancelled").and_then(Value::as_bool).unwrap_or(true))
}

/// `cancelOrder(ctx, orderId, { restock, notifyCustomer, storeCreditExpiresOn })` for an open
/// order the caller holds locked.
pub(super) async fn cancel_order(ctx: &Ctx<'_>, order: Uuid, restock: bool, notify: bool, returned_credit: &Option<Option<String>>) -> R<()> {
    ensure_parcels(ctx, order).await?;
    let archive = archives_on_cancel(ctx).await?;
    let sql = if archive {
        r#"update "order" set "status" = 'cancelled', "archived_at" = coalesce("order"."archived_at", now()) where ("order"."id" = $1 and "order"."status" not in ('cancelled', 'draft')) returning "id""#
    } else {
        r#"update "order" set "status" = 'cancelled' where ("order"."id" = $1 and "order"."status" not in ('cancelled', 'draft')) returning "id""#
    };
    if query_opt_c(ctx, sql, &[&order]).await?.is_none() {
        // The caller checked the order is open under its lock: nothing else can get here.
        return Err(back("cancel: the order was not live"));
    }
    release_parcels(ctx, order, restock).await?;
    let exp = returned_credit.as_ref().map(|o| o.as_deref());
    release_held_store_credit(ctx, order, exp).await?;
    uncount_discount_uses(ctx, order).await?;
    return_gift_card_payments(ctx, order, returned_credit).await?;
    if notify {
        outbox(ctx, "order.cancel_notice", json!({ "orderId": order.to_string() })).await?;
    }
    super::order_recompute::recompute(ctx, order).await
}

// ---- orders.cancel ----------------------------------------------------------------------------

const UNFULFILLED: [&str; 2] = ["unfulfilled", "partially_fulfilled"];

fn reason_words(code: &str) -> &'static str {
    match code {
        "customer" => "Customer changed their mind",
        "inventory" => "Out of stock",
        "fraud" => "Fraudulent or suspicious order",
        "declined" => "Payment declined",
        _ => "Other",
    }
}

fn route_words(r: Route) -> &'static str {
    match r {
        Route::Original => "refunded to the original payment",
        Route::Manual => "marked as refunded by hand",
        Route::StoreCredit => "given back as store credit",
        Route::None => "not refunded",
    }
}

/// `cancellationChargePaise`: worked out here from what is left to refund.
fn charge_paise(charge: &Value, refundable: i64) -> Result<i64, Refusal> {
    const CODE: &str = "CANCELLATION_CHARGE_REFUSED";
    let paise: f64 = if let Some(p) = charge.get("percent").and_then(Value::as_f64) {
        if p.is_finite() && p > 0.0 && p < 100.0 {
            js_round((refundable as f64 * p) / 100.0) as f64
        } else {
            0.0
        }
    } else {
        charge.get("amountPaise").and_then(Value::as_f64).unwrap_or(0.0)
    };
    if paise.fract() != 0.0 || paise.abs() > 9_007_199_254_740_991.0 || paise <= 0.0 {
        return Err(refusal(CODE, "The cancellation charge must be more than zero"));
    }
    let paise = paise as i64;
    if paise >= refundable {
        return Err(refusal(CODE, format!("The cancellation charge must be less than the {} left to refund", inr2(refundable))));
    }
    Ok(paise)
}

/// The grant `can(permission, alsoNeeds)` adds: missing (TS's FORBIDDEN) or held for approval
/// (TS queues) hands back before anything is read.
pub(super) fn also_needs(ctx: &Ctx<'_>, p: &str) -> R<()> {
    if !ctx.scope.can(p) || ctx.scope.must_ask(p) {
        return Err(back(format!("{p}: the also-needed grant is missing or held for approval (TS answers)")));
    }
    Ok(())
}

fn nullish_day(v: &Value, k: &str) -> Option<Option<String>> {
    match v.get(k) {
        None => None,
        Some(Value::String(s)) => Some(Some(s.clone())),
        Some(_) => Some(None),
    }
}

async fn order_out(ctx: &Ctx<'_>, order: Uuid) -> R<V> {
    let cols = returning_list(ctx, "order").await?;
    // rust-api-ok: the column list comes from the table itself
    let row = query_opt_c(ctx, &format!(r#"select {cols} from "order" where "order"."id" = $1"#), &[&order]).await?;
    row.as_ref().map(row_v).ok_or_else(|| back("cancel: order vanished"))
}

/// `orders.cancel` (`cancelOrderByStaff`): reason, restock, notify, and how the money goes back.
pub async fn orders_cancel(ctx: &Ctx<'_>, i: In) -> R<V> {
    // "Already refunded another way" with its method / reference (dev, 27 Dec): stored on the
    // refund rows and the timeline by TS; not copied here yet, and the old zod program would drop them.
    if ["refundMethod", "refundReference"].iter().any(|k| i.raw().get(*k).is_some_and(|v| !v.is_null())) {
        return Err(back("cancel: manual refund method / reference (TS stores them)"));
    }
    let input = parse_in(zprog!("in_m16_cancel"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let route = route_of(s_at(&input, "refund"))?;
    if route != Route::None {
        also_needs(ctx, "orders.refund")?;
    }
    if input.get("cancelShipmentId").is_some_and(|v| !v.is_null()) {
        return Err(back("cancel: also cancel the courier label (the courier is asked)"));
    }
    if route == Route::StoreCredit && crate::crypto::Keyring::from_env().current.is_none() {
        return Err(back("cancel: store credit without SETTINGS_SECRET"));
    }
    let reason_code: Option<String> = s_at(&input, "reasonCode").map(String::from);
    let reason: Option<String> = s_at(&input, "reason").map(|s| js_trim(s).to_string()).filter(|s| !s.is_empty());
    let restock = input.get("restock").and_then(Value::as_bool).unwrap_or(false);
    let notify = input.get("notifyCustomer").and_then(Value::as_bool).unwrap_or(false);
    let charge = input.get("cancellationCharge").filter(|v| !v.is_null()).cloned();
    let sc_expires: Option<String> = s_at(&input, "storeCreditExpiresOn").map(String::from);
    let returned_credit = nullish_day(&input, "returnedCreditExpiresOn");
    let only_without = input.get("onlyWithoutRefund").and_then(Value::as_bool) == Some(true);
    let author = ctx.session.email.clone();

    let o = query_opt_c(
        ctx,
        r#"select "status", "fulfillment_status", "imported_from", "payment_status" from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?;
    let Some(o) = o else {
        return Err(edit_err(refusal("ORDER_NOT_CANCELLABLE", format!("Order {order} is missing: only an order that has not been shipped can be cancelled"))));
    };
    let (status, fstatus, imported, pstatus): (String, String, Option<String>, String) = (o.get(0), o.get(1), o.get(2), o.get(3));
    let can_cancel = status == "open" && UNFULFILLED.contains(&fstatus.as_str());
    if !can_cancel {
        let what = if imported.is_some() { "imported history".to_string() } else { status.clone() };
        return Err(edit_err(refusal("ORDER_NOT_CANCELLABLE", format!("Order {order} is {what}: only an order that has not been shipped can be cancelled"))));
    }
    let needs_decision = || edit_err(refusal("ORDER_NEEDS_REFUND_DECISION", format!("Order {order} has money to refund: cancel it from its page to choose how it goes back")));
    if only_without && !(imported.is_none() && (pstatus == "unpaid" || pstatus == "refunded")) {
        return Err(needs_decision());
    }
    if route != Route::None && payment_elsewhere(ctx, order).await? {
        return Err(edit_err(refusal("ORDER_PAYMENT_OTHER_STORE", PAYMENT_ELSEWHERE)));
    }
    if imported.is_some() {
        return Err(back("cancel: an imported order (TS takes it over first)"));
    }
    let before = refund_options(ctx, order).await?;
    if only_without && before.refundable > 0 {
        return Err(needs_decision());
    }
    if let Some(c) = &charge {
        if route == Route::None {
            return Err(edit_err(refusal("CANCELLATION_CHARGE_REFUSED", "A cancellation charge needs a refund now: choose how the rest goes back")));
        }
        charge_paise(c, before.refundable).map_err(edit_err)?;
    }
    if route == Route::Original && before.refundable > 0 && !before.original {
        return Err(edit_err(refusal("REFUND_NOT_ALLOWED", "This payment cannot be refunded from here; mark it as refunded by hand instead")));
    }
    cancel_order(ctx, order, restock, notify, &returned_credit).await?;
    exec_c(ctx, r#"update "order" set "cancel_reason" = $1, "cancel_note" = $2 where "order"."id" = $3"#, &[&reason_code, &reason, &order]).await?;
    if !notify {
        outbox(ctx, "order.cancelled", json!({ "orderId": order.to_string() })).await?;
    }
    let left = refund_options(ctx, order).await?;
    let charged = match (&charge, route) {
        (Some(c), r) if r != Route::None => charge_paise(c, left.refundable).map_err(edit_err)?,
        _ => 0,
    };
    let refunded = if route == Route::None { 0 } else { left.refundable - charged };
    let refund_reason = reason.clone().or_else(|| reason_code.as_deref().map(|c| reason_words(c).to_string())).unwrap_or_else(|| "Order cancelled".into());
    let sc = (route == Route::StoreCredit).then(|| (author.clone(), sc_expires.clone()));
    let mut outside = false;
    match refund_order_amount(ctx, order, refunded, route, &refund_reason, sc, returned_credit.clone(), &mut outside).await {
        Ok(Ok(_)) => {}
        Ok(Err(e)) => return Err(edit_err(e)),
        Err(e) => return seal(Err(e), outside),
    }
    let kept = if route == Route::None { left.refundable } else { 0 };
    let mut parts: Vec<String> = vec!["Order cancelled.".into()];
    if let Some(c) = &reason_code {
        parts.push(format!("Reason: {}.", reason_words(c)));
    }
    if let Some(r) = &reason {
        parts.push(format!("{}: {r}.", if reason_code.is_some() { "Note" } else { "Reason" }));
    }
    parts.push(if restock { "Items restocked." } else { "Items not restocked." }.into());
    parts.push(if charged > 0 {
        format!("Cancellation charge {} kept, {} {}.", inr2(charged), inr2(refunded), route_words(route))
    } else if refunded > 0 {
        format!("{} {}.", inr2(refunded), route_words(route))
    } else if kept > 0 {
        format!("Not refunded: {} left to refund.", inr2(kept))
    } else {
        "Nothing to refund.".into()
    });
    parts.push(if notify { "Customer notified." } else { "Customer not notified." }.into());
    let body = parts.join(" ");
    seal(super::kit_writes_orders3::order_note(ctx, order, &body, Some(&author)).await, outside)?;
    let out = seal(order_out(ctx, order).await, outside)?;
    record_change(ctx, "orders.cancel", &i, &out).await;
    Ok(out)
}

// ---- returns.refund / returns.storeCredit -----------------------------------------------------

struct Refundable {
    id: Uuid,
    provider: String,
    available: i64,
}

/// `refundablePayments`: captured payments on the order and how much of each can still go back,
/// largest first.
async fn refundable_payments(ctx: &Ctx<'_>, order: Uuid) -> R<Vec<Refundable>> {
    let rows = query_c(
        ctx,
        r#"select "id", "provider", "amount_paise" from "payment" where ("payment"."order_id" = $1 and "payment"."status" in ('captured', 'refunded') and "payment"."refund_needed" = false)"#,
        &[&order],
    )
    .await?;
    let mut out = Vec::new();
    for r in &rows {
        let id: Uuid = r.get(0);
        let left = i64::from(r.get::<_, i32>(2)) - refunded_paise(ctx, id).await?;
        if left > 0 {
            out.push(Refundable { id, provider: r.get(1), available: left });
        }
    }
    out.sort_by(|a, b| b.available.cmp(&a.available));
    Ok(out)
}

pub(super) fn assert_resolvable(r: &ReturnRow) -> Result<(), Refusal> {
    if r.status != "received" {
        return Err(refusal("RETURN_NOT_ALLOWED", format!("Return R-{} must be received before it is settled.", r.number)));
    }
    Ok(())
}

/// `setReturn` releases a held exchange item when the return closes: that moves stock, so it hands
/// back. Checked first, before any money moves.
pub(super) fn guard_hold(r: &ReturnRow) -> R<()> {
    super::kit_writes_orders1::guard_hold(r, "resolved")
}

/// `payBack`: the return's money spread over the order's payments, largest first. `gateways`:
/// the provider TS's `providerFor` gives (false: `noGateway`).
#[allow(clippy::too_many_arguments)]
async fn pay_back(
    ctx: &Ctx<'_>,
    r: &ReturnRow,
    payments: &[Refundable],
    amount: i64,
    gateways: bool,
    manual: bool,
    method: Option<&str>,
    created_by: Option<String>,
    sc_reason: Option<String>,
    sc_expires: Option<Option<String>>,
    outside: &mut bool,
) -> R<Result<Vec<Uuid>, Refusal>> {
    let reason = format!("{} R-{}", if r.kind == "rto" { "RTO" } else { "Return" }, r.number);
    let mut plan: Vec<(&Refundable, i64)> = Vec::new();
    let mut left = amount;
    for p in payments {
        if left <= 0 {
            break;
        }
        let a = left.min(p.available);
        plan.push((p, a));
        left -= a;
    }
    // Every gateway resolved, and every hand-back checked, before the first refund.
    let mut gates: Vec<Option<Gate>> = Vec::new();
    for (p, _) in &plan {
        let offline = OFFLINE.contains(&p.provider.as_str()) || is_split(&p.provider) || manual || method == Some("store_credit");
        gates.push(if gateways && !offline { gate_for(ctx, &p.provider).await? } else { None });
    }
    if method == Some("store_credit") || plan.iter().any(|(p, _)| p.provider == "store_credit") {
        guard_new_credit_holder(ctx, r.order_id).await?;
    }
    let mut ids = Vec::new();
    for ((p, a), gate) in plan.iter().zip(&gates) {
        let args = RefundArgs {
            payment: p.id,
            amount: *a,
            reason: Some(reason.clone()),
            manual,
            method,
            created_by: created_by.clone(),
            sc_reason: sc_reason.clone(),
            sc_expires: sc_expires.clone(),
        };
        let res = seal(refund_payment(ctx, &args, gate.as_ref()).await, *outside)?;
        let done = match res {
            Ok(d) => d,
            Err(e) => return Ok(Err(e)),
        };
        *outside |= done.outside;
        ids.push(done.id);
        if done.status != "failed" {
            seal(
                outbox(ctx, "refund.created", json!({ "orderId": r.order_id.to_string(), "refundId": done.id.to_string(), "returnId": r.id.to_string() })).await,
                *outside,
            )?;
        }
    }
    Ok(Ok(ids))
}

/// `updateReturnRow(ctx, id, { status: 'resolved', resolution, refundAmountPaise, refundIds,
/// resolvedAt })`, then `return.refunded` for anything but an RTO.
async fn resolve_with(ctx: &Ctx<'_>, r: &ReturnRow, resolution: &str, amount: i64, ids: &[Uuid]) -> R<V> {
    let at = now();
    exec_c(
        ctx,
        r#"update "return_request" set "status" = 'resolved', "resolution" = $1, "refund_amount_paise" = $2, "refund_ids" = $3, "resolved_at" = $4, "updated_at" = $4 where "return_request"."id" = $5"#,
        &[&resolution, &(amount as i32), &ids, &at, &r.id],
    )
    .await?;
    let row = return_row(ctx, r.id).await?;
    if r.kind != "rto" {
        outbox(ctx, "return.refunded", json!({ "orderId": r.order_id.to_string(), "returnId": r.id.to_string() })).await?;
    }
    Ok(row)
}

/// `returns.refund` (`refundReturn`): back the way the shopper paid (or recorded by hand).
pub async fn returns_refund(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m16_returns_refund"), &i)?;
    let id = uid_at(&input, "id")?;
    let amount = input.get("amountPaise").and_then(Value::as_i64).ok_or_else(|| back("input: amountPaise"))?;
    let method: Option<String> = s_at(&input, "method").map(String::from);
    let r = lock_return(ctx, id).await?;
    assert_resolvable(&r).map_err(returns_err)?;
    if amount <= 0 {
        return Err(returns_err(refusal("RETURN_NOT_ALLOWED", "Enter an amount to refund.")));
    }
    let payments = refundable_payments(ctx, r.order_id).await?;
    if amount > payments.iter().map(|p| p.available).sum::<i64>() {
        return Err(returns_err(refusal("RETURN_NOT_ALLOWED", "That is more than is left to refund on this order.")));
    }
    guard_hold(&r)?;
    let mut outside = false;
    let res = match &method {
        Some(m) => pay_back(ctx, &r, &payments, amount, false, true, Some(m.as_str()), None, None, None, &mut outside).await,
        None => pay_back(ctx, &r, &payments, amount, true, false, None, None, None, None, &mut outside).await,
    };
    let ids = match seal(res, outside)? {
        Ok(ids) => ids,
        Err(e) => return Err(returns_err(e)),
    };
    let out = seal(resolve_with(ctx, &r, "refund", amount, &ids).await, outside)?;
    record_change(ctx, "returns.refund", &i, &out).await;
    Ok(out)
}

/// `returnValue`: the returned goods after the order's discount, what can still go back, and
/// whether an RTO covers the whole order. None when the order is gone.
async fn return_value(ctx: &Ctx<'_>, r: &ReturnRow) -> R<Option<(String, i64, i64)>> {
    let Some(o) = query_opt_c(ctx, r#"select "subtotal_paise", "discount_paise" from "order" where "order"."id" = $1"#, &[&r.order_id]).await? else {
        return Ok(None);
    };
    let (sub, disc) = (i64::from(o.get::<_, i32>(0)), i64::from(o.get::<_, i32>(1)));
    let available: i64 = refundable_payments(ctx, r.order_id).await?.iter().map(|p| p.available).sum();
    let lines = query_c(
        ctx,
        r#"select "return_request_line"."quantity", "order_line"."unit_price_paise" from "return_request_line" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = $1"#,
        &[&r.id],
    )
    .await?;
    let value: i64 = lines.iter().map(|l| i64::from(l.get::<_, i32>(0)) * i64::from(l.get::<_, i32>(1))).sum();
    let share = if sub > 0 { (sub - disc) as f64 / sub as f64 } else { 1.0 };
    let goods = js_round(value as f64 * share);
    let mut kind = r.kind.clone();
    if kind == "rto" {
        let shipped = query_c(
            ctx,
            r#"select "id", "fulfilled_quantity" from "order_line" where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false)"#,
            &[&r.order_id],
        )
        .await?;
        let back_rows = query_c(ctx, r#"select "order_line_id", "quantity" from "return_request_line" where "return_request_line"."return_request_id" = $1"#, &[&r.id]).await?;
        // A Map keeps the last quantity per line.
        let back_of = |line: Uuid| back_rows.iter().rev().find(|b| b.get::<_, Uuid>(0) == line).map(|b| b.get::<_, i32>(1)).unwrap_or(0);
        let whole = shipped.iter().all(|l| {
            let q: i32 = l.get(1);
            q <= 0 || back_of(l.get(0)) >= q
        });
        if !whole {
            kind = "return".into();
        }
    }
    Ok(Some((kind, goods, available)))
}

/// `returns.storeCredit` (`storeCreditReturn`): onto the customer's store credit balance.
pub async fn returns_store_credit(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_m16_returns_store_credit"), &i)?;
    let id = uid_at(&input, "id")?;
    let amount = input.get("amountPaise").and_then(Value::as_i64).ok_or_else(|| back("input: amountPaise"))?;
    let expires = nullish_day(&input, "expiresOn");
    let r = lock_return(ctx, id).await?;
    assert_resolvable(&r).map_err(returns_err)?;
    let value = return_value(ctx, &r).await?;
    let cap = value.as_ref().map(|(kind, goods, available)| (if kind == "rto" { *available } else { *goods }).max(0));
    if amount <= 0 || cap.is_none_or(|c| amount > c) {
        return Err(returns_err(refusal("RETURN_NOT_ALLOWED", "Store credit can be at most what the returned items were paid for.")));
    }
    let payments = refundable_payments(ctx, r.order_id).await?;
    if amount > payments.iter().map(|p| p.available).sum::<i64>() {
        return Err(returns_err(refusal("RETURN_NOT_ALLOWED", "That is more than is left to refund on this order.")));
    }
    let Some(o) = query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&r.order_id]).await? else {
        return Err(returns_err(refusal("RETURN_NOT_ALLOWED", "Order not found")));
    };
    let number: i32 = o.get(0);
    guard_hold(&r)?;
    let mut outside = false;
    let sc_reason = format!("Store credit for return R-{} (order #{number})", r.number);
    let res = pay_back(ctx, &r, &payments, amount, false, false, Some("store_credit"), Some(ctx.session.email.clone()), Some(sc_reason), expires, &mut outside).await?;
    let ids = match res {
        Ok(ids) => ids,
        Err(e) => return Err(returns_err(e)),
    };
    let row = resolve_with(ctx, &r, "store_credit", amount, &ids).await?;
    let out = V::obj().set("row", row).build();
    record_change(ctx, "returns.storeCredit", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_words() {
        assert_eq!(inr2(123_400), "₹1,234.00");
        assert_eq!(inr2(5), "₹0.05");
        assert_eq!(inr2(12_345_678), "₹1,23,456.78");
    }

    #[test]
    fn charge_rules() {
        assert_eq!(charge_paise(&json!({ "percent": 10 }), 10_000).unwrap(), 1_000);
        assert_eq!(charge_paise(&json!({ "percent": 12.5 }), 333).unwrap(), 42);
        assert!(charge_paise(&json!({ "amountPaise": 10_000 }), 10_000).is_err());
        assert_eq!(charge_paise(&json!({ "percent": 0.001 }), 100).unwrap_err().msg, "The cancellation charge must be more than zero");
    }

    #[test]
    fn surrogate_cut() {
        assert_eq!(slice16("abc", 2).ok().unwrap(), "ab");
        assert!(slice16("a😀", 2).is_err());
    }
}
