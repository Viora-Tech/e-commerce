//! Billing round 2 (26 Dec, unswept): the `billing.*` calls leftovers5 handed back.
//! TS: packages/api/src/routers/billing.ts and packages/core/src/billing (service.ts, usage.ts,
//! usage-fee*.ts, founding-offer*.ts, next-bill.ts, proration.ts, plan-change.ts, autopay.ts).
//!
//! - `ensureStorePlan`: the 14-day Growth trial row when a store has none (every caller here).
//! - `resolveBillingEnv`: `PLATFORM_SALES_STORE_ID`, `SETTINGS_SECRET`, and the sales store's
//!   storefront origin (`storefrontOriginFor` read under the sales store: `app.store_id` is switched
//!   for that one read inside the call's transaction and set back, like TS's `withStore`).
//! - `billing.view` (`loadPlanView`: plan row, `planUsage`, plan bills with their signed links,
//!   `feeEstimate`, usage bills, `monthPace`, `upgradeNudge`, `foundingView`).
//! - `billing.quote` (`loadPlanChangeQuote` → `quotePlanChange`).
//! - `billing.choose`: refusals, a scheduled downgrade, and "no sales store" (412) when TS's fee
//!   claim/unclaim nets to nothing. Billing now (`createPlanBill` → `placeSalesOrder`) hands back.
//! - `billing.buyApp`, `billing.buyCredits`: refusals and "no sales store" (412); placing the
//!   sales order hands back.
//! - `billing.startAutopay` / `billing.cancelAutopay` with the platform Razorpay keys: Razorpay
//!   through `RAZORPAY_BASE_URL` (tests only, as kit_writes_money2; TS autopay.ts reads the same).
//! - `billing.apps` with app bills and a sales store (signed order links).
//! - `billing.usageBillCsv` itself (`loadMonthFeeInputs`, `feeOrderRows`, en-IN times).
//!
//! Hands back: placing any sales order (plan, app, credits: `createDraft` + `convertDraft` +
//! `createPaymentAttempt` on another store, in several transactions of their own in TS), a
//! `choose` with no sales store whose fee claim would change rows (merged fees on a due plan
//! bill, a due fee bill already pointing at an order) or that would make the plan row (TS commits
//! it in its own transaction before refusing), `buyApp` on a priced app with no plan row (same),
//! unknown plan ids in stored rows, a usage bill month not shaped `YYYY-MM`, an order placed at
//! midnight IST in the CSV (`hour12: false` writes 00 or 24 depending on the engine), a fee line
//! that is not a whole number, a sales store id that is not a uuid.
use super::writes::record_change;
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, Datelike, Duration, NaiveDate, TimeZone, Timelike, Utc};
use serde_json::{json, Value};
use uuid::Uuid;

const DAY_MS: i64 = 86_400_000;
const IST_MS: i64 = 330 * 60_000;
const TRIAL_DAYS: i64 = 14;
const PLAN_IDS: [&str; 4] = ["starter", "growth", "pro", "scale"];
const BRAND: &str = "Koomerce";
const FOUNDING_PRICE: i64 = 99_900;
const FOUNDING_MONTHS: i64 = 12;

/// `PLANS`: (price month, price year, orders, fee basis points).
fn plan_def(plan: &str) -> Option<(i64, i64, i64, i64)> {
    Some(match plan {
        "starter" => (49_900, 4_99_000, 50, 100),
        "growth" => (1_99_900, 19_99_000, 200, 75),
        "pro" => (4_99_900, 49_99_000, 500, 50),
        "scale" => (14_99_900, 1_49_99_000, 2000, 0),
        _ => return None,
    })
}

fn price(plan: &str, interval: &str) -> i64 {
    let (m, y, _, _) = plan_def(plan).expect("known plan");
    if interval == "year" {
        y
    } else {
        m
    }
}

fn rank(plan: &str) -> i64 {
    PLAN_IDS.iter().position(|p| *p == plan).map(|n| n as i64).unwrap_or(-1)
}

fn plan_name(plan: &str) -> &'static str {
    match plan {
        "starter" => "Starter",
        "growth" => "Growth",
        "pro" => "Pro",
        _ => "Scale",
    }
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

fn err(code: &'static str, status: u16, msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new(code, status, msg))
}

/// JS `Math.round` (halves go up).
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

fn round_i(x: f64) -> i64 {
    js_round(x) as i64
}

/// `new Date()`: milliseconds, like JS.
fn now_ms() -> DateTime<Utc> {
    let n = Utc::now();
    DateTime::from_timestamp_millis(n.timestamp_millis()).unwrap_or(n)
}

fn opt_date(d: Option<DateTime<Utc>>) -> V {
    d.map(V::Date).unwrap_or(V::Null)
}

fn opt_s(s: Option<String>) -> V {
    s.map(V::S).unwrap_or(V::Null)
}

fn sid(ctx: &Ctx<'_>) -> Uuid {
    ctx.scope.member.store_id
}

// ---- dates (@commerce/dates, IST) ----------------------------------------------------------------

/// `dayKey(at)`: the IST calendar day.
fn day_key(at: DateTime<Utc>) -> String {
    (at + Duration::milliseconds(IST_MS)).format("%Y-%m-%d").to_string()
}

/// `billingMonth(at)`.
fn billing_month(at: DateTime<Utc>) -> String {
    day_key(at)[..7].to_string()
}

/// `previousMonth('2026-01')` = `2025-12`.
fn previous_month(month: &str) -> String {
    let y: i64 = month[..4].parse().unwrap_or(0);
    let m: i64 = month[5..7].parse().unwrap_or(0);
    if m == 1 {
        format!("{}-12", y - 1)
    } else {
        format!("{y}-{:02}", m - 1)
    }
}

fn utc_ms(ms: i64) -> DateTime<Utc> {
    DateTime::from_timestamp_millis(ms).expect("in range")
}

/// The first of `y`-`m0+1` (month overflow carried) at IST midnight.
fn ist_first(y: i32, m0: i32) -> DateTime<Utc> {
    let (y, m0) = (y + m0.div_euclid(12), m0.rem_euclid(12));
    let d = NaiveDate::from_ymd_opt(y, (m0 + 1) as u32, 1).expect("valid");
    utc_ms(Utc.from_utc_datetime(&d.and_hms_opt(0, 0, 0).expect("midnight")).timestamp_millis() - IST_MS)
}

/// `startOfMonth(now)` in IST.
fn month_start(now: DateTime<Utc>) -> DateTime<Utc> {
    let w = now + Duration::milliseconds(IST_MS);
    ist_first(w.year(), w.month0() as i32)
}

/// `monthRange('2026-09')`: IST start and the next month's start. None unless `YYYY-MM`.
fn month_range(month: &str) -> Option<(DateTime<Utc>, DateTime<Utc>)> {
    let b = month.as_bytes();
    if b.len() != 7 || b[4] != b'-' || !b.iter().enumerate().all(|(n, c)| n == 4 || c.is_ascii_digit()) {
        return None;
    }
    let y: i32 = month[..4].parse().ok()?;
    let m: i32 = month[5..].parse().ok()?;
    if !(1..=12).contains(&m) {
        return None;
    }
    Some((ist_first(y, m - 1), ist_first(y, m)))
}

/// `addInterval(from, interval)`: same day next month (or year), clamped to the month's end.
fn add_interval(from: DateTime<Utc>, interval: &str) -> DateTime<Utc> {
    let months = if interval == "year" { 12 } else { 1 };
    let m0 = from.month0() as i32 + months;
    let (y, m0) = (from.year() + m0.div_euclid(12), m0.rem_euclid(12));
    let first_next = if m0 == 11 { NaiveDate::from_ymd_opt(y + 1, 1, 1) } else { NaiveDate::from_ymd_opt(y, m0 as u32 + 2, 1) }.expect("valid");
    let last = first_next.pred_opt().expect("valid").day();
    let day = from.day().min(last);
    let date = NaiveDate::from_ymd_opt(y, m0 as u32 + 1, day).expect("valid");
    let t = from.time();
    Utc.from_utc_datetime(&date.and_time(t))
}

// ---- the plan row ----------------------------------------------------------------------------------

pub(super) struct PlanRow {
    pub plan: String,
    pub interval: String,
    pub status: String,
    pub trial_ends_at: Option<DateTime<Utc>>,
    pub period_start: Option<DateTime<Utc>>,
    pub period_end: Option<DateTime<Utc>>,
    pub next_plan: Option<String>,
    pub fair_use_notice_month: Option<String>,
    pub unlimited: bool,
    pub founding_offer_at: Option<DateTime<Utc>>,
    /// False when this call made the row (TS `ensureStorePlan`'s insert ran).
    pub existed: bool,
}

const PLAN_COLS: &str = r#"select "plan", "interval", "status", "trial_ends_at", "period_start", "period_end", "next_plan", "fair_use_notice_month", "unlimited", "founding_offer_at" from "store_plan" where "store_plan"."store_id" = $1"#;

async fn read_plan(ctx: &Ctx<'_>) -> R<Option<PlanRow>> {
    let Some(r) = query_opt_c(ctx, PLAN_COLS, &[&sid(ctx)]).await? else { return Ok(None) };
    let row = PlanRow {
        plan: r.get(0),
        interval: r.get(1),
        status: r.get(2),
        trial_ends_at: r.get(3),
        period_start: r.get(4),
        period_end: r.get(5),
        next_plan: r.get(6),
        fair_use_notice_month: r.get(7),
        unlimited: r.get(8),
        founding_offer_at: r.get(9),
        existed: true,
    };
    if plan_def(&row.plan).is_none() || row.next_plan.as_deref().is_some_and(|p| plan_def(p).is_none()) || !matches!(row.interval.as_str(), "month" | "year") {
        return Err(back(format!("store_plan with an unknown plan or interval ({})", row.plan)));
    }
    Ok(Some(row))
}

/// `ensureStorePlan(tx, storeId, now)`: read; missing, insert the 14-day Growth trial
/// (`on conflict do nothing`) and read again.
pub(super) async fn ensure_store_plan(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<PlanRow> {
    if let Some(r) = read_plan(ctx).await? {
        return Ok(r);
    }
    let trial = now + Duration::milliseconds(TRIAL_DAYS * DAY_MS);
    exec_c(
        ctx,
        &format!(
            r#"insert into "store_plan" ("id", "store_id", "plan", "interval", "status", "trial_ends_at", "next_plan", "fair_use_notice_month", "unlimited", "founding_offer_at", "created_at", "updated_at") values ({}, $1, 'growth', 'month', 'trialing', $2, default, default, default, default, default, default) on conflict ("store_id") do nothing"#,
            super::writes::NEW_ID_SQL
        ),
        &[&sid(ctx), &trial],
    )
    .await?;
    let mut row = read_plan(ctx).await?.ok_or_else(|| err("INTERNAL_SERVER_ERROR", 500, "Internal server error"))?;
    row.existed = false;
    Ok(row)
}

// ---- the billing env -------------------------------------------------------------------------------

struct BillingEnv {
    sales_store_id: Option<String>,
    secret: String,
    sales_origin: Option<String>,
}

fn sales_store_env() -> R<Option<String>> {
    match std::env::var("PLATFORM_SALES_STORE_ID") {
        Err(_) => Ok(None),
        Ok(v) if v.is_empty() => Err(back("PLATFORM_SALES_STORE_ID is blank (loadEnv decides)")),
        Ok(v) if Uuid::parse_str(&v).is_ok() && v.len() == 36 => Ok(Some(v)),
        Ok(_) => Err(back("PLATFORM_SALES_STORE_ID is not a uuid")),
    }
}

/// `resolveBillingEnv`: the sales store's storefront origin read as that store.
async fn billing_env(ctx: &Ctx<'_>) -> R<BillingEnv> {
    let secret = ctx.keys.current.clone().ok_or_else(|| back("no SETTINGS_SECRET"))?;
    let Some(sales) = sales_store_env()? else {
        return Ok(BillingEnv { sales_store_id: None, secret, sales_origin: None });
    };
    let (fallback, host) = super::drafts::storefront_fallback().ok_or_else(|| back("STOREFRONT_URL is not a URL"))?;
    let local = host == "localhost" || host.ends_with(".localhost");
    let primary = as_store(ctx, &sales, async {
        query_opt_c(
            ctx,
            r#"select "hostname" from "store_domain" where ("store_domain"."store_id" = $1::text::uuid and "store_domain"."is_primary" = true and "store_domain"."status" = 'active')"#,
            &[&sales],
        )
        .await
    })
    .await?
    .map(|r| r.get::<_, String>(0));
    let origin = match primary {
        Some(h) if !local => format!("https://{h}"),
        _ => fallback,
    };
    Ok(BillingEnv { sales_store_id: Some(sales), secret, sales_origin: Some(origin) })
}

/// Runs `f` with `app.store_id` set to `store` (TS `withStore(db, store, …)` for a read), then
/// sets the call's own store back, whatever `f` answered.
async fn as_store<T>(ctx: &Ctx<'_>, store: &str, f: impl std::future::Future<Output = R<T>>) -> R<T> {
    let set = |s: String| async move { ctx.tx.query("select set_config('app.store_id', $1, true)", &[&s]).await.map(|_| ()) };
    set(store.to_string()).await.map_err(|e| err("INTERNAL_SERVER_ERROR", 500, format!("{e}")))?;
    let out = f.await;
    set(sid(ctx).to_string()).await.map_err(|e| err("INTERNAL_SERVER_ERROR", 500, format!("{e}")))?;
    out
}

/// `salesOrderUrl(env, id, number)`: the signed thank-you page on the sales store.
fn sales_order_url(env: &BillingEnv, id: &Uuid, number: i64) -> V {
    match &env.sales_origin {
        None => V::Null,
        Some(o) => {
            let token = super::drafts::sign_order_token("order-view", &id.to_string(), &env.secret, 10 * 365 * DAY_MS);
            let link = if number < 0 { format!("D{}", -number) } else { number.to_string() };
            V::S(format!("{}/checkout/thank-you/{link}?t={token}", o.strip_suffix('/').unwrap_or(o)))
        }
    }
}

// ---- founding offer ----------------------------------------------------------------------------------

/// `loadFoundingState`: (founding offer taken, founding months paid).
async fn founding_state(ctx: &Ctx<'_>, row: &PlanRow) -> R<(bool, i64)> {
    if row.founding_offer_at.is_none() {
        return Ok((false, 0));
    }
    let n: i32 = query_one_c(
        ctx,
        r#"select count(*)::int from "plan_payment" where ("plan_payment"."store_id" = $1 and "plan_payment"."founding_offer" = true and "plan_payment"."prorated" = false and "plan_payment"."status" = 'paid')"#,
        &[&sid(ctx)],
    )
    .await?
    .get(0);
    Ok((true, n as i64))
}

fn founding_left(f: (bool, i64)) -> i64 {
    if f.0 {
        (FOUNDING_MONTHS - f.1).max(0)
    } else {
        0
    }
}

fn founding_applies(f: (bool, i64), plan: &str, interval: &str) -> bool {
    founding_left(f) > 0 && plan == "growth" && interval == "month"
}

fn founding_view(f: (bool, i64)) -> V {
    if !f.0 {
        return V::Null;
    }
    V::obj()
        .set("pricePaise", FOUNDING_PRICE)
        .set("listPricePaise", price("growth", "month"))
        .set("monthsTotal", FOUNDING_MONTHS)
        .set("monthsPaid", FOUNDING_MONTHS.min(f.1))
        .set("monthsLeft", founding_left(f))
        .build()
}

// ---- usage, fees, pace -----------------------------------------------------------------------------

/// `planUsage(tx, now)` and the month's sales (for the pace).
async fn plan_usage(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<(V, i64, i64)> {
    let o = query_one_c(
        ctx,
        r#"select count(*)::int, coalesce(sum("total_paise"), 0)::bigint from "order" where ("order"."status" <> 'draft' and "order"."status" <> 'cancelled' and "order"."is_test" = false and "order"."placed_at" >= $1)"#,
        &[&month_start(now)],
    )
    .await?;
    let (orders, sales): (i32, i64) = (o.get(0), o.get(1));
    let staff: i32 = query_one_c(ctx, r#"select count(*)::int from "store_member" where "store_member"."status" = 'active'"#, &[]).await?.get(0);
    let bytes: i64 = query_one_c(ctx, r#"select coalesce(sum("size"), 0)::bigint from "media""#, &[]).await?.get(0);
    let month = billing_month(now);
    let ai = query_one_c(
        ctx,
        r#"select coalesce(sum("calls"), 0)::int, coalesce(sum("input_tokens" + "output_tokens"), 0)::bigint, coalesce(sum("credit_millis"), 0)::bigint from "ai_usage" where "ai_usage"."month" = $1"#,
        &[&month],
    )
    .await?;
    let (calls, tokens, millis): (i32, i64, i64) = (ai.get(0), ai.get(1), ai.get(2));
    let usage = V::obj()
        .set("orders", orders)
        .set("salesPaise", sales)
        .set("staff", staff)
        .set("storageBytes", bytes)
        .set("ai", V::obj().set("calls", calls).set("tokens", tokens).set("credits", V::F(millis as f64 / 1000.0)).build())
        .build();
    Ok((usage, orders as i64, sales))
}

struct FeeOrder {
    number: Option<i32>,
    placed_at: DateTime<Utc>,
    total: i64,
}

struct FeeRow<'a> {
    order: &'a FeeOrder,
    plan: &'static str,
    fee: i64,
}

/// `loadMonthFeeInputs(tx, storeId, month)`.
async fn month_fee_inputs(ctx: &Ctx<'_>, month: &str) -> R<(Vec<FeeOrder>, Vec<(&'static str, DateTime<Utc>, DateTime<Utc>)>)> {
    let (start, end) = month_range(month).ok_or_else(|| back(format!("usage bill month {month:?} is not YYYY-MM")))?;
    let unlimited = query_opt_c(ctx, r#"select "unlimited" from "store_plan" where "store_plan"."store_id" = $1"#, &[&sid(ctx)]).await?.is_some_and(|r| r.get::<_, bool>(0));
    let orders = query_c(
        ctx,
        r#"select "number", "placed_at", "total_paise" from "order" where ("order"."store_id" = $1 and "order"."status" <> 'draft' and "order"."status" <> 'cancelled' and "order"."is_test" = false and "order"."payment_status" <> 'refunded' and "order"."placed_at" >= $2 and "order"."placed_at" < $3)"#,
        &[&sid(ctx), &start, &end],
    )
    .await?;
    let mut list = Vec::with_capacity(orders.len());
    for r in &orders {
        let Some(at) = r.get::<_, Option<DateTime<Utc>>>(1) else { continue };
        list.push(FeeOrder { number: r.get(0), placed_at: at, total: r.get::<_, i32>(2) as i64 });
    }
    let periods = query_c(
        ctx,
        r#"select "plan", "period_start", "period_end" from "plan_payment" where ("plan_payment"."store_id" = $1 and "plan_payment"."status" = 'paid' and "plan_payment"."period_start" < $2 and "plan_payment"."period_end" > $3)"#,
        &[&sid(ctx), &end, &start],
    )
    .await?;
    let mut ps = Vec::new();
    if !unlimited {
        for r in &periods {
            let plan: String = r.get(0);
            let p = PLAN_IDS.iter().find(|x| **x == plan).ok_or_else(|| back(format!("plan_payment with an unknown plan ({plan})")))?;
            ps.push((*p, r.get(1), r.get(2)));
        }
    }
    Ok((list, ps))
}

/// `walk(orders, periods)`: (orders counted, fee rows), oldest first.
fn walk<'a>(orders: &'a [FeeOrder], periods: &[(&'static str, DateTime<Utc>, DateTime<Utc>)]) -> (i64, Vec<FeeRow<'a>>) {
    let mut sorted: Vec<&FeeOrder> = orders.iter().collect();
    sorted.sort_by_key(|o| o.placed_at); // stable, like Array.prototype.sort
    let mut counted = 0i64;
    let mut rows = Vec::new();
    for o in sorted {
        let mut found: Option<&(&'static str, DateTime<Utc>, DateTime<Utc>)> = None;
        for p in periods {
            if p.1 <= o.placed_at && o.placed_at < p.2 && found.is_none_or(|f| p.1 > f.1) {
                found = Some(p);
            }
        }
        let Some(period) = found else { continue };
        counted += 1;
        let (_, _, allowance, bp) = plan_def(period.0).expect("known plan");
        if counted <= allowance || bp == 0 {
            continue;
        }
        rows.push(FeeRow { order: o, plan: period.0, fee: round_i((o.total * bp) as f64 / 10_000.0) });
    }
    (counted, rows)
}

/// `feeEstimate(tx, storeId, now)`: `monthFee` plus what earlier months carried in.
async fn fee_estimate(ctx: &Ctx<'_>, now: DateTime<Utc>) -> R<V> {
    let month = billing_month(now);
    let (orders, periods) = month_fee_inputs(ctx, &month).await?;
    let carried: i64 = query_opt_c(
        ctx,
        r#"select "total_paise" from "usage_bill" where ("usage_bill"."store_id" = $1 and "usage_bill"."status" = 'carried') order by "usage_bill"."month" desc limit $2"#,
        &[&sid(ctx), &1i64],
    )
    .await?
    .map(|r| r.get::<_, i32>(0) as i64)
    .unwrap_or(0);
    let (counted, rows) = walk(&orders, &periods);
    let mut lines = Vec::new();
    let mut total = 0i64;
    for id in PLAN_IDS {
        let mine: Vec<&FeeRow> = rows.iter().filter(|r| r.plan == id).collect();
        if mine.is_empty() {
            continue;
        }
        let fee: i64 = mine.iter().map(|r| r.fee).sum();
        total += fee;
        lines.push(V::obj().set("plan", id).set("basisPoints", plan_def(id).expect("known").3).set("orders", mine.len() as i64).set("feePaise", fee).build());
    }
    Ok(V::obj()
        .set("ordersCounted", counted)
        .set("feeOrders", rows.len() as i64)
        .set("lines", V::A(lines))
        .set("feePaise", total)
        .set("carriedInPaise", carried)
        .set("month", month)
        .build())
}

/// `withFeeGst(paise)`.
fn with_fee_gst(p: i64) -> i64 {
    p + round_i((p * 18) as f64 / 100.0)
}

/// `gstOn(paise)` (plans): the same 18%.
fn gst_on(p: i64) -> i64 {
    round_i((p * 18) as f64 / 100.0)
}

/// `feeBillChargePaise(bill)`; None when a line's `feePaise` is not a whole number.
fn fee_bill_charge(lines: &Value, carried: i64, total: i64) -> Option<i64> {
    let arr = lines.as_array()?;
    if arr.is_empty() {
        return Some(with_fee_gst(total));
    }
    let mut n = 0i64;
    for l in arr {
        n += with_fee_gst(l.get("feePaise")?.as_i64()?);
    }
    Some(n + if carried > 0 { with_fee_gst(carried) } else { 0 })
}

/// `monthlyCost(plan, orders, avgOrderInr).totalInr`.
fn monthly_total(plan: &str, orders: i64, avg_inr: f64) -> f64 {
    let (m, _, allowance, bp) = plan_def(plan).expect("known plan");
    let plan_inr = m as f64 / 100.0;
    let fee_orders = (orders - allowance).max(0) as f64;
    let fee_inr = js_round(fee_orders * avg_inr * bp as f64 / 10_000.0);
    plan_inr + fee_inr
}

/// `monthPace` (as V) and `upgradeNudge` (unless unlimited).
fn pace_and_nudge(plan: &str, unlimited: bool, orders: i64, sales: i64, now: DateTime<Utc>) -> (V, V) {
    let key = day_key(now);
    let y: i32 = key[..4].parse().unwrap_or(1970);
    let m: u32 = key[5..7].parse().unwrap_or(1);
    let d: i64 = key[8..10].parse().unwrap_or(1);
    let first_next = if m == 12 { NaiveDate::from_ymd_opt(y + 1, 1, 1) } else { NaiveDate::from_ymd_opt(y, m + 1, 1) }.expect("valid");
    let dim = first_next.pred_opt().expect("valid").day() as i64;
    let projected = if d > 0 { round_i((orders * dim) as f64 / d as f64) } else { orders };
    let avg = (orders > 0).then(|| round_i(sales as f64 / orders as f64));
    let pace = V::obj()
        .set("orders", orders)
        .set("salesPaise", sales)
        .set("projectedOrders", projected)
        .set("avgOrderPaise", avg.map(V::I).unwrap_or(V::Null))
        .build();
    let nudge = match avg {
        Some(a) if !unlimited => {
            let avg_inr = a as f64 / 100.0;
            let here = monthly_total(plan, projected, avg_inr);
            let mut best: Option<(&str, f64)> = None;
            for p in PLAN_IDS {
                if rank(p) <= rank(plan) {
                    continue;
                }
                let saving = here - monthly_total(p, projected, avg_inr);
                if saving >= 100.0 && best.is_none_or(|b| saving > b.1) {
                    best = Some((p, saving));
                }
            }
            match best {
                Some((p, s)) => V::obj().set("plan", p).set("savingInr", V::F(js_round(s / 100.0) * 100.0)).build(),
                None => V::Null,
            }
        }
        _ => V::Null,
    };
    (pace, nudge)
}

// ---- billing.view ----------------------------------------------------------------------------------

fn bill_v(env: &BillingEnv, r: &tokio_postgres::Row) -> V {
    let order: Uuid = r.get(3);
    let number = r.get::<_, i32>(4) as i64;
    V::obj()
        .set("id", r.get::<_, Uuid>(0).to_string())
        .set("plan", r.get::<_, String>(1))
        .set("interval", r.get::<_, String>(2))
        .set("number", number)
        .set("amountPaise", r.get::<_, i32>(5))
        .set("periodStart", V::Date(r.get(6)))
        .set("periodEnd", V::Date(r.get(7)))
        .set("status", r.get::<_, String>(8))
        .set("paidAt", opt_date(r.get(9)))
        .set("url", sales_order_url(env, &order, number))
        .build()
}

/// `billing.view` = `loadPlanView(context.tx, storeId, billingEnv)`.
async fn view(ctx: &Ctx<'_>) -> R<V> {
    let now = now_ms();
    let env = billing_env(ctx).await?;
    let row = ensure_store_plan(ctx, now).await?;
    let (usage, orders, sales) = plan_usage(ctx, now).await?;
    let bills = query_c(
        ctx,
        r#"select "id", "plan", "interval", "sales_order_id", "sales_order_number", "amount_paise", "period_start", "period_end", "status", "paid_at" from "plan_payment" where "plan_payment"."store_id" = $1 order by "plan_payment"."created_at" desc limit $2"#,
        &[&sid(ctx), &24i64],
    )
    .await?;
    let email: Option<String> = query_opt_c(ctx, r#"select "contact_email" from "store" where "store"."id" = $1"#, &[&sid(ctx)]).await?.and_then(|r| r.get(0));
    let fees = fee_estimate(ctx, now).await?;
    let fee_bills = query_c(
        ctx,
        r#"select "id", "month", "orders_counted", "fee_orders", "lines", "carried_in_paise", "total_paise", "status", "paid_at", "sales_order_id", "sales_order_number" from "usage_bill" where ("usage_bill"."store_id" = $1 and not ("usage_bill"."status" = 'carried' and "usage_bill"."total_paise" = 0)) order by "usage_bill"."month" desc limit $2"#,
        &[&sid(ctx), &12i64],
    )
    .await?;
    let founding = founding_state(ctx, &row).await?;
    let shown: Vec<(String, V)> = bills.iter().map(|r| (r.get::<_, String>(8), bill_v(&env, r))).collect();
    let due = shown.iter().find(|(s, _)| s == "due").map(|(_, v)| v.clone()).unwrap_or(V::Null);
    let mut usage_bills = Vec::new();
    let mut unpaid = 0i64;
    for b in &fee_bills {
        let status: String = b.get(7);
        let total = fee_bill_charge(&b.get::<_, Value>(4), b.get::<_, i32>(5) as i64, b.get::<_, i32>(6) as i64).ok_or_else(|| back("usage bill line without a whole feePaise"))?;
        let order: Option<Uuid> = b.get(9);
        let number: Option<i32> = b.get(10);
        let url = match (order, number) {
            (Some(o), Some(n)) if status != "merged" => sales_order_url(&env, &o, n as i64),
            _ => V::Null,
        };
        if status == "due" {
            unpaid += total;
        }
        usage_bills.push(
            V::obj()
                .set("id", b.get::<_, Uuid>(0).to_string())
                .set("month", b.get::<_, String>(1))
                .set("ordersCounted", b.get::<_, i32>(2))
                .set("feeOrders", b.get::<_, i32>(3))
                .set("totalPaise", total)
                .set("status", status)
                .set("paidAt", opt_date(b.get(8)))
                .set("url", url)
                .build(),
        );
    }
    let (pace, nudge) = pace_and_nudge(&row.plan, row.unlimited, orders, sales, now);
    let fair = row.fair_use_notice_month.as_deref() == Some(previous_month(&billing_month(now)).as_str());
    Ok(V::obj()
        .set("plan", row.plan.clone())
        .set("unlimited", row.unlimited)
        .set("interval", row.interval.clone())
        .set("status", row.status.clone())
        .set("trialEndsAt", opt_date(row.trial_ends_at))
        .set("periodStart", opt_date(row.period_start))
        .set("periodEnd", opt_date(row.period_end))
        .set("nextPlan", opt_s(row.next_plan.clone()))
        .set("usage", usage)
        .set("bills", V::A(shown.into_iter().map(|(_, v)| v).collect()))
        .set("due", due)
        .set("billingReady", env.sales_store_id.is_some() && env.sales_origin.as_deref().is_some_and(|o| !o.is_empty()))
        .set("invoiceEmail", opt_s(email))
        .set("fees", fees)
        .set("usageBills", V::A(usage_bills))
        .set("unpaidFees", unpaid)
        .set("fairUseNotice", fair)
        .set("pace", pace)
        .set("nudge", nudge)
        .set("founding", if row.unlimited { V::Null } else { founding_view(founding) })
        .build())
}

// ---- billing.quote / choose ------------------------------------------------------------------------

/// `z.object({ plan: z.enum(PLAN_IDS), interval: z.enum(['month', 'year']) })`.
fn plan_input(i: &In) -> R<(String, String)> {
    i.object(false)?;
    let raw = i.raw();
    let plan = match raw.get("plan") {
        Some(Value::String(s)) if PLAN_IDS.contains(&s.as_str()) => s.clone(),
        _ => return Err(bad("plan")),
    };
    let interval = match raw.get("interval") {
        Some(Value::String(s)) if s == "month" || s == "year" => s.clone(),
        _ => return Err(bad("interval")),
    };
    Ok((plan, interval))
}

enum Quote {
    Scheduled { starts_at: DateTime<Utc> },
    Same,
    Charge(Charge),
}

struct Charge {
    period_start: DateTime<Utc>,
    period_end: DateTime<Utc>,
    prorated: bool,
    new_plan: i64,
    new_plan_days: Option<i64>,
    credit: i64,
    credit_days: i64,
    credit_plan: Option<String>,
    net: i64,
    gst: i64,
    plan_total: i64,
    fees: i64,
    renewal: i64,
}

/// `quotePlanChange(current, target, now, fees, prices)`.
fn quote_plan_change(cur: &PlanRow, plan: &str, interval: &str, now: DateTime<Utc>, fees: i64, target_price: Option<i64>, current_price: Option<i64>) -> Quote {
    let paid_left = cur.status == "active" && cur.period_start.is_some() && cur.period_end.is_some_and(|e| e > now);
    let renewal = target_price.unwrap_or_else(|| price(plan, interval));
    let downgrade = rank(plan) < rank(&cur.plan) || (plan == cur.plan && interval == "month" && cur.interval == "year");
    if paid_left && downgrade {
        return Quote::Scheduled { starts_at: cur.period_end.expect("checked") };
    }
    if paid_left && plan == cur.plan && interval == cur.interval {
        return Quote::Same;
    }
    let charge = |period_start: DateTime<Utc>, period_end: DateTime<Utc>, prorated: bool, new_plan: i64, new_plan_days: Option<i64>, credit: i64, credit_days: i64| {
        let net = (new_plan - credit).max(0);
        let gst = gst_on(net);
        Quote::Charge(Charge {
            period_start,
            period_end,
            prorated,
            new_plan,
            new_plan_days,
            credit,
            credit_days,
            credit_plan: (credit > 0).then(|| cur.plan.clone()),
            net,
            gst,
            plan_total: net + gst,
            fees,
            renewal,
        })
    };
    if !paid_left {
        return charge(now, add_interval(now, interval), false, renewal, None, 0, 0);
    }
    let start = cur.period_start.expect("checked");
    let end = cur.period_end.expect("checked");
    let total = round_i((end.timestamp_millis() - start.timestamp_millis()) as f64 / DAY_MS as f64);
    let left = ((end.timestamp_millis() - now.timestamp_millis()) as f64 / DAY_MS as f64).ceil() as i64;
    let left = total.min(left.max(0));
    let share = |p: i64, days: i64, period: i64| if period <= 0 { 0 } else { round_i((p * days) as f64 / period as f64) };
    let credit = share(current_price.unwrap_or_else(|| price(&cur.plan, &cur.interval)), left, total);
    if interval == "year" && cur.interval == "month" {
        return charge(now, add_interval(now, "year"), false, renewal, None, credit, left);
    }
    let period_price = if interval == cur.interval { renewal } else { target_price.unwrap_or_else(|| price(plan, "month")) * 12 };
    charge(now, end, true, share(period_price, left, total), Some(left), credit, left)
}

fn quote_v(q: &Quote, plan: &str, interval: &str) -> V {
    match q {
        Quote::Scheduled { starts_at } => V::obj().set("kind", "scheduled").set("plan", plan).set("interval", interval).set("startsAt", V::Date(*starts_at)).build(),
        Quote::Same => V::obj().set("kind", "same").set("plan", plan).set("interval", interval).build(),
        Quote::Charge(c) => V::obj()
            .set("kind", "charge")
            .set("plan", plan)
            .set("interval", interval)
            .set("periodStart", V::Date(c.period_start))
            .set("periodEnd", V::Date(c.period_end))
            .set("prorated", c.prorated)
            .set("newPlanPaise", c.new_plan)
            .set("newPlanDays", c.new_plan_days.map(V::I).unwrap_or(V::Null))
            .set("creditPaise", c.credit)
            .set("creditDays", c.credit_days)
            .set("creditPlan", opt_s(c.credit_plan.clone()))
            .set("netPaise", c.net)
            .set("gstPaise", c.gst)
            .set("planTotalPaise", c.plan_total)
            .set("feesPaise", c.fees)
            .set("totalPaise", c.plan_total + c.fees)
            .set("renewsAt", V::Date(c.period_end))
            .set("renewalPaise", c.renewal)
            .build(),
    }
}

/// `loadPlanChangeQuote`: (plan row, quote). Unlimited → 409.
async fn load_quote(ctx: &Ctx<'_>, plan: &str, interval: &str, now: DateTime<Utc>) -> R<(PlanRow, Quote)> {
    let row = ensure_store_plan(ctx, now).await?;
    let fees: i32 = query_one_c(
        ctx,
        r#"select coalesce(sum("total_paise"), 0)::int from "usage_bill" where ("usage_bill"."store_id" = $1 and "usage_bill"."status" = 'due')"#,
        &[&sid(ctx)],
    )
    .await?
    .get(0);
    let founding = founding_state(ctx, &row).await?;
    let paid_founding = query_opt_c(
        ctx,
        r#"select "founding_offer" from "plan_payment" where ("plan_payment"."store_id" = $1 and "plan_payment"."status" = 'paid') order by "plan_payment"."paid_at" desc limit $2"#,
        &[&sid(ctx), &1i64],
    )
    .await?
    .is_some_and(|r| r.get::<_, bool>(0));
    if row.unlimited {
        return Err(err("CONFLICT", 409, "This store is on an unlimited plan; there is nothing to choose or pay."));
    }
    let target = founding_applies(founding, plan, interval).then_some(FOUNDING_PRICE);
    let current = paid_founding.then_some(FOUNDING_PRICE);
    let q = quote_plan_change(&row, plan, interval, now, fees as i64, target, current);
    Ok((row, q))
}

async fn quote(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (plan, interval) = plan_input(&i)?;
    let (_, q) = load_quote(ctx, &plan, &interval, now_ms()).await?;
    Ok(quote_v(&q, &plan, &interval))
}

const NO_SALES_STORE: &str = "Paying for plans is not switched on yet. We will let you know when it is.";

/// `billing.choose` = `choosePlan`.
async fn choose(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (plan, interval) = plan_input(&i)?;
    let env = billing_env(ctx).await?;
    let now = now_ms();
    let (row, q) = load_quote(ctx, &plan, &interval, now).await?;
    match q {
        Quote::Same => Err(err("CONFLICT", 409, "This store is already on that plan.")),
        Quote::Scheduled { .. } => {
            exec_c(ctx, r#"update "store_plan" set "next_plan" = $1, "updated_at" = $2 where "store_plan"."store_id" = $3"#, &[&plan, &now, &sid(ctx)]).await?;
            let out = V::obj().set("bill", V::Null).set("scheduled", true).build();
            record_change(ctx, "billing.choose", &i, &out).await;
            Ok(out)
        }
        Quote::Charge(_) => {
            if env.sales_store_id.is_some() {
                return Err(back("createPlanBill places a sales order on the sales store (draft + convert + payment attempt)"));
            }
            // No sales store: TS claims the due fee bills, fails in `placeSalesOrder`, and puts
            // them back, each in its own committed transaction. Answered only when that nets to
            // nothing and the plan row was not just made (TS commits it before refusing).
            if !row.existed {
                return Err(back("choose would make the plan row before refusing (TS commits it)"));
            }
            let busy = query_opt_c(
                ctx,
                r#"select 1 from "usage_bill" where "usage_bill"."store_id" = $1 and (("usage_bill"."status" = 'due' and "usage_bill"."merged_into_sales_order_id" is not null) or ("usage_bill"."status" = 'merged' and "usage_bill"."merged_into_sales_order_id" in (select "sales_order_id" from "plan_payment" where "plan_payment"."store_id" = $1 and "plan_payment"."status" = 'due'))) limit 1"#,
                &[&sid(ctx)],
            )
            .await?;
            if busy.is_some() {
                return Err(back("choose's fee claim would change usage bills before refusing"));
            }
            Err(err("PRECONDITION_FAILED", 412, NO_SALES_STORE))
        }
    }
}

// ---- buyApp / buyCredits ---------------------------------------------------------------------------

fn u16len(s: &str) -> usize {
    s.encode_utf16().count()
}

async fn buy_app(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let plugin = match i.raw().get("pluginId") {
        Some(Value::String(s)) if (1..=80).contains(&u16len(s)) => s.clone(),
        _ => return Err(bad("pluginId")),
    };
    let env = billing_env(ctx).await?;
    let priced = super::shell::APP_PRICING.iter().any(|(p, _, _)| *p == plugin);
    if priced && read_plan(ctx).await?.is_none() {
        return Err(back("buyApp would make the plan row first (TS commits it in its own transaction)"));
    }
    let access = super::shell::access_for_app(ctx, &plugin, now_ms()).await?;
    let state = match &access {
        V::O(kv) => kv.iter().find(|(k, _)| k == "state").and_then(|(_, v)| if let V::S(s) = v { Some(s.clone()) } else { None }),
        _ => None,
    };
    if state.as_deref() != Some("buy") {
        return Err(err("CONFLICT", 409, "Your plan already includes this app."));
    }
    if env.sales_store_id.is_none() {
        return Err(err("PRECONDITION_FAILED", 412, NO_SALES_STORE));
    }
    Err(back("buyApp places a sales order on the sales store (draft + convert + payment attempt)"))
}

async fn buy_credits(ctx: &Ctx<'_>) -> R<V> {
    let env = billing_env(ctx).await?;
    if env.sales_store_id.is_none() {
        return Err(err("PRECONDITION_FAILED", 412, NO_SALES_STORE));
    }
    Err(back("buyCredits places a sales order on the sales store (draft + convert + payment attempt)"))
}

// ---- billing.apps with links -----------------------------------------------------------------------

/// `billing.apps`: `storeAppAccess` (plan row made when missing) and `listAppBills` (newest 48).
async fn apps(ctx: &Ctx<'_>) -> R<V> {
    let env = billing_env(ctx).await?;
    ensure_store_plan(ctx, now_ms()).await?;
    let access = super::shell::store_app_access(ctx, Utc::now()).await?;
    let rows = query_c(
        ctx,
        r#"select "id", "plugin_id", "sales_order_id", "sales_order_number", "amount_paise", "period_start", "period_end", "status", "paid_at" from "app_purchase" where "app_purchase"."store_id" = $1 order by "app_purchase"."created_at" desc limit $2"#,
        &[&sid(ctx), &48i64],
    )
    .await?;
    let bills: Vec<V> = rows
        .iter()
        .map(|r| {
            let number = r.get::<_, i32>(3) as i64;
            V::obj()
                .set("id", r.get::<_, Uuid>(0).to_string())
                .set("pluginId", r.get::<_, String>(1))
                .set("number", number)
                .set("amountPaise", r.get::<_, i32>(4))
                .set("periodStart", V::Date(r.get(5)))
                .set("periodEnd", V::Date(r.get(6)))
                .set("status", r.get::<_, String>(7))
                .set("paidAt", opt_date(r.get(8)))
                .set("url", sales_order_url(&env, &r.get::<_, Uuid>(2), number))
                .build()
        })
        .collect();
    Ok(V::obj().set("access", access).set("bills", V::A(bills)).build())
}

// ---- billing.usageBillCsv ----------------------------------------------------------------------------

/// `csvCell` for a string.
fn csv_cell(s: &str) -> String {
    let s = if s.starts_with(['=', '+', '-', '@', '\t', '\r']) { format!("'{s}") } else { s.to_string() };
    if s.contains(['"', ',', '\r', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

/// `(paise / 100).toFixed(2)` for a whole, non-negative number of paise.
fn rupees(p: i64) -> String {
    if p < 0 {
        format!("-{}.{:02}", -p / 100, -p % 100)
    } else {
        format!("{}.{:02}", p / 100, p % 100)
    }
}

/// The CSV after the bill was found (leftovers5 `usage_bill_csv` checked the input, the orders
/// grain and that the bill exists).
pub(super) async fn usage_bill_csv_file(ctx: &Ctx<'_>, month: String) -> R<V> {
    let (orders, periods) = month_fee_inputs(ctx, &month).await?;
    let (_, rows) = walk(&orders, &periods);
    let mut lines = vec!["Order,Placed at,Order total (₹),Plan,Fee (₹)".to_string()];
    for r in &rows {
        let w = r.order.placed_at + Duration::milliseconds(IST_MS);
        if w.hour() == 0 {
            return Err(back("an order placed at midnight IST (hour12: false writes 00 or 24 by engine)"));
        }
        let at = format!("{:02}/{:02}/{}, {:02}:{:02}", w.day(), w.month(), w.year(), w.hour(), w.minute());
        let number = r.order.number.map(|n| n.to_string()).unwrap_or_default();
        let cells = [format!("#{number}"), at, rupees(r.order.total), plan_name(r.plan).to_string(), rupees(r.fee)];
        lines.push(cells.iter().map(|c| csv_cell(c)).collect::<Vec<_>>().join(","));
    }
    Ok(V::obj().set("filename", format!("per-order-fees-{month}.csv")).set("csv", format!("{}\n", lines.join("\n"))).build())
}

// ---- UPI AutoPay (Razorpay) --------------------------------------------------------------------------

struct AutopayCfg {
    key_id: String,
    key_secret: String,
}

/// `autopayConfig(process.env)`: the three platform values, trimmed, all set.
fn autopay_cfg() -> Option<AutopayCfg> {
    let get = |k: &str| std::env::var(k).ok().map(|v| super::input::js_trim(&v).to_string()).filter(|v| !v.is_empty());
    let key_id = get("PLATFORM_RAZORPAY_KEY_ID")?;
    let key_secret = get("PLATFORM_RAZORPAY_KEY_SECRET")?;
    get("PLATFORM_RAZORPAY_WEBHOOK_SECRET")?;
    Some(AutopayCfg { key_id, key_secret })
}

/// JS `String(v)` for an error description.
fn js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 1e21 => format!("{}", f as i64),
            _ => n.to_string(),
        },
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// `rzp(cfg, path, body)`: Ok(json) or the call's error (`AutopayError` → BAD_GATEWAY; a JSON
/// `null` answer is TS's TypeError → 500).
async fn rzp(cfg: &AutopayCfg, path: &str, body: &Value) -> Result<Value, Out> {
    let base = super::kit_writes_money2::test_base("RAZORPAY_BASE_URL").unwrap_or_else(|| "https://api.razorpay.com".into());
    let res = super::kit_writes_money2::http()
        .post(format!("{base}/v1{path}"))
        .basic_auth(&cfg.key_id, Some(&cfg.key_secret))
        .header("content-type", "application/json")
        .body(body.to_string())
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await;
    let res = match res {
        Ok(r) => r,
        Err(_) => return Err(err("BAD_GATEWAY", 502, "Could not reach Razorpay. Try again in a minute.")),
    };
    let ok = res.status().is_success();
    let json: Value = match res.bytes().await.ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) {
        Some(v) => v,
        None => json!({}),
    };
    if json.is_null() {
        return Err(err("INTERNAL_SERVER_ERROR", 500, "Internal server error"));
    }
    if !ok {
        let msg = match json.get("error").and_then(|e| e.get("description")) {
            None => "Razorpay refused the request.".to_string(),
            Some(d) if d.is_null() => "Razorpay refused the request.".to_string(),
            Some(d) => js_string(d),
        };
        eprintln!("[autopay] {}: HTTP refused", if path.starts_with("/subscriptions/") { "/subscriptions/:id/cancel" } else { path });
        return Err(err("BAD_GATEWAY", 502, msg));
    }
    Ok(json)
}

struct Mandate {
    id: Uuid,
    status: String,
    subscription_id: String,
}

async fn open_mandates(ctx: &Ctx<'_>) -> R<Vec<Mandate>> {
    let rows = query_c(
        ctx,
        r#"select "id", "status", "subscription_id" from "autopay_mandate" where ("autopay_mandate"."store_id" = $1 and "autopay_mandate"."status" in ('created', 'active', 'halted'))"#,
        &[&sid(ctx)],
    )
    .await?;
    Ok(rows.iter().map(|r| Mandate { id: r.get(0), status: r.get(1), subscription_id: r.get(2) }).collect())
}

/// `cancelAtRazorpay`: failures are swallowed (TS `.catch(() => undefined)`).
async fn cancel_at_razorpay(cfg: &AutopayCfg, sub: &str) {
    let _ = rzp(cfg, &format!("/subscriptions/{sub}/cancel"), &json!({ "cancel_at_cycle_end": 0 })).await;
}

/// `billing.startAutopay` with AutoPay on: `loadPlanView` (its plan row), then `startAutopay`.
async fn start_autopay(ctx: &Ctx<'_>, i: In) -> R<V> {
    let Some(cfg) = autopay_cfg() else {
        return Err(err("PRECONDITION_FAILED", 412, "UPI AutoPay is not switched on yet."));
    };
    let now = now_ms();
    billing_env(ctx).await?;
    let row = ensure_store_plan(ctx, now).await?;
    let plan = row.next_plan.clone().unwrap_or_else(|| row.plan.clone());
    let interval = row.interval.clone();
    let founding = founding_state(ctx, &row).await?;
    let is_founding = founding_applies(founding, &plan, &interval);
    let base = if is_founding { FOUNDING_PRICE } else { price(&plan, &interval) };
    let amount = js_round(base as f64 * 1.18) as i64;
    if amount <= 0 {
        return Err(err("BAD_GATEWAY", 502, "This plan has nothing to charge."));
    }
    let open = open_mandates(ctx).await?;
    if open.iter().any(|m| m.status == "active") {
        return Err(err("BAD_GATEWAY", 502, "UPI AutoPay is already on for this store."));
    }
    let store = sid(ctx).to_string();
    let rzp_plan = rzp(
        &cfg,
        "/plans",
        &json!({
            "period": if interval == "year" { "yearly" } else { "monthly" },
            "interval": 1,
            "item": { "name": format!("{BRAND} {plan} ({interval}){}", if is_founding { " founding offer" } else { "" }), "amount": amount, "currency": "INR" },
            "notes": { "storeId": store },
        }),
    )
    .await?;
    let total = if is_founding { founding_left(founding) } else if interval == "year" { 10 } else { 120 };
    // JSON.stringify drops a missing `id` (undefined).
    let mut sub_body = serde_json::Map::new();
    if let Some(id) = rzp_plan.get("id") {
        sub_body.insert("plan_id".into(), id.clone());
    }
    sub_body.insert("total_count".into(), json!(total));
    sub_body.insert("quantity".into(), json!(1));
    sub_body.insert("customer_notify".into(), json!(1));
    sub_body.insert("notes".into(), json!({ "storeId": store, "plan": plan, "interval": interval }));
    let sub = rzp(&cfg, "/subscriptions", &Value::Object(sub_body)).await?;
    for old in &open {
        cancel_at_razorpay(&cfg, &old.subscription_id).await;
    }
    let sub_id = match sub.get("id") {
        Some(Value::String(s)) => s.clone(),
        _ => return Err(err("INTERNAL_SERVER_ERROR", 500, "Internal server error")),
    };
    let short_url: Option<String> = match sub.get("short_url") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(s.clone()),
        Some(_) => return Err(err("INTERNAL_SERVER_ERROR", 500, "Internal server error")),
    };
    exec_c(
        ctx,
        r#"update "autopay_mandate" set "status" = 'cancelled', "updated_at" = $1 where ("autopay_mandate"."store_id" = $2 and "autopay_mandate"."status" in ('created', 'halted'))"#,
        &[&now_ms(), &sid(ctx)],
    )
    .await?;
    exec_c(
        ctx,
        &format!(
            r#"insert into "autopay_mandate" ("id", "store_id", "plan", "interval", "subscription_id", "status", "short_url", "last_payment_id", "created_at", "updated_at") values ({}, $1, $2, $3, $4, default, $5, default, default, default)"#,
            super::writes::NEW_ID_SQL
        ),
        &[&sid(ctx), &plan, &interval, &sub_id, &short_url],
    )
    .await?;
    let out = match (sub.get("short_url"), short_url) {
        (None, _) => V::obj().build(),
        (_, url) => V::obj().set("approveUrl", opt_s(url)).build(),
    };
    record_change(ctx, "billing.startAutopay", &i, &out).await;
    Ok(out)
}

/// `billing.cancelAutopay`: with AutoPay on, every open mandate is cancelled at Razorpay and then
/// marked cancelled here, one by one.
///
/// Parity with TS on purpose (#1957): a Razorpay failure is swallowed and the mandate is still
/// marked cancelled here, so Razorpay may keep charging a mandate the admin shows as off.
async fn cancel_autopay(ctx: &Ctx<'_>, i: In) -> R<V> {
    if let Some(cfg) = autopay_cfg() {
        for m in open_mandates(ctx).await? {
            cancel_at_razorpay(&cfg, &m.subscription_id).await;
            exec_c(ctx, r#"update "autopay_mandate" set "status" = 'cancelled', "updated_at" = $1 where "autopay_mandate"."id" = $2"#, &[&now_ms(), &m.id]).await?;
        }
    }
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "billing.cancelAutopay", &i, &out).await;
    Ok(out)
}

/// The billing paths this file answers (leftovers5 keeps the specs and sends these here).
pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "billing.view" => view(ctx).await,
        "billing.quote" => quote(ctx, i).await,
        "billing.choose" => choose(ctx, i).await,
        "billing.buyApp" => buy_app(ctx, i).await,
        "billing.buyCredits" => buy_credits(ctx).await,
        "billing.apps" => apps(ctx).await,
        "billing.startAutopay" => start_autopay(ctx, i).await,
        "billing.cancelAutopay" => cancel_autopay(ctx, i).await,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc)
    }

    #[test]
    fn add_interval_like_js() {
        assert_eq!(add_interval(at("2026-01-31T10:00:00Z"), "month"), at("2026-02-28T10:00:00Z"));
        assert_eq!(add_interval(at("2026-12-15T00:00:00Z"), "month"), at("2027-01-15T00:00:00Z"));
        assert_eq!(add_interval(at("2028-02-29T05:00:00Z"), "year"), at("2029-02-28T05:00:00Z"));
    }

    #[test]
    fn months_in_ist() {
        assert_eq!(month_range("2026-09"), Some((at("2026-08-31T18:30:00Z"), at("2026-09-30T18:30:00Z"))));
        assert_eq!(month_range("2026-12").unwrap().1, at("2026-12-31T18:30:00Z"));
        assert_eq!(month_range("2026-13"), None);
        assert_eq!(previous_month("2026-01"), "2025-12");
        assert_eq!(billing_month(at("2026-09-30T19:00:00Z")), "2026-10");
        assert_eq!(month_start(at("2026-09-30T19:00:00Z")), at("2026-09-30T18:30:00Z"));
    }

    #[test]
    fn money_rounds_like_js() {
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(gst_on(99_900), 17_982);
        assert_eq!(with_fee_gst(10_001), 11_801);
        assert_eq!(rupees(123_405), "1234.05");
        assert_eq!(csv_cell("26/12/2026, 14:05"), "\"26/12/2026, 14:05\"");
        assert_eq!(csv_cell("-1"), "'-1");
        assert_eq!(js_string(&json!(7)), "7");
    }
}
