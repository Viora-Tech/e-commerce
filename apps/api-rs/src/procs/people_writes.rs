//! People and Inbox store procedures (the sign-in port's share of the bulk wave): the account's
//! store-scoped calls (routers/account-push.ts, account-sidebar.ts), Approvals
//! (routers/approvals.ts), Settings → MCP & API (routers/api-access.ts), Staff
//! (routers/staff.ts + services/staff*.ts) and Inbox's quick replies, knowledge base and blocks
//! (routers/inbox.ts + packages/core/src/inbox). Each runs in the store transaction `main.rs`
//! opens, under the guard in [`ROUTES`]; a change writes its activity row like `recordChange`.
//!
//! Hands back before writing: Better Auth calls from an app session, odd Better Auth roles, ties
//! where TS's order is not fixed, a missing `SETTINGS_SECRET`, and any input the Zod schema
//! would refuse (TS answers its own validation error).
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;

use super::writes::{record_change, NEW_ID_SQL};
use super::{bad_input, query_c, query_opt_c, exec_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}
const fn write(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}
const ANY_READ: Spec = Spec { required: None, any: &[], write: false };
const ANY_WRITE: Spec = Spec { required: None, any: &[], write: true };

pub const ROUTES: &[(&str, Spec)] = &[
    ("account.sidebarPins", ANY_READ),
    ("account.setSidebarPins", ANY_WRITE),
    ("account.pushDevices", ANY_READ),
    ("account.savePushDevice", ANY_WRITE),
    ("account.removePushDevice", ANY_WRITE),
    ("account.removePushDeviceById", ANY_WRITE),
    ("approvals.waiting", ANY_WRITE),
    ("approvals.mine", ANY_WRITE),
    ("apiAccess.overview", read("settings.read")),
    ("apiAccess.saveSettings", write("settings.manage")),
    ("apiAccess.createToken", write("settings.manage")),
    ("apiAccess.revoke", write("settings.manage")),
    ("staff.invitations", read("staff.read")),
    ("staff.cancelInvitation", write("staff.invite")),
    ("staff.saveRole", write("staff.manage")),
    ("staff.saveRoleApprovals", ANY_WRITE),
    ("staff.deleteRole", write("staff.manage")),
    ("staff.setMemberRole", write("staff.manage")),
    ("staff.removeMember", write("staff.manage")),
    ("inbox.streamAccess", read("inbox.read")),
    ("inbox.quickReplies.create", write("inbox.manage")),
    ("inbox.quickReplies.update", write("inbox.manage")),
    ("inbox.quickReplies.delete", write("inbox.manage")),
    ("inbox.quickReplies.reorder", write("inbox.manage")),
    ("inbox.knowledge.create", write("inbox.manage")),
    ("inbox.knowledge.update", write("inbox.manage")),
    ("inbox.knowledge.setPublished", write("inbox.manage")),
    ("inbox.knowledge.delete", write("inbox.manage")),
    ("inbox.knowledge.reorder", write("inbox.manage")),
    ("inbox.blocks.remove", write("inbox.reply")),
];

/// Calls that change nothing worth the activity log (`NOT_A_CHANGE`) or only read.
const NOT_RECORDED: &[&str] = &["account.sidebarPins", "account.pushDevices", "approvals.waiting", "approvals.mine", "apiAccess.overview", "staff.invitations", "inbox.streamAccess"];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    let r = match path {
        "account.sidebarPins" => sidebar_pins(ctx).await,
        "account.setSidebarPins" => set_sidebar_pins(ctx, &i).await,
        "account.pushDevices" => push_devices(ctx, &i).await,
        "account.savePushDevice" => save_push_device(ctx, &i).await,
        "account.removePushDevice" => remove_push_device(ctx, &i).await,
        "account.removePushDeviceById" => remove_push_device_by_id(ctx, &i).await,
        "approvals.waiting" => approvals_waiting(ctx).await,
        "approvals.mine" => approvals_mine(ctx).await,
        "apiAccess.overview" => api_overview(ctx).await,
        "apiAccess.saveSettings" => api_save_settings(ctx, &i).await,
        "apiAccess.createToken" => api_create_token(ctx, &i).await,
        "apiAccess.revoke" => api_revoke(ctx, &i).await,
        "staff.invitations" => staff_invitations(ctx).await,
        "staff.cancelInvitation" => staff_cancel_invitation(ctx, &i).await,
        "staff.saveRole" => staff_save_role(ctx, &i).await,
        "staff.saveRoleApprovals" => staff_save_role_approvals(ctx, &i).await,
        "staff.deleteRole" => staff_delete_role(ctx, &i).await,
        "staff.setMemberRole" => staff_set_member_role(ctx, &i).await,
        "staff.removeMember" => staff_remove_member(ctx, &i).await,
        "inbox.streamAccess" => inbox_stream_access(ctx).await,
        "inbox.quickReplies.create" => qr_save(ctx, &i, false).await,
        "inbox.quickReplies.update" => qr_save(ctx, &i, true).await,
        "inbox.quickReplies.delete" => qr_delete(ctx, &i).await,
        "inbox.quickReplies.reorder" => reorder(ctx, &i, "inbox_quick_reply").await,
        "inbox.knowledge.create" => kb_save(ctx, &i, false).await,
        "inbox.knowledge.update" => kb_save(ctx, &i, true).await,
        "inbox.knowledge.setPublished" => kb_set_published(ctx, &i).await,
        "inbox.knowledge.delete" => kb_delete(ctx, &i).await,
        "inbox.knowledge.reorder" => reorder(ctx, &i, "inbox_knowledge").await,
        "inbox.blocks.remove" => block_remove(ctx, &i).await,
        _ => return None,
    };
    if let Ok(v) = &r {
        if !NOT_RECORDED.contains(&path) {
            record_change(ctx, path, &i, v).await;
        }
    }
    Some(r)
}

fn err(code: &'static str, status: u16, msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new(code, status, msg))
}
fn bad(msg: impl Into<String>) -> Out {
    err("BAD_REQUEST", 400, msg)
}
fn fb(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}
fn now_ms() -> DateTime<Utc> {
    let n = Utc::now();
    DateTime::from_timestamp_millis(n.timestamp_millis()).unwrap_or(n)
}
fn ok() -> V {
    V::obj().set("ok", true).build()
}
fn uuid(s: &str) -> R<uuid::Uuid> {
    s.parse().map_err(|_| bad_input("uuid"))
}
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}
/// `s.slice(0, n)` in UTF-16 units (a cut surrogate pair keeps its first half as U+FFFD).
fn js_slice(s: &str, n: usize) -> String {
    let u: Vec<u16> = s.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&u)
}
/// A required key of an object input as a raw string (no trim).
fn raw_str<'a>(i: &'a In, k: &str) -> R<&'a str> {
    i.raw().get(k).and_then(|v| v.as_str()).ok_or_else(|| bad_input(k))
}
/// `z.string().trim().min(min).max(max)`, required.
fn trimmed(i: &In, k: &str, min: usize, max: usize) -> R<String> {
    i.object(false)?;
    i.opt_str(k, min, max)?.ok_or_else(|| bad_input(k))
}
/// `z.array(z.string()).max(max)`, required.
fn str_array(i: &In, k: &str, max: usize) -> R<Vec<String>> {
    match i.raw().get(k) {
        Some(Value::Array(a)) if a.len() <= max => a.iter().map(|v| v.as_str().map(str::to_string)).collect::<Option<Vec<_>>>().ok_or_else(|| bad_input(k)),
        _ => Err(bad_input(k)),
    }
}
fn random_bytes(n: usize) -> Vec<u8> {
    use aes_gcm::aead::rand_core::RngCore;
    let mut v = vec![0u8; n];
    aes_gcm::aead::OsRng.fill_bytes(&mut v);
    v
}
fn ms(d: DateTime<Utc>) -> i64 {
    d.timestamp_millis()
}

// ---- account: sidebar pins ----

/// `parseSidebarPins`: strings of 1..=200 (JS length), first copy kept, at most 100.
fn parse_pins(v: &Value) -> Option<Vec<String>> {
    let a = v.as_array()?;
    let mut out: Vec<String> = Vec::new();
    for k in a {
        if let Some(s) = k.as_str() {
            if !s.is_empty() && js_len(s) <= 200 && !out.iter().any(|x| x == s) {
                out.push(s.to_string());
            }
        }
    }
    out.truncate(100);
    Some(out)
}

async fn sidebar_pins(ctx: &Ctx<'_>) -> R<V> {
    let m = &ctx.scope.member;
    let row = query_opt_c(ctx, r#"select "sidebar_pins" from "store_member" where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#, &[&m.store_id, &m.user_id]).await?;
    let pins: Option<Value> = row.and_then(|r| r.get(0));
    Ok(match pins.as_ref().and_then(parse_pins) {
        Some(p) => V::A(p.into_iter().map(V::S).collect()),
        None => V::Null,
    })
}

async fn set_sidebar_pins(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let pins = i.opt_arr("pins", 0, 100, super::input::raw_str_item(200))?.ok_or_else(|| bad_input("pins"))?;
    if pins.iter().any(|p| p.is_empty()) {
        return Err(bad_input("pins"));
    }
    let parsed = parse_pins(&json!(pins)).unwrap_or_default();
    let m = &ctx.scope.member;
    exec_c(
        ctx,
        r#"update "store_member" set "sidebar_pins" = $3, "updated_at" = $4 where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#,
        &[&m.store_id, &m.user_id, &json!(parsed), &now_ms()],
    )
    .await?;
    Ok(V::A(parsed.into_iter().map(V::S).collect()))
}

// ---- account: browser push devices ----

/// `z.string().url().max(2000)` for a push endpoint (only https ones: anything else is TS's).
fn endpoint_ok(s: &str) -> bool {
    js_len(s) <= 2000 && s.starts_with("https://") && url::Url::parse(s).is_ok() && !s.chars().any(char::is_whitespace)
}

async fn device_count(ctx: &Ctx<'_>) -> R<i64> {
    Ok(query_c(ctx, r#"select count(*)::int8 from "member_push_subscription" where ("member_push_subscription"."store_id" = $2 and "member_push_subscription"."user_id" = $1)"#, &[&ctx.scope.member.user_id, &ctx.scope.member.store_id]).await?[0].get(0))
}

async fn push_devices(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let endpoint = match i.raw().get("endpoint") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if endpoint_ok(s) => Some(s.clone()),
        _ => return Err(bad_input("endpoint")),
    };
    let rows = query_c(
        ctx,
        r#"select "id", "endpoint", "user_agent", "created_at", "last_ok_at" from "member_push_subscription" where ("member_push_subscription"."store_id" = $2 and "member_push_subscription"."user_id" = $1) order by "member_push_subscription"."created_at" desc"#,
        &[&ctx.scope.member.user_id, &ctx.scope.member.store_id],
    )
    .await?;
    let at: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get(3)).collect();
    if at.windows(2).any(|w| w[0] == w[1]) {
        return Err(fb("two push devices made at the same time (TS order is not fixed)"));
    }
    Ok(V::A(
        rows.iter()
            .map(|r| {
                let e: String = r.get(1);
                V::obj()
                    .set("id", r.get::<_, uuid::Uuid>(0).to_string())
                    .set("device", crate::ba::people::describe_user_agent(r.get::<_, Option<String>>(2).as_deref()))
                    .set("createdAt", V::Date(r.get(3)))
                    .set("lastOkAt", r.get::<_, Option<DateTime<Utc>>>(4).map(V::Date).unwrap_or(V::Null))
                    .set("thisDevice", endpoint.as_deref() == Some(e.as_str()))
                    .build()
            })
            .collect(),
    ))
}

/// `pushPublicKey()`: both VAPID keys set.
fn push_configured() -> bool {
    let set = |k: &str| std::env::var(k).ok().is_some_and(|v| !v.is_empty());
    set("VAPID_PUBLIC_KEY") && set("VAPID_PRIVATE_KEY")
}

async fn save_push_device(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let endpoint = raw_str(i, "endpoint")?.to_string();
    if !endpoint_ok(&endpoint) {
        return Err(bad_input("endpoint"));
    }
    let keys = i.raw().get("keys").and_then(|k| k.as_object()).ok_or_else(|| bad_input("keys"))?;
    let key = |k: &str, max: usize| match keys.get(k) {
        Some(Value::String(s)) if !s.is_empty() && js_len(s) <= max => Ok(s.clone()),
        _ => Err(bad_input(k)),
    };
    let (p256dh, auth) = (key("p256dh", 200)?, key("auth", 100)?);
    let ua = match i.raw().get("userAgent") {
        None => None,
        Some(Value::String(s)) if js_len(s) <= 400 => Some(s.clone()),
        _ => return Err(bad_input("userAgent")),
    };
    if !push_configured() {
        return Err(err("PRECONDITION_FAILED", 412, "Push is not set up on this server"));
    }
    let Some(secret) = ctx.keys.current.as_deref() else { return Err(fb("no SETTINGS_SECRET")) };
    let m = &ctx.scope.member;
    let sql = format!(
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        r#"insert into "member_push_subscription" ("id", "store_id", "user_id", "endpoint", "p256dh", "auth", "user_agent") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6)
           on conflict ("store_id", "endpoint") do update set "user_id" = excluded."user_id", "p256dh" = excluded."p256dh", "auth" = excluded."auth", "user_agent" = excluded."user_agent""#
    );
    exec_c(ctx, &sql, &[&m.store_id, &m.user_id, &endpoint, &crate::crypto::encrypt_secret(&p256dh, secret), &crate::crypto::encrypt_secret(&auth, secret), &ua]).await?;
    Ok(V::obj().set("devices", device_count(ctx).await?).build())
}

async fn remove_push_device(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let endpoint = raw_str(i, "endpoint")?.to_string();
    if !endpoint_ok(&endpoint) {
        return Err(bad_input("endpoint"));
    }
    exec_c(ctx, r#"delete from "member_push_subscription" where ("member_push_subscription"."user_id" = $1 and "member_push_subscription"."endpoint" = $2 and "member_push_subscription"."store_id" = $3)"#, &[&ctx.scope.member.user_id, &endpoint, &ctx.scope.member.store_id]).await?;
    Ok(V::obj().set("devices", device_count(ctx).await?).build())
}

async fn remove_push_device_by_id(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let id = uuid(&i.uuid("id")?)?;
    let n = exec_c(ctx, r#"delete from "member_push_subscription" where ("member_push_subscription"."user_id" = $1 and "member_push_subscription"."id" = $2 and "member_push_subscription"."store_id" = $3)"#, &[&ctx.scope.member.user_id, &id, &ctx.scope.member.store_id]).await?;
    if n == 0 {
        return Err(err("NOT_FOUND", 404, "That device is already removed"));
    }
    Ok(V::obj().set("devices", device_count(ctx).await?).build())
}

// ---- approvals ----

/// `canonical` (duplicates.ts): JSON with object keys sorted (UTF-16 order).
fn canonical(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            let parts: Vec<String> = keys.iter().map(|k| format!("{}:{}", Value::String((*k).clone()), canonical(&m[*k]))).collect();
            format!("{{{}}}", parts.join(","))
        }
        other => other.to_string(),
    }
}

/// `canApprove(scope, permission)` with the row's own `permission` (null when not a known grain).
fn can_approve(ctx: &Ctx<'_>, permission: Option<String>) -> bool {
    let sc = ctx.scope;
    if sc.is_owner {
        return true;
    }
    if !sc.can("approvals.manage") {
        return false;
    }
    match permission.filter(|p| crate::scope::ALL_PERMISSIONS.contains(&p.as_str())) {
        Some(p) => sc.can(&p) && !sc.needs_approval.contains(&p),
        None => true,
    }
}

fn ai_action_sql(tail: &str) -> String {
    format!("{} {tail}", super::tables::AI_ACTION.select())
}

/// `approvals.waiting`: changes this member may decide (and their own MCP requests).
async fn approvals_waiting(ctx: &Ctx<'_>) -> R<V> {
    let user = &ctx.scope.member.user_id;
    let since = Utc::now() - Duration::days(7);
    let rows = query_c(
        ctx,
        &ai_action_sql(r#"where (("ai_action"."needs_approver" = true or ("ai_action"."source" = 'mcp' and "ai_action"."user_id" = $1)) and "ai_action"."status" in ('proposed', 'expired') and "ai_action"."expires_at" >= $2) order by "ai_action"."created_at" desc limit 200"#),
        &[user, &since],
    )
    .await?;
    let at: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get("created_at")).collect();
    if at.windows(2).any(|w| w[0] == w[1]) {
        return Err(fb("two AI actions share a time (TS order is not fixed)"));
    }
    // onePerRequest: one proposal per (tool, raw input).
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for r in &rows {
        let status: String = r.get("status");
        if status == "proposed" {
            let input: Option<Value> = r.get("input");
            let raw = input.as_ref().and_then(|i| i.get("raw")).cloned().unwrap_or(Value::Null);
            let key = format!("{}|{}", r.get::<_, String>("tool"), canonical(&raw));
            if seen.contains(&key) {
                continue;
            }
            seen.push(key);
        }
        let needs: bool = r.get("needs_approver");
        let source: String = r.get("source");
        let uid: Option<String> = r.get("user_id");
        let own_mcp = !needs && source == "mcp" && uid.as_deref() == Some(user.as_str());
        let keep = own_mcp || (needs && uid.as_deref() != Some(user.as_str()) && can_approve(ctx, r.get("permission")));
        if keep {
            // rust-api-ok: viewOf per kept row (one asker name each), at most 200 rows
            out.push(super::kit_batch6::action_view(ctx, r).await?);
        }
    }
    Ok(V::A(out))
}

/// `approvals.mine`: the member's own requests of the last 30 days; opening it marks outcomes seen.
async fn approvals_mine(ctx: &Ctx<'_>) -> R<V> {
    let user = &ctx.scope.member.user_id;
    let now = now_ms();
    let rows = query_c(
        ctx,
        &ai_action_sql(r#"where ("ai_action"."needs_approver" = true and "ai_action"."user_id" = $1 and "ai_action"."created_at" >= $2) order by "ai_action"."created_at" desc limit 100"#),
        &[user, &(now - Duration::days(30))],
    )
    .await?;
    let at: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get("created_at")).collect();
    if at.windows(2).any(|w| w[0] == w[1]) {
        return Err(fb("two AI actions share a time (TS order is not fixed)"));
    }
    let mut out = Vec::new();
    for r in &rows {
        // rust-api-ok: viewOf per row (one asker name each), at most 100 rows
        out.push(super::kit_batch6::action_view(ctx, r).await?);
    }
    exec_c(
        ctx,
        r#"update "ai_action" set "outcome_seen_at" = $2 where ("ai_action"."needs_approver" = true and "ai_action"."user_id" = $1 and "ai_action"."status" <> 'proposed' and "ai_action"."outcome_seen_at" is null)"#,
        &[user, &now],
    )
    .await?;
    Ok(V::A(out))
}

// ---- Settings › MCP & API ----

/// `parseMcpSettings`: each switch falls back on its own (`.catch`).
fn mcp_settings(raw: Option<&Value>) -> (bool, bool) {
    match raw {
        Some(Value::Object(o)) => (o.get("allowChanges").and_then(|v| v.as_bool()).unwrap_or(true), o.get("readCustomers").and_then(|v| v.as_bool()).unwrap_or(false)),
        _ => (true, false),
    }
}

fn mcp_client_of(name: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    if n.contains("claude") {
        Some("claude")
    } else if n.contains("chatgpt") || n.contains("openai") {
        Some("chatgpt")
    } else if n.contains("cursor") {
        Some("cursor")
    } else if n.contains("visual studio") || n.contains("vs code") || n.contains("vscode") {
        Some("vscode")
    } else {
        None
    }
}

/// `apiAccess.overview` (`loadMcpOverview`).
async fn api_overview(ctx: &Ctx<'_>) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let st = query_opt_c(ctx, r#"select "name", "slug", "preferences" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let (name, slug, prefs): (String, String, Option<Value>) = match &st {
        Some(r) => (r.get(0), r.get(1), r.get(2)),
        None => (String::new(), String::new(), None),
    };
    let (allow, customers) = mcp_settings(prefs.as_ref().and_then(|p| p.get("mcp")));
    // rust-api-ok: the store's live grants (a handful)
    let rows = query_c(ctx, r#"select "kind", "name", "last_used_at", "access_expires_at", "refresh_expires_at" from "api_grant" where ("api_grant"."store_id" = $1 and "api_grant"."revoked_at" is null)"#, &[&sid]).await?;
    let now = Utc::now();
    let mut live: Vec<String> = Vec::new();
    let mut last = 0i64;
    for r in &rows {
        let kind: String = r.get(0);
        let used: Option<DateTime<Utc>> = r.get(2);
        last = last.max(used.map(ms).unwrap_or(0));
        if kind == "oauth" {
            let exp: Option<DateTime<Utc>> = r.get(4);
            if !exp.is_some_and(|e| ms(e) <= ms(now)) {
                live.push(r.get(1));
            }
        }
    }
    let has = |id: &str| live.iter().any(|n| mcp_client_of(n) == Some(id));
    Ok(V::obj()
        .set("store", V::obj().set("name", name).set("slug", slug).build())
        .set("settings", V::obj().set("allowChanges", allow).set("readCustomers", customers).build())
        .set("clients", live.len() as i64)
        .set("lastRequestAt", if last > 0 { DateTime::from_timestamp_millis(last).map(V::Date).unwrap_or(V::Null) } else { V::Null })
        .set("connected", V::obj().set("claude", has("claude")).set("chatgpt", has("chatgpt")).set("cursor", has("cursor")).set("vscode", has("vscode")).build())
        .build())
}

/// `apiAccess.saveSettings` (`McpSettingsSchema`: each switch `.catch`es to its default).
async fn api_save_settings(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let (allow, customers) = mcp_settings(Some(i.raw()));
    let next = json!({ "allowChanges": allow, "readCustomers": customers });
    exec_c(
        ctx,
        r#"update "store" set "preferences" = coalesce("store"."preferences", '{}'::jsonb) || $2::text::jsonb where "store"."id" = $1"#,
        &[&ctx.scope.member.store_id, &json!({ "mcp": next }).to_string()],
    )
    .await?;
    Ok(V::obj().set("allowChanges", allow).set("readCustomers", customers).build())
}

const API_AREAS: &[&str] = &["products", "orders", "customers", "inventory", "discounts", "content", "analytics", "marketing", "online_store", "settings"];

async fn member_name(ctx: &Ctx<'_>, user_id: &str) -> R<String> {
    Ok(query_opt_c(ctx, r#"select "name" from "user" where "user"."id" = $1"#, &[&user_id]).await?.and_then(|r| r.get::<_, Option<String>>(0)).unwrap_or_else(|| "Someone".into()))
}

/// `recordApiActivity`.
async fn api_activity(ctx: &Ctx<'_>, grant: &uuid::Uuid, kind: &str, summary: &str, detail: &str, at: DateTime<Utc>) -> R<()> {
    let sql = format!(
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        r#"insert into "api_activity" ("id", "store_id", "grant_id", "kind", "tool", "summary", "detail", "ai_action_id", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, null, $4, $5, null, $6)"#
    );
    exec_c(ctx, &sql, &[&ctx.scope.member.store_id, grant, &kind, &js_slice(summary, 300), &js_slice(detail, 500), &at]).await?;
    Ok(())
}

/// `apiAccess.createToken`: the plain token is in this answer only; the store keeps a hash.
async fn api_create_token(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let name = trimmed(i, "name", 1, 80)?;
    let scopes = i.raw().get("scopes").and_then(|s| s.as_object()).ok_or_else(|| bad_input("scopes"))?.clone();
    if scopes.is_empty() || scopes.iter().any(|(k, v)| !API_AREAS.contains(&k.as_str()) || !matches!(v.as_str(), Some("read" | "write"))) {
        return Err(bad_input("scopes"));
    }
    let days: Option<i64> = match i.raw().get("expiresInDays") {
        Some(Value::Null) => None,
        Some(Value::Number(n)) if matches!(n.as_f64(), Some(d) if d == 30.0 || d == 90.0 || d == 365.0) => n.as_f64().map(|d| d as i64),
        _ => return Err(bad_input("expiresInDays")),
    };
    let now = now_ms();
    let token = format!("kmc_live_{}", base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, random_bytes(24)));
    let hint = format!("kmc_…{}", &token[token.len() - 4..]);
    let hash: String = <sha2::Sha256 as sha2::Digest>::digest(token.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    let user = &ctx.scope.member.user_id;
    let sql = format!(
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        r#"insert into "api_grant" ("id", "store_id", "kind", "name", "user_id", "scopes", "hint", "access_hash", "access_expires_at", "created_at") values ({NEW_ID_SQL}, $1, 'token', $2, $3, $4, $5, $6, $7, $8) returning "id", "scopes""#
    );
    let expires = days.map(|d| now + Duration::days(d));
    let row = query_c(ctx, &sql, &[&ctx.scope.member.store_id, &name, user, &Value::Object(scopes.clone()), &hint, &hash, &expires, &now]).await?;
    let id: uuid::Uuid = row[0].get(0);
    let stored: Value = row[0].get(1);
    let areas: Vec<String> = scopes.keys().map(|a| a.replacen('_', " ", 1)).collect();
    let by = member_name(ctx, user).await?;
    api_activity(ctx, &id, "connected", &format!("Access token \"{name}\" created"), &format!("By {by} · {}", areas.join(", ")), now).await?;
    let member = query_opt_c(
        ctx,
        r#"select "user"."name", "role"."name" from "store_member" inner join "role" on "role"."id" = "store_member"."role_id" inner join "user" on "user"."id" = "store_member"."user_id" where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#,
        &[&ctx.scope.member.store_id, user],
    )
    .await?
    .map(|r| V::obj().set("name", r.get::<_, String>(0)).set("role", r.get::<_, String>(1)).build())
    .unwrap_or(V::Null);
    let expired = expires.is_some_and(|e| ms(e) <= ms(Utc::now()));
    let grant = V::obj()
        .set("id", id.to_string())
        .set("kind", "token")
        .set("name", name)
        .set("client", V::Null)
        .set("hint", hint)
        .set("scopes", V::J(stored))
        .set("member", member)
        .set("createdAt", V::Date(now))
        .set("lastUsedAt", V::Null)
        .set("lastIp", V::Null)
        .set("expiresAt", expires.map(V::Date).unwrap_or(V::Null))
        .set("status", if expired { "expired" } else { "active" })
        .build();
    Ok(V::obj().set("token", token).set("grant", grant).build())
}

/// `apiAccess.revoke`.
async fn api_revoke(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let id = uuid(&i.uuid("id")?)?;
    let now = now_ms();
    let by = &ctx.scope.member.user_id;
    let row = query_opt_c(
        ctx,
        r#"update "api_grant" set "revoked_at" = $2, "revoked_by" = $3 where ("api_grant"."id" = $1 and "api_grant"."store_id" = $4 and "api_grant"."revoked_at" is null) returning "kind", "name""#,
        &[&id, &now, by, &ctx.scope.member.store_id],
    )
    .await?;
    let Some(row) = row else {
        return Err(err("NOT_FOUND", 404, "That client or token is already gone."));
    };
    let (kind, name): (String, String) = (row.get(0), row.get(1));
    let summary = if kind == "oauth" { format!("{name} disconnected") } else { format!("Access token \"{name}\" revoked") };
    let who = member_name(ctx, by).await?;
    api_activity(ctx, &id, "revoked", &summary, &format!("By {who}"), now).await?;
    Ok(V::obj().set("ok", true).build())
}

// ---- Staff ----

/// `sanitisePermissions`: known grains only, in statement order.
fn sanitise(xs: &[String]) -> Vec<String> {
    crate::scope::ALL_PERMISSIONS.iter().filter(|p| xs.iter().any(|x| x == *p)).map(|p| p.to_string()).collect()
}

/// `canNeedApproval`.
fn can_need_approval(p: &str) -> bool {
    !p.ends_with(".read") && p != "approvals.manage" && p != "customers.sign_in_as"
}

const DEFAULT_APPROVALS: &[&str] = &[
    "orders.refund", "orders.cancel", "orders.delete", "products.delete", "customers.delete",
    "discounts.write", "payments.manage", "staff.invite", "staff.manage", "billing.manage",
];

/// `assertGrantable`: nobody but the owner grants beyond their own role.
fn grantable(ctx: &Ctx<'_>, next: &[String]) -> R<Vec<String>> {
    let clean = sanitise(next);
    if ctx.scope.is_owner {
        return Ok(clean);
    }
    let beyond: Vec<&String> = clean.iter().filter(|p| !ctx.scope.permissions.contains(*p)).collect();
    if !beyond.is_empty() {
        return Err(bad(format!("You cannot grant {} because your role does not include it", beyond.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", "))));
    }
    Ok(clean)
}

/// `roleSlug`: `Team lead` → `team-lead`.
fn role_slug(name: &str) -> String {
    let lower = js_trim(name).to_lowercase();
    let mut out = String::new();
    let mut dash = false;
    for c in lower.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if dash && !out.is_empty() {
                out.push('-');
            }
            dash = false;
            out.push(c);
        } else {
            dash = true;
        }
    }
    // A trailing run is dropped like `.replace(/^-+|-+$/g, '')`, then `.slice(0, 48)`.
    out.chars().take(48).collect()
}

/// `writePermissions` / `writeApprovals`: replace a role's rows with exactly `clean`.
async fn write_role_rows(ctx: &Ctx<'_>, table: &str, role: &uuid::Uuid, clean: &[String]) -> R<()> {
    // rust-api-ok: table is one of two fixed names
    exec_c(ctx, &format!(r#"delete from "{table}" where "{table}"."role_id" = $1"#), &[role]).await?;
    if !clean.is_empty() {
        let list: Vec<String> = clean.to_vec();
        // rust-api-ok: table is one of two fixed names; NEW_ID_SQL is a fixed fragment
        let sql = format!(r#"insert into "{table}" ("id", "store_id", "role_id", "permission") select {NEW_ID_SQL}, $1, $2, p.v from unnest($3::text[]) with ordinality as p(v, n) order by p.n"#);
        exec_c(ctx, &sql, &[&ctx.scope.member.store_id, role, &list]).await?;
    }
    Ok(())
}

/// A store's role row by id: (slug, is_system) or 'Role not found'.
async fn role_row(ctx: &Ctx<'_>, id: &uuid::Uuid) -> R<(String, bool)> {
    let r = query_opt_c(ctx, r#"select "slug", "is_system", "store_id" from "role" where "role"."id" = $1"#, &[id]).await?;
    match r {
        Some(r) if r.get::<_, uuid::Uuid>(2) == ctx.scope.member.store_id => Ok((r.get(0), r.get(1))),
        _ => Err(bad("Role not found")),
    }
}

/// `staff.saveRole`: create or rename a custom role and rewrite its grants.
async fn staff_save_role(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let id = i.opt_uuid("id")?;
    let name = match i.raw().get("name") {
        Some(Value::String(s)) if (1..=60).contains(&js_len(s)) => s.clone(),
        _ => return Err(bad_input("name")),
    };
    let description = match i.raw().get("description") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if js_len(s) <= 200 => Some(s.clone()),
        _ => return Err(bad_input("description")),
    };
    let perms = str_array(i, "permissions", 200)?;
    let clean = grantable(ctx, &perms)?;
    let name = js_trim(&name).to_string();
    if name.is_empty() {
        return Err(bad("Give the role a name"));
    }
    let slug = role_slug(&name);
    if slug.is_empty() {
        return Err(bad("Give the role a name using letters or numbers"));
    }
    let sid = ctx.scope.member.store_id;
    if let Some(id) = id {
        let rid = uuid(&id)?;
        let (_, system) = role_row(ctx, &rid).await?;
        if system {
            return Err(bad("Built in roles cannot be changed"));
        }
        let clash = query_opt_c(ctx, r#"select 1 from "role" where ("role"."store_id" = $1 and "role"."slug" = $2 and "role"."id" <> $3)"#, &[&sid, &slug, &rid]).await?;
        if clash.is_some() {
            return Err(fb("rename onto another role's name (TS answers the database error)"));
        }
        exec_c(ctx, r#"update "role" set "name" = $2, "slug" = $3, "description" = $4, "updated_at" = $5 where "role"."id" = $1"#, &[&rid, &name, &slug, &description, &now_ms()]).await?;
        write_role_rows(ctx, "role_permission", &rid, &clean).await?;
        return Ok(V::obj().set("id", id).build());
    }
    if matches!(slug.as_str(), "owner" | "admin" | "staff") {
        return Err(bad("That name is reserved"));
    }
    if query_opt_c(ctx, r#"select "id" from "role" where ("role"."store_id" = $1 and "role"."slug" = $2)"#, &[&sid, &slug]).await?.is_some() {
        return Err(bad("A role with that name already exists"));
    }
    let sql = format!(
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        r#"insert into "role" ("id", "store_id", "name", "slug", "description", "is_system") values ({NEW_ID_SQL}, $1, $2, $3, $4, false) returning "id""#
    );
    let rid: uuid::Uuid = query_c(ctx, &sql, &[&sid, &name, &slug, &description]).await?[0].get(0);
    write_role_rows(ctx, "role_permission", &rid, &clean).await?;
    let ticks: Vec<String> = sanitise(&DEFAULT_APPROVALS.iter().map(|s| s.to_string()).collect::<Vec<_>>()).into_iter().filter(|p| can_need_approval(p)).collect();
    write_role_rows(ctx, "role_approval", &rid, &ticks).await?;
    Ok(V::obj().set("id", rid.to_string()).build())
}

/// `staff.saveRoleApprovals`: owner only.
async fn staff_save_role_approvals(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let rid = uuid(&i.uuid("roleId")?)?;
    let perms = str_array(i, "permissions", 200)?;
    if !ctx.scope.is_owner {
        return Err(err("FORBIDDEN", 403, "Only the owner can change approvals"));
    }
    let (slug, _) = role_row(ctx, &rid).await?;
    if slug == "owner" {
        return Err(bad("The owner never needs approval"));
    }
    let clean: Vec<String> = sanitise(&perms).into_iter().filter(|p| can_need_approval(p)).collect();
    write_role_rows(ctx, "role_approval", &rid, &clean).await?;
    Ok(V::obj().set("needsApproval", V::A(clean.into_iter().map(V::S).collect())).build())
}

/// `staff.deleteRole`: a custom role nobody holds or is invited to.
async fn staff_delete_role(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let rid = uuid(&i.uuid("id")?)?;
    let (_, system) = role_row(ctx, &rid).await?;
    if system {
        return Err(bad("Built in roles cannot be deleted"));
    }
    if query_opt_c(ctx, r#"select "id" from "store_member" where "store_member"."role_id" = $1 limit 1"#, &[&rid]).await?.is_some() {
        return Err(bad("Move the members on this role first"));
    }
    if query_opt_c(ctx, r#"select "id" from "store_invitation" where "store_invitation"."role_id" = $1 limit 1"#, &[&rid]).await?.is_some() {
        return Err(bad("Cancel the pending invitations to this role first"));
    }
    exec_c(ctx, r#"delete from "role" where "role"."id" = $1"#, &[&rid]).await?;
    Ok(ok())
}

/// A staff row of this store: (user id, role id, status) or 'Member not found'.
async fn member_row(ctx: &Ctx<'_>, id: &uuid::Uuid) -> R<(String, uuid::Uuid, String)> {
    let r = query_opt_c(ctx, r#"select "user_id", "role_id", "status" from "store_member" where ("store_member"."id" = $1 and "store_member"."store_id" = $2)"#, &[id, &ctx.scope.member.store_id]).await?;
    r.map(|r| (r.get(0), r.get(1), r.get(2))).ok_or_else(|| bad("Member not found"))
}

/// The store's roles: id → (slug, sanitised grants).
async fn roles_of(ctx: &Ctx<'_>) -> R<HashMap<uuid::Uuid, (String, Vec<String>)>> {
    let mut out: HashMap<uuid::Uuid, (String, Vec<String>)> = HashMap::new();
    for r in query_c(ctx, r#"select "id", "slug" from "role" where "role"."store_id" = $1"#, &[&ctx.scope.member.store_id]).await? {
        out.insert(r.get(0), (r.get(1), vec![]));
    }
    let ids: Vec<uuid::Uuid> = out.keys().copied().collect();
    for r in query_c(ctx, r#"select "role_id", "permission" from "role_permission" where "role_permission"."role_id" = any($1)"#, &[&ids]).await? {
        if let Some(e) = out.get_mut(&r.get::<_, uuid::Uuid>(0)) {
            e.1.push(r.get(1));
        }
    }
    for e in out.values_mut() {
        e.1 = sanitise(&e.1);
    }
    Ok(out)
}

/// `staff.setMemberRole`.
async fn staff_set_member_role(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let mid = uuid(&i.uuid("memberId")?)?;
    let target_id = uuid(&i.uuid("roleId")?)?;
    let (user, current, status) = member_row(ctx, &mid).await?;
    if user == ctx.scope.member.user_id {
        return Err(bad("You cannot change your own role"));
    }
    let roles = roles_of(ctx).await?;
    let Some((target_slug, target_perms)) = roles.get(&target_id) else { return Err(bad("Role not found")) };
    if roles.get(&current).is_some_and(|r| r.0 == "owner") {
        return Err(bad("The owner role cannot be changed here"));
    }
    if target_slug == "owner" && !ctx.scope.is_owner {
        return Err(bad("Only the owner can hand over ownership"));
    }
    grantable(ctx, target_perms)?;
    let next = if status == "invited" { "invited" } else { "active" };
    exec_c(
        ctx,
        r#"update "store_member" set "role_id" = $2, "status" = $3, "updated_at" = $4 where "store_member"."id" = (select "id" from "store_member" where ("store_member"."store_id" = $5 and "store_member"."user_id" = $1) limit 1)"#,
        &[&user, &target_id, &next, &now_ms(), &ctx.scope.member.store_id],
    )
    .await?;
    Ok(ok())
}

/// `staff.removeMember`: the staff row goes. TS then calls Better Auth's `removeMember` with the
/// user id where it wants a member id, which finds nobody and is ignored: the organization
/// membership stays, here too.
async fn staff_remove_member(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let mid = uuid(&i.uuid("memberId")?)?;
    let (user, role, _) = member_row(ctx, &mid).await?;
    if user == ctx.scope.member.user_id {
        return Err(bad("You cannot remove yourself"));
    }
    let slug: Option<String> = query_opt_c(ctx, r#"select "slug" from "role" where ("role"."store_id" = $1 and "role"."id" = $2)"#, &[&ctx.scope.member.store_id, &role]).await?.map(|r| r.get(0));
    if slug.as_deref() == Some("owner") {
        return Err(bad("The owner cannot be removed"));
    }
    exec_c(ctx, r#"delete from "store_member" where "store_member"."id" = $1"#, &[&mid]).await?;
    Ok(ok())
}

fn app_session(ctx: &Ctx<'_>) -> R<()> {
    if ctx.session.session_id.starts_with("mobile:") {
        return Err(fb("app session: Better Auth reads the cookie session (TS)"));
    }
    Ok(())
}

/// `staff.invitations`: open invitations (Better Auth `listInvitations` + members), newest first.
async fn staff_invitations(ctx: &Ctx<'_>) -> R<V> {
    app_session(ctx)?;
    let m = &ctx.scope.member;
    // Better Auth answers these two calls only for a member of the organization.
    if query_opt_c(ctx, r#"select 1 from "member" where ("member"."user_id" = $1 and "member"."organization_id" = $2) limit 1"#, &[&m.user_id, &m.organization_id]).await?.is_none() {
        return Err(fb("not a Better Auth member of the organization (TS words the refusal)"));
    }
    let inv = query_c(
        ctx,
        r#"select "id", "email", "inviter_id", "expires_at", "created_at" from "invitation" where "invitation"."organization_id" = $1 and "invitation"."status" = 'pending'"#,
        &[&m.organization_id],
    )
    .await?;
    if inv.is_empty() {
        return Ok(V::A(vec![]));
    }
    let dir = query_c(ctx, r#"select m.user_id, u.email from member m join "user" u on u.id = m.user_id where m.organization_id = $1 limit 101"#, &[&m.organization_id]).await?;
    if dir.len() > 100 {
        return Err(fb("over 100 organisation members (better-auth's page)"));
    }
    let emails: HashMap<String, Option<String>> = dir.iter().map(|r| (r.get(0), r.get(1))).collect();
    let ids: Vec<String> = inv.iter().map(|r| r.get(0)).collect();
    let mut role_of: HashMap<String, uuid::Uuid> = HashMap::new();
    for r in query_c(ctx, r#"select "invitation_id", "role_id" from "store_invitation" where ("store_invitation"."store_id" = $1 and "store_invitation"."invitation_id" = any($2))"#, &[&m.store_id, &ids]).await? {
        role_of.insert(r.get(0), r.get(1));
    }
    let names: HashMap<uuid::Uuid, String> = query_c(ctx, r#"select "id", "name" from "role" where "role"."store_id" = $1"#, &[&m.store_id]).await?.iter().map(|r| (r.get(0), r.get(1))).collect();
    let now = Utc::now();
    let mut list: Vec<(i64, V)> = inv
        .iter()
        .map(|r| {
            let id: String = r.get(0);
            let expires: DateTime<Utc> = r.get(3);
            let sent: DateTime<Utc> = r.get::<_, Option<DateTime<Utc>>>(4).unwrap_or(expires);
            let role = role_of.get(&id).copied();
            let inviter: String = r.get(2);
            (
                ms(sent),
                V::obj()
                    .set("id", id)
                    .set("email", r.get::<_, String>(1))
                    .set("roleId", role.map(|x| V::S(x.to_string())).unwrap_or(V::Null))
                    .set("roleName", role.and_then(|x| names.get(&x).cloned()).map(V::S).unwrap_or(V::Null))
                    .set("invitedBy", emails.get(&inviter).cloned().flatten().map(V::S).unwrap_or(V::Null))
                    .set("sentAt", V::Date(sent))
                    .set("expiresAt", V::Date(expires))
                    .set("expired", ms(expires) <= ms(now))
                    .build(),
            )
        })
        .collect();
    let mut keys: Vec<i64> = list.iter().map(|x| x.0).collect();
    keys.sort_unstable();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(fb("two invitations sent in the same millisecond (TS order is not fixed)"));
    }
    list.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(V::A(list.into_iter().map(|x| x.1).collect()))
}

/// `staff.cancelInvitation`: Better Auth's `cancelInvitation`, then the recorded role goes.
async fn staff_cancel_invitation(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let id = match i.raw().get("id") {
        Some(Value::String(s)) if (1..=200).contains(&js_len(s)) => s.clone(),
        _ => return Err(bad_input("id")),
    };
    let m = &ctx.scope.member;
    let found = query_opt_c(ctx, r#"select "status" from "invitation" where ("invitation"."id" = $1 and "invitation"."organization_id" = $2)"#, &[&id, &m.organization_id]).await?;
    if found.map(|r| r.get::<_, String>(0)).as_deref() != Some("pending") {
        return Err(err("NOT_FOUND", 404, "Invitation not found"));
    }
    app_session(ctx)?;
    // Better Auth: the caller's organization role must allow `invitation: cancel`.
    let Some(row) = query_opt_c(ctx, r#"select "role" from "member" where ("member"."user_id" = $1 and "member"."organization_id" = $2) limit 1"#, &[&m.user_id, &m.organization_id]).await? else {
        return Err(bad("Member not found"));
    };
    let ba_role: String = row.get(0);
    let roles: Vec<&str> = ba_role.split(',').map(str::trim).filter(|r| !r.is_empty()).collect();
    if roles.iter().any(|r| !matches!(*r, "owner" | "admin" | "member")) {
        return Err(fb("Better Auth role handled in TS"));
    }
    if !roles.iter().any(|r| matches!(*r, "owner" | "admin")) {
        return Err(bad("You are not allowed to cancel this invitation"));
    }
    if query_opt_c(ctx, r#"select 1 from "organization" where "organization"."id" = $1"#, &[&m.organization_id]).await?.is_none() {
        return Err(bad("Organization not found"));
    }
    exec_c(ctx, r#"update "invitation" set "status" = 'canceled' where "invitation"."id" = $1"#, &[&id]).await?;
    exec_c(ctx, r#"delete from "store_invitation" where "store_invitation"."invitation_id" = $1"#, &[&id]).await?;
    Ok(ok())
}

// ---- Inbox ----

async fn inbox_installed(ctx: &Ctx<'_>) -> R<()> {
    super::kit::require_app(ctx, "inbox", "Install the Inbox app first").await
}

async fn inbox_stream_access(ctx: &Ctx<'_>) -> R<V> {
    inbox_installed(ctx).await?;
    Ok(V::obj().set("storeId", ctx.scope.member.store_id.to_string()).build())
}

/// `normaliseShortcut`.
fn shortcut(raw: &str) -> Option<String> {
    let t = js_trim(raw);
    let s = t.strip_prefix('/').unwrap_or(t).to_lowercase();
    let b = s.as_bytes();
    let ok = !b.is_empty() && b.len() <= 32 && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit()) && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_' || *c == b'-');
    ok.then_some(s)
}

fn qr_view(r: &tokio_postgres::Row) -> V {
    V::obj()
        .set("id", r.get::<_, uuid::Uuid>(0).to_string())
        .set("title", r.get::<_, String>(1))
        .set("body", r.get::<_, String>(2))
        .set("shortcut", r.get::<_, String>(3))
        .set("position", r.get::<_, i32>(4))
        .build()
}

/// `inbox.quickReplies.create` / `.update` (`QuickReplyInputSchema`).
async fn qr_save(ctx: &Ctx<'_>, i: &In, update: bool) -> R<V> {
    let title = trimmed(i, "title", 1, 80)?;
    let body = trimmed(i, "body", 1, 2000)?;
    let sc = shortcut(raw_str(i, "shortcut")?).ok_or_else(|| bad_input("shortcut"))?;
    let id = if update { Some(uuid(&i.uuid("id")?)?) } else { None };
    inbox_installed(ctx).await?;
    let taken: Option<uuid::Uuid> = query_opt_c(ctx, r#"select "id" from "inbox_quick_reply" where ("inbox_quick_reply"."store_id" = $2 and "inbox_quick_reply"."shortcut" = $1)"#, &[&sc, &ctx.scope.member.store_id]).await?.map(|r| r.get(0));
    if taken.is_some_and(|t| Some(t) != id) {
        return Err(err("PRECONDITION_FAILED", 412, format!("The shortcut /{sc} is already used")));
    }
    let cols = r#""id", "title", "body", "shortcut", "position""#;
    if let Some(id) = id {
        // rust-api-ok: cols is a fixed column list
        let row = query_opt_c(ctx, &format!(r#"update "inbox_quick_reply" set "title" = $2, "body" = $3, "shortcut" = $4, "updated_at" = $5 where ("inbox_quick_reply"."id" = $1 and "inbox_quick_reply"."store_id" = $6) returning {cols}"#), &[&id, &title, &body, &sc, &now_ms(), &ctx.scope.member.store_id]).await?;
        return row.map(|r| qr_view(&r)).ok_or_else(|| err("NOT_FOUND", 404, "Quick reply not found"));
    }
    let last: Option<i32> = query_c(ctx, r#"select max("position") from "inbox_quick_reply" where "inbox_quick_reply"."store_id" = $1"#, &[&ctx.scope.member.store_id]).await?[0].get(0);
    // rust-api-ok: NEW_ID_SQL and cols are fixed fragments
    let sql = format!(r#"insert into "inbox_quick_reply" ("id", "store_id", "title", "body", "shortcut", "position", "created_by") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6) returning {cols}"#);
    let row = query_c(ctx, &sql, &[&ctx.scope.member.store_id, &title, &body, &sc, &(last.unwrap_or(-1) + 1), &ctx.scope.member.user_id]).await?;
    Ok(qr_view(&row[0]))
}

async fn qr_delete(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let id = uuid(&i.uuid("id")?)?;
    inbox_installed(ctx).await?;
    if exec_c(ctx, r#"delete from "inbox_quick_reply" where ("inbox_quick_reply"."id" = $1 and "inbox_quick_reply"."store_id" = $2)"#, &[&id, &ctx.scope.member.store_id]).await? == 0 {
        return Err(err("NOT_FOUND", 404, "Quick reply not found"));
    }
    Ok(ok())
}

/// `reorderQuickReplies` / `reorderKnowledge`: each id takes its index as position.
async fn reorder(ctx: &Ctx<'_>, i: &In, table: &str) -> R<V> {
    i.object(false)?;
    let ids = i.opt_arr("ids", 0, 200, super::input::uuid_item)?.ok_or_else(|| bad_input("ids"))?;
    inbox_installed(ctx).await?;
    // One statement; a repeated id ends on its last index, as TS's loop leaves it.
    let mut last: HashMap<uuid::Uuid, i32> = HashMap::new();
    for (pos, id) in ids.iter().enumerate() {
        last.insert(uuid(id)?, pos as i32);
    }
    let (keys, positions): (Vec<uuid::Uuid>, Vec<i32>) = last.into_iter().unzip();
    if !keys.is_empty() {
        // rust-api-ok: table is one of two fixed names
        let sql = format!(r#"update "{table}" set "position" = u.pos from unnest($1::uuid[], $2::int4[]) as u(id, pos) where ("{table}"."id" = u.id and "{table}"."store_id" = $3)"#);
        exec_c(ctx, &sql, &[&keys, &positions, &ctx.scope.member.store_id]).await?;
    }
    Ok(ok())
}

fn kb_view(r: &tokio_postgres::Row) -> V {
    V::obj()
        .set("id", r.get::<_, uuid::Uuid>(0).to_string())
        .set("title", r.get::<_, String>(1))
        .set("answer", r.get::<_, String>(2))
        .set("published", r.get::<_, bool>(3))
        .set("position", r.get::<_, i32>(4))
        .set("imported", r.get::<_, Option<uuid::Uuid>>(5).is_some())
        .build()
}
const KB_COLS: &str = r#""id", "title", "answer", "published", "position", "source_metaobject_id""#;

/// `inbox.knowledge.create` / `.update` (`KnowledgeInputSchema`, `published` defaults to true).
async fn kb_save(ctx: &Ctx<'_>, i: &In, update: bool) -> R<V> {
    let title = trimmed(i, "title", 1, 200)?;
    let answer = trimmed(i, "answer", 1, 2000)?;
    let published = i.opt_bool("published")?.unwrap_or(true);
    let id = if update { Some(uuid(&i.uuid("id")?)?) } else { None };
    inbox_installed(ctx).await?;
    if let Some(id) = id {
        // rust-api-ok: KB_COLS is a fixed column list
        let row = query_opt_c(ctx, &format!(r#"update "inbox_knowledge" set "title" = $2, "answer" = $3, "published" = $4, "updated_at" = $5 where ("inbox_knowledge"."id" = $1 and "inbox_knowledge"."store_id" = $6) returning {KB_COLS}"#), &[&id, &title, &answer, &published, &now_ms(), &ctx.scope.member.store_id]).await?;
        return row.map(|r| kb_view(&r)).ok_or_else(|| err("NOT_FOUND", 404, "Knowledge base entry not found"));
    }
    let n: i64 = query_c(ctx, r#"select count(*)::int8 from "inbox_knowledge" where "inbox_knowledge"."store_id" = $1"#, &[&ctx.scope.member.store_id]).await?[0].get(0);
    if n >= 200 {
        return Err(err("PRECONDITION_FAILED", 412, "A knowledge base keeps up to 200 answers"));
    }
    let last: Option<i32> = query_c(ctx, r#"select max("position") from "inbox_knowledge" where "inbox_knowledge"."store_id" = $1"#, &[&ctx.scope.member.store_id]).await?[0].get(0);
    // rust-api-ok: NEW_ID_SQL and KB_COLS are fixed fragments
    let sql = format!(r#"insert into "inbox_knowledge" ("id", "store_id", "title", "answer", "published", "position", "created_by") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6) returning {KB_COLS}"#);
    let row = query_c(ctx, &sql, &[&ctx.scope.member.store_id, &title, &answer, &published, &(last.unwrap_or(-1) + 1), &ctx.scope.member.user_id]).await?;
    Ok(kb_view(&row[0]))
}

async fn kb_set_published(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let id = uuid(&i.uuid("id")?)?;
    let published = i.opt_bool("published")?.ok_or_else(|| bad_input("published"))?;
    inbox_installed(ctx).await?;
    // rust-api-ok: KB_COLS is a fixed column list
    let row = query_opt_c(ctx, &format!(r#"update "inbox_knowledge" set "published" = $2, "updated_at" = $3 where ("inbox_knowledge"."id" = $1 and "inbox_knowledge"."store_id" = $4) returning {KB_COLS}"#), &[&id, &published, &now_ms(), &ctx.scope.member.store_id]).await?;
    row.map(|r| kb_view(&r)).ok_or_else(|| err("NOT_FOUND", 404, "Knowledge base entry not found"))
}

async fn kb_delete(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let id = uuid(&i.uuid("id")?)?;
    inbox_installed(ctx).await?;
    if exec_c(ctx, r#"delete from "inbox_knowledge" where ("inbox_knowledge"."id" = $1 and "inbox_knowledge"."store_id" = $2)"#, &[&id, &ctx.scope.member.store_id]).await? == 0 {
        return Err(err("NOT_FOUND", 404, "Knowledge base entry not found"));
    }
    Ok(ok())
}

async fn block_remove(ctx: &Ctx<'_>, i: &In) -> R<V> {
    i.object(false)?;
    let id = uuid(&i.uuid("id")?)?;
    inbox_installed(ctx).await?;
    if exec_c(ctx, r#"delete from "inbox_block" where ("inbox_block"."id" = $1 and "inbox_block"."store_id" = $2)"#, &[&id, &ctx.scope.member.store_id]).await? == 0 {
        return Err(err("NOT_FOUND", 404, "Block not found"));
    }
    Ok(ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugs_like_ts() {
        assert_eq!(role_slug("  Team lead "), "team-lead");
        assert_eq!(role_slug("--A&&B--"), "a-b");
        assert_eq!(role_slug("Ünïcode"), "n-code");
        assert_eq!(role_slug("!!!"), "");
    }

    #[test]
    fn shortcuts_like_ts() {
        assert_eq!(shortcut(" /Thanks ").as_deref(), Some("thanks"));
        assert_eq!(shortcut("_x"), None);
        assert_eq!(shortcut(&"a".repeat(33)), None);
    }

    #[test]
    fn pins_dedupe() {
        assert_eq!(parse_pins(&json!(["a", "b", "a", "", 3])), Some(vec!["a".to_string(), "b".to_string()]));
    }
}
