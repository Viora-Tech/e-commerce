//! Writes, money (round 14): money arriving by hand and the gateway calls of the order page.
//!
//! - `applyPaymentStatus` for a payment named by id (payments/confirm.ts), the one capture path
//!   the admin's writes share: forward-only status, the refund-needed rules (cancelled order,
//!   second capture, taken-over checkout, a try the shopper came back from), the balance
//!   settled once, held store credit captured, then `recompute`. A capture that would turn a
//!   shopper's checkout draft into an order (`convertCheckoutDraft`) hands back.
//! - `recordBalancePaid` (preorder/balance.ts) with `openBalanceAttempt`/`createPaymentAttempt`.
//! - `orders.collectPayment` (`collectOrderPayment` + "Store credit" through
//!   `payOrderWithStoreCredit`), `orders.markImportedPaid` (`markImportedOrderPaid`) and
//!   `orders.setStatus` with `paid` (`changeOrderStatus` → `markPaid`); the other statuses hand
//!   back.
//! - The Razorpay adapter's `refund` (`refundOnce`: one refund per refund key, found again by its
//!   receipt or notes) and `capture`, for `orders.refund` and `orders.capture`
//!   (kit_writes_money.rs). The API base is `RAZORPAY_BASE_URL` (the TS adapter reads the same
//!   variable), so tests point both sides at a local fake; unset, it is Razorpay's own host.
//!   Other gateways hand back.
//! - `carriedOver` for a saved replacement link (order/replacement-links.ts) and the store
//!   credit on staff drafts (`setDraftStoreCredit`, order/draft-store-credit.ts), for the
//!   replacement and draft writes of other modules.
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::uid_at;
use super::kit_writes_money::{format_inr, open_store_credit_lots, pay_order_with_store_credit, ScErr};
use super::kit_writes_orders3::order_note;
use super::writes::{record_change, returning_list, row_v};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use std::sync::OnceLock;
use std::time::Duration;
use uuid::Uuid;

fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn internal() -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

fn store_of(ctx: &Ctx<'_>) -> Uuid {
    ctx.scope.member.store_id
}

const SPLIT: [&str; 2] = ["gift_card", "store_credit"];
const OPEN_ATTEMPT: [&str; 3] = ["created", "pending", "authorized"];
const TAKEN_OVER_ATTEMPT_ERROR: &str = "Stopped: staff took over the checkout to edit it";
const TAKEN_OVER_PAYMENT_NOTE: &str = "The shopper paid the old payment link after staff took this checkout over to edit. The draft was not marked paid: refund that payment to the shopper.";
const LATE_RETURNED_NOTE: &str = "An earlier payment arrived after the shopper had checked out again another way. It was not used for this order: refund that payment to the shopper.";
const RETURNED_PREFIX: &str = "The shopper went back to checkout without paying (";

/// `nextPaymentStatus`.
pub(super) fn next_status(current: &str, incoming: &str) -> Option<&'static str> {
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
    fn stat(s: &str) -> Option<&'static str> {
        ["created", "pending", "authorized", "captured", "refunded", "failed", "cancelled"].into_iter().find(|x| *x == s)
    }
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
        return if ended { None } else { stat(incoming) };
    }
    if ended {
        return if incoming == "captured" || incoming == "authorized" { stat(incoming) } else { None };
    }
    if rank(incoming) > rank(current) {
        stat(incoming)
    } else {
        None
    }
}

/// `returnedWhy(error) !== null`.
fn returned(error: Option<&str>) -> bool {
    let Some(rest) = error.and_then(|e| e.strip_prefix(RETURNED_PREFIX)) else { return false };
    ["declined)", "timeout)", "checking)", "unfinished)"].iter().any(|w| rest.starts_with(w))
}

/// What `applyPaymentStatus` recorded.
pub(super) struct Applied {
    pub status: String,
}

/// The payment columns the rules read.
struct Pay {
    id: Uuid,
    order: Uuid,
    provider: String,
    status: String,
    amount: i32,
    error: Option<String>,
    refund_needed: bool,
    purpose: String,
    provider_payment_id: Option<String>,
}

/// `applyPaymentStatus({ paymentId, status, providerPaymentId })`. None when the payment or its
/// order is not this store's. Locks the order, then the payment.
pub(super) async fn apply_payment_status(ctx: &Ctx<'_>, id: Uuid, incoming: &str, ppid: Option<&str>) -> R<Option<Applied>> {
    let Some(head) = query_opt_c(ctx, r#"select "order_id" from "payment" where ("payment"."id" = $1 and "payment"."store_id" = $2)"#, &[&id, &store_of(ctx)]).await? else {
        return Ok(None);
    };
    let order: Uuid = head.get(0);
    let o = query_opt_c(
        ctx,
        r#"select "store_id", "status", "draft_source", "balance_paid_at" is not null from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?;
    if let Some(o) = &o {
        if o.get::<_, Uuid>(0) != store_of(ctx) {
            return Err(back("order of another store (TS throws)"));
        }
    }
    let p = query_opt_c(
        ctx,
        r#"select "id", "order_id", "provider", "status", "amount_paise", "error", "refund_needed", "purpose", "provider_payment_id" from "payment" where ("payment"."id" = $1 and "payment"."store_id" = $2) for update"#,
        &[&id, &store_of(ctx)],
    )
    .await?;
    let (Some(p), Some(o)) = (p, o) else { return Ok(None) };
    let p = Pay {
        id: p.get(0),
        order: p.get(1),
        provider: p.get(2),
        status: p.get(3),
        amount: p.get(4),
        error: p.get(5),
        refund_needed: p.get(6),
        purpose: p.get(7),
        provider_payment_id: p.get(8),
    };
    let o_status: String = o.get(1);
    let draft_source: Option<String> = o.get(2);
    let balance_paid: bool = o.get(3);
    let checkout_draft = o_status == "draft" && draft_source.as_deref() == Some("checkout");
    let Some(next) = next_status(&p.status, incoming) else { return Ok(Some(Applied { status: p.status })) };
    let money = next == "captured" || next == "authorized";
    let mut refund = p.refund_needed;
    if next == "captured" && p.purpose == "balance" {
        refund = o_status == "cancelled"
            || balance_paid
            || query_opt_c(
                ctx,
                r#"select "id" from "payment" where ("payment"."order_id" = $1 and "payment"."id" <> $2 and "payment"."purpose" = 'balance' and "payment"."status" = 'captured' and "payment"."refund_needed" = false) limit 1"#,
                &[&p.order, &p.id],
            )
            .await?
            .is_some();
    } else if next == "captured" {
        let other = query_opt_c(
            ctx,
            r#"select "id" from "payment" where ("payment"."order_id" = $1 and "payment"."id" <> $2 and "payment"."status" = 'captured' and "payment"."provider" not in ('gift_card', 'store_credit') and "payment"."multi_capture" = false and "payment"."refund_needed" = false) limit 1"#,
            &[&p.order, &p.id],
        )
        .await?;
        refund = o_status == "cancelled" || other.is_some();
    }
    let split = SPLIT.contains(&p.provider.as_str());
    let taken_over = money
        && p.purpose == "order"
        && !split
        && (p.error.as_deref().is_some_and(|e| e.starts_with(TAKEN_OVER_ATTEMPT_ERROR)) || (o_status == "draft" && !checkout_draft));
    if taken_over && !refund {
        refund = true;
        order_note(ctx, p.order, TAKEN_OVER_PAYMENT_NOTE, Some("system")).await?;
    }
    if money && p.purpose == "order" && !refund && returned(p.error.as_deref()) && replaced_by_another(ctx, &p).await? {
        refund = true;
        order_note(ctx, p.order, LATE_RETURNED_NOTE, Some("system")).await?;
    }
    if money && p.purpose == "order" && !refund && checkout_draft {
        return Err(back("payment converts a checkout draft (convertCheckoutDraft stays on TS)"));
    }
    let ppid: Option<String> = ppid.map(String::from).or(p.provider_payment_id.clone());
    let up = query_opt_c(
        ctx,
        r#"update "payment" set "status" = $1, "provider_payment_id" = $2, "refund_needed" = $3 where "payment"."id" = $4 returning "status""#,
        &[&next, &ppid, &refund, &p.id],
    )
    .await?;
    let Some(up) = up else { return Ok(None) };
    if next == "captured" && !refund && p.purpose == "balance" {
        let settled = query_opt_c(
            ctx,
            r#"update "order" set "balance_paid_at" = now(), "balance_due_paise" = 0 where ("order"."id" = $1 and "order"."balance_paid_at" is null) returning "id""#,
            &[&p.order],
        )
        .await?;
        if settled.is_some() {
            outbox(ctx, "order.balance_paid", json!({ "orderId": p.order.to_string() })).await?;
        }
    }
    if next == "captured" && !refund && p.purpose == "order" && !split {
        capture_held_store_credit(ctx, p.order).await?;
    }
    super::order_recompute::recompute(ctx, p.order).await?;
    Ok(Some(Applied { status: up.get(0) }))
}

/// `replacedByAnother`: a newer try asks for cash, or another amount.
async fn replaced_by_another(ctx: &Ctx<'_>, p: &Pay) -> R<bool> {
    let n = query_opt_c(
        ctx,
        r#"select "id", "provider", "amount_paise" from "payment" where ("payment"."order_id" = $1 and "payment"."purpose" = 'order' and "payment"."provider" not in ('gift_card', 'store_credit')) order by "payment"."attempt" desc, "payment"."id" desc limit 1"#,
        &[&p.order],
    )
    .await?;
    let Some(n) = n else { return Ok(false) };
    if n.get::<_, Uuid>(0) == p.id {
        return Ok(false);
    }
    Ok(n.get::<_, String>(1) == "cod" || n.get::<_, i32>(2) != p.amount)
}

/// `captureHeldStoreCredit`.
async fn capture_held_store_credit(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    exec_c(
        ctx,
        r#"update "payment" set "status" = 'captured' where ("payment"."order_id" = $1 and "payment"."provider" = 'store_credit' and "payment"."status" = 'pending')"#,
        &[&order],
    )
    .await
    .map(|_| ())
}

// ---- Balance of a deposit pre-order -------------------------------------------------------------

/// `BalanceNotPayable`'s message.
fn not_payable(order: Uuid, reason: &str) -> Out {
    bad(format!("Order {order} has no balance to pay: {reason}"))
}

/// `balanceOwed`.
fn balance_owed(status: &str, due: Option<i32>, paid: bool) -> i64 {
    if status == "cancelled" || status == "draft" || paid {
        return 0;
    }
    i64::from(due.unwrap_or(0)).max(0)
}

/// `recordBalancePaid`: the open balance attempt (or a new one for what is owed) captured
/// through `applyPaymentStatus`.
async fn record_balance_paid(ctx: &Ctx<'_>, order: Uuid, method: &str) -> R<()> {
    // `lockOwingOrder`.
    let o = query_opt_c(
        ctx,
        r#"select "status", "balance_due_paise", "balance_paid_at" is not null, "imported_from", "checkout_paid_at" is not null from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?;
    let Some(o) = o else { return Err(not_payable(order, "not found")) };
    let status: String = o.get(0);
    let paid: bool = o.get(2);
    if o.get::<_, Option<String>>(3).is_some() {
        return Err(not_payable(order, "imported order"));
    }
    let owed = balance_owed(&status, o.get(1), paid);
    if owed <= 0 {
        let reason = if paid {
            "already paid"
        } else if status == "cancelled" {
            "cancelled"
        } else {
            "none due"
        };
        return Err(not_payable(order, reason));
    }
    if !o.get::<_, bool>(4) {
        return Err(not_payable(order, "deposit not paid yet"));
    }
    // `openBalanceAttempt`.
    let attempts = query_c(
        ctx,
        r#"select "id", "status", "refund_needed" from "payment" where ("payment"."order_id" = $1 and "payment"."purpose" = 'balance') order by "payment"."attempt" desc, "payment"."id" desc"#,
        &[&order],
    )
    .await?;
    if attempts.iter().any(|a| a.get::<_, String>(1) == "captured" && !a.get::<_, bool>(2)) {
        return Err(not_payable(order, "already paid"));
    }
    let open = attempts.iter().find(|a| OPEN_ATTEMPT.contains(&a.get::<_, String>(1).as_str())).map(|a| a.get::<_, Uuid>(0));
    let id = match open {
        Some(id) => id,
        None => create_attempt(ctx, order, method, owed, "balance").await?,
    };
    apply_payment_status(ctx, id, "captured", None).await?;
    Ok(())
}

/// `createPaymentAttempt`: the next attempt number after the order's newest gateway attempt.
async fn create_attempt(ctx: &Ctx<'_>, order: Uuid, provider: &str, amount: i64, purpose: &str) -> R<Uuid> {
    let latest = query_opt_c(
        ctx,
        r#"select "attempt" from "payment" where ("payment"."order_id" = $1 and "payment"."provider" not in ('gift_card', 'store_credit')) order by "payment"."attempt" desc, "payment"."id" desc limit 1"#,
        &[&order],
    )
    .await?
    .map(|r| r.get::<_, i32>(0))
    .unwrap_or(0);
    let attempt = latest + 1;
    let key = format!("{order}:{attempt}");
    let amount = i32::try_from(amount).map_err(|_| back("amount past an integer"))?;
    let row = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "payment" ("id", "store_id", "order_id", "provider", "provider_ref", "status", "amount_paise", "attempt", "idempotency_key", "purpose", "multi_capture") values ({}, $1, $2, $3, $4, 'created', $5, $6, $7, $8, $9) returning "id""#,
            super::writes::NEW_ID_SQL
        ),
        &[&store_of(ctx), &order, &provider, &format!("attempt_{key}"), &amount, &attempt, &key, &purpose, &(purpose == "balance")],
    )
    .await?;
    Ok(row.get(0))
}

// ---- Money recorded by hand ---------------------------------------------------------------------

const MANUAL_METHODS: [&str; 6] = ["upi", "bank_transfer", "cash", "cheque", "store_credit", "other"];

/// `isIsoDay`: a real calendar day in `YYYY-MM-DD` form.
fn is_iso_day(v: &str) -> bool {
    let b = v.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    chrono::NaiveDate::parse_from_str(v, "%Y-%m-%d").is_ok_and(|d| d.format("%Y-%m-%d").to_string() == v)
}

/// `ManualCollection` as `withManualCollection` cleans it.
struct Collected {
    method: String,
    reference: Option<String>,
    received_on: Option<String>,
    recorded_by: Option<String>,
    recorded_at: String,
}

impl Collected {
    fn clean(&self) -> Value {
        let mut m = Map::new();
        m.insert("method".into(), Value::String(self.method.clone()));
        if let Some(r) = self.reference.as_deref().map(super::mo_values::js_trim).filter(|r| !r.is_empty()) {
            m.insert("reference".into(), Value::String(r.to_string()));
        }
        if let Some(d) = self.received_on.as_deref().filter(|d| is_iso_day(d)) {
            m.insert("receivedOn".into(), Value::String(d.to_string()));
        }
        if let Some(b) = self.recorded_by.as_deref().filter(|b| !b.is_empty()) {
            m.insert("recordedBy".into(), Value::String(b.to_string()));
        }
        m.insert("recordedAt".into(), Value::String(self.recorded_at.clone()));
        Value::Object(m)
    }
}

/// `withManualCollection(session, collected)`: what the gateway stored is kept.
fn with_collection(session: Option<Value>, c: &Collected) -> Value {
    let mut base = match session {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    };
    base.insert("collected".into(), c.clean());
    Value::Object(base)
}

/// `stampCollection`: how the merchant was paid, on the payment row just captured.
async fn stamp(ctx: &Ctx<'_>, order: Uuid, c: Option<&Collected>, purpose: &str, payment: Option<Uuid>) -> R<()> {
    let Some(c) = c else { return Ok(()) };
    let row = match payment {
        Some(p) => query_opt_c(ctx, r#"select "id", "checkout_session" from "payment" where "payment"."id" = $1"#, &[&p]).await?,
        None => {
            query_opt_c(
                ctx,
                r#"select "id", "checkout_session" from "payment" where ("payment"."order_id" = $1 and "payment"."purpose" = $2 and "payment"."status" = 'captured') order by "payment"."created_at" desc limit 1"#,
                &[&order, &purpose],
            )
            .await?
        }
    };
    let Some(row) = row else { return Ok(()) };
    let id: Uuid = row.get(0);
    let session = with_collection(row.get(1), c);
    exec_c(ctx, r#"update "payment" set "checkout_session" = $1 where "payment"."id" = $2"#, &[&session, &id]).await?;
    Ok(())
}

/// `manual_<order>_<Date.now()>`.
fn manual_ref(order: Uuid) -> String {
    format!("manual_{order}_{}", chrono::Utc::now().timestamp_millis())
}

/// The whole order row, or null.
async fn order_out(ctx: &Ctx<'_>, order: Uuid) -> R<V> {
    let cols = returning_list(ctx, "order").await?;
    // rust-api-ok: the column list comes from the table itself
    let row = query_opt_c(ctx, &format!(r#"select {cols} from "order" where "order"."id" = $1"#), &[&order]).await?;
    Ok(row.as_ref().map(row_v).unwrap_or(V::Null))
}

/// `orders.collectPayment` (`collectOrderPayment`): a deposit pre-order's balance is settled; an
/// open attempt is captured; else a payment row for the amount (never more than is owed). Paid
/// with store credit: the customer's balance pays too, or the whole call is refused.
pub async fn orders_collect_payment(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_collect_payment"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let amount = input.get("amountPaise").and_then(Value::as_i64).ok_or_else(|| back("input: amountPaise"))?;
    let method = s_at(&input, "method").map(String::from);
    let paid_with = s_at(&input, "paidWith").map(String::from);
    if paid_with.as_deref().is_some_and(|m| !MANUAL_METHODS.contains(&m)) {
        return Err(back("input: paidWith"));
    }
    if let Some(d) = s_at(&input, "receivedOn") {
        if !is_iso_day(d) {
            return Err(back("input: receivedOn is not a day (zod refine answers)"));
        }
    }
    super::kit_writes_orders4::not_imported(ctx, order).await?;
    let collected = paid_with.as_ref().map(|m| Collected {
        method: m.clone(),
        reference: s_at(&input, "reference").map(String::from),
        received_on: s_at(&input, "receivedOn").map(String::from),
        recorded_by: Some(ctx.session.email.clone()),
        recorded_at: chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(),
    });
    let Some(cur) = query_opt_c(
        ctx,
        r#"select "checkout_paid_at" is not null, "status", "balance_due_paise", "balance_paid_at" is not null, "payment_method", "total_paise" from "order" where "order"."id" = $1"#,
        &[&order],
    )
    .await?
    else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Order not found")));
    };
    let status: String = cur.get(1);
    if cur.get::<_, bool>(0) && balance_owed(&status, cur.get(2), cur.get(3)) > 0 {
        record_balance_paid(ctx, order, method.as_deref().unwrap_or("manual")).await?;
        stamp(ctx, order, collected.as_ref(), "balance", None).await?;
    } else {
        let cod = cur.get::<_, Option<String>>(4).as_deref() == Some("cod");
        let pending = query_opt_c(
            ctx,
            r#"select "id" from "payment" where ("payment"."order_id" = $1 and "payment"."purpose" = 'order' and "payment"."status" in ('created', 'pending', 'authorized') and ($2 = false or "payment"."provider" = 'cod')) order by "payment"."attempt" desc limit 1"#,
            &[&order, &cod],
        )
        .await?;
        if let Some(first) = pending {
            let first: Uuid = first.get(0);
            apply_payment_status(ctx, first, "captured", None).await?;
            stamp(ctx, order, collected.as_ref(), "order", Some(first)).await?;
        } else {
            let total = i64::from(cur.get::<_, i32>(5));
            let sums = query_one_c(
                ctx,
                r#"select coalesce(sum("amount_paise") filter (where "status" in ('captured', 'refunded')), 0)::int8, coalesce((select sum(r."amount_paise") from "refund" r where r."payment_id" in (select p."id" from "payment" p where p."order_id" = $1) and r."status" <> 'failed'), 0)::int8 from "payment" where "payment"."order_id" = $1"#,
                &[&order],
            )
            .await?;
            let (captured, back_paise): (i64, i64) = (sums.get(0), sums.get(1));
            let due = total - captured;
            let balance = if due >= 0 { due } else { (due + back_paise).min(0) };
            if amount > balance {
                return Err(bad("That is more than is left to pay on this order."));
            }
            let other = query_opt_c(
                ctx,
                r#"select "id" from "payment" where ("payment"."order_id" = $1 and "payment"."status" = 'captured' and "payment"."multi_capture" = false and "payment"."refund_needed" = false and "payment"."provider" not in ('gift_card', 'store_credit')) limit 1"#,
                &[&order],
            )
            .await?;
            let session: Option<Value> = collected.as_ref().map(|c| with_collection(None, c));
            let amount32 = i32::try_from(amount).map_err(|_| back("amount past an integer"))?;
            exec_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    r#"insert into "payment" ("id", "store_id", "order_id", "provider", "provider_ref", "status", "amount_paise", "multi_capture", "checkout_session") values ({}, $1, $2, $3, $4, 'captured', $5, $6, $7)"#,
                    super::writes::NEW_ID_SQL
                ),
                &[&store_of(ctx), &order, &method.as_deref().unwrap_or("manual"), &manual_ref(order), &amount32, &other.is_some(), &session],
            )
            .await?;
            super::order_recompute::recompute(ctx, order).await?;
        }
    }
    let out = order_out(ctx, order).await?;
    if paid_with.as_deref() == Some("store_credit") {
        let staff_user = Some(ctx.scope.member.user_id.clone());
        let staff_email = Some(ctx.session.email.clone());
        if let Err(e) = pay_order_with_store_credit(ctx, order, amount, staff_user, staff_email).await? {
            return Err(bad(e.msg));
        }
    }
    record_change(ctx, "orders.collectPayment", &i, &out).await;
    Ok(out)
}

/// `importedDuePaise`.
const IMPORTED_STILL_OWED: [&str; 3] = ["unpaid", "partially_paid", "authorized"];

/// `orders.markImportedPaid` (`markImportedOrderPaid`): what is still due on an imported order is
/// one manual payment, `import_meta.financialStatus` reads `paid`, a timeline line; nothing else.
pub async fn orders_mark_imported_paid(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_mark_imported_paid"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let refused = |msg: String| Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(json!({ "code": "IMPORTED_ORDER_NOT_PAYABLE" })));
    let o = query_opt_c(
        ctx,
        r#"select "imported_from", "payment_status", "status", "total_paise" from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?;
    let Some(o) = o else { return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Order not found"))) };
    if o.get::<_, Option<String>>(0).is_none() {
        return Err(refused(format!("Order {order} was not imported; use Mark as paid in More actions")));
    }
    let payment_status: String = o.get(1);
    if payment_status != "paid" {
        let status: String = o.get(2);
        if status == "cancelled" || status == "draft" || !IMPORTED_STILL_OWED.contains(&payment_status.as_str()) {
            return Err(refused("Only an imported order that is not cancelled and not refunded can be marked as paid here".into()));
        }
        let total = i64::from(o.get::<_, i32>(3));
        let captured: i64 = query_one_c(
            ctx,
            r#"select coalesce(sum("amount_paise"), 0)::int8 from "payment" where ("payment"."order_id" = $1 and "payment"."status" in ('captured', 'refunded') and "payment"."refund_needed" is not true)"#,
            &[&order],
        )
        .await?
        .get(0);
        let due = (total - captured).max(0);
        if due > 0 {
            let due32 = i32::try_from(due).map_err(|_| back("amount past an integer"))?;
            exec_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    r#"insert into "payment" ("id", "store_id", "order_id", "provider", "provider_ref", "status", "amount_paise", "multi_capture") values ({}, $1, $2, 'manual', $3, 'captured', $4, $5)"#,
                    super::writes::NEW_ID_SQL
                ),
                &[&store_of(ctx), &order, &manual_ref(order), &due32, &(due < total)],
            )
            .await?;
        }
        exec_c(
            ctx,
            r#"update "order" set "import_meta" = coalesce("order"."import_meta", jsonb_build_object('name', '#' || "order"."number")) || '{"financialStatus":"paid"}'::jsonb, "checkout_paid_at" = coalesce("order"."checkout_paid_at", now()) where "order"."id" = $1"#,
            &[&order],
        )
        .await?;
        let author = ctx.session.email.clone();
        let body = if due > 0 {
            format!("Marked as paid by {author}; {} recorded as a manual payment.", format_inr(due))
        } else {
            format!("Marked as paid by {author}.")
        };
        order_note(ctx, order, &body, Some(author.as_str())).await?;
        super::order_recompute::recompute(ctx, order).await?;
    }
    let out = order_out(ctx, order).await?;
    if matches!(out, V::Null) {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Order not found")));
    }
    record_change(ctx, "orders.markImportedPaid", &i, &out).await;
    Ok(out)
}

/// `orders.setStatus` with `paid` (`changeOrderStatus` → `markPaid`). Fulfilled, delivered and
/// cancelled hand back.
pub async fn orders_set_status(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_set_status"), &i)?;
    if s_at(&input, "status") != Some("paid") {
        return Err(back("setStatus: only paid is ported (packing, delivery and cancel stay on TS)"));
    }
    let order = uid_at(&input, "id")?;
    super::kit_writes_orders4::not_imported(ctx, order).await?;
    let cur = query_opt_c(
        ctx,
        r#"select "status", "payment_method", "total_paise", "balance_due_paise", "balance_paid_at" is not null from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?;
    let Some(cur) = cur else {
        let out = V::Null;
        record_change(ctx, "orders.setStatus", &i, &out).await;
        return Ok(out);
    };
    let status: String = cur.get(0);
    if status == "draft" || status == "cancelled" {
        return Err(bad(format!("Order {order} is {status}; its status cannot be changed here")));
    }
    // `markPaid`.
    let cod = cur.get::<_, Option<String>>(1).as_deref() == Some("cod");
    let open = query_opt_c(
        ctx,
        r#"select "id" from "payment" where ("payment"."order_id" = $1 and "payment"."purpose" = 'order' and "payment"."status" in ('created', 'pending', 'authorized') and "payment"."provider" not in ('gift_card', 'store_credit') and ($2 = false or "payment"."provider" = 'cod')) order by "payment"."attempt" desc, "payment"."id" desc limit 1"#,
        &[&order, &cod],
    )
    .await?;
    if let Some(open) = open {
        apply_payment_status(ctx, open.get(0), "captured", None).await?;
    } else {
        capture_held_store_credit(ctx, order).await?;
        let captured: i64 = query_one_c(
            ctx,
            r#"select coalesce(sum("amount_paise"), 0)::int8 from "payment" where ("payment"."order_id" = $1 and "payment"."status" in ('captured', 'refunded') and "payment"."refund_needed" = false)"#,
            &[&order],
        )
        .await?
        .get(0);
        let deferred = if cur.get::<_, bool>(4) { 0 } else { i64::from(cur.get::<_, Option<i32>>(3).unwrap_or(0)).max(0) };
        let due = i64::from(cur.get::<_, i32>(2)) - deferred - captured;
        if due > 0 {
            let due32 = i32::try_from(due).map_err(|_| back("amount past an integer"))?;
            exec_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    r#"insert into "payment" ("id", "store_id", "order_id", "provider", "provider_ref", "status", "amount_paise") values ({}, $1, $2, $3, $4, 'captured', $5)"#,
                    super::writes::NEW_ID_SQL
                ),
                &[&store_of(ctx), &order, &(if cod { "cod" } else { "manual" }), &manual_ref(order), &due32],
            )
            .await?;
        }
    }
    super::order_recompute::recompute(ctx, order).await?;
    let out = order_out(ctx, order).await?;
    record_change(ctx, "orders.setStatus", &i, &out).await;
    Ok(out)
}

// ---- Razorpay -----------------------------------------------------------------------------------

/// What the Razorpay adapter needs from a validated config.
pub(super) struct Rzp {
    key_id: String,
    key_secret: String,
    access_token: Option<String>,
}

/// `store.payments` as `parsePaymentSettings` reads the parts used here; a blob of another
/// shape reads as the defaults (nothing enabled but cash on delivery).
fn payment_settings(raw: Option<&Value>) -> (Vec<String>, Map<String, Value>, Vec<String>) {
    let empty = (vec!["cod".to_string()], Map::new(), vec![]);
    let Some(o) = raw.and_then(Value::as_object) else { return empty };
    let enabled = match o.get("enabled") {
        None => vec!["cod".to_string()],
        Some(Value::Array(a)) if a.iter().all(|v| v.as_str().is_some_and(|s| !s.is_empty())) => a.iter().filter_map(|v| v.as_str().map(String::from)).collect(),
        Some(_) => return empty,
    };
    let providers = match o.get("providers") {
        None => Map::new(),
        Some(Value::Object(p)) if p.values().all(|c| c.as_object().is_some_and(|c| c.values().all(Value::is_string))) => p.clone(),
        Some(_) => return empty,
    };
    let inactive = match o.get("inactive") {
        None | Some(Value::Null) => vec![],
        Some(Value::Object(m)) if m.values().all(|v| v.as_array().is_some_and(|a| a.iter().all(Value::is_string))) => m.keys().cloned().collect(),
        Some(_) => return empty,
    };
    (enabled, providers, inactive)
}

/// `providerForPayment` for a Razorpay payment (`razorpay`, or `razorpay_upi` on Razorpay's
/// keys): the store's enabled, switched-on, valid Razorpay provider, or None (TS: null).
/// The decrypted saved config of a payment provider the store can use (`providerForPayment`):
/// its app installed, enabled, not switched off, merged over the provider it borrows keys from
/// (`credentialsFrom`). None when it is not usable; the provider's own `validateConfig` runs after.
pub(super) async fn gateway_config(ctx: &Ctx<'_>, id: &str, app: &str, credentials_from: Option<&str>) -> R<Option<Map<String, Value>>> {
    let raw: Option<Value> = query_opt_c(ctx, r#"select "payments" from "store" where "store"."id" = $1"#, &[&store_of(ctx)]).await?.and_then(|r| r.get(0));
    let (enabled, providers, inactive) = payment_settings(raw.as_ref());
    // `decryptPaymentSettings` opens every stored secret and throws on one it cannot.
    let mut saved: Map<String, Value> = Map::new();
    for (pid, cfg) in &providers {
        saved.insert(pid.clone(), super::courier_core::decrypt_config(ctx, cfg)?);
    }
    if !super::kit::installed(ctx).await?.iter().any(|a| a == app) {
        return Ok(None);
    }
    let inactive_key = credentials_from.unwrap_or(id);
    if !enabled.iter().any(|e| e == id) || inactive.iter().any(|k| k == inactive_key) {
        return Ok(None);
    }
    let mut cfg: Map<String, Value> = Map::new();
    if let Some(from) = credentials_from {
        if let Some(Value::Object(m)) = saved.get(from) {
            cfg.extend(m.clone());
        }
    }
    if let Some(Value::Object(m)) = saved.get(id) {
        cfg.extend(m.clone());
    }
    Ok(Some(cfg))
}

/// `providerForPayment` for a Razorpay payment (`razorpay`, or `razorpay_upi` on Razorpay's
/// keys): the store's enabled, switched-on, valid Razorpay provider, or None (TS: null).
pub(super) async fn admin_razorpay(ctx: &Ctx<'_>, id: &str) -> R<Option<Rzp>> {
    let from = (id != "razorpay").then_some("razorpay");
    let Some(cfg) = gateway_config(ctx, id, "razorpay", from).await? else { return Ok(None) };
    let f = |k: &str| cfg.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from);
    let oauth = f("accessToken");
    let Some(key_id) = f("keyId").filter(|k| k.starts_with("rzp_")) else { return Ok(None) };
    if (oauth.is_none() && f("keySecret").is_none()) || f("webhookSecret").is_none() {
        return Ok(None);
    }
    Ok(Some(Rzp { key_id, key_secret: f("keySecret").unwrap_or_default(), access_token: oauth }))
}

/// A gateway's test base from `var` (the parity harness points it at a local fake). Ignored when
/// `NODE_ENV=production` unless it is a loopback address, so a stray variable on the live server
/// can never send payment calls (and keys) somewhere else.
pub(super) fn test_base(var: &str) -> Option<String> {
    let v = std::env::var(var).ok().filter(|s| !s.is_empty())?;
    let production = std::env::var("NODE_ENV").is_ok_and(|e| e == "production");
    (!production || is_loopback(&v)).then(|| v.trim_end_matches('/').to_string())
}

/// `http://127.0.0.1:…`, `http://localhost:…` or `http://[::1]:…` (any scheme, any port).
pub(super) fn is_loopback(url: &str) -> bool {
    let Some((_, rest)) = url.split_once("://") else { return false };
    let host_port = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = if let Some(h) = host_port.strip_prefix('[') { h.split(']').next().unwrap_or("") } else { host_port.split(':').next().unwrap_or("") };
    matches!(host.to_ascii_lowercase().as_str(), "127.0.0.1" | "localhost" | "::1")
}

pub(super) fn http() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(60)).build().unwrap_or_default())
}

/// `RAZORPAY_BASE_URL` (tests: the local fake), else Razorpay's API host.
fn rzp_base() -> String {
    test_base("RAZORPAY_BASE_URL").unwrap_or_else(|| "https://api.razorpay.com".into())
}

/// One call as the razorpay SDK makes it (`/v1` paths, basic auth or the OAuth bearer token);
/// Err on a network failure or any non-2xx answer (the SDK rejects).
async fn rzp_call(k: &Rzp, method: reqwest::Method, path: &str, query: &[(&str, String)], body: Option<&Value>) -> Result<Value, ()> {
    super::sent_out::mark_method(&method);
    let mut req = http().request(method, format!("{}/v1{path}", rzp_base())).header("User-Agent", "koomerce-api-rs");
    req = match &k.access_token {
        Some(t) => req.bearer_auth(t),
        None => req.basic_auth(&k.key_id, Some(&k.key_secret)),
    };
    if !query.is_empty() {
        req = req.query(query);
    }
    if let Some(b) = body {
        req = req.json(b);
    }
    let res = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            // The kind of failure only: never the keys, the URL's query or a body.
            eprintln!("[razorpay] {path}: no answer ({})", if e.is_timeout() { "timeout" } else if e.is_connect() { "connect" } else { "request" });
            return Err(());
        }
    };
    let status = res.status();
    if !status.is_success() {
        // Razorpay's error code (`BAD_REQUEST_ERROR`, …) and the HTTP status; nothing else.
        let code = res.json::<Value>().await.ok().and_then(|b| b.pointer("/error/code").and_then(Value::as_str).map(|c| c.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').take(60).collect::<String>()));
        eprintln!("[razorpay] {} {}: HTTP {} {}", method_name(path), path_shape(path), status.as_u16(), code.as_deref().unwrap_or("-"));
        return Err(());
    }
    res.json::<Value>().await.map_err(|_| {
        eprintln!("[razorpay] {}: answer is not JSON", path_shape(path));
    })
}

/// The call's kind for the log (refund list, refund, capture).
fn method_name(path: &str) -> &'static str {
    if path.ends_with("/refunds") {
        "GET"
    } else {
        "POST"
    }
}

/// The path with the payment id left out (`/payments/:id/refund`), for the log.
fn path_shape(path: &str) -> String {
    path.split('/').map(|seg| if seg.starts_with("pay_") || seg.len() > 12 { ":id" } else { seg }).collect::<Vec<_>>().join("/")
}

/// A Razorpay refund: its id and `processed`/`pending`.
fn refund_result(r: &Value) -> Result<(String, &'static str), ()> {
    let id = r.get("id").and_then(Value::as_str).ok_or(())?.to_string();
    Ok((id, if r.get("status").and_then(Value::as_str) == Some("processed") { "processed" } else { "pending" }))
}

/// `keyOf`: `notes.refund_key`, else the receipt.
fn key_of(r: &Value) -> Option<String> {
    if let Some(k) = r.get("notes").and_then(Value::as_object).and_then(|n| n.get("refund_key")).and_then(Value::as_str) {
        return Some(k.to_string());
    }
    r.get("receipt").and_then(Value::as_str).map(String::from)
}

/// `findByKey`.
async fn find_by_key(k: &Rzp, payment: &str, key: &str) -> Result<Option<Value>, ()> {
    let res = rzp_call(k, reqwest::Method::GET, &format!("/payments/{payment}/refunds"), &[("count", "100".into())], None).await?;
    Ok(res
        .get("items")
        .and_then(Value::as_array)
        .and_then(|items| items.iter().find(|r| r.get("status").and_then(Value::as_str) != Some("failed") && key_of(r).as_deref() == Some(key)).cloned()))
}

/// `sameAmount`: a refund found by key is for this amount, else the SDK path throws.
fn same_amount(r: &Value, amount: i64) -> Result<(String, &'static str), ()> {
    let n = r.get("amount").and_then(|a| a.as_f64().or_else(|| a.as_str().and_then(|s| s.parse().ok())));
    if n != Some(amount as f64) {
        return Err(());
    }
    refund_result(r)
}

/// `refundOnce` with a refund key: an earlier refund with the key is returned, else one is made
/// (receipt and `notes.refund_key` = the key), and looked for again when the create fails. Any
/// failure is a 500, as the SDK's rejection is in TS.
pub(super) async fn rzp_refund_once(k: &Rzp, payment: &str, amount: i64, note: Option<String>, refund_key: &str) -> R<(String, &'static str)> {
    let key: String = refund_key.chars().take(40).collect();
    if let Some(earlier) = find_by_key(k, payment, &key).await.map_err(|_| internal())? {
        return same_amount(&earlier, amount).map_err(|_| internal());
    }
    let mut notes = Map::new();
    if let Some(n) = note.filter(|n| !n.is_empty()) {
        notes.insert("note".into(), Value::String(n));
    }
    notes.insert("refund_key".into(), Value::String(key.clone()));
    let body = json!({ "amount": amount, "receipt": key, "notes": Value::Object(notes) });
    match rzp_call(k, reqwest::Method::POST, &format!("/payments/{payment}/refund"), &[], Some(&body)).await {
        Ok(r) => refund_result(&r).map_err(|_| internal()),
        Err(()) => match find_by_key(k, payment, &key).await {
            Ok(Some(made)) => same_amount(&made, amount).map_err(|_| internal()),
            // Razorpay refused and no refund exists under this key (#1968): TS words the
            // refusal ("Razorpay refused the refund: ...") with the same refund key.
            Ok(None) => Err(super::kit_writes_a::back("refund: the gateway refused (TS words gatewayRefusal)")),
            Err(_) => Err(internal()),
        },
    }
}

/// `RAZORPAY_STATUS[p.status] ?? 'pending'`.
fn rzp_status(s: Option<&str>) -> &'static str {
    match s {
        Some("authorized") => "authorized",
        Some("captured") => "captured",
        Some("refunded") => "refunded",
        Some("failed") => "failed",
        _ => "pending",
    }
}

/// The adapter's `capture`: `POST /payments/:id/capture` for the amount in the payment's own
/// currency. Ok((status, payment id)).
pub(super) async fn rzp_capture(k: &Rzp, payment: &str, amount: i64, currency: &str) -> R<(&'static str, String)> {
    if amount == 0 {
        return Err(internal());
    }
    let body = json!({ "amount": amount, "currency": currency });
    let p = rzp_call(k, reqwest::Method::POST, &format!("/payments/{payment}/capture"), &[], Some(&body)).await.map_err(|_| internal())?;
    let id = p.get("id").and_then(Value::as_str).ok_or_else(internal)?.to_string();
    Ok((rzp_status(p.get("status").and_then(Value::as_str)), id))
}

// ---- Carried-over money of a replacement --------------------------------------------------------

/// `carriedOver` for one saved link: store credit spent on the replacement (less what went back,
/// and less store credit refunds of the old order), at most what the old order kept
/// (`keptPaise` over its `profitFacts`).
pub(super) async fn carried_over(ctx: &Ctx<'_>, made: Uuid, replaces: Uuid) -> R<i32> {
    let paid = query_c(
        ctx,
        r#"select "id", "amount_paise" from "payment" where ("payment"."order_id" = $1 and "payment"."status" in ('pending', 'captured', 'refunded') and coalesce(case when "payment"."checkout_session"->'collected'->>'method' in ('upi', 'bank_transfer', 'cash', 'cheque', 'store_credit', 'other') then "payment"."checkout_session"->'collected'->>'method' end, "payment"."provider") = 'store_credit')"#,
        &[&made],
    )
    .await?;
    let spent: i64 = paid.iter().map(|r| i64::from(r.get::<_, i32>(1))).sum();
    if spent <= 0 {
        return Ok(0);
    }
    let ids: Vec<Uuid> = paid.iter().map(|r| r.get(0)).collect();
    let back_paise: i64 = query_one_c(
        ctx,
        r#"select coalesce(sum("amount_paise"), 0)::int8 from "refund" where ("refund"."payment_id" = any($1) and "refund"."status" <> 'failed')"#,
        &[&ids],
    )
    .await?
    .get(0);
    let given: i64 = query_one_c(
        ctx,
        r#"select coalesce(sum("amount_paise"), 0)::int8 from "refund" where ("refund"."order_id" = $1 and "refund"."method" = 'store_credit' and "refund"."status" <> 'failed')"#,
        &[&replaces],
    )
    .await?
    .get(0);
    // `profitFacts` of the old order: total, refunds on record, what was taken.
    let old = query_opt_c(
        ctx,
        r#"select o."total_paise", o."status", o."payment_status", o."import_meta" ->> 'refundedPaise',
                  coalesce((select sum(r."amount_paise") from "refund" r where r."order_id" = o."id" and r."status" <> 'failed'), 0)::int8,
                  coalesce((select sum(p."amount_paise") from "payment" p where p."order_id" = o."id" and p."status" in ('captured', 'refunded')), 0)::int8,
                  exists (select 1 from "return_request" rr where rr."order_id" = o."id" and rr."kind" = 'rto')
           from "order" o where o."id" = $1"#,
        &[&replaces],
    )
    .await?;
    let from_old = (spent - back_paise - given).max(0);
    let kept = match old {
        None => 0,
        Some(o) => {
            let total = i64::from(o.get::<_, i32>(0)).max(0);
            let status: String = o.get(1);
            let payment_status: String = o.get(2);
            // Read as JS `Number()` reads it (a hand-edited import may hold text or a fraction):
            // not a number counts as 0, a fraction is cut to whole paise. Never a cast error.
            let imported_refund = o.get::<_, Option<String>>(3).map(|t| js_number(&t)).filter(|n| n.is_finite()).map(|n| n.trunc() as i64).unwrap_or(0).max(0);
            let rows: i64 = o.get(4);
            let taken: i64 = o.get(5);
            let rto: bool = o.get(6);
            let recorded = rows.max(0) + imported_refund;
            let refunded = if payment_status == "refunded" { recorded.max(taken.max(0)) } else { recorded };
            let not_completing = status == "cancelled" || rto;
            let collected = if not_completing || taken > total { Some(taken) } else { None };
            match collected {
                None => (total - refunded).max(0),
                Some(c) => total.min((c - refunded).max(0)),
            }
        }
    };
    i32::try_from(from_old.min(kept)).map_err(|_| back("carried over past an integer"))
}

// ---- Store credit on a staff draft --------------------------------------------------------------

/// `spendableStoreCredit`: the balance less credit past its date not yet written off.
pub(super) async fn spendable_store_credit(ctx: &Ctx<'_>, customer: Uuid) -> R<i64> {
    let Some(acc) = query_opt_c(ctx, r#"select "balance_paise" from "store_credit_account" where "store_credit_account"."customer_id" = $1"#, &[&customer]).await? else {
        return Ok(0);
    };
    let balance = i64::from(acc.get::<_, i32>(0));
    let at = now();
    let due: i64 = open_store_credit_lots(ctx, customer).await?.iter().filter(|l| l.expires <= at).map(|l| l.left).sum();
    Ok((balance - due).max(0))
}

/// `setDraftStoreCredit`: the draft's applied store credit replaced (0 removes it). Refused
/// (`StoreCreditError`) with no customer, more than the total, or a new amount above the
/// balance today; nothing is taken from the balance.
pub(super) async fn set_draft_store_credit(ctx: &Ctx<'_>, order: Uuid, customer: Option<Uuid>, amount: i64, total: i64) -> R<Result<(), ScErr>> {
    let err = |msg: String| ScErr { not_found: false, msg };
    if amount < 0 {
        return Ok(Err(err("Enter the store credit in rupees.".into())));
    }
    let before = query_opt_c(
        ctx,
        r#"select "provider_payment_id", "amount_paise" from "payment" where ("payment"."order_id" = $1 and "payment"."provider" = 'store_credit' and "payment"."status" = 'created')"#,
        &[&order],
    )
    .await?
    .and_then(|r| r.get::<_, Option<String>>(0).map(|c| (c, i64::from(r.get::<_, i32>(1)))));
    exec_c(
        ctx,
        r#"delete from "payment" where ("payment"."order_id" = $1 and "payment"."provider" = 'store_credit' and "payment"."status" = 'created')"#,
        &[&order],
    )
    .await?;
    if amount == 0 {
        return Ok(Ok(()));
    }
    let Some(customer) = customer else {
        return Ok(Err(err("Pick a customer to use their store credit on this draft.".into())));
    };
    if amount > total {
        return Ok(Err(err(format!("Store credit cannot be more than the draft's total ({}).", format_inr(total)))));
    }
    let unchanged = before.as_ref().is_some_and(|(c, a)| *c == customer.to_string() && *a == amount);
    let balance = if unchanged { amount } else { spendable_store_credit(ctx, customer).await? };
    if amount > balance {
        return Ok(Err(err(format!("The customer has {} in store credit, less than the {} applied.", format_inr(balance), format_inr(amount)))));
    }
    let amount32 = i32::try_from(amount).map_err(|_| back("amount past an integer"))?;
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "payment" ("id", "store_id", "order_id", "provider", "provider_ref", "provider_payment_id", "status", "amount_paise") values ({}, $1, $2, 'store_credit', $3, $4, 'created', $5)"#,
            super::writes::NEW_ID_SQL
        ),
        &[&store_of(ctx), &order, &format!("store_credit_draft_{order}"), &customer.to_string(), &amount32],
    )
    .await?;
    Ok(Ok(()))
}

/// The store credit applied to a draft and not yet taken (`draftStoreCredit(..)?.amountPaise ?? 0`).
pub(super) async fn draft_store_credit_paise(ctx: &Ctx<'_>, order: Uuid) -> R<i64> {
    Ok(query_opt_c(
        ctx,
        r#"select "amount_paise" from "payment" where ("payment"."order_id" = $1 and "payment"."provider" = 'store_credit' and "payment"."status" = 'created' and "payment"."provider_payment_id" is not null)"#,
        &[&order],
    )
    .await?
    .map(|r| i64::from(r.get::<_, i32>(0)))
    .unwrap_or(0))
}

/// `Number(text)` for a string: trimmed; empty is 0; decimal, exponent, `0x`/`0o`/`0b` and
/// `Infinity` forms; anything else NaN.
pub(super) fn js_number(text: &str) -> f64 {
    let t = text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    if t.is_empty() {
        return 0.0;
    }
    let radix = |p: &str, r: u32| u64::from_str_radix(p, r).map(|n| n as f64).unwrap_or(f64::NAN);
    if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
        return radix(h, 16);
    }
    if let Some(o) = t.strip_prefix("0o").or_else(|| t.strip_prefix("0O")) {
        return radix(o, 8);
    }
    if let Some(b) = t.strip_prefix("0b").or_else(|| t.strip_prefix("0B")) {
        return radix(b, 2);
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    let ok = t.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'+' | b'-')) && t.bytes().any(|b| b.is_ascii_digit());
    if !ok {
        return f64::NAN;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn statuses_only_move_forward() {
        assert_eq!(next_status("created", "captured"), Some("captured"));
        assert_eq!(next_status("captured", "captured"), None);
        assert_eq!(next_status("captured", "refunded"), Some("refunded"));
        assert_eq!(next_status("failed", "captured"), Some("captured"));
        assert_eq!(next_status("failed", "pending"), None);
        assert_eq!(next_status("authorized", "pending"), None);
        assert_eq!(next_status("pending", "failed"), Some("failed"));
    }

    #[test]
    fn days_and_refund_keys() {
        assert!(is_iso_day("2026-12-25"));
        assert!(!is_iso_day("2026-02-30"));
        assert!(!is_iso_day("2026-1-05"));
        let r = json!({ "id": "rfnd_1", "status": "processed", "amount": 500, "notes": [], "receipt": "rf_x_0" });
        assert_eq!(key_of(&r).as_deref(), Some("rf_x_0"));
        assert_eq!(same_amount(&r, 500), Ok(("rfnd_1".to_string(), "processed")));
        assert!(same_amount(&r, 400).is_err());
        assert!(returned(Some("The shopper went back to checkout without paying (declined) at 10:00")));
        assert_eq!(js_number(" 12 "), 12.0);
        assert_eq!(js_number(""), 0.0);
        assert!(js_number("12abc").is_nan());
        assert_eq!(js_number("12.5"), 12.5);
        assert!(is_loopback("http://127.0.0.1:4700"));
        assert!(is_loopback("http://[::1]:80/x"));
        assert!(!is_loopback("https://api.razorpay.com"));
        assert!(!is_loopback("http://127.0.0.1.evil.com/"));
    }
}
