//! marketing-tick: a copy of `createMarketingWorker().tick` (apps/worker/src/marketing.ts), every
//! 30 s. For each store with marketing work (`stores_with_marketing_work()`), each step in its own
//! transaction, as TS does:
//!
//! 1. `startDueCampaigns`: scheduled campaigns that are due get their audience written as queued
//!    messages (one per address, `segments::audience`) and turn `sending` (or `sent` when nobody
//!    matched); every `sending` campaign gets one `batch` job on `{marketing}-send` (job id
//!    `campaign-<id>`), which the send worker (send.rs, `marketing-send`) sends.
//! 2. `enrolDue` (enrol.rs): the old automations' sweep triggers.
//! 3. `processDueRuns` (runs.rs): the old automations' due runs walked on and their emails and
//!    WhatsApp messages sent, for a store still on the old automations with a run due; the render
//!    step builds the messages, Rust checks consent, makes personal codes, writes rows and sends.
//!
//! A store that fails is logged and skipped. Result: `{ stores, queued, enrolled, steps }`.

pub mod enrol;
pub mod runs;
pub mod segments;
pub mod send;

use super::member_alerts::{at, now_ms};
use super::Ctx;
use crate::bull::{pack::P, scripts, Keys};
use crate::db::{store_ids, with_store, Cached};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

pub const SEND_QUEUE: &str = "{marketing}-send";

/// `startDueCampaigns(tx, storeId, secret, now)`: the ids of every campaign now sending.
pub async fn start_due_campaigns(tx: &Transaction<'_>, store: Uuid, now: i64, keyring: &[String]) -> anyhow::Result<Vec<Uuid>> {
    let at_now = at(now);
    let due = tx
        .q("select id, kind, segment_id from marketing_campaign where status = 'scheduled' and scheduled_at <= $1 for update skip locked", &[&at_now])
        .await?;
    for c in &due {
        let (id, kind, segment): (Uuid, String, Option<Uuid>) = (c.get(0), c.get(1), c.get(2));
        // rust-api-ok: one audience per due campaign (a handful at a time)
        let members = segments::audience(tx, &kind, segment, now, keyring).await?;
        if !members.is_empty() {
            let ids: Vec<Uuid> = members.iter().map(|_| Uuid::now_v7()).collect();
            let customers: Vec<Uuid> = members.iter().map(|m| m.customer).collect();
            let tos: Vec<String> = members.iter().map(|m| m.to.clone()).collect();
            // rust-api-ok: the campaign's whole audience in one insert
            tx.exec(
                "insert into marketing_message (id, store_id, campaign_id, customer_id, channel, \"to\") \
                 select m.id, $2, $3, m.customer_id, $4, m.to_ from unnest($1::uuid[], $5::uuid[], $6::text[]) as m(id, customer_id, to_) \
                 on conflict do nothing",
                &[&ids, &store, &id, &kind, &customers, &tos],
            )
            .await?;
        }
        let empty = members.is_empty();
        let finished = if empty { Some(at_now) } else { None };
        // rust-api-ok: one update per due campaign
        tx.exec(
            "update marketing_campaign set status = $1, started_at = $2, finished_at = $3, audience_count = $4, updated_at = $2 where id = $5",
            &[&(if empty { "sent" } else { "sending" }), &at_now, &finished, &(members.len() as i32), &id],
        )
        .await?;
    }
    let rows = tx.q("select id from marketing_campaign where status = 'sending'", &[]).await?;
    Ok(rows.iter().map(|r| r.get(0)).collect())
}

/// `sendQueue.add('batch', { storeId, campaignId }, { jobId: 'campaign-<id>', removeOnComplete, removeOnFail })`.
async fn queue_batch(ctx: &Ctx, store: &str, campaign: Uuid) -> anyhow::Result<()> {
    let q = Keys::new(&ctx.prefix, SEND_QUEUE);
    let job_id = format!("campaign-{campaign}");
    // A Node `Queue` with no default job options stores `attempts: 0` with the job's own options.
    let opts = P::map(vec![("removeOnFail", P::Bool(true)), ("removeOnComplete", P::Bool(true)), ("attempts", P::n(0)), ("jobId", P::s(job_id.clone()))]);
    let body = json!({ "storeId": store, "campaignId": campaign.to_string() }).to_string();
    scripts::add_job(&mut ctx.redis.clone(), &q, "batch", &body, Some(&job_id), 0, 0, &opts).await?;
    Ok(())
}

/// Whether `processDueRuns` has anything to do: the store is on the old automations and a run of
/// an active automation is due.
async fn legacy_runs_due(tx: &Transaction<'_>, store: Uuid, now: i64) -> anyhow::Result<bool> {
    if !enrol::legacy_owns(tx, store).await? {
        return Ok(false);
    }
    let row = tx
        .q_opt(
            "select 1 from marketing_automation_run r join marketing_automation a on a.id = r.automation_id \
             where r.status = 'active' and a.status = 'active' and r.next_at <= $1 limit 1",
            &[&at(now)],
        )
        .await?;
    Ok(row.is_some())
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    // The TS worker's send queue writes its meta when it is made.
    scripts::set_queue_meta(&mut ctx.redis.clone(), &Keys::new(&ctx.prefix, SEND_QUEUE)).await?;
    let stores = store_ids(&ctx.pool, "select stores_with_marketing_work() as id", &[]).await?;
    let keyring = crate::secrets::keyring_from_env();
    let render = std::sync::Arc::new(crate::render::Renderer::default());
    let fallback = std::env::var("STOREFRONT_URL").unwrap_or_default();
    let (mut queued, mut enrolled, mut steps) = (0i64, 0i64, 0i64);
    for store in &stores {
        let out: anyhow::Result<()> = async {
            let sid: Uuid = store.parse()?;
            let now = now_ms();
            let kr = keyring.clone();
            let sending = with_store(&ctx.pool, store, move |tx| async move { start_due_campaigns(tx, sid, now, &kr).await }.boxed()).await?;
            for campaign in sending {
                queue_batch(ctx, store, campaign).await?;
                queued += 1;
            }
            let kr = keyring.clone();
            enrolled += with_store(&ctx.pool, store, move |tx| async move { enrol::enrol_due(tx, sid, now, &kr).await }.boxed()).await?;
            if with_store(&ctx.pool, store, move |tx| legacy_runs_due(tx, sid, now).boxed()).await? {
                let (kr, r, http, fb) = (keyring.clone(), render.clone(), ctx.http.clone(), fallback.clone());
                steps += with_store(&ctx.pool, store, move |tx| async move { runs::process_due_runs(tx, &r, &http, sid, &fb, now, &kr).await.map(|o| o.0) }.boxed()).await?;
            }
            Ok(())
        }
        .await;
        if let Err(e) = out {
            eprintln!("marketing tick failed {store}: {e:#}");
        }
    }
    Ok(json!({ "stores": stores.len(), "queued": queued, "enrolled": enrolled, "steps": steps }))
}
