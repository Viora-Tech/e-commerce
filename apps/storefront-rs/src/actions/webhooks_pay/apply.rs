//! What a verified payment event changes, as core does it:
//! `applyPaymentStatus` (payments/confirm.ts), `recomputeOrderStatuses` (order/recompute.ts +
//! the pure derivations in order/aggregate-status.ts), `captureHeldStoreCredit`,
//! `settleBalance`, `recordPaymentCharges` (payments/charges.ts) and the refund webhooks
//! (payments/refund-webhook.ts + refund-settle.ts). Same SQL order, same locks (order row, then
//! payment row), same outbox rows and timeline notes.
//!
//! Not ported, so the whole transaction is rolled back and the request answered 501 for the TS
//! worker (`Fallback`): turning a shopper's checkout draft into a numbered order on its first
//! money (`convertCheckoutDraft`: routing, stock, invoices), an imported order, and an order
//! with a saved replacement link (`refreshCarriedOver`).
use super::{fallback, js_money_inr};
use crate::actions::db::WTx;
use crate::actions::NEW_ID;
use crate::webhooks_pay::gw::js_num_str;
use crate::AnyErr;
use serde_json::{json, Value};
use tokio_postgres::Row;
use uuid::Uuid;

pub const TAKEN_OVER_ATTEMPT_ERROR: &str = "Stopped: staff took over the checkout to edit it";
pub const TAKEN_OVER_PAYMENT_NOTE: &str = "The shopper paid the old payment link after staff took this checkout over to edit. The draft was not marked paid: refund that payment to the shopper.";
pub const LATE_RETURNED_NOTE: &str = "An earlier payment arrived after the shopper had checked out again another way. It was not used for this order: refund that payment to the shopper.";
const COD_PAID_ONLINE_NOTE: &str = "Paid online, so this order now ships prepaid instead of cash on delivery.";
const COD_UNCONFIRMED_TAG: &str = "cod-unconfirmed";
const RETURNED_PREFIX: &str = "The shopper went back to checkout without paying (";
const GATEWAY_REFUND_REASON: &str = "Refunded on the payment gateway";
const BRAND: &str = "Koomerce";

const SPLIT: [&str; 2] = ["gift_card", "store_credit"];
fn is_split(p: &str) -> bool {
    SPLIT.contains(&p)
}

/// The payment columns the rules read.
#[derive(Debug, Clone)]
pub struct Pay {
    pub id: Uuid,
    pub order_id: Uuid,
    pub provider: String,
    pub provider_ref: String,
    pub provider_payment_id: Option<String>,
    pub status: String,
    pub amount_paise: i32,
    pub idempotency_key: Option<String>,
    pub error: Option<String>,
    pub refund_needed: bool,
    pub purpose: String,
    pub currency: String,
    pub amount_minor: Option<i64>,
}

const PAY_COLS: &str = "id, order_id, provider, provider_ref, provider_payment_id, status, amount_paise, \
    idempotency_key, error, refund_needed, purpose, currency, amount_minor";

fn pay_of(r: &Row) -> Pay {
    Pay {
        id: r.get(0),
        order_id: r.get(1),
        provider: r.get(2),
        provider_ref: r.get(3),
        provider_payment_id: r.get(4),
        status: r.get(5),
        amount_paise: r.get(6),
        idempotency_key: r.get(7),
        error: r.get(8),
        refund_needed: r.get(9),
        purpose: r.get(10),
        currency: r.get(11),
        amount_minor: r.get(12),
    }
}

pub struct Applied {
    pub payment: Pay,
    pub became_captured: bool,
    pub rejected_underpaid: bool,
}

async fn outbox(tx: &WTx<'_>, ty: &str, payload: Value) -> Result<(), AnyErr> {
    tx.execute(&format!("insert into outbox_event (id, store_id, type, payload) values ({NEW_ID}, $1, $2, $3)"), &[&tx.store, &ty, &payload]).await?;
    Ok(())
}

async fn note(tx: &WTx<'_>, order: Uuid, body: &str) -> Result<(), AnyErr> {
    tx.execute(&format!("insert into order_note (id, store_id, order_id, body, author) values ({NEW_ID}, $1, $2, $3, 'system')"), &[&tx.store, &order, &body])
        .await?;
    Ok(())
}

/// `findPaymentId`: by the gateway reference, else by the attempt key; always in this store.
pub async fn find_payment_id(tx: &WTx<'_>, provider_ref: &str, key: Option<&str>) -> Result<Option<Uuid>, AnyErr> {
    let r = tx.query("select id from payment where store_id = $1 and provider_ref = $2 limit 1", &[&tx.store, &provider_ref]).await?;
    if let Some(r) = r.first() {
        return Ok(Some(r.get(0)));
    }
    let Some(key) = key.filter(|k| !k.is_empty()) else { return Ok(None) };
    let r = tx.query("select id from payment where store_id = $1 and idempotency_key = $2 limit 1", &[&tx.store, &key]).await?;
    Ok(r.first().map(|r| r.get(0)))
}

fn rank(s: &str) -> i32 {
    match s {
        "created" => 0,
        "pending" => 1,
        "authorized" => 2,
        "captured" => 3,
        "refunded" => 4,
        _ => -1,
    }
}

/// `nextPaymentStatus`.
pub fn next_status(current: &str, incoming: &str) -> Option<&'static str> {
    let st = |s: &str| -> &'static str {
        match s {
            "created" => "created",
            "pending" => "pending",
            "authorized" => "authorized",
            "captured" => "captured",
            "refunded" => "refunded",
            "failed" => "failed",
            _ => "cancelled",
        }
    };
    if current == incoming || current == "refunded" {
        return None;
    }
    if current == "captured" {
        return (incoming == "refunded").then_some("refunded");
    }
    if incoming == "refunded" {
        return None;
    }
    let ended = current == "failed" || current == "cancelled";
    if incoming == "failed" || incoming == "cancelled" {
        return if ended { None } else { Some(st(incoming)) };
    }
    if ended {
        return matches!(incoming, "captured" | "authorized").then(|| st(incoming));
    }
    (rank(incoming) > rank(current)).then(|| st(incoming))
}

/// `gatewayAmountShort`.
fn amount_short(p: &Pay, reported: f64, currency: Option<&str>) -> bool {
    if !reported.is_finite() {
        return true;
    }
    let cur = currency.unwrap_or("INR").to_uppercase();
    match presentment(p) {
        Some((c, minor)) => cur != c || reported < minor as f64,
        None => cur != "INR" || reported < f64::from(p.amount_paise),
    }
}

/// `paymentPresentment`.
fn presentment(p: &Pay) -> Option<(String, i64)> {
    let c = p.currency.to_uppercase();
    if c == "INR" {
        return None;
    }
    p.amount_minor.map(|m| (c, m))
}

/// `returnedWhy(error) !== null`.
fn returned(error: Option<&str>) -> bool {
    let Some(rest) = error.and_then(|e| e.strip_prefix(RETURNED_PREFIX)) else { return false };
    ["declined)", "timeout)", "checking)", "unfinished)"].iter().any(|w| rest.starts_with(w))
}

pub struct ApplyInput<'a> {
    pub provider_ref: &'a str,
    pub key: Option<&'a str>,
    pub status: &'a str,
    pub provider_payment_id: Option<&'a str>,
    /// Set by the webhook's captured/authorized events (NaN when the gateway sent no number).
    pub amount: Option<f64>,
    pub currency: Option<&'a str>,
    pub error: Option<&'a str>,
}

/// `applyPaymentStatus`.
pub async fn apply_payment_status(tx: &WTx<'_>, i: &ApplyInput<'_>) -> Result<Option<Applied>, AnyErr> {
    let Some(id) = find_payment_id(tx, i.provider_ref, i.key).await? else { return Ok(None) };
    let head = tx.query("select order_id from payment where id = $1 and store_id = $2", &[&id, &tx.store]).await?;
    let Some(head) = head.first() else { return Ok(None) };
    let order_id: Uuid = head.get(0);
    let o = tx
        .query(
            "select id, store_id, status, draft_source, balance_paid_at is not null from \"order\" where id = $1 for update",
            &[&order_id],
        )
        .await?;
    if let Some(o) = o.first() {
        let s: Uuid = o.get(1);
        if s != tx.store {
            return Err(format!("order {order_id} belongs to another store").into());
        }
    }
    let p = tx.query(&format!("select {PAY_COLS} from payment where id = $1 and store_id = $2 for update"), &[&id, &tx.store]).await?;
    let (Some(p), Some(o)) = (p.first().map(pay_of), o.first()) else { return Ok(None) };
    let o_status: String = o.get(2);
    let o_draft_source: Option<String> = o.get(3);
    let o_balance_paid: bool = o.get(4);
    let checkout_draft = o_status == "draft" && o_draft_source.as_deref() == Some("checkout");

    let next = next_status(&p.status, i.status);
    let placeholder = p.idempotency_key.as_ref().is_some_and(|k| p.provider_ref == format!("attempt_{k}"));
    let provider_ref = if placeholder { i.provider_ref.to_string() } else { p.provider_ref.clone() };
    let Some(next) = next else { return Ok(Some(Applied { payment: p, became_captured: false, rejected_underpaid: false })) };
    let money = next == "captured" || next == "authorized";

    if let Some(amount) = i.amount {
        if money && amount_short(&p, amount, i.currency) {
            return Ok(Some(Applied { payment: p, became_captured: false, rejected_underpaid: true }));
        }
    }

    let mut refund = p.refund_needed;
    if next == "captured" && p.purpose == "balance" {
        refund = o_status == "cancelled" || o_balance_paid || {
            let other = tx
                .query(
                    "select id from payment where order_id = $1 and id <> $2 and purpose = 'balance' and status = 'captured' \
                     and refund_needed = false limit 1",
                    &[&p.order_id, &p.id],
                )
                .await?;
            !other.is_empty()
        };
    } else if next == "captured" {
        let other = tx
            .query(
                "select id from payment where order_id = $1 and id <> $2 and status = 'captured' \
                 and provider not in ('gift_card', 'store_credit') and multi_capture = false and refund_needed = false limit 1",
                &[&p.order_id, &p.id],
            )
            .await?;
        refund = o_status == "cancelled" || !other.is_empty();
    }

    let taken_over = money
        && p.purpose == "order"
        && !is_split(&p.provider)
        && (p.error.as_deref().is_some_and(|e| e.starts_with(TAKEN_OVER_ATTEMPT_ERROR)) || (o_status == "draft" && !checkout_draft));
    if taken_over && !refund {
        refund = true;
        note(tx, p.order_id, TAKEN_OVER_PAYMENT_NOTE).await?;
    }

    if money && p.purpose == "order" && !refund && returned(p.error.as_deref()) && replaced_by_another(tx, &p).await? {
        refund = true;
        note(tx, p.order_id, LATE_RETURNED_NOTE).await?;
    }

    if money && p.purpose == "order" && !refund && checkout_draft {
        return Err(fallback("payment converts a checkout draft"));
    }

    let ppid = i.provider_payment_id.map(String::from).or_else(|| p.provider_payment_id.clone());
    let error = if next == "failed" { i.error.filter(|e| !e.is_empty()) } else { None };
    let up = tx
        .query(
            &format!(
                "update payment set status = $2, provider_ref = $3, provider_payment_id = $4, refund_needed = $5, \
                 error = case when $6::text is null then error else $6 end where id = $1 returning {PAY_COLS}"
            ),
            &[&p.id, &next, &provider_ref, &ppid, &refund, &error],
        )
        .await?;
    let Some(updated) = up.first().map(pay_of) else { return Ok(None) };
    if next == "captured" && !refund && p.purpose == "balance" {
        let settled = tx
            .query(
                "update \"order\" set balance_paid_at = now(), balance_due_paise = 0 where id = $1 and balance_paid_at is null returning id",
                &[&p.order_id],
            )
            .await?;
        if !settled.is_empty() {
            outbox(tx, "order.balance_paid", json!({ "orderId": p.order_id.to_string() })).await?;
        }
    }
    if next == "captured" && !refund && p.purpose == "order" && !is_split(&p.provider) {
        tx.execute(
            "update payment set status = 'captured' where order_id = $1 and provider = 'store_credit' and status = 'pending'",
            &[&p.order_id],
        )
        .await?;
    }
    recompute(tx, p.order_id).await?;
    Ok(Some(Applied { payment: updated, became_captured: next == "captured" && !refund, rejected_underpaid: false }))
}

/// `replacedByAnother`: a newer try asks for cash, or another amount.
async fn replaced_by_another(tx: &WTx<'_>, p: &Pay) -> Result<bool, AnyErr> {
    let r = tx
        .query(
            "select id, provider, amount_paise from payment where order_id = $1 and purpose = 'order' \
             and provider not in ('gift_card', 'store_credit') order by attempt desc, id desc limit 1",
            &[&p.order_id],
        )
        .await?;
    let Some(n) = r.first() else { return Ok(false) };
    let id: Uuid = n.get(0);
    if id == p.id {
        return Ok(false);
    }
    let provider: String = n.get(1);
    let amount: i32 = n.get(2);
    Ok(provider == "cod" || amount != p.amount_paise)
}

// ---------- recompute ----------

struct Facts {
    provider: String,
    status: String,
    amount: i64,
    refund_needed: bool,
    refunded: i64,
}

const TAKEN: [&str; 2] = ["captured", "refunded"];

fn captured_paise(ps: &[Facts]) -> i64 {
    ps.iter().filter(|p| TAKEN.contains(&p.status.as_str()) && !p.refund_needed).map(|p| p.amount).sum()
}

/// `derivePaymentStatus`.
fn derive_payment(total: i64, ps: &[Facts]) -> &'static str {
    if ps.iter().any(|p| p.refund_needed && TAKEN.contains(&p.status.as_str()) && p.refunded < p.amount) {
        return "refund_needed";
    }
    let kept: Vec<&Facts> = ps.iter().filter(|p| TAKEN.contains(&p.status.as_str()) && !p.refund_needed).collect();
    let captured: i64 = kept.iter().map(|p| p.amount).sum();
    let refunded: i64 = kept.iter().map(|p| p.refunded.min(p.amount)).sum();
    if captured > 0 && refunded >= captured {
        return "refunded";
    }
    if refunded > 0 {
        return "partially_refunded";
    }
    if captured >= total && (captured > 0 || total <= 0) {
        return "paid";
    }
    if captured > 0 {
        return "partially_paid";
    }
    if ps.iter().any(|p| p.status == "authorized" && !p.refund_needed) {
        return "authorized";
    }
    "unpaid"
}

struct Line {
    quantity: i64,
    fulfilled: i64,
    gift_card: bool,
    requires_shipping: bool,
}

/// `deriveFulfillmentStatus`.
fn derive_fulfillment(lines: &[Line], shipments: &[(String, bool)], delivered_at: bool, returned_units: i64) -> &'static str {
    let dropped = |s: &(String, bool)| s.0 == "cancelled" || (s.0 == "lost" && s.1);
    let live: Vec<&(String, bool)> = shipments.iter().filter(|s| !dropped(s)).collect();
    let moving: Vec<&&(String, bool)> = live.iter().filter(|s| s.0 != "rto").collect();
    if !live.is_empty() && moving.is_empty() {
        return "returned";
    }
    let ordered: i64 = lines.iter().map(|l| l.quantity).sum();
    let physical: i64 = lines.iter().filter(|l| !l.gift_card).map(|l| l.quantity).sum();
    if physical > 0 && returned_units >= physical {
        return "returned";
    }
    let packed: i64 = lines.iter().map(|l| l.fulfilled.max(0).min(l.quantity)).sum();
    let delivered = moving.iter().filter(|s| s.0 == "delivered").count();
    if ordered == 0 || packed == 0 {
        return "unfulfilled";
    }
    if live.is_empty() && shipments.iter().any(|s| s.0 == "lost" && s.1) && !delivered_at {
        return "unfulfilled";
    }
    if packed < ordered {
        return if delivered > 0 { "partially_delivered" } else { "partially_fulfilled" };
    }
    if delivered_at {
        return "delivered";
    }
    if moving.is_empty() {
        return "fulfilled";
    }
    if delivered == moving.len() {
        return "delivered";
    }
    if delivered > 0 {
        return "partially_delivered";
    }
    if moving.iter().any(|s| matches!(s.0.as_str(), "picked_up" | "in_transit" | "out_for_delivery" | "lost")) {
        return "shipped";
    }
    "fulfilled"
}

/// `deriveLifecycle` over `asLifecycle(current)`.
fn derive_lifecycle(current: &str, payment: &str, fulfillment: &str, physical: bool) -> String {
    let current = match current {
        "draft" | "open" | "completed" | "cancelled" => current,
        _ => "open",
    };
    if current == "draft" || current == "cancelled" {
        return current.into();
    }
    if fulfillment == "returned" && payment == "refunded" {
        return "completed".into();
    }
    let paid = matches!(payment, "paid" | "partially_refunded" | "refunded");
    let done = fulfillment == "delivered" || (fulfillment == "fulfilled" && !physical);
    if paid && done { "completed" } else { "open" }.into()
}

/// `recomputeOrderStatuses` (default options).
pub async fn recompute(tx: &WTx<'_>, order_id: Uuid) -> Result<(), AnyErr> {
    let o = tx
        .query(
            "select status, payment_status, fulfillment_status, imported_from, total_paise, delivered_at is not null, \
             checkout_paid_at is not null, cart_id, payment_method, balance_due_paise, balance_paid_at is not null, \
             cod_verification, tags from \"order\" where id = $1 for update",
            &[&order_id],
        )
        .await?;
    let Some(o) = o.first() else { return Ok(()) };
    let (status, pay_status, ful_status): (String, String, String) = (o.get(0), o.get(1), o.get(2));
    let imported: Option<String> = o.get(3);
    if imported.is_some() {
        return Err(fallback("imported order"));
    }
    let total = i64::from(o.get::<_, i32>(4));
    let delivered_at: bool = o.get(5);
    let checkout_paid: bool = o.get(6);
    let cart_id: Option<Uuid> = o.get(7);
    let method: Option<String> = o.get(8);
    let balance_due: Option<i32> = o.get(9);
    let balance_paid: bool = o.get(10);
    let cod_verification: Option<String> = o.get(11);
    let tags: Vec<String> = o.get(12);

    let prows = tx
        .query(
            "select p.provider, p.status, p.amount_paise, p.refund_needed, \
             coalesce((select sum(r.amount_paise) from refund r where r.payment_id = p.id and r.status <> 'failed'), 0)::bigint \
             from payment p where p.order_id = $1",
            &[&order_id],
        )
        .await?;
    let ps: Vec<Facts> = prows
        .iter()
        .map(|r| Facts { provider: r.get(0), status: r.get(1), amount: i64::from(r.get::<_, i32>(2)), refund_needed: r.get(3), refunded: r.get(4) })
        .collect();
    let lines: Vec<Line> = tx
        .query("select quantity, fulfilled_quantity, gift_card, requires_shipping from order_line where order_id = $1", &[&order_id])
        .await?
        .iter()
        .map(|r| Line {
            quantity: i64::from(r.get::<_, i32>(0)),
            fulfilled: i64::from(r.get::<_, i32>(1)),
            gift_card: r.get(2),
            requires_shipping: r.get(3),
        })
        .collect();
    let shipments: Vec<(String, bool)> = tx
        .query(
            "select s.status, s.reshipped_at is not null from shipment s where (s.order_id = $1 or exists \
             (select 1 from shipment_shared_order sso where sso.shipment_id = s.id and sso.order_id = $1))",
            &[&order_id],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let returned_units: i64 = tx
        .query(
            "select coalesce(sum(l.quantity), 0)::bigint from return_request_line l join return_request r on r.id = l.return_request_id \
             where r.order_id = $1 and r.status in ('received', 'resolved') and (r.kind in ('return', 'exchange') \
             or (r.kind = 'warranty' and r.resolution in ('refund', 'store_credit')))",
            &[&order_id],
        )
        .await?
        .first()
        .map_or(0, |r| r.get(0));

    let payment = derive_payment(total, &ps);
    let fulfillment = derive_fulfillment(&lines, &shipments, delivered_at, returned_units);
    let physical = lines.iter().any(|l| !l.gift_card && l.requires_shipping);
    let life = derive_lifecycle(&status, payment, fulfillment, physical);
    if life != status || payment != pay_status || fulfillment != ful_status {
        tx.execute(
            "update \"order\" set status = $2, payment_status = $3, fulfillment_status = $4 where id = $1",
            &[&order_id, &life, &payment, &fulfillment],
        )
        .await?;
    }
    let live = life == "open" || life == "completed";
    let m = method.as_deref().unwrap_or("manual");
    let pays_online = cart_id.is_some() && m != "cod" && m != "manual";
    let held = pays_online && pay_status != "authorized";
    let due = total - if balance_paid { 0 } else { i64::from(balance_due.unwrap_or(0)).max(0) };
    let cap = captured_paise(&ps);
    let settled = cap >= due && (cap > 0 || due <= 0);
    let mut became_paid = false;
    if live && !checkout_paid && settled {
        let marked = tx
            .query(
                "update \"order\" set checkout_paid_at = now() where id = $1 and checkout_paid_at is null returning id",
                &[&order_id],
            )
            .await?;
        if !marked.is_empty() {
            became_paid = true;
            if method.as_deref() == Some("cod") {
                cod_paid_online(tx, order_id, &ps, cod_verification.as_deref(), &tags).await?;
            }
            let payload = if held { json!({ "orderId": order_id.to_string(), "notifyCustomer": false }) } else { json!({ "orderId": order_id.to_string() }) };
            outbox(tx, "order.paid", payload).await?;
        }
    }
    if held && live && (became_paid || payment == "authorized") {
        outbox(tx, "order.placed", json!({ "orderId": order_id.to_string() })).await?;
    }
    let fully_packed = !lines.is_empty() && lines.iter().all(|l| l.fulfilled >= l.quantity);
    if live && physical && fully_packed && matches!(ful_status.as_str(), "unfulfilled" | "partially_fulfilled") {
        tx.execute("update \"order\" set fulfilled_at = now() where id = $1", &[&order_id]).await?;
        outbox(tx, "order.fulfilled", json!({ "orderId": order_id.to_string() })).await?;
    }
    // `refreshCarriedOver`: only a saved replacement link changes anything.
    let links = tx
        .query("select 1 from order_replacement where order_id = $1 or replaces_order_id = $1 limit 1", &[&order_id])
        .await?;
    if !links.is_empty() {
        return Err(fallback("order has a replacement link"));
    }
    Ok(())
}

/// `codPaidOnline`.
async fn cod_paid_online(tx: &WTx<'_>, order_id: Uuid, ps: &[Facts], cod: Option<&str>, tags: &[String]) -> Result<(), AnyErr> {
    let Some(online) = ps
        .iter()
        .find(|p| p.status == "captured" && !p.refund_needed && p.provider != "cod" && p.provider != "manual" && !is_split(&p.provider))
    else {
        return Ok(());
    };
    if matches!(cod, Some("pending" | "unconfirmed")) {
        let kept: Vec<String> = tags.iter().filter(|t| *t != COD_UNCONFIRMED_TAG).cloned().collect();
        tx.execute(
            "update \"order\" set payment_method = $2, cod_verification = 'confirmed', cod_verified_at = now(), tags = $3 where id = $1",
            &[&order_id, &online.provider, &kept],
        )
        .await?;
    } else {
        tx.execute("update \"order\" set payment_method = $2 where id = $1", &[&order_id, &online.provider]).await?;
    }
    note(tx, order_id, COD_PAID_ONLINE_NOTE).await
}

// ---------- charges ----------

/// `merchantFee`.
fn merchant_fee(fee: Option<f64>, fee_tax: Option<f64>, gross: Option<f64>, attempt: f64) -> Option<(f64, Option<f64>)> {
    let fee = fee.filter(|f| f.is_finite())?;
    let fee = (fee + 0.5).floor().max(0.0);
    let surplus = match gross {
        Some(g) if g != 0.0 && !g.is_nan() => (g - attempt).max(0.0),
        _ => 0.0,
    };
    let borne = (fee - surplus).max(0.0);
    let Some(tax) = fee_tax.filter(|t| t.is_finite()) else { return Some((borne, None)) };
    let tax = fee.min((tax + 0.5).floor().max(0.0));
    Some((borne, Some(if fee > 0.0 { (tax * borne / fee + 0.5).floor() } else { 0.0 })))
}

/// `PaymentMethodDetailSchema.safeParse(...)`: the stripped object, or None.
fn method_detail(m: &Value) -> Option<Value> {
    let o = m.as_object()?;
    let kind = o.get("kind")?.as_str()?;
    if !matches!(kind, "upi" | "card" | "netbanking" | "wallet" | "emi" | "cardless_emi" | "paylater" | "other") {
        return None;
    }
    let mut out = serde_json::Map::new();
    out.insert("kind".into(), json!(kind));
    let u16len = |s: &str| s.encode_utf16().count();
    if let Some(v) = o.get("cardType") {
        let t = v.as_str().filter(|t| matches!(*t, "credit" | "debit" | "prepaid"))?;
        out.insert("cardType".into(), json!(t));
    }
    if let Some(v) = o.get("network") {
        let t = v.as_str().filter(|t| u16len(t) <= 40)?;
        out.insert("network".into(), json!(t));
    }
    for k in ["international", "corporate"] {
        if let Some(v) = o.get(k) {
            out.insert(k.into(), json!(v.as_bool()?));
        }
    }
    if let Some(v) = o.get("provider") {
        let t = v.as_str().filter(|t| u16len(t) <= 120)?;
        out.insert("provider".into(), json!(t));
    }
    Some(Value::Object(out))
}

fn opt_num(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64)
}

/// `recordPaymentCharges` (from a webhook: no `checkedAt`).
pub async fn record_charges(tx: &WTx<'_>, payment_id: Uuid, charges: &Value) -> Result<(), AnyErr> {
    let r = tx.query("select amount_paise, currency from payment where id = $1", &[&payment_id]).await?;
    let Some(r) = r.first() else { return Ok(()) };
    let amount = f64::from(r.get::<_, i32>(0));
    let currency: String = r.get(1);
    let foreign = currency.to_uppercase() != "INR";
    let gross = if foreign { None } else { opt_num(charges.get("grossPaise")) };
    let fee = merchant_fee(opt_num(charges.get("feePaise")), opt_num(charges.get("feeTaxPaise")), gross, amount);
    let method = charges.get("method").filter(|m| super::gw::truthy(Some(m))).and_then(method_detail);
    let settled = opt_num(charges.get("settledBasePaise")).filter(|s| foreign && s.is_finite() && *s > 0.0).map(|s| (s + 0.5).floor() as i32);
    if fee.is_none() && method.is_none() && settled.is_none() {
        return Ok(());
    }
    let (fee_set, fee_v, tax_v) = match fee {
        Some((f, t)) => (true, Some(f as i32), t.map(|t| t as i32)),
        None => (false, None, None),
    };
    tx.execute(
        "update payment set fee_paise = case when $2 then $3 else fee_paise end, \
         fee_tax_paise = case when $2 then $4 else fee_tax_paise end, \
         method_detail = coalesce($5, method_detail), settled_base_paise = coalesce($6, settled_base_paise) where id = $1",
        &[&payment_id, &fee_set, &fee_v, &tax_v, &method, &settled],
    )
    .await?;
    Ok(())
}

// ---------- refunds ----------

async fn refunded_paise(tx: &WTx<'_>, payment_id: Uuid) -> Result<i64, AnyErr> {
    let r = tx
        .query("select coalesce(sum(amount_paise), 0)::bigint from refund where payment_id = $1 and status <> 'failed'", &[&payment_id])
        .await?;
    Ok(r.first().map_or(0, |r| r.get(0)))
}

/// `syncRefundedStatus`.
async fn sync_refunded(tx: &WTx<'_>, payment_id: Uuid) -> Result<(), AnyErr> {
    let r = tx.query("select status, amount_paise from payment where id = $1 for update", &[&payment_id]).await?;
    let Some(r) = r.first() else { return Ok(()) };
    let status: String = r.get(0);
    let amount = i64::from(r.get::<_, i32>(1));
    if status != "captured" && status != "refunded" {
        return Ok(());
    }
    let next = if refunded_paise(tx, payment_id).await? >= amount { "refunded" } else { "captured" };
    if next != status {
        tx.execute("update payment set status = $2 where id = $1", &[&payment_id, &next]).await?;
    }
    Ok(())
}

/// `settleRefund` → `settleRefunds` on one gateway refund id.
pub async fn settle_refund(tx: &WTx<'_>, provider_refund_id: &str, status: &str) -> Result<bool, AnyErr> {
    if provider_refund_id.is_empty() {
        return Ok(false);
    }
    let rows = tx
        .query("select id, order_id from refund where provider_refund_id = $1 and status <> $2", &[&provider_refund_id, &status])
        .await?;
    if rows.is_empty() {
        return Ok(false);
    }
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let mut orders: Vec<Uuid> = Vec::new();
    for r in &rows {
        let o: Uuid = r.get(1);
        if !orders.contains(&o) {
            orders.push(o);
        }
    }
    tx.query("select id from \"order\" where id = any($1) for update", &[&orders]).await?;
    let changed = tx
        .query(
            "update refund set status = $2 where id = any($1) and status <> $2 returning id, order_id, payment_id",
            &[&ids, &status],
        )
        .await?;
    if changed.is_empty() {
        return Ok(false);
    }
    let mut pays: Vec<Uuid> = Vec::new();
    let mut ords: Vec<Uuid> = Vec::new();
    for r in &changed {
        let p: Option<Uuid> = r.get(2);
        if let Some(p) = p {
            if !pays.contains(&p) {
                pays.push(p);
            }
        }
        let o: Uuid = r.get(1);
        if !ords.contains(&o) {
            ords.push(o);
        }
    }
    for p in pays {
        sync_refunded(tx, p).await?;
    }
    for o in ords {
        recompute(tx, o).await?;
    }
    if status == "processed" {
        for r in &changed {
            let id: Uuid = r.get(0);
            let o: Uuid = r.get(1);
            outbox(tx, "refund.settled", json!({ "orderId": o.to_string(), "refundId": id.to_string() })).await?;
        }
    }
    Ok(true)
}

async fn has_refund_row(tx: &WTx<'_>, id: &str) -> Result<bool, AnyErr> {
    Ok(!tx.query("select id from refund where provider_refund_id = $1 limit 1", &[&id]).await?.is_empty())
}

/// `refundProcessed`.
pub async fn refund_processed(tx: &WTx<'_>, provider_ref: &str, refund_id: &str, amount: f64) -> Result<bool, AnyErr> {
    if refund_id.is_empty() {
        return Ok(false);
    }
    if has_refund_row(tx, refund_id).await? {
        settle_refund(tx, refund_id, "processed").await?;
        return Ok(true);
    }
    let head = tx.query("select id, order_id from payment where provider_ref = $1 limit 1", &[&provider_ref]).await?;
    let Some(head) = head.first() else { return Ok(false) };
    let (pid, oid): (Uuid, Uuid) = (head.get(0), head.get(1));
    tx.query("select id from \"order\" where id = $1 for update", &[&oid]).await?;
    let p = tx.query(&format!("select {PAY_COLS} from payment where id = $1 for update"), &[&pid]).await?;
    let Some(p) = p.first().map(pay_of) else { return Ok(false) };
    if has_refund_row(tx, refund_id).await? {
        settle_refund(tx, refund_id, "processed").await?;
        return Ok(true);
    }
    if p.status != "captured" && p.status != "refunded" {
        return Ok(false);
    }
    let left = i64::from(p.amount_paise) - refunded_paise(tx, p.id).await?;
    let charge = presentment(&p);
    // `paiseFromGateway`.
    let reported = match &charge {
        Some((_, minor)) if *minor > 0 => {
            if amount >= *minor as f64 {
                f64::from(p.amount_paise)
            } else {
                (f64::from(p.amount_paise) * amount / *minor as f64 + 0.5).floor()
            }
        }
        _ => (amount + 0.5).floor(),
    };
    if reported.is_nan() {
        return Err("refund amount is not a number".into());
    }
    let amt = reported.min(left as f64);
    if amt <= 0.0 {
        return Ok(false);
    }
    let amt_i = amt as i32;
    let (cur, minor): (Option<String>, Option<i64>) = match &charge {
        Some((c, _)) => (Some(c.clone()), Some((amount + 0.5).floor() as i64)),
        None => (None, None),
    };
    let row = tx
        .query(
            &format!("insert into refund (id, store_id, order_id, payment_id, amount_paise, reason, status, provider_refund_id, method, gift_card_id, currency, amount_minor) \
             values ({NEW_ID}, $1, $2, $3, $4, $5, 'processed', $6, null, null, coalesce($7, 'INR'), $8) returning id"),
            &[&tx.store, &p.order_id, &p.id, &amt_i, &GATEWAY_REFUND_REASON, &refund_id, &cur, &minor],
        )
        .await?;
    let rid: Uuid = row.first().ok_or("refund insert returned nothing")?.get(0);
    sync_refunded(tx, p.id).await?;
    recompute(tx, p.order_id).await?;
    let capped = if amt < reported { format!(" (the gateway reported {})", js_money_inr(reported)) } else { String::new() };
    let body = format!(
        "Refund of {}{capped} made on the payment gateway, not from {BRAND}. Recorded from the gateway's webhook (refund {refund_id}).",
        js_money_inr(amt)
    );
    note(tx, p.order_id, &body).await?;
    outbox(tx, "refund.created", json!({ "orderId": p.order_id.to_string(), "refundId": rid.to_string() })).await?;
    Ok(true)
}

/// The underpaid message `processEvent` keeps on the event.
pub fn underpaid_error(p: &Pay, amount: f64, currency: Option<&str>) -> String {
    let n = js_num_str(amount);
    if p.currency != "INR" || currency.is_some_and(|c| !c.is_empty() && c != "INR") {
        let minor = p.amount_minor.map_or_else(|| p.amount_paise.to_string(), |m| m.to_string());
        format!(
            "amount mismatch: gateway reported {n} {} minor units, attempt is {minor} {}",
            currency.unwrap_or("INR"),
            p.currency
        )
    } else {
        format!("amount mismatch: gateway reported {n} paise, attempt is {}", p.amount_paise)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transitions() {
        assert_eq!(next_status("pending", "captured"), Some("captured"));
        assert_eq!(next_status("captured", "failed"), None);
        assert_eq!(next_status("failed", "captured"), Some("captured"));
        assert_eq!(next_status("failed", "pending"), None);
        assert_eq!(next_status("authorized", "pending"), None);
        assert_eq!(next_status("created", "failed"), Some("failed"));
    }

    #[test]
    fn fees() {
        assert_eq!(merchant_fee(Some(6372.0), Some(972.0), Some(269900.0), 269900.0), Some((6372.0, Some(972.0))));
        assert_eq!(merchant_fee(Some(100.0), Some(18.0), Some(269950.0), 269900.0), Some((50.0, Some(9.0))));
        assert_eq!(merchant_fee(None, None, None, 1.0), None);
    }
}
