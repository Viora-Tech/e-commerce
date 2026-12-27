//! The Pixels app's changes (`pixels.create`, `update`, `setToken`, `clearToken`, `setStatus`,
//! `remove`, `sendTest`; packages/api/src/routers/pixels.ts over core/src/pixels/connections.ts).
//! A token is checked with Meta first (`verifyPixelToken`, meta_graph.rs) and stored with
//! `encryptSecret`; responses carry only its last 4. The reads are in kit_batch9.rs.
use super::kit_batch8::day_key_ist;
use super::kit_writes_a::{parse_in, uuid_at};
use super::meta_graph::{self, Failure};
use super::tables::PIXEL_CONNECTION;
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use super::writes::NEW_ID_SQL;
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio_postgres::Row;

const MAX_PIXELS_PER_STORE: i64 = 10;
/// `TOKEN_CHECK_CODE`: test events only, kept out of Meta's reporting.
const TOKEN_CHECK_CODE: &str = "TOKENCHECK";

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// `refusal`: a `CommerceError` reaches the admin as its own words (NOT_FOUND or 412).
fn refused(code: &str, msg: impl Into<String>) -> Out {
    if code.ends_with("NOT_FOUND") {
        Out::Err(RpcError::new("NOT_FOUND", 404, msg))
    } else {
        Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
    }
}

fn not_found() -> Out {
    refused("PIXEL_NOT_FOUND", "That pixel no longer exists")
}

/// The router's `installed`.
async fn installed(ctx: &Ctx<'_>) -> R<()> {
    super::kit::require_app(ctx, "pixels", "Install the Pixels app first").await
}

/// `<every pixel_connection column>` for a RETURNING list.
fn cols() -> String {
    PIXEL_CONNECTION.cols.iter().map(|(_, e)| *e).collect::<Vec<_>>().join(", ")
}

/// `publicPixel`: never the token, only whether there is one and its hint.
fn public_pixel(r: &Row) -> V {
    let f = PIXEL_CONNECTION.fields(r);
    let g = |k: &str| super::field(&f, k).clone();
    let has_token = matches!(g("tokenEnc"), V::S(ref s) if !s.is_empty());
    let test_code = match g("testEventCode") {
        V::Null => V::S(String::new()),
        v => v,
    };
    V::obj()
        .set("id", g("id"))
        .set("platform", g("platform"))
        .set("pixelId", g("pixelId"))
        .set("name", g("name"))
        .set("hasToken", has_token)
        .set("tokenHint", g("tokenHint"))
        .set("testEventCode", test_code)
        .set("events", g("events"))
        .set("purchaseTrigger", g("purchaseTrigger"))
        .set("status", g("status"))
        .set("lastError", g("lastError"))
        .set("lastErrorAt", g("lastErrorAt"))
        .set("lastSentAt", g("lastSentAt"))
        .set("createdAt", g("createdAt"))
        .build()
}

/// `row(tx, id)`.
async fn row(ctx: &Ctx<'_>, id: &uuid::Uuid) -> R<Row> {
    // rust-api-ok: the generated pixel_connection column list
    let sql = format!(r#"{} where "pixel_connection"."id" = $1"#, PIXEL_CONNECTION.select());
    query_opt_c(ctx, &sql, &[id]).await?.ok_or_else(not_found)
}

fn s_of(r: &Row, k: &str) -> Option<String> {
    match super::field(&PIXEL_CONNECTION.fields(r), k) {
        V::S(s) => Some(s.clone()),
        _ => None,
    }
}

fn secret(ctx: &Ctx<'_>) -> R<String> {
    ctx.keys.current.clone().ok_or_else(|| hand_back("no SETTINGS_SECRET"))
}

/// `hint(token)`: its last 4 characters (a token with non-ASCII text hands back).
fn hint(token: &str) -> R<String> {
    if !token.is_ascii() {
        return Err(hand_back("token with non-ASCII text"));
    }
    Ok(token[token.len().saturating_sub(4)..].to_string())
}

fn sha256(v: &str) -> String {
    let d = Sha256::digest(v.as_bytes());
    d.iter().map(|b| format!("{b:02x}")).collect()
}

/// `crypto.randomUUID()` (a v4 id), from Postgres.
async fn random_uuid(ctx: &Ctx<'_>) -> R<String> {
    let r = query_c(ctx, "select gen_random_uuid()::text", &[]).await?;
    r.first().map(|r| r.get::<_, String>(0)).ok_or_else(|| hand_back("no random uuid"))
}

/// `buildMetaEvent({ name: 'PageView', eventId, at, user })` with `user` already hashed.
fn page_view(event_id: &str, at: &DateTime<Utc>, user: Value) -> Value {
    json!({
        "event_name": "PageView",
        "event_time": at.timestamp_millis().div_euclid(1000),
        "event_id": event_id,
        "action_source": "website",
        "user_data": user,
    })
}

/// `hashUserData({})`: only the default country.
fn no_user() -> Value {
    json!({ "country": [sha256("in")] })
}

/// `checkedToken`: Meta must accept the token for this pixel; its name when Meta tells it.
async fn checked_token(ctx: &Ctx<'_>, pixel_id: &str, token: &str) -> R<Option<String>> {
    let read = meta_graph::verify_token(pixel_id, token).await.map_err(hand_back)?;
    let result: Result<Option<String>, Failure> = match read {
        Ok(name) => Ok(name),
        Err(f) if f.kind != "fail" || f.code != Some(100) => Err(f),
        Err(_) => {
            // A dataset token can send but not read: one test event decides.
            let at = Utc::now();
            let ev = page_view(&random_uuid(ctx).await?, &at, json!({ "em": [sha256("token-check@koomerce.app")], "country": [sha256("in")] }));
            match meta_graph::send_events(pixel_id, token, json!([ev]), Some(TOKEN_CHECK_CODE), 10_000).await.map_err(hand_back)? {
                Ok(_) => Ok(None),
                Err(f) => Err(f),
            }
        }
    };
    match result {
        Ok(name) => Ok(name),
        Err(f) if f.kind == "retry" => Err(refused("PIXEL_TOKEN_REFUSED", "Meta did not answer. Try again in a minute.")),
        Err(f) => Err(refused("PIXEL_TOKEN_REFUSED", format!("Meta refused this token for pixel {pixel_id}: {}", f.message))),
    }
}

fn opt_s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(str::to_string)
}

/// `pixels.create` (`createPixel`).
pub async fn create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pixels_create"), &i)?;
    installed(ctx).await?;
    let platform = opt_s(&input, "platform").unwrap_or_else(|| "meta".into());
    let pixel_id = opt_s(&input, "pixelId").ok_or_else(|| hand_back("input: pixelId"))?;
    let token = opt_s(&input, "token");
    let name = opt_s(&input, "name").unwrap_or_default();
    let test_code = opt_s(&input, "testEventCode").unwrap_or_default();
    let trigger = opt_s(&input, "purchaseTrigger").unwrap_or_else(|| "placed".into());
    let events: Vec<String> = input.get("events").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
    let n: i64 = query_c(ctx, r#"select count(*)::int8 from "pixel_connection""#, &[]).await?.first().map(|r| r.get(0)).unwrap_or(0);
    if n >= MAX_PIXELS_PER_STORE {
        return Err(refused("PIXEL_LIMIT", format!("A store can have up to {MAX_PIXELS_PER_STORE} pixels")));
    }
    let dupe = query_opt_c(ctx, r#"select "pixel_connection"."id" from "pixel_connection" where ("pixel_connection"."platform" = $1 and "pixel_connection"."pixel_id" = $2)"#, &[&platform, &pixel_id]).await?;
    if dupe.is_some() {
        return Err(refused("PIXEL_EXISTS", "This pixel is already added"));
    }
    let meta_name = match token.as_deref() {
        Some(t) => checked_token(ctx, &pixel_id, t).await?,
        None => None,
    };
    let (enc, tok_hint) = match token.as_deref() {
        Some(t) => (Some(crate::crypto::encrypt_secret(t, &secret(ctx)?)), Some(hint(t)?)),
        None => (None, None),
    };
    let final_name = if !name.is_empty() { name } else { meta_name.clone().unwrap_or_default() };
    let test: Option<String> = if test_code.is_empty() { None } else { Some(test_code) };
    let user_id = ctx.session.user_id.clone();
    let sql = format!(
        // rust-api-ok: the generated pixel_connection column list as the RETURNING list
        r#"insert into "pixel_connection" ("id", "store_id", "platform", "pixel_id", "name", "token_enc", "token_hint", "test_event_code", "events", "purchase_trigger", "created_by") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning {}"#,
        cols()
    );
    let rows = query_c(ctx, &sql, &[&ctx.scope.member.store_id, &platform, &pixel_id, &final_name, &enc, &tok_hint, &test, &events, &trigger, &user_id]).await?;
    let p = rows.first().ok_or_else(|| hand_back("pixel insert returned nothing"))?;
    let out = V::obj().set("pixel", public_pixel(p)).set("metaName", meta_name.map(V::S).unwrap_or(V::Null)).build();
    super::writes::record_change(ctx, "pixels.create", &i, &out).await;
    Ok(out)
}

/// `pixels.update` (`updatePixel`): only the fields sent change.
pub async fn update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pixels_update"), &i)?;
    let id = uuid_at(&input, "id")?;
    installed(ctx).await?;
    row(ctx, &id).await?;
    let name = opt_s(&input, "name");
    let events: Option<Vec<String>> = input.get("events").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect());
    let trigger = opt_s(&input, "purchaseTrigger");
    let test_sent = input.get("testEventCode").is_some_and(Value::is_string);
    let test: Option<String> = opt_s(&input, "testEventCode").filter(|s| !s.is_empty());
    let now = Utc::now();
    let sql = format!(
        // rust-api-ok: fixed SET list (each field kept unless sent) and the generated RETURNING list
        r#"update "pixel_connection" set "name" = case when $2 then $3 else "name" end, "events" = case when $4 then $5 else "events" end, "purchase_trigger" = case when $6 then $7 else "purchase_trigger" end, "test_event_code" = case when $8 then $9 else "test_event_code" end, "updated_at" = $10 where "pixel_connection"."id" = $1 returning {}"#,
        cols()
    );
    let rows = query_c(
        ctx,
        &sql,
        &[&id, &name.is_some(), &name.clone().unwrap_or_default(), &events.is_some(), &events.clone().unwrap_or_default(), &trigger.is_some(), &trigger.clone().unwrap_or_default(), &test_sent, &test, &now],
    )
    .await?;
    let p = rows.first().ok_or_else(not_found)?;
    let out = public_pixel(p);
    super::writes::record_change(ctx, "pixels.update", &i, &out).await;
    Ok(out)
}

/// `pixels.setToken` (`setPixelToken`): Meta must accept it; an errored pixel comes back to active.
pub async fn set_token(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pixels_set_token"), &i)?;
    let id = uuid_at(&input, "id")?;
    let token = opt_s(&input, "token").ok_or_else(|| hand_back("input: token"))?;
    installed(ctx).await?;
    let current = row(ctx, &id).await?;
    let pixel_id = s_of(&current, "pixelId").unwrap_or_default();
    let meta_name = checked_token(ctx, &pixel_id, &token).await?;
    let enc = crate::crypto::encrypt_secret(&token, &secret(ctx)?);
    let h = hint(&token)?;
    let now = Utc::now();
    let sql = format!(
        // rust-api-ok: fixed SET list and the generated RETURNING list
        r#"update "pixel_connection" set "token_enc" = $2, "token_hint" = $3, "status" = case when "status" = 'errored' then 'active' else "status" end, "last_error" = null, "last_error_at" = null, "updated_at" = $4 where "pixel_connection"."id" = $1 returning {}"#,
        cols()
    );
    let rows = query_c(ctx, &sql, &[&id, &enc, &h, &now]).await?;
    let p = rows.first().ok_or_else(not_found)?;
    let out = V::obj().set("pixel", public_pixel(p)).set("metaName", meta_name.map(V::S).unwrap_or(V::Null)).build();
    super::writes::record_change(ctx, "pixels.setToken", &i, &out).await;
    Ok(out)
}

/// `pixels.clearToken` (`clearPixelToken`): back to browser only.
pub async fn clear_token(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pixels_id"), &i)?;
    let id = uuid_at(&input, "id")?;
    installed(ctx).await?;
    row(ctx, &id).await?;
    let now = Utc::now();
    let sql = format!(
        // rust-api-ok: fixed SET list and the generated RETURNING list
        r#"update "pixel_connection" set "token_enc" = null, "token_hint" = null, "status" = case when "status" = 'errored' then 'active' else "status" end, "last_error" = null, "last_error_at" = null, "updated_at" = $2 where "pixel_connection"."id" = $1 returning {}"#,
        cols()
    );
    let rows = query_c(ctx, &sql, &[&id, &now]).await?;
    let out = public_pixel(rows.first().ok_or_else(not_found)?);
    super::writes::record_change(ctx, "pixels.clearToken", &i, &out).await;
    Ok(out)
}

/// `pixels.setStatus` (`setPixelStatus`): an errored pixel needs a new token to come back on.
pub async fn set_status(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pixels_set_status"), &i)?;
    let id = uuid_at(&input, "id")?;
    let status = opt_s(&input, "status").ok_or_else(|| hand_back("input: status"))?;
    installed(ctx).await?;
    let current = row(ctx, &id).await?;
    if s_of(&current, "status").as_deref() == Some("errored") && status == "active" {
        return Err(refused("PIXEL_TOKEN_NEEDED", "Paste a new token to switch this pixel back on"));
    }
    let now = Utc::now();
    let sql = format!(
        // rust-api-ok: fixed SET list and the generated RETURNING list
        r#"update "pixel_connection" set "status" = $2, "updated_at" = $3 where "pixel_connection"."id" = $1 returning {}"#,
        cols()
    );
    let rows = query_c(ctx, &sql, &[&id, &status, &now]).await?;
    let out = public_pixel(rows.first().ok_or_else(not_found)?);
    super::writes::record_change(ctx, "pixels.setStatus", &i, &out).await;
    Ok(out)
}

/// `pixels.remove` (`removePixel`).
pub async fn remove(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pixels_id"), &i)?;
    let id = uuid_at(&input, "id")?;
    installed(ctx).await?;
    row(ctx, &id).await?;
    exec_c(ctx, r#"delete from "pixel_connection" where "pixel_connection"."id" = $1"#, &[&id]).await?;
    let out = V::obj().set("ok", true).build();
    super::writes::record_change(ctx, "pixels.remove", &i, &out).await;
    Ok(out)
}

/// `matchedOf(event)` for an event whose user data is only the country: every flag false.
fn matched_none() -> Value {
    json!({ "em": false, "ph": false, "fn": false, "ln": false, "ct": false, "st": false, "zp": false, "external_id": false, "fbp": false, "fbc": false, "ip": false, "ua": false })
}

/// `pixels.sendTest` (`sendPixelTest`): one PageView with the pixel's test event code, now,
/// logged as a `test` event and counted on its IST day.
pub async fn send_test(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_pixels_id"), &i)?;
    let id = uuid_at(&input, "id")?;
    installed(ctx).await?;
    let p = row(ctx, &id).await?;
    let Some(blob) = s_of(&p, "tokenEnc") else {
        return Err(refused("PIXEL_NO_TOKEN", "Add a Conversions API token first"));
    };
    let Some(test_code) = s_of(&p, "testEventCode").filter(|s| !s.is_empty()) else {
        return Err(refused("PIXEL_NO_TEST_CODE", "Add the test event code from Events Manager first"));
    };
    let token = match crate::crypto::decrypt_secret(&blob, ctx.keys) {
        Ok(Some(t)) => t,
        Ok(None) => return Err(hand_back("token does not decrypt (TS throws)")),
        Err(w) => return Err(hand_back(format!("token: {w}"))),
    };
    let pixel_id = s_of(&p, "pixelId").unwrap_or_default();
    let now = Utc::now();
    let event_id = random_uuid(ctx).await?;
    let ev = page_view(&event_id, &now, no_user());
    let r = meta_graph::send_events(&pixel_id, &token, json!([ev]), Some(&test_code), 10_000).await.map_err(hand_back)?;
    let (ok, status, fbtrace, message) = match &r {
        Ok((st, fb)) => (true, *st, fb.clone(), None),
        Err(f) => (false, f.status, f.fbtrace.clone(), Some(f.message.clone())),
    };
    let http: Option<i32> = if status == 0 { None } else { Some(i32::from(status)) };
    let error: Option<String> = match &message {
        Some(m) if !ok => Some(meta_graph::clean(m, None).map_err(hand_back)?),
        _ => None,
    };
    let sent_at: Option<DateTime<Utc>> = if ok { Some(now) } else { None };
    let outcome = if ok { "sent" } else { "failed" };
    let store = ctx.scope.member.store_id;
    let matched = matched_none();
    exec_c(
        ctx,
        // rust-api-ok: one log row (upsertLogRow), NEW_ID_SQL is a fixed expression
        &format!(
            r#"insert into "pixel_event_log" ("id", "store_id", "connection_id", "event_name", "event_id", "origin", "status", "http_status", "fbtrace_id", "error", "attempts", "matched", "sent_at") values ({NEW_ID_SQL}, $1, $2, 'PageView', $3, 'test', $4, $5, $6, $7, 1, $8, $9) on conflict ("connection_id", "event_name", "event_id", "origin") do update set "status" = $4, "http_status" = $5, "fbtrace_id" = $6, "error" = $7, "attempts" = 1, "matched" = $8, "sent_at" = $9"#
        ),
        &[&store, &id, &event_id, &outcome, &http, &fbtrace, &error, &matched, &sent_at],
    )
    .await?;
    let day = day_key_ist(now.timestamp_millis());
    let (s, f) = if ok { (1i32, 0i32) } else { (0, 1) };
    exec_c(
        ctx,
        // rust-api-ok: bumpDay's upsert; the outcome column is one of two fixed names
        &format!(
            r#"insert into "pixel_event_day" ("store_id", "connection_id", "day", "event_name", "origin", "sent", "failed", "skipped") values ($1, $2, $3::text::date, 'PageView', 'test', $4, $5, 0) on conflict ("connection_id", "day", "event_name", "origin") do update set "{outcome}" = "pixel_event_day"."{outcome}" + 1"#
        ),
        &[&store, &id, &day, &s, &f],
    )
    .await?;
    let out = if ok {
        V::obj().set("ok", true).set("fbtraceId", fbtrace.map(V::S).unwrap_or(V::Null)).build()
    } else {
        V::obj().set("ok", false).set("message", message.unwrap_or_default()).build()
    };
    super::writes::record_change(ctx, "pixels.sendTest", &i, &out).await;
    Ok(out)
}
