//! The UPI AutoPay webhook (`POST /api/billing/autopay-webhook`, next_routes group `autopay`, off
//! until listed in `API_RS_ROUTES`). TS: apps/admin/src/app/api/billing/autopay-webhook/route.ts
//! and core billing/autopay.ts (`handleAutopayWebhook`, `billCharge`), service.ts
//! (`createPlanBill`, `cancelMergedFeeOrders`), emails.ts (`sendPlanBillEmail('autopay_failed')`).
//!
//! - Razorpay's signature: HMAC-SHA256 of the body as `request.text()` reads it (UTF-8, bad bytes
//!   as U+FFFD, a leading BOM dropped), hex, compared in constant time after the length.
//! - No member is signed in: the call runs as a store-less system caller named
//!   `System (AutoPay)` (owner, 1 Jan 2027), set as `app.actor_name` on the store and on the sales
//!   store, and written on its Activity log rows (source `worker`), like TS's `AUTOPAY_ACTOR`.
//! - One transaction for the whole call (TS commits step by step), so a failure leaves nothing:
//!   the call hands back (501) and TS answers it from the start. A signed body that is not JSON
//!   hands back too (TS throws: a 500, so Razorpay delivers it again).
//! - Outside effects after the commit only: cancelling the subscription at Razorpay (platform
//!   keys, `RAZORPAY_BASE_URL` in tests) and the `autopay_failed` email through the platform
//!   account (the same `plan_bill` template, no store tag, like TS's `transport.channel(...)`).
//!
//! Not copied: `resolveBillingEnv`'s read of the sales store's storefront address (the webhook
//! never shows a link); a database error there is a 500 in TS and nothing here.
use super::billing3::{cancel_sales_order, own_actor, plan_bill_sale, set_store};
use super::*;
use crate::next_routes::{header, text};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::Response;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use subtle::ConstantTimeEq;

/// TS `AUTOPAY_ACTOR`.
pub const AUTOPAY_ACTOR: &str = "System (AutoPay)";
/// `${siteConfig.urls.admin}/settings/billing`.
const BILLING_PAGE: &str = "https://admin.koomerce.app/settings/billing";
const SHORT_MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

/// What the call does once its transaction has committed.
#[derive(Default)]
struct After {
    /// `cancelAtRazorpay(cfg, subId)`.
    cancel: Option<String>,
    /// `sendPlanBillEmail(db, storeId, { kind: 'autopay_failed', ... })`: (store name, email, what).
    email: Option<(String, String, String)>,
}

struct Keys {
    key_id: String,
    key_secret: String,
    webhook_secret: String,
}

/// The route: Ok(answer) or a hand-back.
pub async fn serve(st: &crate::AppState, headers: &HeaderMap, body: &[u8]) -> Response {
    // `autopayConfig(process.env)`.
    let get = |k: &str| std::env::var(k).ok().map(|v| crate::procs::input::js_trim(&v).to_string()).filter(|v| !v.is_empty());
    let (Some(key_id), Some(key_secret), Some(webhook_secret)) = (get("PLATFORM_RAZORPAY_KEY_ID"), get("PLATFORM_RAZORPAY_KEY_SECRET"), get("PLATFORM_RAZORPAY_WEBHOOK_SECRET")) else {
        return text(404, "AutoPay is off");
    };
    let keys = Keys { key_id, key_secret, webhook_secret };
    // `loadEnv(process.env)` and `resolveBillingEnv` run before the signature check in TS: an env
    // TS could refuse is handed back.
    let sales = match sales_store_env() {
        Ok(s) => s,
        Err(Out::Fallback(w)) => return crate::rpc::fallback(&w),
        Err(_) => return crate::rpc::fallback("PLATFORM_SALES_STORE_ID"),
    };
    let Some(secret) = st.keys.current.clone() else { return crate::rpc::fallback("no SETTINGS_SECRET") };
    if crate::procs::drafts::storefront_fallback().is_none() {
        return crate::rpc::fallback("STOREFRONT_URL is not a URL (loadEnv decides)");
    }
    let raw = request_text(body);
    let signature = header(headers, "x-razorpay-signature").unwrap_or_default();
    if !signature_ok(&raw, &signature, &keys.webhook_secret) {
        return text(401, "Bad signature");
    }
    let Ok(v) = serde_json::from_str::<Value>(&raw) else {
        return crate::rpc::fallback("signed body is not JSON (TS throws: 500, Razorpay retries)");
    };
    let env = BillingEnv { sales_store_id: sales, secret, sales_origin: None };
    let (result, after) = match run(st, headers, &v, &env).await {
        Ok(x) => x,
        Err(why) => return crate::rpc::fallback(&why),
    };
    if let Some(sub) = &after.cancel {
        let cfg = AutopayCfg { key_id: keys.key_id.clone(), key_secret: keys.key_secret.clone() };
        cancel_at_razorpay(&cfg, sub).await;
    }
    if let Some((name, email, what)) = &after.email {
        send_autopay_failed(name, email, what).await;
    }
    answer(result)
}

/// `Response.json({ ok: true, result })`.
fn answer(result: &str) -> Response {
    let mut r = Response::new(axum::body::Body::from(format!(r#"{{"ok":true,"result":"{result}"}}"#)));
    *r.status_mut() = StatusCode::OK;
    r.headers_mut().insert("content-type", HeaderValue::from_static("application/json"));
    r.headers_mut().insert("x-api-rs", HeaderValue::from_static("1"));
    r
}

/// `await request.text()`: UTF-8 with bad bytes as U+FFFD and a leading byte order mark dropped.
fn request_text(body: &[u8]) -> String {
    let s = String::from_utf8_lossy(body);
    s.strip_prefix('\u{feff}').unwrap_or(&s).to_string()
}

/// `verifyAutopaySignature(raw, signature, secret)`.
fn signature_ok(raw: &str, signature: &str, secret: &str) -> bool {
    let mut m = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes()).expect("hmac key");
    m.update(raw.as_bytes());
    let expected = to_hex(&m.finalize().into_bytes());
    expected.len() == signature.len() && bool::from(expected.as_bytes().ct_eq(signature.as_bytes()))
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// `body?.a?.b…` on parsed JSON: an object's own key; anything else (null, arrays, text) has none.
fn at<'a>(v: &'a Value, path: &[&str]) -> Option<&'a Value> {
    path.iter().try_fold(v, |cur, k| cur.as_object().and_then(|o| o.get(*k)))
}

/// TS `text(v)`: the string, or `''` for anything else.
fn text_of(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        _ => String::new(),
    }
}

/// `STATUS_FOR` (own keys only).
fn status_for(event: &str) -> Option<&'static str> {
    Some(match event {
        "subscription.activated" | "subscription.authenticated" | "subscription.resumed" => "active",
        "subscription.halted" | "subscription.paused" => "halted",
        "subscription.cancelled" | "subscription.completed" => "cancelled",
        _ => return None,
    })
}

fn status_words(status: &str) -> &'static str {
    match status {
        "active" => "turned on",
        "halted" => "stopped",
        _ => "turned off",
    }
}

struct Mandate {
    id: Uuid,
    plan: String,
    interval: String,
    status: String,
    last_payment_id: Option<String>,
}

/// The webhook's work in one transaction: Ok((result, what to do after the commit)) or Err(the
/// hand-back reason); nothing is committed on Err.
async fn run(st: &crate::AppState, headers: &HeaderMap, v: &Value, env: &BillingEnv) -> Result<(&'static str, After), String> {
    let event = text_of(at(v, &["event"]));
    let sub_id = text_of(at(v, &["payload", "subscription", "entity", "id"]));
    if sub_id.is_empty() || event.is_empty() {
        return Ok(("ignored", After::default()));
    }
    let mut client = st.pool.get().await.map_err(|e| format!("pool: {e}"))?;
    let tx = client.transaction().await.map_err(|e| format!("db: {e}"))?;
    let store: Option<Uuid> = tx.query_one("select autopay_store($1) as id", &[&sub_id]).await.map_err(|e| format!("db: {e}"))?.get(0);
    let Some(store) = store else { return Ok(("ignored", After::default())) };
    tx.query("select set_config('app.store_id', $1, true), set_config('app.actor_name', $2, true)", &[&store.to_string(), &AUTOPAY_ACTOR])
        .await
        .map_err(|e| format!("db: {e}"))?;
    let scope = crate::scope::Scope {
        member: crate::scope::Member { organization_id: String::new(), store_id: store, role: "system".into(), user_id: String::new() },
        role_slug: "system".into(),
        is_owner: false,
        permissions: vec![],
        needs_approval: vec![],
        token: None,
        via: None,
    };
    let session = crate::auth::Session { user_id: String::new(), email: String::new(), name: AUTOPAY_ACTOR.into(), active_organization_id: None, session_id: "system:autopay".into() };
    let ctx = Ctx { tx: &tx, scope: &scope, session: &session, headers, keys: &st.keys, redis: st.redis.as_ref() };
    let now = now_ms();
    let mut after = After::default();
    // Jobs queued by the steps are added once committed; after-rollback work is dropped, since
    // a failure here hands the whole call back to TS, which does it again.
    let ((out, jobs), _undo) = crate::procs::after_rollback::scope(crate::procs::run_with_after_commit(webhook(&ctx, &event, &sub_id, v, env, now, &mut after))).await;
    let result = match out {
        Ok(r) => r,
        Err(Out::Fallback(w)) => return Err(w),
        Err(Out::Err(e)) => return Err(format!("the webhook failed ({}): TS answers", e.message)),
        Err(_) => return Err("the webhook failed: TS answers".into()),
    };
    tx.commit().await.map_err(|e| format!("commit: {e}"))?;
    crate::procs::flush_after_commit(jobs).await;
    Ok((result, after))
}

/// `handleAutopayWebhook` after the signature check and the parse.
async fn webhook(ctx: &Ctx<'_>, event: &str, sub_id: &str, v: &Value, env: &BillingEnv, now: DateTime<Utc>, after: &mut After) -> R<&'static str> {
    let Some(m) = query_opt_c(ctx, r#"select "id", "plan", "interval", "status", "last_payment_id" from "autopay_mandate" where "autopay_mandate"."subscription_id" = $1"#, &[&sub_id]).await? else {
        return Ok("ignored");
    };
    let mandate = Mandate { id: m.get(0), plan: m.get(1), interval: m.get(2), status: m.get(3), last_payment_id: m.get(4) };
    if plan_def(&mandate.plan).is_none() || !matches!(mandate.interval.as_str(), "month" | "year") {
        return Err(back("a mandate with an unknown plan or interval"));
    }
    let status = status_for(event);
    // Turned off here: a late or out-of-order event never turns it back on; one that says it
    // runs again is cancelled at Razorpay.
    if let (Some(s), "cancelled") = (status, mandate.status.as_str()) {
        if s == "active" {
            after.cancel = Some(sub_id.to_string());
        }
        return Ok("ok");
    }
    if let Some(s) = status {
        let moved = query_opt_c(
            ctx,
            r#"update "autopay_mandate" set "status" = $1, "updated_at" = $2 where ("autopay_mandate"."id" = $3 and "autopay_mandate"."status" <> $1 and "autopay_mandate"."status" <> 'cancelled') returning "id""#,
            &[&s, &now, &mandate.id],
        )
        .await?
        .is_some();
        if moved {
            let changes = json!({ "before": { "status": mandate.status }, "after": { "status": s } });
            activity(ctx, now, "billing.autopay.status", "autopay_mandate", &mandate.id.to_string(), &format!("UPI AutoPay {}", status_words(s)), changes).await?;
        }
        if event == "subscription.halted" && moved {
            after.email = failed_email_to(ctx, &mandate).await?;
        }
        return Ok("ok");
    }
    if event != "subscription.charged" {
        return Ok("ignored");
    }
    let payment_id = text_of(at(v, &["payload", "payment", "entity", "id"]));
    if payment_id.is_empty() || mandate.last_payment_id.as_deref() == Some(payment_id.as_str()) {
        return Ok("ignored");
    }
    let Some(sales) = env.sales_store_id.clone() else { return Ok("ignored") };
    let claimed = query_opt_c(
        ctx,
        r#"update "autopay_mandate" set "last_payment_id" = $1, "updated_at" = $2 where ("autopay_mandate"."id" = $3 and ("autopay_mandate"."last_payment_id" is null or "autopay_mandate"."last_payment_id" <> $1)) returning "id""#,
        &[&payment_id, &now, &mandate.id],
    )
    .await?;
    if claimed.is_none() {
        return Ok("ignored");
    }
    let result = bill_charge(ctx, &sales, &mandate, &payment_id, env, now).await?;
    if result == "ok" && mandate.status == "cancelled" {
        after.cancel = Some(sub_id.to_string());
    }
    Ok(result)
}

struct Bill {
    id: Uuid,
    sales_order_id: Uuid,
    number: i32,
    amount: i32,
}

async fn bill_for(ctx: &Ctx<'_>, payment_id: &str) -> R<Option<Bill>> {
    Ok(query_opt_c(ctx, r#"select "id", "sales_order_id", "sales_order_number", "amount_paise" from "plan_payment" where "plan_payment"."autopay_payment_id" = $1"#, &[&payment_id])
        .await?
        .map(|r| Bill { id: r.get(0), sales_order_id: r.get(1), number: r.get(2), amount: r.get(3) }))
}

/// `billCharge`: the bill made for this payment (or a new one), its sales order's capture, then
/// the mandate's move with its Activity log row.
async fn bill_charge(ctx: &Ctx<'_>, sales: &str, mandate: &Mandate, payment_id: &str, env: &BillingEnv, now: DateTime<Utc>) -> R<&'static str> {
    let bill = match bill_for(ctx, payment_id).await? {
        Some(b) => {
            cancel_merged_fee_orders(ctx, sales, b.sales_order_id).await?;
            b
        }
        None => {
            // Paid with this payment by a bill made before migration 0333.
            set_store(ctx, sales, &own_actor(ctx)).await?;
            let paid = query_opt_c(ctx, r#"select "id" from "payment" where "payment"."provider_payment_id" = $1 limit $2"#, &[&payment_id, &1i64]).await;
            set_store(ctx, &sid(ctx).to_string(), &own_actor(ctx)).await?;
            if paid?.is_some() {
                return Ok("ignored");
            }
            let current = query_opt_c(ctx, r#"select "period_end", "trial_ends_at" from "store_plan" where "store_plan"."store_id" = $1"#, &[&sid(ctx)]).await?;
            let ends: Option<DateTime<Utc>> = current.and_then(|r| r.get::<_, Option<DateTime<Utc>>>(0).or(r.get(1)));
            let start = match ends {
                Some(e) if e > now => e,
                _ => now,
            };
            create_plan_bill(ctx, &mandate.plan, &mandate.interval, start, payment_id, env, now).await?;
            bill_for(ctx, payment_id).await?.ok_or_else(|| back("the AutoPay bill just made is missing"))?
        }
    };
    capture(ctx, sales, bill.sales_order_id, payment_id).await?;
    // Finished on an earlier try whose answer was lost.
    let done = query_opt_c(
        ctx,
        r#"select "id" from "store_activity" where ("store_activity"."store_id" = $1 and "store_activity"."action" = 'billing.autopay.charge' and "store_activity"."resource_id" = $2) limit $3"#,
        &[&sid(ctx), &bill.id.to_string(), &1i64],
    )
    .await?;
    if done.is_some() {
        return Ok("ignored");
    }
    if mandate.status != "cancelled" {
        exec_c(
            ctx,
            r#"update "autopay_mandate" set "status" = 'active', "updated_at" = $1 where ("autopay_mandate"."id" = $2 and "autopay_mandate"."status" <> 'cancelled')"#,
            &[&now, &mandate.id],
        )
        .await?;
    }
    let changes = json!({ "after": { "razorpayPaymentId": payment_id, "salesOrderNumber": bill.number, "amountPaise": bill.amount } });
    activity(ctx, now, "billing.autopay.charge", "plan_payment", &bill.id.to_string(), &format!("UPI AutoPay paid plan bill #{}", bill.number), changes).await?;
    Ok("ok")
}

/// `createPlanBill(db, storeId, { plan, interval, periodStart, autopayPaymentId, actorName }, env)`
/// for a full period: the sales order (billing3's `plan_bill_sale`), then the bill.
async fn create_plan_bill(ctx: &Ctx<'_>, plan: &str, interval: &str, start: DateTime<Utc>, payment_id: &str, env: &BillingEnv, now: DateTime<Utc>) -> R<()> {
    let row = match read_plan(ctx).await? {
        Some(r) => r,
        // No plan row: only `founding_offer_at` is read (none), like `loadFoundingState`.
        None => PlanRow {
            plan: plan.to_string(),
            interval: interval.to_string(),
            status: "trialing".into(),
            trial_ends_at: None,
            period_start: None,
            period_end: None,
            next_plan: None,
            fair_use_notice_month: None,
            unlimited: false,
            founding_offer_at: None,
            existed: true,
        },
    };
    let c = Charge {
        period_start: start,
        period_end: add_interval(start, interval),
        prorated: false,
        new_plan: 0,
        new_plan_days: None,
        credit: 0,
        credit_days: 0,
        credit_plan: None,
        net: 0,
        gst: 0,
        plan_total: 0,
        fees: 0,
        renewal: 0,
    };
    let mut works = Vec::new();
    let placed = plan_bill_sale(ctx, plan, interval, env, now, &row, &c, &mut works).await?;
    exec_c(ctx, r#"update "plan_payment" set "status" = 'cancelled' where ("plan_payment"."store_id" = $1 and "plan_payment"."status" = 'due')"#, &[&sid(ctx)]).await?;
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "plan_payment" ("id", "store_id", "plan", "interval", "sales_order_id", "sales_order_number", "amount_paise", "period_start", "period_end", "status", "prorated", "credit_paise", "founding_offer", "autopay_payment_id") values ({}, $1, $2, $3, $4, $5, $6, $7, $8, 'due', false, 0, $9, $10)"#,
            super::super::writes::NEW_ID_SQL
        ),
        &[&sid(ctx), &plan, &interval, &placed.sale.id, &placed.sale.number, &placed.sale.total, &c.period_start, &c.period_end, &placed.founding, &payment_id],
    )
    .await?;
    let owed_ids: Vec<Uuid> = placed.owed.iter().map(|f| f.id).collect();
    if placed.with_fees {
        exec_c(ctx, r#"update "usage_bill" set "merged_into_sales_order_id" = $1 where "usage_bill"."id" = any($2)"#, &[&placed.sale.id, &owed_ids]).await?;
        let sales = env.sales_store_id.clone().ok_or_else(|| back("no sales store"))?;
        for f in &placed.owed {
            if let Some(o) = f.order {
                cancel_sales_order(ctx, &sales, o).await?;
            }
        }
    }
    Ok(())
}

/// `cancelMergedFeeOrders(db, env, storeId, salesOrderId, AUTOPAY_ACTOR)`.
async fn cancel_merged_fee_orders(ctx: &Ctx<'_>, sales: &str, sales_order: Uuid) -> R<()> {
    let orders: Vec<Option<Uuid>> = query_c(
        ctx,
        r#"select "sales_order_id" from "usage_bill" where ("usage_bill"."store_id" = $1 and "usage_bill"."merged_into_sales_order_id" = $2 and "usage_bill"."status" = 'merged') order by "usage_bill"."created_at", "usage_bill"."id""#,
        &[&sid(ctx), &sales_order],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    for o in orders.into_iter().flatten() {
        cancel_sales_order(ctx, sales, o).await?;
    }
    Ok(())
}

/// The sales order's newest attempt captured with the Razorpay payment (`applyPaymentStatus`).
async fn capture(ctx: &Ctx<'_>, sales: &str, order: Uuid, payment_id: &str) -> R<()> {
    let sales_id = Uuid::parse_str(sales).map_err(|_| back("sales store id"))?;
    let mut scope = ctx.scope.clone();
    scope.member.store_id = sales_id;
    let sctx = Ctx { tx: ctx.tx, scope: &scope, session: ctx.session, headers: ctx.headers, keys: ctx.keys, redis: ctx.redis };
    set_store(ctx, sales, &own_actor(ctx)).await?;
    let res = async {
        let attempt = query_opt_c(
            &sctx,
            r#"select "id" from "payment" where "payment"."order_id" = $1 order by "payment"."created_at" desc, "payment"."attempt" desc limit $2"#,
            &[&order, &1i64],
        )
        .await?;
        if let Some(a) = attempt {
            crate::procs::kit_writes_money2::apply_payment_status(&sctx, a.get(0), "captured", Some(payment_id)).await?;
        }
        Ok(())
    }
    .await;
    set_store(ctx, &sid(ctx).to_string(), &own_actor(ctx)).await?;
    res
}

/// `autopayActivity(tx, storeId, at, row)`: `recordStoreActivity` as the system actor.
async fn activity(ctx: &Ctx<'_>, at: DateTime<Utc>, action: &str, resource_type: &str, resource_id: &str, summary: &str, changes: Value) -> R<()> {
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "store_activity" ("id", "store_id", "actor_user_id", "actor_name", "actor_email", "source", "action", "area", "resource_type", "resource_id", "summary", "changes", "ip", "user_agent", "created_at") values ({}, $1, null, $2, null, 'worker', $3, 'billing', $4, $5, $6, $7, null, null, $8)"#,
            super::super::writes::NEW_ID_SQL
        ),
        &[&sid(ctx), &AUTOPAY_ACTOR, &action, &resource_type, &resource_id, &summary, &changes, &at],
    )
    .await?;
    Ok(())
}

/// Who `sendPlanBillEmail` writes to: the store's name and contact email, when it has an `@`.
async fn failed_email_to(ctx: &Ctx<'_>, mandate: &Mandate) -> R<Option<(String, String, String)>> {
    let row = query_opt_c(ctx, r#"select "name", "contact_email" from "store" where "store"."id" = $1"#, &[&sid(ctx)]).await?;
    let Some(row) = row else { return Ok(None) };
    let (name, email): (String, Option<String>) = (row.get(0), row.get(1));
    let Some(email) = email.filter(|e| e.contains('@')) else { return Ok(None) };
    let what = format!("{} plan ({})", plan_name(&mandate.plan), if mandate.interval == "year" { "yearly" } else { "monthly" });
    Ok(Some((name, email, what)))
}

/// `formatInZone(d, { day: 'numeric', month: 'short', year: 'numeric' })` (en-IN, Asia/Kolkata).
fn day_label(at: DateTime<Utc>) -> String {
    let d = (at + Duration::milliseconds(IST_MS)).date_naive();
    format!("{} {} {}", d.day(), SHORT_MONTHS[d.month0() as usize], d.year())
}

/// The `plan_bill` data `sendPlanBillEmail` renders for `autopay_failed`.
fn failed_email_data(store_name: &str, what: &str, now: DateTime<Utc>, platform_name: &str) -> Value {
    json!({
        "storeName": store_name,
        "customerName": "",
        "totalLabel": "",
        "lines": [],
        "paymentMethodLabel": "",
        "actionUrl": BILLING_PAGE,
        "planBill": {
            "kind": "autopay_failed",
            "what": what,
            "amountLabel": crate::procs::kit_writes_money::format_inr(0),
            "dueLabel": day_label(now),
            "platformName": platform_name,
        },
    })
}

/// `sendPlanBillEmail` never throws: a missing account (`dev`), a render or a refusal only skips it.
async fn send_autopay_failed(store_name: &str, to: &str, what: &str) {
    use crate::mail::channels as ch;
    let p = match ch::platform_from_env() {
        Ok(Some(p)) => p,
        Ok(None) => return,
        Err(why) => {
            eprintln!("[autopay] autopay_failed email not sent: {why}");
            return;
        }
    };
    let data = failed_email_data(store_name, what, now_ms(), &p.from_name);
    let Some(body) = crate::mail::render_email("plan_bill", &data) else {
        eprintln!("[autopay] autopay_failed email not sent: the plan_bill template did not render");
        return;
    };
    // `transport.channel({ fromEmail, fromName, replyTo: undefined, using: 'platform' })`: no
    // store id, so SES gets no `store-id` tag.
    let chosen = ch::Chosen { from_name: p.from_name.clone(), from_email: p.from_email.clone(), reply_to: None, own: false };
    let mut channel = ch::platform_channel(&p, &chosen, "");
    for t in std::iter::once(&mut channel.primary).chain(channel.fallback.as_mut().map(|f| &mut f.1)) {
        if let ch::Transport::Ses { tags, .. } = t {
            tags.clear();
        }
    }
    let body = ch::Body { subject: body.subject, text: body.text, html: body.html };
    if let ch::Sent::Err { error, .. } = ch::send_email(&ch::Endpoints::from_env(), &channel, to, &body, ch::Kind::Template("plan_bill")).await {
        eprintln!("[autopay] autopay_failed email refused: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sign(secret: &str, raw: &str) -> String {
        let mut m = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes()).unwrap();
        m.update(raw.as_bytes());
        to_hex(&m.finalize().into_bytes())
    }

    #[test]
    fn signatures_like_node() {
        // createHmac('sha256', 'whsec_test_dummy').update('{"event":"x"}').digest('hex'), by Bun.
        assert_eq!(sign("whsec_test_dummy", r#"{"event":"x"}"#), "e05b220bf2dc923801b1f2f905c7604cb06571271642e5e0d34820fbac4710ea");
        let raw = r#"{"event":"subscription.activated"}"#;
        let good = sign("s", raw);
        assert!(signature_ok(raw, &good, "s"));
        for bad in ["", "deadbeef", &good.to_uppercase(), &format!("{good} "), &sign("t", raw)] {
            assert!(!signature_ok(raw, bad, "s"), "{bad}");
        }
    }

    #[test]
    fn body_read_like_request_text() {
        assert_eq!(request_text(b"\xef\xbb\xbf{}"), "{}");
        assert_eq!(request_text(b"{\"a\":\"\xff\"}"), "{\"a\":\"\u{fffd}\"}");
        assert_eq!(request_text(b"{}\xef\xbb\xbf"), "{}\u{feff}");
    }

    #[test]
    fn shapes_read_like_optional_chaining() {
        let v: Value = serde_json::from_str(r#"{"event":7,"payload":{"subscription":{"entity":{"id":"sub_1"}},"payment":null}}"#).unwrap();
        assert_eq!(text_of(at(&v, &["event"])), "");
        assert_eq!(text_of(at(&v, &["payload", "subscription", "entity", "id"])), "sub_1");
        assert_eq!(text_of(at(&v, &["payload", "payment", "entity", "id"])), "");
        for s in ["null", "5", "\"x\"", "[]"] {
            let v: Value = serde_json::from_str(s).unwrap();
            assert_eq!(text_of(at(&v, &["payload", "subscription", "entity", "id"])), "");
        }
        assert_eq!(status_for("constructor"), None);
        assert_eq!(status_for("__proto__"), None);
        assert_eq!(status_for("subscription.paused"), Some("halted"));
    }

    #[test]
    fn email_labels_like_intl() {
        let at = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc);
        assert_eq!(day_label(at("2027-01-01T05:00:00Z")), "1 Jan 2027");
        assert_eq!(day_label(at("2026-09-04T19:00:00Z")), "5 Sept 2026");
        let d = failed_email_data("Asha", "Starter plan (monthly)", at("2027-01-01T05:00:00Z"), "Koomerce");
        assert_eq!(d["planBill"]["amountLabel"], "₹0");
        let body = crate::mail::render_email("plan_bill", &d).expect("renders");
        assert_eq!(body.subject, "UPI AutoPay could not pay for Asha");
    }
}
