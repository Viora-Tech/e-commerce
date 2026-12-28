//! `{push}-mobile`: the merchant app's new-order push, `deliverMobilePushJob`
//! (packages/core/src/push/mobile-deliver.ts) with `mobilePushDevicesFor` / `dropMobilePushTokens`
//! (mobile-devices.ts), all in Rust. The order (`order.placed` rows only, never a test order), the
//! store's active members who may read orders, their signed-in phones that want it (Order alerts
//! on, at or above "Only orders above"), one Expo message per token in batches of 100, tokens Expo
//! calls `DeviceNotRegistered` dropped. Throws only when nothing went and something failed.
//!
//! `EXPO_PUSH_URL` overrides Expo's address (tests: the parity fake server); `EXPO_ACCESS_TOKEN`
//! is sent as the bearer when set (TS passes no token today, so the default is none).

use super::s;
use crate::db::{with_store, Cached};
use crate::jobs::member_alerts::member_access;
use crate::jobs::Ctx;
use crate::order_notify::format_inr;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

pub const EXPO_PUSH_URL: &str = "https://exp.host/--/api/v2/push/send";
const EXPO_BATCH: usize = 100;
const ORDER_SOUND: &str = "order_coin.wav";
const TTL_SECONDS: i64 = 6 * 60 * 60;

/// "Asha" from "Asha Rao"; None when there is no usable name (JS `trim().split(/\s+/)[0]`).
fn first_name(name: Option<&str>) -> Option<String> {
    let t = crate::jobs::affiliates::js_trim(name?);
    let first = t.split(|c: char| crate::jobs::cart_suggestions::text::is_js_ws(c)).next().unwrap_or("");
    if first.is_empty() { None } else { Some(first.to_string()) }
}

struct Plan {
    members: usize,
    title: String,
    body: String,
    data: (String, String, Option<String>),
    users: Vec<String>,
    total: i64,
}

async fn plan_for(ctx: &Ctx, store: &str, outbox: Uuid) -> anyhow::Result<Option<Plan>> {
    let sid: Uuid = store.parse()?;
    with_store(&ctx.pool, store, move |tx| {
        async move {
            let Some(row) = tx.q_opt("select type, payload from outbox_event where id = $1", &[&outbox]).await? else { return Ok(None) };
            let kind: String = row.get(0);
            if kind != "order.placed" {
                return Ok(None);
            }
            let payload: Option<Json> = row.get(1);
            let Some(order_id) = payload.as_ref().and_then(|p| p.get("orderId")).and_then(Json::as_str).filter(|s| !s.is_empty()).map(String::from) else { return Ok(None) };
            let Ok(order) = order_id.parse::<Uuid>() else { return Ok(None) };
            let Some(o) = tx
                .q_opt(
                    "select o.number, o.total_paise::bigint, o.is_test, a.name, c.name from \"order\" o left join address a on a.id = o.shipping_address_id left join customer c on c.id = o.customer_id where o.id = $1",
                    &[&order],
                )
                .await?
            else {
                return Ok(None);
            };
            let (number, total, is_test): (i32, i64, bool) = (o.get(0), o.get(1), o.get(2));
            if is_test {
                return Ok(None);
            }
            let org: Option<String> = tx.q_opt("select organization_id from store where id = $1", &[&sid]).await?.and_then(|r| r.get(0));
            let members = tx.q("select user_id from store_member where store_id = $1 and status = 'active'", &[&sid]).await?;
            let mut users = Vec::new();
            for m in members {
                let user: String = m.get(0);
                if let Some((owner, perms)) = member_access(tx, sid, &user).await? {
                    if owner || perms.iter().any(|p| p == "orders.read") {
                        users.push(user);
                    }
                }
            }
            let name = first_name(o.get::<_, Option<String>>(3).as_deref()).or_else(|| first_name(o.get::<_, Option<String>>(4).as_deref()));
            let money = format_inr(total);
            let body = match name {
                Some(n) => format!("{money} \u{b7} {n}"),
                None => money,
            };
            Ok(Some(Plan { members: users.len(), title: format!("New order #{number}"), body, data: (order_id, sid.to_string(), org), users, total }))
        }
        .boxed()
    })
    .await
}

/// `mobilePushDevicesFor`: (token, soundOn) of live sessions that want this order.
async fn devices(ctx: &Ctx, users: &[String], total: i64) -> anyhow::Result<Vec<(String, bool)>> {
    if users.is_empty() {
        return Ok(vec![]);
    }
    let client = ctx.pool.get().await?;
    let now = crate::jobs::prune::js_now();
    // rust-api-ok: platform-level tables (no store_id, no RLS), as `mobilePushDevicesFor` reads them
    let rows = client
        .q(
            "select p.expo_push_token, p.sound_on from mobile_push p join mobile_session s on s.id = p.session_id \
             where s.user_id = any($1) and s.revoked_at is null and s.expires_at > $2 and p.expo_push_token is not null \
             and p.alerts_on = true and (p.min_total_paise is null or p.min_total_paise <= $3::bigint)",
            &[&users, &now, &total],
        )
        .await?;
    Ok(rows.iter().map(|r| (r.get(0), r.get(1))).collect())
}

pub async fn run(ctx: &Ctx, data: &Json) -> anyhow::Result<Json> {
    let store = s(data, "storeId");
    let outbox: Uuid = s(data, "outboxId").parse()?;
    let plan = plan_for(ctx, store, outbox).await?;
    let (mut sent, mut failed, mut gone_n) = (0, 0, 0);
    let members = plan.as_ref().map(|p| p.members).unwrap_or(0);
    let Some(plan) = plan else { return Ok(json!({ "members": members, "sent": 0, "failed": 0, "gone": 0 })) };
    let devs = devices(ctx, &plan.users, plan.total).await?;
    let mut seen = std::collections::HashSet::new();
    let mut messages = Vec::new();
    for (token, sound) in devs {
        if !seen.insert(token.clone()) {
            continue;
        }
        let mut m = serde_json::Map::new();
        m.insert("to".into(), json!(token));
        m.insert("title".into(), json!(plan.title));
        m.insert("body".into(), json!(plan.body));
        m.insert("data".into(), json!({ "type": "new_order", "orderId": plan.data.0, "storeId": plan.data.1, "organizationId": plan.data.2, "sound": sound }));
        if sound {
            m.insert("sound".into(), json!(ORDER_SOUND));
        }
        m.insert("channelId".into(), json!(if sound { "orders" } else { "orders-silent" }));
        m.insert("priority".into(), json!("high"));
        m.insert("ttl".into(), json!(TTL_SECONDS));
        messages.push(Json::Object(m));
    }
    let url = std::env::var("EXPO_PUSH_URL").ok().filter(|u| !u.is_empty()).unwrap_or_else(|| EXPO_PUSH_URL.into());
    let token = std::env::var("EXPO_ACCESS_TOKEN").ok().filter(|t| !t.is_empty());
    let mut gone: Vec<String> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    for batch in messages.chunks(EXPO_BATCH) {
        let mut req = ctx
            .http
            .post(&url)
            .header("accept", "application/json")
            .header("content-type", "application/json")
            .timeout(std::time::Duration::from_secs(15))
            .body(Json::Array(batch.to_vec()).to_string());
        if let Some(t) = &token {
            req = req.header("authorization", format!("Bearer {t}"));
        }
        let tickets = match req.send().await {
            Err(e) => Err(e.to_string()),
            Ok(res) => {
                let status = res.status().as_u16();
                let parsed: Option<Json> = res.json().await.ok();
                match parsed.as_ref().and_then(|j| j.get("data")).and_then(Json::as_array) {
                    Some(d) if (200..300).contains(&status) => Ok(d.clone()),
                    _ => Err(format!("expo {status}")),
                }
            }
        };
        let tickets = match tickets {
            Ok(t) => t,
            Err(e) => {
                failed += batch.len();
                errors.push(e);
                continue;
            }
        };
        for (k, m) in batch.iter().enumerate() {
            let t = tickets.get(k);
            let status = t.and_then(|t| t.get("status")).and_then(Json::as_str);
            let detail = t.and_then(|t| t.pointer("/details/error")).and_then(Json::as_str);
            if status == Some("ok") {
                sent += 1;
            } else if status == Some("error") && detail == Some("DeviceNotRegistered") {
                gone_n += 1;
                gone.push(m.get("to").and_then(Json::as_str).unwrap_or("").to_string());
            } else {
                failed += 1;
                errors.push(if status == Some("error") {
                    detail.or_else(|| t.and_then(|t| t.get("message")).and_then(Json::as_str)).unwrap_or("error").to_string()
                } else {
                    "no ticket".into()
                });
            }
        }
    }
    if !gone.is_empty() {
        let client = ctx.pool.get().await?;
        let now = crate::jobs::prune::js_now();
        // rust-api-ok: platform-level table, as `dropMobilePushTokens`
        client.exec("update mobile_push set expo_push_token = null, updated_at = $2 where expo_push_token = any($1)", &[&gone, &now]).await?;
    }
    if failed > 0 {
        eprintln!("mobile push failed store={store} errors={errors:?}");
    }
    if sent == 0 && failed > 0 {
        anyhow::bail!("mobile push failed: {}", errors.first().cloned().unwrap_or_default());
    }
    Ok(json!({ "members": plan.members, "sent": sent, "failed": failed, "gone": gone_n }))
}
