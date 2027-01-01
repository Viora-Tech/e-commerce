//! Billing round 3 (26 Dec, unswept): placing a sales order on the platform sales store.
//! TS: core billing/service.ts (`placeSalesOrder`, `createPlanBill`, `releaseMergedFees`,
//! `salesOrderPaid`), plan-change.ts (`choosePlan`, `quoteNote`), app-service.ts (`buyApp`,
//! `createAppBill`), credits-service.ts (`buyAiCredits`), founding-offer.ts (`foundingNote`,
//! `foundingDiscountPaise`, `withPlanGst`) and the router's `NOT_READY` answers.
//!
//! - `billing.choose` billing now (with or without a sales store), `billing.buyApp` (a priced app
//!   whose plan row is new included) and `billing.buyCredits` with a sales store.
//! - The sales order: `createDraft` (kit_writes_orders8), the buyer's GSTIN, `convertDraft`
//!   (kit_writes_money22 `place_draft_core`: no router `order.placed`, no activity row) and
//!   `createPaymentAttempt`, all run with `app.store_id` switched to the sales store (and no actor
//!   name, as TS's `withStore(db, salesStoreId)`), inside a savepoint so a refusal leaves nothing,
//!   as TS's own transaction rolls back. Old fee orders are cancelled there with money16's
//!   `cancel_order` (`notifyCustomer: false`).
//! - Nothing here calls outside: `createPaymentAttempt` only writes the `created` row (the gateway
//!   is asked later, from checkout), so a hand-back is safe at any point and no step is sealed.
//!
//! Transactions. TS commits each step on its own (`withStore` per step). api-rs runs the call in
//! one transaction, so the steps TS would already have committed when a later step fails are
//! queued as after-rollback work (procs/after_rollback.rs) and replayed, in order, only when the
//! call answers an error: the new plan row (`ensureStorePlan`), the fee claim with
//! `releaseMergedFees` (#1962, copied on purpose), fees already paid on their own link, and the
//! fees put back after a failed sales order. They are queued only for a failure before the sales
//! order is placed (412s and engine refusals, which TS answers as 500). A failure after it (a
//! database error writing the plan bill, or cancelling an old fee order) rolls the whole call back
//! here. TS cancels a placed sales order whose bill cannot be saved (since 1 Jan 2027), but keeps
//! the bill when cancelling an old fee order fails: the store is left as it was rather than
//! half-billed.
use super::*;
use crate::procs::after_rollback::{after_rollback, Arg, Stmt, Work};
use crate::procs::writes::NEW_ID_SQL;

const NO_PLAN_PRODUCT: &str = "This plan is not on sale yet. Please contact us to change plans.";
const NO_GATEWAY: &str = "Payments for plans are not set up yet. Please contact us.";
const FOUNDING_LABEL: &str = "Founding offer";
const AI_CREDITS: i64 = 1_000;
const AI_CREDIT_SKU: &str = "ai-credits-1000";

/// `BillingNotReady['reason']`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum NotReady {
    NoSalesStore,
    NoPlanProduct,
    NoGateway,
}

/// The router's `NOT_READY[err.reason]` (412).
fn not_ready(r: NotReady) -> Out {
    let msg = match r {
        NotReady::NoSalesStore => NO_SALES_STORE,
        NotReady::NoPlanProduct => NO_PLAN_PRODUCT,
        NotReady::NoGateway => NO_GATEWAY,
    };
    err("PRECONDITION_FAILED", 412, msg)
}

/// An unexpected error thrown inside billing: oRPC's plain 500.
fn internal() -> Out {
    err("INTERNAL_SERVER_ERROR", 500, "Internal server error")
}

fn db_err(e: tokio_postgres::Error) -> Out {
    err("INTERNAL_SERVER_ERROR", 500, format!("{e}"))
}

fn stmt(sql: &str, args: Vec<Arg>) -> Stmt {
    Stmt { sql: sql.to_string(), args }
}

fn ts_text(at: DateTime<Utc>) -> String {
    at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// The call's own actor name, as main.rs sets it.
pub(super) fn own_actor(ctx: &Ctx<'_>) -> String {
    let n = ctx.session.name.trim();
    if n.is_empty() {
        ctx.session.email.clone()
    } else {
        n.to_string()
    }
}

/// `app.actor_name` on the sales store: none for a member's call (TS `withStore(db, salesStoreId)`),
/// the system actor for the AutoPay webhook (autopay_hook.rs; TS passes `actorName` down).
pub(super) fn sales_actor(ctx: &Ctx<'_>) -> String {
    if ctx.session.session_id.starts_with("system:") {
        own_actor(ctx)
    } else {
        String::new()
    }
}

pub(super) async fn set_store(ctx: &Ctx<'_>, store: &str, actor: &str) -> R<()> {
    ctx.tx
        .query("select set_config('app.store_id', $1, true), set_config('app.actor_name', $2, true)", &[&store, &actor])
        .await
        .map(|_| ())
        .map_err(db_err)
}

/// `ensureStorePlan`'s insert, as after-rollback work (TS commits it before anything can fail).
fn plan_row_work(ctx: &Ctx<'_>, now: DateTime<Utc>) -> Work {
    let trial = now + Duration::milliseconds(TRIAL_DAYS * DAY_MS);
    vec![stmt(
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "store_plan" ("id", "store_id", "plan", "interval", "status", "trial_ends_at") values ({NEW_ID_SQL}, $1, 'growth', 'month', 'trialing', $2::text::timestamptz) on conflict ("store_id") do nothing"#
        ),
        vec![Arg::Uuid(sid(ctx)), Arg::Text(ts_text(trial))],
    )]
}

fn queue(works: Vec<Work>) {
    for w in works {
        after_rollback(w);
    }
}

// ---- placeSalesOrder -----------------------------------------------------------------------------

/// One line of a sales order: the variant with `sku`, once; `unit` sets a computed amount.
struct SaleLine {
    sku: String,
    unit: Option<i64>,
}

pub(super) struct Sale {
    pub(super) id: Uuid,
    pub(super) number: i32,
    pub(super) total: i32,
}

/// `placeSalesOrder(db, env, storeId, { lines, note, discount })`: Ok(Err(reason)) for
/// `BillingNotReady`; an engine refusal is TS's thrown error, a 500.
async fn place_sales_order(ctx: &Ctx<'_>, env: &BillingEnv, lines: &[SaleLine], note: &(dyn Fn(&str) -> String + Sync), discount: Option<i64>) -> R<Result<Sale, NotReady>> {
    let Some(sales) = env.sales_store_id.clone() else { return Ok(Err(NotReady::NoSalesStore)) };
    let sales_id = Uuid::parse_str(&sales).map_err(|_| back("sales store id"))?;
    // The buying store's name, email and GSTIN, read as itself.
    let buyer = query_opt_c(ctx, r#"select "name", "contact_email", "gstin" from "store" where "store"."id" = $1"#, &[&sid(ctx)]).await?;
    let (name, email, gstin): (Option<String>, Option<String>, Option<String>) = match &buyer {
        Some(r) => (r.get(0), r.get(1), r.get(2)),
        None => (None, None, None),
    };
    // A GST-registered store gets a B2B invoice it can claim input credit on.
    let gst = gstin.as_deref().filter(|g| !g.is_empty()).and_then(|g| super::super::edits::validate_gstin(g).ok());
    let buyer_name = name.clone().unwrap_or_else(|| sid(ctx).to_string());
    let note = note(&buyer_name);

    let mut scope = ctx.scope.clone();
    scope.member.store_id = sales_id;
    let sctx = Ctx { tx: ctx.tx, scope: &scope, session: ctx.session, headers: ctx.headers, keys: ctx.keys, redis: ctx.redis };
    ctx.tx.batch_execute("savepoint billing_sale").await.map_err(db_err)?;
    let res = match set_store(ctx, &sales, &sales_actor(ctx)).await {
        Ok(()) => sale_steps(&sctx, sales_id, lines, &note, discount, email, name, gst).await,
        Err(e) => Err(e),
    };
    let end = if matches!(res, Ok(Ok(_))) { "release savepoint billing_sale" } else { "rollback to savepoint billing_sale; release savepoint billing_sale" };
    ctx.tx.batch_execute(end).await.map_err(db_err)?;
    set_store(ctx, &sid(ctx).to_string(), &own_actor(ctx)).await?;
    match res {
        Ok(x) => Ok(x),
        Err(Out::Err(_)) => Err(internal()),
        Err(other) => Err(other),
    }
}

/// The steps TS runs in `withStore(db, salesStoreId, …)`, with `app.store_id` already switched.
#[allow(clippy::too_many_arguments)]
async fn sale_steps(
    sctx: &Ctx<'_>,
    sales: Uuid,
    lines: &[SaleLine],
    note: &str,
    discount: Option<i64>,
    email: Option<String>,
    name: Option<String>,
    gst: Option<String>,
) -> R<Result<Sale, NotReady>> {
    let mut want = Vec::new();
    for l in lines {
        // `variantBySku`: the first active product's variant with that SKU.
        let v = query_opt_c(
            sctx,
            r#"select "variant"."id" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("variant"."sku" = $1 and "product"."status" = 'active') limit $2"#,
            &[&l.sku, &1i64],
        )
        .await?;
        let Some(v) = v else { return Ok(Err(NotReady::NoPlanProduct)) };
        let mut line = json!({ "variantId": v.get::<_, Uuid>(0).to_string(), "quantity": 1 });
        if let Some(u) = l.unit {
            line["unitPricePaise"] = json!(u);
        }
        want.push(line);
    }
    // `salesGateway`: the sales store's first enabled gateway.
    let payments: Option<Value> = query_opt_c(sctx, r#"select "payments" from "store" where "store"."id" = $1"#, &[&sales]).await?.and_then(|r| r.get(0));
    let enabled = super::super::payment_settings::enabled(payments.as_ref());
    let Some(gateway) = enabled.into_iter().find(|id| id == "razorpay" || id == "cashfree") else {
        return Ok(Err(NotReady::NoGateway));
    };
    let mut d = json!({
        "email": email,
        "lines": want,
        "discountPaise": discount.unwrap_or(0),
        "shippingPaise": 0,
        "note": note,
    });
    if discount.is_some() {
        d["discountLabel"] = json!(FOUNDING_LABEL);
    }
    let draft = super::super::kit_writes_orders8::draft_of(&d)?;
    let (id, _) = super::super::kit_writes_orders8::create_draft(sctx, &draft).await?;
    if let Some(g) = gst {
        exec_c(sctx, r#"update "order" set "buyer_gstin" = $1, "buyer_business_name" = $2 where "order"."id" = $3"#, &[&g, &name, &id]).await?;
    }
    // `convertDraft(ctx, id, { paymentMethod: gateway, requireShippingAddress: false })`: the
    // draft is ours, a staff draft with lines, so its refusals cannot apply.
    query_opt_c(sctx, r#"select "id" from "order" where "order"."id" = $1 for update"#, &[&id]).await?;
    super::super::kit_writes_money22::place_draft_core(sctx, &json!({ "paymentMethod": gateway }), id, false).await?;
    let o = query_opt_c(sctx, r#"select "id", "number", "total_paise" from "order" where "order"."id" = $1"#, &[&id]).await?.ok_or_else(internal)?;
    let sale = Sale { id: o.get(0), number: o.get(1), total: o.get(2) };
    create_attempt(sctx, sale.id, &gateway, sale.total).await?;
    Ok(Ok(sale))
}

/// `createPaymentAttempt(ctx, { orderId, provider, amountPaise })` (purpose `order`): the next
/// attempt after the order's newest non-split-tender payment. A copy of kit_writes_money2's
/// private `create_attempt`.
async fn create_attempt(ctx: &Ctx<'_>, order: Uuid, provider: &str, amount: i32) -> R<()> {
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
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "payment" ("id", "store_id", "order_id", "provider", "provider_ref", "status", "amount_paise", "attempt", "idempotency_key", "purpose", "multi_capture") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'created', $5, $6, $7, 'order', false)"#),
        &[&ctx.scope.member.store_id, &order, &provider, &format!("attempt_{key}"), &amount, &attempt, &key],
    )
    .await?;
    Ok(())
}

/// `salesOrderPaid(db, env, orderId)`: read as the sales store.
async fn sales_order_paid(ctx: &Ctx<'_>, env: &BillingEnv, order: Uuid) -> R<bool> {
    let Some(sales) = env.sales_store_id.clone() else { return Ok(false) };
    set_store(ctx, &sales, "").await?;
    let r = query_opt_c(ctx, r#"select "payment_status" from "order" where "order"."id" = $1"#, &[&order]).await;
    set_store(ctx, &sid(ctx).to_string(), &own_actor(ctx)).await?;
    Ok(r?.is_some_and(|row| row.get::<_, String>(0) == "paid"))
}

/// `cancelOrder({ storeId: salesStoreId, tx }, orderId, { notifyCustomer: false })`.
pub(super) async fn cancel_sales_order(ctx: &Ctx<'_>, sales: &str, order: Uuid) -> R<()> {
    let sales_id = Uuid::parse_str(sales).map_err(|_| back("sales store id"))?;
    let mut scope = ctx.scope.clone();
    scope.member.store_id = sales_id;
    let sctx = Ctx { tx: ctx.tx, scope: &scope, session: ctx.session, headers: ctx.headers, keys: ctx.keys, redis: ctx.redis };
    set_store(ctx, sales, &sales_actor(ctx)).await?;
    let res = async {
        super::super::kit_writes_money16::ensure_parcels(&sctx, order).await?;
        let st: Option<String> = query_opt_c(&sctx, r#"select "status" from "order" where "order"."id" = $1"#, &[&order]).await?.map(|r| r.get(0));
        match st.as_deref() {
            // TS returns the row as it is (or null): nothing to cancel.
            None | Some("cancelled") => Ok(()),
            // `OrderStatusLocked`: thrown, a 500.
            Some("draft") => Err(internal()),
            Some(_) => super::super::kit_writes_money16::cancel_order(&sctx, order, true, false, &None).await,
        }
    }
    .await;
    set_store(ctx, &sid(ctx).to_string(), &own_actor(ctx)).await?;
    res
}

// ---- billing.choose: billed now ------------------------------------------------------------------

/// `quoteNote(q, start, end)`.
fn quote_note(plan: &str, c: &Charge) -> String {
    let span = format!("{} to {}", c.period_start.format("%Y-%m-%d"), c.period_end.format("%Y-%m-%d"));
    let mut parts = vec![format!("{} {span} ₹{}", plan_name(plan), rupees(c.new_plan))];
    if let Some(cp) = &c.credit_plan {
        parts.push(format!("less {} days not used ₹{}", plan_name(cp), rupees(c.credit)));
    }
    parts.push(format!("GST ₹{}", rupees(c.gst)));
    parts.join(", ")
}

/// `foundingNote(state)`.
fn founding_note(f: (bool, i64)) -> String {
    format!("{FOUNDING_LABEL}: Growth at ₹{} a month, month {} of {FOUNDING_MONTHS}", FOUNDING_PRICE / 100, FOUNDING_MONTHS.min(f.1 + 1))
}

/// `withPlanGst(paise)`.
fn with_plan_gst(p: i64) -> i64 {
    p + gst_on(p)
}

pub(super) struct Fee {
    pub(super) id: Uuid,
    pub(super) total: i64,
    pub(super) order: Option<Uuid>,
}

/// What the first phase (up to the placed sales order) leaves for the second.
pub(super) struct Placed {
    pub(super) sale: Sale,
    pub(super) with_fees: bool,
    pub(super) owed: Vec<Fee>,
    pub(super) founding: bool,
}

/// `createPlanBill` for `choosePlan`'s charge quote (`load_quote` already ran `ensureStorePlan`).
#[allow(clippy::too_many_arguments)]
pub(super) async fn choose_charge(ctx: &Ctx<'_>, i: &In, plan: &str, interval: &str, env: &BillingEnv, now: DateTime<Utc>, row: &PlanRow, c: &Charge) -> R<V> {
    let mut works: Vec<Work> = Vec::new();
    if !row.existed {
        works.push(plan_row_work(ctx, now));
    }
    let placed = match plan_bill_sale(ctx, plan, interval, env, now, row, c, &mut works).await {
        Ok(p) => p,
        Err(e) => {
            if matches!(e, Out::Err(_)) {
                queue(works);
            }
            return Err(e);
        }
    };
    // The bill, in the store's own transaction (TS's last `withStore(db, storeId)`).
    exec_c(ctx, r#"update "plan_payment" set "status" = 'cancelled' where ("plan_payment"."store_id" = $1 and "plan_payment"."status" = 'due')"#, &[&sid(ctx)]).await?;
    let bill = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "plan_payment" ("id", "store_id", "plan", "interval", "sales_order_id", "sales_order_number", "amount_paise", "period_start", "period_end", "status", "prorated", "credit_paise", "founding_offer") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, 'due', $9, $10, $11) returning "id", "plan", "interval", "sales_order_id", "sales_order_number", "amount_paise", "period_start", "period_end", "status", "paid_at""#
        ),
        &[&sid(ctx), &plan, &interval, &placed.sale.id, &placed.sale.number, &placed.sale.total, &c.period_start, &c.period_end, &c.prorated, &(c.credit as i32), &placed.founding],
    )
    .await?;
    let owed_ids: Vec<Uuid> = placed.owed.iter().map(|f| f.id).collect();
    if placed.with_fees {
        exec_c(ctx, r#"update "usage_bill" set "merged_into_sales_order_id" = $1 where "usage_bill"."id" = any($2)"#, &[&placed.sale.id, &owed_ids]).await?;
    }
    // Their old pay links stop working; `cancelUsageBill` leaves a merged bill as it is.
    if let (Some(sales), true) = (env.sales_store_id.as_deref(), placed.with_fees) {
        for f in &placed.owed {
            if let Some(o) = f.order {
                cancel_sales_order(ctx, sales, o).await?;
            }
        }
    }
    let out = V::obj().set("bill", bill_v(env, &bill)).set("scheduled", false).build();
    record_change(ctx, "billing.choose", i, &out).await;
    Ok(out)
}

/// `createPlanBill` up to the placed sales order: the fee claim, fees paid on their own link, the
/// sales order (with the fees, then without them when only the fee product is missing).
#[allow(clippy::too_many_arguments)]
pub(super) async fn plan_bill_sale(ctx: &Ctx<'_>, plan: &str, interval: &str, env: &BillingEnv, _now: DateTime<Utc>, row: &PlanRow, c: &Charge, works: &mut Vec<Work>) -> R<Placed> {
    let computed = c.prorated || c.credit > 0;
    let founding = founding_state(ctx, row).await?;
    let is_founding = founding_applies(founding, plan, interval);
    let founding_line = is_founding && !computed;

    // The claim (one TS transaction). #1962, copied on purpose: the fees merged into the due plan
    // bill being replaced are released here, before the new bill exists, and stay released
    // (salesOrderId cleared) even when placing the new bill fails below.
    let replaced: Vec<Uuid> = query_c(ctx, r#"select "sales_order_id" from "plan_payment" where ("plan_payment"."store_id" = $1 and "plan_payment"."status" = 'due')"#, &[&sid(ctx)])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    const RELEASE: &str = r#"update "usage_bill" set "status" = 'due', "merged_into_sales_order_id" = null, "sales_order_id" = null, "sales_order_number" = null where ("usage_bill"."merged_into_sales_order_id" = any($1) and "usage_bill"."status" = 'merged')"#;
    const RELEASE_ONE: &str = r#"update "usage_bill" set "status" = 'due', "merged_into_sales_order_id" = null, "sales_order_id" = null, "sales_order_number" = null where ("usage_bill"."merged_into_sales_order_id" = $1 and "usage_bill"."status" = 'merged')"#;
    const CLAIM: &str = r#"update "usage_bill" set "status" = 'merged', "merged_into_sales_order_id" = null where ("usage_bill"."store_id" = $1 and "usage_bill"."status" = 'due') returning "id", "total_paise", "sales_order_id""#;
    if !replaced.is_empty() {
        exec_c(ctx, RELEASE, &[&replaced]).await?;
    }
    let claimed: Vec<Fee> = query_c(ctx, CLAIM, &[&sid(ctx)])
        .await?
        .iter()
        .map(|r| Fee { id: r.get(0), total: i64::from(r.get::<_, i32>(1)), order: r.get(2) })
        .collect();
    let mut w: Work = replaced.iter().map(|o| stmt(RELEASE_ONE, vec![Arg::Uuid(*o)])).collect();
    w.push(stmt(CLAIM, vec![Arg::Uuid(sid(ctx))]));
    works.push(w);

    let mut owed = Vec::new();
    let mut paid_already = Vec::new();
    for f in claimed {
        match f.order {
            Some(o) if sales_order_paid(ctx, env, o).await? => paid_already.push(f.id),
            _ => owed.push(f),
        }
    }
    if !paid_already.is_empty() {
        let at = now_ms();
        exec_c(ctx, r#"update "usage_bill" set "status" = 'paid', "paid_at" = $1 where "usage_bill"."id" = any($2)"#, &[&at, &paid_already]).await?;
        works.push(paid_already.iter().map(|id| stmt(r#"update "usage_bill" set "status" = 'paid', "paid_at" = $2::text::timestamptz where "usage_bill"."id" = $1"#, vec![Arg::Uuid(*id), Arg::Text(ts_text(at))])).collect());
    }
    let owed_ids: Vec<Uuid> = owed.iter().map(|f| f.id).collect();
    let fees: i64 = owed.iter().map(|f| f.total).sum();

    let plan_unit = if computed {
        Some(c.plan_total)
    } else if founding_line {
        Some(with_plan_gst(price(plan, interval)))
    } else {
        None
    };
    let discount = founding_line.then(|| with_plan_gst(price("growth", "month")) - with_plan_gst(FOUNDING_PRICE));
    let store = sid(ctx).to_string();
    let quote = computed.then(|| quote_note(plan, c));
    let fnote = is_founding.then(|| founding_note(founding));
    let note = |buyer: &str| {
        let mut parts = vec![format!("{BRAND} {plan} ({interval}) for {buyer}, store {store}")];
        parts.extend(quote.clone());
        parts.extend(fnote.clone());
        parts.join(". ")
    };
    let lines = |with_fees: bool| {
        let mut l = vec![SaleLine { sku: format!("plan-{plan}-{interval}"), unit: plan_unit }];
        if with_fees {
            l.push(SaleLine { sku: "usage-fee-carried".into(), unit: Some(with_fee_gst(fees)) });
        }
        l
    };

    let mut with_fees = fees > 0;
    let sale = match place_sales_order(ctx, env, &lines(with_fees), &note, discount).await {
        Ok(Ok(s)) => s,
        Err(Out::Fallback(why)) => return Err(Out::Fallback(why)),
        failed => {
            // The fees stay owed on their own bills, with the pay links they had.
            const UNCLAIM_ONE: &str = r#"update "usage_bill" set "status" = 'due', "merged_into_sales_order_id" = null where "usage_bill"."id" = $1"#;
            if !owed_ids.is_empty() {
                exec_c(ctx, r#"update "usage_bill" set "status" = 'due', "merged_into_sales_order_id" = null where "usage_bill"."id" = any($1)"#, &[&owed_ids]).await?;
                works.push(owed_ids.iter().map(|id| stmt(UNCLAIM_ONE, vec![Arg::Uuid(*id)])).collect());
            }
            let no_fee_product = with_fees && matches!(failed, Ok(Err(NotReady::NoPlanProduct)));
            if !no_fee_product {
                return Err(match failed {
                    Ok(Err(r)) => not_ready(r),
                    Err(e) => e,
                    Ok(Ok(_)) => internal(),
                });
            }
            with_fees = false;
            match place_sales_order(ctx, env, &lines(false), &note, discount).await? {
                Ok(s) => s,
                Err(r) => return Err(not_ready(r)),
            }
        }
    };
    Ok(Placed { sale, with_fees, owed, founding: is_founding })
}

// ---- billing.buyApp ------------------------------------------------------------------------------

/// `buyApp` with the plugin parsed and the env read: `accessForApp` (the plan row made when a
/// priced app needs it, committed in TS before anything can refuse), then `createAppBill`.
pub(super) async fn buy_app(ctx: &Ctx<'_>, i: &In, plugin: &str, env: &BillingEnv) -> R<V> {
    let now = now_ms();
    let priced = super::super::shell::APP_PRICING.iter().any(|(p, _, _)| *p == plugin);
    let mut works: Vec<Work> = Vec::new();
    if priced && !ensure_store_plan(ctx, now).await?.existed {
        works.push(plan_row_work(ctx, now));
    }
    let res = async {
        let access = super::super::shell::access_for_app(ctx, plugin, now).await?;
        let state = match &access {
            V::O(kv) => kv.iter().find(|(k, _)| k == "state").and_then(|(_, v)| if let V::S(s) = v { Some(s.clone()) } else { None }),
            _ => None,
        };
        if state.as_deref() != Some("buy") {
            return Err(err("CONFLICT", 409, "Your plan already includes this app."));
        }
        let store = sid(ctx).to_string();
        let note = |buyer: &str| format!("{BRAND} app {plugin} for {buyer}, store {store}");
        match place_sales_order(ctx, env, &[SaleLine { sku: format!("app-{plugin}-month"), unit: None }], &note, None).await? {
            Ok(s) => Ok(s),
            Err(r) => Err(not_ready(r)),
        }
    }
    .await;
    let sale = match res {
        Ok(s) => s,
        Err(e) => {
            if matches!(e, Out::Err(_)) {
                queue(works);
            }
            return Err(e);
        }
    };
    exec_c(
        ctx,
        r#"update "app_purchase" set "status" = 'cancelled' where ("app_purchase"."store_id" = $1 and "app_purchase"."plugin_id" = $2 and "app_purchase"."status" = 'due')"#,
        &[&sid(ctx), &plugin],
    )
    .await?;
    let end = add_interval(now, "month");
    let r = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "app_purchase" ("id", "store_id", "plugin_id", "sales_order_id", "sales_order_number", "amount_paise", "period_start", "period_end", "status") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, 'due') returning "id", "plugin_id", "sales_order_id", "sales_order_number", "amount_paise", "period_start", "period_end", "status", "paid_at""#
        ),
        &[&sid(ctx), &plugin, &sale.id, &sale.number, &sale.total, &now, &end],
    )
    .await?;
    let number = r.get::<_, i32>(3) as i64;
    let out = V::obj()
        .set("id", r.get::<_, Uuid>(0).to_string())
        .set("pluginId", r.get::<_, String>(1))
        .set("number", number)
        .set("amountPaise", r.get::<_, i32>(4))
        .set("periodStart", V::Date(r.get(5)))
        .set("periodEnd", V::Date(r.get(6)))
        .set("status", r.get::<_, String>(7))
        .set("paidAt", opt_date(r.get(8)))
        .set("url", sales_order_url(env, &r.get::<_, Uuid>(2), number))
        .build();
    record_change(ctx, "billing.buyApp", i, &out).await;
    Ok(out)
}

// ---- billing.buyCredits --------------------------------------------------------------------------

/// `buyAiCredits`: the sales order, then the top-up row (an earlier unpaid one is dropped).
pub(super) async fn buy_credits(ctx: &Ctx<'_>, i: &In, env: &BillingEnv) -> R<V> {
    let store = sid(ctx).to_string();
    let note = |buyer: &str| format!("{BRAND} AI credits ({AI_CREDITS}) for {buyer}, store {store}");
    let sale = match place_sales_order(ctx, env, &[SaleLine { sku: AI_CREDIT_SKU.into(), unit: None }], &note, None).await? {
        Ok(s) => s,
        Err(r) => return Err(not_ready(r)),
    };
    exec_c(ctx, r#"update "ai_credit_topup" set "status" = 'cancelled' where ("ai_credit_topup"."store_id" = $1 and "ai_credit_topup"."status" = 'due')"#, &[&sid(ctx)]).await?;
    let r = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "ai_credit_topup" ("id", "store_id", "credits", "sales_order_id", "sales_order_number", "amount_paise") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5) returning "id", "credits", "sales_order_id", "sales_order_number", "amount_paise", "status", "paid_at""#
        ),
        &[&sid(ctx), &(AI_CREDITS as i32), &sale.id, &sale.number, &sale.total],
    )
    .await?;
    let number = r.get::<_, i32>(3) as i64;
    let out = V::obj()
        .set("id", r.get::<_, Uuid>(0).to_string())
        .set("credits", r.get::<_, i32>(1))
        .set("number", number)
        .set("amountPaise", r.get::<_, i32>(4))
        .set("status", r.get::<_, String>(5))
        .set("paidAt", opt_date(r.get(6)))
        .set("url", sales_order_url(env, &r.get::<_, Uuid>(2), number))
        .build();
    record_change(ctx, "billing.buyCredits", i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes_like_ts() {
        assert_eq!(founding_note((true, 2)), "Founding offer: Growth at ₹999 a month, month 3 of 12");
        assert_eq!(founding_note((true, 40)), "Founding offer: Growth at ₹999 a month, month 12 of 12");
        assert_eq!(with_plan_gst(1_99_900) - with_plan_gst(FOUNDING_PRICE), 1_18_000);
    }
}
