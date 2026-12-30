//! `POST /rs/actions/checkout/place`: placeOrder that WRITES (Rust plan item 3, behind
//! `STOREFRONT_RS_PLACE=1` in Next, `lib/storefront-rs/place-write.ts`).
//!
//! Everything runs in ONE write transaction (read committed, `app.store_id` set, like
//! `withStore`), and is committed only when the order is placed. The steps and the maths are
//! place_plan.rs's (`place_facts`), on this same transaction, so what is written is exactly what
//! the plan computes; this file only adds the locks and the writes TS makes:
//!
//! - `lockCartOrReplay`: the cart row `for update`. A cart already converted with an order is
//!   handed back (Next's TS `placeOrder` then answers the replay, or writes the order again with
//!   another way to pay): one order per cart, never a second.
//! - `loadCart`'s re-price (`repriceCartLines`: live prices, then `priceDealExtras` with the
//!   checkout's code and contact). Pre-order campaign lines are handed back by the plan.
//! - The stock rows of the cart's variants are locked (`for update`, id order) before routing,
//!   as `routeAndReserve` locks them; then `holdAt` per parcel line, the low / out of stock
//!   crossing events (`watchStockCrossings`), and for a checkout draft the hold given straight
//!   back (`releaseReserved`), exactly as TS does.
//! - `keepAdClick` (`orderAdClick`), `upsertCheckoutCustomer` (encrypted phone + blind index,
//!   `customer.updated`, marketing consent), the order number or draft number
//!   (`store_counter`), the order row, `order.placed` / `order.transfer_requested`, the lines,
//!   the courier-request note, the parcels (`createFulfillmentOrders`), the discount uses
//!   (`recordDiscountUses`: claimed under the discount row's lock; a draft only notes them),
//!   the payment attempt (`createPaymentAttempt`, `<order id>:1`), `recomputeOrderStatuses`
//!   (webhooks_pay/apply.rs `recompute`) and `markCartConverted`.
//!
//! Answers:
//! - `{placed: PlaceOrderResult}`: committed. Next starts the gateway attempt after this
//!   (`payPlacedOrder`, as `placeOrderAndPay` does after its commit). Rust never calls a gateway.
//! - `{refused: {code, detail}}`: TS's refusal; NOTHING was written (rolled back). Next places the
//!   order itself, which refuses the same way with TS's own error and words.
//! - 501 + `x-rs-fallback`: not ported here; nothing was written. Next places it itself.
//!
//! Handed back on top of the plan's hand-backs: a cart already converted, the shopper's open
//! draft written again or closed (`prepareDraft` / `retireCheckoutDraft`), stock made from other
//! items (bundles, either way), an ad click whose time is not an ISO time, a pre-order parcel.
use super::super::db::WTx;
use super::super::discounts::{customer_usage_count, Applied, Shopper};
use crate::webhooks_pay::{apply::recompute, Fallback};
use super::super::NEW_ID;
use super::gst::js_trim;
use super::place_plan::{place_facts, Facts, Plan};
use crate::AnyErr;
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

pub enum Placed {
    /// Committed: the `PlaceOrderResult` TS answers.
    Answer(Value),
    /// TS's refusal; roll back.
    Refused(Value),
    /// Not ported; roll back.
    Fallback(String),
}

const LOW_STOCK_THRESHOLD: i64 = 5;
const AD_CLICK_WINDOW_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const NAME_MAX: usize = 80;

fn refused(code: &str, detail: Value) -> Placed {
    Placed::Refused(json!({ "refused": { "code": code, "detail": detail } }))
}

fn fb(why: &str) -> Placed {
    Placed::Fallback(why.to_string())
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(String::from)
}

fn uuid_of(v: &Value) -> Option<Uuid> {
    v.as_str().and_then(|s| Uuid::parse_str(s).ok())
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// JS `Date#toISOString`.
fn iso(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms).map(|d| d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()).unwrap_or_default()
}

/// JS `s.slice(0, n)` (UTF-16 units).
fn js_slice(s: &str, n: usize) -> String {
    let units: Vec<u16> = s.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&units)
}

// ---------- customer phone (customers/phone-crypto.ts, secrets.ts) ----------

fn phone_digits(s: &str) -> String {
    s.chars().filter(char::is_ascii_digit).collect()
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// `phoneBlindIndex`.
pub fn phone_blind_index(phone: &str, secret: &str) -> String {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(phone_digits(phone).as_bytes());
    hex(&mac.finalize().into_bytes())
}

/// `encryptSecret`: the `v2` blob under the current key, with a fresh 12-byte IV.
pub fn encrypt_secret(plain: &str, secret: &str, iv: [u8; 12]) -> String {
    let key: [u8; 32] = Sha256::digest(secret.as_bytes()).into();
    let cipher = Aes256Gcm::new_from_slice(&key).expect("32-byte key");
    let out = cipher.encrypt(Nonce::from_slice(&iv), plain.as_bytes()).expect("aes-gcm encrypt");
    let (ct, tag) = out.split_at(out.len() - 16);
    let e = |b: &[u8]| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b);
    format!("v2.{}.{}.{}.{}", &hex(&key)[..8], e(&iv), e(tag), e(ct))
}

/// 12 random bytes from Postgres (`gen_random_uuid`, a strong source), the version and variant
/// bits left out.
async fn random_iv(tx: &WTx<'_>) -> Result<[u8; 12], AnyErr> {
    let u: Uuid = tx.query("select gen_random_uuid()", &[]).await?[0].get(0);
    let b = u.as_bytes();
    Ok([b[0], b[1], b[2], b[3], b[4], b[5], b[7], b[9], b[10], b[11], b[12], b[13]])
}

/// `n` uuid v7 ids that sort in the order asked: one millisecond from Postgres' clock, the
/// position in the 12 `rand_a` bits, random bits from `gen_random_uuid` (as `NEW_ID`).
async fn ordered_new_ids(tx: &WTx<'_>, n: usize) -> Result<Vec<Uuid>, AnyErr> {
    if n == 0 {
        return Ok(vec![]);
    }
    let rows = tx
        .query(
            "select encode(set_bit(set_bit(set_bit(overlay(overlay(uuid_send(gen_random_uuid()) \
               placing substring(int8send(t.ms) from 3) from 1 for 6) \
               placing int2send(k::int2) from 7 for 2), 52, 1), 53, 1), 54, 1), 'hex')::uuid \
             from (select floor(extract(epoch from clock_timestamp()) * 1000)::bigint ms) t, \
               generate_series(0, $1::int8 - 1) k order by k",
            &[&(n.min(4095) as i64)],
        )
        .await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    if ids.len() != n {
        return Err("more than 4095 order lines".into());
    }
    Ok(ids)
}

// ---------- the Meta ad click (marketing/order-ad-click.ts, ad-click.ts) ----------

fn ad_name(v: Option<&Value>) -> Option<String> {
    let t = js_trim(v.and_then(Value::as_str)?);
    (!t.is_empty()).then(|| js_slice(t, NAME_MAX))
}

/// `parseAdClickTouch`: Ok(None) for no click; Err when the time is not one Rust reads like JS.
fn parse_ad_click(raw: Option<&Value>) -> Result<Option<(Map<String, Value>, i64)>, &'static str> {
    let Some(Value::Object(v)) = raw else { return Ok(None) };
    let Some(at) = v.get("at").and_then(Value::as_str) else { return Ok(None) };
    let ms = match chrono::DateTime::parse_from_rfc3339(at) {
        Ok(d) => d.timestamp_millis(),
        Err(_) => return Err("ad click time"),
    };
    let mut o = Map::new();
    o.insert("channel".into(), json!(if v.get("channel").and_then(Value::as_str) == Some("paid_search") { "paid_search" } else { "paid_social" }));
    for k in ["source", "campaign", "ad", "adSet"] {
        if let Some(n) = ad_name(v.get(k)) {
            o.insert(k.into(), json!(n));
        }
    }
    o.insert("at".into(), json!(iso(ms)));
    if v.get("matchedBy").and_then(Value::as_str) == Some("contact") {
        o.insert("matchedBy".into(), json!("contact"));
    }
    Ok(Some((o, ms)))
}

/// `liveAdClick`.
fn live(click: Option<(Map<String, Value>, i64)>, now: i64) -> Option<Map<String, Value>> {
    let (c, at) = click?;
    let age = now - at;
    (age >= -60_000 && age <= AD_CLICK_WINDOW_MS).then_some(c)
}

/// `orderAdClick`: the attribution the order keeps. Err: hand back.
async fn order_ad_click(
    tx: &WTx<'_>,
    cart: Uuid,
    attribution: Option<Value>,
    email: Option<&str>,
    phone: Option<&str>,
    declined: bool,
    now: i64,
) -> Result<Result<Option<Value>, &'static str>, AnyErr> {
    let (stored, touch): (Option<Value>, Option<Map<String, Value>>) = match attribution {
        None | Some(Value::Null) => (None, None),
        Some(Value::Object(mut m)) => (m.remove("adClick"), Some(m)),
        Some(_) => return Ok(Err("attribution not an object")),
    };
    let recorded = touch.clone().map(Value::Object);
    if declined {
        return Ok(Ok(recorded));
    }
    let own = match parse_ad_click(stored.as_ref()) {
        Ok(c) => live(c, now),
        Err(e) => return Ok(Err(e)),
    };
    let found = if own.is_some() {
        None
    } else {
        // `clickByContact`.
        let e = email.map(|e| e.trim().to_lowercase()).filter(|e| !e.is_empty());
        let d: String = phone.unwrap_or("").chars().filter(char::is_ascii_digit).collect();
        let p = (d.len() >= 6).then(|| d[d.len().saturating_sub(10)..].to_string());
        if e.is_none() && p.is_none() {
            None
        } else {
            let since = now - AD_CLICK_WINDOW_MS;
            let since_iso = iso(since);
            let rows = tx
                .query(
                    "select attribution from cart where store_id = $1 and status in ('open', 'converted', 'abandoned') \
                       and updated_at >= $2::text::timestamptz and id <> $3 and (attribution->'adClick'->>'at') >= $2::text \
                       and (($4::text is not null and lower(trim(email)) = $4) \
                         or ($5::text is not null and right(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = $5)) \
                     order by attribution->'adClick'->>'at' desc limit 1",
                    &[&tx.store, &since_iso, &cart, &e, &p],
                )
                .await?;
            let raw: Option<Value> = rows.first().and_then(|r| r.get::<_, Option<Value>>(0));
            match parse_ad_click(raw.as_ref().and_then(|a| a.get("adClick"))) {
                Ok(c) => live(c, now),
                Err(e) => return Ok(Err(e)),
            }
            .map(|mut c| {
                c.insert("matchedBy".into(), json!("contact"));
                c
            })
        }
    };
    let Some(click) = own.or(found) else { return Ok(Ok(recorded)) };
    let mut out = touch.unwrap_or_default();
    out.insert("adClick".into(), Value::Object(click));
    Ok(Ok(Some(Value::Object(out))))
}

// ---------- stock (order/routing-service.ts, inventory/stock-events.ts) ----------

/// `sellableAvailable`: tracked variants' available stock at selling locations.
async fn sellable(tx: &WTx<'_>, ids: &[Uuid]) -> Result<Vec<(Uuid, Uuid, i64)>, AnyErr> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    Ok(tx
        .query(
            "select v.id, v.product_id, coalesce(sum(il.on_hand - il.reserved) filter (where il.fulfils_online = true), 0)::int8 \
             from variant v left join inventory_level il on il.variant_id = v.id \
             where v.id = any($1) and v.track_inventory = true group by v.id, v.product_id",
            &[&ids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect())
}

/// `stockCrossings`: one event per product and type.
fn crossings(before: &[(Uuid, Uuid, i64)], after: &[(Uuid, Uuid, i64)], threshold: i64) -> Vec<(&'static str, Uuid, Uuid)> {
    let mut seen: Vec<String> = vec![];
    let mut out = vec![];
    for (v, p, now) in after {
        let was = before.iter().find(|b| b.0 == *v).map_or(0, |b| b.2);
        let ty = if was > 0 && *now <= 0 {
            "inventory.out"
        } else if was > threshold && *now <= threshold && *now > 0 {
            "inventory.low"
        } else {
            continue;
        };
        let key = format!("{ty}:{p}");
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        out.push((ty, *p, *v));
    }
    out
}

async fn hold_at(tx: &WTx<'_>, variant: Uuid, location: Uuid, quantity: i64) -> Result<(), AnyErr> {
    tx.execute(
        &format!(
            "insert into inventory_level (id, store_id, variant_id, location_id, on_hand, reserved) values ({NEW_ID}, $1, $2, $3, 0, $4::int8) \
             on conflict (variant_id, location_id) do update set reserved = inventory_level.reserved + $4::int8"
        ),
        &[&tx.store, &variant, &location, &quantity],
    )
    .await?;
    Ok(())
}

async fn release(tx: &WTx<'_>, held: &[(Uuid, Uuid, i64)]) -> Result<(), AnyErr> {
    for (v, l, q) in held {
        tx.execute("update inventory_level set reserved = greatest(0, reserved - $3::int8) where variant_id = $1 and location_id = $2", &[v, l, q]).await?;
    }
    Ok(())
}

async fn outbox(tx: &WTx<'_>, ty: &str, payload: Value) -> Result<(), AnyErr> {
    tx.execute(&format!("insert into outbox_event (id, store_id, type, payload) values ({NEW_ID}, $1, $2::text, $3::jsonb)"), &[&tx.store, &ty, &payload]).await?;
    Ok(())
}

async fn note(tx: &WTx<'_>, order: Uuid, body: &str) -> Result<(), AnyErr> {
    tx.execute(
        &format!("insert into order_note (id, store_id, order_id, body, author) values ({NEW_ID}, $1, $2, $3::text, 'system')"),
        &[&tx.store, &order, &body],
    )
    .await?;
    Ok(())
}

// ---------- numbers (order/order-number.ts) ----------

async fn take_order_number(tx: &WTx<'_>) -> Result<i64, AnyErr> {
    let bump = "update store_counter set value = greatest(value, (select next_order_number from store where id = $1)) + 1 \
                where store_id = $1 and name = 'order' returning value::int8";
    if let Some(r) = tx.query(bump, &[&tx.store]).await?.first() {
        return Ok(r.get::<_, i64>(0) - 1);
    }
    tx.execute(
        &format!(
            "insert into store_counter (id, store_id, name, value) values ({NEW_ID}, $1, 'order', (select next_order_number from store where id = $1)) \
             on conflict (store_id, name) do nothing"
        ),
        &[&tx.store],
    )
    .await?;
    let r = tx.query(bump, &[&tx.store]).await?;
    let Some(r) = r.first() else { return Err("STORE_NOT_VISIBLE".into()) };
    Ok(r.get::<_, i64>(0) - 1)
}

async fn take_draft_number(tx: &WTx<'_>) -> Result<i64, AnyErr> {
    tx.execute(
        &format!(
            "insert into store_counter (id, store_id, name, value) values ({NEW_ID}, $1, 'draft', \
               (select coalesce(max(draft_number), 0) + 1 from \"order\" where store_id = $1)) on conflict (store_id, name) do nothing"
        ),
        &[&tx.store],
    )
    .await?;
    let r = tx.query("update store_counter set value = value + 1 where store_id = $1 and name = 'draft' returning value::int8", &[&tx.store]).await?;
    let Some(r) = r.first() else { return Err("STORE_NOT_VISIBLE".into()) };
    Ok(r.get::<_, i64>(0) - 1)
}

// ---------- the customer (order/checkout-customer.ts, privacy/marketing-consent.ts) ----------

async fn upsert_customer(tx: &WTx<'_>, co: &Value, f: &Facts, secret: &str) -> Result<(Uuid, Uuid), AnyErr> {
    let (cemail, cphone) = match &f.contact {
        Some(c) => (c.0.clone().unwrap_or_default(), c.1.clone()),
        None => (s(co, "email").unwrap_or_default().trim().to_lowercase(), s(co, "phone").unwrap_or_default()),
    };
    let phone = if f.contact.is_some() { cphone } else { s(co, "phone").unwrap_or_default() };
    let name = s(co, "name").unwrap_or_default();
    let a = co.get("address").cloned().unwrap_or(Value::Null);
    let line2 = s(&a, "line2");
    let default_address = json!({
        "name": name,
        "line1": s(&a, "line1"),
        "line2": line2,
        "city": s(&a, "city"),
        "stateCode": s(&a, "stateCode"),
        "pincode": s(&a, "pincode"),
        "country": "IN",
        "phone": phone,
    });
    let (stored_phone, index) = if secret.is_empty() {
        (phone.clone(), None)
    } else {
        (encrypt_secret(&phone, secret, random_iv(tx).await?), Some(phone_blind_index(&phone, secret)))
    };
    let customer: Uuid = if cemail.is_empty() {
        let found = match &index {
            Some(i) => tx.query("select id from customer where phone_index = $1 order by updated_at desc limit 1", &[i]).await?,
            None => tx.query("select id from customer where phone_index is null and phone = $1 order by updated_at desc limit 1", &[&stored_phone]).await?,
        };
        match found.first().map(|r| r.get::<_, Uuid>(0)) {
            Some(id) => {
                tx.execute(
                    "update customer set phone = $2::text, phone_index = $3::text, name = $4::text, default_address = $5::jsonb, updated_at = now() where id = $1",
                    &[&id, &stored_phone, &index, &name, &default_address],
                )
                .await?;
                id
            }
            None => tx
                .query(
                    &format!(
                        "insert into customer (id, store_id, email, phone, phone_index, name, default_address) \
                         values ({NEW_ID}, $1, null, $2::text, $3::text, $4::text, $5::jsonb) returning id"
                    ),
                    &[&tx.store, &stored_phone, &index, &name, &default_address],
                )
                .await?[0]
                .get(0),
        }
    } else {
        tx.query(
            &format!(
                "insert into customer (id, store_id, email, phone, phone_index, name, default_address) \
                 values ({NEW_ID}, $1, $2::text, $3::text, $4::text, $5::text, $6::jsonb) \
                 on conflict (store_id, email) do update set \
                   phone = case when customer.phone_verified_at is null then excluded.phone else customer.phone end, \
                   phone_index = case when customer.phone_verified_at is null then excluded.phone_index else customer.phone_index end, \
                   name = excluded.name, default_address = excluded.default_address, updated_at = now() \
                 returning id"
            ),
            &[&tx.store, &cemail, &stored_phone, &index, &name, &default_address],
        )
        .await?[0]
            .get(0)
    };
    let address: Uuid = tx
        .query(
            &format!(
                "insert into address (id, store_id, name, line1, line2, city, state_code, pincode, country, province, phone) \
                 values ({NEW_ID}, $1, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, 'IN', null, $8::text) returning id"
            ),
            &[&tx.store, &name, &s(&a, "line1").unwrap_or_default(), &line2, &s(&a, "city").unwrap_or_default(), &s(&a, "stateCode").unwrap_or_default(), &s(&a, "pincode").unwrap_or_default(), &phone],
        )
        .await?[0]
        .get(0);
    // `recordCustomerChange(..., 'updated')`.
    outbox(tx, "customer.updated", json!({ "customerId": customer.to_string() })).await?;
    let m = co.get("marketing").cloned().unwrap_or(Value::Null);
    let yes = |k: &str| m.get(k).and_then(Value::as_bool) == Some(true) || m.get(k).is_some_and(|v| v.as_str().is_some_and(|s| !s.is_empty()));
    if yes("email") || yes("whatsapp") {
        if !cemail.is_empty() && yes("email") {
            consent(tx, customer, "email", "accepts_marketing").await?;
        }
        if yes("whatsapp") {
            consent(tx, customer, "whatsapp", "accepts_whatsapp").await?;
        }
    }
    Ok((customer, address))
}

/// `setMarketingConsent` for a checkout grant (actor: the customer).
async fn consent(tx: &WTx<'_>, customer: Uuid, channel: &str, column: &str) -> Result<(), AnyErr> {
    let r = tx
        .query(&format!("select {column}, anonymised_at is not null, unsubscribed_at is not null from customer where id = $1"), &[&customer])
        .await?;
    let Some(r) = r.first() else { return Ok(()) };
    let (current, anonymised, unsubscribed): (bool, bool, bool) = (r.get(0), r.get(1), r.get(2));
    if anonymised || (current && !unsubscribed) {
        return Ok(());
    }
    tx.execute(
        &format!(
            "update customer set {column} = true, marketing_consent_at = now(), marketing_consent_source = 'checkout', \
             unsubscribed_at = null, updated_at = now() where id = $1"
        ),
        &[&customer],
    )
    .await?;
    let actor = customer.to_string();
    tx.execute(
        &format!(
            "insert into marketing_consent_event (id, store_id, customer_id, channel, granted, source, actor_type, actor_id, created_at) \
             values ({NEW_ID}, $1, $2, $3::text, true, 'checkout', 'customer', $4::text, now())"
        ),
        &[&tx.store, &customer, &channel, &actor],
    )
    .await?;
    outbox(tx, "customer.subscribed", json!({ "customerId": actor })).await?;
    Ok(())
}

// ---------- discount uses (discounts/usage.ts) ----------

/// `usageTiers`.
fn usage_tiers(a: &Applied) -> Option<Value> {
    let groups = a.tier_groups.as_ref()?;
    Some(Value::Array(
        groups
            .iter()
            .filter_map(|g| {
                g.tier.as_ref().map(|t| {
                    json!({
                        "productIds": g.product_ids,
                        "items": super::gst::jnum(g.items),
                        "tierQuantity": super::gst::jnum(t.quantity),
                        "grossPaise": super::gst::jnum(g.gross),
                        "amountPaise": super::gst::jnum(g.amount),
                    })
                })
            })
            .collect(),
    ))
}

async fn reward_taken_back(tx: &WTx<'_>, discount: Uuid) -> Result<bool, AnyErr> {
    Ok(!tx.query("select 1 from loyalty_redemption where discount_id = $1 and status = 'cancelled' limit 1", &[&discount]).await?.is_empty())
}

/// `recordDiscountUses`. Some(refusal) when a use could not be claimed.
#[allow(clippy::too_many_arguments)]
async fn record_discount_uses(
    tx: &WTx<'_>,
    applied: &Applied,
    order: Uuid,
    customer: Option<Uuid>,
    email: Option<String>,
    phone: Option<String>,
    discount_paise: i64,
    note_only: bool,
) -> Result<Option<Placed>, AnyErr> {
    let single = [applied.clone()];
    let parts: &[Applied] = applied.parts.as_deref().unwrap_or(&single);
    let lower = email.map(|e| e.to_lowercase());
    for part in parts {
        let Ok(id) = Uuid::parse_str(&part.rule.id) else { return Ok(Some(fb("discount id"))) };
        let amount = if applied.parts.is_some() { part.amount as i64 } else { discount_paise };
        if !note_only {
            // `claimDiscountUse`: lock, re-check, count.
            let d = tx.query("select usage_per_customer from discount where id = $1 for update", &[&id]).await?;
            let unavailable = || refused("DISCOUNT_UNAVAILABLE", json!({ "discountId": id.to_string() }));
            let Some(d) = d.first() else { return Ok(Some(unavailable())) };
            if reward_taken_back(tx, id).await? {
                return Ok(Some(unavailable()));
            }
            if let Some(cap) = d.get::<_, Option<i32>>(0) {
                let who = Shopper { email: lower.clone(), phone: phone.clone(), state_code: None };
                if customer_usage_count(tx, &part.rule.id, &who).await? >= f64::from(cap) {
                    return Ok(Some(unavailable()));
                }
            }
            let claimed = tx
                .query(
                    "update discount set used_count = used_count + 1 where id = $1 and (usage_limit is null or used_count < usage_limit) returning id",
                    &[&id],
                )
                .await?;
            if claimed.is_empty() {
                return Ok(Some(unavailable()));
            }
        }
        tx.execute(
            &format!(
                "insert into discount_usage (id, store_id, discount_id, order_id, customer_id, email, amount_paise, tiers, counted) \
                 values ({NEW_ID}, $1, $2, $3, $4, $5::text, $6::int8, $7::jsonb, $8)"
            ),
            &[&tx.store, &id, &order, &customer, &lower, &amount, &usage_tiers(part), &!note_only],
        )
        .await?;
        if note_only && reward_taken_back(tx, id).await? {
            return Ok(Some(refused("DISCOUNT_UNAVAILABLE", json!({ "discountId": id.to_string() }))));
        }
    }
    Ok(None)
}

/// The order's `shipping` snapshot (createOrder), from the picked zone rate.
fn shipping_snapshot(o: &Value, shipping_paise: i64) -> Value {
    let mut m = Map::new();
    let put = |m: &mut Map<String, Value>, out: &str, key: &str| {
        if let Some(v) = o.get(key) {
            m.insert(out.into(), v.clone());
        }
    };
    put(&mut m, "rateId", "rateId");
    put(&mut m, "rateName", "name");
    put(&mut m, "zoneId", "zoneId");
    put(&mut m, "zoneName", "zoneName");
    put(&mut m, "listPricePaise", "listPricePaise");
    m.insert("pricePaise".into(), json!(shipping_paise));
    put(&mut m, "codSurchargePaise", "codSurchargePaise");
    put(&mut m, "minTransitDays", "minTransitDays");
    put(&mut m, "maxTransitDays", "maxTransitDays");
    if let Some(Value::Array(parts)) = o.get("parts") {
        let profiles: Vec<Value> = parts
            .iter()
            .map(|p| {
                let mut x = Map::new();
                for (out, key) in [("profileId", "profileId"), ("profileName", "profileName"), ("rateId", "rateId"), ("rateName", "name"), ("zoneId", "zoneId"), ("zoneName", "zoneName"), ("pricePaise", "pricePaise")] {
                    if let Some(v) = p.get(key) {
                        x.insert(out.into(), v.clone());
                    }
                }
                Value::Object(x)
            })
            .collect();
        m.insert("profiles".into(), Value::Array(profiles));
    }
    for k in ["local", "courier"] {
        if let Some(v) = o.get(k).filter(|v| !v.is_null()) {
            m.insert(k.into(), v.clone());
        }
    }
    Value::Object(m)
}

fn i(v: &Value, k: &str) -> i64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(0.0) as i64
}

/// Place the order on `tx` (a write transaction the caller commits only for `Placed::Answer`).
pub async fn place_write(tx: &WTx<'_>, input: &Value, secret: &str) -> Result<Placed, AnyErr> {
    let Some(cart) = s(input, "cartId").and_then(|c| Uuid::parse_str(&c).ok()) else { return Ok(fb("no cart id")) };
    let provider = input.get("paymentProvider").cloned().unwrap_or(Value::Null);
    let Some(method) = s(&provider, "id") else { return Ok(fb("no payment provider")) };

    // ---- lockCartOrReplay ----
    let c = tx.query("select status, discount_code, attribution, visitor_id, tracking from cart where id = $1 for update", &[&cart]).await?;
    let Some(c) = c.first() else { return Ok(refused("CART_NOT_OPEN", json!({ "cartId": cart.to_string() }))) };
    let status: String = c.get(0);
    let cart_code: Option<String> = c.get(1);
    let attribution: Option<Value> = c.get(2);
    let visitor: Option<String> = c.get(3);
    let tracking: Option<Value> = c.get(4);
    if status == "converted" && !tx.query("select 1 from \"order\" where cart_id = $1", &[&cart]).await?.is_empty() {
        return Ok(fb("replay or rewrite"));
    }
    let checkout = input.get("checkout").filter(|c| c.is_object()).cloned();

    // ---- loadCart's re-price (repriceCartLines) ----
    // Pre-order campaign lines are re-priced by their campaign's terms (`repriceCampaignLines`),
    // not ported: handed back before anything moves.
    let campaign = tx
        .query(
            "select 1 from cart_line cl join variant v on v.id = cl.variant_id join product p on p.id = v.product_id \
             where cl.cart_id = $1 and cl.deal_extra is null and (cl.preorder_campaign_id is not null or p.preorder_campaign_id is not null) limit 1",
            &[&cart],
        )
        .await?;
    if !campaign.is_empty() {
        return Ok(fb("pre-order campaign lines"));
    }
    if status == "open" {
        tx.execute(
            "update cart_line cl set unit_price_paise = v.price_paise, \
               sale_ended_from_paise = case when v.price_paise > coalesce(cl.sale_ended_from_paise, cl.unit_price_paise) \
                 then coalesce(cl.sale_ended_from_paise, cl.unit_price_paise) end \
             from variant v inner join product p on p.id = v.product_id \
             where cl.cart_id = $1 and v.id = cl.variant_id and cl.preorder_campaign_id is null and p.preorder_campaign_id is null \
               and cl.deal_extra is null and v.price_paise is not null and cl.unit_price_paise <> v.price_paise",
            &[&cart],
        )
        .await?;
        let code = match input.get("discountCode") {
            None => cart_code.clone(),
            Some(Value::String(c)) => Some(c.clone()),
            Some(_) => None,
        };
        let abroad = checkout
            .as_ref()
            .and_then(|c| c.get("address"))
            .and_then(|a| a.get("countryCode"))
            .and_then(Value::as_str)
            .is_some_and(|cc| !cc.trim().is_empty() && !cc.trim().eq_ignore_ascii_case("IN"));
        let shopper = Shopper {
            email: checkout.as_ref().and_then(|c| s(c, "email")),
            phone: checkout.as_ref().and_then(|c| s(c, "phone")),
            state_code: if abroad { None } else { checkout.as_ref().and_then(|c| c.get("address")).and_then(|a| s(a, "stateCode")) },
        };
        super::super::deals::price_deal_extras_with(tx, cart, Some(code), Some(shopper)).await?;
    }

    // ---- the stock rows, locked before routing reads them (routeAndReserve) ----
    let variants: Vec<Uuid> = tx.query("select distinct variant_id from cart_line where cart_id = $1", &[&cart]).await?.iter().map(|r| r.get(0)).collect();
    if !variants.is_empty() {
        let bundles = tx
            .query("select 1 from variant_component where variant_id = any($1) or component_variant_id = any($1) limit 1", &[&variants])
            .await?;
        if !bundles.is_empty() {
            return Ok(fb("stock made from other items"));
        }
        tx.query(
            "select id from inventory_level where variant_id = any($1) and location_id in \
               (select id from location where fulfils_online_orders = true and active = true) order by id for update",
            &[&variants],
        )
        .await?;
    }
    let before = sellable(tx, &variants).await?;

    // ---- the plan, on this transaction ----
    let (plan, f) = place_facts(tx, input).await?;
    let answer = match plan {
        Plan::Fallback(why) => return Ok(fb(why)),
        Plan::Answer(v) if !v.get("refused").is_none_or(Value::is_null) => return Ok(Placed::Refused(v)),
        Plan::Answer(v) => v,
    };
    let o = answer.get("order").cloned().unwrap_or(Value::Null);
    let draft = answer.get("draft").filter(|d| !d.is_null()).cloned();
    if draft.as_ref().is_some_and(|d| d.get("reuseId").is_some_and(|r| !r.is_null())) {
        return Ok(fb("draft written again"));
    }
    if answer.get("retireDraftId").is_some_and(|r| !r.is_null()) {
        return Ok(fb("closes an open draft"));
    }
    if f.routed.iter().any(|p| p.on_hold) {
        return Ok(fb("pre-order parcel"));
    }
    let contact_email = f.contact.as_ref().and_then(|c| c.0.clone());
    let contact_phone = f.contact.as_ref().map(|c| c.1.clone());

    // ---- keepAdClick ----
    let typed_email = checkout.as_ref().and_then(|c| s(c, "email"));
    let typed_phone = checkout.as_ref().and_then(|c| s(c, "phone"));
    let declined = input.get("adClickDeclined").and_then(Value::as_bool) == Some(true);
    let now = now_ms();
    let attribution = match order_ad_click(
        tx,
        cart,
        attribution,
        contact_email.as_deref().or(typed_email.as_deref()),
        contact_phone.as_deref().or(typed_phone.as_deref()),
        declined,
        now,
    )
    .await?
    {
        Ok(a) => a,
        Err(why) => return Ok(fb(why)),
    };

    // ---- reserveStock ----
    let tracked: Vec<Uuid> = tx.query("select id from variant where id = any($1) and track_inventory = true", &[&variants]).await?.iter().map(|r| r.get(0)).collect();
    let mut held: Vec<(Uuid, Uuid, i64)> = vec![];
    for p in &f.routed {
        for (key, q) in &p.lines {
            let Some(v) = key.parse::<usize>().ok().and_then(|k| f.variants.get(k)).copied() else { continue };
            // A vanished variant counts as tracked (routing refused it already).
            if !tracked.contains(&v) && variants.contains(&v) {
                let exists = !tx.query("select 1 from variant where id = $1", &[&v]).await?.is_empty();
                if exists {
                    continue;
                }
            }
            let level = tx.query("select on_hand::int8, reserved::int8 from inventory_level where variant_id = $1 and location_id = $2", &[&v, &p.location]).await?;
            let free = level.first().map_or(0, |r| r.get::<_, i64>(0) - r.get::<_, i64>(1));
            if !p.needs_transfer && free < *q {
                return Ok(refused("OUT_OF_STOCK", json!({ "variantId": v.to_string() })));
            }
            hold_at(tx, v, p.location, *q).await?;
            held.push((v, p.location, *q));
        }
    }
    if !before.is_empty() {
        let after = sellable(tx, &before.iter().map(|b| b.0).collect::<Vec<_>>()).await?;
        let threshold = tx.query("select low_stock_threshold::int8 from store where id = $1 limit 1", &[&tx.store]).await?;
        let threshold = threshold.first().and_then(|r| r.get::<_, Option<i64>>(0)).unwrap_or(LOW_STOCK_THRESHOLD);
        for (ty, product, variant) in crossings(&before, &after, threshold) {
            outbox(tx, ty, json!({ "productId": product.to_string(), "variantId": variant.to_string() })).await?;
        }
    }
    // A checkout draft holds no stock: routing refused what is gone, the hold goes straight back.
    if draft.is_some() {
        release(tx, &held).await?;
    }

    // ---- createOrder ----
    let (customer, shipping_address) = match &checkout {
        Some(co) => {
            let (c, a) = upsert_customer(tx, co, &f, secret).await?;
            (Some(c), Some(a))
        }
        None => (None, None),
    };
    let draft_number = if draft.is_some() { Some(take_draft_number(tx).await?) } else { None };
    let number = match draft_number {
        Some(d) => -d,
        None => take_order_number(tx).await?,
    };
    let total = i(&o, "totalPaise");
    let shipping_paise = i(&o, "shippingPaise");
    let discount_paise = i(&o, "discountPaise");
    let tags: Vec<String> = o.get("tags").and_then(Value::as_array).map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect()).unwrap_or_default();
    let ship_json = f.shipping.as_ref().map(|sh| shipping_snapshot(sh, shipping_paise));
    let rate_id = o.get("shippingRateId").and_then(uuid_of);
    let reg = o.get("gstRegistrationId").and_then(uuid_of);
    let discount_id = o.get("discountId").and_then(uuid_of);
    let market = o.get("marketId").and_then(uuid_of);
    let str_of = |k: &str| o.get(k).and_then(Value::as_str).map(String::from);
    let is_draft = draft.is_some();
    let order_id: Uuid = tx
        .query(
            &format!(
                "insert into \"order\" (id, store_id, number, status, draft_number, draft_source, draft_expired_at, draft_reserved, \
                   reserved_until, last_activity_at, placed_at, subtotal_paise, tax_paise, tax_breakdown, tax_regime, gst_registration_id, \
                   tax_origin, shipping_paise, shipping_rate_id, shipping_rate_name, shipping, payment_adjustment_paise, \
                   payment_adjustment_label, discount_id, discount_code, discount_label, discount_paise, total_paise, customer_id, \
                   shipping_address_id, email, phone, checkout_device_id, buyer_gstin, buyer_business_name, customer_note, payment_method, \
                   is_test, attribution, visitor_id, tracking, cart_id, tags, rto_risk, deposit_paise, balance_due_paise, market_id, \
                   presentment_currency, exchange_rate, presentment_subtotal_minor, presentment_shipping_minor, presentment_discount_minor, \
                   presentment_tax_minor, presentment_total_minor) \
                 values ({NEW_ID}, $1, $2::int8, $3::text, $4::int8, case when $5 then 'checkout' end, null, null, \
                   null, case when $5 then now() end, now(), $6::int8, $7::int8, $8::jsonb, 'domestic_gst', $9, \
                   $10::jsonb, $11::int8, $12, $13::text, $14::jsonb, $15::int8, \
                   $16::text, $17, $18::text, $19::text, $20::int8, $21::int8, $22, \
                   $23, $24::text, $25::text, $26::text, null, $27::text, $28::text, $29::text, \
                   $30, $31::jsonb, $32::text, $33::jsonb, $34, $35::text[], null, null, null, $36, \
                   null, null, null, null, null, null, null) returning id"
            ),
            &[
                &tx.store,
                &number,
                &(if is_draft { "draft" } else { "open" }),
                &draft_number,
                &is_draft,
                &i(&o, "subtotalPaise"),
                &(o.get("tax").and_then(|t| t.get("taxPaise")).and_then(Value::as_f64).unwrap_or(0.0) as i64),
                &f.tax,
                &reg,
                &f.origin,
                &shipping_paise,
                &rate_id,
                &str_of("shippingRateName"),
                &ship_json,
                &i(&o, "paymentAdjustmentPaise"),
                &str_of("paymentAdjustmentLabel"),
                &discount_id,
                &str_of("discountCode"),
                &str_of("discountLabel"),
                &discount_paise,
                &total,
                &customer,
                &shipping_address,
                &str_of("email"),
                &str_of("phone"),
                &str_of("checkoutDeviceId"),
                &str_of("buyerBusinessName"),
                &str_of("customerNote"),
                &method,
                &(provider.get("mode").and_then(Value::as_str) == Some("test")),
                &attribution,
                &visitor,
                &tracking,
                &cart,
                &tags,
                &market,
            ],
        )
        .await?[0]
        .get(0);
    let outbox_types: Vec<String> = answer.get("outbox").and_then(Value::as_array).map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect()).unwrap_or_default();
    if outbox_types.iter().any(|t| t == "order.placed") {
        outbox(tx, "order.placed", json!({ "orderId": order_id.to_string() })).await?;
    }
    let mut line_ids: Vec<Uuid> = vec![];
    let lines = answer.get("lines").and_then(Value::as_array).cloned().unwrap_or_default();
    // Line ids in line order, like TS's monotonic `newId()`: readers list an order's lines by id
    // (account orders, parcel view), and NEW_ID's random bits would shuffle lines made in the
    // same millisecond.
    let ordered_ids = ordered_new_ids(tx, lines.len()).await?;
    for (l, new_id) in lines.iter().zip(ordered_ids) {
        let Some(v) = l.get("variantId").and_then(uuid_of) else { return Ok(fb("line without a variant")) };
        let id: Uuid = tx
            .query(
                "insert into order_line (id, store_id, order_id, variant_id, title, variant_title, quantity, unit_price_paise, \
                   presentment_unit_price_minor, gst_rate_percent, hs_code, gift_card, requires_shipping, deal_extra, preorder, \
                   preorder_campaign_id, cost_at_sale_paise, cost_estimated, preorder_ship_date, preorder_note) \
                 values ($13, $1, $2, $3, $4::text, $5::text, $6::int8, $7::int8, null, $8::float8, $9::text, false, $10, $11::jsonb, false, \
                   null, $12::int8, false, null, null) returning id",
                &[
                    &tx.store,
                    &order_id,
                    &v,
                    &s(&l, "title").unwrap_or_default(),
                    &s(&l, "variantTitle"),
                    &i(&l, "quantity"),
                    &i(&l, "unitPricePaise"),
                    &l.get("gstRatePercent").and_then(Value::as_f64).unwrap_or(0.0),
                    &s(&l, "hsCode"),
                    &(l.get("requiresShipping").and_then(Value::as_bool) == Some(true)),
                    &l.get("dealExtra").filter(|d| !d.is_null()).cloned(),
                    &l.get("costAtSalePaise").and_then(Value::as_f64).map(|c| c as i64),
                    &new_id,
                ],
            )
            .await?[0]
            .get(0);
        line_ids.push(id);
    }
    if outbox_types.iter().any(|t| t == "order.transfer_requested") {
        outbox(tx, "order.transfer_requested", json!({ "orderId": order_id.to_string() })).await?;
    }
    for n in answer.get("notes").and_then(Value::as_array).cloned().unwrap_or_default() {
        if let Some(body) = n.as_str() {
            note(tx, order_id, body).await?;
        }
    }
    // The parcels (createFulfillmentOrders); a draft has none.
    if !is_draft {
        let estimates = input.get("deliveryEstimates").cloned().unwrap_or(Value::Null);
        for (n, p) in f.routed.iter().enumerate() {
            let money = f.parcel_money.get(n).cloned().unwrap_or(Value::Null);
            let estimate = estimates.get(p.location.to_string()).filter(|e| !e.is_null()).cloned();
            let fo: Uuid = tx
                .query(
                    &format!(
                        "insert into fulfillment_order (id, store_id, order_id, location_id, gst_registration_id, position, status, needs_transfer, \
                           delivery_estimate, subtotal_paise, discount_paise, adjustment_paise, shipping_paise, total_paise, tax_paise, \
                           tax_breakdown, tax_origin) \
                         values ({NEW_ID}, $1, $2, $3, $4, $5::int8, 'open', $6, $7::jsonb, $8::int8, $9::int8, $10::int8, $11::int8, \
                           $12::int8, $13::int8, $14::jsonb, $15::jsonb) returning id"
                    ),
                    &[
                        &tx.store,
                        &order_id,
                        &p.location,
                        &money.get("gstRegistrationId").and_then(uuid_of),
                        &((n + 1) as i64),
                        &p.needs_transfer,
                        &estimate,
                        &i(&money, "subtotalPaise"),
                        &i(&money, "discountPaise"),
                        &i(&money, "adjustmentPaise"),
                        &i(&money, "shippingPaise"),
                        &i(&money, "totalPaise"),
                        &i(&money, "taxPaise"),
                        &money.get("taxBreakdown").cloned(),
                        &money.get("taxOrigin").cloned(),
                    ],
                )
                .await?[0]
                .get(0);
            for (key, q) in &p.lines {
                let Some(line) = key.parse::<usize>().ok().and_then(|k| line_ids.get(k)).copied() else { return Ok(fb("parcel line")) };
                tx.execute(
                    &format!(
                        "insert into fulfillment_order_line (id, store_id, fulfillment_order_id, order_line_id, quantity, fulfilled_quantity) \
                         values ({NEW_ID}, $1, $2, $3, $4::int8, 0)"
                    ),
                    &[&tx.store, &fo, &line, q],
                )
                .await?;
            }
        }
    }
    if let Some(applied) = &f.applied {
        let email = match &f.contact {
            Some(c) => c.0.clone(),
            None => typed_email.as_deref().map(|e| e.trim().to_lowercase()).filter(|e| !e.is_empty()),
        };
        let phone = contact_phone.clone().or(typed_phone.clone());
        if let Some(r) = record_discount_uses(tx, applied, order_id, customer, email, phone, discount_paise, is_draft).await? {
            return Ok(r);
        }
    }

    // ---- recordPaymentAttempt (a new order: no tries yet, attempt 1) ----
    let key = format!("{order_id}:1");
    let attempt: Uuid = tx
        .query(
            &format!(
                "insert into payment (id, store_id, order_id, provider, provider_ref, status, amount_paise, attempt, idempotency_key, purpose, multi_capture) \
                 values ({NEW_ID}, $1, $2, $3::text, $4::text, 'created', $5::int8, 1, $6::text, 'order', false) returning id"
            ),
            &[&tx.store, &order_id, &method, &format!("attempt_{key}"), &total, &key],
        )
        .await?[0]
        .get(0);
    if let Err(e) = recompute(tx, order_id).await {
        if let Some(why) = e.downcast_ref::<Fallback>() {
            return Ok(fb(&format!("recompute: {}", why.0)));
        }
        return Err(e);
    }

    // ---- markCartConverted ----
    tx.execute("update cart set status = 'converted' where id = $1", &[&cart]).await?;

    Ok(Placed::Answer(json!({
        "orderId": order_id.to_string(),
        "orderNumber": number,
        "draftNumber": draft_number,
        "resumedDraft": false,
        "attemptId": attempt.to_string(),
        "paymentStatus": "created",
        "session": Value::Null,
        "replayed": false,
        "depositPaise": 0,
        "balanceDuePaise": 0,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blind_index_matches_ts() {
        // node: createHmac('sha256', 'k').update('919876543210').digest('hex')
        assert_eq!(phone_blind_index("+91 98765 43210", "k"), "466d76764d90c88e9836dda22da2114bd66a23843406afb1b100768a269fc7bd");
        assert_eq!(phone_blind_index("+91 98765 43210", "k"), phone_blind_index("919876543210", "k"));
        assert_ne!(phone_blind_index("9876543210", "k"), phone_blind_index("9876543210", "other"));
    }

    #[test]
    fn encrypted_phone_decrypts_with_the_secrets_reader() {
        let blob = encrypt_secret("9876543210", "s3cret", [7; 12]);
        assert!(blob.starts_with("v2."));
        assert_eq!(crate::webhooks_pay::secrets::decrypt(&blob, "s3cret", &[]).as_deref(), Ok("9876543210"));
    }

    #[test]
    fn ad_click_parsing() {
        let raw = json!({ "channel": "x", "source": "  ig ", "at": "2026-12-30T10:00:00.1239Z", "matchedBy": "no" });
        let (c, ms) = parse_ad_click(Some(&raw)).unwrap().unwrap();
        assert_eq!(c.get("channel"), Some(&json!("paid_social")));
        assert_eq!(c.get("source"), Some(&json!("ig")));
        assert_eq!(c.get("at"), Some(&json!("2026-12-30T10:00:00.123Z")));
        assert!(c.get("matchedBy").is_none());
        assert!(live(Some((c.clone(), ms)), ms + AD_CLICK_WINDOW_MS).is_some());
        assert!(live(Some((c, ms)), ms + AD_CLICK_WINDOW_MS + 1).is_none());
        assert!(parse_ad_click(Some(&json!({ "at": "Dec 30 2026" }))).is_err());
        assert!(parse_ad_click(Some(&json!({ "channel": "paid_social" }))).unwrap().is_none());
    }

    #[test]
    fn stock_crossings_once_per_product() {
        let p = Uuid::from_u128(1);
        let (a, b) = (Uuid::from_u128(2), Uuid::from_u128(3));
        let before = vec![(a, p, 3), (b, p, 9)];
        let after = vec![(a, p, 0), (b, p, 0)];
        assert_eq!(crossings(&before, &after, 5), vec![("inventory.out", p, a)]);
        assert_eq!(crossings(&[(a, p, 9)], &[(a, p, 4)], 5), vec![("inventory.low", p, a)]);
        assert!(crossings(&[(a, p, 4)], &[(a, p, 3)], 5).is_empty());
    }

    #[test]
    fn shipping_snapshot_keeps_only_present_keys() {
        let o = json!({ "rateId": "r", "name": "Standard", "zoneId": "z", "zoneName": "West", "listPricePaise": 4900, "pricePaise": 4900, "codSurchargePaise": null, "minTransitDays": null, "maxTransitDays": 3 });
        let snap = shipping_snapshot(&o, 0);
        assert_eq!(snap, json!({ "rateId": "r", "rateName": "Standard", "zoneId": "z", "zoneName": "West", "listPricePaise": 4900, "pricePaise": 0, "codSurchargePaise": null, "minTransitDays": null, "maxTransitDays": 3 }));
    }
}
