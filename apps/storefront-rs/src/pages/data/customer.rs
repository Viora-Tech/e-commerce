//! The signed-in shopper as a Liquid page reads them: the `customer` global (Shopify's shape) for
//! the session in the `wc_customer` cookie, as Next builds it (`customerForSession` in
//! core accounts/auth.ts, `loadLiquidCustomer` in theme-import/customer-data.ts,
//! `loadCustomerOrders` in customer-orders.ts, `customerDrop` in customer-drops.ts).
//!
//! Signed out, an unknown or expired token, an erased shopper or one with no email and no phone:
//! `customer` is nil. Money in hundredths of the page currency.
//!
//! `customer.phone` is stored encrypted (AES-256-GCM, `v1.`/`v2.` blobs). Decrypting it needs
//! the store's secret and an AES-GCM crate; the caller passes a decryptor. Without one an
//! encrypted phone is an error (the server then falls back to Next), never a wrong value.
use super::db::Tx;
use super::drops;
use super::model::ImageData;
use super::pricing::{presentment_cents, MarketPricing};
use super::AnyErr;
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

/// The shopper's session cookie (`CUSTOMER_COOKIE`).
pub const CUSTOMER_COOKIE: &str = "wc_customer";

/// Turns a stored `v1.`/`v2.` phone blob into the number, or None when the key does not fit.
pub type PhoneDecrypt<'a> = &'a (dyn Fn(&str) -> Option<String> + Send + Sync);

/// The `wc_customer` value from a `Cookie` header.
pub fn token_from_cookie(header: &str) -> Option<String> {
    header.split(';').find_map(|c| {
        let (k, v) = c.trim().split_once('=')?;
        (k == CUSTOMER_COOKIE).then(|| v.to_string())
    })
}

/// `TOKEN`: what a session token looks like.
fn token_ok(t: &str) -> bool {
    (20..=100).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `hashSessionToken`: sha256, hex.
fn hash_token(t: &str) -> String {
    Sha256::digest(t.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `SignedInCustomer` + `LiquidCustomerData`.
#[derive(Clone, Debug)]
pub struct CustomerData {
    pub id: Uuid,
    pub email: Option<String>,
    pub name: Option<String>,
    pub phone: Option<String>,
    pub accepts_marketing: bool,
    pub tags: Vec<String>,
    pub orders_count: i64,
    pub total_spent: i64,
    pub default_address: Option<Value>,
    pub addresses_count: i64,
    pub orders: Vec<Value>,
}

/// Payment states where the whole order total was received (`customers/spent.ts`).
const SPENT: &str = "(select coalesce(sum(greatest(0, \
  (case when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise \
        when o.payment_status in ('partially_paid', 'authorized') then ( \
          select coalesce(sum(p.amount_paise), 0) from \"payment\" p where p.order_id = o.id and p.status = 'captured') \
        else 0 end) \
  - coalesce(o.carried_over_paise, 0) \
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0) \
  - (select coalesce(sum(r.amount_paise), 0) from \"refund\" r where r.order_id = o.id and r.status in ('processed', 'manual')))), 0)::int \
  from \"order\" o where o.customer_id = c.id and o.status <> 'draft' and not o.is_test)";

/// `addresses_count`: PARITY WITH A NEXT BUG. Next's subquery is
/// `select count(*) from customer_address where customer_id = id` (Drizzle leaves `customer.id`
/// unqualified, so it binds to customer_address.id) and always reads 0. Kept so the page matches
/// Next; the right query is `a.customer_id = c.id`. Fix both together.
///
/// The shopper whose session `token` is, with their counts, spend and latest orders; None when
/// signed out.
pub async fn load(
    tx: &Tx<'_>,
    token: Option<&str>,
    pricing: Option<&MarketPricing>,
    decrypt: Option<PhoneDecrypt<'_>>,
) -> Result<Option<CustomerData>, AnyErr> {
    let Some(token) = token.filter(|t| token_ok(t)) else { return Ok(None) };
    let hash = hash_token(token);
    let sql = format!(
        "select c.id, c.email, c.name, c.phone, c.accepts_marketing, c.tags, c.default_address, \
           (select count(*)::int from \"order\" o where o.customer_id = c.id and o.status not in ('draft', 'cancelled') and not o.is_test), \
           {SPENT}, \
           (select count(*)::int from customer_address a where a.customer_id = a.id) \
         from customer_session s inner join customer c on c.id = s.customer_id \
         where s.token_hash = $1 and s.expires_at > now() and c.anonymised_at is null limit 1"
    );
    let rows = tx.query(&sql, &[&hash]).await?;
    let Some(r) = rows.first() else { return Ok(None) };
    let stored: Option<String> = r.get(3);
    // `decryptCustomerPhone`: plain values pass through; a key that does not fit reads as none.
    let phone = match stored {
        Some(p) if p.starts_with("v1.") || p.starts_with("v2.") => match decrypt {
            Some(d) => d(&p),
            None => return Err("customer phone is encrypted and no decryptor was given".into()),
        },
        other => other,
    };
    let email: Option<String> = r.get(1);
    // A session needs something to know the shopper by.
    if email.as_deref().is_none_or(str::is_empty) && phone.as_deref().is_none_or(str::is_empty) {
        return Ok(None);
    }
    let id: Uuid = r.get(0);
    let orders = orders(tx, id, pricing).await?;
    Ok(Some(CustomerData {
        id,
        email,
        name: r.get(2),
        phone,
        accepts_marketing: r.get(4),
        tags: r.get(5),
        default_address: r.get::<_, Option<Value>>(6).filter(|v| !v.is_null()),
        orders_count: r.get::<_, i32>(7) as i64,
        total_spent: presentment_cents(r.get::<_, i32>(8) as i64, pricing, None),
        addresses_count: r.get::<_, i32>(9) as i64,
        orders,
    }))
}

/// First word, then the rest (`splitName`).
fn split_name(name: Option<&str>) -> (String, String) {
    let mut words = name.unwrap_or("").split_whitespace();
    let first = words.next().unwrap_or("").to_string();
    (first, words.collect::<Vec<_>>().join(" "))
}

fn map(m: &[(&str, &str)], k: &str) -> Option<String> {
    m.iter().find(|(x, _)| *x == k).map(|(_, v)| v.to_string())
}

const FULFILLMENT_STATUS: [(&str, &str); 7] = [
    ("unfulfilled", "unfulfilled"),
    ("partially_fulfilled", "partial"),
    ("fulfilled", "fulfilled"),
    ("shipped", "fulfilled"),
    ("partially_delivered", "fulfilled"),
    ("delivered", "fulfilled"),
    ("returned", "restocked"),
];
const FULFILLMENT_LABEL: [(&str, &str); 7] = [
    ("unfulfilled", "Unfulfilled"),
    ("partially_fulfilled", "Partially fulfilled"),
    ("fulfilled", "Packed"),
    ("shipped", "Shipped"),
    ("partially_delivered", "Partially delivered"),
    ("delivered", "Delivered"),
    ("returned", "Returned"),
];
const FINANCIAL_STATUS: [(&str, &str); 7] = [
    ("unpaid", "pending"),
    ("authorized", "authorized"),
    ("partially_paid", "partially_paid"),
    ("paid", "paid"),
    ("partially_refunded", "partially_refunded"),
    ("refunded", "refunded"),
    ("refund_needed", "paid"),
];
const FINANCIAL_LABEL: [(&str, &str); 6] = [
    ("pending", "Pending"),
    ("authorized", "Authorized"),
    ("partially_paid", "Partially paid"),
    ("paid", "Paid"),
    ("partially_refunded", "Partially refunded"),
    ("refunded", "Refunded"),
];

/// As many as Shopify hands `customer.orders` without paginating.
const ORDERS_LIMIT: i64 = 20;

struct OrderLine {
    id: Uuid,
    order: Uuid,
    title: String,
    variant_title: String,
    quantity: i64,
    unit: i64,
    product: Option<Uuid>,
    handle: Option<String>,
}

struct Consignment {
    id: Uuid,
    order: Uuid,
    created: DateTime<Utc>,
    company: String,
    number: String,
    url: Option<String>,
    /// (order line, quantity)
    lines: Vec<(Uuid, i64)>,
}

/// `loadCustomerOrders` + `orderDrop`: the latest placed or cancelled orders, newest first.
async fn orders(tx: &Tx<'_>, customer: Uuid, pricing: Option<&MarketPricing>) -> Result<Vec<Value>, AnyErr> {
    let orders = tx
        .query(
            "select id, number, status, payment_status, fulfillment_status, total_paise, subtotal_paise, shipping_paise, \
               placed_at, import_meta from \"order\" \
             where customer_id = $1 and status <> 'draft' and is_test = false order by placed_at desc limit $2",
            &[&customer, &ORDERS_LIMIT],
        )
        .await?;
    if orders.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<Uuid> = orders.iter().map(|r| r.get(0)).collect();
    let lines: Vec<OrderLine> = tx
        .query(
            "select ol.id, ol.order_id, ol.title, ol.variant_title, ol.quantity, ol.unit_price_paise, p.id, p.title, p.handle \
             from order_line ol left join variant v on v.id = ol.variant_id left join product p on p.id = v.product_id \
             where ol.order_id = any($1)",
            &[&ids],
        )
        .await?
        .iter()
        .map(|r| OrderLine {
            id: r.get(0),
            order: r.get(1),
            title: r.get::<_, Option<String>>(2).or_else(|| r.get(7)).unwrap_or_default(),
            variant_title: r.get::<_, Option<String>>(3).unwrap_or_default(),
            quantity: r.get::<_, i32>(4) as i64,
            unit: r.get::<_, i32>(5) as i64,
            product: r.get(6),
            handle: r.get(8),
        })
        .collect();
    let mut products: Vec<Uuid> = lines.iter().filter_map(|l| l.product).collect();
    products.sort();
    products.dedup();
    let images: Vec<(Uuid, String, Option<String>)> = if products.is_empty() {
        vec![]
    } else {
        tx.query(
            "select pm.product_id, m.url, m.alt from product_media pm inner join media m on m.id = pm.media_id \
             where pm.product_id = any($1) and pm.position = 0",
            &[&products],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect()
    };
    let ships = tx
        .query(
            "select id, order_id, fulfillment_order_id, provider, carrier, waybill, tracking_url, tracking, created_at \
             from shipment where order_id = any($1) and status <> 'cancelled' order by created_at desc",
            &[&ids],
        )
        .await?;
    let parcels: Vec<Uuid> = ships.iter().filter_map(|s| s.get::<_, Option<Uuid>>(2)).collect();
    let parcel_lines: Vec<(Uuid, Uuid, i64)> = if parcels.is_empty() {
        vec![]
    } else {
        tx.query(
            "select fulfillment_order_id, order_line_id, quantity from fulfillment_order_line where fulfillment_order_id = any($1)",
            &[&parcels],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get::<_, i32>(2) as i64))
        .collect()
    };
    let consignments: Vec<Consignment> = ships
        .iter()
        .map(|s| {
            let order: Uuid = s.get(1);
            let parcel: Option<Uuid> = s.get(2);
            let tracking: Option<Value> = s.get(7);
            Consignment {
                id: s.get(0),
                order,
                created: s.get(8),
                company: s.get::<_, Option<String>>(4).unwrap_or_else(|| s.get(3)),
                number: s.get(5),
                url: s.get::<_, Option<String>>(6).or_else(|| {
                    tracking.as_ref().and_then(|t| t.get("trackingUrl")).and_then(Value::as_str).map(String::from)
                }),
                lines: match parcel {
                    Some(p) => parcel_lines.iter().filter(|x| x.0 == p).map(|x| (x.1, x.2)).collect(),
                    None => lines.iter().filter(|l| l.order == order).map(|l| (l.id, l.quantity)).collect(),
                },
            }
        })
        .collect();
    Ok(orders
        .iter()
        .map(|o| {
            let id: Uuid = o.get(0);
            let number: i32 = o.get(1);
            let status: String = o.get(2);
            let payment: String = o.get(3);
            let fulfillment: String = o.get(4);
            let meta: Option<Value> = o.get(9);
            let mine: Vec<&OrderLine> = lines.iter().filter(|l| l.order == id).collect();
            let image_of = |l: &OrderLine| {
                images.iter().find(|i| Some(i.0) == l.product).map(|i| ImageData {
                    url: i.1.clone(),
                    alt: Some(i.2.clone().unwrap_or_else(|| l.title.clone())),
                    width: None,
                    height: None,
                    id: None,
                    variants: None,
                })
            };
            let line_item = |l: &OrderLine| {
                json!({
                    "id": drops::numeric_id(&l.id.to_string()),
                    "title": l.title,
                    "variant_title": l.variant_title,
                    "quantity": l.quantity,
                    "image": drops::image_or_null(image_of(l).as_ref()),
                    "url": l.handle.as_ref().map(|h| format!("/products/{h}")),
                })
            };
            let fulfillment_drop = |f: &Consignment| {
                let items: Vec<Value> = f
                    .lines
                    .iter()
                    .filter_map(|(line, q)| {
                        let l = mine.iter().find(|l| l.id == *line)?;
                        Some(json!({ "quantity": q, "line_item": line_item(l) }))
                    })
                    .collect();
                let count: i64 = items.iter().filter_map(|i| i["quantity"].as_i64()).sum();
                json!({
                    "id": drops::numeric_id(&f.id.to_string()),
                    "created_at": drops::iso(&f.created),
                    "tracking_company": f.company,
                    "tracking_number": f.number,
                    "tracking_numbers": if f.number.is_empty() { json!([]) } else { json!([f.number]) },
                    "tracking_url": f.url.clone().unwrap_or_default(),
                    "tracking_urls": f.url.iter().collect::<Vec<_>>(),
                    "item_count": count,
                    "fulfillment_line_items": items,
                })
            };
            let financial = map(&FINANCIAL_STATUS, &payment).unwrap_or_else(|| "pending".into());
            let url = format!("/account/orders/{number}");
            let name = meta
                .as_ref()
                .and_then(|m| m.get("name"))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .unwrap_or_else(|| format!("#{number}"));
            let cancelled_at = meta.as_ref().and_then(|m| m.get("cancelledAt")).cloned().filter(|v| !v.is_null()).unwrap_or(Value::Null);
            let mut out = Map::new();
            out.insert("id".into(), drops::numeric_id(&id.to_string()));
            out.insert("name".into(), json!(name));
            out.insert("order_number".into(), json!(number));
            out.insert("created_at".into(), json!(drops::iso(&o.get::<_, DateTime<Utc>>(8))));
            out.insert("cancelled".into(), json!(status == "cancelled"));
            out.insert("cancelled_at".into(), cancelled_at);
            out.insert("cancel_reason".into(), json!(""));
            out.insert("cancel_reason_label".into(), json!(""));
            out.insert("customer_url".into(), json!(url));
            out.insert("order_status_url".into(), json!(url));
            out.insert("financial_status_label".into(), json!(map(&FINANCIAL_LABEL, &financial).unwrap_or_default()));
            out.insert("financial_status".into(), json!(financial));
            out.insert(
                "fulfillment_status".into(),
                json!(map(&FULFILLMENT_STATUS, &fulfillment).unwrap_or_else(|| "unfulfilled".into())),
            );
            out.insert("fulfillment_status_label".into(), json!(map(&FULFILLMENT_LABEL, &fulfillment).unwrap_or_default()));
            let money = |col: usize| presentment_cents(o.get::<_, i32>(col) as i64, pricing, None);
            out.insert("total_price".into(), json!(money(5)));
            out.insert("subtotal_price".into(), json!(money(6)));
            out.insert("line_items_subtotal_price".into(), json!(money(6)));
            out.insert("shipping_price".into(), json!(money(7)));
            out.insert("item_count".into(), json!(mine.iter().map(|l| l.quantity).sum::<i64>()));
            let items: Vec<Value> = mine
                .iter()
                .map(|l| {
                    let price = presentment_cents(l.unit, pricing, None);
                    let line_price = presentment_cents(l.unit * l.quantity, pricing, None);
                    let shipped = consignments.iter().filter(|f| f.order == id).find(|f| f.lines.iter().any(|x| x.0 == l.id));
                    json!({
                        "id": drops::numeric_id(&l.id.to_string()),
                        "key": l.id.to_string(),
                        "title": l.title,
                        "product_title": l.title,
                        "variant_title": l.variant_title,
                        "variant": { "title": l.variant_title },
                        "quantity": l.quantity,
                        "price": price, "final_price": price, "original_price": price,
                        "line_price": line_price, "final_line_price": line_price, "original_line_price": line_price,
                        "image": drops::image_or_null(image_of(l).as_ref()),
                        "url": l.handle.as_ref().map(|h| format!("/products/{h}")),
                        "fulfillment": shipped.map(fulfillment_drop).unwrap_or(Value::Null),
                    })
                })
                .collect();
            out.insert("line_items".into(), Value::Array(items));
            Value::Object(out)
        })
        .collect())
}

/// `customerDrop`: Shopify's `customer` object, or nil.
pub fn drop(c: Option<&CustomerData>) -> Value {
    let Some(c) = c else { return Value::Null };
    let (first, last) = split_name(c.name.as_deref());
    let name = c
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(c.email.as_deref().filter(|s| !s.is_empty()))
        .or(c.phone.as_deref().filter(|s| !s.is_empty()))
        .unwrap_or("");
    let address = c.default_address.as_ref().map(|a| {
        let s = |k: &str| a.get(k).and_then(Value::as_str).map(String::from);
        let (af, al) = split_name(s("name").as_deref());
        let line1 = s("line1");
        let line2 = s("line2");
        let street: Vec<String> = [line1.clone(), line2.clone()].into_iter().flatten().filter(|x| !x.is_empty()).collect();
        let country = a.get("country").filter(|v| !v.is_null()).cloned().unwrap_or(json!("IN"));
        json!({
            "name": a.get("name").cloned().unwrap_or(Value::Null),
            "first_name": af,
            "last_name": al,
            "address1": a.get("line1").cloned().unwrap_or(Value::Null),
            "address2": line2.unwrap_or_default(),
            "street": street.join(", "),
            "city": a.get("city").cloned().unwrap_or(Value::Null),
            "province_code": a.get("stateCode").cloned().unwrap_or(Value::Null),
            "zip": a.get("pincode").cloned().unwrap_or(Value::Null),
            "country_code": country,
            "company": "",
            "phone": "",
        })
    });
    json!({
        "id": drops::numeric_id(&c.id.to_string()),
        "email": c.email.clone().unwrap_or_default(),
        "first_name": first,
        "last_name": last,
        "name": name,
        "phone": c.phone,
        "orders_count": c.orders_count,
        "total_spent": c.total_spent,
        "tags": c.tags,
        "accepts_marketing": c.accepts_marketing,
        "has_account": true,
        "addresses_count": c.addresses_count,
        "default_address": address,
        "orders": c.orders,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cookie_and_token() {
        assert_eq!(token_from_cookie("a=1; wc_customer=abcDEF_-0123456789xyz; b=2").as_deref(), Some("abcDEF_-0123456789xyz"));
        assert!(token_ok("abcDEF_-0123456789xyz"));
        assert!(!token_ok("short"));
        assert!(!token_ok("has space in it 0123456789"));
        assert_eq!(hash_token("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(split_name(Some("  Test  Shopper Parity ")), ("Test".into(), "Shopper Parity".into()));
        assert_eq!(split_name(None), (String::new(), String::new()));
    }
}
