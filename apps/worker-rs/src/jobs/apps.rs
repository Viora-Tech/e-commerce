//! Sweeps that find stores with app work due and queue one app job each on `{apps}-jobs` (the TS
//! app jobs worker runs them unchanged):
//!
//! - search-console-sweep: a copy of `createSearchConsoleSweep` (apps/worker/src/search-console.ts).
//!   No Google call happens here; the queued `sync` job (still TS) is what reads Google.
//! - social-due-posts: a copy of `createSocialDueSweep().run` (apps/worker/src/social.ts) with
//!   `claimDueTargets`, `failLongHeldTargets` and `rollUpPosts` (packages/plugin-social). No Meta
//!   call happens here; the queued `publish` jobs (still TS) post to Meta.
//!
//! Also the shared helpers: `installed_apps` (`installedApps` / `parseAppsSettings`) and
//! `add_app_job` (`enqueueAppJob`).

use crate::db::Cached;
use super::prune::js_now;
use super::Ctx;
use crate::bull::{pack::P, scripts, Keys};
use crate::db::{store_ids, with_store};
use chrono::{DateTime, Duration, Utc};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

pub const APP_JOBS_QUEUE: &str = "{apps}-jobs";
pub const SEARCH_CONSOLE_APP_ID: &str = "google-search-console";
pub const SEARCH_CONSOLE_SYNC_JOB: &str = "sync";
pub const SOCIAL_ID: &str = "social";
const CLAIM_BATCH: i64 = 20;
const STUCK_AFTER_MS: i64 = 15 * 60_000;
const TOKEN_INVALID_MESSAGE: &str = "Facebook access ended. Connect the account again.";

/// `parseAppsSettings(raw).installed`: zod `{ installed: string(min 1)[] = [], settings?: record }`;
/// anything that does not parse is the default (nothing installed).
pub fn parse_installed(raw: Option<&Json>) -> Vec<String> {
    let Some(Json::Object(o)) = raw else { return vec![] };
    if let Some(s) = o.get("settings") {
        if !s.is_object() {
            return vec![];
        }
    }
    match o.get("installed") {
        None => vec![],
        Some(Json::Array(a)) => {
            let mut out = Vec::with_capacity(a.len());
            for v in a {
                match v.as_str() {
                    Some(s) if !s.is_empty() => out.push(s.to_string()),
                    _ => return vec![],
                }
            }
            out
        }
        Some(_) => vec![],
    }
}

/// `installedApps(db, storeId)`: the store's installed app ids, in its own transaction.
pub async fn installed_apps(ctx: &Ctx, store: &str) -> anyhow::Result<Vec<String>> {
    let sid: Uuid = store.parse()?;
    with_store(&ctx.pool, store, move |tx| {
        async move {
            let row = tx.q_opt("select apps from store where id = $1", &[&sid]).await?;
            let apps: Option<Json> = row.and_then(|r| r.get(0));
            Ok(parse_installed(apps.as_ref()))
        }
        .boxed()
    })
    .await
}

/// `enqueueAppJob(queue, { storeId, pluginId, name, data }, dedupeKey)`: job `<plugin>:<name>`,
/// id `<store>:<plugin>:<dedupe with ':' as '-'>`, 3 attempts, exponential 5 s backoff, removed on
/// complete. A job with that id already waiting makes this a no-op (BullMQ's own rule).
pub async fn add_app_job(ctx: &Ctx, store: &str, plugin: &str, name: &str, data: Json, dedupe: Option<&str>) -> anyhow::Result<()> {
    let q = Keys::new(&ctx.prefix, APP_JOBS_QUEUE);
    let job_id = dedupe.map(|d| format!("{store}:{plugin}:{}", d.replace(':', "-")));
    let mut opts = vec![("attempts", P::n(3))];
    if let Some(id) = &job_id {
        opts.push(("jobId", P::s(id.clone())));
    }
    opts.push(("backoff", P::map(vec![("type", P::s("exponential")), ("delay", P::n(5_000))])));
    opts.push(("removeOnComplete", P::Bool(true)));
    let body = json!({ "storeId": store, "pluginId": plugin, "name": name, "data": data }).to_string();
    let mut conn = ctx.redis.clone();
    scripts::add_job(&mut conn, &q, &format!("{plugin}:{name}"), &body, job_id.as_deref(), 0, 0, &P::map(opts)).await?;
    Ok(())
}

/// A Node `Queue` writes its meta hash when created (the sweep's app job queue, at worker start).
pub async fn app_queue_meta(ctx: &Ctx) -> anyhow::Result<()> {
    scripts::set_queue_meta(&mut ctx.redis.clone(), &Keys::new(&ctx.prefix, APP_JOBS_QUEUE)).await?;
    Ok(())
}

pub async fn search_console(ctx: &Ctx) -> anyhow::Result<Json> {
    app_queue_meta(ctx).await?;
    let stores = store_ids(&ctx.pool, "select stores_with_search_console_due() as id", &[]).await?;
    let mut queued = 0;
    for store in &stores {
        match add_app_job(ctx, store, SEARCH_CONSOLE_APP_ID, SEARCH_CONSOLE_SYNC_JOB, json!({}), Some(SEARCH_CONSOLE_SYNC_JOB)).await {
            Ok(()) => queued += 1,
            Err(e) => eprintln!("search console sync not queued {store}: {e:#}"),
        }
    }
    if queued > 0 {
        eprintln!("search console syncs queued {queued}");
    }
    Ok(json!({ "stores": stores.len(), "queued": queued }))
}

/// `postStatusFrom` (packages/plugin-social/src/rollup.ts).
pub fn post_status_from(targets: &[String], current: &str) -> String {
    let live: Vec<&str> = targets.iter().map(String::as_str).filter(|t| *t != "cancelled").collect();
    if live.is_empty() {
        return if targets.is_empty() { current.to_string() } else { "cancelled".to_string() };
    }
    if live.iter().any(|t| matches!(*t, "scheduled" | "publishing" | "ready_manual")) {
        let started = live.iter().any(|t| *t != "scheduled") || current == "publishing";
        if !started && (current == "draft" || current == "needs_approval") {
            return current.to_string();
        }
        return if started { "publishing" } else { "scheduled" }.to_string();
    }
    let published = live.iter().filter(|t| **t == "published").count();
    let failed = live.iter().filter(|t| **t == "failed").count();
    if published == live.len() {
        return "published".into();
    }
    if published > 0 {
        return "partly_failed".into();
    }
    if failed > 0 { "failed" } else { "cancelled" }.to_string()
}

/// `rollUpPosts`: each post (first-seen order) takes the status its targets add up to.
async fn roll_up_posts(tx: &Transaction<'_>, post_ids: &[Uuid]) -> anyhow::Result<()> {
    let mut seen: Vec<Uuid> = Vec::new();
    for id in post_ids {
        if !seen.contains(id) {
            seen.push(*id);
        }
    }
    for post_id in seen {
        // rust-api-ok: a post's status is rolled up and written per post; few posts per tick
        let Some(post) = tx.q_opt("select status from social_post where id = $1", &[&post_id]).await? else { continue };
        let current: String = post.get(0);
        let targets: Vec<String> = tx
            .q("select status from social_post_target where post_id = $1", &[&post_id])
            .await?
            .iter()
            .map(|r| r.get(0))
            .collect();
        let next = post_status_from(&targets, &current);
        if next != current {
            tx.exec("update social_post set status = $1, updated_at = $2 where id = $3", &[&next, &js_now(), &post_id]).await?;
        }
    }
    Ok(())
}

/// `failLongHeldTargets`: targets held for a lost account over 7 days fail.
async fn fail_long_held(tx: &Transaction<'_>, now: DateTime<Utc>) -> anyhow::Result<u64> {
    let cutoff = now - Duration::milliseconds(7 * 24 * 60 * 60_000);
    let rows = tx
        .q(
            "update social_post_target set status = 'failed', error_code = 'token_invalid', error_message = $1, updated_at = $2 \
             where status = 'scheduled' and due_at is null and error_code = 'token_invalid' and updated_at < $3 returning post_id",
            &[&TOKEN_INVALID_MESSAGE, &now, &cutoff],
        )
        .await?;
    let posts: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    roll_up_posts(tx, &posts).await?;
    Ok(rows.len() as u64)
}

/// `claimDueTargets`: claim due (and stuck) targets, SKIP LOCKED, and mark their posts publishing.
async fn claim_due_targets(tx: &Transaction<'_>, now: DateTime<Utc>) -> anyhow::Result<Vec<Uuid>> {
    fail_long_held(tx, now).await?;
    let stuck = now - Duration::milliseconds(STUCK_AFTER_MS);
    let rows = tx
        .q(
            "update social_post_target t set status = 'publishing', updated_at = $1 \
             where t.id in ( \
               select id from social_post_target \
               where (status = 'scheduled' and due_at is not null and due_at <= $1) \
                  or (status = 'publishing' and updated_at < $2) \
               order by due_at nulls last \
               limit $3 \
               for update skip locked \
             ) returning t.id",
            &[&now, &stuck, &CLAIM_BATCH],
        )
        .await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    if !ids.is_empty() {
        tx.exec(
            "update social_post set status = 'publishing', updated_at = $1 \
             where status = 'scheduled' and id in (select post_id from social_post_target where id = any($2))",
            &[&now, &ids],
        )
        .await?;
    }
    Ok(ids)
}

pub async fn social_due(ctx: &Ctx) -> anyhow::Result<Json> {
    app_queue_meta(ctx).await?;
    let stores = store_ids(&ctx.pool, "select stores_with_due_social_posts() as id", &[]).await?;
    let mut queued = 0;
    for store in &stores {
        let out: anyhow::Result<()> = async {
            if !installed_apps(ctx, store).await?.iter().any(|a| a == SOCIAL_ID) {
                return Ok(());
            }
            let now = js_now();
            let ids = with_store(&ctx.pool, store, move |tx| claim_due_targets(tx, now).boxed()).await?;
            for id in ids {
                let id = id.to_string();
                add_app_job(ctx, store, SOCIAL_ID, "publish", json!({ "targetId": id }), Some(&format!("target:{id}"))).await?;
                queued += 1;
            }
            Ok(())
        }
        .await;
        if let Err(e) = out {
            eprintln!("social posts not queued {store}: {e:#}");
        }
    }
    if queued > 0 {
        eprintln!("social posts queued {queued}");
    }
    Ok(json!({ "stores": stores.len(), "queued": queued }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installed_parses_like_zod() {
        assert_eq!(parse_installed(Some(&json!({ "installed": ["social", "x"] }))), vec!["social", "x"]);
        assert!(parse_installed(Some(&json!({ "installed": ["social", ""] }))).is_empty());
        assert!(parse_installed(Some(&json!({ "installed": ["a"], "settings": 3 }))).is_empty());
        assert!(parse_installed(None).is_empty());
        assert!(parse_installed(Some(&json!({}))).is_empty());
    }

    #[test]
    fn post_rollup() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(post_status_from(&s(&["failed", "published"]), "publishing"), "partly_failed");
        assert_eq!(post_status_from(&s(&["failed"]), "scheduled"), "failed");
        assert_eq!(post_status_from(&s(&["scheduled"]), "draft"), "draft");
        assert_eq!(post_status_from(&s(&["publishing", "scheduled"]), "scheduled"), "publishing");
        assert_eq!(post_status_from(&s(&["cancelled"]), "scheduled"), "cancelled");
        assert_eq!(post_status_from(&s(&[]), "draft"), "draft");
    }
}

/// `appSettingsOf(parseAppsSettings(raw), id) ?? {}`: one app's stored settings entry, `{}` when
/// store.apps does not parse, the entry is missing, or it is null.
pub fn app_entry(apps: Option<&Json>, id: &str) -> Json {
    let ok = match apps {
        Some(Json::Object(o)) => {
            o.get("settings").is_none_or(Json::is_object)
                && o.get("installed").is_none_or(|i| i.as_array().is_some_and(|a| a.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty()))))
        }
        _ => false,
    };
    let raw = if ok { apps.and_then(|a| a.get("settings")).and_then(|s| s.get(id)).cloned() } else { None };
    match raw {
        None | Some(Json::Null) => json!({}),
        Some(v) => v,
    }
}
