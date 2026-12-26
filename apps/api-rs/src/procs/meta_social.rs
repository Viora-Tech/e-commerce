//! The Social posting app (`social.*`; packages/api/src/routers/social.ts over
//! packages/plugin-social/src/{settings,accounts,connect,queue,automations,auto-post,posts,
//! x-keys,x-assisted,x-intent}.ts): the Meta popup's facts, accounts, the queue (edit, retry,
//! cancel, approve, mark posted on X), the store-wide switches and X keys, and the automations
//! list. `social.stats` is in kit_batch4.rs. Left on TS: `connect` (swaps the popup's code with
//! Meta), `postNow` / `createPost` (product facts, storefront links and the image job),
//! `captionPreview` (AI), `saveAutomation` (its window refine) and `settings` (the live theme's
//! logo).
use super::kit_writes_a::{parse_in, uuid_at};
use super::kit_writes_apps1::{lock_apps, put_app};
use super::tables::{SOCIAL_ACCOUNT, SOCIAL_AUTOMATION, SOCIAL_POST, SOCIAL_POST_TARGET};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;
use tokio_postgres::Row;
use uuid::Uuid;

const ID: &str = "social";
const ROUTINE_MAX_PER_DAY: i64 = 3;
const SOCIAL_PERMISSIONS: [&str; 6] = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "instagram_basic", "instagram_content_publish", "business_management"];

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn precondition(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

fn not_found(msg: &str) -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, msg))
}

/// `socialMessage(code)` (English) for the codes these procedures write or answer with.
fn message(code: &str) -> &'static str {
    match code {
        "account_removed" => "The account was disconnected, not posted",
        "token_invalid" => "Facebook access ended. Connect the account again.",
        "not_configured" => "Social posting is not set up on this platform yet.",
        _ => "",
    }
}

/// `refuse(code)`: 412 with the message and `{ code }`.
fn refuse(code: &str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, message(code)).with_data(json!({ "code": code })))
}

fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

fn trim(s: &str) -> &str {
    super::mo_values::js_trim(s)
}

fn enum_or(v: Option<&Value>, vals: &[&str], dflt: &str) -> Value {
    match v.and_then(Value::as_str) {
        Some(s) if vals.contains(&s) => json!(s),
        _ => json!(dflt),
    }
}

fn bool_or(v: Option<&Value>, dflt: bool) -> Value {
    json!(v.and_then(Value::as_bool).unwrap_or(dflt))
}

/// `parseSocialSettings(raw)`: each field on its own, a broken one back to its default.
fn parse_settings(raw: &Value) -> Value {
    let o = if raw.is_object() { raw.clone() } else { json!({}) };
    let g = |k: &str| o.get(k);
    let brand = match g("brandVoice").and_then(Value::as_str) {
        Some(s) if len16(trim(s)) <= 500 => json!(trim(s)),
        _ => json!(""),
    };
    let tags = match g("defaultHashtags").and_then(Value::as_array) {
        Some(a) if a.len() <= 30 => {
            let t: Option<Vec<Value>> = a
                .iter()
                .map(|x| x.as_str().map(trim).filter(|s| !s.is_empty() && len16(s) <= 60).map(|s| json!(s)))
                .collect();
            t.map(Value::Array).unwrap_or(json!([]))
        }
        _ => json!([]),
    };
    let x_id = match g("xClientId") {
        Some(Value::String(s)) if !trim(s).is_empty() && len16(trim(s)) <= 200 => json!(trim(s)),
        _ => Value::Null,
    };
    let x_secret = match g("xClientSecretEnc") {
        Some(Value::String(s)) if !s.is_empty() && len16(s) <= 2000 => json!(s),
        _ => Value::Null,
    };
    let connected = match g("connectedAccounts").and_then(Value::as_f64) {
        Some(n) if n.is_finite() && n.fract() == 0.0 && n >= 0.0 && n <= 9_007_199_254_740_991.0 => json!(n as i64),
        _ => json!(0),
    };
    let problem = match g("problem") {
        Some(Value::String(s)) if len16(s) <= 300 => json!(s),
        _ => Value::Null,
    };
    json!({
        "brandVoice": brand,
        "language": enum_or(g("language"), &["en", "hi", "hinglish"], "en"),
        "defaultHashtags": tags,
        "utm": bool_or(g("utm"), true),
        "approveFirst": bool_or(g("approveFirst"), false),
        "tone": enum_or(g("tone"), &["friendly", "playful", "premium", "informative"], "friendly"),
        "bestTime": bool_or(g("bestTime"), true),
        "xClientId": x_id,
        "xClientSecretEnc": x_secret,
        "connectedAccounts": connected,
        "problem": problem,
    })
}

/// `publicSocialSettings`: the X secret only as "saved".
fn public_settings(s: &Value) -> V {
    let mut o = s.as_object().cloned().unwrap_or_default();
    let saved = o.shift_remove("xClientSecretEnc").is_some_and(|v| !v.is_null());
    o.insert("xSecretSaved".into(), json!(saved));
    V::J(Value::Object(o))
}

/// The router's `installed`: the settings, after checking the store installed the app.
async fn installed(ctx: &Ctx<'_>) -> R<Value> {
    let (on, raw) = super::kit_batch4::app_entry(ctx, ID).await?;
    if !on {
        return Err(precondition("Install the Social posting app first"));
    }
    Ok(parse_settings(&raw))
}

/// `patchSocialSettings(tx, storeId, patch)`, holding the `store.apps` lock.
async fn patch_settings(ctx: &Ctx<'_>, patch: &[(&str, Value)]) -> R<Value> {
    let apps = lock_apps(ctx).await?;
    let current = apps.get("settings").and_then(|s| s.get(ID)).cloned().unwrap_or(Value::Null);
    let mut merged = parse_settings(&current);
    for (k, v) in patch {
        merged[*k] = v.clone();
    }
    let next = parse_settings(&merged);
    put_app(ctx, apps, ID, next.clone()).await?;
    Ok(next)
}

/// `refreshSocialSetup`: connected accounts and any account that lost access, for `setupState`.
async fn refresh_setup(ctx: &Ctx<'_>) -> R<()> {
    let rows = query_c(ctx, r#"select "status", "status_message" from "social_account""#, &[]).await?;
    let connected = rows.iter().filter(|r| r.get::<_, String>(0) == "connected").count() as i64;
    let broken: Vec<Option<String>> = rows.iter().filter(|r| r.get::<_, String>(0) != "connected").map(|r| r.get::<_, Option<String>>(1)).collect();
    if broken.windows(2).any(|w| w[0] != w[1]) {
        return Err(hand_back("several accounts lost access with different messages (TS picks the first row)"));
    }
    let problem = match broken.first() {
        Some(m) => json!(m.clone().unwrap_or_else(|| "An account needs connecting again".into())),
        None => Value::Null,
    };
    patch_settings(ctx, &[("connectedAccounts", json!(connected)), ("problem", problem)]).await?;
    Ok(())
}

/// `postStatusFrom(targets, current)`.
fn post_status_from(targets: &[String], current: &str) -> String {
    let live: Vec<&str> = targets.iter().map(String::as_str).filter(|t| *t != "cancelled").collect();
    if live.is_empty() {
        return if targets.is_empty() { current.to_string() } else { "cancelled".into() };
    }
    if live.iter().any(|t| matches!(*t, "scheduled" | "publishing" | "ready_manual")) {
        let started = live.iter().any(|t| *t != "scheduled") || current == "publishing";
        if !started && (current == "draft" || current == "needs_approval") {
            return current.to_string();
        }
        return if started { "publishing".into() } else { "scheduled".into() };
    }
    let published = live.iter().filter(|t| **t == "published").count();
    let failed = live.iter().filter(|t| **t == "failed").count();
    if published == live.len() {
        return "published".into();
    }
    if published > 0 {
        return "partly_failed".into();
    }
    if failed > 0 { "failed".into() } else { "cancelled".into() }
}

/// `rollUpPosts`: each post's status again from its targets.
async fn roll_up(ctx: &Ctx<'_>, post_ids: &[Uuid], now: &DateTime<Utc>) -> R<()> {
    let mut seen: Vec<Uuid> = vec![];
    for id in post_ids {
        if seen.contains(id) {
            continue;
        }
        seen.push(*id);
        let Some(post) = query_opt_c(ctx, r#"select "status" from "social_post" where "social_post"."id" = $1"#, &[id]).await? else { continue };
        let current: String = post.get(0);
        let targets: Vec<String> = query_c(ctx, r#"select "status" from "social_post_target" where "social_post_target"."post_id" = $1"#, &[id]).await?.iter().map(|r| r.get(0)).collect();
        let next = post_status_from(&targets, &current);
        if next != current {
            exec_c(ctx, r#"update "social_post" set "status" = $2, "updated_at" = $3 where "social_post"."id" = $1"#, &[id, &next, now]).await?;
        }
    }
    Ok(())
}

async fn logged(ctx: &Ctx<'_>, path: &str, i: &In, out: V) -> R<V> {
    super::writes::record_change(ctx, path, i, &out).await;
    Ok(out)
}

fn ok() -> V {
    V::obj().set("ok", true).build()
}

fn id_in(i: &In) -> R<Uuid> {
    let input = parse_in(zprog!("in_social_id"), i)?;
    uuid_at(&input, "id")
}

/// `social.connectInfo`: what the admin's `FB.login` needs; `connect` null until the platform's
/// Login for Business configuration exists.
pub async fn connect_info(ctx: &Ctx<'_>, i: In) -> R<V> {
    installed(ctx).await?;
    let env = |k: &str| std::env::var(k).ok().map(|v| trim(&v).to_string()).filter(|s| !s.is_empty());
    let connect = match (env("META_APP_ID"), env("META_APP_SECRET"), env("META_SOCIAL_CONFIG_ID")) {
        (Some(app), Some(_), Some(config)) => V::obj().set("appId", app).set("configId", config).set("version", super::meta_graph::VERSION).build(),
        _ => V::Null,
    };
    let out = V::obj().set("connect", connect).set("permissions", V::J(json!(SOCIAL_PERMISSIONS))).build();
    logged(ctx, "social.connectInfo", &i, out).await
}

/// `publicSocialAccount`: never the token (nor the store id).
fn public_account(r: &Row) -> V {
    let f: Vec<(String, V)> = SOCIAL_ACCOUNT.fields(r).into_iter().filter(|(k, _)| k != "tokenEnc" && k != "storeId").collect();
    V::O(f)
}

/// `social.accounts` (`listSocialAccounts`): connected accounts, oldest first, without tokens.
pub async fn accounts(ctx: &Ctx<'_>, i: In) -> R<V> {
    installed(ctx).await?;
    let cols: Vec<&str> = SOCIAL_ACCOUNT.cols.iter().map(|(_, e)| *e).collect();
    // rust-api-ok: the generated social_account column list plus the sort key
    let sql = format!(r#"select {}, "social_account"."created_at"::text from "social_account" order by "social_account"."created_at""#, cols.join(", "));
    let rows = query_c(ctx, &sql, &[]).await?;
    super::kit_batch8::ties(&rows, SOCIAL_ACCOUNT.cols.len(), "accounts")?;
    let out = V::A(rows.iter().map(public_account).collect());
    logged(ctx, "social.accounts", &i, out).await
}

/// `cancelScheduled`: posts for these accounts will not go, with the reason.
async fn cancel_scheduled(ctx: &Ctx<'_>, account: &Uuid, code: &str, now: &DateTime<Utc>) -> R<()> {
    let rows = query_c(
        ctx,
        r#"update "social_post_target" set "status" = 'cancelled', "error_code" = $2, "error_message" = $3, "updated_at" = $4 where ("social_post_target"."account_id" = $1 and "social_post_target"."status" in ('scheduled', 'publishing', 'ready_manual')) returning "social_post_target"."post_id""#,
        &[account, &code, &message(code), now],
    )
    .await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    roll_up(ctx, &ids, now).await
}

/// `social.disconnect` (`disconnectSocialAccount`): its scheduled posts cancelled, its token dropped.
pub async fn disconnect(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_in(&i)?;
    installed(ctx).await?;
    let now = Utc::now();
    cancel_scheduled(ctx, &id, "account_removed", &now).await?;
    let gone = query_c(ctx, r#"delete from "social_account" where "social_account"."id" = $1 returning "social_account"."id""#, &[&id]).await?;
    let left: i64 = query_c(ctx, r#"select count(*)::int8 from "social_account""#, &[]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    if left == 0 {
        exec_c(ctx, r#"delete from "platform_account" where ("platform_account"."store_id" = $1 and "platform_account"."platform" = 'meta_social')"#, &[&ctx.scope.member.store_id]).await?;
    }
    refresh_setup(ctx).await?;
    if gone.is_empty() {
        return Err(not_found("Account not found"));
    }
    logged(ctx, "social.disconnect", &i, ok()).await
}

/// `social.updatePost` (`updateSocialPost`): the words and time of a post nothing of which has gone out.
pub async fn update_post(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_social_update_post"), &i)?;
    let id = uuid_at(&input, "id")?;
    installed(ctx).await?;
    let refused = || precondition("This post has started going out and can no longer be edited");
    let now = Utc::now();
    let caption = input.get("caption").and_then(Value::as_str).unwrap_or_default().to_string();
    let hashtags: Vec<String> = input.get("hashtags").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
    let captions = input.get("captions").cloned().unwrap_or(json!({}));
    let at_in: Option<DateTime<Utc>> = match input.get("scheduledAt").and_then(Value::as_str) {
        Some(s) => Some(DateTime::parse_from_rfc3339(s).map_err(|_| hand_back("scheduledAt"))?.with_timezone(&Utc)),
        None => None,
    };
    let Some(post) = query_opt_c(ctx, r#"select "status", "scheduled_at" from "social_post" where "social_post"."id" = $1"#, &[&id]).await? else {
        return Err(refused());
    };
    let status: String = post.get(0);
    if !["draft", "needs_approval", "scheduled"].contains(&status.as_str()) {
        return Err(refused());
    }
    let targets = query_c(
        ctx,
        r#"select "social_post_target"."id", "social_post_target"."status", "social_post_target"."due_at", "social_account"."network" from "social_post_target" left join "social_account" on "social_account"."id" = "social_post_target"."account_id" where "social_post_target"."post_id" = $1"#,
        &[&id],
    )
    .await?;
    if targets.iter().any(|t| matches!(t.get::<_, String>(1).as_str(), "publishing" | "published")) {
        return Err(refused());
    }
    let at = at_in.or_else(|| post.get::<_, Option<DateTime<Utc>>>(1)).unwrap_or(now);
    let due = if at > now { at } else { now };
    exec_c(ctx, r#"update "social_post" set "caption" = $2, "hashtags" = $3, "scheduled_at" = $4, "updated_at" = $5 where "social_post"."id" = $1"#, &[&id, &caption, &hashtags, &due, &now]).await?;
    for t in &targets {
        if t.get::<_, String>(1) != "scheduled" {
            continue;
        }
        let tid: Uuid = t.get(0);
        let network: Option<String> = t.get(3);
        let over: Option<String> = network.and_then(|n| captions.get(&n).and_then(Value::as_str).map(str::to_string));
        let due_at: Option<DateTime<Utc>> = t.get::<_, Option<DateTime<Utc>>>(2).map(|_| due);
        exec_c(ctx, r#"update "social_post_target" set "caption_override" = $2, "due_at" = $3, "updated_at" = $4 where "social_post_target"."id" = $1"#, &[&tid, &over, &due_at, &now]).await?;
    }
    logged(ctx, "social.updatePost", &i, ok()).await
}

/// JS `String#trimEnd`.
fn trim_end(s: &str) -> &str {
    s.trim_end_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

fn cp_len(s: &str) -> usize {
    s.chars().count()
}

/// `xIntentText`: the caption cut so text, hashtags and the link fit X's 280.
fn x_intent_text(caption: &str, hashtags: &[String], url: Option<&str>) -> String {
    let room = 280.0 - if url.is_some_and(|u| !u.is_empty()) { 24.0 } else { 0.0 };
    let mut tags: Vec<String> = vec![];
    for t in hashtags {
        let tag = format!("#{}", t.trim_start_matches('#'));
        if len16(&tag) > 1 && !tags.contains(&tag) {
            tags.push(tag);
        }
    }
    let mut kept: Vec<String> = vec![];
    for t in tags {
        let mut line = kept.clone();
        line.push(t.clone());
        if cp_len(&line.join(" ")) as f64 > room / 2.0 {
            break;
        }
        kept.push(t);
    }
    let tag_line = kept.join(" ");
    let caption = trim(caption);
    let caption_room = room as i64 - if tag_line.is_empty() { 0 } else { cp_len(&tag_line) as i64 + if caption.is_empty() { 0 } else { 2 } };
    let cut = if cp_len(caption) as i64 <= caption_room {
        caption.to_string()
    } else if caption_room <= 1 {
        String::new()
    } else {
        let head: String = caption.chars().take((caption_room - 1) as usize).collect();
        format!("{}…", trim_end(&head))
    };
    [cut, tag_line].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n\n")
}

/// `xIntentUrl`.
fn x_intent_url(caption: &str, hashtags: &[String], url: Option<&str>) -> String {
    let mut q = url::form_urlencoded::Serializer::new(String::new());
    q.append_pair("text", &x_intent_text(caption, hashtags, url));
    if let Some(u) = url.filter(|u| !u.is_empty()) {
        q.append_pair("url", u);
    }
    format!("https://x.com/intent/post?{}", q.finish())
}

/// `social.posts` (`listSocialPosts`): one tab or a date range, each post with its accounts' copies.
pub async fn posts(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_social_posts"), &i)?;
    installed(ctx).await?;
    let tab = input.get("tab").and_then(Value::as_str).unwrap_or("scheduled").to_string();
    let limit = input.get("limit").and_then(Value::as_i64).unwrap_or(100);
    let date = |k: &str| -> R<Option<DateTime<Utc>>> {
        match input.get(k).and_then(Value::as_str) {
            Some(s) => Ok(Some(DateTime::parse_from_rfc3339(s).map_err(|_| hand_back(format!("{k} date")))?.with_timezone(&Utc))),
            None => Ok(None),
        }
    };
    let (from, to) = (date("from")?, date("to")?);
    let statuses: Vec<&str> = match tab.as_str() {
        "scheduled" => vec!["draft", "scheduled", "publishing"],
        "needs_approval" => vec!["needs_approval"],
        "published" => vec!["published", "partly_failed"],
        "failed" => vec!["failed", "partly_failed"],
        _ => vec![],
    };
    let all = tab == "all";
    let ahead = matches!(tab.as_str(), "scheduled" | "needs_approval" | "all");
    let dir = if ahead { "asc" } else { "desc" };
    let sql = format!(
        // rust-api-ok: fixed columns; the direction is one of two words; filters are parameters
        r#"select "social_post"."id", "social_post"."status", "social_post"."source", "social_post"."caption", "social_post"."hashtags", "social_post"."link_url", "social_post"."media", "social_post"."scheduled_at", "social_post"."created_at", "social_post"."ai_written", "social_post"."product_id", "product"."title", "social_post"."scheduled_at"::text from "social_post" left join "product" on "product"."id" = "social_post"."product_id" where (case when $1 then "social_post"."status" <> 'cancelled' else "social_post"."status" = any($2) end) and ($3::timestamptz is null or "social_post"."scheduled_at" >= $3) and ($4::timestamptz is null or "social_post"."scheduled_at" < $4) order by "social_post"."scheduled_at" {dir} limit $5"#
    );
    let statuses_s: Vec<String> = statuses.iter().map(|s| s.to_string()).collect();
    let mut rows = query_c(ctx, &sql, &[&all, &statuses_s, &from, &to, &(limit + 1)]).await?;
    // One row past the page, to see a tie at its edge.
    super::kit_batch8::ties(&rows, 12, "posts")?;
    rows.truncate(limit as usize);
    if rows.is_empty() {
        return logged(ctx, "social.posts", &i, V::A(vec![])).await;
    }
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let targets = query_c(
        ctx,
        r#"select "social_post_target"."id", "social_post_target"."post_id", "social_post_target"."account_id", "social_account"."network", "social_account"."name", "social_account"."username", "social_post_target"."status", "social_post_target"."caption_override", "social_post_target"."due_at", "social_post_target"."error_code", "social_post_target"."error_message", "social_post_target"."permalink", "social_post_target"."published_at" from "social_post_target" left join "social_account" on "social_account"."id" = "social_post_target"."account_id" where "social_post_target"."post_id" = any($1)"#,
        &[&ids],
    )
    .await?;
    let first_media = |r: &Row| -> Option<String> { r.get::<_, Value>(6).get(0).and_then(|m| m.get("mediaId")).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string) };
    let mut media_ids: Vec<Uuid> = vec![];
    for r in &rows {
        if let Some(m) = first_media(r) {
            media_ids.push(m.parse().map_err(|_| hand_back("a media id that is not a uuid (TS errors)"))?);
        }
    }
    let mut thumbs: HashMap<Uuid, (V, Option<String>)> = HashMap::new();
    if !media_ids.is_empty() {
        for t in query_c(ctx, r#"select "media"."id", "media"."url", "media"."content_type" from "media" where "media"."id" = any($1)"#, &[&media_ids]).await? {
            thumbs.insert(t.get(0), (super::cell(&t, 1), t.get(2)));
        }
    }
    let names = ["id", "postId", "accountId", "network", "accountName", "username", "status", "captionOverride", "dueAt", "errorCode", "errorMessage", "permalink", "publishedAt"];
    let mut out = vec![];
    for r in &rows {
        let pid: Uuid = r.get(0);
        let caption: String = r.get(3);
        let hashtags: Vec<String> = r.get(4);
        let link: Option<String> = r.get(5);
        let thumb = first_media(r).and_then(|m| m.parse::<Uuid>().ok()).and_then(|m| thumbs.get(&m));
        let mut list = vec![];
        for t in targets.iter().filter(|t| t.get::<_, Uuid>(1) == pid) {
            let mut f: Vec<(String, V)> = names.iter().enumerate().map(|(n, k)| (k.to_string(), super::cell(t, n))).collect();
            let x = if t.get::<_, String>(6) == "ready_manual" {
                let over: Option<String> = t.get(7);
                V::S(x_intent_url(over.as_deref().unwrap_or(&caption), &hashtags, link.as_deref()))
            } else {
                V::Null
            };
            f.push(("xIntentUrl".into(), x));
            list.push(V::O(f));
        }
        let post = V::obj()
            .set("id", super::cell(r, 0))
            .set("status", super::cell(r, 1))
            .set("source", super::cell(r, 2))
            .set("caption", super::cell(r, 3))
            .set("hashtags", super::cell(r, 4))
            .set("linkUrl", super::cell(r, 5))
            .set("media", super::cell(r, 6))
            .set("scheduledAt", super::cell(r, 7))
            .set("createdAt", super::cell(r, 8))
            .set("aiWritten", super::cell(r, 9))
            .set("productId", super::cell(r, 10))
            .set("productTitle", super::cell(r, 11))
            .set("thumbUrl", thumb.map(|t| t.0.clone()).unwrap_or(V::Null))
            .set("thumbIsVideo", thumb.and_then(|t| t.1.as_deref()).is_some_and(|c| c.starts_with("video/")))
            .set("targets", V::A(list))
            .build();
        out.push(post);
    }
    logged(ctx, "social.posts", &i, V::A(out)).await
}

/// `social.addXAssisted` (`saveAssistedXAccount`): the free X account (no keys).
pub async fn add_x_assisted(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_social_x_assisted"), &i)?;
    let raw = input.get("handle").and_then(Value::as_str).unwrap_or_default();
    let handle = raw.trim_start_matches('@').to_string();
    let word = regex::Regex::new(r"^[A-Za-z0-9_]{1,15}$").expect("handle re");
    if !(handle.is_empty() || word.is_match(&handle)) {
        return Err(hand_back("input: X handle refused (TS answers zod's 400)"));
    }
    installed(ctx).await?;
    let secret = ctx.keys.current.clone().ok_or_else(|| hand_back("no SETTINGS_SECRET"))?;
    let now = Utc::now();
    let name = if handle.is_empty() { "X".to_string() } else { format!("@{handle}") };
    let username: Option<String> = if handle.is_empty() { None } else { Some(handle.clone()) };
    let enc = crate::crypto::encrypt_secret("x-assisted", &secret);
    let user = ctx.session.user_id.clone();
    let rows = query_c(
        ctx,
        &format!(
            // rust-api-ok: one upsert; NEW_ID_SQL is a fixed expression
            r#"insert into "social_account" ("id", "store_id", "network", "external_id", "login", "name", "username", "token_enc", "status", "status_message", "connected_by", "updated_at") values ({}, $1, 'x', 'assisted', 'x_assisted', $2, $3, $4, 'connected', null, $5, $6) on conflict ("store_id", "network", "external_id") do update set "login" = 'x_assisted', "name" = $2, "username" = $3, "token_enc" = $4, "status" = 'connected', "status_message" = null, "connected_by" = $5, "updated_at" = $6 returning "social_account"."id""#,
            super::writes::NEW_ID_SQL
        ),
        &[&ctx.scope.member.store_id, &name, &username, &enc, &user, &now],
    )
    .await?;
    refresh_setup(ctx).await?;
    let id = rows.first().map(|r| super::cell(r, 0)).unwrap_or(V::Null);
    logged(ctx, "social.addXAssisted", &i, V::obj().set("id", id).build()).await
}

/// `social.markPosted` (`markSocialTargetPosted`): the merchant posted an X copy from its link.
pub async fn mark_posted(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_in(&i)?;
    installed(ctx).await?;
    let now = Utc::now();
    let row = query_opt_c(
        ctx,
        r#"update "social_post_target" set "status" = 'published', "published_at" = $2, "error_code" = null, "error_message" = null, "updated_at" = $2 where ("social_post_target"."id" = $1 and "social_post_target"."status" = 'ready_manual') returning "social_post_target"."post_id""#,
        &[&id, &now],
    )
    .await?;
    let Some(row) = row else {
        return Err(precondition("This copy is not waiting on X"));
    };
    roll_up(ctx, &[row.get(0)], &now).await?;
    logged(ctx, "social.markPosted", &i, ok()).await
}

/// `social.retryTarget` (`retrySocialTarget`): a failed account's copy again now.
pub async fn retry_target(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_in(&i)?;
    installed(ctx).await?;
    let now = Utc::now();
    let t = query_opt_c(
        ctx,
        r#"select "social_post_target"."post_id", "social_post_target"."status", "social_account"."status" from "social_post_target" left join "social_account" on "social_account"."id" = "social_post_target"."account_id" where "social_post_target"."id" = $1"#,
        &[&id],
    )
    .await?;
    let Some(t) = t.filter(|t| t.get::<_, String>(1) == "failed") else {
        return Err(not_found("Nothing to retry"));
    };
    if t.get::<_, Option<String>>(2).as_deref() != Some("connected") {
        return Err(refuse("account_removed"));
    }
    exec_c(
        ctx,
        r#"update "social_post_target" set "status" = 'scheduled', "due_at" = $2, "attempts" = 0, "error_code" = null, "error_message" = null, "updated_at" = $2 where "social_post_target"."id" = $1"#,
        &[&id, &now],
    )
    .await?;
    roll_up(ctx, &[t.get(0)], &now).await?;
    logged(ctx, "social.retryTarget", &i, ok()).await
}

/// `social.cancelPost` (`cancelSocialPost`): what has not gone out yet.
pub async fn cancel_post(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_in(&i)?;
    installed(ctx).await?;
    let now = Utc::now();
    let rows = query_c(
        ctx,
        r#"update "social_post_target" set "status" = 'cancelled', "due_at" = null, "updated_at" = $2 where ("social_post_target"."post_id" = $1 and "social_post_target"."status" in ('scheduled', 'ready_manual')) returning "social_post_target"."id""#,
        &[&id, &now],
    )
    .await?;
    if rows.is_empty() {
        return Err(not_found("Nothing left to cancel"));
    }
    roll_up(ctx, &[id], &now).await?;
    logged(ctx, "social.cancelPost", &i, ok()).await
}

/// `social.approvePost` (`approveSocialPost`): held copies go out at the post's time, or now.
pub async fn approve_post(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_in(&i)?;
    installed(ctx).await?;
    let now = Utc::now();
    let post = query_opt_c(
        ctx,
        r#"update "social_post" set "status" = 'scheduled', "updated_at" = $2 where ("social_post"."id" = $1 and "social_post"."status" = 'needs_approval') returning "social_post"."scheduled_at""#,
        &[&id, &now],
    )
    .await?;
    let Some(post) = post else {
        return Err(not_found("No post waiting for approval"));
    };
    let due = post.get::<_, Option<DateTime<Utc>>>(0).filter(|s| *s > now).unwrap_or(now);
    exec_c(
        ctx,
        r#"update "social_post_target" set "due_at" = $2, "error_code" = null, "error_message" = null, "updated_at" = $3 where ("social_post_target"."post_id" = $1 and "social_post_target"."status" = 'scheduled' and "social_post_target"."error_code" in ('awaiting_approval'))"#,
        &[&id, &due, &now],
    )
    .await?;
    logged(ctx, "social.approvePost", &i, ok()).await
}

/// `social.saveSettings`: caption defaults, approvals and links.
pub async fn save_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_social_save_settings"), &i)?;
    installed(ctx).await?;
    let keys = ["brandVoice", "language", "defaultHashtags", "utm", "approveFirst", "tone", "bestTime"];
    let patch: Vec<(&str, Value)> = keys.iter().filter_map(|k| input.get(*k).map(|v| (*k, v.clone()))).collect();
    let next = patch_settings(ctx, &patch).await?;
    logged(ctx, "social.saveSettings", &i, public_settings(&next)).await
}

/// `social.saveXKeys` (`saveSocialXKeys`): the store's own X developer keys, the secret encrypted.
pub async fn save_x_keys(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_social_x_keys"), &i)?;
    installed(ctx).await?;
    let secret = ctx.keys.current.clone().ok_or_else(|| hand_back("no SETTINGS_SECRET"))?;
    let id = input.get("clientId").and_then(Value::as_str).unwrap_or_default();
    let sec = input.get("clientSecret").and_then(Value::as_str).unwrap_or_default();
    let next = patch_settings(ctx, &[("xClientId", json!(id)), ("xClientSecretEnc", json!(crate::crypto::encrypt_secret(sec, &secret)))]).await?;
    logged(ctx, "social.saveXKeys", &i, public_settings(&next)).await
}

/// `social.removeXKeys` (`removeSocialXKeys`).
pub async fn remove_x_keys(ctx: &Ctx<'_>, i: In) -> R<V> {
    installed(ctx).await?;
    let next = patch_settings(ctx, &[("xClientId", Value::Null), ("xClientSecretEnc", Value::Null)]).await?;
    logged(ctx, "social.removeXKeys", &i, public_settings(&next)).await
}

/// `parseCaptionStyle(raw)`.
fn caption_style(raw: &Value) -> Value {
    let o = if raw.is_object() { raw.clone() } else { json!({}) };
    let g = |k: &str| o.get(k);
    let count = match g("hashtagCount").and_then(Value::as_f64) {
        Some(n) if n.fract() == 0.0 && (0.0..=30.0).contains(&n) => json!(n as i64),
        _ => json!(8),
    };
    let cta = match g("cta").and_then(Value::as_str) {
        Some(s) if len16(trim(s)) <= 40 => json!(trim(s)),
        _ => json!(""),
    };
    json!({
        "mode": enum_or(g("mode"), &["ai", "template"], "ai"),
        "tone": enum_or(g("tone"), &["friendly", "playful", "premium", "informative"], "friendly"),
        "emoji": enum_or(g("emoji"), &["none", "few", "many"], "few"),
        "hashtagCount": count,
        "includePrice": bool_or(g("includePrice"), false),
        "cta": cta,
    })
}

/// `social.automations` (`listSocialAutomations`): oldest first, caption style filled in.
pub async fn automations(ctx: &Ctx<'_>, i: In) -> R<V> {
    installed(ctx).await?;
    let cols: Vec<&str> = SOCIAL_AUTOMATION.cols.iter().map(|(_, e)| *e).collect();
    // rust-api-ok: the generated social_automation column list plus the sort key
    let sql = format!(r#"select {}, "social_automation"."created_at"::text from "social_automation" order by "social_automation"."created_at""#, cols.join(", "));
    let rows = query_c(ctx, &sql, &[]).await?;
    super::kit_batch8::ties(&rows, SOCIAL_AUTOMATION.cols.len(), "automations")?;
    let mut out = vec![];
    for r in &rows {
        let mut f = SOCIAL_AUTOMATION.fields(r);
        let kind = matches!(super::field(&f, "kind"), V::S(s) if s == "routine");
        let saved = match super::field(&f, "postsPerDay") {
            V::I(n) => *n,
            _ => return Err(hand_back("postsPerDay")),
        };
        let per_day = if kind { saved.min(ROUTINE_MAX_PER_DAY) } else { saved };
        let style: Value = r.get::<_, Value>(SOCIAL_AUTOMATION.cols.iter().position(|(k, _)| *k == "captionStyle").unwrap_or(0));
        super::put(&mut f, "postsPerDay", per_day);
        super::put(&mut f, "captionStyle", V::J(caption_style(&style)));
        out.push(V::O(f));
    }
    logged(ctx, "social.automations", &i, V::A(out)).await
}

/// `social.deleteAutomation`: posts it already made stay.
pub async fn delete_automation(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_in(&i)?;
    installed(ctx).await?;
    let gone = query_c(ctx, r#"delete from "social_automation" where "social_automation"."id" = $1 returning "social_automation"."id""#, &[&id]).await?;
    if gone.is_empty() {
        return Err(not_found("Automation not found"));
    }
    logged(ctx, "social.deleteAutomation", &i, ok()).await
}

/// `social.post` (`getSocialPost`): one post and how each account's copy went.
pub async fn post(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_in(&i)?;
    installed(ctx).await?;
    // rust-api-ok: the generated social_post column list
    let p = query_opt_c(ctx, &format!(r#"{} where "social_post"."id" = $1"#, SOCIAL_POST.select()), &[&id]).await?;
    let Some(p) = p else {
        return Err(not_found("Post not found"));
    };
    // rust-api-ok: the generated social_post_target column list
    let targets = query_c(ctx, &format!(r#"{} where "social_post_target"."post_id" = $1"#, SOCIAL_POST_TARGET.select()), &[&id]).await?;
    let out = V::obj().set("post", SOCIAL_POST.obj(&p)).set("targets", V::A(targets.iter().map(|t| SOCIAL_POST_TARGET.obj(t)).collect())).build();
    logged(ctx, "social.post", &i, out).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn x_text_fits() {
        let t = x_intent_text("  Hello world  ", &["a".into(), "#b".into(), "a".into()], Some("https://shop.example.test/p"));
        assert_eq!(t, "Hello world\n\n#a #b");
        assert_eq!(post_status_from(&["published".into(), "failed".into()], "publishing"), "partly_failed");
        assert_eq!(post_status_from(&["scheduled".into()], "needs_approval"), "needs_approval");
    }
}
