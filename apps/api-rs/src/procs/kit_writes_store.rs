//! Wave "store settings and platform" (26 Dec): the Home page's own settings (tiles, to-dos),
//! the bug-report dot, the Delivery options app's single-row calls (one option, deletes, the two
//! presets, the collection check), the courier on/off switch, file storage settings and the
//! "Move existing files" job, the theme and hono preview tokens, the server switches the admin
//! shows, shipping profile helpers, two plan & billing writes that only touch the store's own
//! rows, and the public sign-in page switches.
//!
//! Whatever TS words itself (Zod refusals, an env TS would refuse at start-up, a value only TS's
//! parser decides) hands back. Paths TS logs as a change although they only read
//! (`store.serverConfig`, `shipping.profiles.productEntries`, `shipping.profiles.collectionProducts`,
//! `deliveryOptions.collectionTwins`, `honoPreview.token`) write the same activity row TS writes.
use super::bull_writer::{self, Job, P};
use super::kit_writes_a::{back, now, parse_in};
use super::kit_writes_d::uid;
use super::kit_writes_f::not_found;
use super::kit_writes_i::{delivery_installed, profile_entries, save_entry, to_entry};
use super::writes::record_change;
use super::zodish::J;
use super::zparse::safe_parse;
use super::{exec_c, kit, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

fn bad(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn ok_true() -> V {
    V::obj().set("ok", true).build()
}

/// `withoutBlanks(process.env)[k]`: loadEnv drops unset and whitespace-only values (defaults apply).
fn envv(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.trim().is_empty())
}

/// An input that must be a JSON object (`z.object(...)`); anything else is Zod's 400 in TS.
fn obj_in(i: &In) -> R<&Map<String, Value>> {
    i.raw().as_object().ok_or_else(|| back("input: not an object (zod refuses)"))
}

/// `z.string().min(min).max(max)` (no trim), length in UTF-16 units.
fn str_field(o: &Map<String, Value>, k: &str, min: usize, max: usize) -> R<String> {
    match o.get(k) {
        Some(Value::String(s)) => {
            let n = s.encode_utf16().count();
            if n < min || n > max {
                return Err(back(format!("input: {k} length (zod refuses)")));
            }
            Ok(s.clone())
        }
        _ => Err(back(format!("input: {k} (zod refuses)"))),
    }
}

fn is_uuid(s: &str) -> bool {
    super::kit_writes_a::is_uuid(s)
}

/// `z.array(z.uuid()).max(max)`.
fn uuid_list(o: &Map<String, Value>, k: &str, max: usize) -> R<Vec<Uuid>> {
    let Some(Value::Array(a)) = o.get(k) else { return Err(back(format!("input: {k} (zod refuses)"))) };
    if a.len() > max {
        return Err(back(format!("input: {k} too long (zod refuses)")));
    }
    a.iter()
        .map(|x| match x.as_str() {
            Some(s) if is_uuid(s) => uid(s),
            _ => Err(back(format!("input: {k} item (zod refuses)"))),
        })
        .collect()
}

/// `z.uuid()`.
fn uuid_field(o: &Map<String, Value>, k: &str) -> R<Uuid> {
    match o.get(k).and_then(Value::as_str) {
        Some(s) if is_uuid(s) => uid(s),
        _ => Err(back(format!("input: {k} (zod refuses)"))),
    }
}

/// `SETTINGS_SECRET` (TS's `settingsSecret()`); without it api-rs hands back.
fn secret(ctx: &Ctx<'_>) -> R<String> {
    ctx.keys.current.clone().ok_or_else(|| back("no SETTINGS_SECRET"))
}

fn sign_b64url(secret: &str, text: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(text.as_bytes());
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
}

fn store_id(ctx: &Ctx<'_>) -> Uuid {
    ctx.scope.member.store_id
}

// ---- Home (dashboard.setTiles, dashboard.setTodos) -------------------------------------------

/// `dashboard.setTiles`: this member's four Home tiles (`parseHomeTiles`), saved on their member row.
pub async fn dashboard_set_tiles(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = obj_in(&i)?;
    let Some(Value::Array(list)) = o.get("tiles") else { return Err(back("input: tiles (zod refuses)")) };
    if list.len() != 4 || !list.iter().all(|m| m.as_str().is_some_and(|s| super::home::HOME_METRICS.contains(&s))) {
        return Err(back("input: tiles (zod refuses)"));
    }
    let parsed = super::home::parse_home_tiles(Some(&Value::Array(list.clone())));
    let blob = json!(parsed);
    let m = &ctx.scope.member;
    exec_c(
        ctx,
        r#"update "store_member" set "home_tiles" = $1, "updated_at" = $2 where ("store_member"."store_id" = $3 and "store_member"."user_id" = $4)"#,
        &[&blob, &now(), &m.store_id, &m.user_id],
    )
    .await?;
    let out = V::A(parsed.into_iter().map(V::from).collect());
    record_change(ctx, "dashboard.setTiles", &i, &out).await;
    Ok(out)
}

/// `dashboard.setTodos`: the store's hidden Home to-dos (`preferences.homeTodos`, only that key).
pub async fn dashboard_set_todos(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = obj_in(&i)?;
    let todos = super::home::HOME_TODOS;
    let Some(Value::Array(list)) = o.get("hidden") else { return Err(back("input: hidden (zod refuses)")) };
    if list.len() > todos.len() || !list.iter().all(|m| m.as_str().is_some_and(|s| todos.contains(&s))) {
        return Err(back("input: hidden (zod refuses)"));
    }
    let hidden = super::home::parse_home_todos(Some(&json!({ "hidden": list })));
    let parsed = json!({ "hidden": hidden });
    // `${JSON.stringify(parsed)}::jsonb`: sent as text, cast by Postgres.
    let text = parsed.to_string();
    exec_c(
        ctx,
        r#"update "store" set "preferences" = jsonb_set(coalesce("store"."preferences", '{}'::jsonb), '{homeTodos}', $1::text::jsonb, true) where "store"."id" = $2"#,
        &[&text, &store_id(ctx)],
    )
    .await?;
    let out = V::J(parsed);
    record_change(ctx, "dashboard.setTodos", &i, &out).await;
    Ok(out)
}

// ---- Bug reports (bugReports.unreadCount, bugReports.markSeen) -------------------------------

/// `bugReports.unreadCount`: the member's own reports whose status moved since they last looked.
/// Not logged as a change (TS NOT_A_CHANGE).
pub async fn bug_reports_unread(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let row = query_one_c(
        ctx,
        r#"select count(*)::int from "bug_report" where ("bug_report"."reporter_user_id" = $1 and "bug_report"."status_changed_at" > coalesce("bug_report"."reporter_seen_at", "bug_report"."created_at"))"#,
        &[&ctx.scope.member.user_id],
    )
    .await?;
    let n: i32 = row.get(0);
    Ok(V::obj().set("count", n as i64).build())
}

/// `bugReports.markSeen`: every report of the member's marked seen now. Not logged (NOT_A_CHANGE).
pub async fn bug_reports_mark_seen(ctx: &Ctx<'_>, _i: In) -> R<V> {
    exec_c(ctx, r#"update "bug_report" set "reporter_seen_at" = $1 where "bug_report"."reporter_user_id" = $2"#, &[&now(), &ctx.scope.member.user_id]).await?;
    Ok(ok_true())
}

// ---- Delivery options --------------------------------------------------------------------------

/// `loadDeliveryConfig(...).options`: the rows that still parse, in order.
pub(super) async fn delivery_options(ctx: &Ctx<'_>) -> R<Vec<Value>> {
    // rust-api-ok: the store's delivery options (a few dozen at most), as loadDeliveryConfig reads them
    let rows = query_c(ctx, r#"select "id", "name", "config", "position" from "delivery_option" order by "delivery_option"."position" asc, "delivery_option"."id" asc"#, &[]).await?;
    let mut out = Vec::new();
    for r in &rows {
        let e = to_entry(zprog!("dopt_option"), &r.get::<_, String>(1), &r.get::<_, Value>(2), r.get(0), r.get(3))?;
        if !e.is_null() {
            out.push(e);
        }
    }
    Ok(out)
}

/// `loadDeliveryConfig(...).rules`: the product route rules that still parse, in order.
pub(super) async fn delivery_rules(ctx: &Ctx<'_>) -> R<Vec<Value>> {
    // rust-api-ok: the store's route rules (a few dozen at most), as loadDeliveryConfig reads them
    let rows = query_c(ctx, r#"select "id", "name", "config", "position" from "delivery_route_rule" order by "delivery_route_rule"."position" asc, "delivery_route_rule"."id" asc"#, &[]).await?;
    let mut out = Vec::new();
    for r in &rows {
        let e = to_entry(zprog!("dopt_route_rule"), &r.get::<_, String>(1), &r.get::<_, Value>(2), r.get(0), r.get(3))?;
        if !e.is_null() {
            out.push(e);
        }
    }
    Ok(out)
}

/// `deliveryOptions.option`: one option as the editor opens it. A read TS keeps out of the log.
pub async fn dopt_option(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = obj_in(&i)?;
    let id = uuid_field(o, "id")?;
    delivery_installed(ctx).await?;
    let want = id.to_string();
    match delivery_options(ctx).await?.into_iter().find(|e| e.get("id").and_then(Value::as_str) == Some(want.as_str())) {
        Some(e) => Ok(V::J(e)),
        None => Err(not_found("This delivery option no longer exists.")),
    }
}

async fn dopt_delete(ctx: &Ctx<'_>, i: In, path: &str, sql: &str) -> R<V> {
    let o = obj_in(&i)?;
    let id = uuid_field(o, "id")?;
    delivery_installed(ctx).await?;
    exec_c(ctx, sql, &[&id]).await?;
    let out = ok_true();
    record_change(ctx, path, &i, &out).await;
    Ok(out)
}

/// `deliveryOptions.deleteOption`.
pub async fn dopt_delete_option(ctx: &Ctx<'_>, i: In) -> R<V> {
    dopt_delete(ctx, i, "deliveryOptions.deleteOption", r#"delete from "delivery_option" where "delivery_option"."id" = $1"#).await
}

/// `deliveryOptions.deleteRule`.
pub async fn dopt_delete_rule(ctx: &Ctx<'_>, i: In) -> R<V> {
    dopt_delete(ctx, i, "deliveryOptions.deleteRule", r#"delete from "delivery_route_rule" where "delivery_route_rule"."id" = $1"#).await
}

/// `deliveryOptions.deleteRouteSetting`: by key (`z.string().min(1).max(160)`).
pub async fn dopt_delete_route_setting(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = obj_in(&i)?;
    let key = str_field(o, "key", 1, 160)?;
    delivery_installed(ctx).await?;
    exec_c(ctx, r#"delete from "delivery_route_setting" where "delivery_route_setting"."key" = $1"#, &[&key]).await?;
    let out = ok_true();
    record_change(ctx, "deliveryOptions.deleteRouteSetting", &i, &out).await;
    Ok(out)
}

/// `deliveryOptions.addPreset`: Standard (cheapest) and Express (fastest, prepaid), each added
/// last (`PRESET_OPTIONS`, parsed by DeliveryOptionInputSchema like TS does at load).
pub async fn dopt_add_preset(ctx: &Ctx<'_>, i: In) -> R<V> {
    delivery_installed(ctx).await?;
    let presets = [
        json!({ "name": "Standard", "speed": "standard", "strategy": "cheapest" }),
        json!({ "name": "Express", "speed": "express", "strategy": "fastest", "cod": { "mode": "prepaid_only" } }),
    ];
    let mut out = Vec::new();
    for raw in presets {
        let Some(parsed) = safe_parse(zprog!("dopt_option"), &raw).map_err(back)? else {
            return Err(back("preset refused by the option program"));
        };
        let (_, saved) = save_entry(ctx, "delivery_option", zprog!("dopt_option"), None, &parsed, "This delivery option no longer exists.").await?;
        out.push(V::J(saved));
    }
    let out = V::A(out);
    record_change(ctx, "deliveryOptions.addPreset", &i, &out).await;
    Ok(out)
}

/// `twinKey`: "Glass pads", "glasspads" and "Glasspad" read the same.
fn twin_key(title: &str) -> String {
    let kept: String = title.to_lowercase().chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || ('\u{0900}'..='\u{097F}').contains(c)).collect();
    kept.strip_suffix('s').map(str::to_string).unwrap_or(kept)
}

/// `deliveryOptions.collectionTwins` (`loadCollectionTwins`): collections named like one a
/// collection rule targets that the rule leaves out, with how many products it misses.
pub async fn dopt_collection_twins(ctx: &Ctx<'_>, i: In) -> R<V> {
    delivery_installed(ctx).await?;
    let rules = delivery_rules(ctx).await?;
    let kind = |r: &Value| r.get("target").and_then(|t| t.get("kind")).and_then(Value::as_str).map(str::to_string);
    let mut out: Vec<Value> = Vec::new();
    if rules.iter().any(|r| kind(r).as_deref() == Some("collections")) {
        // rust-api-ok: the store's collections, as loadCollectionTwins reads them (same unordered select)
        let collections: Vec<(String, String)> = query_c(ctx, r#"select "id", "title" from "collection""#, &[]).await?.iter().map(|r| (r.get::<_, Uuid>(0).to_string(), r.get(1))).collect();
        // rust-api-ok: every collection membership of the store, as loadCollectionTwins reads them
        let rows = query_c(ctx, r#"select "collection_id", "product_id" from "collection_product""#, &[]).await?;
        let mut members: Vec<(String, Vec<String>)> = Vec::new();
        for r in &rows {
            let c = r.get::<_, Uuid>(0).to_string();
            let p = r.get::<_, Uuid>(1).to_string();
            match members.iter_mut().find(|(k, _)| *k == c) {
                Some((_, set)) => {
                    if !set.contains(&p) {
                        set.push(p);
                    }
                }
                None => members.push((c, vec![p])),
            }
        }
        let of = |c: &str| members.iter().find(|(k, _)| k == c).map(|(_, s)| s.clone()).unwrap_or_default();
        for rule in &rules {
            if rule.get("enabled").and_then(Value::as_bool) != Some(true) || kind(rule).as_deref() != Some("collections") {
                continue;
            }
            let named: Vec<String> = rule.get("target").and_then(|t| t.get("values")).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
            let covered: Vec<String> = named.iter().flat_map(|id| of(id)).collect();
            for (rid, rtitle) in collections.iter().filter(|(id, _)| named.contains(id)) {
                let key = twin_key(rtitle);
                for (oid, otitle) in &collections {
                    if named.contains(oid) || twin_key(otitle) != key {
                        continue;
                    }
                    let missing = of(oid).iter().filter(|p| !covered.contains(p)).count();
                    if missing == 0 {
                        continue;
                    }
                    out.push(json!({
                        "ruleId": rule.get("id").cloned().unwrap_or(Value::Null),
                        "ruleName": rule.get("name").cloned().unwrap_or(Value::Null),
                        "ruled": { "id": rid, "title": rtitle },
                        "other": { "id": oid, "title": otitle },
                        "missing": missing,
                    }));
                }
            }
        }
    }
    let out = V::J(Value::Array(out));
    record_change(ctx, "deliveryOptions.collectionTwins", &i, &out).await;
    Ok(out)
}

// ---- Couriers (store.setCourierActive) -------------------------------------------------------

/// `store.setCourierActive`: a connected courier switched off (no new work; its login stays) or
/// on. Only `inactive` changes; the stored blob is written back as it was read.
pub async fn set_courier_active(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = obj_in(&i)?;
    let id = str_field(o, "providerId", 1, 60)?;
    let Some(Value::Bool(active)) = o.get("active").cloned() else { return Err(back("input: active (zod refuses)")) };
    let row = query_one_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1 for update"#, &[&store_id(ctx)]).await?;
    let raw: Option<Value> = row.get(0);
    let settings = super::shipping_settings::parse_shipping_settings(raw.as_ref()).to_value();
    let list = |k: &str| -> Vec<String> { settings.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default() };
    let registry = super::orders_get::Registry(kit::installed(ctx).await?);
    if !list("enabled").contains(&id) || registry.get(&id).is_none() {
        return Err(bad("Connect this courier first."));
    }
    let inactive = list("inactive");
    let out = V::obj().set("active", active).build();
    if inactive.contains(&id) == !active {
        // TS's activity middleware logs the call even when nothing changes.
        record_change(ctx, "store.setCourierActive", &i, &out).await;
        return Ok(out);
    }
    let mut next: Vec<String> = inactive.into_iter().filter(|x| *x != id).collect();
    if !active {
        next.push(id.clone());
    }
    let mut blob = match raw {
        None | Some(Value::Null) => Map::new(),
        Some(Value::Object(m)) => m,
        Some(_) => return Err(back("store.shipping is not an object (JS spread)")),
    };
    blob.insert("inactive".into(), json!(next));
    exec_c(ctx, r#"update "store" set "shipping" = $1 where "store"."id" = $2"#, &[&Value::Object(blob), &store_id(ctx)]).await?;
    record_change(ctx, "store.setCourierActive", &i, &out).await;
    Ok(out)
}

// ---- Theme and preview tokens ----------------------------------------------------------------

/// `store.getTheme`: the live theme's settings and a one-hour preview token for the live theme
/// (`<exp>.<sig>`). A store with no live theme yet hands back (`ensureMainTheme` creates one).
pub async fn get_theme(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let secret = secret(ctx)?;
    let Some(row) = query_opt_c(ctx, r#"select "settings" from "theme" where "theme"."role" = 'main'"#, &[]).await? else {
        return Err(back("getTheme: no live theme (ensureMainTheme creates one)"));
    };
    let raw: Value = row.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let theme = super::kit_writes_content3::parse_theme(&raw)?;
    let exp = now().timestamp() + 60 * 60;
    let sig = sign_b64url(&secret, &format!("theme-preview:{}:{exp}", store_id(ctx)));
    Ok(V::obj().set("theme", V::J(theme)).set("previewToken", format!("{exp}.{sig}")).build())
}

/// `honoPreview.token`: the owner's one-hour link for the faster product pages.
pub async fn hono_preview_token(ctx: &Ctx<'_>, i: In) -> R<V> {
    if !ctx.scope.is_owner {
        return Err(Out::Err(RpcError::new("FORBIDDEN", 403, "Only the store owner can preview this")));
    }
    let secret = secret(ctx)?;
    let exp = now().timestamp() + 60 * 60;
    let sig = sign_b64url(&secret, &format!("hono-preview:{}:{exp}", store_id(ctx)));
    let out = V::obj().set("token", format!("{exp}.{sig}")).build();
    record_change(ctx, "honoPreview.token", &i, &out).await;
    Ok(out)
}

// ---- Server switches (store.serverConfig) ----------------------------------------------------

/// The env `flag` schema: blank or unset is false; anything but true/false/1/0/yes/no makes TS
/// refuse to start (hand back).
fn env_flag(k: &str) -> R<bool> {
    let v = envv(k).unwrap_or_else(|| "false".into());
    match v.trim().to_lowercase().as_str() {
        "true" | "1" | "yes" => Ok(true),
        "false" | "0" | "no" => Ok(false),
        _ => Err(back(format!("{k}: a value loadEnv refuses"))),
    }
}

/// `store.serverConfig`: the bug-report switch for everyone, and for `settings.read` holders the
/// admin address and the DNS records a custom domain points at.
pub async fn server_config(ctx: &Ctx<'_>, i: In) -> R<V> {
    let bug_reports = env_flag("BUG_REPORTS_ENABLED")?;
    let settings = ctx.scope.can("settings.read");
    let admin = envv("ADMIN_URL").unwrap_or_else(|| "http://localhost:3200".into());
    if url::Url::parse(&admin).is_err() {
        return Err(back("ADMIN_URL: a value loadEnv refuses"));
    }
    let provider = envv("DOMAIN_PROVIDER").unwrap_or_else(|| "dev".into());
    if !["dev", "dns", "cloudflare"].contains(&provider.as_str()) {
        return Err(back("DOMAIN_PROVIDER: a value loadEnv refuses"));
    }
    let a_record = envv("STOREFRONT_A_RECORD").unwrap_or_else(|| "192.0.2.10".into());
    if a_record.parse::<std::net::Ipv4Addr>().is_err() || a_record.split('.').any(|p| p.len() > 1 && p.starts_with('0')) {
        return Err(back("STOREFRONT_A_RECORD: a value loadEnv refuses"));
    }
    let cname = envv("STOREFRONT_CNAME_TARGET").unwrap_or_else(|| "shops.waimers.localhost".into());
    if cname.encode_utf16().count() < 3 {
        return Err(back("STOREFRONT_CNAME_TARGET: a value loadEnv refuses"));
    }
    let out = V::obj()
        .set("bugReports", bug_reports)
        .set("adminUrl", if settings { V::S(admin) } else { V::Null })
        .set(
            "domains",
            if settings {
                V::obj()
                    .set("apexRedirectOnly", provider == "cloudflare")
                    .set("targets", V::obj().set("aRecord", a_record).set("cnameTarget", cname).build())
                    .build()
            } else {
                V::Null
            },
        )
        .build();
    record_change(ctx, "store.serverConfig", &i, &out).await;
    Ok(out)
}

// ---- File storage ----------------------------------------------------------------------------

/// `z.number().int().min(0)`.
fn int0(v: Option<&Value>) -> bool {
    v.and_then(Value::as_f64).is_some_and(|n| n >= 0.0 && n.fract() == 0.0 && n <= 9_007_199_254_740_991.0)
}

/// `StorageMigrationSchema.parse` (unknown keys dropped, schema order); None when it refuses.
fn parse_migration(v: &Value) -> Option<Value> {
    let m = v.as_object()?;
    let is_s = |k: &str| m.get(k).is_some_and(Value::is_string);
    let ok = m.get("targetProviderId").and_then(Value::as_str).is_some_and(|t| !t.is_empty())
        && m.get("status").and_then(Value::as_str).is_some_and(|t| ["running", "done", "failed"].contains(&t))
        && int0(m.get("total"))
        && int0(m.get("done"))
        && int0(m.get("failed"))
        && is_s("startedAt")
        && is_s("updatedAt")
        && m.get("error").is_none_or(Value::is_string);
    if !ok {
        return None;
    }
    let mut out = Map::new();
    for k in ["targetProviderId", "status", "total", "done", "failed", "startedAt", "updatedAt", "error"] {
        if let Some(x) = m.get(k) {
            out.insert(k.into(), x.clone());
        }
    }
    Some(Value::Object(out))
}

/// `parseStorageSettings(raw)`: `{ enabled, providers, migration }`, the defaults when it refuses.
pub(super) fn parse_storage(raw: &Value) -> Value {
    let default = || json!({ "enabled": [], "providers": {}, "migration": null });
    let Some(o) = raw.as_object() else { return default() };
    let enabled = match o.get("enabled") {
        None => json!([]),
        Some(Value::Array(a)) if a.iter().all(|x| x.as_str().is_some_and(|s| !s.is_empty())) => Value::Array(a.clone()),
        _ => return default(),
    };
    let providers = match o.get("providers") {
        None => json!({}),
        Some(Value::Object(p)) if p.values().all(|c| c.as_object().is_some_and(|f| f.values().all(Value::is_string))) => Value::Object(p.clone()),
        _ => return default(),
    };
    let migration = match o.get("migration") {
        None | Some(Value::Null) => Value::Null,
        Some(m) => match parse_migration(m) {
            Some(v) => v,
            None => return default(),
        },
    };
    json!({ "enabled": enabled, "providers": providers, "migration": migration })
}

fn js_truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// `effectiveStorageSettings(store.storage, process.env)` with its migration kept.
fn effective_storage(raw: Option<&Value>) -> Value {
    let saved = raw.filter(|r| js_truthy(r)).map(parse_storage);
    if let Some(s) = &saved {
        if s.get("enabled").and_then(Value::as_array).is_some_and(|a| !a.is_empty()) {
            return s.clone();
        }
    }
    let d = super::storage::env_defaults();
    let migration = saved.as_ref().and_then(|s| s.get("migration")).cloned().unwrap_or(Value::Null);
    json!({ "enabled": d.enabled, "providers": Value::Object(d.providers), "migration": migration })
}

/// The settings in `storageSettingsSchema`'s key order (`enabled`, `providers`, `migration`): a
/// `serde_json` object sorts its keys, which would put `migration` before `providers`.
fn storage_j(v: &Value) -> J {
    let part = |k: &str| J::from_value(v.get(k).unwrap_or(&Value::Null));
    J::Obj(vec![("enabled".into(), part("enabled")), ("providers".into(), part("providers")), ("migration".into(), part("migration"))])
}

async fn storage_row(ctx: &Ctx<'_>) -> R<(Option<Value>, Vec<String>)> {
    let row = query_opt_c(ctx, r#"select "apps", "storage" from "store" where "store"."id" = $1"#, &[&store_id(ctx)]).await?;
    let apps: Option<Value> = row.as_ref().and_then(|r| r.get(0));
    let storage: Option<Value> = row.as_ref().and_then(|r| r.get(1));
    Ok((storage, super::dashboard::apps_installed(apps.as_ref())))
}

/// `availableProviders(registry)` (as settings_reads writes it).
fn available(reg: &[&Value]) -> V {
    V::A(
        reg.iter()
            .map(|f| {
                let mut o = Map::new();
                o.insert("id".into(), f["id"].clone());
                o.insert("label".into(), f["label"].clone());
                o.insert("fields".into(), f["fields"].clone());
                if let Some(c) = f.get("credentialsFrom").filter(|c| c.as_str().is_some_and(|s| !s.is_empty())) {
                    o.insert("credentialsFrom".into(), c.clone());
                }
                V::J(Value::Object(o))
            })
            .collect(),
    )
}

/// `store.storageMigrationStatus`: the running "Move existing files" job, or null.
pub async fn storage_migration_status(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (raw, _) = storage_row(ctx).await?;
    Ok(V::J(effective_storage(raw.as_ref()).get("migration").cloned().unwrap_or(Value::Null)))
}

/// `store.getStorage`: the storage settings masked (`presentProviderSettings` over the
/// installed storage apps) and the providers the store can pick.
pub async fn get_storage(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let (raw, installed) = storage_row(ctx).await?;
    let reg = super::settings_reads::registry("storage", &installed);
    let shown = super::settings_reads::present(ctx, storage_j(&effective_storage(raw.as_ref())), &reg)?;
    Ok(V::obj().set("settings", V::J(shown.to_value())).set("available", available(&reg)).build())
}

/// `store.updateStorage`: masked secrets kept, every enabled provider checked, secrets encrypted;
/// answered with the (effective) settings masked.
pub async fn update_storage(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_store_update_storage"), &i)?;
    let (raw, installed) = storage_row(ctx).await?;
    let current = effective_storage(raw.as_ref());
    let reg = super::settings_reads::registry("storage", &installed);
    let next = super::kit_batch15::prepare_providers(ctx, input, &current, &reg, "storage provider")?;
    let saved = query_opt_c(ctx, r#"update "store" set "storage" = $1 where "store"."id" = $2 returning "storage""#, &[&next, &store_id(ctx)]).await?;
    let out = match saved {
        Some(r) => {
            let blob: Option<Value> = r.get(0);
            V::J(super::settings_reads::present(ctx, storage_j(&effective_storage(blob.as_ref())), &reg)?.to_value())
        }
        None => V::Null,
    };
    record_change(ctx, "store.updateStorage", &i, &out).await;
    Ok(out)
}

/// `store.migrateStorage`: queues the core plugin's `migrateStorage` job (one per target).
pub async fn migrate_storage(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = obj_in(&i)?;
    let target = str_field(o, "targetProviderId", 1, usize::MAX)?;
    let (_, installed) = storage_row(ctx).await?;
    let reg = super::settings_reads::registry("storage", &installed);
    if !reg.iter().any(|f| f["id"] == target.as_str()) {
        return Err(bad(&format!("Unknown storage provider \"{target}\"")));
    }
    if !bull_writer::configured() {
        return Err(back("no BullMQ connection (TS queues the job)"));
    }
    let sid = store_id(ctx).to_string();
    let data_json = json!({ "storeId": sid, "pluginId": "core", "name": "migrateStorage", "data": { "targetProviderId": target } }).to_string();
    let job_id = format!("{sid}:core:migrateStorage-{}", target.replace(':', "-"));
    let opts = vec![
        ("jobId", P::s(job_id.clone())),
        ("attempts", P::n(3)),
        ("backoff", P::Map(vec![("type".into(), P::s("exponential")), ("delay".into(), P::n(5000))])),
        ("removeOnComplete", P::Bool(true)),
    ];
    bull_writer::add(Job { queue: "{apps}-jobs", name: "core:migrateStorage", data_json, job_id, delay: 0, opts }).await;
    let out = ok_true();
    record_change(ctx, "store.migrateStorage", &i, &out).await;
    Ok(out)
}

// ---- Shipping profiles and zones -------------------------------------------------------------

/// `shipping.profiles.productEntries` (`profileProductEntries`).
pub async fn profile_product_entries(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = obj_in(&i)?;
    let profile = match o.get("profileId") {
        Some(Value::Null) => None,
        Some(Value::String(s)) if is_uuid(s) => Some(uid(s)?),
        _ => return Err(back("input: profileId (zod refuses)")),
    };
    let ids = uuid_list(o, "productIds", 200)?;
    let out = V::J(profile_entries(ctx, profile, &ids).await?);
    record_change(ctx, "shipping.profiles.productEntries", &i, &out).await;
    Ok(out)
}

/// `shipping.profiles.collectionProducts` (`collectionProductIds`): the same `select distinct`.
pub async fn profile_collection_products(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = obj_in(&i)?;
    let ids = uuid_list(o, "collectionIds", 50)?;
    let out = if ids.is_empty() {
        V::A(vec![])
    } else {
        let marks: Vec<String> = (1..=ids.len()).map(|n| format!("${n}")).collect();
        // rust-api-ok: at most 50 placeholders, Drizzle's own `in (...)` shape
        let sql = format!(r#"select distinct "product_id" from "collection_product" where "collection_product"."collection_id" in ({})"#, marks.join(", "));
        let params: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = ids.iter().map(|u| u as &(dyn tokio_postgres::types::ToSql + Sync)).collect();
        V::A(query_c(ctx, &sql, &params).await?.iter().map(|r| V::S(r.get::<_, Uuid>(0).to_string())).collect())
    };
    record_change(ctx, "shipping.profiles.collectionProducts", &i, &out).await;
    Ok(out)
}

/// `shipping.zones.couriers` (`abroadCouriers`): the active courier apps that ship abroad.
pub async fn zone_couriers(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let registry = super::orders_get::Registry(kit::installed(ctx).await?);
    let raw = query_opt_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1"#, &[&store_id(ctx)]).await?;
    let raw: Option<Value> = raw.and_then(|r| r.get(0));
    let settings = super::shipping_settings::parse_shipping_settings(raw.as_ref()).to_value();
    let list = |k: &str| -> Vec<String> { settings.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default() };
    let inactive = list("inactive");
    let mut out = Vec::new();
    for id in list("enabled").into_iter().filter(|id| !inactive.contains(id)) {
        if let Some((label, caps)) = registry.get(&id) {
            if caps.contains(&"international") {
                out.push(V::obj().set("id", id).set("label", label).build());
            }
        }
    }
    Ok(V::A(out))
}

// ---- Plan & billing (own rows only) ----------------------------------------------------------

/// `billing.stopApp` (`stopAppRenewal`): the app's open bills stop renewing.
pub async fn billing_stop_app(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = obj_in(&i)?;
    let plugin = str_field(o, "pluginId", 1, 80)?;
    exec_c(
        ctx,
        r#"update "app_purchase" set "status" = 'cancelled' where ("app_purchase"."store_id" = $1 and "app_purchase"."plugin_id" = $2 and "app_purchase"."status" in ('active', 'due'))"#,
        &[&store_id(ctx), &plugin],
    )
    .await?;
    let out = ok_true();
    record_change(ctx, "billing.stopApp", &i, &out).await;
    Ok(out)
}

/// `billing.keepPlan` (`keepCurrentPlan`): a planned plan change is dropped.
pub async fn billing_keep_plan(ctx: &Ctx<'_>, i: In) -> R<V> {
    exec_c(ctx, r#"update "store_plan" set "next_plan" = null, "updated_at" = $1 where "store_plan"."store_id" = $2"#, &[&now(), &store_id(ctx)]).await?;
    let out = ok_true();
    record_change(ctx, "billing.keepPlan", &i, &out).await;
    Ok(out)
}

// ---- Sign-in page (signInPage.options, public) -----------------------------------------------

/// zod v4's `z.email()` pattern.
fn zod_email(s: &str) -> bool {
    regex::Regex::new(r"^[A-Za-z0-9_'+\-\.]*[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$").expect("email re").is_match(s) && !s.starts_with('.') && !s.contains("..")
}

/// `signInPage.options` (a `base` procedure: no session, no store): whether Google sign-in is
/// set up, and the SHA-256 of the app-store reviewer's address. An env loadEnv would refuse
/// hands back.
pub fn sign_in_page_options() -> Out {
    let opt = envv;
    let google = opt("MERCHANT_GOOGLE_CLIENT_ID").is_some() && opt("MERCHANT_GOOGLE_CLIENT_SECRET").is_some();
    let email = opt("REVIEWER_LOGIN_EMAIL");
    let password = opt("REVIEWER_LOGIN_PASSWORD");
    if email.as_deref().is_some_and(|e| !zod_email(e)) {
        return Out::Fallback("REVIEWER_LOGIN_EMAIL: a value loadEnv refuses".into());
    }
    if password.as_deref().is_some_and(|p| p.encode_utf16().count() < 20) {
        return Out::Fallback("REVIEWER_LOGIN_PASSWORD: a value loadEnv refuses".into());
    }
    let hash = match (email, password) {
        (Some(e), Some(_)) => {
            if !e.is_ascii() {
                return Out::Fallback("reviewer email not ASCII (toLowerCase)".into());
            }
            let digest = Sha256::digest(e.to_ascii_lowercase().as_bytes());
            V::S(digest.iter().map(|b| format!("{b:02x}")).collect())
        }
        _ => V::Null,
    };
    Out::Ok(V::obj().set("google", google).set("reviewerHash", hash).build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn twin_keys() {
        assert_eq!(twin_key("Glass pads"), "glasspad");
        assert_eq!(twin_key("glasspads"), "glasspad");
        assert_eq!(twin_key("Glasspad"), "glasspad");
    }

    #[test]
    fn storage_parse() {
        let v = parse_storage(&json!({ "enabled": ["r2"], "providers": { "r2": { "bucket": "b" } }, "x": 1 }));
        assert_eq!(v, json!({ "enabled": ["r2"], "providers": { "r2": { "bucket": "b" } }, "migration": null }));
        assert_eq!(parse_storage(&json!({ "enabled": [1] })), json!({ "enabled": [], "providers": {}, "migration": null }));
    }
}
