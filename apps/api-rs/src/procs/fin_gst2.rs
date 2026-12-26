//! Finance wave A2: the GST invoices queue, recording, edit, file and challan procedures
//! (packages/api routers gst-invoices.ts, -order-actions.ts, -record.ts, -edit.ts, -files.ts,
//! -challans.ts, -products.ts; plugin-gst-invoices queue.ts, record-external.ts,
//! record-without-details.ts, undo-external.ts, recorded-pdf.ts, edit-invoice.ts,
//! invoice-date.ts, restore-invoice.ts, challan.ts, render.ts; api gst-product-tax.service.ts).
//!
//! Written here: `queue.remove`, `queue.recordExternal` without details, `queue.recordExternalMany`,
//! `challans.cancel`, `challans.make` answering with the live challan, `gstInvoicesProducts.update`,
//! `queue.add` when nothing new is queued, and the reads `queue.preview` and `getEdit`. Every
//! refusal those and the rest give before they build a document from the order (`orderSnapshot`),
//! draw a PDF, read a stored PDF, zip or merge is answered here too; the call then hands back to
//! TS (the transaction rolls back), which does the whole call again.
//!
//! Not done here: `queueChanged` (TS forgets its app bar cache after commit). The Rust shell's own
//! app bar cache (shell.rs) has no forget hook, so a "Queue N" count can lag up to its TTL.
use super::kit_writes_a::{back, now, parse_in};
use super::writes::record_change;
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::{iso, RpcError, V};
use crate::{konst, zprog, Ctx};
use chrono::{DateTime, Duration, TimeZone, Utc};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use tokio_postgres::Row;
use uuid::Uuid;

const BRAND: &str = "Koomerce";
const DAY_MS: i64 = 86_400_000;
const IST_MIN: i64 = 330;

fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn missing(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

fn installed_first() -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Install the GST invoices app first"))
}

/// `requireInstalled`.
async fn require_installed(ctx: &Ctx<'_>) -> R<()> {
    super::kit_batch4::gst_required(ctx).await
}

fn store(ctx: &Ctx<'_>) -> Uuid {
    ctx.scope.member.store_id
}

fn author(ctx: &Ctx<'_>) -> String {
    ctx.session.email.clone()
}

/// A Postgres timestamp as JS reads it through Drizzle (milliseconds kept, the rest dropped).
fn ms(d: DateTime<Utc>) -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp_millis(d.timestamp_millis()).unwrap_or(d)
}

/// `dayKey(at)`: the IST calendar day, `YYYY-MM-DD`.
fn day_key(at: DateTime<Utc>) -> String {
    (at + Duration::minutes(IST_MIN)).format("%Y-%m-%d").to_string()
}

/// `startOfIstDay(at)` as epoch milliseconds.
fn ist_day_start_ms(at: DateTime<Utc>) -> i64 {
    let off = IST_MIN * 60_000;
    (at.timestamp_millis() + off).div_euclid(DAY_MS) * DAY_MS - off
}

/// `periodOf(at)`: `2026-09`.
fn period_of(at: DateTime<Utc>) -> String {
    (at + Duration::minutes(IST_MIN)).format("%Y-%m").to_string()
}

/// `periodRange(period).from` / `.to` (midnight IST).
fn period_bounds(period: &str) -> R<(DateTime<Utc>, DateTime<Utc>)> {
    let y: i32 = period.get(..4).and_then(|s| s.parse().ok()).ok_or_else(|| back("period"))?;
    let m: u32 = period.get(5..7).and_then(|s| s.parse().ok()).ok_or_else(|| back("period"))?;
    let first = |y: i32, m: u32| Utc.with_ymd_and_hms(y, m, 1, 0, 0, 0).single().map(|d| d - Duration::minutes(IST_MIN));
    let from = first(y, m).ok_or_else(|| back("period"))?;
    let to = (if m == 12 { first(y + 1, 1) } else { first(y, m + 1) }).ok_or_else(|| back("period"))?;
    Ok((from, to))
}

const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/// `periodLabel`: `2026-09` → `September 2026`.
fn period_label(period: &str) -> R<String> {
    let y: i32 = period.get(..4).and_then(|s| s.parse().ok()).ok_or_else(|| back("period"))?;
    let m: usize = period.get(5..7).and_then(|s| s.parse().ok()).ok_or_else(|| back("period"))?;
    let name = MONTHS.get(m.wrapping_sub(1)).ok_or_else(|| back("period"))?;
    Ok(format!("{name} {y}"))
}

/// A `z.coerce.date()` value after the Zod program (an ISO string).
fn date_of(v: &Value) -> R<DateTime<Utc>> {
    let s = v.as_str().ok_or_else(|| back("input: date"))?;
    DateTime::parse_from_rfc3339(s).map(|d| d.with_timezone(&Utc)).map_err(|_| back("input: date"))
}

fn uuid_of(s: &str) -> R<Uuid> {
    s.parse().map_err(|_| back("input: uuid"))
}

/// JS truthiness of a JSON value.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

async fn advisory_lock(ctx: &Ctx<'_>, key: &str) -> R<()> {
    exec_c(ctx, "select pg_advisory_xact_lock(hashtext($1))", &[&key]).await?;
    Ok(())
}

fn issue_lock_key(ctx: &Ctx<'_>) -> String {
    format!("gst-invoices:issue:{}", store(ctx))
}

/// `DocumentSnapshotSchema.parse(raw)`: a snapshot the schema refuses, or one the copy cannot
/// read, hands back (TS throws a ZodError there).
fn snapshot_of(raw: &Value) -> R<Value> {
    match super::zparse::safe_parse(zprog!("document_snapshot"), raw) {
        Ok(Some(v)) => Ok(v),
        Ok(None) => Err(back("snapshot the schema refuses (TS throws)")),
        Err(why) => Err(back(why)),
    }
}

// ---- One invoice row ---------------------------------------------------------------------------

const INV_COLS: &str = r#""invoice"."id", "invoice"."order_id", "invoice"."kind", "invoice"."status", "invoice"."source", "invoice"."number", "invoice"."series_id", "invoice"."seq", "invoice"."fy_start_year", "invoice"."gst_registration_id", "invoice"."fulfillment_order_id", "invoice"."invoice_date", "invoice"."issued_at", "invoice"."reported_period", "invoice"."snapshot", "invoice"."pdf_status""#;

struct Inv {
    id: Uuid,
    order_id: Uuid,
    kind: String,
    status: String,
    source: String,
    number: Option<String>,
    series_id: Option<String>,
    seq: Option<i32>,
    fy_start_year: Option<i32>,
    gst: Option<Uuid>,
    parcel: Option<Uuid>,
    invoice_date: Option<DateTime<Utc>>,
    issued_at: DateTime<Utc>,
    reported_period: Option<String>,
    snapshot: Value,
    pdf_status: String,
}

fn inv_of(r: &Row) -> R<Inv> {
    let issued_at: Option<DateTime<Utc>> = r.get(12);
    Ok(Inv {
        id: r.get(0),
        order_id: r.get(1),
        kind: r.get(2),
        status: r.get(3),
        source: r.get(4),
        number: r.get(5),
        series_id: r.get(6),
        seq: r.get(7),
        fy_start_year: r.get(8),
        gst: r.get(9),
        parcel: r.get(10),
        invoice_date: r.get::<_, Option<DateTime<Utc>>>(11).map(ms),
        issued_at: ms(issued_at.ok_or_else(|| back("invoice without issued_at"))?),
        reported_period: r.get(13),
        snapshot: r.get::<_, Option<Value>>(14).unwrap_or(Value::Null),
        pdf_status: r.get(15),
    })
}

/// `getDocument` / `documentsByIds([id])[0]` / `select().from(invoice).where(id)`.
async fn invoice_row(ctx: &Ctx<'_>, id: Uuid, for_update: bool) -> R<Option<Inv>> {
    let lock = if for_update { " for update" } else { "" };
    let row = query_opt_c(
        ctx,
        &format!(
            // rust-api-ok: fixed column list; one row by id
            r#"select {INV_COLS} from "invoice" where "invoice"."id" = $1{lock}"#
        ),
        &[&id],
    )
    .await?;
    row.as_ref().map(inv_of).transpose()
}

/// `hasPdf`.
fn has_pdf(source: &str, pdf_status: &str) -> bool {
    source != "external" || pdf_status != "none"
}

// ---- Orders ------------------------------------------------------------------------------------

/// (`isTestOrder`, `isCancelledOrder`) of an order read under RLS; a missing order is neither.
async fn order_flags(ctx: &Ctx<'_>, order_id: Uuid) -> R<(bool, bool)> {
    let r = query_opt_c(ctx, r#"select "is_test", "status" from "order" where "order"."id" = $1"#, &[&order_id]).await?;
    Ok(match r {
        Some(r) => (r.get::<_, Option<bool>>(0) == Some(true), r.get::<_, String>(1) == "cancelled"),
        None => (false, false),
    })
}

/// `soldOnlyGiftCards`.
async fn sold_only_gift_cards(ctx: &Ctx<'_>, order_id: Uuid) -> R<bool> {
    let r = query_opt_c(
        ctx,
        r#"select count(*)::int8, (count(*) filter (where "order_line"."gift_card"))::int8 from "order_line" where "order_line"."order_id" = $1"#,
        &[&order_id],
    )
    .await?;
    Ok(r.is_some_and(|r| {
        let (all, gift): (i64, i64) = (r.get(0), r.get(1));
        all > 0 && all == gift
    }))
}

const TEST_ORDER_MESSAGE: &str = "This is a test order (paid with the payment gateway in test mode). No real money moved, so it gets no GST invoice.";
const CANCELLED_ORDER_MESSAGE: &str = "This order is cancelled, so nothing was supplied and it gets no GST invoice.";

/// `noteOnOrder`.
async fn note_on_order(ctx: &Ctx<'_>, order_id: Uuid, body: &str) -> R<()> {
    query_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "order_note" ("id", "store_id", "order_id", "body", "author") values ({}, $1, $2, $3, $4) returning "id""#,
            super::writes::NEW_ID_SQL
        ),
        &[&store(ctx), &order_id, &body, &author(ctx)],
    )
    .await?;
    Ok(())
}

// ---- GST registrations, settings, numbering ----------------------------------------------------

/// What numbering reads of a `SellerRegistration`.
#[derive(Clone)]
struct Issuer {
    id: Uuid,
    prefix: Option<String>,
    state: Option<String>,
}

// rust-api-ok: a fragment; both uses add a where on the id or the default flag
const REG_SELECT: &str = r#"select "gst_registration"."id", "gst_registration"."gstin", "gst_registration"."invoice_prefix", "gst_registration"."cancelled_at" is not null from "gst_registration" inner join "business" on "business"."id" = "gst_registration"."business_id""#;

fn issuer_of(r: &Row) -> (Issuer, bool) {
    let gstin: String = r.get(1);
    // `gstinState`: the state letters of the GSTIN's first two digits.
    let state = konst!("gst_state_by_code").get(gstin.get(..2).unwrap_or("")).and_then(Value::as_str).map(String::from);
    (Issuer { id: r.get(0), prefix: r.get(2), state }, r.get(3))
}

/// `documentRegistration(preferred)` (not allowing cancelled ones).
async fn document_registration(ctx: &Ctx<'_>, preferred: Option<Uuid>) -> R<Option<Issuer>> {
    if let Some(p) = preferred {
        let row = query_opt_c(
            ctx,
            &format!(
                // rust-api-ok: one registration by id
                r#"{REG_SELECT} where "gst_registration"."id" = $1"#
            ),
            &[&p],
        )
        .await?;
        if let Some((iss, cancelled)) = row.as_ref().map(issuer_of) {
            if !cancelled {
                return Ok(Some(iss));
            }
        }
    }
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: the default registration (one; two hand back)
            r#"{REG_SELECT} where "gst_registration"."is_default" = true limit 2"#
        ),
        &[],
    )
    .await?;
    if rows.len() > 1 {
        return Err(back("two default GST registrations"));
    }
    Ok(rows.first().map(|r| issuer_of(r).0))
}

/// `orderIssuer(orderId, preferredId)`.
async fn order_issuer(ctx: &Ctx<'_>, order_id: Uuid, preferred: Option<Uuid>) -> R<Option<Issuer>> {
    if let Some(p) = preferred {
        let found = document_registration(ctx, Some(p)).await?;
        if found.as_ref().is_some_and(|f| f.id == p) {
            return Ok(found);
        }
    }
    let o = query_opt_c(ctx, r#"select "gst_registration_id" from "order" where "order"."id" = $1"#, &[&order_id]).await?;
    let gst: Option<Uuid> = o.and_then(|r| r.get(0));
    document_registration(ctx, gst).await
}

/// `loadSettings` for a store that saved its settings; none saved (the seller comes from the
/// store row) hands back.
async fn saved_settings(ctx: &Ctx<'_>) -> R<Value> {
    let Some(row) = query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "store_id" = $1"#, &[&store(ctx)]).await? else {
        return Err(back("no saved invoice settings: defaults come from the store row"));
    };
    let raw: Value = row.get::<_, Option<Value>>(0).filter(|v| !v.is_null()).unwrap_or(json!({}));
    super::zparse::parse_or(zprog!("invoice_settings"), &raw, &json!({})).map_err(back)
}

/// `gstToken(issuer, settings)`.
fn gst_token(issuer: Option<&Issuer>, settings: &Value) -> String {
    let prefix = issuer.and_then(|i| i.prefix.clone()).filter(|p| !p.is_empty());
    let state = issuer.and_then(|i| i.state.clone()).filter(|s| !s.is_empty());
    let place = || {
        let code = settings.pointer("/seller/stateCode").and_then(Value::as_str).map(|s| super::input::js_trim(s).to_uppercase()).unwrap_or_default();
        let by = konst!("gst_state_by_code");
        let known = !code.is_empty() && by.as_object().is_some_and(|o| o.values().any(|v| v.as_str() == Some(code.as_str()))) && konst!("indian_state_names").get(&code).is_some();
        known.then_some(code)
    };
    prefix.or(state).or_else(place).unwrap_or_default().to_uppercase()
}

/// `financialYear(at)`: (startYear, "26-27").
fn financial_year(at: DateTime<Utc>) -> (i32, String) {
    use chrono::Datelike;
    let ist = at + Duration::minutes(IST_MIN);
    let start = if ist.month() >= 4 { ist.year() } else { ist.year() - 1 };
    (start, format!("{:02}-{:02}", start.rem_euclid(100), (start + 1).rem_euclid(100)))
}

/// `formatSeriesNumber(series, fy, seq, gst)`.
fn format_series(series: &Value, fy_label: &str, seq: i64, gst: &str) -> R<String> {
    let pattern = series["pattern"].as_str().ok_or_else(|| back("series pattern"))?;
    let pad = series["pad"].as_u64().ok_or_else(|| back("series pad"))? as usize;
    if gst.contains('$') {
        return Err(back("a `$` in the GST token (JS replace patterns)"));
    }
    let with_year = pattern.replacen("{FY}", fy_label, 1);
    let prefix = if gst.is_empty() {
        regex::Regex::new(r"\{GST\}[/-]?|[/-]\{GST\}$").expect("gst re").replacen(&with_year, 1, "").to_string()
    } else {
        with_year.replacen("{GST}", gst, 1)
    };
    Ok(format!("{prefix}{seq:0>pad$}"))
}

/// `counterYear(series, fy)`.
fn counter_year(series: &Value, fy: i32) -> i32 {
    if series.get("resetEachYear") == Some(&Value::Bool(false)) {
        0
    } else {
        fy
    }
}

/// `peekNext`.
async fn peek_next(ctx: &Ctx<'_>, gst: Option<Uuid>, series: &str, fy: i32) -> R<i64> {
    let row = query_opt_c(
        ctx,
        r#"select "next"::int8 from "invoice_sequence" where (("invoice_sequence"."gst_registration_id" = $1 or ($1::uuid is null and "invoice_sequence"."gst_registration_id" is null)) and "invoice_sequence"."series_id" = $2 and "invoice_sequence"."fy_start_year" = $3)"#,
        &[&gst, &series, &fy],
    )
    .await?;
    Ok(row.map(|r| r.get(0)).unwrap_or(1))
}

/// `pickSeries(settings.series, 'tax_invoice', ctx)`.
fn pick_series(settings: &Value, export: bool, b2b: bool) -> Option<&Value> {
    settings["series"].as_array()?.iter().find(|x| {
        if x["kind"] != "tax_invoice" {
            return false;
        }
        if x["rule"] == "export" {
            return export;
        }
        if export {
            return false;
        }
        if x["rule"] == "b2b" {
            return b2b;
        }
        true
    })
}

/// `latestIssuedDate`.
async fn latest_issued_date(ctx: &Ctx<'_>, gst: Option<Uuid>, series: &str, fy: i32) -> R<Option<DateTime<Utc>>> {
    let row = query_opt_c(
        ctx,
        r#"select "invoice"."invoice_date" from "invoice" where (("invoice"."gst_registration_id" = $1 or ($1::uuid is null and "invoice"."gst_registration_id" is null)) and "invoice"."series_id" = $2 and "invoice"."status" in ('issued', 'cancelled') and "invoice"."fy_start_year" = $3) order by "invoice"."seq" desc limit 1"#,
        &[&gst, &series, &fy],
    )
    .await?;
    Ok(row.and_then(|r| r.get::<_, Option<DateTime<Utc>>>(0)).map(ms))
}

// ---- Return months -----------------------------------------------------------------------------

/// `getPeriod`: (gstr1FiledAt set, closedAt set).
async fn period_facts(ctx: &Ctx<'_>, period: &str, gst: Option<Uuid>) -> R<(bool, bool)> {
    let row = query_opt_c(
        ctx,
        r#"select "invoice_period"."gstr1_filed_at" is not null, "invoice_period"."closed_at" is not null from "invoice_period" where ("invoice_period"."store_id" = $1 and ("invoice_period"."gst_registration_id" = $2 or ($2::uuid is null and "invoice_period"."gst_registration_id" is null)) and "invoice_period"."period" = $3)"#,
        &[&store(ctx), &gst, &period],
    )
    .await?;
    Ok(row.map(|r| (r.get(0), r.get(1))).unwrap_or((false, false)))
}

/// `assertPeriodOpen`, its PeriodError mapped to InvoiceError('closed') (a 400).
async fn assert_period_open(ctx: &Ctx<'_>, at: DateTime<Utc>, gst: Option<Uuid>) -> R<()> {
    let period = period_of(at);
    if period_facts(ctx, &period, gst).await?.1 {
        return Err(bad(format!("{} is closed; reopen it or pick a later date", period_label(&period)?)));
    }
    Ok(())
}

/// `assertNotFiled`.
async fn assert_not_filed(ctx: &Ctx<'_>, at: DateTime<Utc>, gst: Option<Uuid>, what: &str) -> R<()> {
    let period = period_of(at);
    if period_facts(ctx, &period, gst).await?.0 {
        return Err(bad(format!(
            "GSTR-1 for {} is marked filed, so {what}. Correct it with an amendment on the GST portal, or unmark the month in Reports if it was not filed yet.",
            period_label(&period)?
        )));
    }
    Ok(())
}

/// Live credit notes on the order (`liveDocuments(order, 'credit_note').length > 0`).
async fn has_live_credit_notes(ctx: &Ctx<'_>, order_id: Uuid) -> R<bool> {
    Ok(query_opt_c(
        ctx,
        r#"select 1 from "invoice" where "invoice"."order_id" = $1 and "invoice"."kind" = 'credit_note' and "invoice"."status" <> 'cancelled' limit 1"#,
        &[&order_id],
    )
    .await?
    .is_some())
}

// ---- gstInvoices.queue.remove ------------------------------------------------------------------

/// `gstInvoices.queue.remove` (`removeFromQueue`): only drafts go.
pub async fn gst_queue_remove(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_queue_remove"), &i)?;
    let ids = super::kit_writes_a::uuids_at(&input, "ids")?;
    require_installed(ctx).await?;
    let gone = query_c(ctx, r#"delete from "invoice" where ("invoice"."id" = any($1) and "invoice"."status" = 'draft') returning "invoice"."id""#, &[&ids]).await?;
    let out = V::obj().set("removed", gone.len() as i64).build();
    record_change(ctx, "gstInvoices.queue.remove", &i, &out).await;
    Ok(out)
}

// ---- gstInvoices.queue.add ---------------------------------------------------------------------

/// The invoice of a parcel (`existing(order, 'tax_invoice', parcel)`): (status). `parcel` None is
/// any parcel (TS `undefined`); Some(None) is the order-level invoice.
async fn existing_status(ctx: &Ctx<'_>, order_id: Uuid, parcel: Option<Option<Uuid>>) -> R<Option<String>> {
    let row = match parcel {
        None => {
            query_opt_c(
                ctx,
                r#"select "invoice"."status" from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'tax_invoice' and "invoice"."status" <> 'cancelled') order by "invoice"."created_at", "invoice"."id" limit 1"#,
                &[&order_id],
            )
            .await?
        }
        Some(p) => {
            query_opt_c(
                ctx,
                r#"select "invoice"."status" from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'tax_invoice' and "invoice"."status" <> 'cancelled' and ("invoice"."fulfillment_order_id" = $2 or ($2::uuid is null and "invoice"."fulfillment_order_id" is null))) order by "invoice"."created_at", "invoice"."id" limit 1"#,
                &[&order_id, &p],
            )
            .await?
        }
    };
    Ok(row.map(|r| r.get(0)))
}

/// `gstInvoices.queue.add`: orders checked, refused and counted as TS does; an order that would
/// get a new queued draft hands back (the draft is built from the order, `orderSnapshot`).
pub async fn gst_queue_add(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_queue_add"), &i)?;
    let order_ids: Vec<String> = input["orderIds"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from)).collect();
    let numbers: Vec<i64> = input["orderNumbers"].as_array().into_iter().flatten().map(|x| x.as_i64().ok_or_else(|| back("input: orderNumbers"))).collect::<R<_>>()?;
    let skip_ineligible = input["skipIneligible"].as_bool().unwrap_or(false);
    require_installed(ctx).await?;
    // `orderIdsByNumber`.
    let (by_number, missing_numbers): (Vec<String>, Vec<i64>) = if numbers.is_empty() {
        (vec![], vec![])
    } else {
        let n32: Vec<i32> = numbers.iter().map(|n| i32::try_from(*n).map_err(|_| back("an order number past a Postgres integer"))).collect::<R<_>>()?;
        let rows = query_c(ctx, r#"select "order"."id", "order"."number" from "order" where "order"."number" = any($1) limit 200"#, &[&n32]).await?;
        if rows.len() > 1 {
            // Drizzle's `inArray` gives no order; which order is checked first decides which
            // refusal shows. One match is safe.
            return Err(back("several orders by number (TS reads them in no fixed order)"));
        }
        let found: HashSet<i64> = rows.iter().map(|r| r.get::<_, i32>(1) as i64).collect();
        (rows.iter().map(|r| r.get::<_, Uuid>(0).to_string()).collect(), numbers.iter().copied().filter(|n| !found.contains(n)).collect())
    };
    let mut settings: Option<Value> = None;
    let (mut skipped, mut already_queued, mut already_invoiced) = (0i64, 0i64, 0i64);
    for raw_id in order_ids.iter().chain(by_number.iter()) {
        let order_id = uuid_of(raw_id)?;
        if skip_ineligible {
            let (test, cancelled) = order_flags(ctx, order_id).await?;
            if test || cancelled || sold_only_gift_cards(ctx, order_id).await? {
                skipped += 1;
                continue;
            }
        }
        // `enqueueOrderParcels(..., 'manual')`.
        let mine = query_opt_c(ctx, r#"select "order"."status" from "order" where ("order"."id" = $1 and "order"."store_id" = $2)"#, &[&order_id, &store(ctx)]).await?;
        let Some(mine) = mine else { return Err(missing(format!("order {raw_id} not found"))) };
        let (test, cancelled) = order_flags(ctx, order_id).await?;
        if test {
            return Err(bad(TEST_ORDER_MESSAGE));
        }
        if cancelled {
            return Err(bad(CANCELLED_ORDER_MESSAGE));
        }
        if settings.is_none() {
            settings = Some(super::gst_document::invoice_settings_or_default(ctx).await?);
        }
        if sold_only_gift_cards(ctx, order_id).await? {
            return Err(bad("This order only sold gift cards. A gift card is a voucher: GST is charged when it is redeemed, so there is no tax invoice at sale."));
        }
        // `invoiceParcels`: `ensureFulfillmentOrders` makes parcels for an open order without any.
        let status: String = mine.get(0);
        let any_parcel = query_opt_c(ctx, r#"select 1 from "fulfillment_order" where "fulfillment_order"."order_id" = $1 limit 1"#, &[&order_id]).await?.is_some();
        if status != "draft" && !any_parcel {
            return Err(back("the order has no parcels yet (ensureFulfillmentOrders makes them)"));
        }
        let parcels: Vec<Option<Uuid>> = query_c(
            ctx,
            r#"select "fulfillment_order"."id" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" <> 'cancelled') order by "fulfillment_order"."position" asc limit 100"#,
            &[&order_id],
        )
        .await?
        .iter()
        .map(|r| Some(r.get::<_, Uuid>(0)))
        .collect();
        let targets = if parcels.is_empty() { vec![None] } else { parcels };
        let mut queued: Vec<String> = vec![];
        for parcel in targets {
            if let Some(prior) = existing_status(ctx, order_id, Some(parcel)).await? {
                queued.push(prior);
                continue;
            }
            let billed = if parcel.is_some() {
                existing_status(ctx, order_id, Some(None)).await?
            } else {
                query_opt_c(
                    ctx,
                    r#"select "invoice"."status" from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'issued') limit 1"#,
                    &[&order_id],
                )
                .await?
                .map(|r| r.get::<_, String>(0))
            };
            if billed.as_deref() == Some("issued") {
                queued.push("issued".into());
                continue;
            }
            let enabled = settings.as_ref().and_then(|s| s.pointer("/documents/tax_invoice/enabled")).and_then(Value::as_bool);
            match enabled {
                Some(false) => return Err(bad("Tax invoices are switched off in the GST invoices settings")),
                Some(true) => return Err(back("a new queued draft is built from the order (orderSnapshot)")),
                None => return Err(back("invoice settings: documents.tax_invoice.enabled")),
            }
        }
        if !queued.is_empty() {
            if queued.iter().all(|s| s == "issued") {
                already_invoiced += 1;
            } else {
                already_queued += 1;
            }
        }
    }
    let out = V::obj()
        .set("added", 0i64)
        .set("skipped", skipped)
        .set("alreadyQueued", already_queued)
        .set("alreadyInvoiced", already_invoiced)
        .set("missing", V::A(missing_numbers.into_iter().map(V::I).collect()))
        .build();
    record_change(ctx, "gstInvoices.queue.add", &i, &out).await;
    Ok(out)
}

// ---- gstInvoices.queue.preview / queue.issue (`issueDrafts`) -----------------------------------

/// Rule 46 proviso: what a B2C invoice of ₹50,000 or more still needs (`rule46Missing`).
fn rule46_missing(doc: &Value) -> Vec<&'static str> {
    let buyer = &doc["buyer"];
    let total = doc.pointer("/totals/totalPaise").and_then(Value::as_f64).unwrap_or(0.0);
    if truthy(buyer.get("gstin")) || total < 5_000_000.0 {
        return vec![];
    }
    let name = buyer["name"].as_str().unwrap_or("");
    let mut out = vec![];
    if super::input::js_trim(name).is_empty() || name == "Customer" {
        out.push("name");
    }
    if buyer["address"].as_array().is_none_or(|a| a.is_empty()) {
        out.push("delivery address");
    }
    if !truthy(buyer.get("state")) {
        out.push("state");
    }
    out
}

/// `issueDrafts`: with `commit` false the numbers a batch would get (nothing written); with
/// `commit` true every refusal of the first item is answered, then the call hands back (issuing
/// builds each invoice from the order again, `orderSnapshot`).
async fn issue_drafts(ctx: &Ctx<'_>, input: &Value, commit: bool) -> R<V> {
    let mut items: Vec<(Uuid, DateTime<Utc>, usize)> = vec![];
    for (k, it) in input["items"].as_array().into_iter().flatten().enumerate() {
        let id = super::kit_writes_a::uuid_at(it, "id")?;
        items.push((id, date_of(&it["invoiceDate"])?, k));
    }
    let now = now();
    let ids: Vec<Uuid> = items.iter().map(|x| x.0).collect();
    let rows = if ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            &format!(
                // rust-api-ok: fixed column list; at most 200 ids (the batch cap)
                r#"select {INV_COLS} from "invoice" where "invoice"."id" = any($1)"#
            ),
            &[&ids],
        )
        .await?
    };
    let by_id: HashMap<Uuid, Inv> = rows.iter().map(|r| inv_of(r).map(|v| (v.id, v))).collect::<R<_>>()?;
    if !by_id.is_empty() {
        let keys: Vec<Uuid> = by_id.keys().copied().collect();
        let stale = query_opt_c(
            ctx,
            r#"select "invoice"."id" from "invoice" where ("invoice"."id" = any($1) and exists (select 1 from "invoice" as done where done.order_id = "invoice"."order_id" and done.kind = 'tax_invoice' and done.status = 'issued' and (done.fulfillment_order_id is null or "invoice"."fulfillment_order_id" is null or done.fulfillment_order_id = "invoice"."fulfillment_order_id"))) limit 1"#,
            &[&keys],
        )
        .await?;
        if stale.is_some() {
            return Err(bad("This order already has an issued GST invoice for these goods, so it is not issued again."));
        }
    }
    let order_ids: Vec<Uuid> = by_id.values().map(|r| r.order_id).collect::<HashSet<_>>().into_iter().collect();
    let numbers: HashMap<Uuid, i64> = if order_ids.is_empty() {
        HashMap::new()
    } else {
        query_c(ctx, r#"select "order"."id", "order"."number" from "order" where "order"."id" = any($1) limit 200"#, &[&order_ids])
            .await?
            .iter()
            .map(|r| (r.get::<_, Uuid>(0), r.get::<_, i32>(1) as i64))
            .collect()
    };
    let number_of = |id: &Uuid| by_id.get(id).and_then(|r| numbers.get(&r.order_id)).copied().unwrap_or(0);
    items.sort_by(|a, b| {
        ist_day_start_ms(a.1)
            .cmp(&ist_day_start_ms(b.1))
            .then(number_of(&a.0).cmp(&number_of(&b.0)))
            .then(a.1.timestamp_millis().cmp(&b.1.timestamp_millis()))
            .then(a.2.cmp(&b.2))
    });
    let settings = saved_settings(ctx).await?;
    if commit {
        advisory_lock(ctx, &issue_lock_key(ctx)).await?;
    }
    let mut last_date: HashMap<String, Option<DateTime<Utc>>> = HashMap::new();
    let mut peek: HashMap<String, i64> = HashMap::new();
    let mut plan: Vec<V> = vec![];
    for (id, at, _) in &items {
        let row = by_id.get(id).filter(|r| r.kind == "tax_invoice" && r.status == "draft");
        let Some(row) = row else { return Err(bad("Only queued drafts can be issued")) };
        if order_flags(ctx, row.order_id).await?.0 {
            return Err(bad(TEST_ORDER_MESSAGE));
        }
        if at.timestamp_millis() > now.timestamp_millis() + 60_000 {
            return Err(bad("An invoice cannot be dated in the future"));
        }
        let issuer = order_issuer(ctx, row.order_id, row.gst).await?;
        let registration = issuer.as_ref().map(|x| x.id);
        assert_period_open(ctx, *at, registration).await?;
        let draft = snapshot_of(&row.snapshot)?;
        let missing_parts = rule46_missing(&draft);
        if !missing_parts.is_empty() {
            let name = draft.pointer("/order/name").and_then(Value::as_str).unwrap_or("");
            return Err(bad(format!(
                "Order {name} is ₹50,000 or more to an unregistered buyer; add the buyer's {} first",
                missing_parts.join(", ")
            )));
        }
        if commit {
            return Err(back("issuing builds each invoice from the order again (orderSnapshot)"));
        }
        let export = !draft["exportSupply"].is_null();
        let b2b = truthy(draft.pointer("/buyer/gstin"));
        let Some(series) = pick_series(&settings, export, b2b) else {
            let name = draft.pointer("/order/name").and_then(Value::as_str).unwrap_or("");
            return Err(bad(format!("No invoice series matches order {name}")));
        };
        let sid = series["id"].as_str().ok_or_else(|| back("series id"))?;
        let (fy, fy_label) = financial_year(*at);
        let reg_key = registration.map(|u| u.to_string()).unwrap_or_default();
        let key = format!("{reg_key}:{sid}:{fy}");
        if !last_date.contains_key(&key) {
            let latest = latest_issued_date(ctx, registration, sid, fy).await?;
            last_date.insert(key.clone(), latest);
        }
        if let Some(Some(latest)) = last_date.get(&key) {
            if at.timestamp_millis() < ist_day_start_ms(*latest) {
                return Err(bad(format!(
                    "Invoice dates must not go back past the last issued invoice ({})",
                    &iso(latest)[..10]
                )));
            }
        }
        let year = counter_year(series, fy);
        let counter = format!("{reg_key}:{sid}:{year}");
        let next = match peek.get(&counter) {
            Some(n) => *n,
            None => peek_next(ctx, registration, sid, year).await?,
        };
        peek.insert(counter, next + 1);
        let number = format_series(series, &fy_label, next, &gst_token(issuer.as_ref(), &settings))?;
        plan.push(V::obj().set("id", row.id.to_string()).set("number", number).set("invoiceDate", V::Date(*at)).build());
        last_date.insert(key, Some(*at));
    }
    Ok(V::A(plan))
}

/// `gstInvoices.queue.preview`: the numbers a batch would get. Nothing is written.
pub async fn gst_queue_preview(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_issue_batch"), &i)?;
    require_installed(ctx).await?;
    issue_drafts(ctx, &input, false).await
}

/// `gstInvoices.queue.issue`: refusals answered here; issuing hands back.
pub async fn gst_queue_issue(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_issue_batch"), &i)?;
    require_installed(ctx).await?;
    issue_drafts(ctx, &input, true).await
}

// ---- Already invoiced (record-external.ts, record-without-details.ts, undo-external.ts) --------

/// `recordWithoutDetails`: Ok(Err(reason)) is its InvoiceError (a 400, or a skipped row).
async fn record_without_details(ctx: &Ctx<'_>, id: Uuid, at: DateTime<Utc>) -> R<Result<Uuid, String>> {
    advisory_lock(ctx, &issue_lock_key(ctx)).await?;
    let row = invoice_row(ctx, id, false).await?;
    let Some(row) = row.filter(|r| r.kind == "tax_invoice" && r.status == "draft") else {
        return Ok(Err("Only an order waiting in the queue can be marked invoiced".into()));
    };
    let (test, cancelled) = order_flags(ctx, row.order_id).await?;
    if test {
        return Ok(Err("This is a test order; it gets no GST invoice".into()));
    }
    if cancelled {
        return Ok(Err("This order is cancelled; it gets no GST invoice".into()));
    }
    let updated = query_opt_c(
        ctx,
        r#"update "invoice" set "status" = 'issued', "source" = 'external', "number" = null, "series_id" = null, "seq" = null, "fy_start_year" = null, "invoice_date" = null, "issued_at" = $2, "pdf_status" = 'none', "pdf_error" = null, "reported_period" = null, "updated_at" = $2 where "invoice"."id" = $1 returning "invoice"."id""#,
        &[&row.id, &at],
    )
    .await?;
    if updated.is_none() {
        return Ok(Err("Invoice not found".into()));
    }
    note_on_order(
        ctx,
        row.order_id,
        &format!("Marked as already invoiced outside {BRAND}, without the invoice's number or date. Reported in the previous system's GST returns, not in {BRAND}'s."),
    )
    .await?;
    Ok(Ok(row.id))
}

/// `checkDocumentNumber` → the refusal text, or None.
fn number_problem(number: &str) -> Option<&'static str> {
    if number.is_empty() {
        return Some("Type the invoice number");
    }
    if !number.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'/' || b == b'-') {
        return Some("Invoice numbers use only letters, digits, / and -");
    }
    if number.len() > 16 {
        return Some("Invoice numbers can be at most 16 characters");
    }
    None
}

/// `gstInvoices.queue.recordExternal` (`recordAlreadyInvoiced`): without number and date it is
/// written here; with both, every refusal is answered and the record itself hands back (it
/// builds the invoice from the order, `orderSnapshot`).
pub async fn gst_record_external(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_record_external"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    let number = input.get("number").and_then(Value::as_str).map(|s| super::input::js_trim(s).to_string()).unwrap_or_default();
    let date = match input.get("invoiceDate") {
        None | Some(Value::Null) => None,
        Some(v) => Some(date_of(v)?),
    };
    require_installed(ctx).await?;
    let now = now();
    match (number.is_empty(), date) {
        (false, Some(at)) => record_external_checks(ctx, id, &number, at, now).await,
        (false, None) => Err(bad("Add the invoice date too, or leave both the number and the date blank")),
        (true, Some(_)) => Err(bad("Add the invoice number too, or leave both the number and the date blank")),
        (true, None) => match record_without_details(ctx, id, now).await? {
            Err(reason) => Err(bad(reason)),
            Ok(done) => {
                let out = V::obj().set("id", done.to_string()).set("number", "").build();
                record_change(ctx, "gstInvoices.queue.recordExternal", &i, &out).await;
                Ok(out)
            }
        },
    }
}

/// `recordExternalInvoice` up to `orderSnapshot`: its refusals, then a hand-back.
async fn record_external_checks(ctx: &Ctx<'_>, id: Uuid, typed: &str, at: DateTime<Utc>, now: DateTime<Utc>) -> R<V> {
    let number = super::input::js_trim(typed).to_uppercase();
    if let Some(p) = number_problem(&number) {
        return Err(bad(p));
    }
    if at.timestamp_millis() > now.timestamp_millis() + 60_000 {
        return Err(bad("An invoice cannot be dated in the future"));
    }
    advisory_lock(ctx, &issue_lock_key(ctx)).await?;
    let row = invoice_row(ctx, id, false).await?;
    let Some(row) = row.filter(|r| r.kind == "tax_invoice" && r.status == "draft") else {
        return Err(bad("Only an order waiting in the queue can be marked invoiced"));
    };
    let (test, cancelled) = order_flags(ctx, row.order_id).await?;
    if test {
        return Err(bad("This is a test order; it gets no GST invoice"));
    }
    if cancelled {
        return Err(bad("This order is cancelled; it gets no GST invoice"));
    }
    let issuer = order_issuer(ctx, row.order_id, row.gst).await?;
    let registration = issuer.as_ref().map(|x| x.id);
    assert_period_open(ctx, at, registration).await?;
    assert_not_filed(ctx, at, registration, "an invoice cannot be recorded into it").await?;
    let (fy, fy_label) = financial_year(at);
    let taken = query_opt_c(
        ctx,
        r#"select "invoice"."snapshot" from "invoice" where (("invoice"."gst_registration_id" = $1 or ($1::uuid is null and "invoice"."gst_registration_id" is null)) and "invoice"."fy_start_year" = $2 and "invoice"."number" = $3) limit 1"#,
        &[&registration, &fy, &number],
    )
    .await?;
    if let Some(t) = taken {
        let raw: Value = t.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
        let on = match super::zparse::safe_parse(zprog!("document_snapshot"), &raw) {
            Ok(Some(doc)) => format!(" (order {})", doc.pointer("/order/name").and_then(Value::as_str).unwrap_or("")),
            Ok(None) => String::new(),
            Err(why) => return Err(back(why)),
        };
        return Err(bad(format!(
            "{number} is already used by another invoice{on} of this GST number in FY {fy_label}. Check the number and try again."
        )));
    }
    Err(back("recording builds the invoice from the order (orderSnapshot)"))
}

/// `gstInvoices.queue.recordExternalMany` (`recordManyWithoutDetails`).
pub async fn gst_record_external_many(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_record_many"), &i)?;
    let raw_ids: Vec<String> = input["ids"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from)).collect();
    require_installed(ctx).await?;
    let now = now();
    let mut seen: HashSet<String> = HashSet::new();
    let (mut recorded, mut skipped) = (0i64, Vec::<V>::new());
    for raw in raw_ids {
        if !seen.insert(raw.clone()) {
            continue;
        }
        match record_without_details(ctx, uuid_of(&raw)?, now).await? {
            Ok(_) => recorded += 1,
            Err(reason) => skipped.push(V::obj().set("id", raw).set("reason", reason).build()),
        }
    }
    let out = V::obj().set("recorded", recorded).set("skipped", V::A(skipped)).build();
    record_change(ctx, "gstInvoices.queue.recordExternalMany", &i, &out).await;
    Ok(out)
}

/// `gstInvoices.queue.undoExternal` (`undoExternalInvoice`): refusals here; putting the draft back
/// (rebuilt from the order, `orderSnapshot`) hands back.
pub async fn gst_undo_external(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_id_only"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    require_installed(ctx).await?;
    advisory_lock(ctx, &issue_lock_key(ctx)).await?;
    let Some(row) = invoice_row(ctx, id, false).await? else { return Err(missing("Invoice not found")) };
    if row.kind != "tax_invoice" || row.status != "issued" || row.source != "external" {
        return Err(bad("Only an invoice recorded with \"Already invoiced\" can be undone"));
    }
    if let Some(p) = row.reported_period.as_deref().filter(|p| !p.is_empty()) {
        let n = row.number.as_deref().unwrap_or("null");
        return Err(bad(format!("{n} is reported in GSTR-1 for {p}, so it cannot be undone")));
    }
    if let Some(at) = row.invoice_date {
        assert_not_filed(ctx, at, row.gst, "it cannot be undone").await?;
        assert_period_open(ctx, at, row.gst).await?;
    }
    if has_live_credit_notes(ctx, row.order_id).await? {
        let n = row.number.as_deref().unwrap_or("This order");
        return Err(bad(format!("{n} has credit notes against its order, so it cannot be undone")));
    }
    if order_flags(ctx, row.order_id).await?.1 {
        return Err(bad("This order is cancelled, so it cannot go back to the queue. Cancel the invoice instead."));
    }
    Err(back("undo rebuilds the queued draft from the order (orderSnapshot)"))
}

// ---- Make PDF on a recorded invoice (recorded-pdf.ts) ------------------------------------------

/// `recordedPdfProblem`.
fn recorded_pdf_problem(row: &Inv) -> Option<String> {
    let name = row.number.clone().unwrap_or_else(|| "This invoice".into());
    if row.kind != "tax_invoice" {
        return Some("Only a tax invoice gets a PDF this way".into());
    }
    if row.source != "external" {
        return Some(format!("{name} was issued in {BRAND} and already has its PDF"));
    }
    if row.status == "cancelled" {
        return Some(format!("{name} is cancelled. Restore it so it is issued again, then make its PDF."));
    }
    if row.status != "issued" {
        return Some(format!("{name} is not issued yet"));
    }
    if row.number.as_deref().is_none_or(str::is_empty) || row.invoice_date.is_none() {
        return Some("This invoice was recorded without its number and date, so a PDF cannot print them. Undo it and record it again with both.".into());
    }
    if row.pdf_status != "none" {
        return Some(format!("{name} already has a PDF made in {BRAND}"));
    }
    None
}

/// `planOf` up to `orderSnapshot`.
async fn recorded_pdf_plan(ctx: &Ctx<'_>, id: Uuid) -> R<V> {
    let Some(row) = invoice_row(ctx, id, false).await? else { return Err(missing("Invoice not found")) };
    if let Some(p) = recorded_pdf_problem(&row) {
        return Err(bad(p));
    }
    Err(back("Make PDF works the order out again (orderSnapshot)"))
}

/// `gstInvoices.recordedPdfCheck`: refusals here; the figures hand back.
pub async fn gst_recorded_pdf_check(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_id_only"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    require_installed(ctx).await?;
    recorded_pdf_plan(ctx, id).await
}

/// `gstInvoices.makeRecordedPdf`: refusals here; drawing the PDF hands back.
pub async fn gst_make_recorded_pdf(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_make_recorded_pdf"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    require_installed(ctx).await?;
    recorded_pdf_plan(ctx, id).await
}

// ---- Delivery challans (challan.ts) ------------------------------------------------------------

/// `CHALLAN_REFUSALS` (copied from kit_batch14.rs).
fn challan_refusal(block: &str) -> &'static str {
    match block {
        "not_open" => "A draft or cancelled order sends nothing, so it gets no delivery challan.",
        "test" => "This is a test order, so it gets no delivery challan.",
        "paid" => "The customer paid for this order. A delivery challan here is only for goods sent free.",
        "invoiced" => "This order already has a GST invoice, and the goods go with that.",
        "has_challan" => "This order already has a delivery challan. Cancel it first to make a new one.",
        "no_goods" => "This order has no goods to send.",
        "not_india" => "A delivery challan needs a delivery address in India.",
        _ => "This order ships from more than one GST number. A delivery challan covers one sender only.",
    }
}

/// `challanBlocks(tx, storeId, [orderId]).get(orderId)` (copied from kit_batch14.rs): None = not
/// this store's order.
async fn challan_block(ctx: &Ctx<'_>, order_id: Uuid) -> R<Option<Option<&'static str>>> {
    let row = query_opt_c(
        ctx,
        r#"select "order"."status", "order"."is_test", "order"."total_paise", "order"."carried_over_paise", "address"."country", exists (select 1 from "invoice" where "invoice"."order_id" = "order"."id" and "invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'issued'), exists (select 1 from "delivery_challan" where "delivery_challan"."order_id" = "order"."id" and "delivery_challan"."status" = 'issued'), exists (select 1 from "order_line" where "order_line"."order_id" = "order"."id" and "order_line"."quantity" > 0 and not "order_line"."gift_card"), (select count(distinct "fulfillment_order"."gst_registration_id") from "fulfillment_order" where "fulfillment_order"."order_id" = "order"."id" and "fulfillment_order"."status" <> 'cancelled')::int from "order" left join "address" on "address"."id" = "order"."shipping_address_id" where "order"."store_id" = $1 and "order"."id" = $2"#,
        &[&store(ctx), &order_id],
    )
    .await?;
    let Some(r) = row else { return Ok(None) };
    let status: String = r.get(0);
    let carried: Option<i32> = r.get(3);
    let country: Option<String> = r.get(4);
    let block = if status == "draft" || status == "cancelled" {
        Some("not_open")
    } else if r.get::<_, bool>(1) {
        Some("test")
    } else if r.get::<_, bool>(5) {
        Some("invoiced")
    } else if r.get::<_, bool>(6) {
        Some("has_challan")
    } else if r.get::<_, i32>(2) > carried.unwrap_or(0) {
        Some("paid")
    } else if !r.get::<_, bool>(7) {
        Some("no_goods")
    } else if country.map(|c| c.to_uppercase()).as_deref() != Some("IN") {
        Some("not_india")
    } else if r.get::<_, i32>(8) > 1 {
        Some("several_gst")
    } else {
        None
    };
    Ok(Some(block))
}

/// `gstInvoices.challans.make` (`makeChallan`): the live challan answers again; a new one
/// (snapshot from the order, next DC number) hands back after the refusals.
pub async fn gst_challans_make(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_challan_make"), &i)?;
    let raw_order = input["orderId"].as_str().ok_or_else(|| back("input: orderId"))?.to_string();
    let order_id = super::kit_writes_a::uuid_at(&input, "orderId")?;
    require_installed(ctx).await?;
    advisory_lock(ctx, &format!("gst-invoices:{raw_order}:delivery_challan")).await?;
    let live = query_opt_c(
        ctx,
        r#"select "delivery_challan"."id", "delivery_challan"."number" from "delivery_challan" where ("delivery_challan"."order_id" = $1 and "delivery_challan"."status" = 'issued') limit 1"#,
        &[&order_id],
    )
    .await?;
    if let Some(l) = live {
        let out = V::obj().set("id", l.get::<_, Uuid>(0).to_string()).set("number", l.get::<_, String>(1)).set("created", false).build();
        record_change(ctx, "gstInvoices.challans.make", &i, &out).await;
        return Ok(out);
    }
    match challan_block(ctx, order_id).await? {
        None => Err(missing("Order not found")),
        Some(Some(b)) => Err(bad(challan_refusal(b))),
        Some(None) => Err(back("a new delivery challan is built from the order (orderSnapshot, buildChallan)")),
    }
}

/// `gstInvoices.challans.cancel` (`cancelChallan`): twice is fine.
pub async fn gst_challans_cancel(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_id_only"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    require_installed(ctx).await?;
    let at = now();
    let by = author(ctx);
    query_c(
        ctx,
        r#"update "delivery_challan" set "status" = 'cancelled', "cancelled_at" = $2, "cancelled_by" = $3 where ("delivery_challan"."id" = $1 and "delivery_challan"."status" = 'issued') returning "delivery_challan"."id""#,
        &[&id, &at, &by],
    )
    .await?;
    let row = query_opt_c(ctx, r#"select "delivery_challan"."id", "delivery_challan"."number" from "delivery_challan" where "delivery_challan"."id" = $1"#, &[&id]).await?;
    let Some(row) = row else { return Err(missing("Delivery challan not found")) };
    let out = V::obj().set("id", row.get::<_, Uuid>(0).to_string()).set("number", row.get::<_, String>(1)).build();
    record_change(ctx, "gstInvoices.challans.cancel", &i, &out).await;
    Ok(out)
}

/// `gstInvoices.challans.download` (`challanPdf`): a missing challan here; the PDF (drawn from
/// its snapshot) hands back.
pub async fn gst_challans_download(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_id_only"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    require_installed(ctx).await?;
    if query_opt_c(ctx, r#"select 1 from "delivery_challan" where "delivery_challan"."id" = $1"#, &[&id]).await?.is_none() {
        return Err(missing("Delivery challan not found"));
    }
    Err(back("the challan PDF is drawn in TS"))
}

// ---- PDFs (gst-invoices-files.ts) --------------------------------------------------------------

/// `gstInvoices.download`: the refusals here; the stored or drawn PDF hands back.
pub async fn gst_download(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_id_only"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    require_installed(ctx).await?;
    let Some(row) = invoice_row(ctx, id, false).await? else { return Err(missing("Document not found")) };
    if !has_pdf(&row.source, &row.pdf_status) {
        let n = row.number.as_deref().unwrap_or("This invoice");
        return Err(bad(format!("{n} was issued outside {BRAND}, so there is no PDF here")));
    }
    Err(back("the invoice PDF is read from storage or drawn in TS"))
}

/// `selectedIds` + how many of them have a PDF (as `checkBulkPdfs` reads them).
async fn selection_with_pdf(ctx: &Ctx<'_>, sel: &Value) -> R<i64> {
    let ids: Vec<String> = if let Some(a) = sel.get("ids").and_then(Value::as_array) {
        a.iter().filter_map(|x| x.as_str().map(String::from)).collect()
    } else {
        let f = In::new(sel.get("filter").cloned().unwrap_or(json!({})));
        let mut s = super::order_where::Sql::default();
        let w = super::kit_batch4::gst_doc_filter(&f, &mut s).map_err(|e| match e {
            Out::Err(_) => back("filter: refused (TS answers)"),
            other => other,
        })?;
        let rows = query_c(
            ctx,
            &format!(
                // rust-api-ok: at most 201 ids (the 200 cap + 1 to see a tie at the edge)
                r#"select "id"::text, coalesce("invoice_date"::text, '') from "invoice" where {w} order by "invoice"."invoice_date" limit 201"#
            ),
            &s.refs(),
        )
        .await?;
        if rows.len() > 200 && rows[199].get::<_, String>(1) == rows[200].get::<_, String>(1) {
            return Err(back("the 200 cap falls between equal invoice dates"));
        }
        rows.iter().take(200).map(|r| r.get(0)).collect()
    };
    if ids.is_empty() {
        return Ok(0);
    }
    let r = query_opt_c(
        ctx,
        r#"select (count(*) filter (where "source" <> 'external' or "pdf_status" <> 'none'))::int8 from "invoice" where "invoice"."id"::text = any($1)"#,
        &[&ids],
    )
    .await?;
    Ok(r.map(|r| r.get(0)).unwrap_or(0))
}

/// `bulkDownload` / `bulkPrint`: behind `heavy('bulk')`. Only an answer Rust gives (not installed,
/// or no selected document has a PDF) takes the budget hit here; everything else hands back
/// before it, so TS records the hit once.
async fn bulk_pdfs(ctx: &Ctx<'_>, i: &In, what: &str) -> R<V> {
    let sel = parse_in(zprog!("in_gst_check_bulk_pdfs"), i)?;
    if !super::kit_batch4::app_entry(ctx, "gst-invoices").await?.0 {
        super::heavy::heavy(ctx, "bulk").await?;
        return Err(installed_first());
    }
    if selection_with_pdf(ctx, &sel).await? == 0 {
        super::heavy::heavy(ctx, "bulk").await?;
        return Err(bad("None of the selected invoices has a PDF. Recorded invoices need Make PDF first."));
    }
    Err(back(format!("{what} (PDFs read or drawn in TS)")))
}

/// `gstInvoices.bulkDownload`: refusals here; the zip hands back.
pub async fn gst_bulk_download(ctx: &Ctx<'_>, i: In) -> R<V> {
    bulk_pdfs(ctx, &i, "a zip of PDFs").await
}

/// `gstInvoices.bulkPrint`: refusals here; the merged PDF hands back.
pub async fn gst_bulk_print(ctx: &Ctx<'_>, i: In) -> R<V> {
    bulk_pdfs(ctx, &i, "one merged PDF").await
}

// ---- Edit invoice (edit-invoice.ts, invoice-date.ts, restore-invoice.ts) -----------------------

struct EditLock {
    reason: Option<&'static str>,
    period: String,
    due: DateTime<Utc>,
}

/// `editLockOf` with the row judged under `status`.
fn edit_lock_of(row: &Inv, status: &str, filed: bool, closed: bool, credited: bool, now: DateTime<Utc>) -> R<EditLock> {
    let at = row.invoice_date.unwrap_or(row.issued_at);
    let period = period_of(at);
    let due = period_bounds(&period)?.1 + Duration::days(10);
    let irn = row.snapshot.get("einvoice").filter(|e| e.is_object()).and_then(|e| e.get("irn"));
    let reason = if row.kind != "tax_invoice" {
        Some("not_tax_invoice")
    } else if status == "cancelled" {
        Some("cancelled")
    } else if status != "issued" {
        Some("not_issued")
    } else if row.source == "external" {
        Some("external")
    } else if truthy(irn) {
        Some("irn")
    } else if row.reported_period.as_deref().is_some_and(|p| !p.is_empty()) || filed {
        Some("filed")
    } else if closed {
        Some("closed")
    } else if now.timestamp_millis() >= due.timestamp_millis() + DAY_MS {
        Some("due_passed")
    } else if credited {
        Some("credited")
    } else {
        None
    };
    Ok(EditLock { reason, period, due })
}

/// `hasCreditNote`: a live credit note whose `original` is this number.
async fn has_credit_note(ctx: &Ctx<'_>, row: &Inv) -> R<bool> {
    let Some(number) = row.number.as_deref().filter(|n| !n.is_empty()) else { return Ok(false) };
    Ok(query_opt_c(
        ctx,
        r#"select "invoice"."id" from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'credit_note' and "invoice"."status" <> 'cancelled' and "invoice"."snapshot" -> 'original' ->> 'number' = $2) limit 1"#,
        &[&row.order_id, &number],
    )
    .await?
    .is_some())
}

/// `invoiceEditLock` (the row judged under `status`).
async fn invoice_edit_lock(ctx: &Ctx<'_>, row: &Inv, status: &str, now: DateTime<Utc>) -> R<EditLock> {
    let at = row.invoice_date.unwrap_or(row.issued_at);
    let (filed, closed) = period_facts(ctx, &period_of(at), row.gst).await?;
    let credited = has_credit_note(ctx, row).await?;
    edit_lock_of(row, status, filed, closed, credited, now)
}

/// `LOCK_MESSAGES` of edit-invoice.ts.
fn edit_lock_message(reason: &str, period: &str) -> String {
    match reason {
        "not_tax_invoice" => "Only a tax invoice can be edited".into(),
        "not_issued" => "A queued invoice is issued from the order as it is".into(),
        "cancelled" => "This invoice is cancelled".into(),
        "external" => "This invoice was issued in another billing system; correct it there".into(),
        "irn" => "An e-invoice with an IRN cannot be edited; cancel it on the IRP or issue a credit note".into(),
        "filed" => format!("{period} is marked filed; issue a credit note instead"),
        "closed" => format!("{period} is closed; reopen it to edit this invoice"),
        "due_passed" => format!("The GSTR-1 due date for {period} has passed; issue a credit note instead"),
        _ => "A credit note is issued against this invoice; edit or cancel that first".into(),
    }
}

fn lock_v(l: &EditLock) -> V {
    V::obj().set("editable", l.reason.is_none()).set("reason", l.reason).set("period", l.period.clone()).set("dueDate", iso(&l.due)).build()
}

/// `editableOf(doc)`.
fn editable_of(doc: &Value) -> V {
    let lines: Vec<&Value> = doc["lines"].as_array().map(|a| a.iter().collect()).unwrap_or_default();
    let is_charge = |l: &Value| truthy(l.get("charge"));
    let goods: Vec<V> = lines
        .iter()
        .filter(|l| !is_charge(**l))
        .map(|l| V::obj().set("quantity", l["quantity"].clone()).set("unitPricePaise", l["unitPricePaise"].clone()).set("discountPaise", l["discountPaise"].clone()).build())
        .collect();
    let charges: Vec<V> = lines.iter().filter(|l| is_charge(**l)).map(|l| V::obj().set("amountPaise", l["grossPaise"].clone()).build()).collect();
    let buyer = &doc["buyer"];
    let code = |v: &Value| v.get("code").filter(|c| !c.is_null()).cloned();
    let place = doc.get("placeOfSupply").filter(|p| !p.is_null()).and_then(code).or_else(|| buyer.get("state").filter(|s| !s.is_null()).and_then(code)).unwrap_or(json!(""));
    V::obj()
        .set("lines", V::A(goods))
        .set("charges", V::A(charges))
        .set(
            "buyer",
            V::obj().set("name", buyer["name"].clone()).set("address", buyer["address"].clone()).set("gstin", buyer.get("gstin").cloned().unwrap_or(Value::Null)).set("placeOfSupply", place).build(),
        )
        .build()
}

/// `invoiceDateWindow`: the days the invoice may move to; None outside a series.
async fn date_window(ctx: &Ctx<'_>, row: &Inv, now: DateTime<Utc>) -> R<V> {
    let (Some(series), Some(seq), Some(fy)) = (row.series_id.as_deref(), row.seq, row.fy_start_year) else { return Ok(V::Null) };
    if series.is_empty() {
        return Ok(V::Null);
    }
    let same = r#"("invoice"."gst_registration_id" = $1 or ($1::uuid is null and "invoice"."gst_registration_id" is null)) and "invoice"."series_id" = $2 and "invoice"."fy_start_year" = $3 and "invoice"."status" in ('issued', 'cancelled') and "invoice"."seq" is not null"#;
    let lower = query_opt_c(
        ctx,
        &format!(
            // rust-api-ok: fixed condition; one row
            r#"select "invoice"."number", coalesce("invoice"."invoice_date", "invoice"."issued_at") from "invoice" where ({same} and "invoice"."seq" < $4) order by "invoice"."seq" desc limit 1"#
        ),
        &[&row.gst, &series, &fy, &seq],
    )
    .await?;
    let higher = query_opt_c(
        ctx,
        &format!(
            // rust-api-ok: fixed condition; one row
            r#"select "invoice"."number", coalesce("invoice"."invoice_date", "invoice"."issued_at") from "invoice" where ({same} and "invoice"."seq" > $4) order by "invoice"."seq" asc limit 1"#
        ),
        &[&row.gst, &series, &fy, &seq],
    )
    .await?;
    let side = |r: &Option<Row>| r.as_ref().map(|r| (r.get::<_, Option<String>>(0), ms(r.get::<_, DateTime<Utc>>(1))));
    let (before, after) = (side(&lower), side(&higher));
    let today = day_key(now + Duration::milliseconds(60_000));
    let mut from = format!("{fy}-04-01");
    if let Some((_, at)) = &before {
        let d = day_key(*at);
        if d > from {
            from = d;
        }
    }
    let last = format!("{}-03-31", fy + 1);
    let mut to = if last < today { last } else { today };
    if let Some((_, at)) = &after {
        let d = day_key(*at);
        if d < to {
            to = d;
        }
    }
    let n = |x: Option<(Option<String>, DateTime<Utc>)>| match x {
        None => V::Null,
        Some((number, at)) => V::obj().set("number", number).set("at", V::Date(at)).build(),
    };
    Ok(V::obj().set("from", from).set("to", to).set("before", n(before)).set("after", n(after)).set("fyStartYear", fy as i64).build())
}

/// `invoiceRestoreLock` for a cancelled tax invoice.
async fn restore_lock(ctx: &Ctx<'_>, row: &Inv, now: DateTime<Utc>) -> R<V> {
    let as_issued = invoice_edit_lock(ctx, row, "issued", now).await?;
    let others = query_c(
        ctx,
        r#"select "invoice"."status" from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'tax_invoice' and "invoice"."status" in ('draft', 'issued') and ("invoice"."fulfillment_order_id" = $2 or ($2::uuid is null and "invoice"."fulfillment_order_id" is null)) and "invoice"."id" <> $3) limit 50"#,
        &[&row.order_id, &row.parcel, &row.id],
    )
    .await?;
    let statuses: Vec<String> = others.iter().map(|r| r.get(0)).collect();
    let other_live = statuses.iter().any(|s| s == "issued");
    // `restoreLockOf`: the edit rule judged as issued gives the same reason again here.
    let reason: Option<&'static str> = if row.kind != "tax_invoice" {
        Some("not_tax_invoice")
    } else if row.status != "cancelled" {
        Some("not_cancelled")
    } else {
        match as_issued.reason {
            Some("not_tax_invoice") | Some("cancelled") | Some("not_issued") => Some("not_cancelled"),
            Some(r) => Some(r),
            None if other_live => Some("other_live"),
            None => None,
        }
    };
    Ok(V::obj()
        .set("restorable", reason.is_none())
        .set("reason", reason)
        .set("period", as_issued.period.clone())
        .set("dueDate", iso(&as_issued.due))
        .set("draftQueued", statuses.iter().any(|s| s == "draft"))
        .build())
}

/// `gstInvoices.getEdit`: may it be edited now, the form, the versions, the date window and,
/// when cancelled, whether the cancel can be undone.
pub async fn gst_get_edit(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_id_only"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    require_installed(ctx).await?;
    let Some(row) = invoice_row(ctx, id, false).await? else { return Err(missing("Document not found")) };
    let doc = snapshot_of(&row.snapshot)?;
    let now = now();
    let lock = invoice_edit_lock(ctx, &row, &row.status, now).await?;
    let form = editable_of(&doc);
    let rows = query_c(
        ctx,
        r#"select "invoice_version"."version", "invoice_version"."created_at", "invoice_version"."created_by", "invoice_version"."reason", "invoice_version"."changes", "invoice_version"."snapshot" from "invoice_version" where "invoice_version"."invoice_id" = $1 order by "invoice_version"."version" desc limit 10001"#,
        &[&row.id],
    )
    .await?;
    let mut versions = vec![];
    for r in &rows {
        let snap = snapshot_of(&r.get::<_, Option<Value>>(5).unwrap_or(Value::Null))?;
        let changes = match r.get::<_, Option<Value>>(4) {
            None | Some(Value::Null) => json!([]),
            Some(v) => v,
        };
        versions.push(
            V::obj()
                .set("version", r.get::<_, i32>(0))
                .set("createdAt", V::Date(r.get::<_, DateTime<Utc>>(1)))
                .set("createdBy", r.get::<_, Option<String>>(2))
                .set("reason", r.get::<_, Option<String>>(3))
                .set("changes", changes)
                .set("totals", snap["totals"].clone())
                .build(),
        );
    }
    let dates = date_window(ctx, &row, now).await?;
    let restore = if row.kind == "tax_invoice" && row.status == "cancelled" { restore_lock(ctx, &row, now).await? } else { V::Null };
    Ok(V::obj().set("lock", lock_v(&lock)).set("form", form).set("versions", V::A(versions)).set("dates", dates).set("restore", restore).build())
}

/// `gstInvoices.saveEdit` (`editInvoice`): a missing or locked invoice here; the edit itself
/// (rebuilt by the issue engine, then the PDF drawn) hands back.
pub async fn gst_save_edit(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_save_edit"), &i)?;
    let raw_id = input["id"].as_str().ok_or_else(|| back("input: id"))?.to_string();
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    require_installed(ctx).await?;
    let Some(row) = invoice_row(ctx, id, true).await? else { return Err(missing(format!("invoice {raw_id} not found"))) };
    let lock = invoice_edit_lock(ctx, &row, &row.status, now()).await?;
    if let Some(r) = lock.reason {
        return Err(bad(edit_lock_message(r, &lock.period)));
    }
    Err(back("the edit is rebuilt by the issue engine and its PDF drawn in TS"))
}

/// `gstInvoices.getVersionPdf`: a missing invoice or version here; the PDF hands back.
pub async fn gst_get_version_pdf(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_fin_gst_version_pdf"), &i)?;
    let id = super::kit_writes_a::uuid_at(&input, "id")?;
    let version = input["version"].as_i64().ok_or_else(|| back("input: version"))?;
    let v32 = i32::try_from(version).map_err(|_| back("input: version"))?;
    require_installed(ctx).await?;
    if invoice_row(ctx, id, false).await?.is_none() {
        return Err(missing("Document not found"));
    }
    let snap = query_opt_c(
        ctx,
        r#"select "invoice_version"."snapshot" from "invoice_version" where ("invoice_version"."invoice_id" = $1 and "invoice_version"."version" = $2)"#,
        &[&id, &v32],
    )
    .await?;
    let Some(snap) = snap else { return Err(missing(format!("version {version} not found"))) };
    snapshot_of(&snap.get::<_, Option<Value>>(0).unwrap_or(Value::Null))?;
    Err(back("the version PDF is drawn in TS"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_match_js() {
        let at = Utc.with_ymd_and_hms(2026, 9, 30, 19, 0, 0).single().unwrap();
        assert_eq!(day_key(at), "2026-10-01");
        assert_eq!(period_of(at), "2026-10");
        assert_eq!(period_label("2026-09").ok().unwrap(), "September 2026");
        let (from, to) = period_bounds("2026-12").ok().unwrap();
        assert_eq!(iso(&from), "2026-11-30T18:30:00.000Z");
        assert_eq!(iso(&to), "2026-12-31T18:30:00.000Z");
        assert_eq!(ist_day_start_ms(at), Utc.with_ymd_and_hms(2026, 9, 30, 18, 30, 0).single().unwrap().timestamp_millis());
        assert_eq!(financial_year(Utc.with_ymd_and_hms(2027, 3, 31, 18, 29, 0).single().unwrap()).1, "26-27");
        assert_eq!(financial_year(Utc.with_ymd_and_hms(2027, 3, 31, 18, 30, 0).single().unwrap()).1, "27-28");
    }

    #[test]
    fn numbers_and_series() {
        assert_eq!(number_problem("INV/26-27/0042"), None);
        assert_eq!(number_problem("INV 1"), Some("Invoice numbers use only letters, digits, / and -"));
        assert_eq!(number_problem("ABCDEFGHIJKLMNOPQ"), Some("Invoice numbers can be at most 16 characters"));
        let s = json!({ "pattern": "{GST}/INV/{FY}/", "pad": 4 });
        assert_eq!(format_series(&s, "26-27", 7, "").ok().unwrap(), "INV/26-27/0007");
        assert_eq!(format_series(&s, "26-27", 7, "HR").ok().unwrap(), "HR/INV/26-27/0007");
    }

    #[test]
    fn rule46() {
        let doc = json!({ "buyer": { "name": "Customer", "gstin": null, "address": [], "state": null }, "totals": { "totalPaise": 5_000_000 } });
        assert_eq!(rule46_missing(&doc), vec!["name", "delivery address", "state"]);
        let small = json!({ "buyer": { "name": "", "gstin": null, "address": [], "state": null }, "totals": { "totalPaise": 4_999_999 } });
        assert!(rule46_missing(&small).is_empty());
    }
}
