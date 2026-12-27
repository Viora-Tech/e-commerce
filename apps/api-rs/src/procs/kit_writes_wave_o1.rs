//! Orders wave 1 (26 Dec, unswept): the messages staff send by hand from an order or a draft, the
//! click-to-chat context, and the order page reads TS logs as changes.
//!
//! Sources: routers/order-messages.ts, routers/order-drafts.ts (`sendInvoice`, `sendInvoices`,
//! `sendPaymentLink`), core notifications/order-link.ts, notifications/resend-confirmation.ts,
//! preorder/balance.ts (`requestBalance`), payments/manual-followup.ts
//! (`sendManualPaymentReminder`, `noteChatPaymentReminder`), payments/cod-pay-online.ts
//! (`requestOnlinePayment`), order/checkout-draft-pay-link.ts, notifications/whatsapp-chat.ts and
//! services/draft.service.ts (`recordInvoiceSent`, `draftEmail`).
//!
//! Every send here is an outbox row plus a timeline note in the same transaction: the worker
//! delivers it, so nothing leaves the building from the request. Hands back to TS:
//! - `storeHasWhatsapp` unless the store provably has no phone channel (only `ses` / `resend`
//!   switched on): TS resolves the notification registry with the settings secret.
//! - Drafts with store credit applied (TS caps it at the customer's balance now), drafts going
//!   abroad (TS checks the market and its catalog).
//! - A whatsapp chat whose order has more than one parcel row, or a customer whose latest orders
//!   tie on the placing time (TS takes whichever row Postgres gives first).

use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_money::format_inr;
use super::mo_values::js_trim;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use uuid::Uuid;

pub(super) fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn not_found(msg: &str) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

/// JS `date.toISOString()`.
pub(super) fn iso(at: DateTime<Utc>) -> String {
    at.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn too_soon(message: String, data: Value) -> Out {
    Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, message).with_data(data))
}

/// JS `Boolean(s?.trim())`.
fn has_text(s: &Option<String>) -> bool {
    s.as_deref().is_some_and(|v| !js_trim(v).is_empty())
}

/// JS `Boolean(phone?.replace(/\D/g, ''))`: any ASCII digit.
fn has_digits(s: &Option<String>) -> bool {
    s.as_deref().is_some_and(|v| v.chars().any(|c| c.is_ascii_digit()))
}

/// The outbox payload with the merchant's edited subject and note when one was sent.
fn with_custom(mut payload: Value, input: &Value) -> Value {
    if let Some(c) = input.get("custom").filter(|c| !c.is_null()) {
        payload["custom"] = c.clone();
    }
    payload
}

async fn note_at(ctx: &Ctx<'_>, order: Uuid, body: &str, author: &str, at: DateTime<Utc>) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5)"#),
        &[&ctx.scope.member.store_id, &order, &body, &author, &at],
    )
    .await?;
    Ok(())
}

async fn note(ctx: &Ctx<'_>, order: Uuid, body: &str, author: &str) -> R<()> {
    super::kit_writes_orders3::order_note(ctx, order, body, Some(author)).await
}

/// `storeHasWhatsapp`: false when the store's switched-on notification apps are only email ones
/// (or none). Anything else (a WhatsApp or SMS app, an unknown id, settings Rust can't read)
/// hands back: TS builds the channel from the registry and the decrypted config.
pub(super) async fn store_has_whatsapp(ctx: &Ctx<'_>) -> R<bool> {
    let raw: Option<Value> = query_opt_c(ctx, r#"select "notifications" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .and_then(|r| r.get(0));
    let enabled = raw.as_ref().and_then(|n| n.get("enabled"));
    match enabled {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Array(a)) if a.iter().all(|x| matches!(x.as_str(), Some("ses") | Some("resend"))) => Ok(false),
        _ => Err(back("a phone notification channel may be set up (TS resolves the registry)")),
    }
}

/// `messageOn(ctx, template)` for a switchable message: not in the `off` list.
async fn message_on(ctx: &Ctx<'_>, template: &str) -> R<bool> {
    let raw: Option<Value> = query_opt_c(ctx, r#"select "notifications" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .and_then(|r| r.get(0));
    match raw.as_ref().and_then(|n| n.get("off")) {
        None | Some(Value::Null) => Ok(true),
        Some(Value::Array(a)) if a.iter().all(Value::is_string) => Ok(!a.iter().any(|x| x.as_str() == Some(template))),
        _ => Err(back("notification settings Rust can't read")),
    }
}

/// `reminderChannelFor(channel, to, whatsappConnected)`.
fn reminder_channel_for(chosen: &str, email: &Option<String>, phone: &Option<String>, whatsapp: bool) -> Option<&'static str> {
    let email = has_text(email);
    let phone = whatsapp && has_digits(phone);
    match chosen {
        "email" => email.then_some("email"),
        "whatsapp" => phone.then_some("whatsapp"),
        _ => {
            if email && phone {
                Some("both")
            } else if email {
                Some("email")
            } else if phone {
                Some("whatsapp")
            } else {
                None
            }
        }
    }
}

/// `reminderRequires(channel)`.
fn reminder_requires(channel: &str) -> Option<&'static str> {
    match channel {
        "email" => Some("email"),
        "whatsapp" => Some("phone"),
        _ => None,
    }
}

// ---- Order link, confirmation, balance, reminders ------------------------------------------------

/// `orders.sendOrderLink`.
pub async fn orders_send_order_link(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_send_order_link"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let o = query_opt_c(ctx, r#"select "status", "imported_from", "email", "phone" from "order" where "order"."id" = $1"#, &[&order])
        .await?
        .ok_or_else(|| bad("Order not found"))?;
    let (status, imported, email, phone): (String, Option<String>, Option<String>, Option<String>) = (o.get(0), o.get(1), o.get(2), o.get(3));
    if status == "draft" {
        return Err(bad("A draft has no order page yet: send its invoice"));
    }
    if imported.is_some() {
        return Err(bad("Imported orders cannot send messages"));
    }
    if !has_text(&email) && !has_text(&phone) {
        return Err(bad("This order has no email address or phone number"));
    }
    outbox(ctx, "order.link_sent", with_custom(json!({ "orderId": order.to_string() }), &input)).await?;
    note(ctx, order, "Order link sent to the customer.", &ctx.session.email).await?;
    let out = V::obj().set("sent", V::Bool(true)).build();
    record_change(ctx, "orders.sendOrderLink", &i, &out).await;
    Ok(out)
}

const RESEND_NOTE_PREFIX: &str = "Order confirmation resent";

/// `resendOrderConfirmation`: Err(message) is a refusal (a skip in the bulk run).
async fn resend_confirmation(ctx: &Ctx<'_>, order: Uuid, whatsapp: bool, custom: Option<&Value>) -> R<Result<Vec<&'static str>, Out>> {
    let at = now();
    let o = query_opt_c(
        ctx,
        r#"select "status", "imported_from", "email", "phone", "cart_id", "payment_method", "checkout_paid_at" from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?;
    let Some(o) = o else { return Ok(Err(bad("Order not found"))) };
    let (status, imported, email, phone): (String, Option<String>, Option<String>, Option<String>) = (o.get(0), o.get(1), o.get(2), o.get(3));
    let (cart, method, paid_at): (Option<Uuid>, Option<String>, Option<DateTime<Utc>>) = (o.get(4), o.get(5), o.get(6));
    // `confirmationResendBlock`.
    let block = if status == "draft" {
        Some("A draft is not an order yet: send its invoice")
    } else if status == "cancelled" {
        Some("This order is cancelled")
    } else if imported.is_some() {
        Some("Imported orders cannot send messages")
    } else if !has_text(&email) && !(whatsapp && has_digits(&phone)) {
        Some(if whatsapp { "This order has no email address or phone number" } else { "This order has no email address" })
    } else {
        None
    };
    if let Some(b) = block {
        return Ok(Err(bad(b)));
    }
    if !message_on(ctx, "order_placed").await? {
        return Ok(Err(bad("Order confirmation is switched off in Settings › Notifications")));
    }
    let cutoff = at - chrono::Duration::minutes(5);
    let last = query_opt_c(
        ctx,
        r#"select "created_at" from "order_note" where ("order_note"."order_id" = $1 and "order_note"."body" like $2 and "order_note"."created_at" > $3) order by "order_note"."created_at" desc limit 1"#,
        &[&order, &format!("{RESEND_NOTE_PREFIX} by %"), &cutoff],
    )
    .await?;
    if let Some(l) = last {
        let next = l.get::<_, DateTime<Utc>>(0) + chrono::Duration::minutes(5);
        return Ok(Err(too_soon("The confirmation for this order was resent less than 5 minutes ago".into(), json!({ "nextAt": iso(next) }))));
    }
    let mut templates = vec!["order_placed"];
    let mut payload = json!({ "orderId": order.to_string() });
    if let Some(c) = custom.filter(|c| !c.is_null()) {
        payload["custom"] = c.clone();
    }
    outbox(ctx, "order.placed_resent", payload).await?;
    // `paysOnlineAtCheckout`: a storefront checkout paid through a gateway.
    let m = method.as_deref().unwrap_or("manual");
    let online = cart.is_some() && imported.is_none() && m != "cod" && m != "manual";
    if paid_at.is_some() && !online {
        templates.push("payment_received");
        outbox(ctx, "order.paid_resent", json!({ "orderId": order.to_string() })).await?;
    }
    let staff = js_trim(&ctx.session.name).to_string();
    let who = if staff.is_empty() { ctx.session.email.clone() } else { staff };
    note_at(ctx, order, &format!("{RESEND_NOTE_PREFIX} by {who}"), &ctx.session.email, at).await?;
    Ok(Ok(templates))
}

/// `orders.resendConfirmation`.
pub async fn orders_resend_confirmation(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_resend_confirmation"), &i)?;
    let order = uid_at(&input, "id")?;
    let whatsapp = store_has_whatsapp(ctx).await?;
    let templates = resend_confirmation(ctx, order, whatsapp, input.get("custom")).await??;
    let out = V::obj().set("templates", V::A(templates.into_iter().map(V::from).collect())).build();
    record_change(ctx, "orders.resendConfirmation", &i, &out).await;
    Ok(out)
}

/// `orders.resendConfirmationMany`: each order as one resend; refusals are skips with the reason.
pub async fn orders_resend_confirmation_many(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_resend_many"), &i)?;
    let mut ids: Vec<String> = Vec::new();
    for v in input.get("ids").and_then(Value::as_array).ok_or_else(|| back("ids"))? {
        let s = v.as_str().ok_or_else(|| back("ids"))?.to_string();
        if !ids.contains(&s) {
            ids.push(s);
        }
    }
    let whatsapp = store_has_whatsapp(ctx).await?;
    let mut sent = 0i64;
    let mut skipped: Vec<V> = Vec::new();
    for raw in &ids {
        let id = uid(raw)?;
        match resend_confirmation(ctx, id, whatsapp, None).await? {
            Ok(_) => sent += 1,
            Err(Out::Err(e)) => skipped.push(V::obj().set("id", raw.as_str()).set("reason", e.message.clone()).build()),
            Err(other) => return Err(other),
        }
    }
    let out = V::obj().set("sent", sent).set("skipped", V::A(skipped)).build();
    record_change(ctx, "orders.resendConfirmationMany", &i, &out).await;
    Ok(out)
}

/// packages/money `formatMoney(paise, 'INR', { showZeroDecimals: true })`.
fn format_inr_decimals(paise: i64) -> String {
    let s = format_inr(paise);
    if paise % 100 == 0 {
        format!("{s}.00")
    } else {
        s
    }
}

/// `orders.requestBalance` (`requestBalance`): the pay link again; the first request's time kept.
pub async fn orders_request_balance(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_request_balance"), &i)?;
    let order = uid_at(&input, "orderId")?;
    super::kit_writes_orders4::not_imported(ctx, order).await?;
    let o = query_opt_c(
        ctx,
        r#"select "imported_from", "status", "balance_due_paise", "balance_paid_at", "checkout_paid_at", "balance_requested_at" from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?;
    let refuse = |reason: &str| bad(format!("Order {order} has no balance to pay: {reason}"));
    let Some(o) = o else { return Err(refuse("not found")) };
    if o.get::<_, Option<String>>(0).is_some() {
        return Err(refuse("imported order"));
    }
    let status: String = o.get(1);
    let paid_at: Option<DateTime<Utc>> = o.get(3);
    let owed = if status == "cancelled" || status == "draft" || paid_at.is_some() { 0 } else { i64::from(o.get::<_, Option<i32>>(2).unwrap_or(0)).max(0) };
    if owed <= 0 {
        return Err(refuse(if paid_at.is_some() {
            "already paid"
        } else if status == "cancelled" {
            "cancelled"
        } else {
            "none due"
        }));
    }
    if o.get::<_, Option<DateTime<Utc>>>(4).is_none() {
        return Err(refuse("deposit not paid yet"));
    }
    let first: Option<DateTime<Utc>> = o.get(5);
    let requested_at = first.unwrap_or_else(now);
    if first.is_none() {
        exec_c(ctx, r#"update "order" set "balance_requested_at" = $1 where "order"."id" = $2"#, &[&requested_at, &order]).await?;
    }
    outbox(ctx, "order.balance_requested", with_custom(json!({ "orderId": order.to_string() }), &input)).await?;
    let author = ctx.session.email.clone();
    let automatic = author.is_empty() || author == "system";
    let body = format!("{}: {} due.", if automatic { "Balance requested automatically" } else { "Balance requested" }, format_inr_decimals(owed));
    note(ctx, order, &body, &author).await?;
    let out = V::obj().set("firstRequest", V::Bool(first.is_none())).set("owedPaise", owed).set("requestedAt", V::Date(requested_at)).build();
    record_change(ctx, "orders.requestBalance", &i, &out).await;
    Ok(out)
}

const STILL_WAITING: &str = r#""order"."id" = $1 and "order"."status" = 'open' and "order"."checkout_paid_at" is null and "order"."payment_method" = 'manual' and "order"."imported_from" is null"#;

/// `orders.sendPaymentReminder` (`sendManualPaymentReminder`): at most once every 6 hours.
pub async fn orders_send_payment_reminder(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_payment_reminder"), &i)?;
    let order = uid_at(&input, "orderId")?;
    super::kit_writes_orders4::not_imported(ctx, order).await?;
    let whatsapp = store_has_whatsapp(ctx).await?;
    let at = now();
    let not_pending = || bad(format!("Order {order} is not waiting for a transfer"));
    // rust-api-ok: STILL_WAITING is a fixed fragment
    let contact = query_opt_c(ctx, &format!(r#"select "email", "phone" from "order" where ({STILL_WAITING})"#), &[&order]).await?.ok_or_else(not_pending)?;
    let (email, phone): (Option<String>, Option<String>) = (contact.get(0), contact.get(1));
    let chosen = s_at(&input, "channel").unwrap_or("both").to_string();
    let Some(channel) = reminder_channel_for(&chosen, &email, &phone, whatsapp) else {
        return Err(bad(match chosen.as_str() {
            "whatsapp" => "WhatsApp is not set up for this store, or the order has no phone number",
            "email" => "This order has no email address to send a reminder to",
            _ => "This order has no email address or phone number",
        }));
    };
    let cutoff = at - chrono::Duration::hours(6);
    let moved = query_opt_c(
        ctx,
        // rust-api-ok: STILL_WAITING is a fixed fragment
        &format!(r#"update "order" set "payment_reminder_sent_at" = $2 where ({STILL_WAITING} and ("order"."payment_reminder_sent_at" is null or "order"."payment_reminder_sent_at" <= $3)) returning "id""#),
        &[&order, &at, &cutoff],
    )
    .await?;
    if moved.is_none() {
        // rust-api-ok: STILL_WAITING is a fixed fragment
        let o = query_opt_c(ctx, &format!(r#"select "payment_reminder_sent_at" from "order" where ({STILL_WAITING})"#), &[&order]).await?.ok_or_else(not_pending)?;
        let last = o.get::<_, Option<DateTime<Utc>>>(0).unwrap_or(at);
        let next = last + chrono::Duration::hours(6);
        return Err(too_soon("A reminder for this order went out less than 6 hours ago".into(), json!({ "nextAt": iso(next) })));
    }
    let mut payload = with_custom(json!({ "orderId": order.to_string() }), &input);
    if let Some(r) = reminder_requires(channel) {
        payload["requires"] = json!(r);
    }
    outbox(ctx, "order.payment_reminder", payload).await?;
    let by = match channel {
        "email" => "by email",
        "whatsapp" => "on WhatsApp",
        _ => "by email and WhatsApp",
    };
    note(ctx, order, &format!("Payment reminder sent to the customer {by}."), &ctx.session.email).await?;
    let out = V::obj().set("sentAt", V::Date(at)).build();
    record_change(ctx, "orders.sendPaymentReminder", &i, &out).await;
    Ok(out)
}

/// `orders.notePaymentReminderChat` (`noteChatPaymentReminder`): only the timeline line.
pub async fn orders_note_payment_reminder_chat(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_note_reminder_chat"), &i)?;
    let order = uid_at(&input, "orderId")?;
    // rust-api-ok: STILL_WAITING is a fixed fragment
    let waiting = query_opt_c(ctx, &format!(r#"select "id" from "order" where ({STILL_WAITING})"#), &[&order]).await?.is_some();
    if waiting {
        note(ctx, order, "Payment reminder opened in WhatsApp to send from your own number.", &ctx.session.email).await?;
    }
    let out = V::obj().set("noted", V::Bool(waiting)).build();
    record_change(ctx, "orders.notePaymentReminderChat", &i, &out).await;
    Ok(out)
}

/// `orders.requestOnlinePayment` (`requestOnlinePayment`): an unpaid COD order asked to pay online.
pub async fn orders_request_online_payment(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_pay_online"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let at = now();
    let o = query_opt_c(
        ctx,
        r#"select "status", "imported_from", "checkout_paid_at", "payment_status", "payment_method", "fulfillment_status", "email", "phone", "shipping_address_id", "customer_id" from "order" where "order"."id" = $1 for update"#,
        &[&order],
    )
    .await?
    .ok_or_else(|| bad("Order not found"))?;
    let status: String = o.get(0);
    let (email, phone): (Option<String>, Option<String>) = (o.get(6), o.get(7));
    let why = if status == "draft" {
        Some("A draft has no order page yet: send its invoice")
    } else if o.get::<_, Option<String>>(1).is_some() {
        Some("Imported orders cannot send messages")
    } else if status == "cancelled" {
        Some("This order is cancelled")
    } else if status != "open" {
        Some("This order is closed")
    } else if o.get::<_, Option<DateTime<Utc>>>(2).is_some() || o.get::<_, String>(3) == "paid" {
        Some("This order is already paid")
    } else if o.get::<_, Option<String>>(4).as_deref() != Some("cod") {
        Some("Only cash on delivery orders can be asked to pay online")
    } else if o.get::<_, String>(5) != "unfulfilled" {
        Some("This order is already packed as cash on delivery")
    } else if !has_text(&email) && !has_text(&phone) {
        Some("This order has no email address or phone number")
    } else {
        None
    };
    if let Some(w) = why {
        return Err(bad(w));
    }
    let payments: Option<Value> = query_opt_c(ctx, r#"select "payments" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let online = super::payment_settings::enabled(payments.as_ref()).iter().any(|id| !["cod", "manual", "gift_card", "store_credit"].contains(&id.as_str()));
    if !online {
        return Err(bad("Turn on an online payment method in Settings › Payments first"));
    }
    exec_c(ctx, r#"update "order" set "pay_online_requested_at" = $1, "pay_online_reminded_at" = null where "order"."id" = $2"#, &[&at, &order]).await?;
    outbox(ctx, "order.pay_online_requested", with_custom(json!({ "orderId": order.to_string() }), &input)).await?;
    note(ctx, order, "Asked the customer to pay online instead of cash on delivery. Payment link sent.", &ctx.session.email).await?;
    // `customerNameOf`: the shipping name, else the customer's.
    let (ship, customer): (Option<Uuid>, Option<Uuid>) = (o.get(8), o.get(9));
    let mut name: Option<String> = None;
    if let Some(a) = ship {
        let n: Option<String> = query_opt_c(ctx, r#"select "name" from "address" where "address"."id" = $1"#, &[&a]).await?.and_then(|r| r.get(0));
        if let Some(n) = n.filter(|n| !js_trim(n).is_empty()) {
            name = Some(js_trim(&n).to_string());
        }
    }
    if name.is_none() {
        if let Some(c) = customer {
            let n: Option<String> = query_opt_c(ctx, r#"select "name" from "customer" where "customer"."id" = $1"#, &[&c]).await?.and_then(|r| r.get(0));
            name = n.map(|n| js_trim(&n).to_string()).filter(|n| !n.is_empty());
        }
    }
    let out = V::obj().set("requestedAt", V::Date(at)).set("customerName", name.map(V::S).unwrap_or(V::Null)).build();
    record_change(ctx, "orders.requestOnlinePayment", &i, &out).await;
    Ok(out)
}

// ---- Draft invoices and checkout pay links -------------------------------------------------------

/// `checkoutCountry(c) !== 'IN'` for a saved address: home when blank or IN; abroad hands back.
async fn draft_abroad_back(ctx: &Ctx<'_>, ship: Option<Uuid>) -> R<()> {
    let Some(a) = ship else { return Ok(()) };
    let country: Option<String> = query_opt_c(ctx, r#"select "country" from "address" where "address"."id" = $1"#, &[&a]).await?.and_then(|r| r.get(0));
    match country.as_deref().map(js_trim) {
        None | Some("IN") => Ok(()),
        _ => Err(back("draft going abroad (TS checks its market and catalog)")),
    }
}

/// Store credit staff applied to the draft: TS counts it against the customer's balance now.
async fn credit_back(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    let n = query_c(
        ctx,
        r#"select 1 from "payment" where ("payment"."order_id" = $1 and "payment"."provider" = 'store_credit' and "payment"."status" = 'created')"#,
        &[&order],
    )
    .await?;
    if !n.is_empty() {
        return Err(back("draft with store credit applied (TS caps it at the balance)"));
    }
    Ok(())
}

/// `recordInvoiceSent`: the draft list's "Invoice sent" mark.
async fn record_invoice_sent(ctx: &Ctx<'_>, order: Uuid, to: &str) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            r#"insert into "notification" ("id", "store_id", "order_id", "channel", "template", "to", "status") values ({NEW_ID_SQL}, $1, $2, 'invoice', 'draft_invoice', $3, 'sent') on conflict ("order_id", "channel", "template") do update set "status" = 'sent', "created_at" = $4"#
        ),
        &[&ctx.scope.member.store_id, &order, &to, &now()],
    )
    .await?;
    Ok(())
}

/// `orders.sendInvoice`: the draft's pay link by email.
pub async fn orders_send_invoice(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_send_invoice"), &i)?;
    let id = uid_at(&input, "id")?;
    let d = query_opt_c(ctx, r#"select "email", "shipping_address_id" from "order" where ("order"."id" = $1 and "order"."status" = 'draft')"#, &[&id])
        .await?
        .ok_or_else(|| not_found("Draft not found"))?;
    let email: Option<String> = d.get(0);
    let Some(email) = email.filter(|e| !e.is_empty()) else { return Err(bad("Add an email address first")) };
    draft_abroad_back(ctx, d.get(1)).await?;
    credit_back(ctx, id).await?;
    record_invoice_sent(ctx, id, &email).await?;
    outbox(ctx, "draft.invoice_sent", with_custom(json!({ "orderId": id.to_string() }), &input)).await?;
    let out = V::obj().set("sentTo", email).build();
    record_change(ctx, "orders.sendInvoice", &i, &out).await;
    Ok(out)
}

/// `orders.sendInvoices`: each selected draft with an email gets its pay link (ids as sent).
pub async fn orders_send_invoices(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_send_invoices"), &i)?;
    let (mut sent, mut skipped) = (0i64, 0i64);
    for v in input.get("ids").and_then(Value::as_array).ok_or_else(|| back("ids"))? {
        let id = uid(v.as_str().ok_or_else(|| back("ids"))?)?;
        // `draftEmail`.
        let d = query_opt_c(ctx, r#"select "email", "shipping_address_id" from "order" where ("order"."id" = $1 and "order"."status" = 'draft')"#, &[&id]).await?;
        let Some(d) = d else {
            skipped += 1;
            continue;
        };
        credit_back(ctx, id).await?;
        let email: Option<String> = d.get(0);
        let Some(email) = email.filter(|e| !e.is_empty()) else {
            skipped += 1;
            continue;
        };
        // `storeDraftSellable` at the saved shipping country.
        draft_abroad_back(ctx, d.get(1)).await?;
        record_invoice_sent(ctx, id, &email).await?;
        outbox(ctx, "draft.invoice_sent", json!({ "orderId": id.to_string() })).await?;
        sent += 1;
    }
    let out = V::obj().set("sent", sent).set("skipped", skipped).build();
    record_change(ctx, "orders.sendInvoices", &i, &out).await;
    Ok(out)
}

const PAY_LINK_PREFIX: &str = "Payment link sent";

fn pay_link_by(channel: &str) -> &'static str {
    match channel {
        "email" => "by email",
        "whatsapp" => "by WhatsApp",
        _ => "by email and WhatsApp",
    }
}

/// `orders.sendPaymentLink` (`sendCheckoutDraftPayLink`): once per channel every 10 minutes.
pub async fn orders_send_payment_link(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_send_pay_link"), &i)?;
    let id = uid_at(&input, "id")?;
    let whatsapp = store_has_whatsapp(ctx).await?;
    let at = now();
    let d = query_opt_c(ctx, r#"select "status", "draft_source", "draft_expired_at" is null, "email", "phone" from "order" where "order"."id" = $1 for update"#, &[&id]).await?;
    let open = d.as_ref().is_some_and(|d| d.get::<_, String>(0) == "draft" && d.get::<_, Option<String>>(1).as_deref() == Some("checkout") && d.get::<_, bool>(2));
    let Some(d) = d.filter(|_| open) else {
        return Err(not_found(&format!("Draft {id} is no longer an unpaid checkout: it was paid, converted or has expired")));
    };
    let (email, phone): (Option<String>, Option<String>) = (d.get(3), d.get(4));
    let chosen = s_at(&input, "channel").unwrap_or("both").to_string();
    let Some(channel) = reminder_channel_for(&chosen, &email, &phone, whatsapp) else {
        return Err(bad(match chosen.as_str() {
            "whatsapp" => "WhatsApp is not connected for this store, or the draft has no phone number",
            "email" => "This draft has no email address",
            _ => "This draft has no email address or phone number to send to",
        }));
    };
    let since = at - chrono::Duration::minutes(10);
    let recent = query_c(
        ctx,
        r#"select "body", "created_at" from "order_note" where ("order_note"."order_id" = $1 and "order_note"."body" like $2 and "order_note"."created_at" > $3)"#,
        &[&id, &format!("{PAY_LINK_PREFIX}%"), &since],
    )
    .await?;
    let channels: &[&str] = if channel == "both" { &["email", "whatsapp"] } else if channel == "email" { &["email"] } else { &["whatsapp"] };
    for c in channels {
        let mut last: Option<DateTime<Utc>> = None;
        for n in &recent {
            let body: String = n.get(0);
            let noted: &[&str] = if body.starts_with(&format!("{PAY_LINK_PREFIX} {}", pay_link_by("both"))) {
                &["email", "whatsapp"]
            } else if body.starts_with(&format!("{PAY_LINK_PREFIX} {}", pay_link_by("email"))) {
                &["email"]
            } else if body.starts_with(&format!("{PAY_LINK_PREFIX} {}", pay_link_by("whatsapp"))) {
                &["whatsapp"]
            } else {
                &[]
            };
            if noted.contains(c) {
                let t: DateTime<Utc> = n.get(1);
                if last.map_or(true, |l| t > l) {
                    last = Some(t);
                }
            }
        }
        if let Some(l) = last {
            let next = l + chrono::Duration::minutes(10);
            let words = if *c == "email" { "by email" } else { "on WhatsApp" };
            return Err(too_soon(format!("The payment link went out {words} less than 10 minutes ago"), json!({ "channel": c, "nextAt": iso(next) })));
        }
    }
    let mut payload = with_custom(json!({ "orderId": id.to_string() }), &input);
    if let Some(r) = reminder_requires(channel) {
        payload["requires"] = json!(r);
    }
    outbox(ctx, "draft.invoice_sent", payload).await?;
    let author = ctx.session.email.clone();
    let tail = if author.is_empty() { String::new() } else { format!(" by {author}") };
    let author_col = if author.is_empty() { "system".to_string() } else { author.clone() };
    note_at(ctx, id, &format!("{PAY_LINK_PREFIX} {}{tail}", pay_link_by(channel)), &author_col, at).await?;
    let out = V::obj().set("channel", channel).set("sentAt", V::Date(at)).build();
    record_change(ctx, "orders.sendPaymentLink", &i, &out).await;
    Ok(out)
}

// ---- Click to chat ---------------------------------------------------------------------------------

fn secret(ctx: &Ctx<'_>) -> R<String> {
    ctx.keys.current.clone().ok_or_else(|| Out::Fallback("no SETTINGS_SECRET".into()))
}

fn link_ref(number: i64) -> String {
    if number < 0 {
        format!("D{}", -number)
    } else {
        number.to_string()
    }
}

const DAY_MS: i64 = 86_400_000;

/// One order's chat details; None when it is gone.
async fn order_chat(ctx: &Ctx<'_>, order: Uuid, origin: &str, secret: &str) -> R<Option<Vec<(String, V)>>> {
    let Some(o) = query_opt_c(
        ctx,
        r#"select "status", "number", "phone", "shipping_address_id", "customer_id", "total_paise", "payment_status", "payment_method", "balance_due_paise", "balance_paid_at" is not null from "order" where "order"."id" = $1"#,
        &[&order],
    )
    .await?
    else {
        return Ok(None);
    };
    let status: String = o.get(0);
    let number = i64::from(o.get::<_, i32>(1));
    let (ship_name, ship_phone): (Option<String>, Option<String>) = match o.get::<_, Option<Uuid>>(3) {
        Some(a) => query_opt_c(ctx, r#"select "name", "phone" from "address" where "address"."id" = $1"#, &[&a]).await?.map(|r| (r.get(0), r.get(1))).unwrap_or((None, None)),
        None => (None, None),
    };
    let cu_name: Option<String> = match o.get::<_, Option<Uuid>>(4) {
        Some(c) => query_opt_c(ctx, r#"select "name" from "customer" where "customer"."id" = $1"#, &[&c]).await?.and_then(|r| r.get(0)),
        None => None,
    };
    let parcels = query_c(ctx, r#"select "waybill", "tracking_url" from "shipment" where "shipment"."order_id" = $1 limit 2"#, &[&order]).await?;
    if parcels.len() > 1 {
        return Err(back("whatsapp chat: several parcel rows (TS takes the first Postgres gives)"));
    }
    let (waybill, tracking): (Option<String>, Option<String>) = parcels.first().map(|p| (p.get(0), p.get(1))).unwrap_or((None, None));
    let base = origin.trim_end_matches('/');
    let oid = order.to_string();
    let mut links: Vec<(String, V)> = Vec::new();
    if status == "draft" {
        let t = super::drafts::sign_order_token("draft-invoice", &oid, secret, 30 * DAY_MS);
        links.push(("payment".into(), V::S(format!("{base}/checkout/invoice/{t}"))));
    } else {
        let t = super::drafts::sign_order_token("order-view", &oid, secret, 10 * 365 * DAY_MS);
        let order_link = format!("{base}/checkout/thank-you/{}?t={t}", link_ref(number));
        links.push(("order".into(), V::S(order_link.clone())));
        let owed = if status == "cancelled" || o.get::<_, bool>(9) { 0 } else { i64::from(o.get::<_, Option<i32>>(8).unwrap_or(0)).max(0) };
        let method = o.get::<_, Option<String>>(7).unwrap_or_default();
        if owed > 0 {
            let t = super::drafts::sign_order_token("balance", &oid, secret, 60 * DAY_MS);
            links.push(("payment".into(), V::S(format!("{base}/checkout/balance/{t}"))));
        } else if status == "open" && o.get::<_, String>(6) == "unpaid" && !["cod", "gift_card", "store_credit"].contains(&method.as_str()) {
            links.push(("payment".into(), V::S(order_link)));
        }
        if let Some(t) = tracking.filter(|t| !t.is_empty()) {
            links.push(("tracking".into(), V::S(t)));
        }
    }
    let or = |a: Option<String>, b: Option<String>| a.filter(|s| !s.is_empty()).or(b.filter(|s| !s.is_empty()));
    let phone = or(o.get(2), ship_phone);
    let name = or(cu_name, ship_name);
    Ok(Some(vec![
        ("phone".into(), phone.map(V::S).unwrap_or(V::Null)),
        ("customerName".into(), name.map(V::S).unwrap_or(V::Null)),
        ("orderNumber".into(), if status == "draft" { V::Null } else { V::I(number) }),
        ("totalLabel".into(), V::S(format_inr(i64::from(o.get::<_, i32>(5))))),
        ("waybill".into(), waybill.map(V::S).unwrap_or(V::Null)),
        ("links".into(), V::O(links)),
    ]))
}

fn field(fields: &[(String, V)], k: &str) -> V {
    fields.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone()).unwrap_or(V::Null)
}

/// `whatsappChatContext`; None when the order, checkout or customer is gone.
async fn whatsapp_chat(ctx: &Ctx<'_>, kind: &str, id: Uuid) -> R<Option<V>> {
    let secret = secret(ctx)?;
    let origin = super::drafts::storefront_origin(ctx).await?;
    let name: String = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .and_then(|r| r.get::<_, Option<String>>(0))
        .unwrap_or_default();
    if kind == "order" {
        let Some(mut chat) = order_chat(ctx, id, &origin, &secret).await? else { return Ok(None) };
        chat.push(("storeName".into(), V::S(name)));
        return Ok(Some(V::O(chat)));
    }
    if kind == "checkout" {
        let Some(c) = query_opt_c(ctx, r#"select "phone", "customer_name", "status" from "cart" where "cart"."id" = $1"#, &[&id]).await? else { return Ok(None) };
        let lines = query_c(ctx, r#"select "quantity", "unit_price_paise" from "cart_line" where "cart_line"."cart_id" = $1"#, &[&id]).await?;
        let subtotal: i64 = lines.iter().map(|l| i64::from(l.get::<_, i32>(0)) * i64::from(l.get::<_, i32>(1))).sum();
        let status: String = c.get(2);
        let links = if status == "converted" {
            V::O(vec![])
        } else {
            let t = super::drafts::sign_order_token("recovery", &id.to_string(), &secret, 7 * DAY_MS);
            V::obj().set("recovery", format!("{}/checkout/recover/{t}", origin.trim_end_matches('/'))).build()
        };
        let cname: Option<String> = c.get(1);
        return Ok(Some(
            V::obj()
                .set("phone", c.get::<_, Option<String>>(0).map(V::S).unwrap_or(V::Null))
                .set("storeName", name)
                .set("customerName", cname.filter(|s| !s.is_empty()).map(V::S).unwrap_or(V::Null))
                .set("orderNumber", V::Null)
                .set("totalLabel", if lines.is_empty() { V::Null } else { V::S(format_inr(subtotal)) })
                .set("waybill", V::Null)
                .set("links", links)
                .build(),
        ));
    }
    let Some(cu) = query_opt_c(ctx, r#"select "phone", "name" from "customer" where "customer"."id" = $1"#, &[&id]).await? else { return Ok(None) };
    let latest = query_c(
        ctx,
        r#"select "id", "placed_at" from "order" where ("order"."customer_id" = $1 and "order"."status" <> 'draft') order by "order"."placed_at" desc limit 2"#,
        &[&id],
    )
    .await?;
    if latest.len() == 2 && latest[0].get::<_, Option<DateTime<Utc>>>(1) == latest[1].get::<_, Option<DateTime<Utc>>>(1) {
        return Err(back("whatsapp chat: the customer's latest orders tie on placed_at"));
    }
    let chat = match latest.first() {
        Some(l) => order_chat(ctx, l.get(0), &origin, &secret).await?,
        None => None,
    };
    let phone = crate::crypto::decrypt_phone(cu.get(0), ctx.keys).map_err(|e| back(format!("customer phone: {e}")))?;
    let chat = chat.unwrap_or_default();
    let phone = match phone.filter(|p| !p.is_empty()) {
        Some(p) => V::S(p),
        None => field(&chat, "phone"),
    };
    let cname: Option<String> = cu.get(1);
    let cname = match cname.filter(|n| !n.is_empty()) {
        Some(n) => V::S(n),
        None => field(&chat, "customerName"),
    };
    let links = match field(&chat, "links") {
        V::Null => V::O(vec![]),
        l => l,
    };
    Ok(Some(
        V::obj()
            .set("phone", phone)
            .set("storeName", name)
            .set("customerName", cname)
            .set("orderNumber", field(&chat, "orderNumber"))
            .set("totalLabel", field(&chat, "totalLabel"))
            .set("waybill", field(&chat, "waybill"))
            .set("links", links)
            .build(),
    ))
}

/// `orders.whatsappChat`: an order (drafts too) or an abandoned checkout.
pub async fn orders_whatsapp_chat(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_whatsapp_chat"), &i)?;
    let id = uid_at(&input, "id")?;
    let kind = s_at(&input, "kind").unwrap_or("order").to_string();
    let out = whatsapp_chat(ctx, &kind, id).await?.ok_or_else(|| not_found("Not found"))?;
    record_change(ctx, "orders.whatsappChat", &i, &out).await;
    Ok(out)
}

/// `customers.whatsappChat`: the customer's phone with their latest order's links.
pub async fn customers_whatsapp_chat(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_wo_customer_whatsapp"), &i)?;
    let id = uid_at(&input, "id")?;
    let out = whatsapp_chat(ctx, "customer", id).await?.ok_or_else(|| not_found("Customer not found"))?;
    record_change(ctx, "customers.whatsappChat", &i, &out).await;
    Ok(out)
}

// ---- Reads TS logs as changes ---------------------------------------------------------------------

/// A read TS's activity log records as a change: answered as a write, with its activity row.
async fn logged(ctx: &Ctx<'_>, path: &str, i: In, out: R<V>) -> R<V> {
    let out = out?;
    record_change(ctx, path, &i, &out).await;
    Ok(out)
}

fn copy(i: &In) -> In {
    In::new(i.raw().clone())
}

/// `orders.sessions`.
pub async fn orders_sessions(ctx: &Ctx<'_>, i: In) -> R<V> {
    let r = super::kit_batch_b::order_sessions(ctx, copy(&i)).await;
    logged(ctx, "orders.sessions", i, r).await
}

/// `orders.sameBoxChoices`.
pub async fn orders_same_box_choices(ctx: &Ctx<'_>, i: In) -> R<V> {
    let r = super::kit_batch_b::same_box_choices(ctx, copy(&i)).await;
    logged(ctx, "orders.sameBoxChoices", i, r).await
}

/// `orders.replacementCandidates`.
pub async fn orders_replacement_candidates(ctx: &Ctx<'_>, i: In) -> R<V> {
    let r = super::kit_batch_b::replacement_candidates(ctx, copy(&i)).await;
    logged(ctx, "orders.replacementCandidates", i, r).await
}

/// `orders.checkoutDropOff`.
pub async fn orders_checkout_drop_off(ctx: &Ctx<'_>, i: In) -> R<V> {
    let r = super::kit_batch_b::order_checkout_drop_off(ctx, copy(&i)).await;
    logged(ctx, "orders.checkoutDropOff", i, r).await
}

/// `analytics.checkoutDropOff`: TS's activity log records the call (not in `NOT_A_CHANGE`).
pub async fn analytics_checkout_drop_off(ctx: &Ctx<'_>, i: In) -> R<V> {
    let r = super::kit_batch_b::analytics_checkout_drop_off(ctx, copy(&i)).await;
    logged(ctx, "analytics.checkoutDropOff", i, r).await
}

/// `customerPrivacy.request`.
pub async fn customer_privacy_request(ctx: &Ctx<'_>, i: In) -> R<V> {
    let r = super::kit_batch4::privacy_request(ctx, copy(&i)).await;
    logged(ctx, "customerPrivacy.request", i, r).await
}
