//! `automations-tick` (apps/worker/src/automations.ts → `runTickJob`): every 30 s, per store with
//! due work: approvals past their time are declined, scheduled workflows fire, Growth's sweeps
//! (abandoned checkout and cart, browse abandonment, lapsed customers) start runs, lost runs get a
//! fresh `next_at`, and every due run's step job is queued on `{automations}-step`. Ported from
//! packages/core/src/automations/engine/{jobs-run,tick,trigger,usage,owner-alerts,jobs}.ts,
//! marketing/growth-engine.ts and the plan row of billing/service.ts (`ensureStorePlan`). The trigger
//! and step queues are `trigger.rs` and `step.rs` (queue jobs `automations-trigger` and
//! `automations-step`). Off by default (`RUST_WORKER_JOBS`).

mod definition;
mod growth;
pub mod step;
mod records;
mod subject;
pub mod trigger;

use super::member_alerts::{at, day_key, now_ms, IST_MS};
use super::Ctx;
use crate::bull::pack::P;
use crate::bull::{scripts, Keys};
use crate::db::Cached;
use deadpool_postgres::Transaction;
use definition::Definition;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

pub const STEP_QUEUE: &str = "{automations}-step";
const STALE_RUN_MS: i64 = 5 * 60_000;
const DUE_PER_TICK: i64 = 200;
const MAX_RUNS_PER_SUBJECT_HOUR: i64 = 50;
const TRIAL_DAYS: i64 = 14;
const DAY_MS: i64 = 86_400_000;

/// `TriggerEvent`, the parts the tick's sources fill.
pub struct Event {
    pub trigger: &'static str,
    pub key: String,
    pub subject_type: &'static str,
    pub subject_id: Option<Uuid>,
    pub data: Json,
    pub customer_id: Option<Uuid>,
    pub cart_id: Option<Uuid>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub name: Option<String>,
    pub workflow: Uuid,
}

/// A run to queue: (run id, next_at in ms).
pub type Due = (Uuid, i64);

/// The plan's monthly runs (`PLANS[plan].automations.runsPerMonth`).
fn runs_per_month(plan: &str) -> anyhow::Result<i64> {
    Ok(match plan {
        "starter" => 2_000,
        "growth" => 20_000,
        "pro" | "scale" => 200_000,
        other => anyhow::bail!("Cannot read properties of undefined (plan {other})"),
    })
}

/// `ensureStorePlan(tx, storeId, now).plan`: the row is made (a 14-day Growth trial) when missing.
async fn store_plan(tx: &Transaction<'_>, store: Uuid, now: i64) -> anyhow::Result<String> {
    if let Some(r) = tx.q_opt("select plan from store_plan where store_id = $1", &[&store]).await? {
        return Ok(r.get(0));
    }
    tx.exec(
        "insert into store_plan (id, store_id, plan, interval, status, trial_ends_at) values ($1, $2, 'growth', 'month', 'trialing', $3) on conflict (store_id) do nothing",
        &[&Uuid::now_v7(), &store, &at(now + TRIAL_DAYS * DAY_MS)],
    )
    .await?;
    let row = tx.q_opt("select plan from store_plan where store_id = $1", &[&store]).await?;
    row.map(|r| r.get(0)).ok_or_else(|| anyhow::anyhow!("store_plan missing for {store}"))
}

async fn outbox(tx: &Transaction<'_>, store: Uuid, payload: Json) -> anyhow::Result<()> {
    tx.exec("insert into outbox_event (id, store_id, type, payload) values ($1, $2, 'automation.owner_alert', $3)", &[&Uuid::now_v7(), &store, &payload]).await?;
    Ok(())
}

/// `noteUsageAlert`: the month's 80% / 100% stamp is claimed once, then the owner alert row.
async fn note_usage(tx: &Transaction<'_>, store: Uuid, month: &str, level: u8, runs: i64, limit: i64, now: i64) -> anyhow::Result<()> {
    let sql = if level == 80 {
        "update automation_usage set warned_at_80 = $3 where store_id = $1 and month = $2 and warned_at_80 is null returning store_id"
    } else {
        "update automation_usage set warned_at_100 = $3 where store_id = $1 and month = $2 and warned_at_100 is null returning store_id"
    };
    if tx.q(sql, &[&store, &month, &at(now)]).await?.is_empty() {
        return Ok(());
    }
    let kind = if level == 80 { "usage_80" } else { "usage_100" };
    outbox(tx, store, json!({ "ownerAlert": { "kind": kind, "runs": runs, "limit": limit } })).await
}

/// `meterRun`: takes one run from this month's allowance; false at the limit.
async fn meter_run(tx: &Transaction<'_>, store: Uuid, plan: &str, now: i64) -> anyhow::Result<bool> {
    let limit = runs_per_month(plan)?;
    let month = day_key(now)[..7].to_string();
    let runs: Option<i32> = tx
        .q_opt(
            "insert into automation_usage (store_id, month, runs) values ($1, $2, 1) on conflict (store_id, month) do update set runs = automation_usage.runs + 1 where automation_usage.runs < $3 returning runs",
            &[&store, &month, &(limit as i32)],
        )
        .await?
        .map(|r| r.get(0));
    let runs = runs.map(i64::from);
    if runs.is_none_or(|r| r >= limit) {
        note_usage(tx, store, &month, 100, limit, limit, now).await?;
    }
    let Some(runs) = runs else { return Ok(false) };
    if runs >= (limit as f64 * 0.8).ceil() as i64 {
        note_usage(tx, store, &month, 80, runs, limit, now).await?;
    }
    Ok(true)
}

/// `switchOffWithProblem`: off with the reason; the owner hears once.
async fn switch_off(tx: &Transaction<'_>, workflow: Uuid, problem: &str, now: i64) -> anyhow::Result<()> {
    let before = tx.q_opt("select status, store_id from automation_workflow where id = $1 for update", &[&workflow]).await?;
    tx.exec("update automation_workflow set status = 'off', problem = $2, updated_at = $3 where id = $1", &[&workflow, &problem, &at(now)]).await?;
    if let Some(b) = before {
        let status: String = b.get(0);
        let store: Uuid = b.get(1);
        if status == "on" {
            outbox(tx, store, json!({ "ownerAlert": { "kind": "switched_off", "workflowId": workflow.to_string(), "problem": problem } })).await?;
        }
    }
    Ok(())
}

async fn recent_runs(tx: &Transaction<'_>, workflow: Uuid, subject_type: &str, subject: Option<Uuid>, since: i64) -> anyhow::Result<i64> {
    let Some(id) = subject else { return Ok(0) };
    let r = tx
        .q_one(
            "select count(*)::int8 from automation_run where workflow_id = $1 and subject_type = $2 and subject_id = $3 and started_at >= $4 and status <> 'skipped'",
            &[&workflow, &subject_type, &id, &at(since)],
        )
        .await?;
    Ok(r.get(0))
}

/// `startRuns` for one workflow's event (the tick's sources always name one workflow and never
/// an order). Idempotent on `(workflow_id, trigger_key)`. Returns the queued run, if any.
pub async fn start_runs(tx: &Transaction<'_>, store: Uuid, ev: &Event, plan: &mut Option<String>, now: i64) -> anyhow::Result<Option<Due>> {
    let row = tx
        .q_opt(
            "select w.id, w.origin, w.trigger_type, v.id, v.definition from automation_workflow w inner join automation_version v on v.id = w.published_version_id \
             where w.store_id = $1 and w.status = 'on' and w.trigger_type = $2 and w.published_version_id is not null and w.id = $3",
            &[&store, &ev.trigger, &ev.workflow],
        )
        .await?;
    let Some(row) = row else { return Ok(None) };
    let wf: Uuid = row.get(0);
    let origin: String = row.get(1);
    let trigger_type: String = row.get(2);
    let version: Uuid = row.get(3);
    let raw: Json = row.get(4);
    let Some(def) = definition::parse(&raw) else { return Ok(None) };
    let mut reason: Option<&str> = None;
    if let Some(m) = def.dedupe_minutes.filter(|m| *m != 0) {
        if recent_runs(tx, wf, ev.subject_type, ev.subject_id, now - m * 60_000).await? > 0 {
            reason = Some("dedupe");
        }
    }
    if reason.is_none() && recent_runs(tx, wf, ev.subject_type, ev.subject_id, now - 3_600_000).await? >= MAX_RUNS_PER_SUBJECT_HOUR {
        reason = Some("circuit_breaker");
        switch_off(tx, wf, &format!("Switched off: it ran more than {MAX_RUNS_PER_SUBJECT_HOUR} times in an hour on one record"), now).await?;
    }
    let status = if reason.is_some() { "skipped" } else { "queued" };
    let finished = reason.map(|_| at(now));
    let metered = origin != "growth";
    let inserted = tx
        .q_opt(
            "insert into automation_run (id, store_id, workflow_id, version_id, trigger_type, trigger_key, subject_type, subject_id, status, cursor, next_at, depth, caused_by_run_id, is_test, metered, trigger_data, requested_by, customer_id, cart_id, order_id, email, phone, name, stop_reason, started_at, finished_at) \
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, null, false, $12, $13, null, $14, $15, null, $16, $17, $18, $19, $11, $20) \
             on conflict (workflow_id, trigger_key) do nothing returning id",
            &[&Uuid::now_v7(), &store, &wf, &version, &trigger_type, &ev.key, &ev.subject_type, &ev.subject_id, &status, &def.start, &at(now), &metered, &ev.data, &ev.customer_id, &ev.cart_id, &ev.email, &ev.phone, &ev.name, &reason, &finished],
        )
        .await?;
    let Some(inserted) = inserted else { return Ok(None) };
    let run: Uuid = inserted.get(0);
    if let Some(id) = ev.subject_id {
        tx.exec(
            "insert into automation_run_record (run_id, store_id, record_type, record_id, role) values ($1, $2, $3, $4, 'subject') on conflict do nothing",
            &[&run, &store, &ev.subject_type, &id],
        )
        .await?;
    }
    if reason.is_some() {
        return Ok(None);
    }
    if metered {
        if plan.is_none() {
            *plan = Some(store_plan(tx, store, now).await?);
        }
        if !meter_run(tx, store, plan.as_deref().unwrap_or("growth"), now).await? {
            tx.exec("update automation_run set status = 'skipped', stop_reason = 'plan_limit', finished_at = $2 where id = $1", &[&run, &at(now)]).await?;
            return Ok(None);
        }
    }
    Ok(Some((run, now)))
}

/// JS `Number(s)` for the schedule's "HH:MM" parts; NaN is an error (an invalid date in TS).
fn js_number(s: &str) -> anyhow::Result<f64> {
    let t = s.trim();
    if t.is_empty() {
        return Ok(0.0);
    }
    t.parse::<f64>().ok().filter(|n| n.is_finite()).ok_or_else(|| anyhow::anyhow!("Invalid time value"))
}

/// `nextFireAt(config, from)`: the next fire strictly after `from`, in IST.
fn next_fire_at(config: &Map<String, Json>, from: i64) -> anyhow::Result<i64> {
    let every = config.get("every").and_then(Json::as_str);
    if every == Some("hour") {
        return Ok(from.div_euclid(3_600_000) * 3_600_000 + 3_600_000);
    }
    let at_s = match config.get("at") {
        None | Some(Json::Null) => "09:00".to_string(),
        Some(Json::String(s)) => s.clone(),
        Some(_) => anyhow::bail!("config.at.split is not a function"),
    };
    let mut parts = at_s.split(':');
    let hh = js_number(parts.next().unwrap_or(""))?.trunc() as i64;
    let mm = js_number(parts.next().ok_or_else(|| anyhow::anyhow!("Invalid time value"))?)?.trunc() as i64;
    let local = from + IST_MS;
    let day = local.div_euclid(DAY_MS) * DAY_MS;
    let candidate = day + hh * 3_600_000 + mm * 60_000;
    let days = if every == Some("day") {
        i64::from(candidate <= local)
    } else {
        let want = match config.get("weekday") {
            None | Some(Json::Null) => 1.0,
            Some(v) => v.as_f64().ok_or_else(|| anyhow::anyhow!("Invalid time value"))?,
        };
        if want.fract() != 0.0 {
            anyhow::bail!("fractional weekday");
        }
        // getUTCDay of the candidate (1970-01-01 was a Thursday).
        let dow = (candidate.div_euclid(DAY_MS) + 4).rem_euclid(7);
        let mut d = (want as i64 - dow + 7).rem_euclid(7);
        if want as i64 - dow + 7 < 0 {
            // JS `%` keeps the sign of the dividend.
            d = (want as i64 - dow + 7) % 7;
        }
        if d == 0 && candidate <= local {
            d = 7;
        }
        d
    };
    Ok(candidate + days * DAY_MS - IST_MS)
}

/// `automationTick` for one store: the runs to queue after the commit, and approvals expired.
async fn tick(tx: &Transaction<'_>, store: Uuid, now: i64, secret: &str) -> anyhow::Result<(Vec<Due>, i64)> {
    let n = at(now);
    // expireApprovals
    let expired: Vec<Uuid> = tx
        .q(
            "update automation_step_run set status = 'cancelled', error = 'approval_expired', decided_at = $2, finished_at = $2 where store_id = $1 and status = 'awaiting_approval' and approval_expires_at <= $2 returning run_id",
            &[&store, &n],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    if !expired.is_empty() {
        tx.exec("update automation_run set status = 'queued', next_at = $2 where id = any($1) and status = 'awaiting_approval'", &[&expired, &n]).await?;
    }
    let mut plan: Option<String> = None;
    // fireSchedules
    let mut scheduled: Vec<Due> = vec![];
    let workflows = tx
        .q(
            "select id, next_fire_at from automation_workflow where store_id = $1 and status = 'on' and trigger_type = 'schedule' and (next_fire_at is null or next_fire_at <= $2)",
            &[&store, &n],
        )
        .await?;
    for w in &workflows {
        let id: Uuid = w.get(0);
        let fire: Option<chrono::DateTime<chrono::Utc>> = w.get(1);
        let raw: Option<Json> = tx
            // rust-api-ok: one workflow at a time, each its own published definition (TS publishedDefinition)
            .q_opt("select v.definition from automation_workflow w join automation_version v on v.id = w.published_version_id where w.id = $1", &[&id])
            .await?
            .map(|r| r.get(0));
        let Some(def): Option<Definition> = raw.as_ref().and_then(definition::parse) else { continue };
        if let Some(f) = fire {
            let iso = f.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
            let ev = Event {
                trigger: "schedule",
                key: format!("schedule:{iso}"),
                subject_type: "none",
                subject_id: None,
                data: json!({ "firedAt": iso }),
                customer_id: None,
                cart_id: None,
                email: None,
                phone: None,
                name: None,
                workflow: id,
            };
            if let Some(d) = start_runs(tx, store, &ev, &mut plan, now).await? {
                scheduled.push(d);
            }
        }
        let next = next_fire_at(&def.trigger_config, now)?;
        tx.exec("update automation_workflow set next_fire_at = $2 where id = $1", &[&id, &at(next)]).await?;
    }
    growth::sweep(tx, store, secret, now, &mut plan).await?;
    tx.exec(
        "update automation_run set next_at = $2 where store_id = $1 and status in ('queued', 'running') and next_at <= $3",
        &[&store, &n, &at(now - STALE_RUN_MS)],
    )
    .await?;
    let due: Vec<Due> = tx
        .q(
            "select r.id, r.next_at from automation_run r inner join automation_workflow w on w.id = r.workflow_id \
             where r.store_id = $1 and not (w.status = 'off' and w.origin = 'growth') \
               and ((r.status = 'waiting' and r.next_at <= $2) or (r.status = 'queued' and r.next_at <= $2) or (r.status = 'running' and r.next_at = $2)) \
             order by r.next_at asc limit $3",
            &[&store, &n, &DUE_PER_TICK],
        )
        .await?
        .iter()
        .map(|r| (r.get::<_, Uuid>(0), r.get::<_, chrono::DateTime<chrono::Utc>>(1).timestamp_millis()))
        .collect();
    let mut all = due;
    all.extend(scheduled);
    Ok((all, expired.len() as i64))
}

/// `enqueueRunStep`: job `run-<runId>-<nextAtMs>`, removed on completion; never throws.
async fn enqueue(ctx: &Ctx, store: &str, run: Due, now: i64) {
    let (id, next_at) = run;
    let job_id = format!("run-{id}-{next_at}");
    let delay = (next_at - now).max(0);
    let mut opts = vec![("attempts", P::n(0)), ("jobId", P::s(job_id.clone())), ("removeOnComplete", P::Bool(true)), ("removeOnFail", P::n(1000))];
    if delay > 0 {
        opts.push(("delay", P::n(delay as f64)));
    }
    let data = json!({ "storeId": store, "runId": id.to_string() }).to_string();
    let q = Keys::new(&ctx.prefix, STEP_QUEUE);
    let mut conn = ctx.redis.clone();
    if let Err(e) = scripts::add_job(&mut conn, &q, "step", &data, Some(&job_id), delay, 0, &P::map(opts)).await {
        eprintln!("[automations] enqueue {id} failed: {e}");
    }
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    // The TS step queue writes its meta when the worker starts.
    scripts::set_queue_meta(&mut ctx.redis.clone(), &Keys::new(&ctx.prefix, STEP_QUEUE)).await?;
    let stores = crate::db::store_ids(&ctx.pool, "select stores_with_automation_work() as id", &[]).await?;
    let secret = std::env::var("SETTINGS_SECRET").unwrap_or_default();
    let (mut queued, mut expired) = (0i64, 0i64);
    for store in &stores {
        let now = now_ms();
        let out: anyhow::Result<(Vec<Due>, i64)> = async {
            let sid: Uuid = store.parse()?;
            let mut client = ctx.pool.get().await?;
            let tx = client.transaction().await?;
            // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
            tx.exec("select set_config('app.store_id', $1, true)", &[&store]).await?;
            let r = tick(&tx, sid, now, &secret).await?;
            tx.commit().await?;
            Ok(r)
        }
        .await;
        match out {
            Ok((runs, n)) => {
                expired += n;
                for r in runs {
                    // rust-api-ok: one queue add per run, as enqueueRunStep in TS
                    enqueue(ctx, store, r, now_ms()).await;
                    queued += 1;
                }
            }
            Err(e) => eprintln!("[automations] tick {store} failed: {e:#}"),
        }
    }
    Ok(json!({ "stores": stores.len(), "queued": queued, "expired": expired }))
}

pub const TRIGGER_QUEUE: &str = "{automations}-trigger";

/// The Worker for `{automations}-trigger` or `{automations}-step` (`queue_jobs` names
/// `automations-trigger`, `automations-step`): the TS worker's processor, per store fair
/// (`QUEUE_LIMITS.automationsTrigger` / `automationsStep`).
pub fn queue_processor(ctx: std::sync::Arc<Ctx>, render: std::sync::Arc<crate::render::Renderer>, step: bool) -> crate::bull::Processor {
    use futures_util::FutureExt;
    std::sync::Arc::new(move |job: crate::bull::Job| {
        let (ctx, render) = (ctx.clone(), render.clone());
        async move {
            let out = if step { step::run_job(&ctx, &render, &job.data).await } else { trigger::run_job(&ctx, &render, &job.data).await };
            out.map_err(|e| crate::bull::JobError::Fail(format!("{e:#}")))
        }
        .boxed()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(s: &str) -> i64 {
        chrono::DateTime::parse_from_rfc3339(s).unwrap().timestamp_millis()
    }

    #[test]
    fn schedules_in_ist() {
        let c = |v: Json| v.as_object().unwrap().clone();
        // Monday 7 Dec 2026, 10:30 IST.
        let from = ms("2026-12-07T05:00:00Z");
        assert_eq!(next_fire_at(&c(json!({ "every": "hour" })), from).unwrap(), ms("2026-12-07T06:00:00Z"));
        assert_eq!(next_fire_at(&c(json!({ "every": "day", "at": "09:00" })), from).unwrap(), ms("2026-12-08T03:30:00Z"));
        assert_eq!(next_fire_at(&c(json!({ "every": "day", "at": "11:00" })), from).unwrap(), ms("2026-12-07T05:30:00Z"));
        assert_eq!(next_fire_at(&c(json!({ "every": "week", "weekday": 1, "at": "09:00" })), from).unwrap(), ms("2026-12-14T03:30:00Z"));
        assert_eq!(next_fire_at(&c(json!({ "every": "week", "weekday": 3 })), from).unwrap(), ms("2026-12-09T03:30:00Z"));
        assert!(next_fire_at(&c(json!({ "every": "day", "at": 9 })), from).is_err());
    }
}
