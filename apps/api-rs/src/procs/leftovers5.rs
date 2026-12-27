//! Leftovers round 5 (unswept): removing apps, and the billing calls that never reach a gateway.
//! - `apps.uninstall`, `apps.uninstallMany` (routers/apps.ts: `requirePlugin`,
//!   `refuseBlockedUninstall` = `appUninstallBlocker`, then `uninstallStoreApp`): the locked `apps`
//!   record (`lockStoreApps`, `uninstallApp`), the four settings records parsed and written back
//!   with the app's providers taken out of `enabled` (`withoutProviders`: payments, shipping and its
//!   `inactive`, notifications, storage), `removeAppInstall`, the Cart drawer's
//!   `unpublishCartDrawer`, Quantity breaks' `pauseAllDeals`, and `pauseWorkflowsForRemovedApp`
//!   (`pluginIdOfPiece` on the live and draft definitions).
//! - `apps.disconnect` (`disconnectStoreApp`): `installApp` plus `withoutProviders`.
//! - `billing.autopay` (`autopayConfig`, `loadAutopay`), `billing.apps` (`storeAppAccess`,
//!   `listAppBills`), `billing.startAutopay` / `billing.cancelAutopay` only where TS never calls
//!   Razorpay, `billing.usageBillCsv` up to the bill lookup.
//!
//! Hands back (before any write or outside call): anything that bills or charges (`buyApp`,
//! `buyCredits`, `choose`, a real `startAutopay` / `cancelAutopay`), `billing.view` and
//! `billing.quote` (the plan view, usage and proration are not in Rust), the usage bill's CSV
//! itself, app bills with links when a sales store is set (its storefront origin and order token),
//! a store with no `store_plan` row (TS creates it).
use super::writes::record_change;
use super::zodish::J;
use super::{exec_c, query_c, query_opt_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, Utc};
use serde_json::{Map, Value};
use std::sync::OnceLock;

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("apps.uninstall", spec("apps.manage", true)),
    ("apps.uninstallMany", spec("apps.manage", true)),
    ("apps.disconnect", spec("apps.manage", true)),
    ("billing.autopay", spec("settings.read", false)),
    ("billing.apps", spec("settings.read", false)),
    ("billing.startAutopay", spec("billing.manage", true)),
    ("billing.cancelAutopay", spec("billing.manage", true)),
    ("billing.buyApp", spec("billing.manage", true)),
    ("billing.buyCredits", spec("billing.manage", true)),
    ("billing.choose", spec("billing.manage", true)),
    ("billing.view", spec("settings.read", false)),
    ("billing.quote", spec("settings.read", false)),
    // Sensitive in the catalogue (approval ticks can hold it), never logged (NOT_A_CHANGE).
    ("billing.usageBillCsv", spec("settings.read", true)),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "apps.uninstall" => uninstall(ctx, i).await,
        "apps.uninstallMany" => uninstall_many(ctx, i).await,
        "apps.disconnect" => disconnect(ctx, i).await,
        "billing.autopay" => autopay(ctx).await,
        "billing.apps" => match billing_apps(ctx).await {
            Err(Out::Fallback(w)) if w == "billing2" => return super::billing2::call(ctx, path, i).await,
            other => other,
        },
        // billing2.rs: AutoPay on Razorpay, the plan view, quotes, choosing and buying (26 Dec).
        "billing.startAutopay" => match start_autopay() {
            Err(Out::Fallback(_)) => return super::billing2::call(ctx, path, i).await,
            other => other,
        },
        "billing.cancelAutopay" => cancel_autopay(ctx, i).await,
        "billing.buyApp" | "billing.buyCredits" | "billing.choose" | "billing.view" | "billing.quote" => return super::billing2::call(ctx, path, i).await,
        "billing.usageBillCsv" => usage_bill_csv(ctx, i).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

fn u16len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `new Date()`: milliseconds, like JS.
fn now_ms() -> DateTime<Utc> {
    let n = Utc::now();
    DateTime::from_timestamp_millis(n.timestamp_millis()).unwrap_or(n)
}

// ---- the deployment's plugins ------------------------------------------------------------------

struct Plugin {
    id: String,
    name: String,
}

/// `getRegistries().plugins` (id, name), from `shell_apps.json` (summaries carry `p.name`).
fn plugins() -> &'static [Plugin] {
    static P: OnceLock<Vec<Plugin>> = OnceLock::new();
    P.get_or_init(|| {
        let list: Vec<Value> = serde_json::from_str(include_str!("shell_apps.json")).expect("shell_apps.json");
        list.iter()
            .map(|a| Plugin {
                id: a["summary"]["id"].as_str().unwrap_or("").to_string(),
                name: a["summary"]["name"].as_str().unwrap_or("").to_string(),
            })
            .collect()
    })
}

/// `requirePlugin(id)`.
fn require_plugin(id: &str) -> R<&'static Plugin> {
    let Some(p) = plugins().iter().find(|p| p.id == id) else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, format!("No plugin \"{id}\" in commerce.config.ts"))));
    };
    if id == "core" {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "The built-in plugin is always installed")));
    }
    Ok(p)
}

/// `getRegistries().providerIds(pluginId)`: per kind, from `providers.json`.
fn provider_ids(plugin: &str, kind: &str) -> Vec<String> {
    static P: OnceLock<Value> = OnceLock::new();
    let all = P.get_or_init(|| serde_json::from_str(include_str!("providers.json")).expect("providers.json"));
    all[kind]
        .as_array()
        .map(|a| a.iter().filter(|f| f["plugin"].as_str() == Some(plugin)).filter_map(|f| f["id"].as_str().map(String::from)).collect())
        .unwrap_or_default()
}

/// `z.string().min(1).max(64)`.
fn plugin_id_ok(v: Option<&Value>) -> Option<String> {
    match v {
        Some(Value::String(s)) if !s.is_empty() && u16len(s) <= 64 => Some(s.clone()),
        _ => None,
    }
}

/// `z.object({ id: PluginId })`.
fn plugin_id(i: &In) -> R<String> {
    i.object(false)?;
    plugin_id_ok(i.raw().get("id")).ok_or_else(|| bad("id"))
}

fn json_v(v: &Value) -> V {
    match v {
        Value::Object(m) => V::O(m.iter().map(|(k, x)| (k.clone(), json_v(x))).collect()),
        Value::Array(a) => V::A(a.iter().map(json_v).collect()),
        other => V::J(other.clone()),
    }
}

// ---- the store's records -----------------------------------------------------------------------

/// The `apps` record as `parseAppsSettings` gives it back: `{ installed, settings? }`.
fn apps_v(installed: &[String], settings: &Option<Map<String, Value>>) -> Value {
    let mut o = Map::new();
    o.insert("installed".into(), Value::Array(installed.iter().map(|s| Value::String(s.clone())).collect()));
    if let Some(s) = settings {
        o.insert("settings".into(), Value::Object(s.clone()));
    }
    Value::Object(o)
}

/// `lockStoreApps`: the parsed record, read FOR UPDATE.
async fn lock_apps(ctx: &Ctx<'_>) -> R<(Vec<String>, Option<Map<String, Value>>)> {
    let raw: Option<Value> = query_opt_c(ctx, r#"select "apps" from "store" where "store"."id" = $1 for update"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    Ok(super::shell::apps_settings(raw.as_ref()))
}

fn drop_ids(list: Option<&J>, gone: &[String]) -> J {
    let items = match list {
        Some(J::Arr(a)) => a.clone(),
        _ => vec![],
    };
    J::Arr(items.into_iter().filter(|x| !x.as_str().is_some_and(|s| gone.iter().any(|g| g == s))).collect())
}

/// `withoutProviders(s, pluginId)`: (payments, shipping, notifications, storage) to write.
fn without_providers(payments: Option<&Value>, shipping: Option<&Value>, notifications: Option<&Value>, storage: Option<&Value>, plugin: &str) -> [Value; 4] {
    let mut p = super::payment_settings::parse_payment_settings(payments);
    let gone = provider_ids(plugin, "payments");
    let e = drop_ids(p.get("enabled"), &gone);
    p.set("enabled", e);

    let mut sh = super::shipping_settings::parse_shipping_settings(shipping);
    let gone = provider_ids(plugin, "shipping");
    let e = drop_ids(sh.get("enabled"), &gone);
    sh.set("enabled", e);
    // Off is forgotten too (`inactive ?? []`, always written).
    let off = drop_ids(sh.get("inactive"), &gone);
    sh.set("inactive", off);

    let mut n = super::settings_reads::parse_notifications(notifications);
    let gone = provider_ids(plugin, "notifications");
    let e = drop_ids(n.get("enabled"), &gone);
    n.set("enabled", e);

    let mut st = super::kit_writes_store::parse_storage(storage.unwrap_or(&Value::Null));
    let gone = provider_ids(plugin, "storage");
    if let Some(Value::Array(a)) = st.get("enabled").cloned() {
        let kept: Vec<Value> = a.into_iter().filter(|x| !x.as_str().is_some_and(|s| gone.iter().any(|g| g == s))).collect();
        st["enabled"] = Value::Array(kept);
    }
    [p.to_value(), sh.to_value(), n.to_value(), st]
}

/// `tx.select().from(store)`'s four settings columns, or None when the row is missing.
async fn settings_row(ctx: &Ctx<'_>) -> R<Option<[Option<Value>; 4]>> {
    let row = query_opt_c(ctx, r#"select "payments", "shipping", "notifications", "storage" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    Ok(row.map(|r| [r.get(0), r.get(1), r.get(2), r.get(3)]))
}

async fn write_store(ctx: &Ctx<'_>, apps: &Value, s: &[Value; 4]) -> R<()> {
    exec_c(
        ctx,
        r#"update "store" set "apps" = $1, "payments" = $2, "shipping" = $3, "notifications" = $4, "storage" = $5 where "store"."id" = $6"#,
        &[apps, &s[0], &s[1], &s[2], &s[3], &ctx.scope.member.store_id],
    )
    .await?;
    Ok(())
}

// ---- apps.uninstall / uninstallMany / disconnect -----------------------------------------------

/// `appUninstallBlocker`: Automations stays while Growth's marketing automations exist.
async fn refuse_blocked(ctx: &Ctx<'_>, id: &str) -> R<()> {
    if id != "automations" {
        return Ok(());
    }
    let hit = query_opt_c(
        ctx,
        r#"select "id" from "automation_workflow" where ("automation_workflow"."store_id" = $1 and "automation_workflow"."origin" = 'growth') limit $2"#,
        &[&ctx.scope.member.store_id, &1i64],
    )
    .await?;
    if hit.is_some() {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Automations runs your marketing automations. Delete those first to uninstall it.")));
    }
    Ok(())
}

/// `pluginIdOfPiece(id) === pluginId`: plugin pieces are `<pluginId>/<name>`.
fn piece_of(id: &str, plugin: &str) -> bool {
    id.contains('/') && id.split('/').next() == Some(plugin)
}

/// `usesApp(raw, pluginId)`: the trigger or any node's action, read loosely.
fn uses_app(raw: Option<&Value>, plugin: &str) -> bool {
    let Some(def) = raw.filter(|v| v.is_object() || v.is_array()) else { return false };
    let Some(def) = def.as_object() else { return false }; // an array has no trigger or nodes
    let mut ids: Vec<&str> = vec![];
    if let Some(t) = def.get("trigger").and_then(Value::as_object).and_then(|t| t.get("type")).and_then(Value::as_str) {
        ids.push(t);
    }
    // `Object.values(def.nodes ?? {})`: an object's or array's members (a string's characters have no `action`).
    let members: Vec<&Value> = match def.get("nodes") {
        Some(Value::Object(m)) => m.values().collect(),
        Some(Value::Array(a)) => a.iter().collect(),
        _ => vec![],
    };
    for n in members {
        if let Some(a) = n.as_object().and_then(|o| o.get("action")).and_then(Value::as_str) {
            ids.push(a);
        }
    }
    ids.iter().any(|id| piece_of(id, plugin))
}

/// `pauseWorkflowsForRemovedApp(tx, pluginId, appName)`.
async fn pause_workflows(ctx: &Ctx<'_>, plugin: &str, name: &str) -> R<()> {
    let rows = query_c(
        ctx,
        // TS leaves the store to row security; the explicit filter picks the same rows.
        r#"select "automation_workflow"."id", "automation_workflow"."draft_definition", "automation_version"."definition" from "automation_workflow" left join "automation_version" on "automation_version"."id" = "automation_workflow"."published_version_id" where "automation_workflow"."store_id" = $1"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let hit: Vec<uuid::Uuid> = rows
        .iter()
        .filter(|r| {
            let draft: Option<Value> = r.get(1);
            let live: Option<Value> = r.get(2);
            uses_app(live.as_ref(), plugin) || uses_app(draft.as_ref(), plugin)
        })
        .map(|r| r.get(0))
        .collect();
    if hit.is_empty() {
        return Ok(());
    }
    let problem = format!("Paused: the {name} app was removed. Reinstall it, or remove its steps, then switch this workflow back on.");
    exec_c(
        ctx,
        r#"update "automation_workflow" set "status" = 'off', "problem" = $1, "updated_at" = $2 where "automation_workflow"."id" = any($3)"#,
        &[&problem, &now_ms(), &hit],
    )
    .await?;
    Ok(())
}

/// `unpublishCartDrawer({ storeId, tx })` for Version A.
async fn unpublish_cart_drawer(ctx: &Ctx<'_>) -> R<()> {
    let rows = query_c(ctx, r#"select "id", "role" from "cart_drawer" where ("cart_drawer"."store_id" = $1 and "cart_drawer"."role" is not null)"#, &[&ctx.scope.member.store_id]).await?;
    let find = |role: &str| rows.iter().find(|r| r.get::<_, Option<String>>(1).as_deref() == Some(role)).map(|r| r.get::<_, uuid::Uuid>(0));
    let (a, b) = (find("a"), find("b"));
    let Some(a) = a else { return Ok(()) };
    let now = now_ms();
    // disableOwnedExcept(ctx, new Set()): each active drawer discount, one at a time.
    let on = query_c(ctx, r#"select "id" from "discount" where ("discount"."store_id" = $2 and "discount"."managed_by" = $1 and "discount"."status" = 'active')"#, &[&"cart-upsell", &ctx.scope.member.store_id]).await?;
    for r in &on {
        let d: uuid::Uuid = r.get(0);
        exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where "discount"."id" = $2"#, &[&now_ms(), &d]).await?;
    }
    exec_c(ctx, r#"update "cart_drawer" set "live" = null, "updated_at" = $1 where "cart_drawer"."id" = $2"#, &[&now, &a]).await?;
    if let Some(b) = b {
        exec_c(ctx, r#"update "cart_drawer" set "live" = null, "updated_at" = $1 where "cart_drawer"."id" = $2"#, &[&now, &b]).await?;
    }
    Ok(())
}

/// `pauseAllDeals({ storeId, tx })`.
async fn pause_all_deals(ctx: &Ctx<'_>) -> R<()> {
    let now = now_ms();
    exec_c(ctx, r#"update "discount" set "status" = 'disabled', "updated_at" = $1 where ("discount"."store_id" = $3 and "discount"."managed_by" = $2)"#, &[&now, &"quantity-breaks", &ctx.scope.member.store_id]).await?;
    exec_c(ctx, r#"update "quantity_break_deal" set "updated_at" = $1 where "quantity_break_deal"."store_id" = $2"#, &[&now, &ctx.scope.member.store_id]).await?;
    Ok(())
}

/// `uninstallStoreApp(tx, storeId, pluginId)`: the new `apps` record, or None (no store row).
async fn uninstall_one(ctx: &Ctx<'_>, p: &Plugin) -> R<Option<Value>> {
    let (installed, settings) = lock_apps(ctx).await?;
    let Some(row) = settings_row(ctx).await? else { return Ok(None) };
    let kept: Vec<String> = installed.into_iter().filter(|x| *x != p.id).collect();
    let apps = apps_v(&kept, &settings);
    let s = without_providers(row[0].as_ref(), row[1].as_ref(), row[2].as_ref(), row[3].as_ref(), &p.id);
    write_store(ctx, &apps, &s).await?;
    // removeAppInstall
    exec_c(ctx, r#"delete from "app_installation" where ("app_installation"."store_id" = $1 and "app_installation"."plugin_id" = $2)"#, &[&ctx.scope.member.store_id, &p.id]).await?;
    if p.id == "cart-upsell" {
        unpublish_cart_drawer(ctx).await?;
    }
    if p.id == "quantity-breaks" {
        pause_all_deals(ctx).await?;
    }
    // `plugins.find(...)?.name ?? pluginId`: a known plugin always has its name.
    let name = if p.name.is_empty() { p.id.as_str() } else { p.name.as_str() };
    pause_workflows(ctx, &p.id, name).await?;
    Ok(Some(apps))
}

async fn uninstall(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = plugin_id(&i)?;
    let p = require_plugin(&id)?;
    refuse_blocked(ctx, &id).await?;
    let out = match uninstall_one(ctx, p).await? {
        Some(apps) => json_v(&apps),
        None => V::Null,
    };
    record_change(ctx, "apps.uninstall", &i, &out).await;
    Ok(out)
}

/// BULK_MAX (procedures/limits.ts).
const BULK_MAX: usize = 200;

async fn uninstall_many(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let Some(Value::Array(raw)) = i.raw().get("ids") else { return Err(bad("ids")) };
    if raw.is_empty() || raw.len() > BULK_MAX {
        return Err(bad("ids length"));
    }
    let mut ids: Vec<String> = vec![];
    for v in raw {
        let id = plugin_id_ok(Some(v)).ok_or_else(|| bad("ids[]"))?;
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let mut ps = vec![];
    for id in &ids {
        ps.push(require_plugin(id)?);
    }
    for id in &ids {
        refuse_blocked(ctx, id).await?;
    }
    for p in &ps {
        uninstall_one(ctx, p).await?;
    }
    let out = V::obj().set("removed", ids.len() as i64).build();
    record_change(ctx, "apps.uninstallMany", &i, &out).await;
    Ok(out)
}

async fn disconnect(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = plugin_id(&i)?;
    require_plugin(&id)?;
    let (mut installed, settings) = lock_apps(ctx).await?;
    if let Some(row) = settings_row(ctx).await? {
        // installApp: an app counted as installed only through its saved account joins the list.
        if !installed.contains(&id) {
            installed.push(id.clone());
        }
        let apps = apps_v(&installed, &settings);
        let s = without_providers(row[0].as_ref(), row[1].as_ref(), row[2].as_ref(), row[3].as_ref(), &id);
        write_store(ctx, &apps, &s).await?;
    }
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "apps.disconnect", &i, &out).await;
    Ok(out)
}

// ---- billing -----------------------------------------------------------------------------------

/// `autopayConfig(process.env) !== null`: the three platform Razorpay values, trimmed, all set.
fn autopay_on() -> bool {
    ["PLATFORM_RAZORPAY_KEY_ID", "PLATFORM_RAZORPAY_KEY_SECRET", "PLATFORM_RAZORPAY_WEBHOOK_SECRET"]
        .iter()
        .all(|k| std::env::var(k).is_ok_and(|v| !super::input::js_trim(&v).is_empty()))
}

/// `loadAutopay(db, storeId)`: the newest mandate not cancelled.
async fn autopay(ctx: &Ctx<'_>) -> R<V> {
    let row = query_opt_c(
        ctx,
        r#"select "status", "plan", "interval", "short_url" from "autopay_mandate" where ("autopay_mandate"."store_id" = $1 and "autopay_mandate"."status" in ('created', 'active', 'halted')) order by "autopay_mandate"."created_at" desc limit $2"#,
        &[&ctx.scope.member.store_id, &1i64],
    )
    .await?;
    let mandate = match row {
        Some(r) => V::obj()
            .set("status", r.get::<_, String>(0))
            .set("plan", r.get::<_, String>(1))
            .set("interval", r.get::<_, String>(2))
            .set("approveUrl", r.get::<_, Option<String>>(3).map(V::S).unwrap_or(V::Null))
            .build(),
        None => V::Null,
    };
    Ok(V::obj().set("available", autopay_on()).set("mandate", mandate).build())
}

/// `startAutopay`: with AutoPay off TS refuses before anything; on, billing2.rs asks Razorpay.
fn start_autopay() -> R<V> {
    if !autopay_on() {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "UPI AutoPay is not switched on yet.")));
    }
    Err(back("AutoPay start asks Razorpay (money: TS)"))
}

/// `cancelAutopay`: off, or no open mandate, changes nothing and calls no one.
async fn cancel_autopay(ctx: &Ctx<'_>, i: In) -> R<V> {
    if autopay_on() {
        let open = query_opt_c(
            ctx,
            r#"select "id" from "autopay_mandate" where ("autopay_mandate"."store_id" = $1 and "autopay_mandate"."status" in ('created', 'active', 'halted')) limit 1"#,
            &[&ctx.scope.member.store_id],
        )
        .await?;
        if open.is_some() {
            // billing2.rs cancels it at Razorpay (TS order, #1957 kept).
            return super::billing2::call(ctx, "billing.cancelAutopay", i).await.unwrap_or_else(|| Err(back("billing2 has no cancelAutopay")));
        }
    }
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "billing.cancelAutopay", &i, &out).await;
    Ok(out)
}

/// `billing.apps`: `storeAppAccess` and `listAppBills` (newest 48).
async fn billing_apps(ctx: &Ctx<'_>) -> R<V> {
    let rows = query_c(
        ctx,
        r#"select "id", "plugin_id", "sales_order_number", "amount_paise", "period_start", "period_end", "status", "paid_at" from "app_purchase" where "app_purchase"."store_id" = $1 order by "app_purchase"."created_at" desc limit $2"#,
        &[&ctx.scope.member.store_id, &48i64],
    )
    .await?;
    // A bill's link needs the sales store's storefront origin and the order token (TS).
    if !rows.is_empty() && std::env::var_os("PLATFORM_SALES_STORE_ID").is_some() {
        return Err(back("billing2"));
    }
    let access = super::shell::store_app_access(ctx, Utc::now()).await?;
    let bills: Vec<V> = rows
        .iter()
        .map(|r| {
            V::obj()
                .set("id", r.get::<_, uuid::Uuid>(0).to_string())
                .set("pluginId", r.get::<_, String>(1))
                .set("number", r.get::<_, i32>(2) as i64)
                .set("amountPaise", r.get::<_, i32>(3) as i64)
                .set("periodStart", V::Date(r.get(4)))
                .set("periodEnd", V::Date(r.get(5)))
                .set("status", r.get::<_, String>(6))
                .set("paidAt", r.get::<_, Option<DateTime<Utc>>>(7).map(V::Date).unwrap_or(V::Null))
                .set("url", V::Null)
                .build()
        })
        .collect();
    Ok(V::obj().set("access", access).set("bills", V::A(bills)).build())
}

/// `z.uuid()` (zod v4: RFC 9562 versions, the nil and max ids).
fn zod_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 36 || !s.char_indices().all(|(n, c)| if [8, 13, 18, 23].contains(&n) { c == '-' } else { c.is_ascii_hexdigit() }) {
        return false;
    }
    if s == "00000000-0000-0000-0000-000000000000" || s == "ffffffff-ffff-ffff-ffff-ffffffffffff" {
        return true;
    }
    (b'1'..=b'8').contains(&b[14]) && matches!(b[19], b'8' | b'9' | b'a' | b'b' | b'A' | b'B')
}

/// `billing.usageBillCsv`: the orders grain and the bill lookup; the CSV itself hands back.
async fn usage_bill_csv(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = match i.raw().get("id") {
        Some(Value::String(s)) if zod_uuid(s) => s.clone(),
        _ => return Err(bad("id")),
    };
    if !ctx.scope.can("orders.read") {
        return Err(Out::Err(RpcError::new("FORBIDDEN", 403, "You cannot see orders in this store.")));
    }
    let found = query_opt_c(ctx, r#"select "month" from "usage_bill" where ("usage_bill"."store_id" = $1 and "usage_bill"."id" = $2::text::uuid)"#, &[&ctx.scope.member.store_id, &id]).await?;
    if found.is_none() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "That bill was not found.")));
    }
    let month: String = found.expect("checked").get(0);
    super::billing2::usage_bill_csv_file(ctx, month).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn pieces_like_ts() {
        assert!(piece_of("reviews/ask", "reviews"));
        assert!(!piece_of("order.paid", "order.paid"));
        assert!(!piece_of("reviewsx/ask", "reviews"));
        let def = json!({ "trigger": { "type": "order.paid" }, "nodes": { "a": { "action": "loyalty/award" }, "b": null, "c": "x" } });
        assert!(uses_app(Some(&def), "loyalty"));
        assert!(!uses_app(Some(&def), "reviews"));
        assert!(uses_app(Some(&json!({ "trigger": { "type": "forms/submitted" } })), "forms"));
        assert!(uses_app(Some(&json!({ "nodes": [{ "action": "forms/x" }] })), "forms"));
        assert!(!uses_app(Some(&json!("forms/x")), "forms"));
        assert!(!uses_app(None, "forms"));
    }

    #[test]
    fn providers_and_plugins() {
        assert_eq!(provider_ids("razorpay", "payments"), vec!["razorpay", "razorpay_upi"]);
        assert!(provider_ids("razorpay", "shipping").is_empty());
        assert!(require_plugin("core").is_err());
        assert!(require_plugin("pwl-none").is_err());
        assert_eq!(require_plugin("cart-upsell").ok().map(|p| p.name.as_str()), Some("Cart drawer & upsells"));
    }

    #[test]
    fn without_providers_keeps_the_rest() {
        let pay = json!({ "enabled": ["cod", "razorpay", "razorpay_upi"], "providers": { "razorpay": { "keyId": "k" } }, "junk": 1 });
        let ship = json!({ "enabled": ["delhivery"], "inactive": ["delhivery", "shiprocket"] });
        let [p, s, n, st] = without_providers(Some(&pay), Some(&ship), None, None, "razorpay");
        assert_eq!(p["enabled"], json!(["cod"]));
        assert_eq!(p["providers"]["razorpay"]["keyId"], "k");
        assert!(p.get("junk").is_none());
        assert_eq!(s["enabled"], json!(["delhivery"]));
        assert_eq!(s["inactive"], json!(["delhivery", "shiprocket"]));
        assert_eq!(n["enabled"], json!([]));
        assert_eq!(st, json!({ "enabled": [], "providers": {}, "migration": null }));
        let [_, s, _, _] = without_providers(None, Some(&ship), None, None, "delhivery");
        assert_eq!(s["enabled"], json!([]));
        assert_eq!(s["inactive"], json!(["shiprocket"]));
        let [_, s, _, _] = without_providers(None, None, None, None, "delhivery");
        assert_eq!(s["inactive"], json!([]));
    }

    #[test]
    fn uuid_like_zod() {
        assert!(zod_uuid("0f0e0d0c-0b0a-4909-8807-060504030201"));
        assert!(!zod_uuid("0f0e0d0c-0b0a-0909-8807-060504030201"));
        assert!(!zod_uuid("0f0e0d0c-0b0a-4909-c807-060504030201"));
        assert!(zod_uuid("00000000-0000-0000-0000-000000000000"));
        assert!(!zod_uuid("nope"));
    }
}
