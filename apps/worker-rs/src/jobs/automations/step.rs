//! `{automations}-step` (`runStepJob`): walks one run node by node, each node in its own store
//! transaction with its step-run row, until it waits, asks, ends or fails; a wait or a retry queues
//! the next step job. Ported from engine/{interpreter,steps,loops}.ts and the internal actions of
//! actions/{tags,order}.ts (tags on orders, customers and products; order notes).
//!
//! What Rust does not run it hands to TS, mid-run, through the render step (`automationStep`, the
//! TS `advanceRun` from the node the run stands on): every other action (messages, HTTP, hold,
//! fulfil, cancel, collections, metafields, app actions), any step that asks for approval, any action on a
//! store without the Automations app (TS records it as not available), and every Growth run (unmetered: `growthExitCheck` runs before each of its nodes). A node always
//! commits before the hand-over, so the two halves never hold the run at once.

use super::definition::{self, len16, trim};
use crate::jobs::member_alerts::{at, now_ms};
use super::subject::{self, iso_ms, slice16};
use crate::jobs::Ctx;
use crate::bull::pack::P;
use crate::bull::{scripts, Keys};
use crate::db::Cached;
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Map, Value as Json};
use tokio_postgres::types::ToSql;
use uuid::Uuid;

const MAX_NODES_PER_JOB: i64 = 60;
const FIND_SCAN_LIMIT: i64 = 500;
const INTERNAL_ATTEMPTS: i64 = 3;
const MAX_FAILURES_PER_HOUR: i64 = 1000;
const TRANSIENT_PG: &[&str] = &["40001", "40P01", "55P03", "57014"];

/// The actions this file runs; the rest go to TS.
const PORTED: &[&str] = &["order.add_tags", "order.remove_tags", "customer.add_tags", "customer.remove_tags", "product.add_tags", "product.remove_tags", "order.add_note", "order.hold", "order.release", "collection.add_product", "collection.remove_product", "order.set_metafield", "customer.set_metafield", "product.set_metafield"];

#[derive(Clone)]
struct Run {
    id: Uuid,
    store: Uuid,
    workflow: Uuid,
    version: Uuid,
    subject_type: String,
    subject_id: Option<Uuid>,
    status: String,
    cursor: Option<String>,
    looped: Option<Json>,
    next_at: i64,
    depth: i32,
    metered: bool,
    trigger_data: Json,
}

enum Outcome {
    Continue,
    Park(String, Option<i64>),
    Done,
    /// TS runs the run from here (see the module note).
    Delegate,
}

fn s<'a>(n: &'a Json, k: &str) -> Option<&'a str> {
    n.get(k).and_then(Json::as_str)
}

/// A node id field (`NodeIdSchema.nullable()`, trimmed).
fn id_of(n: &Json, k: &str) -> Option<String> {
    s(n, k).map(|v| trim(v).to_string())
}

fn iteration(run: &Run) -> i32 {
    run.looped.as_ref().and_then(|l| l.get("index")).and_then(Json::as_i64).map(|i| i as i32 + 1).unwrap_or(0)
}

fn loop_item(run: &Run) -> Option<(String, Option<Uuid>)> {
    let l = run.looped.as_ref()?;
    let i = l.get("index")?.as_u64()? as usize;
    let item = l.get("items")?.as_array()?.get(i)?;
    Some((s(item, "type").unwrap_or("").to_string(), s(item, "id").and_then(|v| v.parse().ok())))
}

// ---- run row writes ----------------------------------------------------------------------------

/// `finish`: status and finished_at, plus only the extras given.
async fn finish(tx: &Transaction<'_>, run: Uuid, status: &str, now: i64, extra: &[(&str, Option<&str>)]) -> anyhow::Result<Outcome> {
    let mut sets = vec!["status = $2".to_string(), "finished_at = $3".to_string()];
    let mut vals: Vec<Option<String>> = vec![];
    for (i, (col, v)) in extra.iter().enumerate() {
        sets.push(format!("{col} = ${}", i + 4));
        vals.push(v.map(String::from));
    }
    let when = at(now);
    let mut params: Vec<&(dyn ToSql + Sync)> = vec![&run, &status, &when];
    for v in &vals {
        params.push(v);
    }
    // rust-api-ok: one run row; the set list is finish()'s extras (stopReason, error), fixed names
    let sql = format!("update automation_run set {} where id = $1", sets.join(", "));
    tx.exec(&sql, &params).await?;
    Ok(Outcome::Done)
}

async fn move_to(tx: &Transaction<'_>, run: Uuid, cursor: Option<String>) -> anyhow::Result<Outcome> {
    tx.exec("update automation_run set cursor = $2, status = 'running' where id = $1", &[&run, &cursor]).await?;
    Ok(Outcome::Continue)
}

struct StepRow {
    status: String,
    attempt: i32,
    output: Option<Json>,
}

async fn step_row(tx: &Transaction<'_>, run: Uuid, node: &str, iteration: i32) -> anyhow::Result<Option<StepRow>> {
    let r = tx.q_opt("select status, attempt, output from automation_step_run where run_id = $1 and node_id = $2 and iteration = $3", &[&run, &node, &iteration]).await?;
    Ok(r.map(|r| StepRow { status: r.get(0), attempt: r.get(1), output: r.get(2) }))
}

/// `writeStep`: insert, or on the (run, node, iteration) row set exactly the columns given.
async fn write_step(tx: &Transaction<'_>, run: &Run, node_id: &str, kind: &str, action: Option<&str>, cols: &[(&str, &(dyn ToSql + Sync))]) -> anyhow::Result<()> {
    let iter = iteration(run);
    let id = Uuid::now_v7();
    let mut params: Vec<&(dyn ToSql + Sync)> = vec![&id, &run.store, &run.id, &node_id, &iter, &kind, &action];
    let names: Vec<&str> = cols.iter().map(|c| c.0).collect();
    for c in cols {
        params.push(c.1);
    }
    let holes: Vec<String> = (8..8 + cols.len()).map(|i| format!("${i}")).collect();
    let sets: Vec<String> = names.iter().map(|n| format!("{n} = excluded.{n}")).collect();
    let sql = format!(
        // rust-api-ok: one step row; the column list is the caller's fixed StepWrite keys
        "insert into automation_step_run (id, store_id, run_id, node_id, iteration, kind, action_id, {}) values ($1, $2, $3, $4, $5, $6, $7, {}) on conflict (run_id, node_id, iteration) do update set {}",
        names.join(", "),
        holes.join(", "),
        sets.join(", ")
    );
    tx.exec(&sql, &params).await?;
    Ok(())
}

// ---- nodes -------------------------------------------------------------------------------------

async fn do_condition(tx: &Transaction<'_>, run: &Run, node: &Json, data: &Map<String, Json>, now: i64) -> anyhow::Result<Outcome> {
    let (pass, trace) = subject::evaluate(node.get("rules").unwrap_or(&Json::Null), data, now);
    let status = if pass { "then" } else { "otherwise" };
    let output = json!({ "trace": trace });
    let t = at(now);
    let nid = id_of(node, "id").unwrap_or_default();
    write_step(tx, run, &nid, "condition", None, &[("status", &status), ("output", &output), ("started_at", &t), ("finished_at", &t)]).await?;
    let next = if pass { id_of(node, "next") } else { id_of(node, "otherwise") };
    if !pass && next.is_none() && node.get("otherwiseStops").and_then(Json::as_bool) == Some(true) {
        return finish(tx, run.id, "stopped", now, &[("stop_reason", Some("condition"))]).await;
    }
    move_to(tx, run.id, next).await
}

async fn do_wait(tx: &Transaction<'_>, run: &Run, node: &Json, now: i64) -> anyhow::Result<Outcome> {
    let minutes = node.get("minutes").and_then(Json::as_i64).unwrap_or(0);
    let until = now + minutes * 60_000;
    let output = json!({ "until": iso_ms(until) });
    let t = at(now);
    let nid = id_of(node, "id").unwrap_or_default();
    write_step(tx, run, &nid, "wait", None, &[("status", &"succeeded"), ("output", &output), ("started_at", &t), ("finished_at", &t)]).await?;
    tx.exec("update automation_run set cursor = $2, status = 'waiting', next_at = $3 where id = $1", &[&run.id, &id_of(node, "next"), &at(until)]).await?;
    Ok(Outcome::Park("waiting".into(), Some(until)))
}

async fn candidate_ids(tx: &Transaction<'_>, resource: &str) -> anyhow::Result<Vec<Uuid>> {
    let sql = match resource {
        "order" => "select id from \"order\" where status <> 'draft' and is_test = false order by placed_at desc limit $1",
        "customer" => "select id from customer order by id desc limit $1",
        _ => "select id from product order by id desc limit $1",
    };
    Ok(tx.q(sql, &[&FIND_SCAN_LIMIT]).await?.iter().map(|r| r.get(0)).collect())
}

async fn do_find(tx: &Transaction<'_>, run: &Run, node: &Json, now: i64) -> anyhow::Result<Outcome> {
    let resource = s(node, "resource").unwrap_or("order").to_string();
    let limit = node.get("limit").and_then(Json::as_i64).unwrap_or(1) as usize;
    let rules = node.get("rules").cloned().unwrap_or(Json::Null);
    let empty = rules.get("rules").and_then(Json::as_array).is_none_or(|r| r.is_empty());
    let mut ids: Vec<String> = vec![];
    let mut scanned = 0;
    for id in candidate_ids(tx, &resource).await? {
        if ids.len() >= limit {
            break;
        }
        scanned += 1;
        if empty {
            ids.push(id.to_string());
            continue;
        }
        // rust-api-ok: Find records loads and checks each candidate in turn (TS findRecords), at most 500
        if let Some(data) = subject::load(tx, run.store, &resource, Some(id)).await? {
            if subject::evaluate(&rules, &data, now).0 {
                ids.push(id.to_string());
            }
        }
    }
    let n = ids.len();
    let output = json!({ "resource": resource, "ids": ids, "scanned": scanned });
    let summary = format!("Found {n} {resource}{}", if n == 1 { "" } else { "s" });
    let t = at(now);
    let nid = id_of(node, "id").unwrap_or_default();
    write_step(tx, run, &nid, "find", None, &[("status", &"succeeded"), ("output", &output), ("summary", &summary), ("started_at", &t), ("finished_at", &t)]).await?;
    move_to(tx, run.id, id_of(node, "next")).await
}

async fn do_for_each(tx: &Transaction<'_>, run: &Run, node: &Json, def: &definition::Definition, now: i64) -> anyhow::Result<Outcome> {
    let source = id_of(node, "source").and_then(|k| def.nodes.get(&k).cloned());
    let find = source.as_ref().filter(|n| s(n, "kind") == Some("find"));
    let found = match find {
        Some(f) => step_row(tx, run.id, &id_of(f, "id").unwrap_or_default(), 0).await?,
        None => None,
    };
    let resource = find.and_then(|f| s(f, "resource")).unwrap_or("order").to_string();
    let ids: Vec<String> = found.and_then(|f| f.output).and_then(|o| o.get("ids").and_then(Json::as_array).cloned()).unwrap_or_default().iter().filter_map(|v| v.as_str().map(String::from)).collect();
    let items: Vec<Json> = ids.iter().map(|id| json!({ "type": resource, "id": id })).collect();
    let output = json!({ "count": items.len() });
    let summary = format!("For each of {}", items.len());
    let t = at(now);
    let nid = id_of(node, "id").unwrap_or_default();
    write_step(tx, run, &nid, "forEach", None, &[("status", &"succeeded"), ("output", &output), ("summary", &summary), ("started_at", &t), ("finished_at", &t)]).await?;
    let body = id_of(node, "body");
    if items.is_empty() || body.is_none() {
        return move_to(tx, run.id, id_of(node, "next")).await;
    }
    let looped = json!({ "node": nid, "items": items, "index": 0 });
    tx.exec("update automation_run set loop = $2, cursor = $3, status = 'running' where id = $1", &[&run.id, &looped, &body]).await?;
    Ok(Outcome::Continue)
}

async fn next_pass(tx: &Transaction<'_>, run: &Run, def: &definition::Definition) -> anyhow::Result<Outcome> {
    let l = run.looped.clone();
    let node = l.as_ref().and_then(|l| s(l, "node")).and_then(|k| def.nodes.get(k).cloned());
    let (Some(l), Some(node)) = (l, node.filter(|n| s(n, "kind") == Some("forEach"))) else {
        tx.exec("update automation_run set loop = null where id = $1", &[&run.id]).await?;
        return Ok(Outcome::Continue);
    };
    let index = l.get("index").and_then(Json::as_i64).unwrap_or(0);
    let len = l.get("items").and_then(Json::as_array).map(|a| a.len()).unwrap_or(0) as i64;
    if index + 1 < len {
        let mut next = l.clone();
        next["index"] = json!(index + 1);
        tx.exec("update automation_run set loop = $2, cursor = $3, status = 'running' where id = $1", &[&run.id, &next, &id_of(&node, "body")]).await?;
    } else {
        tx.exec("update automation_run set loop = null, cursor = $2, status = 'running' where id = $1", &[&run.id, &id_of(&node, "next")]).await?;
    }
    Ok(Outcome::Continue)
}

// ---- actions -----------------------------------------------------------------------------------

pub(super) struct ActErr {
    message: String,
    retryable: bool,
}

impl ActErr {
    pub(super) fn stop(m: impl Into<String>) -> Self {
        ActErr { message: m.into(), retryable: false }
    }
}

impl From<anyhow::Error> for ActErr {
    fn from(e: anyhow::Error) -> Self {
        let db = e.downcast_ref::<tokio_postgres::Error>();
        let code = db.and_then(|d| d.code()).map(|c| c.code().to_string());
        let message = db.and_then(|d| d.as_db_error()).map(|d| d.message().to_string()).unwrap_or_else(|| e.to_string());
        ActErr { message, retryable: code.is_some_and(|c| TRANSIENT_PG.contains(&c.as_str())) }
    }
}

impl From<tokio_postgres::Error> for ActErr {
    fn from(e: tokio_postgres::Error) -> Self {
        anyhow::Error::from(e).into()
    }
}

#[derive(Default)]
pub(super) struct ActResult {
    pub(super) output: Option<Json>,
    pub(super) summary: Option<String>,
    pub(super) changed: Vec<(String, Uuid)>,
}

pub(super) struct ActCtx<'a> {
    pub(super) store: Uuid,
    pub(super) name: String,
    pub(super) subject_type: String,
    pub(super) subject_id: Option<Uuid>,
    pub(super) data: &'a Map<String, Json>,
    pub(super) cause: Json,
    pub(super) now: i64,
}

pub(super) fn gone(what: &str) -> ActErr {
    ActErr::stop(format!("The {what} no longer exists"))
}

pub(super) fn subject_id(ctx: &ActCtx, what: &str) -> Result<Uuid, ActErr> {
    ctx.subject_id.ok_or_else(|| ActErr::stop(format!("This step needs {what}")))
}

/// `renderTags`: first spelling's place, last spelling's value, case folded on the key.
fn render_tags(ctx: &ActCtx, tags: &[String], lower: bool) -> Vec<String> {
    let mut out: Vec<(String, String)> = vec![];
    for raw in tags {
        let t = slice16(trim(&subject::render(raw, ctx.data)), 40);
        if t.is_empty() {
            continue;
        }
        let key = t.to_lowercase();
        let v = if lower { key.clone() } else { t };
        match out.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = v,
            None => out.push((key, v)),
        }
    }
    out.into_iter().map(|(_, v)| v).collect()
}

/// `planTags`: (next, changed).
fn plan_tags(current: &[String], wanted: &[String], add: bool, max: Option<usize>) -> (Vec<String>, Vec<String>) {
    let have: std::collections::HashSet<String> = current.iter().map(|t| t.to_lowercase()).collect();
    if add {
        let room = max.map(|m| m.saturating_sub(current.len())).unwrap_or(usize::MAX);
        let changed: Vec<String> = wanted.iter().filter(|t| !have.contains(&t.to_lowercase())).take(room).cloned().collect();
        let mut next = current.to_vec();
        next.extend(changed.iter().cloned());
        return (next, changed);
    }
    let drop: std::collections::HashSet<String> = wanted.iter().map(|t| t.to_lowercase()).collect();
    let changed: Vec<String> = current.iter().filter(|t| drop.contains(&t.to_lowercase())).cloned().collect();
    let next: Vec<String> = current.iter().filter(|t| !drop.contains(&t.to_lowercase())).cloned().collect();
    (next, changed)
}

pub(super) async fn note_on_order(tx: &Transaction<'_>, ctx: &ActCtx<'_>, order: Uuid, what: &str) -> Result<(), ActErr> {
    let name = if ctx.name.is_empty() { String::new() } else { format!(" {}", ctx.name) };
    let body = format!("{what} by automation{name}");
    tx.exec("insert into order_note (id, store_id, order_id, body, author) values ($1, $2, $3, $4, 'automations')", &[&Uuid::now_v7(), &ctx.store, &order, &body]).await?;
    Ok(())
}

pub(super) async fn outbox(tx: &Transaction<'_>, store: Uuid, kind: &str, payload: Json) -> Result<(), ActErr> {
    tx.exec("insert into outbox_event (id, store_id, type, payload) values ($1, $2, $3, $4)", &[&Uuid::now_v7(), &store, &kind, &payload]).await?;
    Ok(())
}

async fn tag_action(tx: &Transaction<'_>, ctx: &ActCtx<'_>, action: &str, config: &Json) -> Result<ActResult, ActErr> {
    let (what, mode) = action.split_once('.').unwrap_or(("order", "add_tags"));
    let add = mode == "add_tags";
    let wanted_raw: Vec<String> = config.get("tags").and_then(Json::as_array).map(|a| a.iter().filter_map(|t| t.as_str().map(|s| trim(s).to_string())).collect()).unwrap_or_default();
    let id = match what {
        "order" => Some(subject_id(ctx, "an order")?),
        "customer" => subject::customer_id_of(tx, &ctx.subject_type, ctx.subject_id).await?,
        _ => Some(subject_id(ctx, "a product")?),
    };
    let Some(id) = id else {
        return Ok(ActResult { output: Some(json!({ "tags": [] })), summary: Some(format!("No {what} to tag")), changed: vec![] });
    };
    let row = match what {
        "order" => tx.q_opt("select tags from \"order\" where id = $1", &[&id]).await?.map(|r| r.get::<_, Option<Vec<String>>>(0).unwrap_or_default()),
        "customer" => tx.q_opt("select tags from customer where id = $1", &[&id]).await?.map(|r| r.get::<_, Vec<String>>(0)),
        _ => tx.q_opt("select tags from product where id = $1", &[&id]).await?.map(|r| r.get::<_, Vec<String>>(0)),
    };
    let Some(current) = row else { return Err(gone(what)) };
    let wanted = render_tags(ctx, &wanted_raw, what == "customer");
    let (next, changed) = plan_tags(&current, &wanted, add, (what == "order").then_some(20));
    if changed.is_empty() {
        let summary = if add { "Tags already there" } else { "Tags were not there" };
        return Ok(ActResult { output: Some(json!({ "tags": [] })), summary: Some(summary.into()), changed: vec![] });
    }
    let mut records = vec![];
    match what {
        "order" => {
            tx.exec("update \"order\" set tags = $2 where id = $1", &[&id, &next]).await?;
            let word = if changed.len() > 1 { "Tags" } else { "Tag" };
            note_on_order(tx, ctx, id, &format!("{word} {} {}", changed.join(", "), if add { "added" } else { "removed" })).await?;
        }
        "customer" => {
            tx.exec("update customer set tags = $2, updated_at = $3 where id = $1", &[&id, &next, &at(ctx.now)]).await?;
            let empty: Vec<String> = vec![];
            let payload = json!({
                "customerId": id.to_string(),
                "tagsAdded": if add { &changed } else { &empty },
                "tagsRemoved": if add { &empty } else { &changed },
                "automation": ctx.cause,
            });
            outbox(tx, ctx.store, "customer.tags_changed", payload).await?;
            if ctx.subject_type != "customer" {
                records.push(("customer".to_string(), id));
            }
        }
        _ => {
            tx.exec("update product set tags = $2, updated_at = $3 where id = $1", &[&id, &next, &at(ctx.now)]).await?;
            outbox(tx, ctx.store, "catalog.products_changed", json!({ "productIds": [id.to_string()] })).await?;
            outbox(tx, ctx.store, "product.updated", json!({ "productId": id.to_string(), "automation": ctx.cause })).await?;
        }
    }
    Ok(ActResult {
        summary: Some(format!("{} tags {}", if add { "Added" } else { "Removed" }, changed.join(", "))),
        output: Some(json!({ "tags": changed })),
        changed: records,
    })
}

async fn add_note(tx: &Transaction<'_>, ctx: &ActCtx<'_>, config: &Json) -> Result<ActResult, ActErr> {
    let order = subject_id(ctx, "an order")?;
    if tx.q_opt("select id from \"order\" where id = $1 for update", &[&order]).await?.is_none() {
        return Err(gone("order"));
    }
    let note = trim(s(config, "note").unwrap_or(""));
    let body = trim(&subject::render(note, ctx.data)).to_string();
    if body.is_empty() {
        return Ok(ActResult { summary: Some("The note was empty".into()), ..Default::default() });
    }
    let name = if ctx.name.is_empty() { String::new() } else { format!(" (automation {})", ctx.name) };
    let text = slice16(&format!("{body}{name}"), 5000);
    tx.exec("insert into order_note (id, store_id, order_id, body, author) values ($1, $2, $3, $4, 'automations')", &[&Uuid::now_v7(), &ctx.store, &order, &text]).await?;
    Ok(ActResult { summary: Some("Added a note".into()), output: Some(json!({ "note": body })), changed: vec![] })
}

/// The action's `configSchema.safeParse(config).success`.
fn config_ok(action: &str, c: &Json) -> bool {
    let Some(o) = c.as_object() else { return false };
    if !action.ends_with("_tags") && action != "order.add_note" {
        return super::records::config_ok(action, o);
    }
    if action == "order.add_note" {
        return o.get("note").and_then(Json::as_str).is_some_and(|n| (1..=2000).contains(&len16(trim(n))));
    }
    o.get("tags").and_then(Json::as_array).is_some_and(|t| (1..=20).contains(&t.len()) && t.iter().all(|x| x.as_str().is_some_and(|s| (1..=40).contains(&len16(trim(s))))))
}

/// `truncateOutput`.
fn truncate_output(o: Option<Json>) -> Option<Json> {
    let o = o?;
    let text = o.to_string();
    if len16(&text) <= 8192 {
        Some(o)
    } else {
        Some(json!({ "truncated": true, "preview": slice16(&text, 8000) }))
    }
}

async fn on_action_error(tx: &Transaction<'_>, run: &Run, node: &Json, action: &str, attempt: i32, err: ActErr, now: i64) -> anyhow::Result<Outcome> {
    let message = slice16(&err.message, 2000);
    let nid = id_of(node, "id").unwrap_or_default();
    let delay = (err.retryable && (attempt as i64) < INTERNAL_ATTEMPTS).then(|| 5_000i64 * 2i64.pow(attempt as u32 - 1));
    let t = at(now);
    if let Some(delay) = delay {
        let retry = at(now + delay);
        write_step(tx, run, &nid, "action", Some(action), &[("status", &"failed"), ("attempt", &attempt), ("error", &message), ("retry_at", &retry), ("finished_at", &t)]).await?;
        tx.exec("update automation_run set status = 'waiting', next_at = $2 where id = $1", &[&run.id, &retry]).await?;
        return Ok(Outcome::Park("waiting".into(), Some(now + delay)));
    }
    let none: Option<chrono::DateTime<chrono::Utc>> = None;
    write_step(tx, run, &nid, "action", Some(action), &[("status", &"failed"), ("attempt", &attempt), ("error", &message), ("retry_at", &none), ("finished_at", &t)]).await?;
    if s(node, "onError") == Some("continue") {
        return move_to(tx, run.id, id_of(node, "next")).await;
    }
    let n: i32 = tx
        .q_one("select count(*)::int from automation_run where workflow_id = $1 and status = 'failed' and finished_at >= $2", &[&run.workflow, &at(now - 3_600_000)])
        .await?
        .get(0);
    if n as i64 + 1 > MAX_FAILURES_PER_HOUR {
        super::switch_off(tx, run.workflow, &format!("Switched off: more than {MAX_FAILURES_PER_HOUR} runs failed in an hour"), now).await?;
    }
    finish(tx, run.id, "failed", now, &[("error", Some(&message))]).await
}

async fn do_action(tx: &Transaction<'_>, run: &Run, node: &Json, data: &Map<String, Json>, now: i64) -> anyhow::Result<Outcome> {
    let nid = id_of(node, "id").unwrap_or_default();
    let existing = step_row(tx, run.id, &nid, iteration(run)).await?;
    if existing.as_ref().is_some_and(|e| e.status == "succeeded") {
        return move_to(tx, run.id, id_of(node, "next")).await;
    }
    let action = trim(s(node, "action").unwrap_or("")).to_string();
    let config = node.get("config").cloned().unwrap_or_else(|| json!({}));
    let name: String = tx.q_opt("select name from automation_workflow where id = $1", &[&run.workflow]).await?.map(|r| r.get(0)).unwrap_or_default();
    let attempt = existing.as_ref().map(|e| e.attempt + if e.status == "failed" { 1 } else { 0 }).unwrap_or(1);
    if !config_ok(&action, &config) {
        return on_action_error(tx, run, node, &action, attempt, ActErr::stop("This step is not filled in correctly"), now).await;
    }
    let (subject_type, subject_id) = loop_item(run).unwrap_or((run.subject_type.clone(), run.subject_id));
    let ctx = ActCtx {
        store: run.store,
        name,
        subject_type,
        subject_id,
        data,
        cause: json!({ "runId": run.id.to_string(), "workflowId": run.workflow.to_string(), "depth": run.depth + 1 }),
        now,
    };
    // A savepoint: a failing action's partial writes roll back, the step-run row stays.
    tx.exec("savepoint automation_action", &[]).await?;
    let result = match action.as_str() {
        "order.add_note" => add_note(tx, &ctx, &config).await,
        "order.hold" => super::records::hold(tx, &ctx, &config).await,
        "order.release" => super::records::release(tx, &ctx).await,
        "collection.add_product" => super::records::collection(tx, &ctx, true, &config).await,
        "collection.remove_product" => super::records::collection(tx, &ctx, false, &config).await,
        a if a.ends_with(".set_metafield") => super::records::set_field(tx, &ctx, a.split('.').next().unwrap_or("order"), &config).await,
        _ => tag_action(tx, &ctx, &action, &config).await,
    };
    let result = match result {
        Ok(r) => {
            tx.exec("release savepoint automation_action", &[]).await?;
            r
        }
        Err(e) => {
            tx.exec("rollback to savepoint automation_action", &[]).await?;
            return on_action_error(tx, run, node, &action, attempt, e, now).await;
        }
    };
    let output = truncate_output(result.output);
    let t = at(now);
    let none_t: Option<chrono::DateTime<chrono::Utc>> = None;
    let none_s: Option<String> = None;
    write_step(
        tx,
        run,
        &nid,
        "action",
        Some(&action),
        &[("status", &"succeeded"), ("attempt", &attempt), ("input", &config), ("output", &output), ("summary", &result.summary), ("error", &none_s), ("retry_at", &none_t), ("finished_at", &t)],
    )
    .await?;
    for (kind, id) in &result.changed {
        // rust-api-ok: the records one action changed (at most one here: the order's customer)
        tx.exec(
            "insert into automation_run_record (run_id, store_id, record_type, record_id, role) values ($1, $2, $3, $4, 'changed') on conflict do nothing",
            &[&run.id, &run.store, kind, id],
        )
        .await?;
    }
    move_to(tx, run.id, id_of(node, "next")).await
}

// ---- one node ----------------------------------------------------------------------------------

async fn step_once(tx: &Transaction<'_>, run_id: Uuid) -> anyhow::Result<Outcome> {
    let now = now_ms();
    let Some(r) = tx
        .q_opt(
            "select id, store_id, workflow_id, version_id, subject_type, subject_id, status, cursor, loop, next_at, depth, metered, trigger_data from automation_run where id = $1 for update skip locked",
            &[&run_id],
        )
        .await?
    else {
        return Ok(Outcome::Done);
    };
    let run = Run {
        id: r.get(0),
        store: r.get(1),
        workflow: r.get(2),
        version: r.get(3),
        subject_type: r.get(4),
        subject_id: r.get(5),
        status: r.get(6),
        cursor: r.get(7),
        looped: r.get::<_, Option<Json>>(8).filter(|l| !l.is_null()),
        next_at: r.get::<_, chrono::DateTime<chrono::Utc>>(9).timestamp_millis(),
        depth: r.get(10),
        metered: r.get(11),
        trigger_data: r.get(12),
    };
    if run.status == "waiting" && run.next_at > now {
        return Ok(Outcome::Park("waiting".into(), Some(run.next_at)));
    }
    if !matches!(run.status.as_str(), "queued" | "running" | "waiting") {
        return Ok(Outcome::Done);
    }
    // Growth's runs check their exits before every node: TS runs them.
    if !run.metered {
        return Ok(Outcome::Delegate);
    }
    let raw: Option<Json> = tx.q_opt("select definition from automation_version where id = $1", &[&run.version]).await?.map(|v| v.get(0));
    let Some(def) = raw.as_ref().and_then(definition::parse) else {
        return finish(tx, run.id, "failed", now, &[("error", Some("The workflow version is unreadable"))]).await;
    };
    let Some(cursor) = run.cursor.clone() else {
        return if run.looped.is_some() { next_pass(tx, &run, &def).await } else { finish(tx, run.id, "completed", now, &[]).await };
    };
    let Some(node) = def.nodes.get(&cursor).cloned() else {
        return finish(tx, run.id, "failed", now, &[("error", Some(&format!("Step {cursor} is missing")))]).await;
    };
    let held = tx.q_opt("select status, origin from automation_workflow where id = $1", &[&run.workflow]).await?;
    if held.is_some_and(|h| h.get::<_, String>(0) == "off" && h.get::<_, String>(1) == "growth") {
        return Ok(Outcome::Park(run.status.clone(), None));
    }
    let kind = s(&node, "kind").unwrap_or("");
    if kind == "action" {
        let action = trim(s(&node, "action").unwrap_or(""));
        if !PORTED.contains(&action) || node.get("needsApproval").and_then(Json::as_bool) == Some(true) {
            return Ok(Outcome::Delegate);
        }
        // The built-in actions it runs exist only with the Automations app installed
        // (`pieceCatalogue`); TS writes the "not available" step otherwise.
        let apps: Option<Json> = tx.q_opt("select apps from store where id = $1", &[&run.store]).await?.and_then(|r| r.get(0));
        if !crate::jobs::apps::parse_installed(apps.as_ref()).iter().any(|a| a == "automations") {
            return Ok(Outcome::Delegate);
        }
        // Extra fields of the richer types (references, rich text, money, groups) stay in TS.
        if let Some(owner) = action.strip_suffix(".set_metafield") {
            let config = node.get("config").cloned().unwrap_or_else(|| json!({}));
            let def = super::records::field_def(tx, owner, &config).await.map_err(|e| anyhow::anyhow!(e.message))?;
            if def.is_some_and(|d| !super::records::PLAIN_FIELD_TYPES.contains(&d.kind.as_str())) {
                return Ok(Outcome::Delegate);
            }
        }
    }
    if run.status != "running" {
        tx.exec("update automation_run set status = 'running' where id = $1", &[&run.id]).await?;
    }
    match kind {
        "wait" => return do_wait(tx, &run, &node, now).await,
        "find" => return do_find(tx, &run, &node, now).await,
        "forEach" => return do_for_each(tx, &run, &node, &def, now).await,
        _ => {}
    }
    let own = match run.subject_id {
        Some(id) => subject::load(tx, run.store, &run.subject_type, Some(id)).await?,
        None => Some(Map::new()),
    };
    let Some(mut data) = own else {
        return finish(tx, run.id, "stopped", now, &[("stop_reason", Some("subject_missing"))]).await;
    };
    data.insert("trigger".into(), run.trigger_data.clone());
    if let Some((t, id)) = loop_item(&run) {
        match subject::load(tx, run.store, &t, id).await? {
            Some(item) => data.extend(item),
            None => return next_pass(tx, &run, &def).await,
        }
    }
    if kind == "condition" {
        return do_condition(tx, &run, &node, &data, now).await;
    }
    do_action(tx, &run, &node, &data, now).await
}

/// `advanceRun`, with the hand-over to TS: (nodes walked, parked status, its due time).
async fn advance(ctx: &Ctx, render: &crate::render::Renderer, store: &str, run: Uuid) -> anyhow::Result<(i64, Option<(String, Option<i64>)>)> {
    let mut nodes = 0;
    while nodes < MAX_NODES_PER_JOB {
        let out = crate::db::with_store(&ctx.pool, store, |tx| step_once(tx, run).boxed()).await?;
        match out {
            Outcome::Done => return Ok((nodes, None)),
            Outcome::Park(status, due) => return Ok((nodes, Some((status, due)))),
            Outcome::Continue => nodes += 1,
            Outcome::Delegate => {
                let (n, parked) = render.automation_step(store, &run.to_string()).await?;
                return Ok((nodes + n, parked));
            }
        }
    }
    Ok((nodes, Some(("running".into(), Some(now_ms())))))
}

/// `enqueueRunStep`: one delayed step job per run and due time.
pub async fn enqueue_step(ctx: &Ctx, store: &str, run: Uuid, next_at: i64, now: i64) {
    let job_id = format!("run-{run}-{next_at}");
    let delay = (next_at - now).max(0);
    let mut opts = vec![("attempts", P::n(0)), ("jobId", P::s(job_id.clone())), ("removeOnComplete", P::Bool(true)), ("removeOnFail", P::n(1000))];
    if delay > 0 {
        opts.push(("delay", P::n(delay as f64)));
    }
    let data = json!({ "storeId": store, "runId": run.to_string() }).to_string();
    let q = Keys::new(&ctx.prefix, super::STEP_QUEUE);
    let mut conn = ctx.redis.clone();
    if let Err(e) = scripts::add_job(&mut conn, &q, "step", &data, Some(&job_id), delay, 0, &P::map(opts)).await {
        eprintln!("[automations] enqueue {run} failed: {e}");
    }
}

/// One step job: `{ storeId, runId }` → `{ nodes, parked }` (the TS worker's return value).
pub async fn run_job(ctx: &Ctx, render: &crate::render::Renderer, data: &Json) -> anyhow::Result<Json> {
    let store = s(data, "storeId").unwrap_or("").to_string();
    let run: Uuid = s(data, "runId").unwrap_or("").parse()?;
    let (nodes, parked) = advance(ctx, render, &store, run).await?;
    if let Some((status, Some(next_at))) = &parked {
        if status == "waiting" || status == "running" {
            enqueue_step(ctx, &store, run, *next_at, now_ms()).await;
        }
    }
    Ok(json!({ "nodes": nodes, "parked": parked.map(|p| p.0).unwrap_or_else(|| "done".into()) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tag_plans() {
        let cur = vec!["VIP".to_string(), "b".to_string()];
        let (next, changed) = plan_tags(&cur, &["vip".into(), "New".into()], true, Some(20));
        assert_eq!((next, changed), (vec!["VIP".into(), "b".into(), "New".into()], vec!["New".to_string()]));
        let (next, changed) = plan_tags(&cur, &["VIP".into()], false, None);
        assert_eq!((next, changed), (vec!["b".to_string()], vec!["VIP".to_string()]));
        let full: Vec<String> = (0..20).map(|i| i.to_string()).collect();
        assert!(plan_tags(&full, &["x".into()], true, Some(20)).1.is_empty());
        assert!(config_ok("order.add_tags", &json!({ "tags": [" a "] })));
        assert!(!config_ok("order.add_tags", &json!({ "tags": [] })));
        assert!(!config_ok("order.add_note", &json!({ "note": "  " })));
    }
}
