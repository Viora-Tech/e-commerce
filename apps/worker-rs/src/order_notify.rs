//! Order messages from Rust: `deliverNotification` and `buildTemplateData`
//! (packages/core/src/notifications/deliver.ts) with the data helpers they read: `orderParcelsView`,
//! `emailParcels`, `taxLines`, `orderRouteData`, `orderEventData`, `productCoverImages`,
//! `paymentInstructionsOf`, `storeCreditTemplateData` (order_placed), `thankYouUrl`,
//! `storefrontOriginFor`. The words and HTML still come from the TS render step; the channels and
//! the send from src/deliver.rs. One `notification` row per channel (upsert on order, channel,
//! template), and channels that already sent this template are skipped unless `resend`.
//!
//! Also the messages with their own extra data: return and claim messages (`returnTemplateData`,
//! `claimPageUrl`), refund issued (`refundTemplateData`), shipping update (`trackingUpdateData`,
//! `previousWaybill`) and the COD & RTO app's confirm link (`codConfirmDelivery`).
//!
//! And the balance asks (`balanceUrl`), the draft invoice (`draftInvoiceLink`, the reminder
//! flag), "Complete your transfer" (only while the checkout draft waits) and the merchant's
//! unpaid-cancel notice (`merchantNotice`: the store's contact email, the cancel deadline).
//!
//! Ported subset. Everything below is refused with an error, so such a job stays on TS:
//! - a UPI / bank transfer abroad with an amount (Markets presentment money).
//!
//! Apps that add links or files to order emails (Affiliates' invite, GST invoices' links and PDFs)
//! run in the TS render step (`emailExtras`, the same `appEmailExtras` the TS worker calls); the
//! files go out as SES attachments.

use crate::deliver::{message_on, send_one, store_channels, DeliveryResult, Deps, SendCache};
use crate::jobs::affiliates::js_trim;
use crate::jobs::apps::parse_installed;
use crate::jobs::store_credit::{due_lots, open_store_credit_lots};
use chrono::{DateTime, Datelike, Duration, NaiveDate, Timelike, Utc, Weekday};
use deadpool_postgres::Transaction;
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value as Json};
use sha2::Sha256;
use uuid::Uuid;

const IST: i64 = 330 * 60;
const ORDER_LINK_TTL_MS: i64 = 10 * 365 * 86_400_000;
const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const COD_LINK_TTL_MS: i64 = 7 * 86_400_000;
const BALANCE_LINK_TTL_MS: i64 = 60 * 86_400_000;
const INVOICE_LINK_TTL_MS: i64 = 30 * 86_400_000;
const HOUR_MS: i64 = 3_600_000;

// ---- formatting, the en-IN / Asia/Kolkata output of Intl ---------------------------------------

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

/// `formatInZone(at, { day: 'numeric', month: 'long', year: 'numeric' })`: "21 November 2026".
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

/// `deliveredFormat` in en-GB, IST: "Sat 21 Nov, 14:14" (hour not padded).
pub fn delivered_label(at: DateTime<Utc>) -> String {
    let w = ist(at);
    format!("{} {} {}, {}:{:02}", short_weekday(w.weekday()), w.day(), short_month(w.month0()), w.hour(), w.minute())
}

/// `formatDeliveryRange(earliest, latest)` (en-IN, civil dates): "Sat, 21 Nov - Tue, 24 Nov".
pub fn delivery_range(earliest: &str, latest: &str) -> Option<String> {
    let f = |civil: &str| -> Option<String> {
        let d = NaiveDate::parse_from_str(civil, "%Y-%m-%d").ok()?;
        Some(format!("{}, {} {}", short_weekday(d.weekday()), d.day(), short_month(d.month0())))
    };
    Some(if earliest == latest { f(earliest)? } else { format!("{} - {}", f(earliest)?, f(latest)?) })
}

/// JS `String(n)` for the GST rate halves (18 / 2 = 9, 5 / 2 = 2.5).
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

// ---- signed links and origins ----------------------------------------------------------------

/// `signOrderToken(purpose, orderId, secret, ttlMs, now)`: `<order>.<expiry ms>.<hmac>`.
fn sign_order_token(purpose: &str, order: Uuid, secret: &str, ttl_ms: i64, now_ms: i64) -> String {
    use base64::Engine;
    let body = format!("{order}.{}", now_ms + ttl_ms);
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(format!("{purpose}:{body}").as_bytes());
    let sig = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    format!("{body}.{sig}")
}

/// `thankYouUrl(orderId, number, secret, storefrontUrl, now)`.
pub fn thank_you_url(order: Uuid, number: i32, secret: &str, storefront: &str, now_ms: i64) -> String {
    let token = sign_order_token("order-view", order, secret, ORDER_LINK_TTL_MS, now_ms);
    let r = if number < 0 { format!("D{}", -(number as i64)) } else { number.to_string() };
    format!("{}/checkout/thank-you/{r}?t={token}", storefront.strip_suffix('/').unwrap_or(storefront))
}

/// `balanceUrl(orderId, secret, storefrontUrl, now)`: `/checkout/balance/<token>`.
fn balance_url(order: Uuid, secret: &str, base: &str, now_ms: i64) -> String {
    format!("{}/checkout/balance/{}", base.strip_suffix('/').unwrap_or(base), sign_order_token("balance", order, secret, BALANCE_LINK_TTL_MS, now_ms))
}

/// `invoiceUrl(orderId, secret, storefrontUrl, now)`: `/checkout/invoice/<token>`.
fn invoice_url(order: Uuid, secret: &str, base: &str, now_ms: i64) -> String {
    format!("{}/checkout/invoice/{}", base.strip_suffix('/').unwrap_or(base), sign_order_token("draft-invoice", order, secret, INVOICE_LINK_TTL_MS, now_ms))
}

fn medium_month(w: &chrono::NaiveDateTime) -> &'static str {
    if w.month() == 9 {
        "Sept"
    } else {
        short_month(w.month0())
    }
}

/// `formatInZone(at, { dateStyle: 'medium' })` (en-IN, IST): "5 Sept 2026".
pub fn medium_date(at: DateTime<Utc>) -> String {
    let w = ist(at);
    format!("{} {} {}", w.day(), medium_month(&w), w.year())
}

/// `formatInZone(at, { dateStyle: 'medium', timeStyle: 'short' })` (en-IN, IST): "25 Dec 2026, 1:00 pm".
pub fn medium_date_time(at: DateTime<Utc>) -> String {
    let w = ist(at);
    let month = medium_month(&w);
    let h12 = match w.hour() % 12 {
        0 => 12,
        h => h,
    };
    format!("{} {month} {}, {h12}:{:02} {}", w.day(), w.year(), w.minute(), if w.hour() < 12 { "am" } else { "pm" })
}

/// `codConfirmUrl(orderId, secret, base, now)`: `/cod/<token>` on the store's domain.
fn cod_confirm_url(order: Uuid, secret: &str, base: &str, now_ms: i64) -> String {
    format!("{}/cod/{}", base.strip_suffix('/').unwrap_or(base), sign_order_token("cod-confirm", order, secret, COD_LINK_TTL_MS, now_ms))
}

/// `storefrontOriginFor(tx, storeId, fallback)`.
pub async fn storefront_origin(tx: &Transaction<'_>, store: Uuid, fallback: &str) -> anyhow::Result<String> {
    let base = reqwest::Url::parse(fallback)?;
    let host: Option<String> = tx
        .query_opt("select hostname from store_domain where store_id = $1 and is_primary = true and status = 'active' limit 1", &[&store])
        .await?
        .map(|r| r.get(0));
    let local = base.host_str().is_some_and(|h| h == "localhost" || h.ends_with(".localhost"));
    Ok(match host {
        Some(h) if !local => format!("https://{h}"),
        _ => base.origin().ascii_serialization(),
    })
}

// ---- the parcels view --------------------------------------------------------------------------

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

/// `orderParcelsView(tx, orderId)`: parcels in order, an emptied cancelled one left out.
async fn parcels_view(tx: &Transaction<'_>, order: Uuid) -> anyhow::Result<Vec<Parcel>> {
    let parcels = tx
        .query(
            "select fo.id, fo.status, fo.delivery_estimate, l.name, l.city, l.state_code from fulfillment_order fo \
             join location l on l.id = fo.location_id left join gst_registration g on g.id = fo.gst_registration_id \
             where fo.order_id = $1 order by fo.position asc",
            &[&order],
        )
        .await?;
    if parcels.is_empty() {
        return Ok(vec![]);
    }
    let lines = tx
        .query(
            "select fol.fulfillment_order_id, ol.title, ol.variant_title, fol.quantity from fulfillment_order_line fol \
             join order_line ol on ol.id = fol.order_line_id where ol.order_id = $1 order by ol.id asc",
            &[&order],
        )
        .await?;
    let mut out = Vec::new();
    for p in parcels {
        let id: Uuid = p.get(0);
        let code = p.get::<_, Option<String>>(5).map(|c| js_trim(&c).to_uppercase()).filter(|c| !c.is_empty());
        let mine: Vec<ParcelLine> = lines
            .iter()
            .filter(|l| l.get::<_, Uuid>(0) == id)
            .map(|l| ParcelLine { title: l.get(1), variant_title: l.get(2), quantity: l.get(3) })
            .collect();
        let status: String = p.get(1);
        if status == "cancelled" && mine.is_empty() {
            continue;
        }
        out.push(Parcel {
            status,
            estimate: p.get(2),
            location_name: p.get(3),
            city: p.get(4),
            state_name: code.as_deref().and_then(state_name),
            lines: mine,
        });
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
                // A missing estimate is `null`, kept as a key.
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
}

const PAYMENT_LABELS: [(&str, &str); 6] =
    [("cod", "Cash on delivery"), ("manual", "UPI or bank transfer"), ("razorpay", "Razorpay"), ("razorpay_upi", "UPI"), ("gift_card", "Gift card"), ("store_credit", "Store credit")];

fn payment_instructions(session: Option<&Json>) -> anyhow::Result<Option<Vec<String>>> {
    let Some(s) = session.filter(|s| s.get("kind").and_then(Json::as_str) == Some("manual")) else { return Ok(None) };
    let i = s.get("instructions").cloned().unwrap_or(json!({}));
    let st = |v: &Json, k: &str| v.get(k).map(|x| match x {
        Json::String(s) => s.clone(),
        Json::Null => "null".into(),
        other => other.to_string(),
    }).unwrap_or_else(|| "undefined".into());
    let mut lines = Vec::new();
    if let Some(u) = i.get("upi").filter(|v| v.is_object()) {
        lines.push(format!("UPI ID: {} ({})", st(u, "id"), st(u, "payeeName")));
    }
    if let Some(b) = i.get("bank").filter(|v| v.is_object()) {
        lines.push(format!("Bank: {}, account {} ({}), IFSC {}", st(b, "bankName"), st(b, "accountNumber"), st(b, "accountName"), st(b, "ifsc")));
    }
    if let Some(a) = i.get("intlBank").filter(|v| v.is_object()) {
        if i.get("amount").is_some_and(|v| v.is_object()) {
            anyhow::bail!("a transfer abroad with an amount (formatCurrencyMinor) is not ported to worker-rs");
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

/// `buildTemplateData(ctx, orderId, storefrontUrl, settingsSecret)`. None when the order is not visible.
pub async fn build_template_data(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, order: Uuid, storefront: Option<&str>, secret: Option<&str>, now_ms: i64) -> anyhow::Result<Option<Built>> {
    let Some(o) = tx
        .query_opt(
            "select number, status, draft_number, customer_id, total_paise, subtotal_paise, discount_paise, discount_code, discount_label, \
             shipping_paise, shipping_rate_name, tax_breakdown, payment_method, checkout_paid_at, placed_at, shipping_address_id, \
             email, phone, deposit_paise, balance_due_paise, balance_paid_at, balance_requested_at from \"order\" where id = $1",
            &[&order],
        )
        .await?
    else {
        return Ok(None);
    };
    let number: i32 = o.get(0);
    let status: String = o.get(1);
    let draft_number: Option<i32> = o.get(2);
    let customer: Option<Uuid> = o.get(3);
    let total: i32 = o.get(4);
    let method: String = o.get::<_, Option<String>>(12).unwrap_or_default();
    let paid_at: Option<DateTime<Utc>> = o.get(13);
    let (deposit, balance_due, balance_paid): (Option<i32>, Option<i32>, Option<DateTime<Utc>>) = (o.get(18), o.get(19), o.get(20));
    let balance_requested: Option<DateTime<Utc>> = o.get(21);
    let srow = tx.query_opt("select name, returns, preorder from store where id = $1", &[&store]).await?;
    let balance = balance_data(
        &status,
        total,
        deposit,
        balance_due,
        balance_paid,
        balance_requested,
        srow.as_ref().and_then(|r| r.get::<_, Option<Json>>(2)).as_ref(),
    );
    let store_name: String = srow.as_ref().map(|r| r.get(0)).unwrap_or_default();
    let returns: Option<Json> = srow.as_ref().and_then(|r| r.get(1));
    let returns_url = match storefront {
        Some(base) if status != "draft" && deps.render.returns_link(returns.as_ref()).await? => Some(format!("{}/returns?order={number}", base.trim_end_matches('/'))),
        _ => None,
    };
    let lines = tx
        .query(
            "select ol.title, ol.variant_title, ol.quantity, ol.unit_price_paise, ol.preorder_note, v.product_id, m.url from order_line ol \
             left join variant v on v.id = ol.variant_id \
             left join media m on m.id = v.media_id and (m.content_type is null or m.content_type like 'image/%') \
             where ol.order_id = $1",
            &[&order],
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
        for r in tx
            .query(
                "select pm.product_id, m.url from product_media pm join media m on m.id = pm.media_id \
                 where pm.product_id = any($1) and (m.content_type is null or m.content_type like 'image/%') order by pm.position asc",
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
        Some(c) => tx.query_opt("select name from customer where id = $1", &[&c]).await?.and_then(|r| r.get(0)),
        None => None,
    };
    let carries = "(s.order_id = $1 or exists (select 1 from shipment_shared_order sso where sso.shipment_id = s.id and sso.order_id = $1))";
    let ship = tx
        .query_opt(&format!("select s.waybill, s.tracking_url, s.ndr_reason from shipment s where {carries} and s.status <> 'cancelled' order by s.created_at desc limit 1"), &[&order])
        .await?;
    let views = parcels_view(tx, order).await?;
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
    // taxLines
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
    // orderRouteData
    let addr_id: Option<Uuid> = o.get(15);
    let addr = match addr_id {
        Some(a) => tx.query_opt("select name, line1, line2, city, pincode from address where id = $1", &[&a]).await?,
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
    // orderEventData
    let delivered = tx
        .query_opt(&format!("select s.delivered_at from shipment s where {carries} and s.delivered_at is not null order by s.delivered_at desc limit 1"), &[&order])
        .await?;
    if let Some(at) = delivered.and_then(|r| r.get::<_, Option<DateTime<Utc>>>(0)) {
        d.insert("deliveredLabel".into(), json!(delivered_label(at)));
    }
    if let Some(p) = tx
        .query_opt("select provider_ref, provider_payment_id from payment where order_id = $1 and status = 'captured' order by created_at desc limit 1", &[&order])
        .await?
    {
        let (r, pid): (Option<String>, Option<String>) = (p.get(0), p.get(1));
        d.insert("paymentRef".into(), json!(truthy(&pid).map(String::from).or(r)));
    }
    d.insert("paymentMethodLabel".into(), json!(PAYMENT_LABELS.iter().find(|(k, _)| *k == method).map(|(_, v)| v.to_string()).unwrap_or_else(|| method.clone())));
    if method == "manual" && paid_at.is_none() {
        let session: Option<Json> = tx
            .query_opt("select checkout_session from payment where order_id = $1 and provider = 'manual' order by attempt desc limit 1", &[&order])
            .await?
            .and_then(|r| r.get(0));
        if let Some(lines) = payment_instructions(session.as_ref())? {
            d.insert("paymentInstructions".into(), json!(lines));
        }
    }
    if let (Some(base), Some(secret)) = (storefront, secret.filter(|s| !s.is_empty())) {
        d.insert("orderUrl".into(), json!(thank_you_url(order, number, secret, base, now_ms)));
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
    Ok(Some(Built { data: d, email: o.get(16), phone: o.get(17) }))
}

/// `parsePreorderStoreSettings(raw)`: (unpaidAction, payWithinDays); the defaults when the blob
/// fails the schema (a whole-object check, like zod).
fn preorder_settings(raw: Option<&Json>) -> (String, f64) {
    use crate::payment_settings::zodish::{J, Z};
    let schema = Z::obj(vec![
        ("autoRequestDaysBeforeShip", Z::int(0.0, 90.0).nullable().def(|| J::Null)),
        ("reminderDays", Z::arr(Z::int(1.0, 90.0), 0, 2).def(|| J::Arr(vec![J::Num(3.0), J::Num(6.0)]))),
        ("unpaidAction", Z::Enum(&["none", "cancel_refund", "cancel_keep"]).def(|| J::Str("none".into()))),
        ("payWithinDays", Z::int(1.0, 90.0).def(|| J::Num(10.0))),
        ("note", Z::trimmed(0, 500).nullable().def(|| J::Null)),
    ]);
    // `raw ?? {}`: a missing or JSON-null blob is the empty object.
    let input = match raw {
        None | Some(Json::Null) => J::obj(),
        Some(v) => J::from_value(v),
    };
    match schema.parse(Some(&input)) {
        Ok(Some(out)) => (
            out.get("unpaidAction").and_then(J::as_str).unwrap_or("none").to_string(),
            out.get("payWithinDays").and_then(J::as_f64).unwrap_or(10.0),
        ),
        _ => ("none".into(), 10.0),
    }
}

/// `balanceData(order, settings)`: what a deposit pre-order (or an order an edit left owing)
/// still owes; None on other orders.
fn balance_data(
    status: &str,
    total: i32,
    deposit: Option<i32>,
    due: Option<i32>,
    paid_at: Option<DateTime<Utc>>,
    requested_at: Option<DateTime<Utc>>,
    preorder: Option<&Json>,
) -> Option<Json> {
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

/// `spendableStoreCredit(ctx, customerId, now)`.
async fn spendable_store_credit(tx: &Transaction<'_>, customer: Uuid, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let Some(acc) = tx.query_opt("select balance_paise from store_credit_account where customer_id = $1", &[&customer]).await? else { return Ok(0) };
    let balance = acc.get::<_, i32>(0) as i64;
    let lots = open_store_credit_lots(tx, customer).await?;
    let due: i64 = due_lots(&lots, now).iter().map(|l| l.remaining).sum();
    Ok((balance - due).max(0))
}

/// `storeCreditTemplateData` for the ported templates (only `order_placed` adds anything).
async fn store_credit_data(tx: &Transaction<'_>, template: &str, order: Uuid, now: DateTime<Utc>) -> anyhow::Result<Option<Json>> {
    if template != "order_placed" {
        return Ok(None);
    }
    let rows = tx.query("select customer_id, amount_paise from store_credit_entry where order_id = $1 and kind = 'payment'", &[&order]).await?;
    let used: i64 = -rows.iter().map(|r| r.get::<_, i32>(1) as i64).sum::<i64>();
    let Some(customer) = rows.first().map(|r| r.get::<_, Uuid>(0)) else { return Ok(None) };
    if used <= 0 {
        return Ok(None);
    }
    let balance = spendable_store_credit(tx, customer, now).await?;
    Ok(Some(json!({ "change": { "kind": "used", "amountLabel": format_inr(used), "balanceLabel": format_inr(balance) } })))
}

/// `returnReasonLabel(reason)`.
fn return_reason_label(reason: &str) -> String {
    if let Some(custom) = reason.strip_prefix("custom:") {
        return custom.to_string();
    }
    if let Some(p) = reason.strip_prefix("problem:") {
        return match p {
            "not_on" => "It does not turn on",
            "clicks" => "It clicks twice or misses clicks",
            "wireless" => "The wireless keeps dropping",
            "other" => "Something else",
            _ => reason,
        }
        .to_string();
    }
    match reason {
        "damaged" => "It arrived damaged or broken",
        "wrong_item" => "I got the wrong item",
        "not_as_described" => "It does not match the photos or description",
        "quality" => "The quality is not good",
        "size" => "Wrong size",
        "changed_mind" => "I changed my mind",
        "other" => "Something else",
        _ => reason,
    }
    .to_string()
}

/// `returnTemplateData(ctx, returnId)`: the return's own lines and details; `None` when gone.
/// Fields TS leaves `undefined` are absent (`taxBreakdown` is removed from the order's data).
async fn return_template_data(tx: &Transaction<'_>, id: Uuid) -> anyhow::Result<Option<Map<String, Json>>> {
    let Some(r) = tx
        .query_opt(
            "select order_id, number, kind, reason, decision_note, pickup_method, pickup_waybill, refund_amount_paise, resolution from return_request where id = $1",
            &[&id],
        )
        .await?
    else {
        return Ok(None);
    };
    let order: Uuid = r.get(0);
    let lines = tx
        .query(
            "select l.title, l.variant_title, l.unit_price_paise, rl.quantity from return_request_line rl inner join order_line l on l.id = rl.order_line_id where rl.return_request_id = $1",
            &[&id],
        )
        .await?;
    let mut value = 0i64;
    let mut out_lines = Vec::new();
    for l in &lines {
        let (title, variant, unit, qty): (Option<String>, Option<String>, i32, i32) = (l.get(0), l.get(1), l.get(2), l.get(3));
        let line_total = qty as i64 * unit as i64;
        value += line_total;
        let parts: Vec<String> = [title, variant.filter(|v| v != "Default")].into_iter().flatten().filter(|s| !s.is_empty()).collect();
        out_lines.push(json!({ "title": parts.join(" / "), "quantity": qty, "priceLabel": format_inr(line_total) }));
    }
    let from: Option<i32> = tx.query_opt("select number from \"order\" where id = $1", &[&order]).await?.map(|r| r.get(0));
    let mut info = Map::new();
    info.insert("kind".into(), json!(r.get::<_, String>(2)));
    info.insert("label".into(), json!(format!("R-{}", r.get::<_, i32>(1))));
    if let Some(reason) = truthy(&r.get(3)) {
        info.insert("reasonLabel".into(), json!(return_reason_label(reason)));
    }
    let opt = |i: usize| r.get::<_, Option<String>>(i);
    if let Some(v) = opt(4) {
        info.insert("decisionNote".into(), json!(v));
    }
    if let Some(v) = opt(5) {
        info.insert("pickup".into(), json!(v));
    }
    if let Some(v) = opt(6) {
        info.insert("pickupWaybill".into(), json!(v));
    }
    if let Some(v) = r.get::<_, Option<i32>>(7) {
        info.insert("refundLabel".into(), json!(format_inr(v as i64)));
    }
    match opt(8).as_deref() {
        Some("store_credit") => {
            info.insert("refundMethod".into(), json!("store_credit"));
        }
        Some("refund") => {
            info.insert("refundMethod".into(), json!("original"));
        }
        _ => {}
    }
    if let Some(n) = from {
        info.insert("originalOrderNumber".into(), json!(n));
    }
    let mut m = Map::new();
    m.insert("lines".into(), Json::Array(out_lines));
    m.insert("totalLabel".into(), json!(format_inr(value)));
    m.insert("taxBreakdown".into(), Json::Null); // undefined: removed when merged
    m.insert("returnInfo".into(), Json::Object(info));
    Ok(Some(m))
}

/// `claimPageUrl(ctx, claimId, origin)`.
async fn claim_page_url(tx: &Transaction<'_>, store: Uuid, claim: Uuid, origin: &str) -> anyhow::Result<Option<String>> {
    let row = tx
        .query_opt(
            "select r.number, o.number from return_request r inner join \"order\" o on o.id = r.order_id where r.store_id = $1 and r.id = $2",
            &[&store, &claim],
        )
        .await?;
    Ok(row.map(|r| format!("{}/account/orders/{}/requests/{}", origin.strip_suffix('/').unwrap_or(origin), r.get::<_, i32>(1), r.get::<_, i32>(0))))
}

/// `refundTemplateData(ctx, refundId)`: `{ refund: { amountLabel, methodLabel, etaLabel? } }`.
async fn refund_template_data(tx: &Transaction<'_>, id: Uuid) -> anyhow::Result<Option<Json>> {
    let Some(r) = tx.query_opt("select payment_id, amount_paise, method, gift_card_id from refund where id = $1", &[&id]).await? else { return Ok(None) };
    let payment: Uuid = r.get(0);
    let provider: String = tx.query_opt("select provider from payment where id = $1", &[&payment]).await?.map(|p| p.get(0)).unwrap_or_default();
    let to_balance = r.get::<_, Option<String>>(2).as_deref() == Some("store_credit") && r.get::<_, Option<Uuid>>(3).is_none();
    let method = if to_balance {
        "your store credit balance".to_string()
    } else if provider == "gift_card" {
        "your gift card".into()
    } else if provider == "store_credit" {
        "your store credit balance".into()
    } else {
        PAYMENT_LABELS.iter().find(|(k, _)| *k == provider).map(|(_, v)| v.to_string()).unwrap_or_else(|| "your original payment method".into())
    };
    let mut refund = Map::new();
    refund.insert("amountLabel".into(), json!(format_inr(r.get::<_, i32>(1) as i64)));
    refund.insert("methodLabel".into(), json!(method));
    if !to_balance && !["gift_card", "store_credit", "cod", "manual"].contains(&provider.as_str()) {
        refund.insert("etaLabel".into(), json!("5 to 7 working days"));
    }
    Ok(Some(json!({ "refund": refund })))
}

/// `trackingUpdateData(ctx, orderId, shipmentId)`: the changed shipment's details, `None` when it
/// is gone or cancelled, or the shopper never got the shipped message.
async fn tracking_update_data(tx: &Transaction<'_>, order: Uuid, shipment: Option<Uuid>) -> anyhow::Result<Option<Map<String, Json>>> {
    let Some(sid) = shipment else { return Ok(None) };
    let Some(row) = tx.query_opt("select waybill, tracking_url, carrier, provider, status from shipment where id = $1 and order_id = $2", &[&sid, &order]).await? else {
        return Ok(None);
    };
    if row.get::<_, String>(4) == "cancelled" {
        return Ok(None);
    }
    let told = tx.query_opt("select id from notification where order_id = $1 and template = 'order_shipped' and status = 'sent' limit 1", &[&order]).await?;
    if told.is_none() {
        return Ok(None);
    }
    let previous: Option<String> = tx
        .query_opt("select waybill from shipment where order_id = $1 and id <> $2 order by created_at desc limit 1", &[&order, &sid])
        .await?
        .map(|r| r.get::<_, String>(0))
        .filter(|w| !w.is_empty());
    let waybill: String = row.get(0);
    let mut m = Map::new();
    m.insert("waybill".into(), json!(waybill));
    if let Some(u) = row.get::<_, Option<String>>(1) {
        m.insert("trackingUrl".into(), json!(u));
    }
    let carrier = row.get::<_, Option<String>>(2).map(|c| js_trim(&c).to_string()).filter(|c| !c.is_empty());
    let provider: String = row.get(3);
    let app_id = !provider.is_empty() && provider.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-');
    if let Some(label) = carrier.or_else(|| (!app_id).then_some(provider)) {
        m.insert("courierLabel".into(), json!(label));
    }
    if let Some(p) = previous.filter(|p| *p != waybill) {
        m.insert("previousWaybill".into(), json!(p));
    }
    Ok(Some(m))
}

/// `{ ...data, ...extra }` where a JSON null in `extra` stands for a TS `undefined` (key dropped).
fn spread(data: &mut Map<String, Json>, extra: Map<String, Json>) {
    for (k, v) in extra {
        if v.is_null() {
            data.shift_remove(&k);
        } else {
            data.insert(k, v);
        }
    }
}

pub struct NotifyInput {
    pub order: Uuid,
    pub template: String,
    /// The merchant's own subject and note ("Review email"), `opts.data = { custom }`.
    pub custom: Option<Json>,
    pub requires: Option<String>,
    pub resend: bool,
    /// For return and claim messages: which return the message is about.
    pub return_id: Option<Uuid>,
    /// For refund_issued: which refund the message reports.
    pub refund_id: Option<Uuid>,
    /// For shipping_update: the shipment whose tracking changed.
    pub shipment_id: Option<Uuid>,
}

/// `deliverNotification(ctx, { orderId, template }, opts)` for the ported templates.
pub async fn deliver_notification(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, input: &NotifyInput) -> anyhow::Result<Vec<DeliveryResult>> {
    let template = input.template.as_str();
    let srow = tx.query_opt("select notifications, apps, name, contact_email from store where id = $1", &[&store]).await?;
    let notifications: Option<Json> = srow.as_ref().and_then(|r| r.get(0));
    let apps: Option<Json> = srow.as_ref().and_then(|r| r.get(1));
    let store_name: String = srow.as_ref().map(|r| r.get(2)).unwrap_or_default();
    let contact: Option<String> = srow.as_ref().and_then(|r| r.get(3));
    let installed = parse_installed(apps.as_ref());
    let now_ms = crate::bull::now_ms();
    let now = chrono::TimeZone::timestamp_millis_opt(&Utc, now_ms).unwrap();
    let secret = std::env::var("SETTINGS_SECRET").ok();
    let fallback = std::env::var("STOREFRONT_URL").ok().filter(|s| !s.is_empty());
    let storefront = match &fallback {
        Some(f) => Some(storefront_origin(tx, store, f).await?),
        None => None,
    };
    let Some(built) = build_template_data(tx, deps, store, input.order, storefront.as_deref(), secret.as_deref(), now_ms).await? else { return Ok(vec![]) };
    if !message_on(deps, notifications.as_ref(), template).await? {
        return Ok(vec![]);
    }
    let o = tx
        .query_one("select status, checkout_paid_at, payment_method, cart_id, imported_from, draft_source, draft_expired_at from \"order\" where id = $1", &[&input.order])
        .await?;
    let (status, paid_at, method): (String, Option<DateTime<Utc>>, Option<String>) = (o.get(0), o.get(1), o.get(2));
    let (cart, imported, draft_source, draft_expired): (Option<Uuid>, Option<String>, Option<String>, Option<DateTime<Utc>>) = (o.get(3), o.get(4), o.get(5), o.get(6));
    match template {
        "payment_reminder" if status != "open" || paid_at.is_some() => return Ok(vec![]),
        "payment_pending" => {
            let open_draft = status == "draft" && draft_source.as_deref() == Some("checkout") && draft_expired.is_none();
            let waiting = status == "open" || open_draft;
            let offline = ["cod", "manual", "gift_card", "store_credit"].contains(&method.as_deref().unwrap_or("manual"));
            if !waiting || paid_at.is_some() || imported.is_some() || cart.is_none() || offline {
                return Ok(vec![]);
            }
        }
        "cod_pay_online" if status != "open" || paid_at.is_some() || method.as_deref() != Some("cod") => return Ok(vec![]),
        "order_edited" | "order_split" if status != "open" => return Ok(vec![]),
        _ => {}
    }
    let mut action_url: Option<String> = None;
    let secret_str = secret.as_deref().unwrap_or("");
    let (balance_due, balance_paid_at): (Option<i32>, Option<DateTime<Utc>>) = {
        let r = tx.query_one("select balance_due_paise, balance_paid_at from \"order\" where id = $1", &[&input.order]).await?;
        (r.get(0), r.get(1))
    };
    let open_checkout_draft = status == "draft" && draft_source.as_deref() == Some("checkout") && draft_expired.is_none();
    // `balanceOwed`: nothing to ask for once paid, cancelled, a draft or never a deposit order.
    if template == "balance_request" || template == "balance_reminder" {
        let owed = if status == "cancelled" || status == "draft" || balance_paid_at.is_some() { 0 } else { balance_due.unwrap_or(0).max(0) };
        if owed <= 0 {
            return Ok(vec![]);
        }
        if let Some(base) = &storefront {
            action_url = Some(balance_url(input.order, secret_str, base, now_ms));
        }
    }
    // `draftInvoiceLink`: a shopper's checkout draft pays on its own order page (and only while
    // it waits); a staff draft on the signed invoice page.
    let mut invoice_from_checkout = false;
    if template == "draft_invoice" {
        invoice_from_checkout = draft_source.as_deref() == Some("checkout");
        if invoice_from_checkout {
            if !open_checkout_draft {
                return Ok(vec![]);
            }
            let number: i32 = tx.query_one("select number from \"order\" where id = $1", &[&input.order]).await?.get(0);
            if let Some(base) = &storefront {
                action_url = Some(thank_you_url(input.order, number, secret_str, base, now_ms));
            }
        } else if let Some(base) = &storefront {
            action_url = Some(invoice_url(input.order, secret_str, base, now_ms));
        }
    }
    if template == "transfer_requested" && !open_checkout_draft {
        return Ok(vec![]);
    }
    let tracking = if template == "shipping_update" { tracking_update_data(tx, input.order, input.shipment_id).await? } else { None };
    if template == "shipping_update" && tracking.is_none() {
        return Ok(vec![]);
    }
    let returned = match input.return_id {
        Some(id) => return_template_data(tx, id).await?,
        None => None,
    };
    if template.starts_with("return_") && returned.is_none() {
        return Ok(vec![]);
    }
    if template == "claim_message" {
        let (Some(_), Some(id)) = (&returned, input.return_id) else { return Ok(vec![]) };
        if let Some(origin) = &storefront {
            if let Some(page) = claim_page_url(tx, store, id, origin).await? {
                action_url = Some(page);
            }
        }
    }
    let refunded = match input.refund_id {
        Some(id) => refund_template_data(tx, id).await?,
        None => None,
    };
    if template == "refund_issued" && refunded.is_none() {
        return Ok(vec![]);
    }
    let credit = store_credit_data(tx, template, input.order, now).await?;
    // `merchantNotice`: the merchant's own email, while the order still waits unpaid.
    let mut merchant: Option<(String, String)> = None;
    if template == "unpaid_cancel_notice" {
        let s = tx.query_one("select contact_email, payments from store where id = $1", &[&store]).await?;
        let (email, payments): (Option<String>, Option<Json>) = (s.get(0), s.get(1));
        let o = tx.query_one("select placed_at, unpaid_cancel_notice_at from \"order\" where id = $1", &[&input.order]).await?;
        let (placed, notice): (DateTime<Utc>, Option<DateTime<Utc>>) = (o.get(0), o.get(1));
        let Some(email) = email.filter(|e| !e.is_empty()) else { return Ok(vec![]) };
        if status != "open" || paid_at.is_some() {
            return Ok(vec![]);
        }
        // `manualCancelAt(hours, o)`: the later of the window and the notice's own wait.
        let hours = crate::payment_settings::manual_cancel_hours(payments.as_ref());
        let by_window = placed.timestamp_millis() as f64 + hours * HOUR_MS as f64;
        let notice_hours = if hours < 24.0 { hours / 2.0 } else { 12.0 };
        let by_notice = notice.map_or(0.0, |n| n.timestamp_millis() as f64 + notice_hours * HOUR_MS as f64);
        let at = chrono::TimeZone::timestamp_millis_opt(&Utc, by_window.max(by_notice) as i64).unwrap();
        merchant = Some((email, medium_date_time(at)));
    }
    let mut channels = store_channels(tx, store, &store_name, notifications.as_ref(), contact).await?;
    // `codConfirmDelivery`: the confirm link by WhatsApp when the store has it and the order a
    // phone, email otherwise; nothing once the order no longer waits for an answer.
    if template == "cod_confirm" {
        let o = tx.query_opt("select status, cod_verification from \"order\" where id = $1", &[&input.order]).await?;
        let waiting = o.as_ref().is_some_and(|o| o.get::<_, String>(0) == "open" && o.get::<_, Option<String>>(1).as_deref() == Some("pending"));
        if !waiting {
            return Ok(vec![]);
        }
        action_url = storefront.as_ref().map(|base| cod_confirm_url(input.order, secret.as_deref().unwrap_or(""), base, now_ms));
        let phone: Vec<_> = if truthy(&built.phone).is_some() { channels.iter().filter(|c| !c.is_email()).cloned().collect() } else { vec![] };
        channels = if phone.is_empty() { channels.into_iter().filter(|c| c.is_email()).collect() } else { phone };
    }
    // `opts.extras` (`appEmailExtras`): installed apps' links and files, made by the apps in the TS
    // render step. Only asked when an app that has them is installed (or is core).
    let extra_apps = crate::jobs::outbox_relay::email_extra_apps();
    let wants_extras = !installed.is_empty() && extra_apps.iter().any(|a| a == "core" || installed.contains(a));
    let (links, attachments) = if wants_extras {
        deps.render.email_extras(&store.to_string(), &input.order.to_string(), template, fallback.as_deref()).await?
    } else {
        (vec![], vec![])
    };
    let already = tx.query("select channel, status from notification where order_id = $1 and template = $2", &[&input.order, &template]).await?;
    let mut data = built.data;
    if let Some(u) = action_url {
        data.insert("actionUrl".into(), json!(u));
    }
    if let Some(mut r) = returned {
        if template == "return_exchanged" {
            r = r.into_iter().filter(|(k, _)| k == "returnInfo").collect();
        }
        spread(&mut data, r);
    }
    if let Some(Json::Object(r)) = refunded {
        spread(&mut data, r);
    }
    if let Some(c) = credit {
        data.insert("storeCredit".into(), c);
    }
    if let Some(t) = tracking {
        spread(&mut data, t);
    }
    if let Some((_, deadline)) = &merchant {
        data.insert("deadlineLabel".into(), json!(deadline));
    }
    // A draft invoice sent again is a reminder, and says so; a checkout draft always is one.
    if template == "draft_invoice" && (invoice_from_checkout || already.iter().any(|r| r.get::<_, String>(1) == "sent")) {
        data.insert("reminder".into(), json!(true));
    }
    if let Some(c) = &input.custom {
        data.insert("custom".into(), c.clone());
    }
    if !links.is_empty() {
        data.insert("links".into(), Json::Array(links));
    }
    let data = Json::Object(data);
    let sent: Vec<String> = if input.resend {
        vec![]
    } else {
        already.iter().filter(|r| matches!(r.get::<_, String>(1).as_str(), "sent" | "skipped")).map(|r| r.get(0)).collect()
    };
    let sid = store.to_string();
    let mut cache = SendCache::default();
    cache.attachments = attachments;
    let mut results = Vec::new();
    for channel in &channels {
        let requires = if channel.is_email() { "email" } else { "phone" };
        if input.requires.as_deref().is_some_and(|r| r != requires) {
            continue;
        }
        // Merchant messages go by email only, to the store's contact address.
        if merchant.is_some() && !channel.is_email() {
            continue;
        }
        let to = match &merchant {
            Some((email, _)) => Some(email.as_str()),
            None if channel.is_email() => built.email.as_deref(),
            None => built.phone.as_deref(),
        };
        let Some(to) = to.filter(|t| !t.is_empty()) else { continue };
        if sent.iter().any(|s| s == channel.id()) {
            continue;
        }
        let r = send_one(tx, deps, &mut cache, &sid, channel, template, &data, to).await?;
        let (st, provider_ref, error) = r.row();
        let id = channel.id();
        tx.execute(
            "insert into notification (id, store_id, order_id, channel, template, \"to\", status, provider_ref, error) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) \
             on conflict (order_id, channel, template) do update set status = excluded.status, provider_ref = excluded.provider_ref, error = excluded.error",
            &[&Uuid::now_v7(), &store, &input.order, &id, &template, &to, &st, &provider_ref, &error],
        )
        .await?;
        results.push(DeliveryResult { channel: id.to_string(), to: to.to_string(), ok: matches!(r, crate::ses::SendResult::Sent(_)), error: error.map(String::from), skipped: st == "skipped" });
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn labels_like_intl() {
        let at = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc);
        assert_eq!(long_date(at("2026-11-21T08:44:00Z")), "21 November 2026");
        assert_eq!(long_date(at("2026-01-05T18:31:00Z")), "6 January 2026");
        assert_eq!(delivered_label(at("2026-11-21T08:44:00Z")), "Sat 21 Nov, 14:14");
        assert_eq!(delivered_label(at("2026-01-05T18:31:00Z")), "Tue 6 Jan, 0:01");
        assert_eq!(delivered_label(at("2026-12-31T06:30:00Z")), "Thu 31 Dec, 12:00");
        assert_eq!(delivery_range("2026-11-21", "2026-11-24").unwrap(), "Sat, 21 Nov - Tue, 24 Nov");
        assert_eq!(delivery_range("2026-11-21", "2026-11-21").unwrap(), "Sat, 21 Nov");
        assert_eq!(format_inr(701800), "₹7,018");
        assert_eq!(format_inr(12345678950), "₹12,34,56,789.50");
        assert_eq!(format_inr(-5), "-₹0.05");
        assert_eq!(js_num(2.5), "2.5");
        assert_eq!(js_num(9.0), "9");
        assert_eq!(medium_date_time(at("2026-12-25T07:30:00Z")), "25 Dec 2026, 1:00 pm");
        assert_eq!(medium_date_time(at("2026-01-10T18:30:00Z")), "11 Jan 2026, 12:00 am");
        assert_eq!(medium_date_time(at("2026-09-10T06:30:00Z")), "10 Sept 2026, 12:00 pm");
        assert_eq!(medium_date_time(at("2026-12-25T00:05:00Z")), "25 Dec 2026, 5:35 am");
        assert_eq!(medium_date(at("2026-09-04T20:00:00Z")), "5 Sept 2026");
        assert_eq!(preorder_settings(None), ("none".to_string(), 10.0));
        assert_eq!(preorder_settings(Some(&serde_json::json!({"unpaidAction": "cancel_keep", "payWithinDays": 5}))), ("cancel_keep".to_string(), 5.0));
        assert_eq!(preorder_settings(Some(&serde_json::json!({"unpaidAction": "cancel_keep", "reminderDays": [1, 2, 3]}))), ("none".to_string(), 10.0));
        let _ = Utc.timestamp_millis_opt(0);
    }
}
