//! cart-suggestions: a copy of `createCartSuggestionSweep` (apps/worker/src/cart-suggestions.ts)
//! and `startNewProductRun` (packages/core/src/cart-upsell/suggestion-estimate.ts). For each store
//! that has had AI pick cart suggestions once and still has the Cart drawer app, it starts a run
//! for the products added since: a queued `ai_job` (kind `cartSuggestions`) with one item per
//! product, and a `run` job on `{ai}-bulk-write` that the TS bulk writer picks up. Nothing here
//! calls an AI provider; the env only decides whether AI is on.
//!
//! A run is not started when: the "pick for new products too" switch is off, there is no new
//! product, AI is off in the env, the store turned the bulk writer off, a run is queued or
//! running, or what is left of the month's allowance does not cover it.
pub mod estimate;
pub mod text;

use crate::db::Cached;
use super::apps::parse_installed;
use super::prune::js_now;
use super::Ctx;
use crate::bull::{pack::P, scripts, Keys};
use crate::db::{store_ids, with_store};
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

pub const AI_BULK_QUEUE: &str = "{ai}-bulk-write";
const CART_UPSELL_APP_ID: &str = "cart-upsell";

/// The AI env as `loadAiEnv` reads it (packages/config/src/env.ts), only what the sweep needs.
pub struct AiEnv {
    provider_on: bool,
    unlimited: Vec<String>,
}

impl AiEnv {
    /// Err where `loadAiEnv` throws (a malformed value); TS then fails the store, so does this.
    pub fn read(get: impl Fn(&str) -> Option<String>) -> Result<AiEnv, String> {
        // `optionalOrBlank`: only '' reads as unset.
        let v = |k: &str| get(k).filter(|s| !s.is_empty());
        let provider = v("AI_PROVIDER");
        if let Some(p) = &provider {
            if !matches!(p.as_str(), "gateway" | "openrouter" | "mock" | "off") {
                return Err("Invalid environment: AI_PROVIDER".into());
            }
        }
        for k in ["AI_MODEL", "AI_MODEL_STRONG"] {
            if v(k).is_some_and(|m| text::u16len(&m) < 3) {
                return Err(format!("Invalid environment: {k}"));
            }
        }
        if let Some(s) = v("AI_MAX_STEPS") {
            // `z.coerce.number().int().min(1).max(20)`.
            let t = text::js_trim(&s);
            let n = if t.is_empty() {
                Some(0.0)
            } else if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
                i64::from_str_radix(h, 16).ok().map(|x| x as f64)
            } else {
                t.parse::<f64>().ok().filter(|f| f.is_finite() || !t.chars().any(|c| c.is_ascii_alphabetic()))
            };
            if !n.is_some_and(|n| n.fract() == 0.0 && (1.0..=20.0).contains(&n)) {
                return Err("Invalid environment: AI_MAX_STEPS".into());
            }
        }
        let gateway = v("AI_GATEWAY_API_KEY").is_some();
        let openrouter = v("OPENROUTER_API_KEY").is_some();
        // `aiProvider`.
        let provider_on = match provider.as_deref() {
            Some("off") => false,
            Some("mock") => get("NODE_ENV").as_deref() != Some("production"),
            Some("gateway") => gateway,
            Some("openrouter") => openrouter,
            _ => gateway || openrouter,
        };
        let unlimited = get("AI_UNLIMITED_STORES")
            .unwrap_or_default()
            .split(',')
            .map(|d| text::js_trim(d).to_lowercase())
            .filter(|d| !d.is_empty())
            .collect();
        Ok(AiEnv { provider_on, unlimited })
    }

    /// `isUnlimitedStore(slug)`.
    pub fn unlimited(&self, slug: &str) -> bool {
        self.unlimited.contains(&slug.to_lowercase())
    }
}

fn bool_or_missing(o: &serde_json::Map<String, Json>, k: &str) -> bool {
    o.get(k).is_none_or(Json::is_boolean)
}

fn enum_or_missing(o: &serde_json::Map<String, Json>, k: &str, allowed: &[&str]) -> bool {
    o.get(k).is_none_or(|v| v.as_str().is_some_and(|s| allowed.contains(&s)))
}

/// `parseCartUpsellSettings(..).suggestions`: (leaveOutInBox, pickNew). The whole entry must pass
/// the zod schema (combinesWith, sticky, suggestions; colours can never fail), else every
/// setting is its default (both on).
pub fn suggestion_settings(apps: Option<&Json>) -> (bool, bool) {
    let defaults = (true, true);
    // `parseAppsSettings` failing gives no entry, read as `{}` (defaults).
    let entry = match apps {
        Some(Json::Object(o)) if o.get("settings").is_none_or(Json::is_object) => o.get("settings").and_then(|s| s.get(CART_UPSELL_APP_ID)),
        _ => None,
    };
    let entry = match entry {
        None | Some(Json::Null) => return defaults,
        Some(e) => e,
    };
    // (Only called once `cartUpsellInstalled` passed, so the install list is valid.)
    let Json::Object(e) = entry else { return defaults };
    let obj = |k: &str| -> Option<Option<&serde_json::Map<String, Json>>> {
        match e.get(k) {
            None => Some(None),
            Some(Json::Object(o)) => Some(Some(o)),
            Some(_) => None,
        }
    };
    let (Some(combines), Some(sticky), Some(suggestions)) = (obj("combinesWith"), obj("sticky"), obj("suggestions")) else {
        return defaults;
    };
    if let Some(c) = combines {
        if !["products", "order", "shipping"].iter().all(|k| bool_or_missing(c, k)) {
            return defaults;
        }
    }
    if let Some(s) = sticky {
        let ok = bool_or_missing(s, "enabled")
            && bool_or_missing(s, "showCount")
            && enum_or_missing(s, "icon", &["bag", "basket", "cart"])
            && enum_or_missing(s, "position", &["bottomRight", "bottomLeft"])
            && enum_or_missing(s, "devices", &["all", "desktop", "mobile"])
            && enum_or_missing(s, "pages", &["all", "shopping", "notHome"])
            && s.get("css").is_none_or(|c| c.as_str().is_some_and(|c| text::u16len(c) <= 5_000));
        if !ok {
            return defaults;
        }
    }
    let Some(s) = suggestions else { return defaults };
    if !["leaveOutInBox", "usePastOrders", "pickNew"].iter().all(|k| bool_or_missing(s, k)) {
        return defaults;
    }
    let b = |k: &str| s.get(k).and_then(Json::as_bool).unwrap_or(true);
    (b("leaveOutInBox"), b("pickNew"))
}

/// `startNewProductRun` inside the store's transaction: the new run's (id, total), or None.
async fn start_new_product_run(tx: &deadpool_postgres::Transaction<'_>, store: Uuid, env: &Result<AiEnv, String>) -> anyhow::Result<Option<(Uuid, usize)>> {
    let apps: Option<Json> = tx.q_opt("select apps from store where id = $1", &[&store]).await?.and_then(|r| r.get(0));
    // `cartUpsellInstalled`.
    if !parse_installed(apps.as_ref()).iter().any(|a| a == CART_UPSELL_APP_ID) {
        return Ok(None);
    }
    let (leave_out_in_box, pick_new) = suggestion_settings(apps.as_ref());
    if !pick_new {
        return Ok(None);
    }
    let now = js_now();
    let targets = estimate::new_targets(tx, now).await?;
    if targets.is_empty() {
        return Ok(None);
    }
    // `aiModel(CART_SUGGESTIONS_FEATURE, process.env, 'fast')`: null when AI is off.
    let env = env.as_ref().map_err(|e| anyhow::anyhow!("{e}"))?;
    if !env.provider_on {
        return Ok(None);
    }
    let settings = estimate::ai_settings(tx, store).await?;
    if !settings.bulk_writer {
        return Ok(None);
    }
    let last: Option<String> = tx
        .q_opt("select status from ai_job where kind = 'cartSuggestions' order by created_at desc limit 1", &[])
        .await?
        .map(|r| r.get(0));
    if matches!(last.as_deref(), Some("queued" | "running")) {
        return Ok(None);
    }
    if !estimate::added_fits(tx, store, targets.len(), leave_out_in_box, &settings, env, now).await? {
        return Ok(None);
    }
    // `createSuggestionRun(ctx, { scope: 'new', userId: 'system' })`: the targets again (same list).
    let ids = estimate::new_targets(tx, js_now()).await?;
    if ids.is_empty() {
        anyhow::bail!("There is no product left to pick for.");
    }
    let id = Uuid::now_v7();
    let options = json!({ "scope": "new", "includeApproved": false });
    let row = tx
        .q_opt(
            "insert into ai_job (id, store_id, user_id, kind, options, total) values ($1, $2, 'system', 'cartSuggestions', $3, $4) \
             on conflict do nothing returning id",
            &[&id, &store, &options, &(ids.len() as i32)],
        )
        .await?;
    if row.is_none() {
        anyhow::bail!("AI is already picking. Wait for it or stop it.");
    }
    // One insert for every item (ids made in item order, positions 0..n).
    let item_ids: Vec<Uuid> = ids.iter().map(|_| Uuid::now_v7()).collect();
    let positions: Vec<i32> = (0..ids.len() as i32).collect();
    tx.exec(
        "insert into ai_job_item (id, store_id, job_id, product_id, position) \
         select u.id, $1, $2, u.product_id, u.position from unnest($3::uuid[], $4::uuid[], $5::int[]) as u(id, product_id, position)",
        &[&store, &id, &item_ids, &ids, &positions],
    )
    .await?;
    Ok(Some((id, ids.len())))
}

/// `cancelAiJob(ctx, id, 'cartSuggestions')`.
async fn cancel_run(ctx: &Ctx, store: &str, id: Uuid) -> anyhow::Result<()> {
    with_store(&ctx.pool, store, move |tx| {
        async move {
            let now = js_now();
            let done = tx
                .q_opt(
                    "update ai_job set status = 'cancelled', finished_at = $2, updated_at = $2 \
                     where id = $1 and kind = 'cartSuggestions' and status in ('queued', 'running') returning id",
                    &[&id, &now],
                )
                .await?;
            if done.is_some() {
                tx.exec("update ai_job_item set status = 'skipped', updated_at = $2 where job_id = $1 and status = 'pending'", &[&id, &now])
                    .await?;
            }
            Ok(())
        }
        .boxed()
    })
    .await
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let q = Keys::new(&ctx.prefix, AI_BULK_QUEUE);
    // The TS queue writes its meta when the worker starts.
    scripts::set_queue_meta(&mut ctx.redis.clone(), &q).await?;
    let stores = store_ids(&ctx.pool, "select stores_with_cart_suggestions() as id", &[]).await?;
    let env = std::sync::Arc::new(AiEnv::read(|k| std::env::var(k).ok()));
    let mut started = 0;
    for store in &stores {
        let sid: Uuid = store.parse()?;
        let env2 = env.clone();
        let job = with_store(&ctx.pool, store, move |tx| async move { start_new_product_run(tx, sid, &env2).await }.boxed()).await;
        let (id, _) = match job {
            Ok(Some(j)) => j,
            Ok(None) => continue,
            Err(e) => {
                eprintln!("cart suggestions sweep failed {store}: {e:#}");
                continue;
            }
        };
        let job_id = format!("ai-bulk-{id}");
        let opts = P::map(vec![("attempts", P::n(2)), ("jobId", P::s(job_id.clone())), ("removeOnComplete", P::Bool(true))]);
        let data = json!({ "storeId": store, "jobId": id.to_string() }).to_string();
        let mut conn = ctx.redis.clone();
        if let Err(e) = scripts::add_job(&mut conn, &q, "run", &data, Some(&job_id), 0, 0, &opts).await {
            // Never leave a run "waiting to start" that no worker will pick up.
            if let Err(c) = cancel_run(ctx, store, id).await {
                eprintln!("cart suggestions sweep failed {store}: {c:#}");
            }
            eprintln!("cart suggestions sweep failed {store}: {e}");
            continue;
        }
        started += 1;
    }
    Ok(json!({ "stores": stores.len(), "started": started }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_need_the_whole_entry_valid() {
        let apps = |entry: Json| json!({ "installed": ["cart-upsell"], "settings": { "cart-upsell": entry } });
        assert_eq!(suggestion_settings(Some(&apps(json!({})))), (true, true));
        assert_eq!(suggestion_settings(Some(&apps(json!({ "suggestions": { "pickNew": false, "leaveOutInBox": false } })))), (false, false));
        // A bad sticky button setting makes the whole entry the defaults.
        assert_eq!(suggestion_settings(Some(&apps(json!({ "sticky": { "icon": "star" }, "suggestions": { "pickNew": false } })))), (true, true));
        assert_eq!(suggestion_settings(Some(&apps(json!({ "suggestions": { "pickNew": null } })))), (true, true));
        assert_eq!(suggestion_settings(Some(&apps(json!({ "colours": 5, "suggestions": { "pickNew": false } })))), (true, false));
        assert_eq!(suggestion_settings(None), (true, true));
    }

    #[test]
    fn ai_env_switch() {
        let env = |pairs: &[(&str, &str)]| {
            let m: std::collections::HashMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
            AiEnv::read(move |k| m.get(k).cloned())
        };
        assert!(!env(&[]).unwrap().provider_on);
        assert!(env(&[("AI_GATEWAY_API_KEY", "k")]).unwrap().provider_on);
        assert!(!env(&[("AI_GATEWAY_API_KEY", "k"), ("AI_PROVIDER", "off")]).unwrap().provider_on);
        assert!(env(&[("AI_PROVIDER", "mock")]).unwrap().provider_on);
        assert!(!env(&[("AI_PROVIDER", "mock"), ("NODE_ENV", "production")]).unwrap().provider_on);
        assert!(!env(&[("AI_PROVIDER", "openrouter"), ("AI_GATEWAY_API_KEY", "k")]).unwrap().provider_on);
        assert!(env(&[("AI_PROVIDER", "nope")]).is_err());
        assert!(env(&[("AI_MODEL", "ab")]).is_err());
        assert!(env(&[("AI_MAX_STEPS", "21")]).is_err());
        assert!(env(&[("AI_MAX_STEPS", " 6 ")]).is_ok());
        assert!(env(&[("AI_PROVIDER", "")]).is_ok());
        assert!(env(&[("AI_UNLIMITED_STORES", " Waimers, x ")]).unwrap().unlimited("WAIMERS"));
    }
}

/// `worker-rs cart-facts <store>`: the estimate's facts for one store (parity harness).
pub async fn facts(ctx: &Ctx, store: &str) -> anyhow::Result<Json> {
    let sid: Uuid = store.parse()?;
    with_store(&ctx.pool, store, move |tx| {
        async move {
            let apps: Option<Json> = tx.q_opt("select apps from store where id = $1", &[&sid]).await?.and_then(|r| r.get(0));
            let leave = if parse_installed(apps.as_ref()).is_empty() { true } else { suggestion_settings(apps.as_ref()).0 };
            estimate::facts(tx, leave).await
        }
        .boxed()
    })
    .await
}
