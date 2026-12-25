//! `{automations}-trigger` (`runTriggerJob`): one job per outbox row a trigger listens to. The
//! row's workflows start runs (engine/trigger.ts `startRunsForOutboxRow` → `startRuns`: order
//! facts, COD and first-order matching, test orders, loops, dedupe, the per-record breaker, the
//! plan meter) and each started run's step job is queued. Owner, gateway and contract alert rows
//! are emailed instead; that stays in TS (`automationAlert` on the render step).

use crate::jobs::member_alerts::{at, now_ms};
use super::{definition, meter_run, recent_runs, store_plan, switch_off, MAX_RUNS_PER_SUBJECT_HOUR};
use crate::jobs::Ctx;
use crate::db::Cached;
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

const MAX_AUTOMATION_DEPTH: i64 = 3;
const ALERTS: &[&str] = &["automation.owner_alert", "payments.gateway_keys_refused", "contract.signed", "contract.change_asked"];

/// `triggersForOutboxType` over BUILTIN_TRIGGERS.
fn triggers_for(kind: &str) -> Vec<String> {
    let one = [
        "order.paid",
        "order.fulfilled",
        "order.cancelled",
        "order.delivered",
        "order.fulfillment_held",
        "order.fulfillment_released",
        "refund.created",
        "return.requested",
        "customer.created",
        "customer.tags_changed",
        "customer.subscribed",
        "product.created",
        "product.updated",
        "inventory.low",
        "inventory.out",
    ];
    if kind == "order.placed" {
        return vec!["order.placed".into(), "order.cod_placed".into(), "customer.first_order".into()];
    }
    if one.contains(&kind) {
        return vec![kind.to_string()];
    }
    vec![]
}

struct Event {
    triggers: Vec<String>,
    key: String,
    subject_type: String,
    subject_id: Option<Uuid>,
    data: Json,
    cause: Option<Json>,
}

fn uuid_of(v: Option<&Json>) -> Option<Uuid> {
    v.and_then(Json::as_str).and_then(|s| s.parse().ok())
}

/// `eventForOutbox`.
fn event_for(id: Uuid, kind: &str, payload: &Json) -> Option<Event> {
    let empty = Map::new();
    let p = payload.as_object().unwrap_or(&empty);
    let app = kind == "automation.app_trigger";
    let known = app || !triggers_for(kind).is_empty();
    if !known {
        return None;
    }
    let (subject_type, subject_id) = if app {
        match p.get("appTrigger").and_then(|a| a.get("subject")).filter(|s| s.is_object()) {
            Some(s) => (s.get("type").and_then(Json::as_str).unwrap_or("").to_string(), uuid_of(s.get("id"))),
            None => ("none".to_string(), None),
        }
    } else {
        let (t, k) = if kind.starts_with("customer.") {
            ("customer", "customerId")
        } else if kind.starts_with("product.") || kind == "inventory.low" || kind == "inventory.out" {
            ("product", "productId")
        } else {
            ("order", "orderId")
        };
        // A missing or empty id: no subject, no runs.
        let id = p.get(k).filter(|v| v.as_str().is_some_and(|s| !s.is_empty()))?;
        (t.to_string(), Some(id.as_str()?.parse().ok()?))
    };
    let trigger = p.get("appTrigger").and_then(|a| a.get("trigger")).and_then(Json::as_str).filter(|t| !t.is_empty());
    let triggers = if app { trigger.map(|t| vec![t.to_string()]).unwrap_or_default() } else { triggers_for(kind) };
    if triggers.is_empty() {
        return None;
    }
    let key = match (app, trigger) {
        (true, Some(t)) => {
            let k = p.get("appTrigger").and_then(|a| a.get("key")).map(super::subject::js_string).unwrap_or_else(|| "undefined".into());
            format!("app:{}:{k}", t.split('/').next().unwrap_or(""))
        }
        _ => format!("outbox:{id}"),
    };
    let mut data = Map::new();
    data.insert("event".into(), json!(kind));
    for (k, v) in p {
        if k != "automation" && k != "custom" {
            data.insert(k.clone(), v.clone());
        }
    }
    Some(Event { triggers, key, subject_type, subject_id, data: Json::Object(data), cause: p.get("automation").filter(|c| !c.is_null()).cloned() })
}

struct OrderFacts {
    id: Uuid,
    imported: bool,
    is_test: bool,
    cod: bool,
    customer: Option<Uuid>,
    email: Option<String>,
    draft: bool,
}

fn truthy(v: Option<&Json>) -> bool {
    match v {
        Some(Json::Bool(b)) => *b,
        Some(Json::Number(n)) => n.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Some(Json::String(s)) => !s.is_empty(),
        Some(Json::Array(_)) | Some(Json::Object(_)) => true,
        _ => false,
    }
}

/// `startRuns` for one outbox event: the started run ids and how many were skipped.
async fn start_runs(tx: &Transaction<'_>, store: Uuid, ev: &Event, now: i64) -> anyhow::Result<(Vec<Uuid>, usize)> {
    let rows = tx
        .q(
            "select w.id, w.origin, w.trigger_type, v.id, v.definition from automation_workflow w inner join automation_version v on v.id = w.published_version_id \
             where w.store_id = $1 and w.status = 'on' and w.trigger_type = any($2) and w.published_version_id is not null",
            &[&store, &ev.triggers],
        )
        .await?;
    let workflows: Vec<_> = rows.iter().filter_map(|r| definition::parse(&r.get::<_, Json>(4)).map(|d| (r.get::<_, Uuid>(0), r.get::<_, String>(1), r.get::<_, String>(2), r.get::<_, Uuid>(3), d))).collect();
    if workflows.is_empty() {
        return Ok((vec![], 0));
    }
    let o = match (ev.subject_type.as_str(), ev.subject_id) {
        ("order", Some(id)) => tx
            .q_opt("select id, imported_from is not null, is_test, payment_method = 'cod', customer_id, email, status = 'draft' from \"order\" where id = $1", &[&id])
            .await?
            .map(|r| OrderFacts { id: r.get(0), imported: r.get(1), is_test: r.get(2), cod: r.get::<_, Option<bool>>(3).unwrap_or(false), customer: r.get(4), email: r.get(5), draft: r.get(6) }),
        _ => None,
    };
    if ev.subject_type == "order" && o.is_none() {
        return Ok((vec![], 0));
    }
    if o.as_ref().is_some_and(|o| o.imported || o.draft) {
        return Ok((vec![], 0));
    }
    let depth = ev.cause.as_ref().and_then(|c| c.get("depth")).and_then(Json::as_f64);
    let cause_run = uuid_of(ev.cause.as_ref().and_then(|c| c.get("runId")));
    let cause_wf = ev.cause.as_ref().and_then(|c| c.get("workflowId")).and_then(Json::as_str).map(String::from);
    let mut started = vec![];
    let mut skipped = 0;
    let mut plan: Option<String> = None;
    for (wf, origin, trigger_type, version, def) in workflows {
        if o.as_ref().is_some_and(|o| o.is_test) && !truthy(def.trigger_config.get("includeTest")) {
            continue;
        }
        let mut key = ev.key.clone();
        if let Some(o) = &o {
            if trigger_type == "order.cod_placed" {
                if !o.cod {
                    continue;
                }
                key = format!("order:{}", o.id);
            } else if trigger_type == "customer.first_order" {
                let first = match o.customer {
                    // rust-api-ok: one count per first-order workflow (TS isFirstOrder), a store has few
                    Some(c) => tx.q_one("select count(*)::int from \"order\" where customer_id = $1 and status not in ('draft', 'cancelled') and imported_from is null", &[&c]).await?.get::<_, i32>(0) == 1,
                    None => false,
                };
                if !first {
                    continue;
                }
                key = format!("order:{}", o.id);
            }
        }
        if trigger_type == "customer.subscribed" {
            if let Some(id) = ev.subject_id {
                key = format!("subscribed:{id}");
            }
        }
        let mut reason: Option<&str> = None;
        if ev.cause.is_some() && depth.is_some_and(|d| d >= MAX_AUTOMATION_DEPTH as f64) {
            reason = Some("loop_depth");
        } else if cause_wf.as_deref() == Some(wf.to_string().as_str()) {
            reason = Some("own_event");
        }
        if reason.is_none() {
            if let Some(m) = def.dedupe_minutes.filter(|m| *m != 0) {
                // rust-api-ok: dedupe count per matching workflow (TS recentRunCount)
                if recent_runs(tx, wf, &ev.subject_type, ev.subject_id, now - m * 60_000).await? > 0 {
                    reason = Some("dedupe");
                }
            }
        }
        // rust-api-ok: the per-record breaker per matching workflow (TS recentRunCount)
        if reason.is_none() && recent_runs(tx, wf, &ev.subject_type, ev.subject_id, now - 3_600_000).await? >= MAX_RUNS_PER_SUBJECT_HOUR {
            reason = Some("circuit_breaker");
            switch_off(tx, wf, &format!("Switched off: it ran more than {MAX_RUNS_PER_SUBJECT_HOUR} times in an hour on one record"), now).await?;
        }
        let status = if reason.is_some() { "skipped" } else { "queued" };
        let finished = reason.map(|_| at(now));
        let metered = origin != "growth";
        let run_depth = if ev.cause.is_some() { depth.unwrap_or(0.0) as i32 } else { 0 };
        let inserted = tx
            .q_opt(
                "insert into automation_run (id, store_id, workflow_id, version_id, trigger_type, trigger_key, subject_type, subject_id, status, cursor, next_at, depth, caused_by_run_id, is_test, metered, trigger_data, requested_by, customer_id, cart_id, order_id, email, phone, name, stop_reason, started_at, finished_at) \
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, null, $17, null, $18, $19, null, null, $20, $11, $21) \
                 on conflict (workflow_id, trigger_key) do nothing returning id",
                &[
                    &Uuid::now_v7(),
                    &store,
                    &wf,
                    &version,
                    &trigger_type,
                    &key,
                    &ev.subject_type,
                    &ev.subject_id,
                    &status,
                    &def.start,
                    &at(now),
                    &run_depth,
                    &cause_run,
                    &o.as_ref().is_some_and(|o| o.is_test),
                    &metered,
                    &ev.data,
                    &o.as_ref().and_then(|o| o.customer),
                    &o.as_ref().map(|o| o.id),
                    &o.as_ref().and_then(|o| o.email.clone()),
                    &reason,
                    &finished,
                ],
            )
            .await?;
        let Some(inserted) = inserted else { continue };
        let run: Uuid = inserted.get(0);
        if let Some(id) = ev.subject_id {
            tx.exec(
                "insert into automation_run_record (run_id, store_id, record_type, record_id, role) values ($1, $2, $3, $4, 'subject') on conflict do nothing",
                &[&run, &store, &ev.subject_type, &id],
            )
            .await?;
        }
        if reason.is_some() {
            skipped += 1;
            continue;
        }
        if metered {
            if plan.is_none() {
                plan = Some(store_plan(tx, store, now).await?);
            }
            if !meter_run(tx, store, plan.as_deref().unwrap_or("growth"), now).await? {
                tx.exec("update automation_run set status = 'skipped', stop_reason = 'plan_limit', finished_at = $2 where id = $1", &[&run, &at(now)]).await?;
                skipped += 1;
                continue;
            }
        }
        started.push(run);
    }
    Ok((started, skipped))
}

/// One trigger job: `{ storeId, outboxId }` → `{ alert: true }` or `{ started, skipped }`.
pub async fn run_job(ctx: &Ctx, render: &crate::render::Renderer, data: &Json) -> anyhow::Result<Json> {
    let store = data.get("storeId").and_then(Json::as_str).unwrap_or("").to_string();
    let outbox = data.get("outboxId").and_then(Json::as_str).unwrap_or("").to_string();
    let sid: Uuid = store.parse()?;
    let oid: Uuid = outbox.parse()?;
    let row = crate::db::with_store(&ctx.pool, &store, |tx| {
        async move { Ok(tx.q_opt("select type, payload from outbox_event where id = $1", &[&oid]).await?.map(|r| (r.get::<_, String>(0), r.get::<_, Json>(1)))) }.boxed()
    })
    .await?;
    if row.as_ref().is_some_and(|r| ALERTS.contains(&r.0.as_str())) && render.automation_alert(&store, &outbox).await? {
        return Ok(json!({ "alert": true }));
    }
    let now = now_ms();
    let ev = row.and_then(|(kind, payload)| event_for(oid, &kind, &payload));
    let (started, skipped) = match ev {
        Some(ev) => crate::db::with_store(&ctx.pool, &store, |tx| async move { start_runs(tx, sid, &ev, now).await }.boxed()).await?,
        None => (vec![], 0),
    };
    for run in &started {
        super::step::enqueue_step(ctx, &store, *run, now, now).await;
    }
    Ok(json!({ "started": started.len(), "skipped": skipped }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outbox_events() {
        let id: Uuid = "01900000-0000-7000-8000-000000000001".parse().unwrap();
        let order = "01900000-0000-7000-8000-0000000000aa";
        let ev = event_for(id, "order.placed", &json!({ "orderId": order, "automation": { "depth": 1 }, "custom": 1 })).unwrap();
        assert_eq!(ev.triggers.len(), 3);
        assert_eq!(ev.key, format!("outbox:{id}"));
        assert_eq!(ev.data, json!({ "event": "order.placed", "orderId": order }));
        assert!(ev.cause.is_some());
        assert!(event_for(id, "order.placed", &json!({})).is_none());
        assert!(event_for(id, "order.updated", &json!({ "orderId": order })).is_none());
        let app = event_for(id, "automation.app_trigger", &json!({ "appTrigger": { "trigger": "reviews/review.created", "key": "r1" } })).unwrap();
        assert_eq!((app.key.as_str(), app.subject_type.as_str()), ("app:reviews:r1", "none"));
    }
}
