//! `enrolDue` (packages/core/src/marketing/automations.ts): the old (pre-engine) automations' sweep
//! triggers. Quiet checkouts, signed-in baskets that never reached checkout, product views
//! (`dueBrowseViews`, marketing/browse.ts) and customers whose last order is `lapsedDays` old each
//! get one run per trigger key. Stores moved onto the Automations engine enrol nothing here.

use super::segments::decrypt_phone;
use crate::db::Cached;
use crate::jobs::member_alerts::at;
use deadpool_postgres::Transaction;
use serde_json::Value as Json;
use uuid::Uuid;

const ABANDONED_LOOKBACK_DAYS: i64 = 7;
const DAY_MS: i64 = 86_400_000;
const BROWSE_DEFAULT_AFTER_MINUTES: i64 = 4 * 60;
const BROWSE_LOOKBACK_DAYS: i64 = 7;
const BROWSE_REPEAT_DAYS: i64 = 7;
const SWEEP_LIMIT: i64 = 200;

/// `paymentNotFinished` (order/test-orders.ts).
const PAYMENT_NOT_FINISHED: &str = "(\"order\".\"cart_id\" is not null and \"order\".\"checkout_paid_at\" is null and \"order\".\"imported_from\" is null and coalesce(\"order\".\"payment_method\", 'manual') not in ('cod', 'manual') and \"order\".\"payment_status\" <> 'authorized' and \"order\".\"status\" in ('open', 'cancelled'))";

/// `boughtElsewhere` (cart/abandoned.ts): the shopper ordered from another cart since this one
/// went quiet (and before any reminder).
fn bought_elsewhere() -> String {
    format!(
        r#"exists (select 1 from "order" where "order"."store_id" = "cart"."store_id"
    and "order"."status" not in ('draft', 'cancelled') and "order"."is_test" = false
    and "order"."imported_from" is null and not {PAYMENT_NOT_FINISHED}
    and ("order"."cart_id" is null or "order"."cart_id" <> "cart"."id")
    and "order"."placed_at" >= "cart"."updated_at"
    and "order"."placed_at" < "cart"."updated_at" + interval '7 days'
    and (("cart"."customer_id" is not null and "order"."customer_id" = "cart"."customer_id")
      or ("cart"."email" is not null and lower("order"."email") = lower("cart"."email"))
      or ("cart"."phone" is not null and "order"."phone" = "cart"."phone"))
    and ("cart"."recovery_sent_at" is null or "order"."placed_at" < "cart"."recovery_sent_at"))"#
    )
}

const LINE_COUNT: &str = "(select count(*)::int from cart_line cl where cl.cart_id = cart.id)";

/// zod `.int()` within bounds, for an optional settings field: absent is fine (None), anything
/// else that is not such a number fails the whole schema.
fn int_in(o: &serde_json::Map<String, Json>, key: &str, lo: f64, hi: f64) -> Result<Option<i64>, ()> {
    match o.get(key) {
        None => Ok(None),
        Some(Json::Number(n)) => {
            let f = n.as_f64().ok_or(())?;
            if f.fract() != 0.0 || f.abs() > 9_007_199_254_740_991.0 || f < lo || f > hi {
                return Err(());
            }
            Ok(Some(f as i64))
        }
        Some(_) => Err(()),
    }
}

/// `parseAutomationSettings(raw)`: (afterMinutes, lapsedDays); anything invalid anywhere is `{}`.
pub fn parse_settings(raw: Option<&Json>) -> (Option<i64>, Option<i64>) {
    let Some(Json::Object(o)) = raw else { return (None, None) };
    let parsed = (|| {
        let after = int_in(o, "afterMinutes", 15.0, (7 * 24 * 60) as f64)?;
        let lapsed = int_in(o, "lapsedDays", 7.0, 730.0)?;
        match o.get("audience") {
            None => {}
            Some(Json::String(s)) if s == "subscribed" || s == "all" => {}
            Some(_) => return Err(()),
        }
        Ok((after, lapsed))
    })();
    parsed.unwrap_or((None, None))
}

#[derive(Default)]
struct Enrolment {
    key: String,
    customer: Option<Uuid>,
    cart: Option<Uuid>,
    product: Option<Uuid>,
    email: Option<String>,
    phone: Option<String>,
    name: Option<String>,
}

/// `enrol`: idempotent, one run per automation and trigger key.
async fn enrol(tx: &Transaction<'_>, store: Uuid, automation: Uuid, e: Enrolment, now: i64) -> anyhow::Result<bool> {
    let email = e.email.map(|s| s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').to_lowercase()).filter(|s| !s.is_empty());
    let now = at(now);
    let n = tx
        .q(
            "insert into marketing_automation_run (id, store_id, automation_id, trigger_key, customer_id, cart_id, order_id, product_id, email, phone, name, started_at, next_at) \
             values ($1, $2, $3, $4, $5, $6, null, $7, $8, $9, $10, $11, $11) on conflict do nothing returning id",
            &[&Uuid::now_v7(), &store, &automation, &e.key, &e.customer, &e.cart, &e.product, &email, &e.phone, &e.name, &now],
        )
        .await?;
    Ok(!n.is_empty())
}

async fn active(tx: &Transaction<'_>, trigger: &str) -> anyhow::Result<Vec<(Uuid, Option<Json>)>> {
    let rows = tx.q("select id, settings from marketing_automation where \"trigger\" = $1 and status = 'active'", &[&trigger]).await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1))).collect())
}

/// `legacyOwnsStore`: the store still runs the old automations (not moved onto the engine).
pub async fn legacy_owns(tx: &Transaction<'_>, store: Uuid) -> anyhow::Result<bool> {
    let row = tx.q_opt("select preferences->>'automationsEngine' as mode from store where id = $1 for share", &[&store]).await?;
    Ok(row.and_then(|r| r.get::<_, Option<String>>(0)).as_deref() != Some("engine"))
}

/// `enrolDue(tx, storeId, secret, now)`: how many runs started.
pub async fn enrol_due(tx: &Transaction<'_>, store: Uuid, now: i64, keyring: &[String]) -> anyhow::Result<i64> {
    if !legacy_owns(tx, store).await? {
        return Ok(0);
    }
    let mut enrolled = 0;
    let lookback = at(now - ABANDONED_LOOKBACK_DAYS * DAY_MS);
    let elsewhere = bought_elsewhere();

    for (id, settings) in active(tx, "checkout_abandoned").await? {
        let after = parse_settings(settings.as_ref()).0.unwrap_or(60);
        let quiet = at(now - after * 60_000);
        let carts = tx
            // rust-api-ok: one query per active automation (a handful per store)
            .q(
                &format!(
                    // rust-api-ok: fixed fragments only (LINE_COUNT, boughtElsewhere), values are parameters
                    "select cart.id, cart.email, cart.phone, cart.customer_name, cart.customer_id from cart \
                     where cart.status = 'open' and (cart.email is not null or cart.phone is not null) and cart.recovery_sent_at is null \
                       and cart.updated_at <= $1 and cart.updated_at > $2 and {LINE_COUNT} > 0 and not {elsewhere} limit 200"
                ),
                &[&quiet, &lookback],
            )
            .await?;
        for c in &carts {
            let email: Option<String> = c.get(1);
            let mut customer: Option<Uuid> = c.get(4);
            if customer.is_none() {
                if let Some(e) = &email {
                    let e = e.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').to_lowercase();
                    // rust-api-ok: customerIdByEmail per guest cart, as TS does (at most 200)
                    customer = tx.q("select id from customer where email = $1", &[&e]).await?.first().map(|r| r.get(0));
                }
            }
            let e = Enrolment { key: format!("cart:{}", c.get::<_, Uuid>(0)), cart: Some(c.get(0)), customer, email, phone: c.get(2), name: c.get(3), ..Default::default() };
            // rust-api-ok: one insert per enrolment (on conflict do nothing decides)
            if enrol(tx, store, id, e, now).await? {
                enrolled += 1;
            }
        }
    }

    for (id, settings) in active(tx, "cart_abandoned").await? {
        let after = parse_settings(settings.as_ref()).0.unwrap_or(120);
        let quiet = at(now - after * 60_000);
        let carts = tx
            // rust-api-ok: one query per active automation (a handful per store)
            .q(
                &format!(
                    // rust-api-ok: fixed fragments only (LINE_COUNT, boughtElsewhere), values are parameters
                    "select cart.id, customer.id, customer.email, customer.phone, customer.name from cart inner join customer on customer.id = cart.customer_id \
                     where cart.status = 'open' and cart.email is null and cart.phone is null \
                       and cart.updated_at <= $1 and cart.updated_at > $2 and {LINE_COUNT} > 0 and not {elsewhere} limit 200"
                ),
                &[&quiet, &lookback],
            )
            .await?;
        for c in &carts {
            let phone = decrypt_phone(c.get::<_, Option<String>>(3).as_deref(), keyring);
            let e = Enrolment { key: format!("cart:{}", c.get::<_, Uuid>(0)), cart: Some(c.get(0)), customer: Some(c.get(1)), email: c.get(2), phone, name: c.get(4), ..Default::default() };
            // rust-api-ok: one insert per enrolment (on conflict do nothing decides)
            if enrol(tx, store, id, e, now).await? {
                enrolled += 1;
            }
        }
    }

    for (id, settings) in active(tx, "browse_abandoned").await? {
        let after = parse_settings(settings.as_ref()).0.unwrap_or(BROWSE_DEFAULT_AFTER_MINUTES);
        let from = at(now - BROWSE_LOOKBACK_DAYS * DAY_MS);
        let to = at(now - after * 60_000);
        let since = at(now - BROWSE_REPEAT_DAYS * DAY_MS);
        let views = tx
            // rust-api-ok: one query per active automation (a handful per store)
            .q(
                "select product_view.customer_id, product_view.product_id, product_view.viewed_at, customer.email, customer.phone, customer.name \
                 from product_view inner join customer on customer.id = product_view.customer_id inner join product on product.id = product_view.product_id \
                 where product_view.viewed_at > $1 and product_view.viewed_at <= $2 and product.status = 'active' \
                   and customer.unsubscribed_at is null and customer.anonymised_at is null \
                   and (customer.accepts_marketing or customer.accepts_whatsapp) \
                   and not exists (select 1 from cart_line cl join variant v on v.id = cl.variant_id join cart c on c.id = cl.cart_id \
                     where v.product_id = product_view.product_id and (c.customer_id = product_view.customer_id \
                       or (customer.email is not null and lower(c.email) = customer.email)) and c.updated_at > $1) \
                   and not exists (select 1 from order_line ol join variant v on v.id = ol.variant_id join \"order\" o on o.id = ol.order_id \
                     where v.product_id = product_view.product_id and o.customer_id = product_view.customer_id \
                       and o.status not in ('draft', 'cancelled') and o.placed_at >= product_view.viewed_at) \
                   and not exists (select 1 from marketing_automation_run r where r.automation_id = $3 \
                     and starts_with(r.trigger_key, 'browse:' || product_view.customer_id::text || ':' || product_view.product_id::text || ':') \
                     and r.started_at > $4) \
                 order by product_view.viewed_at limit $5",
                &[&from, &to, &id, &since, &SWEEP_LIMIT],
            )
            .await?;
        for v in &views {
            let (customer, product): (Uuid, Uuid) = (v.get(0), v.get(1));
            let viewed: chrono::DateTime<chrono::Utc> = v.get(2);
            let e = Enrolment {
                key: format!("browse:{customer}:{product}:{}", viewed.timestamp_millis()),
                customer: Some(customer),
                product: Some(product),
                email: v.get(3),
                phone: decrypt_phone(v.get::<_, Option<String>>(4).as_deref(), keyring),
                name: v.get(5),
                ..Default::default()
            };
            // rust-api-ok: one insert per enrolment (on conflict do nothing decides)
            if enrol(tx, store, id, e, now).await? {
                enrolled += 1;
            }
        }
    }

    for (id, settings) in active(tx, "customer_lapsed").await? {
        let days = parse_settings(settings.as_ref()).1.unwrap_or(90);
        let cutoff = now - days * DAY_MS;
        let floor = cutoff - 7 * DAY_MS;
        // The latest order decides; an imported one never enrols.
        let lapsed = tx
            // rust-api-ok: one query per active automation (a handful per store)
            .q(
                "select distinct on (o.customer_id) o.customer_id, o.id as order_id, c.email, c.phone, c.name, o.imported_from, o.placed_at \
                 from \"order\" o join customer c on c.id = o.customer_id \
                 where o.status not in ('draft', 'cancelled') \
                 order by o.customer_id, o.placed_at desc",
                &[],
            )
            .await?;
        for r in &lapsed {
            let placed: chrono::DateTime<chrono::Utc> = r.get(6);
            let t = placed.timestamp_millis();
            if r.get::<_, Option<String>>(5).is_some() || t > cutoff || t < floor {
                continue;
            }
            let e = Enrolment {
                key: format!("lapsed:{}", r.get::<_, Uuid>(1)),
                customer: Some(r.get(0)),
                email: r.get(2),
                phone: decrypt_phone(r.get::<_, Option<String>>(3).as_deref(), keyring),
                name: r.get(4),
                ..Default::default()
            };
            // rust-api-ok: one insert per enrolment (on conflict do nothing decides)
            if enrol(tx, store, id, e, now).await? {
                enrolled += 1;
            }
        }
    }
    Ok(enrolled)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn settings() {
        assert_eq!(parse_settings(Some(&json!({ "afterMinutes": 30 }))), (Some(30), None));
        assert_eq!(parse_settings(Some(&json!({ "afterMinutes": 30.0, "lapsedDays": 60 }))), (Some(30), Some(60)));
        // One bad field and the whole object is `{}`.
        assert_eq!(parse_settings(Some(&json!({ "afterMinutes": 30, "lapsedDays": 3 }))), (None, None));
        assert_eq!(parse_settings(Some(&json!({ "afterMinutes": 10 }))), (None, None));
        assert_eq!(parse_settings(Some(&json!({ "afterMinutes": null }))), (None, None));
        assert_eq!(parse_settings(Some(&json!({ "afterMinutes": 30, "audience": "x" }))), (None, None));
        assert_eq!(parse_settings(Some(&json!([]))), (None, None));
    }
}
