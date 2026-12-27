//! `growthSweep` (packages/core/src/marketing/growth-engine.ts): Growth's sweep triggers. Each
//! finds its records and starts runs through `start_runs`; the runs it starts are queued now, so
//! the tick's due query returns them in the same tick. `dueBrowseViews` is marketing/browse.ts.

use super::{start_runs, Event};
use crate::db::Cached;
use crate::secrets::{decrypt, is_encrypted};
use deadpool_postgres::Transaction;
use serde_json::{json, Value as Json};
use uuid::Uuid;

const DAY_MS: i64 = 86_400_000;
const LOOKBACK_DAYS: i64 = 7;
const BROWSE_DEFAULT_AFTER_MINUTES: f64 = 4.0 * 60.0;
const BROWSE_REPEAT_DAYS: i64 = 7;

/// `cart.status = 'open'`'s shared parts: lines, and no real order elsewhere (cart/abandoned.ts
/// `boughtElsewhere`, with order/test-orders.ts `paymentFinished`).
const LINES_AND_NOT_ELSEWHERE: &str = r#"(select count(*)::int from cart_line cl where cl.cart_id = cart.id) > 0
  and not exists (select 1 from "order" where "order"."store_id" = "cart"."store_id"
    and "order"."status" not in ('draft', 'cancelled') and "order"."is_test" = false
    and "order"."imported_from" is null
    and not ("order"."cart_id" is not null and "order"."checkout_paid_at" is null and "order"."imported_from" is null and coalesce("order"."payment_method", 'manual') not in ('cod', 'manual') and "order"."payment_status" <> 'authorized' and "order"."status" in ('open', 'cancelled'))
    and ("order"."cart_id" is null or "order"."cart_id" <> "cart"."id")
    and "order"."placed_at" >= "cart"."updated_at"
    and "order"."placed_at" < "cart"."updated_at" + interval '7 days'
    and (("cart"."customer_id" is not null and "order"."customer_id" = "cart"."customer_id")
      or ("cart"."email" is not null and lower("order"."email") = lower("cart"."email"))
      or ("cart"."phone" is not null and "order"."phone" = "cart"."phone"))
    and ("cart"."recovery_sent_at" is null or "order"."placed_at" < "cart"."recovery_sent_at"))"#;

/// `configNumber(def, key, fallback)`: a finite number in `trigger.config`, else the fallback.
fn config_number(def: &Json, key: &str, fallback: f64) -> f64 {
    def.get("trigger").and_then(|t| t.get("config")).and_then(|c| c.get(key)).and_then(Json::as_f64).unwrap_or(fallback)
}

/// `email?.trim().toLowerCase() || null`.
fn clean_email(e: Option<String>) -> Option<String> {
    e.map(|e| e.trim().to_lowercase()).filter(|e| !e.is_empty())
}

/// `decryptCustomerPhone(value, secret)`: plain text as is; null when it cannot be read.
fn phone(v: Option<String>, secret: &str) -> Option<String> {
    let v = v?;
    if v.is_empty() || !is_encrypted(&v) {
        return Some(v);
    }
    decrypt(&v, &[secret.to_string()]).ok()
}

/// A JS `Date` from `now - minutes` (fractional minutes keep their milliseconds, as JS does).
fn minutes_ago(now: i64, minutes: f64) -> chrono::DateTime<chrono::Utc> {
    super::at(now - (minutes * 60_000.0) as i64)
}

async fn workflows(tx: &Transaction<'_>, trigger: &str) -> anyhow::Result<Vec<(Uuid, Json)>> {
    Ok(tx
        .q(
            "select automation_workflow.id, automation_version.definition from automation_workflow inner join automation_version on automation_version.id = automation_workflow.published_version_id where (automation_workflow.trigger_type = $1 and automation_workflow.status = 'on')",
            &[&trigger],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect())
}

#[allow(clippy::too_many_arguments)]
fn event(trigger: &'static str, key: String, subject_type: &'static str, subject: Uuid, data: Json, workflow: Uuid, customer: Option<Uuid>, cart: Option<Uuid>, email: Option<String>, phone: Option<String>, name: Option<String>) -> Event {
    Event { trigger, key, subject_type, subject_id: Some(subject), data, customer_id: customer, cart_id: cart, email, phone, name, workflow }
}

pub async fn sweep(tx: &Transaction<'_>, store: Uuid, secret: &str, now: i64, plan: &mut Option<String>) -> anyhow::Result<()> {
    let lookback = super::at(now - LOOKBACK_DAYS * DAY_MS);

    for (wf, def) in workflows(tx, "checkout.abandoned").await? {
        let after = config_number(&def, "afterMinutes", 60.0);
        let sql = format!(
            // rust-api-ok: the shared boughtElsewhere SQL text is a constant, no input in it
            "select cart.id, cart.email, cart.phone, cart.customer_name, cart.customer_id from cart where (cart.status = 'open' and (cart.email is not null or cart.phone is not null) \
             and coalesce(cart.email, '') not ilike '%@simulator.amazonses.com' and cart.recovery_sent_at is null and cart.updated_at <= $1 and cart.updated_at > $2 and {LINES_AND_NOT_ELSEWHERE}) limit 200"
        );
        // rust-api-ok: one query per Growth workflow (each has its own wait), as growthSweep
        let carts = tx.q(&sql, &[&minutes_ago(now, after), &lookback]).await?;
        for c in &carts {
            let id: Uuid = c.get(0);
            let email: Option<String> = c.get(1);
            let mut customer: Option<Uuid> = c.get(4);
            if customer.is_none() {
                if let Some(e) = email.as_deref().filter(|e| !e.is_empty()) {
                    // rust-api-ok: customerIdByEmail, one lookup per guest cart as in TS
                    customer = tx.q_opt("select id from customer where email = $1", &[&e.trim().to_lowercase()]).await?.map(|r| r.get(0));
                }
            }
            let ev = event("checkout.abandoned", format!("cart:{id}"), "cart", id, json!({ "cartId": id.to_string() }), wf, customer, Some(id), clean_email(email), c.get(2), c.get(3));
            start_runs(tx, store, &ev, plan, now).await?;
        }
    }

    for (wf, def) in workflows(tx, "cart.abandoned").await? {
        let after = config_number(&def, "afterMinutes", 120.0);
        let sql = format!(
            // rust-api-ok: the shared boughtElsewhere SQL text is a constant, no input in it
            "select cart.id, customer.id, customer.email, customer.phone, customer.name from cart inner join customer on customer.id = cart.customer_id \
             where (cart.status = 'open' and cart.email is null and cart.phone is null and cart.updated_at <= $1 and cart.updated_at > $2 and {LINES_AND_NOT_ELSEWHERE}) limit 200"
        );
        // rust-api-ok: one query per Growth workflow, as growthSweep
        let carts = tx.q(&sql, &[&minutes_ago(now, after), &lookback]).await?;
        for c in &carts {
            let id: Uuid = c.get(0);
            let ev = event("cart.abandoned", format!("cart:{id}"), "cart", id, json!({ "cartId": id.to_string() }), wf, c.get(1), Some(id), clean_email(c.get(2)), phone(c.get(3), secret), c.get(4));
            start_runs(tx, store, &ev, plan, now).await?;
        }
    }

    for (wf, def) in workflows(tx, "browse.abandoned").await? {
        let after = config_number(&def, "afterMinutes", BROWSE_DEFAULT_AFTER_MINUTES);
        let from = super::at(now - LOOKBACK_DAYS * DAY_MS);
        let to = minutes_ago(now, after);
        let since = super::at(now - BROWSE_REPEAT_DAYS * DAY_MS);
        let views = tx
            // rust-api-ok: dueBrowseViews, one query per Growth workflow
            .q(
                r#"select product_view.customer_id, product_view.product_id, product_view.viewed_at, customer.email, customer.phone, customer.name
                 from product_view inner join customer on customer.id = product_view.customer_id inner join product on product.id = product_view.product_id
                 where (product_view.viewed_at > $1 and product_view.viewed_at <= $2 and product.status = 'active'
                   and customer.unsubscribed_at is null and customer.anonymised_at is null
                   and (customer.accepts_marketing or customer.accepts_whatsapp)
                   and not exists (select 1 from cart_line cl join variant v on v.id = cl.variant_id join cart c on c.id = cl.cart_id
                     where v.product_id = product_view.product_id and (c.customer_id = product_view.customer_id or (customer.email is not null and lower(c.email) = customer.email)) and c.updated_at > $1)
                   and not exists (select 1 from order_line ol join variant v on v.id = ol.variant_id join "order" o on o.id = ol.order_id
                     where v.product_id = product_view.product_id and o.customer_id = product_view.customer_id and o.status not in ('draft', 'cancelled') and o.placed_at >= product_view.viewed_at)
                   and not exists (select 1 from automation_run r where r.workflow_id = $3
                     and starts_with(r.trigger_key, 'browse:' || product_view.customer_id::text || ':' || product_view.product_id::text || ':') and r.started_at > $4))
                 order by product_view.viewed_at limit 200"#,
                &[&from, &to, &wf, &since],
            )
            .await?;
        for v in &views {
            let customer: Uuid = v.get(0);
            let product: Uuid = v.get(1);
            let viewed: chrono::DateTime<chrono::Utc> = v.get(2);
            let key = format!("browse:{customer}:{product}:{}", viewed.timestamp_millis());
            let data = json!({ "customerId": customer.to_string(), "productId": product.to_string() });
            let ev = event("browse.abandoned", key, "customer", customer, data, wf, Some(customer), None, clean_email(v.get(3)), phone(v.get(4), secret), v.get(5));
            start_runs(tx, store, &ev, plan, now).await?;
        }
    }

    let lapsed = workflows(tx, "customer.lapsed").await?;
    if !lapsed.is_empty() {
        let latest = tx
            .q(
                r#"select distinct on (o.customer_id) o.customer_id, o.id as order_id, c.email, c.phone, c.name,
        o.imported_from, o.placed_at
      from "order" o join customer c on c.id = o.customer_id
      where o.status not in ('draft', 'cancelled')
      order by o.customer_id, o.placed_at desc"#,
                &[],
            )
            .await?;
        for (wf, def) in &lapsed {
            let days = config_number(def, "lapsedDays", 90.0);
            let cutoff = now - (days * DAY_MS as f64) as i64;
            let floor = cutoff - 7 * DAY_MS;
            for r in &latest {
                let imported: Option<String> = r.get(5);
                let at: chrono::DateTime<chrono::Utc> = r.get(6);
                let at = at.timestamp_millis();
                if imported.is_some_and(|i| !i.is_empty()) || at > cutoff || at < floor {
                    continue;
                }
                let customer: Uuid = r.get(0);
                let order: Uuid = r.get(1);
                let data = json!({ "customerId": customer.to_string(), "lastOrderId": order.to_string() });
                let ev = event("customer.lapsed", format!("lapsed:{order}"), "customer", customer, data, *wf, Some(customer), None, clean_email(r.get(2)), phone(r.get(3), secret), r.get(4));
                start_runs(tx, store, &ev, plan, now).await?;
            }
        }
    }
    Ok(())
}
