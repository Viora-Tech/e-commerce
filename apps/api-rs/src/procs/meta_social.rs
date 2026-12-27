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
        "sold_out" => "Sold out, not posted",
        "product_gone" => "The product was archived or deleted, not posted",
        "no_image" => "The product has no picture, not posted",
        "daily_limit_moved" => "Moved: Instagram allows 100 posts a day",
        "rate_limit_moved" => "Moved 10 minutes later: Meta asked us to slow down",
        "not_ready_moved" => "Instagram is still preparing the picture; trying again in a minute",
        "token_invalid" => "Facebook access ended. Connect the account again.",
        "permission" => "Meta did not allow this post. Connect the account again and allow posting.",
        "aspect_ratio" => "Instagram refused the picture shape",
        "image_fetch" => "Instagram could not download the picture",
        "meta_refused" => "Meta refused the post",
        "meta_unreachable" => "Could not reach Meta. We will try again.",
        "account_removed" => "The account was disconnected, not posted",
        "gave_up" => "Could not post after several tries",
        "ig_personal" => "Your Instagram is a personal account. Switch it to a business or creator account.",
        "ig_not_linked" => "This Facebook Page has no Instagram account linked to it.",
        "no_pages" => "No Facebook Page was shared. Connect again and pick your Page.",
        "not_configured" => "Social posting is not set up on this platform yet.",
        "network_not_ready" => "Posting to this network is not connected yet, not posted",
        "needs_video" => "YouTube needs a video, not posted",
        "video_later" => "Posting videos here is coming soon, not posted",
        "reposted_recently" => "Posted recently, skipped so followers do not see it twice",
        "daily_cap" => "Today’s automatic posts are done; this one was skipped",
        "awaiting_caption" => "Writing the caption",
        "awaiting_approval" => "Waiting for your approval",
        "automation_exists" => "There is already an automation of this kind. Edit that one instead.",
        "automation_missing" => "This automation was removed.",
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

// ---- settings, automations, the composer ------------------------------------------------------

/// `SOCIAL_CONNECTORS[n]`.
fn connector(n: &str) -> Value {
    let (label, publishes, images, required, chars, tags, links) = match n {
        "instagram" => ("Instagram", true, true, false, 2200, 30, false),
        "facebook" => ("Facebook", true, true, false, 63_206, 30, true),
        "x" => ("X", true, true, false, 280, 2, true),
        _ => ("YouTube", false, false, true, 5000, 15, true),
    };
    json!({
        "network": n,
        "label": label,
        "publishes": publishes,
        "media": { "images": images, "video": true, "videoPublishes": false, "videoRequired": required },
        "caption": { "chars": chars, "hashtags": tags },
        "clickableLinks": links,
    })
}

/// `bestSlots([n], weekday)`.
fn best_slots(n: &str, weekday: u32) -> Value {
    let slot = |a: (i64, i64), b: (i64, i64)| json!({ "from": a.0 * 60 + a.1, "to": b.0 * 60 + b.1 });
    if n == "youtube" {
        return json!([slot((17, 0), (20, 0))]);
    }
    if weekday == 0 || weekday == 6 {
        return json!([slot((11, 0), (12, 30)), slot((20, 0), (22, 0))]);
    }
    match n {
        "instagram" => json!([slot((11, 0), (13, 0)), slot((19, 0), (21, 0))]),
        "facebook" => json!([slot((12, 0), (14, 0)), slot((20, 0), (21, 30))]),
        _ => json!([slot((9, 0), (11, 0)), slot((18, 0), (20, 0))]),
    }
}

/// `storeLogo`: the live theme's logo as an absolute URL, or null.
async fn store_logo(ctx: &Ctx<'_>) -> R<V> {
    let legacy: Value = query_opt_c(ctx, r#"select "theme" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .and_then(|r| r.get::<_, Option<Value>>(0))
        .unwrap_or(Value::Null);
    let theme = super::kit_batch6::live_theme_settings(ctx, &legacy).await?;
    let url = match theme.get("brand").and_then(|b| b.get("logo")).and_then(|l| l.get("url")) {
        None | Some(Value::Null) => return Ok(V::Null),
        Some(Value::String(s)) if s.is_empty() => return Ok(V::Null),
        Some(Value::String(s)) => s.clone(),
        Some(_) => return Err(hand_back("logo url is not text")),
    };
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Ok(V::S(url));
    }
    if !url.starts_with('/') {
        return Ok(V::Null);
    }
    let origin = super::drafts::storefront_origin(ctx).await?;
    Ok(V::S(format!("{}{url}", origin.strip_suffix('/').unwrap_or(&origin))))
}

/// `social.settings`: caption defaults, the store's zone, name and logo, X, each network's limits.
pub async fn settings(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let s = installed(ctx).await?;
    let row = query_opt_c(ctx, r#"select "name", "timezone" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let name: String = row.as_ref().and_then(|r| r.get::<_, Option<String>>(0)).unwrap_or_default();
    let zone: String = row.as_ref().and_then(|r| r.get::<_, Option<String>>(1)).filter(|z| !z.is_empty()).unwrap_or_else(|| "Asia/Kolkata".into());
    let logo = store_logo(ctx).await?;
    let admin = super::meta_ads::admin_url()?;
    let callback = format!("{}/api/apps/social/x/callback", admin.strip_suffix('/').unwrap_or(&admin));
    let networks: Vec<Value> = ["instagram", "facebook", "x", "youtube"]
        .iter()
        .map(|n| {
            let mut c = connector(n);
            c["bestTimes"] = json!({ "weekday": best_slots(n, 2), "weekend": best_slots(n, 6) });
            c
        })
        .collect();
    Ok(V::obj()
        .set("settings", public_settings(&s))
        .set("timeZone", zone)
        .set("store", V::obj().set("name", name).set("logoUrl", logo).build())
        .set(
            "x",
            V::obj().set("callbackUrl", callback).set("scopes", V::J(json!(["tweet.write", "tweet.read", "media.write", "users.read", "offline.access"]))).set("connectReady", false).build(),
        )
        .set("networks", V::J(Value::Array(networks)))
        .build())
}

/// `parseClock`.
fn parse_clock(v: &str) -> Option<i64> {
    let re = regex::Regex::new(r"^([0-9]{1,2}):([0-9]{2})$").expect("clock");
    let c = re.captures(trim(v))?;
    let h: i64 = c[1].parse().ok()?;
    let m: i64 = c[2].parse().ok()?;
    (h < 24 && m < 60).then_some(h * 60 + m)
}

fn uniq_str(v: &Value) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for x in v.as_array().into_iter().flatten().filter_map(Value::as_str) {
        if !out.iter().any(|y| y == x) {
            out.push(x.to_string());
        }
    }
    out
}

/// `publicAutomation(row)`.
fn public_automation(r: &Row) -> R<V> {
    let mut f = SOCIAL_AUTOMATION.fields(r);
    let routine = matches!(super::field(&f, "kind"), V::S(s) if s == "routine");
    let saved = match super::field(&f, "postsPerDay") {
        V::I(n) => *n,
        _ => return Err(hand_back("postsPerDay")),
    };
    let per_day = if routine { saved.min(ROUTINE_MAX_PER_DAY) } else { saved };
    let style: Value = r.get::<_, Value>(SOCIAL_AUTOMATION.cols.iter().position(|(k, _)| *k == "captionStyle").unwrap_or(0));
    super::put(&mut f, "postsPerDay", per_day);
    super::put(&mut f, "captionStyle", V::J(caption_style(&style)));
    Ok(V::O(f))
}

/// `social.saveAutomation` (`saveSocialAutomation`): create (no id) or update one automation.
pub async fn save_automation(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_social_save_automation"), &i)?;
    let a = &input["automation"];
    let s = |k: &str| a.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
    // The schema's two refines (zod's 400 on TS).
    if parse_clock(&s("windowFrom")).unwrap_or(0) >= parse_clock(&s("windowTo")).unwrap_or(0) {
        return Err(hand_back("The window must end after it starts (zod refine)"));
    }
    if s("productSource") == "collection" && a.get("collectionId").is_none_or(Value::is_null) {
        return Err(hand_back("Pick a collection (zod refine)"));
    }
    let style_raw = a.get("captionStyle").cloned().unwrap_or(json!({}));
    if !style_raw.is_object() {
        return Err(hand_back("captionStyle is not an object (zod 400)"));
    }
    let id: Option<Uuid> = match input.get("id").and_then(Value::as_str) {
        Some(x) => Some(x.parse().map_err(|_| hand_back("id"))?),
        None => None,
    };
    installed(ctx).await?;
    let kind = s("kind");
    let same = query_opt_c(
        ctx,
        r#"select "id" from "social_automation" where ("social_automation"."kind" = $1 and ($2::uuid is null or "social_automation"."id" <> $2)) limit 1"#,
        &[&kind, &id],
    )
    .await?;
    if same.is_some() {
        return Err(refuse("automation_exists"));
    }
    let accounts: Vec<Uuid> = uniq_str(&a["accountIds"]).iter().map(|x| x.parse().map_err(|_| hand_back("account id"))).collect::<R<_>>()?;
    if !accounts.is_empty() {
        let found = query_c(ctx, r#"select "id" from "social_account" where "social_account"."id" = any($1)"#, &[&accounts]).await?;
        if found.len() != accounts.len() {
            return Err(refuse("account_removed"));
        }
    }
    let networks = uniq_str(&a["networks"]);
    let mut days: Vec<i16> = vec![];
    for d in a["days"].as_array().into_iter().flatten().filter_map(Value::as_i64) {
        if !days.contains(&(d as i16)) {
            days.push(d as i16);
        }
    }
    // `.sort()` compares as text; one digit each, so the same as numbers.
    days.sort();
    let num = |k: &str| a.get(k).and_then(Value::as_i64);
    let source = s("productSource");
    let collection: Option<Uuid> = if source == "collection" { a.get("collectionId").and_then(Value::as_str).and_then(|x| x.parse().ok()) } else { None };
    let per_day = match (kind.as_str(), num("postsPerDay")) {
        ("routine", saved) => saved.unwrap_or(1).min(ROUTINE_MAX_PER_DAY),
        (_, saved) => saved.unwrap_or(5),
    } as i32;
    let style = caption_style(&style_raw);
    let enabled = a["enabled"].as_bool().unwrap_or(false);
    let approve = a["approveFirst"].as_bool().unwrap_or(false);
    let delay = num("delayMinutes").unwrap_or(30) as i32;
    let skip = a["skipSoldOut"].as_bool().unwrap_or(true);
    let no_repeat = num("noRepeatDays").unwrap_or(30) as i32;
    let (wf, wt) = (s("windowFrom"), s("windowTo"));
    let now = Utc::now();
    let cols: Vec<&str> = SOCIAL_AUTOMATION.cols.iter().map(|(_, e)| *e).collect();
    let sql = match id {
        // rust-api-ok: the generated social_automation column list
        Some(_) => format!(
            r#"update "social_automation" set "kind" = $1, "enabled" = $2, "account_ids" = $3, "networks" = $4, "approve_first" = $5, "delay_minutes" = $6, "days" = $7, "window_from" = $8, "window_to" = $9, "product_source" = $10, "collection_id" = $11, "skip_sold_out" = $12, "no_repeat_days" = $13, "posts_per_day" = $14, "caption_style" = $15, "next_run_at" = null, "updated_at" = $16 where "social_automation"."id" = $17 returning {}"#,
            cols.join(", ")
        ),
        // rust-api-ok: the generated social_automation column list; NEW_ID_SQL is fixed
        None => format!(
            r#"insert into "social_automation" ("id", "store_id", "kind", "enabled", "account_ids", "networks", "approve_first", "delay_minutes", "days", "window_from", "window_to", "product_source", "collection_id", "skip_sold_out", "no_repeat_days", "posts_per_day", "caption_style", "next_run_at", "updated_at") values ({}, $17, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, null, $16) returning {}"#,
            super::writes::NEW_ID_SQL,
            cols.join(", ")
        ),
    };
    let last: &(dyn tokio_postgres::types::ToSql + Sync) = match &id {
        Some(x) => x,
        None => &ctx.scope.member.store_id,
    };
    let rows = query_c(ctx, &sql, &[&kind, &enabled, &accounts, &networks, &approve, &delay, &days, &wf, &wt, &source, &collection, &skip, &no_repeat, &per_day, &style, &now, last]).await?;
    let Some(row) = rows.first() else {
        return Err(refuse("automation_missing"));
    };
    let out = public_automation(row)?;
    logged(ctx, "social.saveAutomation", &i, out).await
}

/// `networkBlocker(network, media)`.
fn network_blocker(network: &str, media: &[Value]) -> Option<&'static str> {
    if network == "youtube" {
        return Some("network_not_ready");
    }
    let video = |m: &Value| m["kind"] == json!("video");
    let has_video = media.iter().any(video);
    // Images go out on Instagram, Facebook and X; videos are not sent yet.
    if !media.iter().any(|m| !video(m)) {
        return Some(if has_video { "video_later" } else { "no_image" });
    }
    None
}

struct Postable {
    handle: String,
    reason: Option<&'static str>,
    media: Vec<(String, &'static str)>,
}

/// `loadPostableProduct` + `unpostableReason` (sold out skipped, as by default).
async fn load_postable(ctx: &Ctx<'_>, id: &Uuid) -> R<Option<Postable>> {
    let Some(p) = query_opt_c(ctx, r#"select "handle", "status", "preorder_enabled", "preorder_campaign_id" is not null from "product" where "product"."id" = $1"#, &[id]).await? else {
        return Ok(None);
    };
    let variants = query_c(
        ctx,
        r#"select "variant"."track_inventory", "variant"."hidden_on_store", coalesce(("variant"."preorder_override"->'enabled') = 'false'::jsonb, false), coalesce((select sum("inventory_level"."on_hand" - "inventory_level"."reserved")::int8 from "inventory_level" where "inventory_level"."variant_id" = "variant"."id"), 0) from "variant" where ("variant"."product_id" = $1 and "variant"."archived_at" is null)"#,
        &[id],
    )
    .await?;
    let images = query_c(
        ctx,
        r#"select "product_media"."media_id"::text, "media"."content_type" from "product_media" left join "media" on "media"."id" = "product_media"."media_id" where "product_media"."product_id" = $1 order by "product_media"."position""#,
        &[id],
    )
    .await?;
    let status: String = p.get(1);
    let preorder = p.get::<_, bool>(2) || p.get::<_, bool>(3);
    let media: Vec<(String, &'static str)> = images
        .iter()
        .map(|r| (r.get::<_, String>(0), if r.get::<_, Option<String>>(1).is_some_and(|c| c.starts_with("video/")) { "video" } else { "image" }))
        .collect();
    let sold_out = !variants.iter().filter(|v| !v.get::<_, bool>(1)).any(|v| !v.get::<_, bool>(0) || v.get::<_, i64>(3) > 0 || (preorder && !v.get::<_, bool>(2)));
    let reason = if status != "active" {
        Some("product_gone")
    } else if media.is_empty() {
        Some("no_image")
    } else if sold_out {
        Some("sold_out")
    } else {
        None
    };
    Ok(Some(Postable { handle: p.get(0), reason, media }))
}

/// `social.createPost` / `social.postNow` (`createSocialPost` + the picture job).
async fn create_post(ctx: &Ctx<'_>, i: In, path: &str) -> R<V> {
    let input = parse_in(zprog!("in_social_create_post"), &i)?;
    let uuids = |k: &str| -> R<Vec<Uuid>> { input[k].as_array().into_iter().flatten().filter_map(Value::as_str).map(|x| x.parse().map_err(|_| hand_back(k.to_string()))).collect() };
    let product_id: Option<Uuid> = match input["productId"].as_str() {
        Some(x) => Some(x.parse().map_err(|_| hand_back("productId"))?),
        None => None,
    };
    let media_ids = uuids("mediaIds")?;
    if product_id.is_none() && media_ids.is_empty() {
        return Err(hand_back("Pick a product or add a picture or video (zod refine)"));
    }
    let settings = installed(ctx).await?;
    if !super::bull_writer::configured() {
        return Err(hand_back("no BullMQ connection (TS queues the picture job)"));
    }
    let origin = super::drafts::storefront_origin(ctx).await?;
    let now = Utc::now();
    let product = match &product_id {
        Some(pid) => {
            let p = load_postable(ctx, pid).await?;
            match &p {
                None => return Err(refuse("product_gone")),
                Some(x) if x.reason.is_some() => return Err(refuse(x.reason.unwrap_or("product_gone"))),
                _ => {}
            }
            p
        }
        None => None,
    };
    let wanted = uuids("accountIds")?;
    let mut distinct = wanted.clone();
    distinct.sort();
    distinct.dedup();
    let accounts = query_c(ctx, r#"select "id", "network" from "social_account" where ("social_account"."id" = any($1) and "social_account"."status" = 'connected')"#, &[&wanted]).await?;
    if accounts.len() != distinct.len() {
        return Err(refuse("account_removed"));
    }
    let media: Vec<Value> = if !media_ids.is_empty() {
        let rows = query_c(ctx, r#"select "id", "content_type" from "media" where "media"."id" = any($1)"#, &[&media_ids]).await?;
        let types: HashMap<Uuid, Option<String>> = rows.iter().map(|r| (r.get(0), r.get(1))).collect();
        media_ids
            .iter()
            .filter_map(|m| types.get(m).map(|t| (m, t)))
            .map(|(m, t)| json!({ "mediaId": m.to_string(), "kind": if t.as_deref().is_some_and(|c| c.starts_with("video/")) { "video" } else { "image" }, "crop": "portrait" }))
            .collect()
    } else {
        let n = input["pictures"].as_i64().unwrap_or(1) as usize;
        product.as_ref().map(|p| p.media.iter().take(n).map(|(m, k)| json!({ "mediaId": m, "kind": k, "crop": "portrait" })).collect()).unwrap_or_default()
    };
    if media.is_empty() {
        return Err(refuse("no_image"));
    }
    for a in &accounts {
        if let Some(code) = network_blocker(&a.get::<_, String>(1), &media) {
            return Err(refuse(code));
        }
    }
    // The link is checked before anything is written.
    let link = match &product {
        Some(p) => {
            if !regex::Regex::new(r"^[A-Za-z0-9._~-]+$").expect("handle").is_match(&p.handle) {
                return Err(hand_back("a handle encodeURIComponent would escape"));
            }
            Some(p.handle.clone())
        }
        None => None,
    };
    let due = match input["scheduledAt"].as_str() {
        Some(x) => {
            let at = DateTime::parse_from_rfc3339(x).map_err(|_| hand_back("scheduledAt"))?.with_timezone(&Utc);
            if at > now { at } else { now }
        }
        None => now,
    };
    let approve = input["approveFirst"].as_bool().unwrap_or(false);
    let tags: Vec<String> = input["hashtags"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect();
    let tags = if tags.is_empty() { settings["defaultHashtags"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect() } else { tags };
    let caption = input["caption"].as_str().unwrap_or_default().to_string();
    let status = if approve { "needs_approval" } else { "scheduled" };
    let media_json = Value::Array(media);
    let user = ctx.session.user_id.clone();
    let post = query_c(
        ctx,
        &format!(
            // rust-api-ok: one insert; NEW_ID_SQL is a fixed expression
            r#"insert into "social_post" ("id", "store_id", "product_id", "source", "caption", "hashtags", "media", "scheduled_at", "status", "created_by") values ({}, $1, $2, 'manual', $3, $4, $5, $6, $7, $8) returning "social_post"."id""#,
            super::writes::NEW_ID_SQL
        ),
        &[&ctx.scope.member.store_id, &product_id, &caption, &tags, &media_json, &due, &status, &user],
    )
    .await?;
    let Some(post_id) = post.first().map(|r| r.get::<_, Uuid>(0)) else {
        return Err(refuse("meta_refused"));
    };
    if let Some(handle) = link {
        let mut u = url::Url::parse(&origin).and_then(|b| b.join(&format!("/products/{handle}"))).map_err(|_| hand_back("storefront URL"))?;
        if settings["utm"] == json!(true) {
            u.query_pairs_mut()
                .append_pair("utm_source", "facebook")
                .append_pair("utm_medium", "social")
                .append_pair("utm_campaign", "koomerce_social")
                .append_pair("utm_content", &post_id.to_string());
        }
        exec_c(ctx, r#"update "social_post" set "link_url" = $2 where "social_post"."id" = $1"#, &[&post_id, &u.to_string()]).await?;
    }
    let mut targets = vec![];
    for a in &accounts {
        let account: Uuid = a.get(0);
        let network: String = a.get(1);
        let over: Option<String> = input["captions"].get(&network).and_then(Value::as_str).map(str::to_string);
        let due_at: Option<DateTime<Utc>> = if approve { None } else { Some(due) };
        let (code, msg): (Option<&str>, Option<&str>) = if approve { (Some("awaiting_approval"), Some(message("awaiting_approval"))) } else { (None, None) };
        let t = query_c(
            ctx,
            &format!(
                // rust-api-ok: one insert per account; NEW_ID_SQL is a fixed expression
                r#"insert into "social_post_target" ("id", "store_id", "post_id", "account_id", "due_at", "error_code", "error_message", "caption_override") values ({}, $1, $2, $3, $4, $5, $6, $7) returning "social_post_target"."id""#,
                super::writes::NEW_ID_SQL
            ),
            &[&ctx.scope.member.store_id, &post_id, &account, &due_at, &code, &msg, &over],
        )
        .await?;
        targets.push(t.first().map(|r| super::cell(r, 0)).unwrap_or(V::Null));
    }
    let store = ctx.scope.member.store_id.to_string();
    let job_id = format!("{store}:social:image-{post_id}");
    super::bull_writer::after_commit(super::bull_writer::OwnedJob {
        queue: "{apps}-jobs",
        name: "social:prepareImage",
        data_json: json!({ "storeId": store, "pluginId": "social", "name": "prepareImage", "data": { "postId": post_id.to_string() } }).to_string(),
        job_id: job_id.clone(),
        delay: 0,
        opts: vec![
            ("jobId", super::bull_writer::P::s(job_id)),
            ("attempts", super::bull_writer::P::n(3)),
            ("backoff", super::bull_writer::P::Map(vec![("type".into(), super::bull_writer::P::s("exponential")), ("delay".into(), super::bull_writer::P::n(5000))])),
            ("removeOnComplete", super::bull_writer::P::Bool(true)),
        ],
    });
    let out = V::obj().set("postId", post_id.to_string()).set("targetIds", V::A(targets)).build();
    logged(ctx, path, &i, out).await
}

pub async fn create_post_now(ctx: &Ctx<'_>, i: In) -> R<V> {
    create_post(ctx, i, "social.postNow").await
}

pub async fn create_post_later(ctx: &Ctx<'_>, i: In) -> R<V> {
    create_post(ctx, i, "social.createPost").await
}

// ---- connect (Meta) ---------------------------------------------------------------------------
// Every check that can hand back runs before the first Meta request; after it, each answer is
// Rust's own: TS's words, and a 500 wherever TS would throw on an odd answer shape.

fn internal() -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

fn bad_request(msg: String) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// JS `String(x)` of a JSON value inside an array's `toString`.
fn js_join(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 1e21 => format!("{}", f as i64),
            _ => n.to_string(),
        },
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(js_join).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// `x.slice(0, 300)` as TS calls it on a message: a string is cut (UTF-16 units), an array
/// becomes its text, anything else has no `slice` (TypeError: a 500).
fn js_slice300(v: &Value) -> R<String> {
    let s = match v {
        Value::String(s) => s.clone(),
        Value::Array(a) => return Ok(js_join(&Value::Array(a.iter().take(300).cloned().collect()))),
        _ => return Err(internal()),
    };
    let units: Vec<u16> = s.encode_utf16().take(300).collect();
    Ok(String::from_utf16_lossy(&units))
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// One GET to Meta as graph.ts sends it: `Err` = no answer; the body is `{}` when it is not JSON
/// (JSON `null` stays null, as `res.json()` gives it).
async fn graph_get(url: &str) -> Result<(u16, Value), ()> {
    let hs: Vec<(&str, String)> = vec![("accept", "*/*".to_string())];
    let opts = super::outside::Opts { headers: &hs, timeout: std::time::Duration::from_millis(30_000), max_redirects: 0, allow_http: true };
    let started = tokio::time::Instant::now();
    let f = super::outside::plain_send("GET", url, None, &opts).await.map_err(|_| ())?;
    let left = std::time::Duration::from_millis(30_000).saturating_sub(started.elapsed());
    let bytes = match tokio::time::timeout(left, f.res.bytes()).await {
        Ok(Ok(b)) => b,
        // The timeout also ends the body read; `res.json().catch(() => ({}))` makes that `{}`.
        Ok(Err(_)) | Err(_) => return Ok((f.status, json!({}))),
    };
    Ok((f.status, super::outside::json_of(&bytes).unwrap_or_else(|| json!({}))))
}

/// `graphClient.get`: the body, or TS's `MetaGraphError` (400 with its message) / a 500.
async fn graph_call(path: &str, token: &str, secret: &str, params: &[(&str, &str)]) -> R<Value> {
    use hmac::Mac;
    let mut mac = <hmac::Hmac<sha2::Sha256> as Mac>::new_from_slice(secret.as_bytes()).expect("hmac key");
    mac.update(token.as_bytes());
    let proof: String = mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect();
    let mut pairs: Vec<(&str, &str)> = params.to_vec();
    pairs.push(("access_token", token));
    pairs.push(("appsecret_proof", &proof));
    let url = format!("{}/{path}?{}", super::meta_graph::graph(), super::meta_graph::form(&pairs));
    let Ok((status, body)) = graph_get(&url).await else {
        return Err(bad_request("Could not reach Meta".into()));
    };
    if body.is_null() {
        return Err(internal());
    }
    let err = body.get("error");
    if !(200..300).contains(&status) || truthy(err) {
        let e = match err {
            None | Some(Value::Null) => json!({}),
            Some(v) => v.clone(),
        };
        let pick = |k: &str| e.as_object().and_then(|o| o.get(k)).filter(|v| truthy(Some(v))).cloned();
        let msg = match pick("error_user_msg").or_else(|| pick("message")) {
            Some(v) => js_slice300(&v)?,
            None => format!("Meta answered {status}"),
        };
        return Err(bad_request(msg));
    }
    Ok(body)
}

/// An optional text field read as TS uses it (`x ?? fallback`): a string, or None for
/// null / missing. Any other type would reach the database or a string call: a 500.
fn opt_text(o: &Value, k: &str) -> R<Option<String>> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(internal()),
    }
}

struct Found {
    network: &'static str,
    external: String,
    page: String,
    name: String,
    username: Option<String>,
    avatar: Option<String>,
    token: String,
}

/// `social.connect`: swap the popup's code, find the Pages and Instagram accounts, save them.
pub async fn connect(ctx: &Ctx<'_>, i: In) -> R<V> {
    let raw = i.raw();
    let code = match raw.get("code").and_then(Value::as_str).map(trim) {
        Some(c) if (10..=1000).contains(&len16(c)) => c.to_string(),
        _ => return Err(hand_back("code (zod 400 on TS)")),
    };
    installed(ctx).await?;
    let env = |k: &str| std::env::var(k).ok().map(|v| trim(&v).to_string()).filter(|s| !s.is_empty());
    let (Some(app_id), Some(app_secret), Some(_)) = (env("META_APP_ID"), env("META_APP_SECRET"), env("META_SOCIAL_CONFIG_ID")) else {
        return Err(refuse("not_configured"));
    };
    let secret = ctx.keys.current.clone().ok_or_else(|| hand_back("no SETTINGS_SECRET"))?;
    // ---- from here on, nothing hands back ----
    let url = format!("{}/oauth/access_token?{}", super::meta_graph::graph(), super::meta_graph::form(&[("client_id", &app_id), ("client_secret", &app_secret), ("code", &code)]));
    let Ok((status, body)) = graph_get(&url).await else {
        return Err(bad_request("Could not reach Meta".into()));
    };
    if body.is_null() {
        return Err(internal());
    }
    let token_v = body.get("access_token");
    if !(200..300).contains(&status) || !truthy(token_v) {
        let msg = match body.get("error") {
            None | Some(Value::Null) => None,
            Some(e) => match e.as_object().and_then(|o| o.get("message")) {
                None | Some(Value::Null) => None,
                Some(m) => Some(js_slice300(m)?),
            },
        };
        return Err(bad_request(msg.unwrap_or_else(|| "Meta did not return access. Try connecting again.".into())));
    }
    let Some(Value::String(token)) = token_v.cloned() else {
        return Err(internal());
    };
    let me = graph_call("me", &token, &app_secret, &[("fields", "id")]).await?;
    let meta_user = match me.get("id") {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(_) => return Err(internal()),
    };
    let pages = graph_call(
        "me/accounts",
        &token,
        &app_secret,
        &[("fields", "id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}"), ("limit", "100")],
    )
    .await?;
    let list: Vec<Value> = match pages.get("data") {
        None | Some(Value::Null) => vec![],
        Some(Value::Array(a)) => a.clone(),
        Some(Value::String(s)) if s.is_empty() => vec![],
        Some(_) => return Err(internal()),
    };
    let mut found: Vec<Found> = vec![];
    let mut notes: Vec<V> = vec![];
    for page in &list {
        if !page.is_object() {
            return Err(internal());
        }
        let Some(Value::String(id)) = page.get("id").cloned() else { return Err(internal()) };
        let page_token = match page.get("access_token") {
            Some(Value::String(t)) if !t.is_empty() => t.clone(),
            v if !truthy(v) => token.clone(),
            _ => return Err(internal()),
        };
        let name = opt_text(page, "name")?.unwrap_or_else(|| id.clone());
        let avatar = match page.get("picture") {
            Some(p) if p.is_object() => match p.get("data") {
                Some(d) if d.is_object() => opt_text(d, "url")?,
                Some(Value::Null) | None => None,
                Some(_) => None,
            },
            _ => None,
        };
        found.push(Found { network: "facebook", external: id.clone(), page: id.clone(), name: name.clone(), username: None, avatar, token: page_token.clone() });
        let ig = page.get("instagram_business_account").filter(|v| !v.is_null());
        match ig.and_then(|g| g.get("id")).filter(|v| truthy(Some(v))) {
            Some(Value::String(ig_id)) => {
                let g = ig.expect("ig");
                let username = opt_text(g, "username")?;
                let ig_name = opt_text(g, "name")?.or_else(|| username.clone()).unwrap_or_else(|| name.clone());
                found.push(Found { network: "instagram", external: ig_id.clone(), page: id.clone(), name: ig_name, username, avatar: opt_text(g, "profile_picture_url")?, token: page_token });
            }
            Some(_) => return Err(internal()),
            None => notes.push(V::obj().set("pageName", name.clone()).set("code", "ig_not_linked").set("message", "This Facebook Page has no Instagram account linked to it.").build()),
        }
    }
    if found.is_empty() {
        return Err(refuse("no_pages"));
    }
    // `saveSocialAccounts`.
    let now = Utc::now();
    let user = ctx.session.user_id.clone();
    let meta_user_opt: Option<String> = if meta_user.is_empty() { None } else { Some(meta_user.clone()) };
    let mut ids: Vec<Uuid> = vec![];
    for a in &found {
        let enc = crate::crypto::encrypt_secret(&a.token, &secret);
        let rows = query_c(
            ctx,
            &format!(
                // rust-api-ok: one upsert per account; NEW_ID_SQL is a fixed expression
                r#"insert into "social_account" ("id", "store_id", "network", "external_id", "page_id", "name", "username", "avatar_url", "token_enc", "token_expires_at", "status", "status_message", "meta_user_id", "connected_by", "updated_at") values ({}, $1, $2, $3, $4, $5, $6, $7, $8, null, 'connected', null, $9, $10, $11) on conflict ("store_id", "network", "external_id") do update set "page_id" = $4, "name" = $5, "username" = $6, "avatar_url" = $7, "token_enc" = $8, "token_expires_at" = null, "status" = 'connected', "status_message" = null, "meta_user_id" = $9, "connected_by" = $10, "updated_at" = $11 returning "social_account"."id""#,
                super::writes::NEW_ID_SQL
            ),
            &[&ctx.scope.member.store_id, &a.network, &a.external, &a.page, &a.name, &a.username, &a.avatar, &enc, &meta_user_opt, &user, &now],
        )
        .await?;
        if let Some(r) = rows.first() {
            ids.push(r.get(0));
        }
    }
    if !ids.is_empty() {
        exec_c(
            ctx,
            r#"update "social_post_target" set "due_at" = $1, "error_code" = null, "error_message" = null, "updated_at" = $1 where "status" = 'scheduled' and "due_at" is null and "error_code" = 'token_invalid' and "account_id" = any($2)"#,
            &[&now, &ids],
        )
        .await?;
    }
    if !meta_user.is_empty() {
        exec_c(
            ctx,
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                r#"insert into "platform_account" ("id", "store_id", "platform", "external_id", "status", "detail", "updated_at", "created_at") values ({id}, $1, 'meta_social', $2, 'active', '{{}}'::jsonb, $3, $3) on conflict ("store_id", "platform") do update set "external_id" = $2, "status" = 'active', "detail" = '{{}}'::jsonb, "updated_at" = $3"#,
                id = super::writes::NEW_ID_SQL
            ),
            &[&ctx.scope.member.store_id, &meta_user, &now],
        )
        .await?;
    }
    refresh_setup_first(ctx).await?;
    let cols: Vec<&str> = SOCIAL_ACCOUNT.cols.iter().map(|(_, e)| *e).collect();
    // rust-api-ok: the generated social_account column list
    let sql = format!(r#"select {} from "social_account" order by "social_account"."created_at""#, cols.join(", "));
    let accounts = query_c(ctx, &sql, &[]).await?;
    let out = V::obj().set("accounts", V::A(accounts.iter().map(public_account).collect())).set("notes", V::A(notes)).build();
    logged(ctx, "social.connect", &i, out).await
}

/// `refreshSocialSetup` after a Meta call: the first account that lost access names the
/// problem, in the database's row order as TS reads it (no hand-back here).
async fn refresh_setup_first(ctx: &Ctx<'_>) -> R<()> {
    let rows = query_c(ctx, r#"select "status", "status_message" from "social_account""#, &[]).await?;
    let connected = rows.iter().filter(|r| r.get::<_, String>(0) == "connected").count() as i64;
    let problem = match rows.iter().find(|r| r.get::<_, String>(0) != "connected") {
        Some(r) => json!(r.get::<_, Option<String>>(1).unwrap_or_else(|| "An account needs connecting again".into())),
        None => Value::Null,
    };
    patch_settings(ctx, &[("connectedAccounts", json!(connected)), ("problem", problem)]).await?;
    Ok(())
}

// ---- captionPreview (detached) ----------------------------------------------------------------
// packages/api/src/services/social-caption.service.ts. The template path is answered here: a
// `template` style, or `ai` when the allowance check refuses (`feature_off`, `quota`). When the
// check would admit the call, it hands back before anything is counted: TS admits, counts and
// runs the caption writer (its photo and caption guard are not ported).

/// `s.slice(0, n)` in UTF-16 units; a cut through an emoji hands back (JS keeps half of it).
fn slice16(s: &str, n: usize) -> R<String> {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() <= n {
        return Ok(s.to_string());
    }
    String::from_utf16(&units[..n]).map_err(|_| hand_back("a cut through an emoji (JS keeps half of it)"))
}

/// `text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text`.
fn clip16(text: &str, max: usize) -> R<String> {
    if len16(text) > max {
        Ok(format!("{}…", trim_end(&slice16(text, max.saturating_sub(1))?)))
    } else {
        Ok(text.to_string())
    }
}

/// `(paise / 100).toLocaleString('en-IN')` with the rupee sign.
fn rupees(paise: i64) -> R<String> {
    if paise < 0 {
        return Err(hand_back("a negative price"));
    }
    let whole = (paise / 100).to_string();
    let frac = paise % 100;
    let grouped = if whole.len() <= 3 {
        whole
    } else {
        let (head, last3) = whole.split_at(whole.len() - 3);
        let mut parts: Vec<String> = vec![];
        let mut h = head.to_string();
        while h.len() > 2 {
            parts.insert(0, h[h.len() - 2..].to_string());
            h.truncate(h.len() - 2);
        }
        if !h.is_empty() {
            parts.insert(0, h);
        }
        format!("{},{last3}", parts.join(","))
    };
    let frac = match frac {
        0 => String::new(),
        f if f % 10 == 0 => format!(".{}", f / 10),
        f => format!(".{f:02}"),
    };
    Ok(format!("₹{grouped}{frac}"))
}

struct TemplateFacts {
    title: String,
    price: Option<i64>,
    include_price: bool,
    cta: String,
    language: String,
}

/// `templateCaption(network, facts)`.
fn template_caption(network: &str, f: &TemplateFacts) -> R<String> {
    let (now, cta_default) = match f.language.as_str() {
        "hi" => ("अब स्टोर में", "अभी खरीदें"),
        "hinglish" => ("ab store mein", "Abhi shop karein"),
        _ => ("now in store", "Shop now"),
    };
    let price = match f.price {
        Some(p) if f.include_price && p != 0 => format!("{}.", rupees(p)?),
        _ => String::new(),
    };
    let cta = if f.cta.is_empty() { cta_default } else { f.cta.as_str() };
    let parts = [format!("{}, {now}.", trim(&f.title)), price, format!("{cta}.")];
    let text = parts.iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(" ");
    let max = if network == "x" { 200 } else { connector(network)["caption"]["chars"].as_u64().unwrap_or(0) as usize };
    clip16(&text, max)
}

/// `templateHashtags(facts, defaults, max)`.
fn template_hashtags(store_name: &str, collection: Option<&str>, defaults: &[String], max: usize) -> Vec<String> {
    let re = regex::Regex::new(r"[^\p{L}\p{N}_]").expect("tag");
    let tag = |s: &str| re.replace_all(s, "").to_string();
    let mut all: Vec<String> = defaults.to_vec();
    all.push(tag(store_name));
    all.push(collection.map(tag).unwrap_or_default());
    let mut seen: Vec<String> = vec![];
    let mut out = vec![];
    for t in all {
        let t = trim(t.trim_start_matches('#')).to_string();
        if t.is_empty() || seen.contains(&t.to_lowercase()) {
            continue;
        }
        seen.push(t.to_lowercase());
        out.push(t);
    }
    out.truncate(max);
    out
}

/// `composeCaption({ network, caption, hashtags })` with no link (the preview has none).
fn compose_caption(network: &str, caption: &str, hashtags: &[String]) -> R<String> {
    let c = connector(network);
    let chars = c["caption"]["chars"].as_u64().unwrap_or(0) as i64;
    let limit_tags = c["caption"]["hashtags"].as_u64().unwrap_or(0) as usize;
    let mut tags: Vec<String> = vec![];
    for h in hashtags {
        let t = format!("#{}", h.trim_start_matches('#').chars().filter(|ch| !super::ai_client::is_js_ws(*ch)).collect::<String>());
        if len16(&t) > 1 && !tags.contains(&t) {
            tags.push(t);
        }
    }
    tags.truncate(limit_tags);
    let ending = if c["clickableLinks"] == json!(true) { "" } else { "Shop now: link in bio" };
    let tail = [ending.to_string(), tags.join(" ")].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n\n");
    let room = chars - if tail.is_empty() { 0 } else { len16(&tail) as i64 + 2 };
    let text = trim(caption);
    let body = if len16(text) as i64 > room { format!("{}…", trim_end(&slice16(text, (room - 1).max(0) as usize)?)) } else { text.to_string() };
    let whole = [body, tail].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n\n");
    slice16(&whole, chars.max(0) as usize)
}

/// `social.captionPreview` (`previewSocialCaption`): nothing is saved.
pub async fn caption_preview(ctx: &Ctx<'_>, i: In) -> R<V> {
    let raw = i.raw();
    let uuid_re = regex::Regex::new(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$").expect("uuid");
    let product: Uuid = match raw.get("productId").and_then(Value::as_str) {
        Some(s) if uuid_re.is_match(s) => s.parse().map_err(|_| hand_back("productId"))?,
        _ => return Err(hand_back("productId (zod 400 on TS)")),
    };
    let nets: Vec<String> = match raw.get("networks").and_then(Value::as_array) {
        Some(a) if (1..=4).contains(&a.len()) => a
            .iter()
            .map(|n| n.as_str().filter(|n| ["instagram", "facebook", "x", "youtube"].contains(n)).map(str::to_string))
            .collect::<Option<Vec<_>>>()
            .ok_or_else(|| hand_back("networks (zod 400 on TS)"))?,
        _ => return Err(hand_back("networks (zod 400 on TS)")),
    };
    let style_raw = match raw.get("style") {
        None => json!({}),
        Some(v) if v.is_object() => v.clone(),
        Some(_) => return Err(hand_back("style (zod 400 on TS)")),
    };
    let settings = installed(ctx).await?;
    let Some(p) = query_opt_c(ctx, r#"select "title" from "product" where "product"."id" = $1"#, &[&product]).await? else {
        return Err(not_found("Product not found"));
    };
    let title: String = p.get(0);
    let price: Option<i64> = query_opt_c(ctx, r#"select min("price_paise")::int8 from "variant" where ("variant"."product_id" = $1 and "variant"."archived_at" is null and "variant"."price_paise" is not null)"#, &[&product])
        .await?
        .and_then(|r| r.get::<_, Option<i64>>(0));
    let cols = query_c(ctx, r#"select distinct "collection"."title" from "collection_product" inner join "collection" on "collection"."id" = "collection_product"."collection_id" where "collection_product"."product_id" = $1"#, &[&product]).await?;
    if cols.len() > 1 {
        return Err(hand_back("the product is in several collections (TS takes whichever row comes first)"));
    }
    let collection: Option<String> = cols.first().map(|r| r.get(0));
    let shop: String = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get::<_, Option<String>>(0)).unwrap_or_default();
    let style = caption_style(&style_raw);
    let mut networks: Vec<String> = vec![];
    for n in nets {
        if !networks.contains(&n) {
            networks.push(n);
        }
    }
    let reason = if style["mode"] == json!("template") {
        "template"
    } else {
        match super::ai_client::admission_refusal(ctx, "productWriter").await? {
            Some(r) => r,
            None => return Err(hand_back("the AI caption writer would run (not ported: photo and caption guard)")),
        }
    };
    let facts = TemplateFacts {
        title,
        price,
        include_price: style["includePrice"] == json!(true),
        cta: style["cta"].as_str().unwrap_or_default().to_string(),
        language: settings["language"].as_str().unwrap_or("en").to_string(),
    };
    let defaults: Vec<String> = settings["defaultHashtags"].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect();
    let max = style["hashtagCount"].as_u64().unwrap_or(8) as usize;
    let hashtags = template_hashtags(&shop, collection.as_deref(), &defaults, max);
    let mut captions = V::obj();
    let mut composed = V::obj();
    for n in &networks {
        let c = template_caption(n, &facts)?;
        composed = composed.set(n, compose_caption(n, &c, &hashtags)?);
        captions = captions.set(n, c);
    }
    let out = V::obj()
        .set("captions", captions.build())
        .set("hashtags", V::J(json!(hashtags)))
        .set("composed", composed.build())
        .set("aiWritten", false)
        .set("templateReason", reason)
        .set("guarded", V::J(json!({})))
        .build();
    logged(ctx, "social.captionPreview", &i, out).await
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
