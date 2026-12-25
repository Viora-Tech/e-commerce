//! Step-up re-authentication: the oRPC `reauth.*` procedures (packages/api/src/routers/reauth.ts
//! over packages/auth/src/step-up.ts). A signed-in member proves it is still them with a code
//! mailed to their own address or a passkey; success stamps the SAME session's
//! `reauthenticated_at` (no new session). People only: an access token or app (Bearer) session
//! goes to TS.
//!
//! `main.rs` `run()` hands every `reauth.*` path here before the store-procedure table, since these
//! are `protectedProcedure`s (no store scope, no transaction: TS writes them one by one too).
use axum::http::HeaderMap;
use base64::Engine;
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use super::{mail, store, webauthn};
use crate::rpc::{Out, RpcError};
use crate::AppState;

const WINDOW_MS: i64 = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS: i64 = 5;

type R<T> = Result<T, Out>;

fn fb(e: impl std::fmt::Display) -> Out {
    Out::Fallback(format!("db: {e}"))
}

fn bad(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn sha256_hex(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `reauth.*` → Some(outcome); anything else → None (the normal procedure table).
pub async fn call(st: &AppState, path: &str, headers: &HeaderMap, input: Value) -> Option<Out> {
    let name = path.strip_prefix("reauth.")?;
    if !matches!(name, "status" | "sendOtp" | "passkeyOptions" | "verify") {
        return Some(Out::Fallback("unknown reauth procedure".into()));
    }
    Some(match run(st, name, headers, input).await {
        Ok(o) | Err(o) => o,
    })
}

// rust-api-ok: auth tables are platform-level (no store_id, no RLS), written one by one like TS
async fn run(st: &AppState, name: &str, headers: &HeaderMap, input: Value) -> R<Out> {
    // `apiPrincipal` (access tokens) and app sessions are TS's.
    if headers.contains_key(axum::http::header::AUTHORIZATION) {
        return Err(Out::Fallback("Bearer caller (TS)".into()));
    }
    let Some(cfg) = super::config() else { return Err(Out::Fallback("auth config missing".into())) };
    let client = st.pool.get().await.map_err(|e| Out::Fallback(format!("pool: {e}")))?;
    let now = Utc::now();
    let session = crate::auth::session(&client, headers, &st.secret, now).await?;
    if session.session_id.starts_with("mobile:") {
        return Err(Out::Fallback("app session (TS)".into()));
    }
    let db = &client;
    match name {
        "status" => {
            let st = db.prepare_cached("select exists(select 1 from passkey where user_id = $1)").await.map_err(fb)?;
            let has: bool = db.query_one(&st, &[&session.user_id]).await.map_err(fb)?.get(0);
            let at = db.prepare_cached("select reauthenticated_at from session where id = $1").await.map_err(fb)?;
            let fresh = match db.query_opt(&at, &[&session.session_id]).await.map_err(fb)? {
                Some(r) => {
                    let age = (now - r.get::<_, DateTime<Utc>>(0)).num_milliseconds();
                    (0..=WINDOW_MS).contains(&age)
                }
                None => false,
            };
            Ok(Out::Ok(json!({ "method": if has { "passkey" } else { "otp" }, "fresh": fresh }).into()))
        }
        "sendOtp" => {
            let Some(platform) = mail::platform() else { return Err(Out::Fallback("no platform email sender".into())) };
            limit(st, "step-up-otp-send", &session.user_id, 5, |m| format!("Too many codes. Try again in about {m} minute(s).")).await?;
            let code = format!("{:06}", u32::from_be_bytes(store::random_bytes(4).try_into().unwrap_or([0; 4])) % 1_000_000);
            let identifier = format!("step-up-otp:{}", session.user_id);
            store::delete_verification(db, &identifier).await.map_err(Out::Fallback)?;
            insert_value(db, &identifier, &json!({ "hash": sha256_hex(&code), "attempts": 0 }).to_string(), now + Duration::minutes(10), now).await?;
            if !mail::send_login_code(platform, &session.email, &code).await {
                return Err(Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Could not send the code. Try again in a minute.")));
            }
            Ok(Out::Ok(json!({ "ok": true }).into()))
        }
        "passkeyOptions" => {
            let creds = db.prepare_cached("select credential_id, transports from passkey where user_id = $1").await.map_err(fb)?;
            let rows = db.query(&creds, &[&session.user_id]).await.map_err(fb)?;
            let mut allow = Vec::new();
            for r in rows {
                let id: String = r.get(0);
                let transports: Option<String> = r.get(1);
                if webauthn::b64url(&id).is_none() {
                    return Err(Out::Fallback("stored credential id is not base64url (TS throws)".into()));
                }
                let mut o = Map::new();
                o.insert("id".into(), id.trim_end_matches('=').into());
                let parts: Vec<&str> = transports.as_deref().unwrap_or("").split(',').filter(|s| !s.is_empty()).collect();
                if !parts.is_empty() {
                    o.insert("transports".into(), json!(parts));
                }
                o.insert("type".into(), "public-key".into());
                allow.push(Value::Object(o));
            }
            let challenge = webauthn::b64url_encode(&store::random_bytes(32));
            let identifier = format!("step-up-passkey:{}", session.session_id);
            store::delete_verification(db, &identifier).await.map_err(Out::Fallback)?;
            insert_value(db, &identifier, &json!({ "challenge": challenge, "rpId": cfg.rp_id }).to_string(), now + Duration::minutes(5), now).await?;
            Ok(Out::Ok(
                json!({ "rpId": cfg.rp_id, "challenge": challenge, "allowCredentials": allow, "timeout": 60000, "userVerification": "required" }).into(),
            ))
        }
        _ => verify(st, cfg, db, &session, input, now).await,
    }
}

/// A `verification` row with a `newId()` id (step-up rows use the app's UUIDv7, not Better Auth's).
async fn insert_value(db: &store::Db, identifier: &str, value: &str, expires: DateTime<Utc>, now: DateTime<Utc>) -> R<()> {
    let sql = format!(
        // rust-api-ok: NEW_ID_SQL (procs::writes, `newId()`) is a fixed fragment
        "insert into verification (id, identifier, value, expires_at, created_at, updated_at) values ({}::text, $1, $2, $3, $4, $4)",
        crate::procs::writes::NEW_ID_SQL
    );
    let st = db.prepare_cached(&sql).await.map_err(fb)?;
    db.execute(&st, &[&identifier, &value, &expires, &now]).await.map_err(fb)?;
    Ok(())
}

async fn mark(db: &store::Db, s: &crate::auth::Session, now: DateTime<Utc>) -> R<()> {
    let st = db.prepare_cached("update session set reauthenticated_at = $3 where id = $1 and user_id = $2").await.map_err(fb)?;
    db.execute(&st, &[&s.session_id, &s.user_id, &now]).await.map_err(fb)?;
    Ok(())
}

async fn verify(st: &AppState, cfg: &super::Config, db: &store::Db, s: &crate::auth::Session, input: Value, now: DateTime<Utc>) -> R<Out> {
    let obj = match &input {
        Value::Object(o) => o.clone(),
        _ => return Err(Out::Fallback("verify input is not an object (TS gives the Zod error)".into())),
    };
    let otp = match obj.get("otp") {
        None => None,
        Some(Value::String(v)) if (1..=12).contains(&v.encode_utf16().count()) => Some(v.clone()),
        Some(_) => return Err(Out::Fallback("verify otp invalid (TS gives the Zod error)".into())),
    };
    if let Some(otp) = otp {
        limit(st, "step-up-otp-verify", &s.user_id, 10, |m| format!("Too many tries. Try again in about {m} minute(s).")).await?;
        return if verify_otp(db, s, &otp, now).await? { Ok(Out::Ok(json!({ "ok": true }).into())) } else { Err(bad("That code is wrong or expired.")) };
    }
    let Some(resp) = obj.get("passkeyResponse") else { return Err(bad("Provide an OTP or a passkey response.")) };
    let wrong = || Err(bad("That passkey didn't verify."));
    // Everything that only reads comes first, so an answer we cannot judge goes to TS before the
    // challenge is spent.
    let id = resp.get("id").and_then(|v| v.as_str()).map(str::to_string);
    let parsed = match &id {
        Some(_) => match webauthn::parse_assertion(resp) {
            Ok(p) => Some(p),
            Err(why) => return Err(Out::Fallback(format!("step-up assertion: {why}"))),
        },
        None => None,
    };
    let row = match &id {
        Some(id) => {
            let pkq = db.prepare_cached("select public_key, counter from passkey where credential_id = $1 and user_id = $2").await.map_err(fb)?;
            db.query_opt(&pkq, &[id, &s.user_id]).await.map_err(fb)?
        }
        None => None,
    };
    let key = row.as_ref().and_then(|r| base64::engine::general_purpose::STANDARD.decode(r.get::<_, String>(0)).ok());
    if let Some(k) = &key {
        if webauthn::cose_alg(k).is_none() {
            return Err(Out::Fallback("passkey algorithm not handled here".into()));
        }
    }
    // takeChallenge: deleted in the statement that reads it.
    let take = db.prepare_cached("delete from verification where identifier = $1 returning value, expires_at").await.map_err(fb)?;
    let taken = db.query(&take, &[&format!("step-up-passkey:{}", s.session_id)]).await.map_err(fb)?;
    let challenge = taken.first().and_then(|r| {
        if r.get::<_, DateTime<Utc>>(1) <= now {
            return None;
        }
        let v: Value = serde_json::from_str(&r.get::<_, String>(0)).ok()?;
        (v.get("rpId").and_then(|x| x.as_str()) == Some(cfg.rp_id.as_str())).then_some(())?;
        v.get("challenge").and_then(|x| x.as_str()).map(str::to_string)
    });
    let (Some(challenge), Some(id), Some(parsed), Some(row), Some(key)) = (challenge, id, parsed, row, key) else { return wrong() };
    let stored: i32 = row.get(1);
    let Ok(counter) = webauthn::verify_assertion(&parsed, &challenge, &cfg.origin, &cfg.rp_id, &key, stored as i64, true) else { return wrong() };
    let upd = db.prepare_cached("update passkey set counter = $3 where credential_id = $1 and user_id = $2").await.map_err(fb)?;
    db.execute(&upd, &[&id, &s.user_id, &(counter as i32)]).await.map_err(fb)?;
    mark(db, s, now).await?;
    Ok(Out::Ok(json!({ "ok": true }).into()))
}

/// `verifyStepUpOtp`.
async fn verify_otp(db: &store::Db, s: &crate::auth::Session, otp: &str, now: DateTime<Utc>) -> R<bool> {
    let identifier = format!("step-up-otp:{}", s.user_id);
    let vq = db.prepare_cached("select value, expires_at from verification where identifier = $1 limit 1").await.map_err(fb)?;
    let Some(row) = db.query_opt(&vq, &[&identifier]).await.map_err(fb)? else { return Ok(false) };
    let burn = || store::delete_verification(db, &identifier);
    if row.get::<_, DateTime<Utc>>(1) <= now {
        burn().await.map_err(Out::Fallback)?;
        return Ok(false);
    }
    let Ok(parsed) = serde_json::from_str::<Value>(&row.get::<_, String>(0)) else {
        burn().await.map_err(Out::Fallback)?;
        return Ok(false);
    };
    let attempts = parsed.get("attempts").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let Some(hash) = parsed.get("hash").and_then(|v| v.as_str()).filter(|_| attempts < OTP_MAX_ATTEMPTS as f64) else {
        burn().await.map_err(Out::Fallback)?;
        return Ok(false);
    };
    if attempts.fract() != 0.0 {
        return Err(Out::Fallback("odd attempt count".into()));
    }
    let attempts = attempts as i64;
    if !webauthn::ct_eq(sha256_hex(otp).as_bytes(), hash.as_bytes()) {
        if attempts + 1 >= OTP_MAX_ATTEMPTS {
            burn().await.map_err(Out::Fallback)?;
        } else {
            let upd = db.prepare_cached("update verification set value = $2, updated_at = $3 where identifier = $1").await.map_err(fb)?;
            db.execute(&upd, &[&identifier, &json!({ "hash": hash, "attempts": attempts + 1 }).to_string(), &now]).await.map_err(fb)?;
        }
        return Ok(false);
    }
    burn().await.map_err(Out::Fallback)?;
    mark(db, s, now).await?;
    Ok(true)
}

/// `checkRateLimit(redisStore, 'ratelimit:<scope>:<userId>', { limit, windowMs: 10 min })`: the
/// same sliding window as `procs::heavy` (core `createRedisRateLimitStore`).
async fn limit(st: &AppState, scope: &str, user_id: &str, max: i64, message: impl Fn(i64) -> String) -> R<()> {
    use crate::redis::Reply;
    let rd = st.redis.as_ref().ok_or_else(|| Out::Fallback("no REDIS_URL (step-up limit)".into()))?;
    let window = 10 * 60 * 1000i64;
    let now = Utc::now().timestamp_millis();
    let key = format!("ratelimit:{scope}:{user_id}");
    let member = format!("{now}-{}", store::random_string(6, store::LOWER_DIGITS));
    let cmds = vec![
        vec!["ZREMRANGEBYSCORE".into(), key.clone(), "0".into(), (now - window).to_string()],
        vec!["ZADD".into(), key.clone(), now.to_string(), member],
        vec!["ZRANGE".into(), key.clone(), "0".into(), "0".into(), "WITHSCORES".into()],
        vec!["ZCARD".into(), key.clone()],
        vec!["PEXPIRE".into(), key, window.to_string()],
    ];
    let r = rd.pipeline(&cmds).await.map_err(|e| Out::Fallback(format!("redis: {e}")))?;
    if r.len() != 5 || r.iter().any(|x| matches!(x, Reply::Err(_))) {
        return Err(Out::Fallback("redis: bad limit reply".into()));
    }
    let count = match &r[3] {
        Reply::Int(n) => *n,
        _ => 1,
    };
    if count <= max {
        return Ok(());
    }
    let oldest = match &r[2] {
        Reply::Arr(Some(a)) if a.len() >= 2 => match &a[1] {
            Reply::Str(Some(b)) => std::str::from_utf8(b).ok().and_then(|s| s.parse::<f64>().ok()).filter(|f| f.is_finite()).map(|f| f as i64).unwrap_or(now),
            _ => now,
        },
        _ => now,
    };
    let retry_ms = (window - (now - oldest)).max(0);
    let secs = ((retry_ms + 999) / 1000).max(1);
    Err(Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, message((secs + 59) / 60))))
}
