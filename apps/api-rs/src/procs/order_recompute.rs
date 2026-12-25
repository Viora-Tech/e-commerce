//! `recomputeOrderStatuses` (core order/recompute.ts + the pure derivations in
//! order/aggregate-status.ts), default options, for api-rs writes: the order's lifecycle, payment
//! and fulfilment statuses from its payments, refunds, lines, shipments and returns, with
//! `order.paid`, `order.placed` and `order.fulfilled` written on a real transition. Copied from the
//! worker-rs port (apps/worker-rs/src/jobs/shipping_tracker/recompute.rs), which has its own
//! parity; a replacement paid with store credit hands back (its carried-over money needs the old
//! order's profit facts).
use super::kit_writes_a::back;
use super::kit_writes_c::outbox;
use super::writes::NEW_ID_SQL;
use super::{exec_c, query_c, query_one_c, query_opt_c, R};
use crate::Ctx;
use serde_json::{json, Value as Json};
use uuid::Uuid;

const COD_PAID_ONLINE_NOTE: &str = "Paid online, so this order now ships prepaid instead of cash on delivery.";
const COD_UNCONFIRMED_TAG: &str = "cod-unconfirmed";
const TAKEN: [&str; 2] = ["captured", "refunded"];
const SPLIT: [&str; 2] = ["gift_card", "store_credit"];

struct Facts {
    provider: String,
    status: String,
    amount: i64,
    refund_needed: bool,
    refunded: i64,
}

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

/// `importedOrderStatuses(importMeta)`: (status, payment, fulfilment).
fn imported_statuses(meta: &Json) -> (String, String, String) {
    let text = |k: &str| meta.get(k).and_then(Json::as_str).unwrap_or("").to_lowercase();
    let financial = text("financialStatus");
    let payment = match financial.as_str() {
        "paid" | "partially_paid" | "partially_refunded" | "refunded" | "authorized" => financial.clone(),
        _ => "unpaid".into(),
    };
    let fulfilment = match text("fulfillmentStatus").as_str() {
        "fulfilled" => "fulfilled",
        "partial" | "partially_fulfilled" => "partially_fulfilled",
        "restocked" => "returned",
        _ => "unfulfilled",
    };
    let stages: Option<Vec<String>> = meta
        .get("deliveryStatuses")
        .and_then(Json::as_array)
        .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect());
    let stage = match &stages {
        Some(st) => delivery_stage(fulfilment, st),
        None => fulfilment,
    };
    let settled = matches!(payment.as_str(), "paid" | "partially_refunded" | "refunded");
    let done = if stages.is_some() { stage == "delivered" } else { stage == "fulfilled" };
    let cancelled = meta.get("cancelledAt").and_then(Json::as_str).is_some_and(|c| !c.is_empty());
    let status = if cancelled {
        "cancelled"
    } else if settled && done {
        "completed"
    } else {
        "open"
    };
    (status.into(), payment, stage.into())
}

/// `deliveryStageOf`.
fn delivery_stage(fulfilment: &'static str, statuses: &[String]) -> &'static str {
    let live: Vec<&String> = statuses.iter().filter(|s| !matches!(s.as_str(), "canceled" | "cancelled" | "label_voided")).collect();
    let delivered = live.iter().filter(|s| s.as_str() == "delivered").count();
    if fulfilment == "partially_fulfilled" {
        return if delivered > 0 { "partially_delivered" } else { fulfilment };
    }
    if fulfilment != "fulfilled" || live.is_empty() {
        return fulfilment;
    }
    if delivered == live.len() {
        return "delivered";
    }
    if delivered > 0 {
        return "partially_delivered";
    }
    let moving = ["picked_up", "in_transit", "out_for_delivery", "attempted_delivery", "not_delivered", "failure"];
    if live.iter().any(|s| moving.contains(&s.as_str())) {
        return "shipped";
    }
    "fulfilled"
}

async fn note(ctx: &Ctx<'_>, order: Uuid, body: &str, author: Option<&str>) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
        &[&ctx.scope.member.store_id, &order, &body, &author],
    )
    .await?;
    Ok(())
}

/// `recomputeOrderStatuses(ctx, orderId)`.
pub(super) async fn recompute(ctx: &Ctx<'_>, order_id: Uuid) -> R<()> {
    let Some(o) = query_opt_c(
        ctx,
        "select status, payment_status, fulfillment_status, imported_from, total_paise, delivered_at is not null, \
         checkout_paid_at is not null, cart_id, payment_method, balance_due_paise, balance_paid_at is not null, \
         cod_verification, tags, import_meta from \"order\" where id = $1 for update",
        &[&order_id],
    )
    .await?
    else {
        return Ok(());
    };
    let (status, pay_status, ful_status): (String, String, String) = (o.get(0), o.get(1), o.get(2));
    let imported: Option<String> = o.get(3);
    if imported.is_some() {
        let meta: Option<Json> = o.get(13);
        let (mut life, payment, fulfillment) = imported_statuses(meta.as_ref().unwrap_or(&json!({})));
        if status == "draft" {
            life = status.clone();
        }
        if life != status || payment != pay_status || fulfillment != ful_status {
            exec_c(ctx, "update \"order\" set status = $2, payment_status = $3, fulfillment_status = $4 where id = $1", &[&order_id, &life, &payment, &fulfillment]).await?;
        }
        return refresh_carried_over(ctx, order_id).await;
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

    let ps: Vec<Facts> = query_c(
        ctx,
        "select p.provider, p.status, p.amount_paise, p.refund_needed, \
         coalesce((select sum(r.amount_paise) from refund r where r.payment_id = p.id and r.status <> 'failed'), 0)::bigint \
         from payment p where p.order_id = $1",
        &[&order_id],
    )
    .await?
    .iter()
    .map(|r| Facts { provider: r.get(0), status: r.get(1), amount: i64::from(r.get::<_, i32>(2)), refund_needed: r.get(3), refunded: r.get(4) })
    .collect();
    let lines: Vec<Line> = query_c(ctx, "select quantity, fulfilled_quantity, gift_card, requires_shipping from order_line where order_id = $1", &[&order_id])
        .await?
        .iter()
        .map(|r| Line {
            quantity: i64::from(r.get::<_, i32>(0)),
            fulfilled: i64::from(r.get::<_, i32>(1)),
            gift_card: r.get(2),
            requires_shipping: r.get(3),
        })
        .collect();
    let shipments: Vec<(String, bool)> = query_c(
        ctx,
        "select s.status, s.reshipped_at is not null from shipment s where (s.order_id = $1 or exists \
         (select 1 from shipment_shared_order sso where sso.shipment_id = s.id and sso.order_id = $1))",
        &[&order_id],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1)))
    .collect();
    let returned_units: i64 = query_one_c(
        ctx,
        "select coalesce(sum(l.quantity), 0)::bigint from return_request_line l join return_request r on r.id = l.return_request_id \
         where r.order_id = $1 and r.status in ('received', 'resolved') and (r.kind in ('return', 'exchange') \
         or (r.kind = 'warranty' and r.resolution in ('refund', 'store_credit')))",
        &[&order_id],
    )
    .await?
    .get(0);

    let payment = derive_payment(total, &ps);
    let fulfillment = derive_fulfillment(&lines, &shipments, delivered_at, returned_units);
    let physical = lines.iter().any(|l| !l.gift_card && l.requires_shipping);
    let life = derive_lifecycle(&status, payment, fulfillment, physical);
    if life != status || payment != pay_status || fulfillment != ful_status {
        exec_c(ctx, "update \"order\" set status = $2, payment_status = $3, fulfillment_status = $4 where id = $1", &[&order_id, &life, &payment, &fulfillment]).await?;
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
        let marked = query_c(ctx, "update \"order\" set checkout_paid_at = now() where id = $1 and checkout_paid_at is null returning id", &[&order_id]).await?;
        if !marked.is_empty() {
            became_paid = true;
            if method.as_deref() == Some("cod") {
                cod_paid_online(ctx, order_id, &ps, cod_verification.as_deref(), &tags).await?;
            }
            let payload = if held { json!({ "orderId": order_id.to_string(), "notifyCustomer": false }) } else { json!({ "orderId": order_id.to_string() }) };
            outbox(ctx, "order.paid", payload).await?;
        }
    }
    if held && live && (became_paid || payment == "authorized") {
        outbox(ctx, "order.placed", json!({ "orderId": order_id.to_string() })).await?;
    }
    let fully_packed = !lines.is_empty() && lines.iter().all(|l| l.fulfilled >= l.quantity);
    if live && physical && fully_packed && matches!(ful_status.as_str(), "unfulfilled" | "partially_fulfilled") {
        exec_c(ctx, "update \"order\" set fulfilled_at = now() where id = $1", &[&order_id]).await?;
        outbox(ctx, "order.fulfilled", json!({ "orderId": order_id.to_string() })).await?;
    }
    refresh_carried_over(ctx, order_id).await
}

/// `codPaidOnline`.
async fn cod_paid_online(ctx: &Ctx<'_>, order_id: Uuid, ps: &[Facts], cod: Option<&str>, tags: &[String]) -> R<()> {
    let Some(online) = ps
        .iter()
        .find(|p| p.status == "captured" && !p.refund_needed && p.provider != "cod" && p.provider != "manual" && !SPLIT.contains(&p.provider.as_str()))
    else {
        return Ok(());
    };
    if matches!(cod, Some("pending" | "unconfirmed")) {
        let kept: Vec<String> = tags.iter().filter(|t| *t != COD_UNCONFIRMED_TAG).cloned().collect();
        exec_c(
            ctx,
            "update \"order\" set payment_method = $2, cod_verification = 'confirmed', cod_verified_at = now(), tags = $3 where id = $1",
            &[&order_id, &online.provider, &kept],
        )
        .await?;
    } else {
        exec_c(ctx, "update \"order\" set payment_method = $2 where id = $1", &[&order_id, &online.provider]).await?;
    }
    note(ctx, order_id, COD_PAID_ONLINE_NOTE, Some("system")).await
}

/// `refreshCarriedOver`: only a replacement no store credit paid for (it carries over 0); one paid
/// with store credit hands back.
async fn refresh_carried_over(ctx: &Ctx<'_>, order_id: Uuid) -> R<()> {
    let links = query_c(ctx, "select order_id from order_replacement where order_id = $1 or replaces_order_id = $1", &[&order_id]).await?;
    // rust-api-ok: a saved replacement chain is one or two links
    for link in links {
        let replacement: Uuid = link.get(0);
        let spent: i64 = query_one_c(
            ctx,
            "select coalesce(sum(amount_paise), 0)::bigint from payment where order_id = $1 and status in ('pending', 'captured', 'refunded') \
             and coalesce(case when checkout_session->'collected'->>'method' in ('upi', 'bank_transfer', 'cash', 'cheque', 'store_credit', 'other') \
             then checkout_session->'collected'->>'method' end, provider) = 'store_credit'",
            &[&replacement],
        )
        .await?
        .get(0);
        if spent > 0 {
            return Err(back("a replacement paid with store credit (carried-over money stays on TS)"));
        }
        exec_c(ctx, "update \"order\" set carried_over_paise = 0 where id = $1 and carried_over_paise is distinct from 0", &[&replacement]).await?;
    }
    Ok(())
}
