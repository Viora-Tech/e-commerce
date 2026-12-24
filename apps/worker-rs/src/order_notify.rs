//! Order messages from Rust: `deliverNotification` and `buildTemplateData`
//! (packages/core/src/notifications/deliver.ts) with the data helpers they read: `orderParcelsView`,
//! `emailParcels`, `taxLines`, `orderRouteData`, `orderEventData`, `productCoverImages`,
//! `paymentInstructionsOf`, `storeCreditTemplateData` (order_placed), `thankYouUrl`,
//! `storefrontOriginFor`. The words and HTML still come from the TS render step; the channels and
//! the send from src/deliver.rs. One `notification` row per channel (upsert on order, channel,
//! template), and channels that already sent this template are skipped unless `resend`.
//!
//! Ported subset. Everything below is refused with an error, so such a job stays on TS:
//! - templates with their own extra data: balance asks, draft invoice, transfer requested,
//!   shipping update, return and claim messages, refund issued, the merchant's unpaid-cancel
//!   notice, the COD confirm link;
//! - orders that owe a balance (deposit pre-orders, an edit that left a balance);
//! - a UPI / bank transfer abroad with an amount (Markets presentment money);
//! - stores with an app that adds links or files to order emails (Affiliates, GST invoices),
//!   since those hooks run in the TS plugin host.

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
const NOT_PORTED_TEMPLATES: [&str; 13] = [
    "balance_request",
    "balance_reminder",
    "draft_invoice",
    "transfer_requested",
    "shipping_update",
    "claim_message",
    "refund_issued",
    "unpaid_cancel_notice",
    "cod_confirm",
    "return_requested",
    "return_received",
    "return_approved",
    "return_rejected",
];
/// Apps whose `orderLinks` / `emailAttachments` hooks add to order emails (packages/plugin-*).
const EMAIL_EXTRA_APPS: [&str; 2] = ["affiliates", "gst-invoices"];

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

/// `thankYouUrl(orderId, number, secret, storefrontUrl, now)`.
pub fn thank_you_url(order: Uuid, number: i32, secret: &str, storefront: &str, now_ms: i64) -> String {
    use base64::Engine;
    let body = format!("{order}.{}", now_ms + ORDER_LINK_TTL_MS);
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(format!("order-view:{body}").as_bytes());
    let sig = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    let r = if number < 0 { format!("D{}", -(number as i64)) } else { number.to_string() };
    format!("{}/checkout/thank-you/{r}?t={body}.{sig}", storefront.strip_suffix('/').unwrap_or(storefront))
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
             email, phone, deposit_paise, balance_due_paise, balance_paid_at from \"order\" where id = $1",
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
    // balanceData: only orders that owe nothing are ported.
    if deposit.is_some() || balance_due.is_some() || balance_paid.is_some() {
        anyhow::bail!("an order with a balance (balanceData) is not ported to worker-rs");
    }
    let srow = tx.query_opt("select name, returns from store where id = $1", &[&store]).await?;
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
    Ok(Some(Built { data: d, email: o.get(16), phone: o.get(17) }))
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

pub struct NotifyInput {
    pub order: Uuid,
    pub template: String,
    /// The merchant's own subject and note ("Review email"), `opts.data = { custom }`.
    pub custom: Option<Json>,
    pub requires: Option<String>,
    pub resend: bool,
}

/// `deliverNotification(ctx, { orderId, template }, opts)` for the ported templates.
pub async fn deliver_notification(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, input: &NotifyInput) -> anyhow::Result<Vec<DeliveryResult>> {
    let template = input.template.as_str();
    if NOT_PORTED_TEMPLATES.contains(&template) || template.starts_with("return_") {
        anyhow::bail!("template {template} is not ported to worker-rs");
    }
    let srow = tx.query_opt("select notifications, apps, name, contact_email from store where id = $1", &[&store]).await?;
    let notifications: Option<Json> = srow.as_ref().and_then(|r| r.get(0));
    let apps: Option<Json> = srow.as_ref().and_then(|r| r.get(1));
    let store_name: String = srow.as_ref().map(|r| r.get(2)).unwrap_or_default();
    let contact: Option<String> = srow.as_ref().and_then(|r| r.get(3));
    let installed = parse_installed(apps.as_ref());
    if let Some(app) = installed.iter().find(|a| EMAIL_EXTRA_APPS.contains(&a.as_str())) {
        anyhow::bail!("store has the {app} app, whose order email links / files are not ported to worker-rs");
    }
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
    let credit = store_credit_data(tx, template, input.order, now).await?;
    let channels = store_channels(tx, store, &store_name, notifications.as_ref(), contact).await?;
    let already = tx.query("select channel, status from notification where order_id = $1 and template = $2", &[&input.order, &template]).await?;
    let mut data = built.data;
    if let Some(c) = credit {
        data.insert("storeCredit".into(), c);
    }
    if let Some(c) = &input.custom {
        data.insert("custom".into(), c.clone());
    }
    let data = Json::Object(data);
    let sent: Vec<String> = if input.resend {
        vec![]
    } else {
        already.iter().filter(|r| matches!(r.get::<_, String>(1).as_str(), "sent" | "skipped")).map(|r| r.get(0)).collect()
    };
    let sid = store.to_string();
    let mut cache = SendCache::default();
    let mut results = Vec::new();
    for channel in &channels {
        let requires = if channel.is_email() { "email" } else { "phone" };
        if input.requires.as_deref().is_some_and(|r| r != requires) {
            continue;
        }
        let to = if channel.is_email() { built.email.as_deref() } else { built.phone.as_deref() };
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
        let _ = Utc.timestamp_millis_opt(0);
    }
}
