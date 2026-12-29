//! An order or an abandoned cart as the `TemplateData` its messages are filled with:
//! `buildTemplateData` and `buildCartTemplateData` (packages/core/src/notifications/deliver.ts)
//! with the helpers they read (`orderParcelsView`, `emailParcels`, `taxLines`, `orderRouteData`,
//! `orderEventData`, `productCoverImages`, `paymentInstructionsOf`, `balanceData`) and the signed
//! links (`thankYouUrl`, `balanceUrl`, `invoiceUrl`, `recoveryUrl`).
//!
//! Copied from worker-rs (`apps/worker-rs/src/order_notify.rs`, which proves it against TS) onto
//! api-rs's transaction; `returnsUrl` reads `parseReturnPolicy` here instead of the worker's TS
//! render step. Lives in procs (not mail/) for the store's Zod programs and query helpers.
//!
//! Hands back: a UPI / bank transfer abroad with an amount (Markets presentment money).
use super::zparse::parse_or;
use super::{query_c, query_opt_c, R};
use crate::rpc::Out;
use crate::{zprog, Ctx};
use chrono::{DateTime, Datelike, Duration, NaiveDate, Timelike, Utc, Weekday};
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

const IST: i64 = 330 * 60;
const ORDER_LINK_TTL_MS: i64 = 10 * 365 * 86_400_000;
const BALANCE_LINK_TTL_MS: i64 = 60 * 86_400_000;
const INVOICE_LINK_TTL_MS: i64 = 30 * 86_400_000;
const RECOVERY_LINK_TTL_MS: i64 = 7 * 24 * 60 * 60_000;
const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

fn js_trim(s: &str) -> &str {
    crate::mail::js::trim(s)
}

/// packages/money `formatMoney(minor, 'INR')`.
pub fn format_inr(paise: i64) -> String {
    let neg = paise < 0;
    let a = paise.unsigned_abs();
    let whole = (a / 100).to_string();
    let frac = a % 100;
    let len = whole.len();
    let grouped = if len <= 3 {
        whole.clone()
    } else {
        let (head, tail) = whole.split_at(len - 3);
        let mut parts: Vec<&str> = Vec::new();
        let first = head.len() % 2;
        if first == 1 {
            parts.push(&head[..1]);
        }
        let mut i = first;
        while i < head.len() {
            parts.push(&head[i..i + 2]);
            i += 2;
        }
        format!("{},{tail}", parts.join(","))
    };
    let sign = if neg { "-" } else { "" };
    if frac == 0 {
        format!("{sign}₹{grouped}")
    } else {
        format!("{sign}₹{grouped}.{frac:02}")
    }
}

fn ist(at: DateTime<Utc>) -> chrono::NaiveDateTime {
    (at + Duration::seconds(IST)).naive_utc()
}

/// "21 November 2026" (IST).
pub fn long_date(at: DateTime<Utc>) -> String {
    let w = ist(at);
    format!("{} {} {}", w.day(), MONTHS[w.month0() as usize], w.year())
}

fn short_weekday(d: Weekday) -> &'static str {
    match d {
        Weekday::Mon => "Mon",
        Weekday::Tue => "Tue",
        Weekday::Wed => "Wed",
        Weekday::Thu => "Thu",
        Weekday::Fri => "Fri",
        Weekday::Sat => "Sat",
        Weekday::Sun => "Sun",
    }
}

fn short_month(m0: u32) -> &'static str {
    &MONTHS[m0 as usize][..3]
}

/// `deliveredFormat` in en-GB, IST: "Sat 21 Nov, 14:14".
fn delivered_label(at: DateTime<Utc>) -> String {
    let w = ist(at);
    format!("{} {} {}, {}:{:02}", short_weekday(w.weekday()), w.day(), short_month(w.month0()), w.hour(), w.minute())
}

/// `formatDeliveryRange(earliest, latest)`: "Sat, 21 Nov - Tue, 24 Nov".
fn delivery_range(earliest: &str, latest: &str) -> Option<String> {
    let f = |civil: &str| -> Option<String> {
        let d = NaiveDate::parse_from_str(civil, "%Y-%m-%d").ok()?;
        Some(format!("{}, {} {}", short_weekday(d.weekday()), d.day(), short_month(d.month0())))
    };
    Some(if earliest == latest { f(earliest)? } else { format!("{} - {}", f(earliest)?, f(latest)?) })
}

fn js_num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e21 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

fn truthy(s: &Option<String>) -> Option<&str> {
    s.as_deref().filter(|v| !v.is_empty())
}

/// "5 Sept 2026" (`dateStyle: 'medium'`, en-IN, IST).
fn medium_date(at: DateTime<Utc>) -> String {
    let w = ist(at);
    let m = if w.month() == 9 { "Sept" } else { short_month(w.month0()) };
    format!("{} {m} {}", w.day(), w.year())
}

// ---- signed links ---------------------------------------------------------------------------------

fn token(purpose: &str, id: &str, secret: &str, ttl: i64) -> String {
    super::drafts::sign_order_token(purpose, id, secret, ttl)
}

fn base(origin: &str) -> &str {
    origin.strip_suffix('/').unwrap_or(origin)
}

/// `thankYouUrl(orderId, number, secret, origin)`.
pub fn thank_you_url(order: &str, number: i32, secret: &str, origin: &str) -> String {
    let r = if number < 0 { format!("D{}", -(number as i64)) } else { number.to_string() };
    format!("{}/checkout/thank-you/{r}?t={}", base(origin), token("order-view", order, secret, ORDER_LINK_TTL_MS))
}

/// `balanceUrl(orderId, secret, origin)`.
pub fn balance_url(order: &str, secret: &str, origin: &str) -> String {
    format!("{}/checkout/balance/{}", base(origin), token("balance", order, secret, BALANCE_LINK_TTL_MS))
}

/// `invoiceUrl(orderId, secret, origin)`.
pub fn invoice_url(order: &str, secret: &str, origin: &str) -> String {
    format!("{}/checkout/invoice/{}", base(origin), token("draft-invoice", order, secret, INVOICE_LINK_TTL_MS))
}

/// `recoveryUrl(cartId, secret, origin)`.
pub fn recovery_url(cart: &str, secret: &str, origin: &str) -> String {
    format!("{}/checkout/recover/{}", base(origin), token("recovery", cart, secret, RECOVERY_LINK_TTL_MS))
}

// ---- parcels --------------------------------------------------------------------------------------

fn state_name(code: &str) -> Option<&'static str> {
    Some(match code {
        "AN" => "Andaman and Nicobar Islands",
        "AP" => "Andhra Pradesh",
        "AR" => "Arunachal Pradesh",
        "AS" => "Assam",
        "BR" => "Bihar",
        "CG" => "Chhattisgarh",
        "CH" => "Chandigarh",
        "DL" => "Delhi",
        "DN" => "Dadra and Nagar Haveli and Daman and Diu",
        "GA" => "Goa",
        "GJ" => "Gujarat",
        "HP" => "Himachal Pradesh",
        "HR" => "Haryana",
        "JH" => "Jharkhand",
        "JK" => "Jammu and Kashmir",
        "KA" => "Karnataka",
        "KL" => "Kerala",
        "LA" => "Ladakh",
        "LD" => "Lakshadweep",
        "MH" => "Maharashtra",
        "ML" => "Meghalaya",
        "MN" => "Manipur",
        "MP" => "Madhya Pradesh",
        "MZ" => "Mizoram",
        "NL" => "Nagaland",
        "OD" => "Odisha",
        "PB" => "Punjab",
        "PY" => "Puducherry",
        "RJ" => "Rajasthan",
        "SK" => "Sikkim",
        "TN" => "Tamil Nadu",
        "TR" => "Tripura",
        "TS" => "Telangana",
        "UK" => "Uttarakhand",
        "UP" => "Uttar Pradesh",
        "WB" => "West Bengal",
        _ => return None,
    })
}

struct ParcelLine {
    title: Option<String>,
    variant_title: Option<String>,
    quantity: i32,
}

struct Parcel {
    status: String,
    location_name: String,
    city: Option<String>,
    state_name: Option<&'static str>,
    estimate: Option<Json>,
    lines: Vec<ParcelLine>,
}

/// `orderParcelsView(tx, orderId)`.
async fn parcels_view(ctx: &Ctx<'_>, order: &Uuid) -> R<Vec<Parcel>> {
    let parcels = query_c(
        ctx,
        r#"select fo.id, fo.status, fo.delivery_estimate, l.name, l.city, l.state_code from "fulfillment_order" fo join "location" l on l.id = fo.location_id where fo.order_id = $1 order by fo.position asc"#,
        &[order],
    )
    .await?;
    if parcels.is_empty() {
        return Ok(vec![]);
    }
    let lines = query_c(
        ctx,
        r#"select fol.fulfillment_order_id, ol.title, ol.variant_title, fol.quantity from "fulfillment_order_line" fol join "order_line" ol on ol.id = fol.order_line_id where ol.order_id = $1 order by ol.id asc"#,
        &[order],
    )
    .await?;
    let mut out = Vec::new();
    for p in parcels {
        let id: Uuid = p.get(0);
        let code = p.get::<_, Option<String>>(5).map(|c| js_trim(&c).to_uppercase()).filter(|c| !c.is_empty());
        let mine: Vec<ParcelLine> = lines.iter().filter(|l| l.get::<_, Uuid>(0) == id).map(|l| ParcelLine { title: l.get(1), variant_title: l.get(2), quantity: l.get(3) }).collect();
        let status: String = p.get(1);
        if status == "cancelled" && mine.is_empty() {
            continue;
        }
        out.push(Parcel { status, estimate: p.get(2), location_name: p.get(3), city: p.get(4), state_name: code.as_deref().and_then(state_name), lines: mine });
    }
    Ok(out)
}

fn estimate_range(e: &Option<Json>) -> Option<String> {
    let e = e.as_ref().filter(|v| !v.is_null())?;
    delivery_range(e.get("earliest")?.as_str()?, e.get("latest")?.as_str()?)
}

/// `emailParcels(views)`: undefined for fewer than two live parcels.
fn email_parcels(views: &[Parcel]) -> Option<Json> {
    let live: Vec<&Parcel> = views.iter().filter(|p| p.status != "cancelled").collect();
    if live.len() < 2 {
        return None;
    }
    Some(Json::Array(
        live.iter()
            .map(|p| {
                let from = [truthy(&p.city), p.state_name.filter(|s| !s.is_empty())].into_iter().flatten().collect::<Vec<_>>().join(", ");
                let from = if from.is_empty() { p.location_name.clone() } else { from };
                let items: Vec<Json> = p
                    .lines
                    .iter()
                    .map(|l| {
                        let vt = l.variant_title.as_deref().map(js_trim).filter(|s| !s.is_empty());
                        let t = l.title.as_deref().map(js_trim).filter(|s| !s.is_empty()).unwrap_or("Item");
                        let title = match vt {
                            Some(v) if v != "Default" && v != "Default Title" => format!("{t} / {v}"),
                            _ => t.to_string(),
                        };
                        json!({ "title": title, "quantity": l.quantity })
                    })
                    .collect();
                let range = if p.estimate.as_ref().is_some_and(|e| !e.is_null()) { estimate_range(&p.estimate).map(Json::from).unwrap_or(Json::Null) } else { Json::Null };
                json!({ "from": from, "items": items, "dateRange": range, "onHold": p.status == "on_hold" })
            })
            .collect(),
    ))
}

// ---- buildTemplateData ------------------------------------------------------------------------

pub struct Built {
    pub data: Map<String, Json>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub number: i32,
    pub draft_source: Option<String>,
    pub balance_owed: i64,
}

const PAYMENT_LABELS: [(&str, &str); 6] =
    [("cod", "Cash on delivery"), ("manual", "UPI or bank transfer"), ("razorpay", "Razorpay"), ("razorpay_upi", "UPI"), ("gift_card", "Gift card"), ("store_credit", "Store credit")];

fn payment_instructions(session: Option<&Json>) -> R<Option<Vec<String>>> {
    let Some(s) = session.filter(|s| s.get("kind").and_then(Json::as_str) == Some("manual")) else { return Ok(None) };
    let i = s.get("instructions").cloned().unwrap_or(json!({}));
    let st = |v: &Json, k: &str| {
        v.get(k)
            .map(|x| match x {
                Json::String(s) => s.clone(),
                Json::Null => "null".into(),
                other => other.to_string(),
            })
            .unwrap_or_else(|| "undefined".into())
    };
    let mut lines = Vec::new();
    if let Some(u) = i.get("upi").filter(|v| v.is_object()) {
        lines.push(format!("UPI ID: {} ({})", st(u, "id"), st(u, "payeeName")));
    }
    if let Some(b) = i.get("bank").filter(|v| v.is_object()) {
        lines.push(format!("Bank: {}, account {} ({}), IFSC {}", st(b, "bankName"), st(b, "accountNumber"), st(b, "accountName"), st(b, "ifsc")));
    }
    if let Some(a) = i.get("intlBank").filter(|v| v.is_object()) {
        if i.get("amount").is_some_and(|v| v.is_object()) {
            return Err(Out::Fallback("a transfer abroad with an amount (formatCurrencyMinor) is not ported".into()));
        }
        lines.push(format!("Bank: {}, account {} ({})", st(a, "bankName"), st(a, "accountNumber"), st(a, "accountHolder")));
        if let Some(r) = a.get("routingCode").and_then(Json::as_str).filter(|s| !s.is_empty()) {
            lines.push(format!("Routing code: {r}"));
        }
        if let Some(r) = a.get("swift").and_then(Json::as_str).filter(|s| !s.is_empty()) {
            lines.push(format!("SWIFT / BIC: {r}"));
        }
    }
    lines.push(format!("Reference: {}", st(&i, "reference")));
    for note in i.get("note").and_then(Json::as_str).unwrap_or("").split('\n') {
        let t = js_trim(note);
        if !t.is_empty() {
            lines.push(t.to_string());
        }
    }
    Ok(Some(lines))
}

/// `parseReturnPolicy(raw)` then `enabled && showLink !== false`.
fn returns_link(raw: Option<&Json>) -> R<bool> {
    let raw = match raw {
        None | Some(Json::Null) => json!({}),
        Some(v) => v.clone(),
    };
    let p = parse_or(zprog!("return_policy"), &raw, &json!({})).map_err(Out::Fallback)?;
    Ok(p.get("enabled") == Some(&Json::Bool(true)) && p.get("showLink") != Some(&Json::Bool(false)))
}

/// `buildTemplateData(ctx, orderId, origin, settingsSecret)`. None when the order is not there.
pub async fn build_template_data(ctx: &Ctx<'_>, order: &Uuid, origin: &str, secret: &str) -> R<Option<Built>> {
    let Some(o) = query_opt_c(
        ctx,
        r#"select number, status, draft_number, customer_id, total_paise, subtotal_paise, discount_paise, discount_code, discount_label,
           shipping_paise, shipping_rate_name, tax_breakdown, payment_method, checkout_paid_at, placed_at, shipping_address_id,
           email, phone, deposit_paise, balance_due_paise, balance_paid_at, balance_requested_at, draft_source from "order" where id = $1"#,
        &[order],
    )
    .await?
    else {
        return Ok(None);
    };
    let order_s = order.to_string();
    let number: i32 = o.get(0);
    let status: String = o.get(1);
    let draft_number: Option<i32> = o.get(2);
    let customer: Option<Uuid> = o.get(3);
    let total: i32 = o.get(4);
    let method: String = o.get::<_, Option<String>>(12).unwrap_or_default();
    let paid_at: Option<DateTime<Utc>> = o.get(13);
    let (deposit, balance_due, balance_paid): (Option<i32>, Option<i32>, Option<DateTime<Utc>>) = (o.get(18), o.get(19), o.get(20));
    let balance_requested: Option<DateTime<Utc>> = o.get(21);
    let srow = query_opt_c(ctx, r#"select name, returns, preorder from "store" where id = $1"#, &[&ctx.scope.member.store_id]).await?;
    let balance = balance_data(&status, total, deposit, balance_due, balance_paid, balance_requested, srow.as_ref().and_then(|r| r.get::<_, Option<Json>>(2)).as_ref());
    let store_name: String = srow.as_ref().map(|r| r.get(0)).unwrap_or_default();
    let returns: Option<Json> = srow.as_ref().and_then(|r| r.get(1));
    let returns_url = if status != "draft" && returns_link(returns.as_ref())? { Some(format!("{}/returns?order={number}", origin.trim_end_matches('/'))) } else { None };
    let lines = query_c(
        ctx,
        r#"select ol.title, ol.variant_title, ol.quantity, ol.unit_price_paise, ol.preorder_note, v.product_id, m.url from "order_line" ol
           left join "variant" v on v.id = ol.variant_id
           left join "media" m on m.id = v.media_id and (m.content_type is null or m.content_type like 'image/%')
           where ol.order_id = $1"#,
        &[order],
    )
    .await?;
    let mut product_ids: Vec<Uuid> = Vec::new();
    for l in &lines {
        if let Some(p) = l.get::<_, Option<Uuid>>(5) {
            if !product_ids.contains(&p) {
                product_ids.push(p);
            }
        }
    }
    let mut covers: Vec<(Uuid, String)> = Vec::new();
    if !product_ids.is_empty() {
        for r in query_c(
            ctx,
            r#"select pm.product_id, m.url from "product_media" pm join "media" m on m.id = pm.media_id where pm.product_id = any($1) and (m.content_type is null or m.content_type like 'image/%') order by pm.position asc"#,
            &[&product_ids],
        )
        .await?
        {
            let p: Uuid = r.get(0);
            if !covers.iter().any(|(id, _)| *id == p) {
                covers.push((p, r.get(1)));
            }
        }
    }
    let customer_name: Option<String> = match customer {
        Some(c) => query_opt_c(ctx, r#"select name from "customer" where id = $1"#, &[&c]).await?.and_then(|r| r.get(0)),
        None => None,
    };
    let ship = query_opt_c(
        ctx,
        r#"select s.waybill, s.tracking_url, s.ndr_reason from "shipment" s where (s.order_id = $1 or exists (select 1 from "shipment_shared_order" sso where sso.shipment_id = s.id and sso.order_id = $1)) and s.status <> 'cancelled' order by s.created_at desc limit 1"#,
        &[order],
    )
    .await?;
    let views = parcels_view(ctx, order).await?;
    let parcels = email_parcels(&views);

    let mut d = Map::new();
    d.insert("storeName".into(), json!(store_name));
    d.insert("orderNumber".into(), json!(number));
    if status == "draft" {
        if let Some(n) = draft_number.filter(|n| *n != 0) {
            d.insert("draftNumber".into(), json!(n));
        }
    }
    d.insert("customerName".into(), json!(customer_name.filter(|n| !n.is_empty()).unwrap_or_else(|| "there".into())));
    d.insert("totalLabel".into(), json!(format_inr(total as i64)));
    let items: Vec<Json> = lines
        .iter()
        .map(|l| {
            let title: Option<String> = l.get(0);
            let vt: Option<String> = l.get(1);
            let qty: i32 = l.get(2);
            let unit: i32 = l.get(3);
            let note: Option<String> = l.get(4);
            let product: Option<Uuid> = l.get(5);
            let vimg: Option<String> = l.get(6);
            let parts: Vec<String> = [title, vt.filter(|v| v != "Default")].into_iter().flatten().filter(|s| !s.is_empty()).collect();
            let mut m = Map::new();
            m.insert("title".into(), json!(parts.join(" / ")));
            m.insert("quantity".into(), json!(qty));
            m.insert("priceLabel".into(), json!(format_inr(qty as i64 * unit as i64)));
            let img = vimg.or_else(|| product.and_then(|p| covers.iter().find(|(id, _)| *id == p).map(|(_, u)| u.clone())));
            if let Some(u) = img {
                m.insert("imageUrl".into(), json!(u));
            }
            if let Some(n) = note.filter(|n| !n.is_empty()) {
                m.insert("note".into(), json!(n));
            }
            Json::Object(m)
        })
        .collect();
    d.insert("lines".into(), Json::Array(items));
    let shipping_paise: i32 = o.get(9);
    let rate_name: Option<String> = o.get(10);
    if shipping_paise > 0 {
        d.insert("shipping".into(), json!({ "label": truthy(&rate_name).unwrap_or("Shipping"), "amount": format_inr(shipping_paise as i64) }));
    }
    let tb: Option<Json> = o.get(11);
    if let Some(t) = tb.as_ref().filter(|t| t.get("taxPaise").is_some_and(Json::is_number)) {
        let n = |k: &str| t.get(k).and_then(Json::as_f64).unwrap_or(0.0);
        if n("taxPaise") > 0.0 {
            let (cgst, sgst, igst, rate) = (n("cgstPaise"), n("sgstPaise"), n("igstPaise"), n("ratePercent"));
            let inter = t.get("interState").and_then(Json::as_bool).unwrap_or(false);
            let intra_rows = cgst > 0.0 || sgst > 0.0 || (!inter && igst == 0.0);
            let inter_rows = igst > 0.0 || (inter && cgst == 0.0);
            let mut rows = vec![json!({ "label": "Taxable value", "amount": format_inr(total as i64 - n("taxPaise") as i64) })];
            if intra_rows {
                rows.push(json!({ "label": format!("CGST ({}%)", js_num(rate / 2.0)), "amount": format_inr(cgst as i64) }));
                rows.push(json!({ "label": format!("SGST ({}%)", js_num(rate / 2.0)), "amount": format_inr(sgst as i64) }));
            }
            if inter_rows {
                rows.push(json!({ "label": format!("IGST ({}%)", js_num(rate)), "amount": format_inr(igst as i64) }));
            }
            d.insert("taxBreakdown".into(), Json::Array(rows));
        }
    }
    if let Some(p) = parcels {
        d.insert("parcels".into(), p);
    }
    let addr_id: Option<Uuid> = o.get(15);
    let addr = match addr_id {
        Some(a) => query_opt_c(ctx, r#"select name, line1, line2, city, pincode from "address" where id = $1"#, &[&a]).await?,
        None => None,
    };
    let payment_state = if method == "cod" && paid_at.is_none() {
        "cod"
    } else if method == "manual" && paid_at.is_none() {
        "unpaid"
    } else {
        "paid"
    };
    d.insert("paymentState".into(), json!(payment_state));
    d.insert("subtotalLabel".into(), json!(format_inr(o.get::<_, i32>(5) as i64)));
    let discount: i32 = o.get(6);
    if discount > 0 {
        let name = truthy(&o.get::<_, Option<String>>(7)).map(String::from).or_else(|| truthy(&o.get::<_, Option<String>>(8)).map(String::from));
        let label = name.map(|n| format!("Discount ({n})")).unwrap_or_else(|| "Discount".into());
        d.insert("discount".into(), json!({ "label": label, "amount": format!("\u{2212} {}", format_inr(discount as i64)) }));
    }
    d.insert("placedLabel".into(), json!(long_date(o.get(14))));
    let live: Vec<&Parcel> = views.iter().filter(|p| p.status != "cancelled").collect();
    let one = if live.len() == 1 { Some(live[0]) } else { None };
    if let Some(a) = &addr {
        let (name, l1, l2, city, pin): (Option<String>, Option<String>, Option<String>, Option<String>, Option<String>) = (a.get(0), a.get(1), a.get(2), a.get(3), a.get(4));
        let street = [truthy(&l1), truthy(&l2)].into_iter().flatten().collect::<Vec<_>>().join(", ");
        let js = |v: &Option<String>| v.clone().unwrap_or_else(|| "null".into());
        d.insert("shipTo".into(), json!([name, street, format!("{} {}", js(&city), js(&pin))]));
        if let Some(p) = one {
            let from = truthy(&p.city).map(String::from).unwrap_or_else(|| p.location_name.clone());
            if !from.is_empty() {
                let mut r = Map::new();
                r.insert("from".into(), json!(from));
                if p.location_name != from {
                    r.insert("fromNote".into(), json!(p.location_name));
                }
                r.insert("to".into(), json!(city));
                r.insert("toNote".into(), json!(name));
                if let Some(v) = truthy(&rate_name) {
                    r.insert("via".into(), json!(v));
                }
                if let Some(e) = estimate_range(&p.estimate) {
                    r.insert("etaLabel".into(), json!(e));
                }
                d.insert("route".into(), Json::Object(r));
            }
        }
    }
    let delivered = query_opt_c(
        ctx,
        r#"select s.delivered_at from "shipment" s where (s.order_id = $1 or exists (select 1 from "shipment_shared_order" sso where sso.shipment_id = s.id and sso.order_id = $1)) and s.delivered_at is not null order by s.delivered_at desc limit 1"#,
        &[order],
    )
    .await?;
    if let Some(at) = delivered.and_then(|r| r.get::<_, Option<DateTime<Utc>>>(0)) {
        d.insert("deliveredLabel".into(), json!(delivered_label(at)));
    }
    if let Some(p) = query_opt_c(ctx, r#"select provider_ref, provider_payment_id from "payment" where order_id = $1 and status = 'captured' order by created_at desc limit 1"#, &[order]).await? {
        let (r, pid): (Option<String>, Option<String>) = (p.get(0), p.get(1));
        d.insert("paymentRef".into(), json!(truthy(&pid).map(String::from).or(r)));
    }
    d.insert("paymentMethodLabel".into(), json!(PAYMENT_LABELS.iter().find(|(k, _)| *k == method).map(|(_, v)| v.to_string()).unwrap_or_else(|| method.clone())));
    if method == "manual" && paid_at.is_none() {
        let session: Option<Json> = query_opt_c(ctx, r#"select checkout_session from "payment" where order_id = $1 and provider = 'manual' order by attempt desc limit 1"#, &[order]).await?.and_then(|r| r.get(0));
        if let Some(lines) = payment_instructions(session.as_ref())? {
            d.insert("paymentInstructions".into(), json!(lines));
        }
    }
    if !secret.is_empty() {
        d.insert("orderUrl".into(), json!(thank_you_url(&order_s, number, secret, origin)));
    }
    if let Some(u) = returns_url {
        d.insert("returnsUrl".into(), json!(u));
    }
    if let Some(s) = &ship {
        let (w, t, ndr): (Option<String>, Option<String>, Option<String>) = (s.get(0), s.get(1), s.get(2));
        if let Some(w) = w {
            d.insert("waybill".into(), json!(w));
        }
        if let Some(t) = t {
            d.insert("trackingUrl".into(), json!(t));
        }
        if let Some(n) = ndr.filter(|n| !n.is_empty()) {
            d.insert("deliveryIssue".into(), json!({ "reasonLabel": n }));
        }
    }
    if let Some(b) = balance {
        d.insert("balance".into(), b);
    }
    let owed = if status == "cancelled" || status == "draft" || balance_paid.is_some() { 0 } else { balance_due.unwrap_or(0).max(0) as i64 };
    Ok(Some(Built { data: d, email: o.get(16), phone: o.get(17), number, draft_source: o.get(22), balance_owed: owed }))
}

/// `parsePreorderStoreSettings(raw)`: (unpaidAction, payWithinDays); the defaults when the blob
/// fails the schema as a whole.
fn preorder_settings(raw: Option<&Json>) -> (String, f64) {
    let fallback = ("none".to_string(), 10.0);
    let empty = Map::new();
    let o = match raw {
        None | Some(Json::Null) => &empty,
        Some(Json::Object(o)) => o,
        Some(_) => return fallback,
    };
    let int = |v: &Json, lo: f64, hi: f64| v.as_f64().is_some_and(|f| f.fract() == 0.0 && f >= lo && f <= hi);
    let ok = match o.get("autoRequestDaysBeforeShip") {
        None | Some(Json::Null) => true,
        Some(v) => int(v, 0.0, 90.0),
    } && match o.get("reminderDays") {
        None => true,
        Some(Json::Array(a)) => a.len() <= 2 && a.iter().all(|x| int(x, 1.0, 90.0)),
        Some(_) => false,
    } && match o.get("unpaidAction") {
        None => true,
        Some(v) => matches!(v.as_str(), Some("none" | "cancel_refund" | "cancel_keep")),
    } && match o.get("payWithinDays") {
        None => true,
        Some(v) => int(v, 1.0, 90.0),
    } && match o.get("note") {
        None | Some(Json::Null) => true,
        Some(Json::String(s)) => js_trim(s).encode_utf16().count() <= 500,
        Some(_) => false,
    };
    if !ok {
        return fallback;
    }
    (o.get("unpaidAction").and_then(Json::as_str).unwrap_or("none").to_string(), o.get("payWithinDays").and_then(Json::as_f64).unwrap_or(10.0))
}

/// `balanceData(order, settings)`.
fn balance_data(status: &str, total: i32, deposit: Option<i32>, due: Option<i32>, paid_at: Option<DateTime<Utc>>, requested_at: Option<DateTime<Utc>>, preorder: Option<&Json>) -> Option<Json> {
    let owed = if status == "cancelled" || status == "draft" || paid_at.is_some() { 0 } else { due.unwrap_or(0).max(0) as i64 };
    let mut b = Map::new();
    b.insert("dueLabel".into(), json!(format_inr(owed)));
    b.insert("depositLabel".into(), json!(format_inr(total as i64 - owed)));
    if deposit.is_none() {
        if due.is_none() && paid_at.is_none() {
            return None;
        }
        b.insert("kind".into(), json!("edit"));
        return Some(Json::Object(b));
    }
    let (action, within) = preorder_settings(preorder);
    if let Some(req) = requested_at.filter(|_| action != "none") {
        let pay_by = req + Duration::milliseconds((within * 86_400_000.0) as i64);
        b.insert("payByLabel".into(), json!(medium_date(pay_by)));
    }
    b.insert("depositNonRefundable".into(), json!(action == "cancel_keep"));
    Some(Json::Object(b))
}

/// `storeCreditTemplateData` for `order_placed`: what the order took from the balance. Other
/// preview templates add nothing, except `draft_invoice`, which the caller checks first.
pub async fn order_placed_credit(ctx: &Ctx<'_>, order: &Uuid) -> R<Option<Json>> {
    let rows = query_c(ctx, r#"select customer_id, amount_paise::int8 from "store_credit_entry" where order_id = $1 and kind = 'payment'"#, &[order]).await?;
    let used: i64 = -rows.iter().map(|r| r.get::<_, i64>(1)).sum::<i64>();
    let Some(customer) = rows.first().map(|r| r.get::<_, Uuid>(0)) else { return Ok(None) };
    if used <= 0 {
        return Ok(None);
    }
    let balance = super::kit_writes_money2::spendable_store_credit(ctx, customer).await?;
    Ok(Some(json!({ "change": { "kind": "used", "amountLabel": format_inr(used), "balanceLabel": format_inr(balance) } })))
}

// ---- buildCartTemplateData ------------------------------------------------------------------------

pub struct CartBuilt {
    pub data: Map<String, Json>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub customer: Option<Uuid>,
}

/// `buildCartTemplateData(ctx, cartId, actionUrl)`. None for a cart that is gone or empty.
pub async fn build_cart_template_data(ctx: &Ctx<'_>, cart: &Uuid, action_url: &str) -> R<Option<CartBuilt>> {
    let Some(c) = query_opt_c(ctx, r#"select customer_name, email, phone, customer_id from "cart" where id = $1"#, &[cart]).await? else { return Ok(None) };
    let name: Option<String> = query_opt_c(ctx, r#"select name from "store" where id = $1"#, &[&ctx.scope.member.store_id]).await?.map(|r| r.get(0));
    let lines = query_c(
        ctx,
        r#"select cl.quantity, cl.unit_price_paise, p.title, v.title from "cart_line" cl join "variant" v on v.id = cl.variant_id join "product" p on p.id = v.product_id where cl.cart_id = $1"#,
        &[cart],
    )
    .await?;
    if lines.is_empty() {
        return Ok(None);
    }
    let mut subtotal: i64 = 0;
    let items: Vec<Json> = lines
        .iter()
        .map(|l| {
            let (qty, unit): (i32, i32) = (l.get(0), l.get(1));
            let (pt, vt): (Option<String>, Option<String>) = (l.get(2), l.get(3));
            subtotal += qty as i64 * unit as i64;
            let title = [pt, vt.filter(|v| v != "Default")].into_iter().flatten().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" / ");
            json!({ "title": title, "quantity": qty, "priceLabel": format_inr(qty as i64 * unit as i64) })
        })
        .collect();
    let customer_name: Option<String> = c.get(0);
    let mut d = Map::new();
    d.insert("storeName".into(), json!(name.unwrap_or_default()));
    d.insert("customerName".into(), json!(customer_name.filter(|n| !n.is_empty()).unwrap_or_else(|| "there".into())));
    d.insert("totalLabel".into(), json!(format_inr(subtotal)));
    d.insert("lines".into(), Json::Array(items));
    d.insert("paymentMethodLabel".into(), json!(""));
    d.insert("actionUrl".into(), json!(action_url));
    Ok(Some(CartBuilt { data: d, email: c.get(1), phone: c.get(2), customer: c.get(3) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_dates_and_settings() {
        assert_eq!(format_inr(129_900), "₹1,299");
        assert_eq!(format_inr(12_345_678_90), "₹1,23,45,678.90");
        assert_eq!(format_inr(-50), "-₹0.50");
        assert_eq!(delivery_range("2026-11-21", "2026-11-24").as_deref(), Some("Sat, 21 Nov - Tue, 24 Nov"));
        assert_eq!(preorder_settings(None), ("none".into(), 10.0));
        assert_eq!(preorder_settings(Some(&json!({ "unpaidAction": "cancel_keep", "payWithinDays": 5 }))), ("cancel_keep".into(), 5.0));
        assert_eq!(preorder_settings(Some(&json!({ "unpaidAction": "cancel_keep", "payWithinDays": 500 }))), ("none".into(), 10.0));
        let b = balance_data("open", 10_000, Some(2_000), Some(8_000), None, None, None).unwrap();
        assert_eq!(b, json!({ "dueLabel": "₹80", "depositLabel": "₹20", "depositNonRefundable": false }));
        assert!(balance_data("open", 1, None, None, None, None, None).is_none());
    }
}
