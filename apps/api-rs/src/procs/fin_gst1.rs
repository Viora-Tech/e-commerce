//! Finance wave A1: `gstInvoices.*` procedures (packages/api/src/routers/gst-invoices.ts and the
//! files it mounts: gst-invoices-order-actions.ts, -series.ts, -returns.ts, -edit.ts; services in
//! packages/plugin-gst-invoices/src). What is ported:
//!
//! - Whole: `settings.save`, `series.setNext`, `periods.setFiled`, `periods.setClosed`,
//!   `cancel`, `batch`, `forOrders`.
//! - Refusals only: `issue`, `regenerate`, `refreshGst`, `bulkRefreshGst`, `creditNote`,
//!   `restore`, `generate`, `emailInvoice`, `emailTestCopy`, `bulkEmail`, `gstr1`,
//!   `returns.salesRegister`. Every branch that would rebuild a document snapshot (the full
//!   `buildDocument` with taxes and parties is not in Rust), draw a PDF (`renderAndStore`), queue
//!   an email, or write a zip or an xlsx hands back before a row is written. A branch whose
//!   `renderAndStore` meets only invoices recorded from outside with no PDF (`!hasPdf`, which
//!   returns the row untouched) is answered here.
//!
//! `queueChanged` (forget the app bar's cached Queue count once committed) is a per-process
//! cache in TS; the Rust shell's own bar cache has no forget hook, so its count may lag up to its
//! one-minute TTL after a change answered here.
use super::kit_writes_a::{back, now, parse_in, s_at, uuids_at};
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use chrono::{DateTime, Duration, TimeZone, Utc};
use serde_json::{json, Value};

const BRAND: &str = "Koomerce";

fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn nf(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

fn precondition(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

/// `requireInstalled`.
async fn installed(ctx: &Ctx<'_>) -> R<()> {
    super::kit_batch4::gst_required(ctx).await
}

/// The `Gst` field of a parsed input: None = omitted, Some(None) = null.
fn picked(v: &Value) -> R<Option<Option<String>>> {
    match v.get("gstRegistrationId") {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(s)) => Ok(Some(Some(s.clone()))),
        Some(_) => Err(back("input: gstRegistrationId")),
    }
}

/// `gstScope`.
async fn gst_scope(ctx: &Ctx<'_>, v: &Value) -> R<Option<uuid::Uuid>> {
    let p = picked(v)?;
    super::kit_batch12::gst_scope(ctx, &p).await
}

/// JS `${x}` for a nullable text column.
fn js_text(s: &Option<String>) -> String {
    s.clone().unwrap_or_else(|| "null".to_string())
}

/// JS truthiness of an optional text column.
fn truthy(s: &Option<String>) -> bool {
    s.as_deref().is_some_and(|x| !x.is_empty())
}

/// JS truthiness of a JSON value.
fn js_truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(_) => true,
    }
}

fn s_or_null(s: Option<String>) -> V {
    match s {
        Some(x) => V::S(x),
        None => V::Null,
    }
}

/// `hasPdf`: every Koomerce document, and a recorded one only once "Make PDF" drew it.
fn has_pdf(source: &str, pdf_status: &str) -> bool {
    source != "external" || pdf_status != "none"
}

/// The IST offset (`IST_OFFSET_MS`).
fn ist() -> Duration {
    Duration::minutes(330)
}

/// `periodOf(at)`: the IST month.
fn period_of(at: DateTime<Utc>) -> String {
    use chrono::Datelike;
    let t = at + ist();
    format!("{}-{:02}", t.year(), t.month())
}

/// `periodRange(period)`: [from, to) as instants (midnight IST). `period` is `YYYY-MM`.
fn period_range(period: &str) -> R<(DateTime<Utc>, DateTime<Utc>)> {
    let y: i32 = period.get(..4).and_then(|s| s.parse().ok()).ok_or_else(|| back("period"))?;
    let m: u32 = period.get(5..7).and_then(|s| s.parse().ok()).ok_or_else(|| back("period"))?;
    let start = |y: i32, m: u32| -> R<DateTime<Utc>> {
        let (y, m) = if m > 12 { (y + 1, m - 12) } else { (y, m) };
        Utc.with_ymd_and_hms(y, m, 1, 0, 0, 0).single().map(|d| d - ist()).ok_or_else(|| back("period"))
    };
    Ok((start(y, m)?, start(y, m + 1)?))
}

/// `periodLabel`: `2026-09` → `September 2026` (formatInZone, en-IN, IST).
fn period_label(period: &str) -> R<String> {
    use chrono::Datelike;
    const NAMES: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    let (from, _) = period_range(period)?;
    let t = from + Duration::days(1) + ist();
    Ok(format!("{} {}", NAMES[t.month0() as usize], t.year()))
}

// ---------------------------------------------------------------- settings.save

/// `gstInvoices.settings.save`: `InvoiceSettingsSchema.safeParse(input)`, then the upsert. A
/// refused blob hands back (TS lists every zod issue in the error's data).
pub async fn gst_settings_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    installed(ctx).await?;
    let prog = zprog!("invoice_settings");
    let settings = match super::zparse::safe_parse(prog, i.raw()) {
        Ok(Some(v)) => v,
        Ok(None) => return Err(back("settings: zod refuses (TS lists the issues)")),
        Err(w) => return Err(back(format!("settings: {w}"))),
    };
    // `saveSettings` parses the parsed blob again; it must come out the same.
    match super::zparse::safe_parse(prog, &settings) {
        Ok(Some(again)) if again == settings => {}
        _ => return Err(back("settings: a second parse changes the blob")),
    }
    let at = now();
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "invoice_settings" ("id", "store_id", "settings") values ({NEW_ID_SQL}, $1, $2) on conflict ("store_id") do update set "settings" = $2, "updated_at" = $3"#
        ),
        &[&ctx.scope.member.store_id, &settings, &at],
    )
    .await?;
    let out = V::J(settings);
    record_change(ctx, "gstInvoices.settings.save", &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- series.setNext

/// `loadSettings` for a store that saved its settings; none saved (the seller block, which
/// `gstToken` reads, comes from the store row) hands back.
async fn saved_settings(ctx: &Ctx<'_>) -> R<Value> {
    let store = &ctx.scope.member.store_id;
    let Some(row) = query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "store_id" = $1"#, &[store]).await? else {
        return Err(back("no saved invoice settings: defaults come from the store row"));
    };
    let raw: Value = row.get::<_, Option<Value>>(0).filter(|v| !v.is_null()).unwrap_or(json!({}));
    super::zparse::parse_or(zprog!("invoice_settings"), &raw, &json!({})).map_err(back)
}

/// `documentIssuer(gst)` reduced to what `gstToken` reads (copied from kit_batch12).
async fn issuer_token_parts(ctx: &Ctx<'_>, gst: Option<uuid::Uuid>) -> R<Option<(Option<String>, Option<String>)>> {
    let Some(g) = gst else { return Ok(None) };
    // rust-api-ok: one registration by id or the default
    let sel = r#"select "gst_registration"."gstin", "gst_registration"."invoice_prefix" from "gst_registration" inner join "business" on "business"."id" = "gst_registration"."business_id""#;
    let mut row = query_opt_c(ctx, &format!(r#"{sel} where "gst_registration"."id" = $1"#), &[&g]).await?;
    if row.is_none() {
        let rows = query_c(ctx, &format!(r#"{sel} where "gst_registration"."is_default" = true limit 2"#), &[]).await?;
        if rows.len() > 1 {
            return Err(back("two default GST registrations"));
        }
        row = rows.into_iter().next();
    }
    Ok(row.map(|r| {
        let gstin: String = r.get(0);
        let state = konst!("gst_state_by_code").get(gstin.get(..2).unwrap_or("")).and_then(Value::as_str).map(String::from);
        (r.get(1), state)
    }))
}

/// `gstToken(issuer, settings)` (copied from kit_batch12).
fn gst_token(issuer: &Option<(Option<String>, Option<String>)>, settings: &Value) -> String {
    let (prefix, state) = issuer.clone().unwrap_or((None, None));
    let place = || {
        let code = settings.pointer("/seller/stateCode").and_then(Value::as_str).map(|s| super::input::js_trim(s).to_uppercase()).unwrap_or_default();
        let by = konst!("gst_state_by_code");
        let known = !code.is_empty() && by.as_object().is_some_and(|o| o.values().any(|v| v.as_str() == Some(code.as_str()))) && konst!("indian_state_names").get(&code).is_some();
        known.then_some(code)
    };
    prefix.filter(|p| !p.is_empty()).or(state.filter(|s| !s.is_empty())).or_else(place).unwrap_or_default().to_uppercase()
}

/// `financialYear(at)`: (startYear, "26-27").
fn financial_year(at: DateTime<Utc>) -> (i32, String) {
    use chrono::Datelike;
    let t = at + ist();
    let start = if t.month() >= 4 { t.year() } else { t.year() - 1 };
    (start, format!("{:02}-{:02}", start.rem_euclid(100), (start + 1).rem_euclid(100)))
}

/// `formatSeriesNumber(series, fy, seq, gst)` (copied from kit_batch12; a `$` in a replacement
/// would be a JS replace pattern, so it hands back).
fn format_series(series: &Value, fy_label: &str, seq: i64, gst: &str) -> R<String> {
    let pattern = series["pattern"].as_str().ok_or_else(|| back("series pattern"))?;
    let pad = series["pad"].as_u64().ok_or_else(|| back("series pad"))? as usize;
    if gst.contains('$') {
        return Err(back("a $ in the GST token (JS replace pattern)"));
    }
    let with_year = pattern.replacen("{FY}", fy_label, 1);
    let prefix = if gst.is_empty() {
        regex::Regex::new(r"\{GST\}[/-]?|[/-]\{GST\}$").expect("gst re").replacen(&with_year, 1, "").to_string()
    } else {
        with_year.replacen("{GST}", gst, 1)
    };
    Ok(format!("{prefix}{seq:0>pad$}"))
}

/// `peekNext`.
async fn peek_next(ctx: &Ctx<'_>, gst: Option<uuid::Uuid>, series: &str, fy: i32) -> R<i64> {
    let row = match gst {
        Some(g) => query_opt_c(ctx, r#"select "next"::int8 from "invoice_sequence" where ("invoice_sequence"."gst_registration_id" = $1 and "invoice_sequence"."series_id" = $2 and "invoice_sequence"."fy_start_year" = $3) limit 1"#, &[&g, &series, &fy]).await?,
        None => query_opt_c(ctx, r#"select "next"::int8 from "invoice_sequence" where ("invoice_sequence"."gst_registration_id" is null and "invoice_sequence"."series_id" = $1 and "invoice_sequence"."fy_start_year" = $2) limit 1"#, &[&series, &fy]).await?,
    };
    Ok(row.map(|r| r.get(0)).unwrap_or(1))
}

/// `checkDocumentNumber(number).ok`.
fn number_ok(n: &str) -> bool {
    !n.is_empty() && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'/' || b == b'-') && n.len() <= 16
}

/// `gstInvoices.series.setNext` (`setSeriesNextNumber` → `setNextNumber`).
pub async fn gst_series_set_next(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_series_set_next"), &i)?;
    let series_id = s_at(&v, "seriesId").ok_or_else(|| back("input: seriesId"))?.to_string();
    let wanted = v.get("nextNumber").and_then(Value::as_i64).ok_or_else(|| back("input: nextNumber"))?;
    installed(ctx).await?;
    let gst = gst_scope(ctx, &v).await?;
    let settings = saved_settings(ctx).await?;
    let series = settings["series"]
        .as_array()
        .and_then(|a| a.iter().find(|s| s["id"].as_str() == Some(series_id.as_str())))
        .cloned()
        .ok_or_else(|| bad("Save the series first, then set its next number"))?;
    let at = now();
    let (fy, label) = financial_year(at);
    let issuer = issuer_token_parts(ctx, gst).await?;
    let token = gst_token(&issuer, &settings);
    let number = format_series(&series, &label, wanted, &token)?;
    if !number_ok(&number) {
        return Err(bad(format!("Invoice numbers can be at most 16 characters; {number} is too long")));
    }
    // `nextNumberFloor` and `nextNumberProblem`.
    let floor = peek_next(ctx, gst, &series_id, fy).await?.max(peek_next(ctx, gst, &series_id, 0).await?);
    if wanted > 99_999_999 {
        return Err(bad("That number is too big"));
    }
    if wanted < floor {
        return Err(bad(format!("Numbers up to {} are already used; pick {floor} or more", floor - 1)));
    }
    let counter = if series.get("resetEachYear") == Some(&Value::Bool(false)) { 0 } else { fy };
    let kind = series["kind"].as_str().ok_or_else(|| back("series kind"))?.to_string();
    let next = wanted as i32;
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "invoice_sequence" ("id", "store_id", "gst_registration_id", "kind", "series_id", "fy_start_year", "next") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6) on conflict ("store_id", "gst_registration_id", "series_id", "fy_start_year") do update set "next" = greatest("invoice_sequence"."next", $6)"#
        ),
        &[&ctx.scope.member.store_id, &gst, &kind, &series_id, &counter, &next],
    )
    .await?;
    let out = V::obj().set("next", V::I(wanted)).set("number", number).build();
    record_change(ctx, "gstInvoices.series.setNext", &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- periods

/// `upsert` (periods.ts) of one column.
async fn period_upsert(ctx: &Ctx<'_>, gst: Option<uuid::Uuid>, period: &str, column: &str, value: Option<DateTime<Utc>>) -> R<()> {
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: the column is one of two fixed names; NEW_ID_SQL is a fixed fragment
            r#"insert into "invoice_period" ("id", "store_id", "gst_registration_id", "period", "{column}") values ({NEW_ID_SQL}, $1, $2, $3, $4) on conflict ("store_id", "gst_registration_id", "period") do update set "{column}" = $4"#
        ),
        &[&ctx.scope.member.store_id, &gst, &period, &value],
    )
    .await?;
    Ok(())
}

/// `gstInvoices.periods.setFiled` (`markFiled`).
pub async fn gst_periods_set_filed(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_periods_set_filed"), &i)?;
    let period = s_at(&v, "period").ok_or_else(|| back("input: period"))?.to_string();
    let filed = v.get("filed").and_then(Value::as_bool).ok_or_else(|| back("input: filed"))?;
    installed(ctx).await?;
    let gst = gst_scope(ctx, &v).await?;
    let at = now();
    period_upsert(ctx, gst, &period, "gstr1_filed_at", filed.then_some(at)).await?;
    let (from, to) = period_range(&period)?;
    let reported: Option<String> = filed.then(|| period.clone());
    let tail = r#""invoice"."kind" in ('tax_invoice', 'credit_note') and "invoice"."status" <> 'draft' and "invoice"."invoice_date" >= $3 and "invoice"."invoice_date" < $4"#;
    match gst {
        Some(g) => {
            exec_c(
                ctx,
                &format!(
                    // rust-api-ok: a fixed tail
                    r#"update "invoice" set "reported_period" = $1, "updated_at" = $2 where ("invoice"."gst_registration_id" = $5 and {tail})"#
                ),
                &[&reported, &at, &from, &to, &g],
            )
            .await?
        }
        None => {
            exec_c(
                ctx,
                &format!(
                    // rust-api-ok: a fixed tail
                    r#"update "invoice" set "reported_period" = $1, "updated_at" = $2 where ("invoice"."gst_registration_id" is null and {tail})"#
                ),
                &[&reported, &at, &from, &to],
            )
            .await?
        }
    };
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "gstInvoices.periods.setFiled", &i, &out).await;
    Ok(out)
}

/// `gstInvoices.periods.setClosed` (`setClosed`).
pub async fn gst_periods_set_closed(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_periods_set_closed"), &i)?;
    let period = s_at(&v, "period").ok_or_else(|| back("input: period"))?.to_string();
    let closed = v.get("closed").and_then(Value::as_bool).ok_or_else(|| back("input: closed"))?;
    installed(ctx).await?;
    let gst = gst_scope(ctx, &v).await?;
    period_upsert(ctx, gst, &period, "closed_at", closed.then(now)).await?;
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "gstInvoices.periods.setClosed", &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- cancel

/// `gstInvoices.cancel` (`cancelInvoice`).
pub async fn gst_cancel(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_cancel"), &i)?;
    let id = super::kit_writes_a::uuid_at(&v, "id")?;
    let reason = s_at(&v, "reason").ok_or_else(|| back("input: reason"))?.to_string();
    installed(ctx).await?;
    let row = query_opt_c(ctx, r#"select "kind", "status", "source", "number", "reported_period", "order_id" from "invoice" where "invoice"."id" = $1"#, &[&id])
        .await?
        .ok_or_else(|| nf("Invoice not found"))?;
    let kind: String = row.get(0);
    let status: String = row.get(1);
    let source: String = row.get(2);
    let number: Option<String> = row.get(3);
    let reported: Option<String> = row.get(4);
    let order_id: uuid::Uuid = row.get(5);
    if (kind != "tax_invoice" && kind != "credit_note") || status != "issued" {
        return Err(bad("Only an issued tax invoice or credit note can be cancelled"));
    }
    if source == "external" && !truthy(&number) {
        return Err(bad("This order was marked as already invoiced without details. Undo that instead to put it back in the queue."));
    }
    if truthy(&reported) {
        return Err(bad(format!("{} is reported in GSTR-1 for {}. Issue a credit note instead.", js_text(&number), js_text(&reported))));
    }
    if kind == "tax_invoice" {
        let notes = query_opt_c(
            ctx,
            r#"select 1 from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'credit_note' and "invoice"."status" <> 'cancelled') limit 1"#,
            &[&order_id],
        )
        .await?;
        if notes.is_some() {
            return Err(bad(format!("{} has credit notes against it and cannot be cancelled", js_text(&number))));
        }
    }
    let at = now();
    let updated = query_opt_c(
        ctx,
        r#"update "invoice" set "status" = 'cancelled', "cancelled_at" = $2, "cancel_reason" = $3, "updated_at" = $2 where "invoice"."id" = $1 returning "id", "number""#,
        &[&id, &at, &reason],
    )
    .await?
    .ok_or_else(|| nf("Invoice not found"))?;
    let out = V::obj().set("id", updated.get::<_, uuid::Uuid>(0).to_string()).set("number", s_or_null(updated.get(1))).build();
    record_change(ctx, "gstInvoices.cancel", &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- batch, forOrders

/// `gstInvoices.batch`: an email batch's progress. No install check, as in TS.
pub async fn gst_batch(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_batch"), &i)?;
    let id = super::kit_writes_a::uuid_at(&v, "id")?;
    let row = query_opt_c(ctx, r#"select "total", "sent", "failed", "errors" from "invoice_batch" where "invoice_batch"."id" = $1"#, &[&id])
        .await?
        .ok_or_else(|| nf("Batch not found"))?;
    let errors: Value = row.get(3);
    let Value::Array(list) = errors else {
        return Err(back("batch errors is not an array"));
    };
    let tail: Vec<Value> = list[list.len().saturating_sub(5)..].to_vec();
    let out = V::obj()
        .set("total", V::I(row.get::<_, i32>(0) as i64))
        .set("sent", V::I(row.get::<_, i32>(1) as i64))
        .set("failed", V::I(row.get::<_, i32>(2) as i64))
        .set("errors", V::J(Value::Array(tail)))
        .build();
    record_change(ctx, "gstInvoices.batch", &i, &out).await;
    Ok(out)
}

/// `gstInvoices.forOrders` (`issuedInvoiceIds`).
pub async fn gst_for_orders(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_for_orders"), &i)?;
    let orders = uuids_at(&v, "orderIds")?;
    installed(ctx).await?;
    let rows = query_c(
        ctx,
        // rust-api-ok: at most 200 orders' issued tax invoices
        r#"select "id", "issued_at" from "invoice" where ("invoice"."order_id" = any($1) and "invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'issued') order by "invoice"."issued_at""#,
        &[&orders],
    )
    .await?;
    let at: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get(1)).collect();
    if at.windows(2).any(|w| w[0] == w[1]) {
        return Err(back("two invoices issued at the same instant: the order is the plan's"));
    }
    let ids: Vec<V> = rows.iter().map(|r| V::S(r.get::<_, uuid::Uuid>(0).to_string())).collect();
    let out = V::obj().set("ids", V::A(ids)).build();
    record_change(ctx, "gstInvoices.forOrders", &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- issue, regenerate, refresh

/// `gstInvoices.issue`: a packing slip or order confirmation. Issuing a new one (and drawing the
/// PDF of an existing one) hands back.
pub async fn gst_issue(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_issue"), &i)?;
    let order_id = super::kit_writes_a::uuid_at(&v, "orderId")?;
    let kind = s_at(&v, "kind").ok_or_else(|| back("input: kind"))?.to_string();
    installed(ctx).await?;
    // `existing(orderId, kind)`.
    let prior = query_c(
        ctx,
        r#"select "id", "number", "source", "pdf_status" from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = $2 and "invoice"."status" <> 'cancelled') limit 2"#,
        &[&order_id, &kind],
    )
    .await?;
    if prior.len() > 1 {
        return Err(back("two live documents of one kind: TS takes either"));
    }
    if let Some(r) = prior.first() {
        let source: String = r.get(2);
        let pdf: String = r.get(3);
        if has_pdf(&source, &pdf) {
            return Err(back("renderAndStore draws the PDF"));
        }
        let out = V::obj().set("id", r.get::<_, uuid::Uuid>(0).to_string()).set("number", s_or_null(r.get(1))).build();
        record_change(ctx, "gstInvoices.issue", &i, &out).await;
        return Ok(out);
    }
    let settings = super::gst_document::invoice_settings_or_default(ctx).await?;
    if settings.pointer(&format!("/documents/{kind}/enabled")) == Some(&Value::Bool(false)) {
        return Err(bad(format!("{kind} is switched off in the GST invoices settings")));
    }
    Err(back("issueDocument builds the snapshot and renderAndStore draws the PDF"))
}

/// The invoice columns the guards read.
struct Doc {
    kind: String,
    status: String,
    source: String,
    number: Option<String>,
    reported: Option<String>,
    invoice_date: Option<DateTime<Utc>>,
    issued_at: DateTime<Utc>,
    snapshot: Value,
    order_id: uuid::Uuid,
    parcel: Option<uuid::Uuid>,
    gst: Option<uuid::Uuid>,
}

async fn get_doc(ctx: &Ctx<'_>, id: &uuid::Uuid) -> R<Option<Doc>> {
    let row = query_opt_c(
        ctx,
        r#"select "kind", "status", "source", "number", "reported_period", "invoice_date", "issued_at", "snapshot", "order_id", "fulfillment_order_id", "gst_registration_id" from "invoice" where "invoice"."id" = $1"#,
        &[id],
    )
    .await?;
    Ok(row.map(|r| Doc {
        kind: r.get(0),
        status: r.get(1),
        source: r.get(2),
        number: r.get(3),
        reported: r.get(4),
        invoice_date: r.get(5),
        issued_at: r.get(6),
        snapshot: r.get(7),
        order_id: r.get(8),
        parcel: r.get(9),
        gst: r.get(10),
    }))
}

/// `editCount`.
async fn edit_count(ctx: &Ctx<'_>, id: &uuid::Uuid) -> R<i64> {
    let r = query_opt_c(ctx, r#"select count(*)::int8 from "invoice_version" where "invoice_version"."invoice_id" = $1"#, &[id]).await?;
    Ok(r.map(|r| r.get(0)).unwrap_or(0))
}

/// `gstInvoices.regenerate` (`regenerateKeepingEdits`): its refusals; every rebuild hands back.
pub async fn gst_regenerate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_regenerate"), &i)?;
    let id_text = s_at(&v, "id").ok_or_else(|| back("input: id"))?.to_string();
    let id = super::kit_writes_a::uuid_at(&v, "id")?;
    installed(ctx).await?;
    let row = get_doc(ctx, &id).await?;
    let edited = match &row {
        Some(d) if d.status == "issued" => edit_count(ctx, &id).await? > 0,
        _ => false,
    };
    let Some(d) = row else {
        return Err(nf(format!("invoice {id_text} not found")));
    };
    if !edited {
        // `regenerateDocument`.
        if d.status == "cancelled" || truthy(&d.reported) {
            return Err(bad(if truthy(&d.reported) {
                format!("{} is reported in GSTR-1 for {}; issue a credit note instead", js_text(&d.number), js_text(&d.reported))
            } else {
                format!("{} is cancelled", js_text(&d.number))
            }));
        }
        return Err(back("regenerateDocument rebuilds the snapshot from the order"));
    }
    if truthy(&d.reported) {
        return Err(bad(format!("{} is reported in GSTR-1 for {}", js_text(&d.number), js_text(&d.reported))));
    }
    Err(back("an edited invoice: its snapshot changes and renderAndStore draws the PDF"))
}

/// `gstRefreshBlock` + the edited check of `refreshInvoiceGst`: the refusal, or None.
fn refresh_block(d: &Doc, edited: bool) -> Option<String> {
    if d.kind != "tax_invoice" {
        return Some("Only a tax invoice can be recalculated".into());
    }
    if d.status == "cancelled" {
        return Some(format!("{} is cancelled", js_text(&d.number)));
    }
    if truthy(&d.reported) {
        return Some(format!("{} is reported in GSTR-1 for {}; issue a credit note instead", js_text(&d.number), js_text(&d.reported)));
    }
    if edited {
        return Some(format!("{} was edited by hand; change it with Edit invoice", js_text(&d.number)));
    }
    None
}

/// `gstInvoices.refreshGst`: its refusals; the refresh itself (order lines and a rebuilt
/// snapshot) hands back.
pub async fn gst_refresh(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_refresh"), &i)?;
    let id_text = s_at(&v, "id").ok_or_else(|| back("input: id"))?.to_string();
    let id = super::kit_writes_a::uuid_at(&v, "id")?;
    installed(ctx).await?;
    let Some(d) = get_doc(ctx, &id).await? else {
        return Err(nf(format!("invoice {id_text} not found")));
    };
    // The edited check runs only once the block passes, as in TS (reads only, so order is free).
    let pre = refresh_block(&d, false);
    if let Some(msg) = pre {
        return Err(bad(msg));
    }
    if edit_count(ctx, &id).await? > 0 {
        return Err(bad(format!("{} was edited by hand; change it with Edit invoice", js_text(&d.number))));
    }
    Err(back("refreshInvoiceGst rewrites order lines and rebuilds the snapshot"))
}

/// `gstInvoices.bulkRefreshGst`: answered only when every selected document is refused (all
/// skipped); one it would rebuild hands the whole call back. A filter selection hands back.
pub async fn gst_bulk_refresh(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_bulk_refresh"), &i)?;
    installed(ctx).await?;
    if v.get("ids").is_none() {
        return Err(back("a filter selection (documentIds)"));
    }
    let ids = uuids_at(&v, "ids")?;
    let mut skipped = 0i64;
    for id in &ids {
        let Some(d) = get_doc(ctx, id).await? else {
            skipped += 1;
            continue;
        };
        if refresh_block(&d, false).is_some() {
            skipped += 1;
            continue;
        }
        if edit_count(ctx, id).await? > 0 {
            skipped += 1;
            continue;
        }
        return Err(back("a selected invoice would be rebuilt"));
    }
    let out = V::obj().set("updated", V::I(0)).set("unchanged", V::I(0)).set("skipped", V::I(skipped)).build();
    record_change(ctx, "gstInvoices.bulkRefreshGst", &i, &out).await;
    Ok(out)
}

// ---------------------------------------------------------------- creditNote

const NO_CREDIT_NOTE: &str = "Issue the tax invoice first; a credit note reverses an invoice.";

/// `gstInvoices.creditNote` (`issueCreditNotes`): the refusal when nothing can be credited, and
/// an earlier note recorded without a PDF; issuing (and drawing) a note hands back.
pub async fn gst_credit_note(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_credit_note"), &i)?;
    let refund_id = super::kit_writes_a::uuid_at(&v, "refundId")?;
    installed(ctx).await?;
    let prior = query_c(
        ctx,
        r#"select "id", "number", "source", "pdf_status" from "invoice" where "invoice"."refund_id" = $1 limit 3"#,
        &[&refund_id],
    )
    .await?;
    if !prior.is_empty() {
        let r = &prior[0];
        let (source, pdf): (String, String) = (r.get(2), r.get(3));
        if prior.len() > 1 || has_pdf(&source, &pdf) {
            return Err(back("renderAndStore draws the earlier credit notes' PDFs"));
        }
        let out = V::obj().set("id", r.get::<_, uuid::Uuid>(0).to_string()).set("number", s_or_null(r.get(1))).build();
        record_change(ctx, "gstInvoices.creditNote", &i, &out).await;
        return Ok(out);
    }
    // `saleRefund`.
    let refund = query_opt_c(
        ctx,
        r#"select "refund"."order_id", "refund"."status", "payment"."refund_needed" from "refund" inner join "payment" on "payment"."id" = "refund"."payment_id" where "refund"."id" = $1"#,
        &[&refund_id],
    )
    .await?;
    let Some(r) = refund else { return Err(bad(NO_CREDIT_NOTE)) };
    let (order_id, status, extra): (uuid::Uuid, String, bool) = (r.get(0), r.get(1), r.get(2));
    if extra || status == "failed" {
        return Err(bad(NO_CREDIT_NOTE));
    }
    let invoiced = query_opt_c(
        ctx,
        r#"select 1 from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'issued' and not ("invoice"."source" = 'external' and coalesce("invoice"."number", '') = '')) limit 1"#,
        &[&order_id],
    )
    .await?;
    if invoiced.is_none() {
        return Err(bad(NO_CREDIT_NOTE));
    }
    let settings = super::gst_document::invoice_settings_or_default(ctx).await?;
    if settings.pointer("/documents/credit_note/enabled") == Some(&Value::Bool(false)) {
        return Err(bad(NO_CREDIT_NOTE));
    }
    Err(back("issueCreditNotes builds the note and renderAndStore draws its PDF"))
}

// ---------------------------------------------------------------- restore

/// `gstInvoices.restore` (`restoreInvoice`): the lock refusals (`invoiceRestoreLock`); a restore
/// rebuilds and draws the invoice, so it hands back.
pub async fn gst_restore(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_restore"), &i)?;
    let id_text = s_at(&v, "id").ok_or_else(|| back("input: id"))?.to_string();
    let id = super::kit_writes_a::uuid_at(&v, "id")?;
    installed(ctx).await?;
    let Some(d) = get_doc(ctx, &id).await? else {
        return Err(nf(format!("invoice {id_text} not found")));
    };
    let at = d.invoice_date.unwrap_or(d.issued_at);
    let period = period_of(at);
    let label = period_label(&period)?;
    if d.kind != "tax_invoice" {
        return Err(bad("Only a cancelled tax invoice can be restored"));
    }
    if d.status != "cancelled" {
        return Err(bad("This invoice is not cancelled"));
    }
    // `invoiceEditLock` with the row as if issued.
    let sid = ctx.scope.member.store_id;
    let month = match d.gst {
        Some(g) => query_opt_c(ctx, r#"select "gstr1_filed_at", "closed_at" from "invoice_period" where ("invoice_period"."store_id" = $1 and "invoice_period"."gst_registration_id" = $2 and "invoice_period"."period" = $3) limit 1"#, &[&sid, &g, &period]).await?,
        None => query_opt_c(ctx, r#"select "gstr1_filed_at", "closed_at" from "invoice_period" where ("invoice_period"."store_id" = $1 and "invoice_period"."gst_registration_id" is null and "invoice_period"."period" = $2) limit 1"#, &[&sid, &period]).await?,
    };
    let (filed, closed) = match &month {
        Some(m) => (m.get::<_, Option<DateTime<Utc>>>(0).is_some(), m.get::<_, Option<DateTime<Utc>>>(1).is_some()),
        None => (false, false),
    };
    let credited = match &d.number {
        Some(n) if !n.is_empty() => query_opt_c(
            ctx,
            r#"select "id" from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'credit_note' and "invoice"."status" <> 'cancelled' and "invoice"."snapshot" -> 'original' ->> 'number' = $2) limit 1"#,
            &[&d.order_id, n],
        )
        .await?
        .is_some(),
        _ => false,
    };
    let (_, to) = period_range(&period)?;
    let due = to + Duration::days(10);
    let irn = d.snapshot.get("einvoice").filter(|e| e.is_object()).and_then(|e| e.get("irn"));
    let reason: Option<String> = if d.source == "external" {
        Some("This invoice was issued in another billing system; restore it there".into())
    } else if js_truthy(irn) {
        Some("An e-invoice whose IRN was cancelled cannot be restored".into())
    } else if truthy(&d.reported) || filed {
        Some(format!("{label} is marked filed; the cancel can no longer be undone"))
    } else if closed {
        Some(format!("{label} is closed; reopen it to restore this invoice"))
    } else if now() >= due + Duration::days(1) {
        Some(format!("The GSTR-1 due date for {label} has passed; the cancel can no longer be undone"))
    } else if credited {
        Some("A credit note is issued against this invoice".into())
    } else {
        None
    };
    if let Some(msg) = reason {
        return Err(bad(msg));
    }
    // `siblings`: another issued tax invoice for the same order and parcel.
    let other = match d.parcel {
        Some(p) => query_opt_c(ctx, r#"select 1 from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'issued' and "invoice"."fulfillment_order_id" = $2 and "invoice"."id" <> $3) limit 1"#, &[&d.order_id, &p, &id]).await?,
        None => query_opt_c(ctx, r#"select 1 from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'issued' and "invoice"."fulfillment_order_id" is null and "invoice"."id" <> $2) limit 1"#, &[&d.order_id, &id]).await?,
    };
    if other.is_some() {
        return Err(bad("This order already has another issued invoice for these goods; cancel that one first"));
    }
    Err(back("restoreInvoice rebuilds the invoice and renderAndStore draws its PDF"))
}

// ---------------------------------------------------------------- generate, emails

/// `gstInvoices.generate`: queueing builds each parcel's snapshot, so it hands back after the
/// install check.
pub async fn gst_generate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let _ = parse_in(zprog!("in_fin_gst_generate"), &i)?;
    installed(ctx).await?;
    Err(back("enqueueOrderParcels builds snapshots and issueDrafts numbers them"))
}

/// `gstInvoices.emailInvoice` (`invoicesToEmail`): its refusals; the send hands back.
pub async fn gst_email_invoice(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_email_invoice"), &i)?;
    let order_id = super::kit_writes_a::uuid_at(&v, "orderId")?;
    installed(ctx).await?;
    if !super::bull_writer::configured() {
        return Err(back("no worker queue here: TS knows whether it has one"));
    }
    let o = query_opt_c(ctx, r#"select "email" from "order" where "order"."id" = $1"#, &[&order_id]).await?.ok_or_else(|| nf("Order not found"))?;
    let email: Option<String> = o.get(0);
    if super::input::js_trim(email.as_deref().unwrap_or("")).is_empty() {
        return Err(bad("This order has no email address"));
    }
    let any = query_opt_c(
        ctx,
        r#"select 1 from "invoice" where ("invoice"."order_id" = $1 and "invoice"."kind" = 'tax_invoice' and "invoice"."status" = 'issued' and not ("invoice"."source" = 'external' and "invoice"."pdf_status" = 'none')) limit 1"#,
        &[&order_id],
    )
    .await?;
    if any.is_none() {
        return Err(bad(format!("This order has no invoice PDF to email. An invoice recorded from outside {BRAND} has none.")));
    }
    Err(back("emails the invoices (no fake sender)"))
}

/// `heavy('bulk')` runs before the handler in TS: it is recorded here only when this call
/// answers a refusal (a hand-back leaves the budget to TS).
async fn refuse_heavy(ctx: &Ctx<'_>, refusal: Out) -> R<V> {
    super::heavy::heavy(ctx, "bulk").await?;
    Err(refusal)
}

/// `gstInvoices.emailTestCopy`: its refusals; the send hands back.
pub async fn gst_email_test(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_email_test"), &i)?;
    let id = super::kit_writes_a::uuid_at(&v, "id")?;
    if !super::kit_batch4::app_entry(ctx, "gst-invoices").await?.0 {
        return refuse_heavy(ctx, precondition("Install the GST invoices app first")).await;
    }
    if !super::bull_writer::configured() {
        return Err(back("no worker queue here: TS knows whether it has one"));
    }
    if super::input::js_trim(&ctx.session.email).is_empty() {
        return refuse_heavy(ctx, bad("Your account has no email address")).await;
    }
    let Some(r) = query_opt_c(ctx, r#"select "source", "pdf_status" from "invoice" where "invoice"."id" = $1"#, &[&id]).await? else {
        return refuse_heavy(ctx, nf("Invoice not found")).await;
    };
    let (source, pdf): (String, String) = (r.get(0), r.get(1));
    if !has_pdf(&source, &pdf) {
        return refuse_heavy(ctx, bad(format!("This invoice has no PDF. An invoice recorded from outside {BRAND} has none."))).await;
    }
    Err(back("emails the test copy (no fake sender)"))
}

/// `gstInvoices.bulkEmail`: the install refusal; queueing the emails hands back.
pub async fn gst_bulk_email(ctx: &Ctx<'_>, i: In) -> R<V> {
    let _ = parse_in(zprog!("in_fin_gst_bulk_email"), &i)?;
    if !super::kit_batch4::app_entry(ctx, "gst-invoices").await?.0 {
        return refuse_heavy(ctx, precondition("Install the GST invoices app first")).await;
    }
    Err(back("queues email jobs (no fake sender)"))
}

// ---------------------------------------------------------------- gstr1, salesRegister

/// `gstInvoices.gstr1` (a read): the install and GSTIN refusals, then the zip (files_gst.rs).
pub async fn gst_gstr1(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_gstr1"), &i)?;
    installed(ctx).await?;
    let gst = gst_scope(ctx, &v).await?;
    super::files_gst::gstr1(ctx, &v, gst).await
}

/// `gstInvoices.returns.salesRegister` (a read): the install and GSTIN refusals, then the xlsx
/// (files_gst.rs).
pub async fn gst_sales_register(ctx: &Ctx<'_>, i: In) -> R<V> {
    let v = parse_in(zprog!("in_fin_gst_sales_register"), &i)?;
    installed(ctx).await?;
    let gst = gst_scope(ctx, &v).await?;
    super::files_gst::sales_register(ctx, &v, gst).await
}
