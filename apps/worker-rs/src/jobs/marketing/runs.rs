//! The old automations' due runs (`processDueRuns`, packages/core/src/marketing/automations.ts),
//! walked in Rust inside the marketing tick: a run whose shopper already ordered stops as
//! converted; an unsubscribed customer stops (the COD confirmation still goes); then steps run
//! until a wait or the end: conditions, emails (a personal single-use code when the discount block
//! asks for one) and WhatsApp templates, each one message row per run step.
//!
//! The render step answers what is pure TS: the steps as zod reads them (`automationSteps`), the
//! merge values with the cart, order and product facts (`automationFacts`), the email
//! (`marketingEmail`) and the WhatsApp body (`marketingWhatsapp`). Rust checks consent, writes
//! every row and sends (suppressed addresses skipped).

use super::super::member_alerts::at;
use super::segments::{decrypt_phone, normalise_phone, parse_float};
use super::send::record;
use crate::db::Cached;
use crate::deliver::{self, Channel};
use crate::ses::{self, SendResult};
use deadpool_postgres::Transaction;
use serde_json::{json, Map, Value as Json};
use std::collections::HashMap;
use tokio_postgres::types::ToSql;
use uuid::Uuid;

const RUNS_PER_TICK: i64 = 50;
const RECIPIENT_MISMATCH: &str = "recipient_mismatch";

fn stops_on_order(trigger: &str) -> bool {
    !matches!(trigger, "first_order" | "cod_order_placed")
}

fn step_type(s: &Json) -> &str {
    s.get("type").and_then(Json::as_str).unwrap_or("")
}

/// `isTransactionalStep`: only the COD confirmation's first WhatsApp.
fn is_transactional(trigger: &str, steps: &[Json], index: i32) -> bool {
    trigger == "cod_order_placed" && index == 0 && steps.first().map(step_type) == Some("whatsapp")
}

/// JS `Number.parseInt(s, 10)`: white space, a sign, then digits; NaN (None) without digits.
fn js_parse_int(s: &str) -> Option<f64> {
    let t = s.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let (neg, rest) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() {
        return None;
    }
    let n: f64 = digits.parse().ok()?;
    Some(if neg { -n } else { n })
}

/// `conditionHolds(step, facts)`.
fn condition_holds(step: &Json, cart_value: Option<i64>, order_count: i64, accepts_marketing: bool) -> bool {
    let op = step.get("op").and_then(Json::as_str).unwrap_or("");
    let value = step.get("value").and_then(Json::as_str).unwrap_or("");
    let cmp = |actual: f64, expected: f64| match op {
        "gte" => actual >= expected,
        "lte" => actual <= expected,
        _ => actual == expected,
    };
    match step.get("field").and_then(Json::as_str).unwrap_or("") {
        "cart_value" => {
            let want = parse_float(value);
            match cart_value {
                Some(v) if want.is_finite() => cmp(v as f64 / 100.0, want),
                _ => false,
            }
        }
        "order_count" => js_parse_int(value).is_some_and(|want| cmp(order_count as f64, want)),
        "has_ordered" => (order_count > 0) == (value == "true"),
        "accepts_marketing" => accepts_marketing == (value == "true"),
        _ => false,
    }
}

/// `personalCodeFor(messageId, prefix)`.
pub fn personal_code_for(message: &str, prefix: &str) -> String {
    let head: String = prefix.chars().filter(char::is_ascii_alphabetic).collect::<String>().to_uppercase().chars().take(12).collect();
    let head = if head.is_empty() { "THANKS".to_string() } else { head };
    let alnum: Vec<char> = message.chars().filter(char::is_ascii_alphanumeric).collect();
    let tail: String = alnum[alnum.len().saturating_sub(8)..].iter().collect::<String>().to_uppercase();
    format!("{head}-{tail}")
}

/// JS `s.slice(0, n)` by UTF-16 units.
fn slice16(s: &str, n: usize) -> String {
    let mut used = 0;
    s.chars().take_while(|c| {
        used += c.len_utf16();
        used <= n
    })
    .collect()
}

/// `issuePersonalCode`: the code, its discount made now unless it already exists.
async fn issue_personal_code(tx: &Transaction<'_>, store: Uuid, message: Uuid, prefix: &str, offer: &Json, customer: Option<Uuid>, title: &str, now: i64) -> anyhow::Result<String> {
    let code = personal_code_for(&message.to_string(), prefix);
    if tx.q_opt("select id from discount where code = $1", &[&code]).await?.is_some() {
        return Ok(code);
    }
    // Math.round on whole numbers (the step schema keeps them int).
    let num = |k: &str| offer.get(k).and_then(Json::as_f64).unwrap_or(0.0);
    let percent = (num("percent") + 0.5).floor().clamp(1.0, 90.0) as i32;
    let days = (num("days") + 0.5).floor().clamp(1.0, 365.0) as i64;
    let eligibility = if customer.is_some() { "customers" } else { "all" };
    let ids = json!(customer.map(|c| vec![c.to_string()]).unwrap_or_default());
    tx.exec(
        "insert into discount (id, store_id, title, kind, code, method, value, usage_limit, usage_per_customer, customer_eligibility, eligible_ids, starts_at, ends_at, status) \
         values ($1, $2, $3, 'code', $4, 'percent', $5, 1, 1, $6, $7, $8, $9, 'active')",
        &[&Uuid::now_v7(), &store, &slice16(&format!("{title} · {code}"), 120), &code, &(percent * 100), &eligibility, &ids, &at(now), &at(now + days * 86_400_000)],
    )
    .await?;
    Ok(code)
}

struct Customer {
    id: Uuid,
    name: Option<String>,
    email: Option<String>,
    phone: Option<String>,
    accepts_marketing: bool,
    accepts_whatsapp: bool,
    gone: bool,
    unsubscribed: bool,
}

impl Customer {
    /// `hasMarketingConsent(cu, channel)`.
    fn consents(&self, channel: &str) -> bool {
        !self.gone && !self.unsubscribed && if channel == "email" { self.accepts_marketing } else { self.accepts_whatsapp }
    }
}

/// `recipientIsCustomers(channel, to, cu)`.
fn recipient_is_customers(channel: &str, to: &str, cu: Option<&Customer>) -> bool {
    let Some(cu) = cu else { return false };
    if to.is_empty() {
        return false;
    }
    let own = if channel == "email" { cu.email.as_deref() } else { cu.phone.as_deref() };
    match own.filter(|o| !o.is_empty()) {
        None => false,
        Some(own) if channel == "email" => to.trim().to_lowercase() == own.trim().to_lowercase(),
        Some(own) => normalise_phone(Some(to)).is_some_and(|x| Some(x) == normalise_phone(Some(own))),
    }
}

struct Run {
    id: Uuid,
    automation: Uuid,
    customer: Option<Uuid>,
    cart: Option<Uuid>,
    order: Option<Uuid>,
    product: Option<Uuid>,
    email: Option<String>,
    phone: Option<String>,
    name: Option<String>,
    step_index: i32,
    started_ms: i64,
}

/// `conversionFor(tx, run)`: the first order placed since the run started by its customer, email
/// or phone.
async fn conversion_for(tx: &Transaction<'_>, run: &Run) -> anyhow::Result<Option<Uuid>> {
    let mut who = vec![];
    let mut params: Vec<Box<dyn ToSql + Sync + Send>> = vec![Box::new(at(run.started_ms))];
    if let Some(c) = run.customer {
        params.push(Box::new(c));
        who.push(format!("o.customer_id = ${}", params.len()));
    }
    if let Some(e) = &run.email {
        params.push(Box::new(e.clone()));
        who.push(format!("lower(o.email) = ${}", params.len()));
    }
    if let Some(p) = &run.phone {
        params.push(Box::new(p.clone()));
        let n = params.len();
        who.push(format!("right(regexp_replace(o.phone, '[^0-9]', '', 'g'), 10) = right(regexp_replace(${n}, '[^0-9]', '', 'g'), 10)"));
    }
    if who.is_empty() {
        return Ok(None);
    }
    let sql = format!(
        // rust-api-ok: the shopper's ways to match (customer / email / phone) vary per run; values are bound
        "select o.id from \"order\" o where ({}) and o.status not in ('draft', 'cancelled') and o.imported_from is null and o.placed_at >= $1 order by o.placed_at limit 1",
        who.join(" or ")
    );
    let refs: Vec<&(dyn ToSql + Sync)> = params.iter().map(|p| p.as_ref() as &(dyn ToSql + Sync)).collect();
    // rust-api-ok: the shopper's ways to match (customer / email / phone) vary per run
    Ok(tx.q_opt(&sql, &refs).await?.map(|r| r.get(0)))
}

async fn finish(tx: &Transaction<'_>, run: Uuid, status: &str, reason: Option<&str>, converted: Option<Uuid>, index: Option<i32>, now: i64) -> anyhow::Result<()> {
    tx.exec(
        "update marketing_automation_run set finished_at = $1, status = $2, stop_reason = coalesce($3, stop_reason), converted_order_id = coalesce($4, converted_order_id), step_index = coalesce($5, step_index) where id = $6",
        &[&at(now), &status, &reason, &converted, &index, &run],
    )
    .await?;
    Ok(())
}

/// `messageFor`: one message row per run step; None when the step already has one.
async fn message_for(tx: &Transaction<'_>, store: Uuid, run: &Run, index: i32, channel: &str, to: &str) -> anyhow::Result<Option<Uuid>> {
    Ok(tx
        .q_opt(
            "insert into marketing_message (id, store_id, automation_id, run_id, step_index, customer_id, channel, \"to\") values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing returning id",
            &[&Uuid::now_v7(), &store, &run.automation, &run.id, &index, &run.customer, &channel, &to],
        )
        .await?
        .map(|r| r.get(0)))
}

async fn skip_message(tx: &Transaction<'_>, id: Uuid, reason: &str) -> anyhow::Result<()> {
    tx.exec("update marketing_message set status = 'skipped', error = $1 where id = $2", &[&reason, &id]).await?;
    Ok(())
}

/// `processDueRuns(tx, storeId, deps, now)`: (processed, sent).
#[allow(clippy::too_many_arguments)]
pub async fn process_due_runs(tx: &Transaction<'_>, render: &crate::render::Renderer, http: &reqwest::Client, store: Uuid, fallback: &str, now: i64, keyring: &[String]) -> anyhow::Result<(i64, i64)> {
    if !super::enrol::legacy_owns(tx, store).await? {
        return Ok((0, 0));
    }
    let due = tx
        .q(
            "select r.id, r.automation_id, r.customer_id, r.cart_id, r.order_id, r.product_id, r.email, r.phone, r.name, r.step_index, r.started_at \
             from marketing_automation_run r join marketing_automation a on a.id = r.automation_id \
             where r.status = 'active' and a.status = 'active' and r.next_at <= $1 order by r.next_at asc limit $2 for update of r skip locked",
            &[&at(now), &RUNS_PER_TICK],
        )
        .await?;
    if due.is_empty() {
        return Ok((0, 0));
    }
    let srow = tx.q_opt("select name, notifications, contact_email from store where id = $1", &[&store]).await?;
    let store_name: String = srow.as_ref().map(|r| r.get(0)).unwrap_or_default();
    let notifications: Option<Json> = srow.as_ref().and_then(|r| r.get(1));
    let contact: Option<String> = srow.as_ref().and_then(|r| r.get(2));
    let channels = deliver::store_channels(tx, store, &store_name, notifications.as_ref(), contact).await?;
    let email_channel = channels.iter().find(|c| c.is_email()).cloned();
    let wa_channel = channels.iter().find(|c| matches!(c, Channel::Whatsapp(_))).cloned();
    let suppressions = deliver::active_suppressions(tx).await?;
    let storefront = crate::order_notify::storefront_origin(tx, store, fallback).await?;
    // decryptCustomerPhone(value, deps.settingsSecret): the current key only.
    let current: Vec<String> = keyring.iter().take(1).cloned().collect();
    let mut contexts: HashMap<Uuid, (String, String, String, Vec<Json>)> = HashMap::new();
    let mut sent = 0i64;
    for r in &due {
        let started: chrono::DateTime<chrono::Utc> = r.get(10);
        let run = Run {
            id: r.get(0),
            automation: r.get(1),
            customer: r.get(2),
            cart: r.get(3),
            order: r.get(4),
            product: r.get(5),
            email: r.get(6),
            phone: r.get(7),
            name: r.get(8),
            step_index: r.get(9),
            started_ms: started.timestamp_millis(),
        };
        if !contexts.contains_key(&run.automation) {
            // rust-api-ok: one automation per kind of due run, kept for the rest of the tick
            let Some(a) = tx.q_opt("select trigger, name, template, steps from marketing_automation where id = $1", &[&run.automation]).await? else { continue };
            let raw: Json = a.get(3);
            let steps = render.automation_steps(&raw).await?;
            contexts.insert(run.automation, (a.get(0), a.get(1), a.get(2), steps));
        }
        let (trigger, auto_name, template, steps) = contexts.get(&run.automation).unwrap();
        if stops_on_order(trigger) {
            // rust-api-ok: one conversion check per due run (50 a tick)
            if let Some(o) = conversion_for(tx, &run).await? {
                // rust-api-ok: one write per due run
                finish(tx, run.id, "converted", None, Some(o), None, now).await?;
                continue;
            }
        }
        let cu = match run.customer {
            // rust-api-ok: the run's customer, one per due run
            Some(c) => tx
                .q_opt("select id, name, email, phone, accepts_marketing, accepts_whatsapp, anonymised_at is not null, unsubscribed_at is not null from customer where id = $1", &[&c])
                .await?
                .map(|row| Customer {
                    id: row.get(0),
                    name: row.get(1),
                    email: row.get(2),
                    phone: decrypt_phone(row.get::<_, Option<String>>(3).as_deref(), &current),
                    accepts_marketing: row.get(4),
                    accepts_whatsapp: row.get(5),
                    gone: row.get(6),
                    unsubscribed: row.get(7),
                }),
            None => None,
        };
        // An unsubscribed customer still gets the COD confirmation, never anything after it.
        if cu.as_ref().is_some_and(|c| c.unsubscribed) && !is_transactional(trigger, steps, run.step_index) {
            // rust-api-ok: one write per due run
            finish(tx, run.id, "stopped", Some("unsubscribed"), None, None, now).await?;
            continue;
        }
        let name = run.name.clone().or_else(|| cu.as_ref().and_then(|c| c.name.clone()));
        let facts = render
            .automation_facts(json!({
                "storeId": store.to_string(),
                "cartId": run.cart.map(|c| c.to_string()),
                "orderId": run.order.map(|c| c.to_string()),
                "productId": run.product.map(|c| c.to_string()),
                "name": name,
                "storefrontUrl": storefront,
            }))
            .await?;
        let cart = facts.get("cart").filter(|c| !c.is_null()).cloned();
        if cart.as_ref().and_then(|c| c.get("status")).and_then(Json::as_str) == Some("converted") {
            // rust-api-ok: one write per due run
            finish(tx, run.id, "converted", None, None, None, now).await?;
            continue;
        }
        let merge = facts.get("merge").cloned().unwrap_or(json!({}));
        let cart_value = cart.as_ref().and_then(|c| c.get("totalPaise")).and_then(Json::as_i64).or_else(|| facts.get("orderTotalPaise").and_then(Json::as_i64));
        let sent_before = sent;
        let mut index = run.step_index;
        let mut next: Option<i64> = None;
        let mut stopped: Option<&str> = None;
        while (index as usize) < steps.len() {
            let step = &steps[index as usize];
            match step_type(step) {
                "wait" => {
                    next = Some(now + step.get("minutes").and_then(Json::as_i64).unwrap_or(0) * 60_000);
                    index += 1;
                    break;
                }
                "condition" => {
                    let orders = match &cu {
                        // rust-api-ok: a condition step's order count, per run
                        Some(c) => tx.q_one("select count(*)::int from \"order\" where customer_id = $1 and status not in ('draft', 'cancelled')", &[&c.id]).await?.get::<_, i32>(0) as i64,
                        None => 0,
                    };
                    if !condition_holds(step, cart_value, orders, cu.as_ref().is_some_and(|c| c.accepts_marketing)) {
                        stopped = Some("condition");
                        break;
                    }
                    index += 1;
                    continue;
                }
                "email" => {
                    let email = run.email.clone().or_else(|| cu.as_ref().and_then(|c| c.email.clone())).filter(|e| !e.is_empty());
                    let consented = cu.as_ref().is_some_and(|c| c.consents("email"));
                    if let (Some(email), true, Some(Channel::Email(cfg))) = (email, consented, &email_channel) {
                        // rust-api-ok: one message row per sent step
                        let id = message_for(tx, store, &run, index, "email", &email).await?;
                        if let Some(id) = id {
                            if !recipient_is_customers("email", &email, cu.as_ref()) {
                                // rust-api-ok: one write per skipped step
                                skip_message(tx, id, RECIPIENT_MISMATCH).await?;
                            } else {
                                let blocks: Vec<Json> = step.get("blocks").and_then(Json::as_array).cloned().unwrap_or_default();
                                let discount = blocks.iter().find(|b| step_type(b) == "discount").cloned();
                                let unique = discount.as_ref().and_then(|d| d.get("unique")).filter(|u| u.is_object());
                                let personal = match unique {
                                    Some(offer) => {
                                        let prefix = auto_name.split(char::is_whitespace).next().unwrap_or("");
                                        // rust-api-ok: one code per email step with a personal discount
                                        Some(issue_personal_code(tx, store, id, prefix, offer, cu.as_ref().map(|c| c.id), auto_name, now).await?)
                                    }
                                    None => None,
                                };
                                let blocks: Vec<Json> = match &personal {
                                    Some(code) => blocks
                                        .into_iter()
                                        .map(|mut b| {
                                            if step_type(&b) == "discount" {
                                                b["code"] = json!(code);
                                            }
                                            b
                                        })
                                        .collect(),
                                    None => blocks,
                                };
                                let mut step_merge: Map<String, Json> = merge.as_object().cloned().unwrap_or_default();
                                let code = personal.clone().unwrap_or_else(|| discount.as_ref().and_then(|d| d.get("code")).and_then(Json::as_str).unwrap_or("").to_string());
                                step_merge.insert("discount_code".into(), json!(code));
                                let built = render
                                    .marketing_email(json!({
                                        "storeId": store.to_string(),
                                        "messageId": id.to_string(),
                                        "to": email,
                                        "customerId": cu.as_ref().map(|c| c.id.to_string()),
                                        "subject": step.get("subject").cloned().unwrap_or(json!("")),
                                        "previewText": step.get("previewText").cloned().unwrap_or(json!("")),
                                        "blocks": blocks,
                                        "merge": step_merge,
                                        "cart": cart.as_ref().map(|c| json!({ "lines": c.get("lines"), "totalLabel": c.get("totalLabel") })),
                                        "utmCampaign": format!("automation-{template}"),
                                        "storefrontUrl": storefront,
                                    }))
                                    .await?;
                                if built.get("kind").and_then(Json::as_str) != Some("email") {
                                    // rust-api-ok: one write per skipped step
                                    skip_message(tx, id, "no_consent").await?;
                                } else {
                                    let key = email.trim().to_lowercase();
                                    let result = match suppressions.iter().find(|(e, _)| *e == key) {
                                        Some((_, reason)) => SendResult::Failed(deliver::suppressed_error(reason)),
                                        None => {
                                            let s = |k: &str| built.get(k).and_then(Json::as_str).unwrap_or("").to_string();
                                            let headers: Vec<(String, String)> = built
                                                .get("headers")
                                                .and_then(Json::as_array)
                                                .into_iter()
                                                .flatten()
                                                .map(|h| (h.get("name").and_then(Json::as_str).unwrap_or("").to_string(), h.get("value").and_then(Json::as_str).unwrap_or("").to_string()))
                                                .collect();
                                            // rust-api-ok: one send per email step, as TS does
                                            ses::send(http, cfg, &email, &s("subject"), &s("text"), &s("html"), &headers).await
                                        }
                                    };
                                    // rust-api-ok: one write per sent step
                                    record(tx, id, &cfg.channel_id, &result, now).await?;
                                    if matches!(result, SendResult::Sent(_)) {
                                        sent += 1;
                                    }
                                }
                            }
                        }
                    }
                    index += 1;
                    continue;
                }
                _ => {
                    // WhatsApp
                    let raw_phone = run.phone.clone().or_else(|| cu.as_ref().and_then(|c| c.phone.clone()));
                    let phone = normalise_phone(raw_phone.as_deref());
                    let transactional = is_transactional(trigger, steps, index);
                    let consented = transactional || cu.as_ref().is_some_and(|c| c.consents("whatsapp"));
                    if let (Some(phone), true, Some(Channel::Whatsapp(w))) = (phone, consented, &wa_channel) {
                        // rust-api-ok: one message row per sent step
                        if let Some(id) = message_for(tx, store, &run, index, "whatsapp", &phone).await? {
                            if !transactional && !recipient_is_customers("phone", &phone, cu.as_ref()) {
                                // rust-api-ok: one write per skipped step
                                skip_message(tx, id, RECIPIENT_MISMATCH).await?;
                            } else {
                                let result = match deliver::whatsapp_to(&phone) {
                                    None => SendResult::Failed("recipient has no phone".into()),
                                    Some(to) => {
                                        let body = render
                                            .marketing_whatsapp(json!({ "template": step.get("template"), "merge": merge, "phoneTo": to, "useTextMessages": w.use_text_messages, "templateLanguage": w.template_language }))
                                            .await?;
                                        // rust-api-ok: one send per WhatsApp step, as TS does
                                        deliver::graph_post(http, w, body).await
                                    }
                                };
                                // rust-api-ok: one write per sent step
                                record(tx, id, "whatsapp", &result, now).await?;
                                if matches!(result, SendResult::Sent(_)) {
                                    sent += 1;
                                }
                            }
                        }
                    }
                    index += 1;
                }
            }
        }
        if let Some(reason) = stopped {
            // rust-api-ok: one write per due run
            finish(tx, run.id, "stopped", Some(reason), None, Some(index), now).await?;
        } else if let Some(next) = next {
            // rust-api-ok: one write per due run
            tx.exec("update marketing_automation_run set step_index = $1, next_at = $2 where id = $3", &[&index, &at(next), &run.id]).await?;
        } else {
            // rust-api-ok: one write per due run
            finish(tx, run.id, "completed", None, None, Some(index), now).await?;
        }
        // Keep the legacy flag in step so the abandoned-checkout list shows the nudge.
        if let (Some(cart_id), true) = (run.cart, sent > sent_before) {
            // rust-api-ok: one write per nudged cart
            tx.exec("update cart set recovery_sent_at = coalesce(recovery_sent_at, now()) where id = $1", &[&cart_id]).await?;
        }
    }
    Ok((due.len() as i64, sent))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_and_numbers() {
        assert_eq!(personal_code_for("0193f2a4-7b1c-7d2e-9f00-1234abcd5678", "Win"), "WIN-ABCD5678");
        assert_eq!(personal_code_for("0193f2a4-7b1c-7d2e-9f00-1234abcd5678", "  "), "THANKS-ABCD5678");
        assert_eq!(personal_code_for("x", "Abandoned-checkout recovery!"), "ABANDONEDCHE-X");
        assert_eq!(js_parse_int(" 12abc"), Some(12.0));
        assert_eq!(js_parse_int("-3"), Some(-3.0));
        assert_eq!(js_parse_int("abc"), None);
        let cond = |field: &str, op: &str, value: &str| json!({ "type": "condition", "field": field, "op": op, "value": value });
        assert!(condition_holds(&cond("cart_value", "gte", "500"), Some(99900), 0, false));
        assert!(!condition_holds(&cond("cart_value", "gte", "500"), None, 0, false));
        assert!(condition_holds(&cond("order_count", "eq", "2"), None, 2, false));
        assert!(condition_holds(&cond("has_ordered", "eq", "false"), None, 0, false));
        assert!(condition_holds(&cond("accepts_marketing", "eq", "true"), None, 0, true));
        assert!(is_transactional("cod_order_placed", &[json!({ "type": "whatsapp" })], 0));
        assert!(!is_transactional("cod_order_placed", &[json!({ "type": "whatsapp" })], 1));
    }
}
