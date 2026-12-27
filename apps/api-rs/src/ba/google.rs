//! "Continue with Google" (`POST /sign-in/social` and `GET /callback/google`), as Better Auth
//! 1.7.14 runs it for `createMerchantAuth`: database-kept OAuth state (`auth-state:<state>` and
//! the signed `state` cookie), PKCE, the code exchanged at Google's token endpoint, the profile
//! read from the id token Google returned over TLS (Better Auth does not re-verify it), and
//! `handleOAuthUserInfo` with our `validateMerchantUserInfo` gate (Google must say the address is
//! verified). Google's tokens are kept on the account row encrypted (`encryptOAuthTokens`):
//! XChaCha20-Poly1305 under SHA-256(secret), a random 24-byte nonce in front, hex.
//!
//! `GOOGLE_TOKEN_URL` points the exchange elsewhere (tests: a local fake); unset it is
//! `https://oauth2.googleapis.com/token`.
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use super::cookies;
use super::store::{self, now_ms, Sess};
use super::{fallback, Config, Out, Reply, Req};

type R = Result<Reply, Out>;

fn dbe(e: impl std::fmt::Display) -> Out {
    Out::Fallback(store::db_err(e))
}

const AUTH_ENDPOINT: &str = "https://accounts.google.com/o/oauth2/v2/auth";

/// `symmetricEncrypt({ key: secret, data })` with a plain string secret.
pub fn encrypt_token(secret: &str, data: &str) -> Option<String> {
    let key = Sha256::digest(secret.as_bytes());
    let cipher = XChaCha20Poly1305::new_from_slice(&key).ok()?;
    let nonce = store::random_bytes(24);
    let ct = cipher.encrypt(XNonce::from_slice(&nonce), data.as_bytes()).ok()?;
    let mut out = nonce;
    out.extend_from_slice(&ct);
    Some(out.iter().map(|b| format!("{b:02x}")).collect())
}

/// `symmetricDecrypt` (tests and tools).
#[cfg(test)]
pub fn decrypt_token(secret: &str, hex: &str) -> Option<String> {
    let bytes: Option<Vec<u8>> = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok()).collect();
    let bytes = bytes?;
    if bytes.len() < 24 {
        return None;
    }
    let key = Sha256::digest(secret.as_bytes());
    let cipher = XChaCha20Poly1305::new_from_slice(&key).ok()?;
    let pt = cipher.decrypt(XNonce::from_slice(&bytes[..24]), &bytes[24..]).ok()?;
    String::from_utf8(pt).ok()
}

/// `appendQueryParams(url, params)`: root-relative URLs stay relative.
pub fn append_query(input: &str, params: &[(&str, &str)]) -> Option<String> {
    const REF: &str = "https://better-auth.invalid";
    let relative = input.starts_with('/');
    if input.starts_with("//") || input.starts_with("/\\") {
        return None;
    }
    let mut u = if relative { url::Url::parse(REF).ok()?.join(input).ok()? } else { url::Url::parse(input).ok()? };
    if relative && u.origin().ascii_serialization() != REF {
        return None;
    }
    let query = url::form_urlencoded::Serializer::new(String::new()).extend_pairs(params.iter()).finish();
    if query.is_empty() {
        return Some(input.to_string());
    }
    let next = match u.query() {
        Some(q) if !q.is_empty() => format!("{q}{}{query}", if q.ends_with('&') { "" } else { "&" }),
        _ => query,
    };
    u.set_query(Some(&next));
    let href = u.to_string();
    Some(if relative { href[REF.len()..].to_string() } else { href })
}

// ---- POST /sign-in/social ----

/// Starts the Google redirect. The caller already checked origin and the callback URLs.
pub async fn sign_in(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    let Some((client_id, _)) = cfg.google.as_ref() else { return Err(fallback("Google sign-in off")) };
    let Some(b) = req.body.as_ref().and_then(|b| b.as_object()) else { return Err(fallback("social body")) };
    let allowed = ["provider", "callbackURL", "errorCallbackURL", "newUserCallbackURL", "disableRedirect", "requestSignUp"];
    if !b.keys().all(|k| allowed.contains(&k.as_str())) {
        return Err(fallback("social body has fields handled in TS"));
    }
    if b.get("provider").and_then(|v| v.as_str()) != Some("google") {
        return Err(fallback("not the google provider"));
    }
    let s = |k: &str| -> Result<Option<String>, Out> {
        match b.get(k) {
            None => Ok(None),
            Some(Value::String(v)) => Ok(Some(v.clone())),
            Some(_) => Err(fallback(format!("social {k} type"))),
        }
    };
    let flag = |k: &str| -> Result<Option<bool>, Out> {
        match b.get(k) {
            None => Ok(None),
            Some(Value::Bool(v)) => Ok(Some(*v)),
            Some(_) => Err(fallback(format!("social {k} type"))),
        }
    };
    let callback = s("callbackURL")?.filter(|v| !v.is_empty()).unwrap_or_else(|| cfg.base_url.clone());
    let error_url = s("errorCallbackURL")?;
    let new_user_url = s("newUserCallbackURL")?;
    let disable_redirect = flag("disableRedirect")?.unwrap_or(false);
    let request_sign_up = flag("requestSignUp")?;

    let now = now_ms();
    let code_verifier = store::random_string(128, store::URLSAFE);
    let state = store::random_string(32, store::URLSAFE);
    // `{...stateData, oauthState}` as JSON.stringify writes it (undefined keys dropped).
    let mut data = Map::new();
    data.insert("callbackURL".into(), callback.into());
    data.insert("codeVerifier".into(), code_verifier.clone().into());
    if let Some(e) = error_url {
        data.insert("errorURL".into(), e.into());
    }
    if let Some(n) = new_user_url {
        data.insert("newUserURL".into(), n.into());
    }
    data.insert("expiresAt".into(), (now.timestamp_millis() + 600_000).into());
    if let Some(r) = request_sign_up {
        data.insert("requestSignUp".into(), r.into());
    }
    data.insert("oauthState".into(), state.clone().into());

    let mut out = Reply::new();
    let name = cookies::name(cfg, "state");
    out.cookies.push(cookies::line(cfg, &name, &cookies::sign_value(&state, secret), Some(300)));
    store::create_verification(db, &format!("auth-state:{state}"), &Value::Object(data).to_string(), now + Duration::minutes(10), now)
        .await
        .map_err(fb)?;

    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(code_verifier.as_bytes()));
    let redirect_uri = format!("{}/callback/google", cfg.auth_base);
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("response_type", "code")
        .append_pair("client_id", client_id)
        .append_pair("state", &state)
        .append_pair("scope", "email profile openid")
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("prompt", "select_account")
        .append_pair("code_challenge_method", "S256")
        .append_pair("code_challenge", &challenge)
        .append_pair("include_granted_scopes", "true")
        .finish();
    let url = format!("{AUTH_ENDPOINT}?{query}");
    if !disable_redirect {
        out.headers.push(("location", url.clone()));
    }
    Ok(out.json(json!({ "url": url, "redirect": !disable_redirect })))
}

fn fb(e: String) -> Out {
    Out::Fallback(e)
}

// ---- GET /callback/google ----

/// What the state row carried.
struct State {
    callback: String,
    code_verifier: String,
    error_url: String,
    new_user_url: Option<String>,
}

/// `redirectOnError(errorURL, error, description?)`.
fn to_error(out: Reply, error_url: &str, error: &str, description: Option<&str>) -> Reply {
    let mut params = vec![("error", error)];
    if let Some(d) = description {
        params.push(("error_description", d));
    }
    match append_query(error_url, &params) {
        Some(u) => out.redirect(&u),
        None => {
            let mut r = out;
            r.status = 500;
            r.body = None;
            r
        }
    }
}

/// The token endpoint's answer (`getOAuth2Tokens`).
struct Tokens {
    access_token: Option<String>,
    refresh_token: Option<String>,
    id_token: Option<String>,
    access_expires: Option<DateTime<Utc>>,
    refresh_expires: Option<DateTime<Utc>>,
    scope: Option<String>,
}

async fn exchange(cfg: &Config, code: &str, verifier: &str) -> Option<Tokens> {
    let (client_id, client_secret) = cfg.google.as_ref()?;
    let url = std::env::var("GOOGLE_TOKEN_URL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "https://oauth2.googleapis.com/token".into());
    let body = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("grant_type", "authorization_code")
        .append_pair("code", code)
        .append_pair("code_verifier", verifier)
        .append_pair("redirect_uri", &format!("{}/callback/google", cfg.auth_base))
        .append_pair("client_id", client_id)
        .append_pair("client_secret", client_secret)
        .finish();
    let res = super::http()
        .post(url)
        .header("content-type", "application/x-www-form-urlencoded")
        .header("accept", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|e| eprintln!("auth: google token exchange failed: {e}"))
        .ok()?;
    if !res.status().is_success() {
        eprintln!("auth: google token exchange answered {}", res.status());
        return None;
    }
    let v: Value = res.json().await.ok()?;
    let now = now_ms();
    let secs = |k: &str| v.get(k).and_then(|x| x.as_f64()).filter(|n| *n != 0.0).map(|n| now + Duration::milliseconds((n * 1000.0) as i64));
    let scope = match v.get("scope") {
        Some(Value::String(s)) => Some(s.split_whitespace().collect::<Vec<_>>().join(",")),
        Some(Value::Array(a)) => Some(a.iter().filter_map(|x| x.as_str()).map(str::trim).filter(|x| !x.is_empty()).collect::<Vec<_>>().join(",")),
        _ => Some(String::new()),
    };
    let st = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::to_string);
    Some(Tokens {
        access_token: st("access_token"),
        refresh_token: st("refresh_token"),
        id_token: st("id_token"),
        access_expires: secs("expires_in"),
        refresh_expires: secs("refresh_token_expires_in"),
        scope,
    })
}

/// jose `decodeJwt`: the payload, unverified.
fn decode_jwt(token: &str) -> Option<Map<String, Value>> {
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(parts[1].trim_end_matches('=')).ok()?;
    match serde_json::from_slice(&bytes).ok()? {
        Value::Object(m) => Some(m),
        _ => None,
    }
}

pub async fn callback(db: &store::Db, cfg: &Config, req: &Req, secret: &str) -> R {
    if cfg.google.is_none() {
        return Err(fallback("Google sign-in off"));
    }
    let known = ["code", "error", "device_id", "state", "user", "iss"];
    let mut seen = std::collections::HashSet::new();
    for (k, _) in &req.query {
        if known.contains(&k.as_str()) && !seen.insert(k.as_str()) {
            return Err(fallback("repeated callback parameter"));
        }
    }
    let q = |k: &str| req.query(k).map(str::to_string);
    let default_error = format!("{}/error", cfg.auth_base);
    let out = Reply::new();
    let Some(state) = q("state").filter(|s| !s.is_empty()) else {
        return Ok(to_error(out, &default_error, "state_not_found", None));
    };
    if q("user").is_some() || q("device_id").is_some() {
        return Err(fallback("callback with fields Google does not send"));
    }

    // parseState (database strategy).
    let now = now_ms();
    let identifier = format!("auth-state:{state}");
    let Some((value, _)) = store::find_verification(db, &identifier, now).await.map_err(fb)? else {
        return Ok(to_error(out, &default_error, "state_mismatch", None));
    };
    let parsed: Option<Map<String, Value>> = serde_json::from_str::<Value>(&value).ok().and_then(|v| v.as_object().cloned());
    let shape = parsed.as_ref().and_then(|m| {
        let st = |k: &str| match m.get(k) {
            None => Some(None),
            Some(Value::String(s)) => Some(Some(s.clone())),
            Some(_) => None,
        };
        let callback = st("callbackURL")??;
        let code_verifier = st("codeVerifier")??;
        let error_url = st("errorURL")?;
        let new_user_url = st("newUserURL")?;
        let oauth_state = st("oauthState")?;
        let expires = m.get("expiresAt")?.as_f64()?;
        if m.contains_key("link") || m.contains_key("idTokenNonce") {
            return None;
        }
        Some((callback, code_verifier, error_url, new_user_url, oauth_state, expires))
    });
    let Some((callback_url, code_verifier, error_url, new_user_url, oauth_state, expires)) = shape else {
        return Ok(to_error(out, &default_error, "internal_server_error", None));
    };
    let state_error = error_url.clone().unwrap_or_else(|| default_error.clone());
    if oauth_state.as_deref().map(|s| s != state).unwrap_or(false) {
        return Ok(to_error(out, &state_error, "state_mismatch", None));
    }
    let cookie_name = cookies::name(cfg, "state");
    if cookies::get_signed(req, &cookie_name, secret).as_deref() != Some(state.as_str()) {
        return Ok(to_error(out, &state_error, "state_mismatch", None));
    }
    let mut out = out;
    cookies::expire(cfg, &mut out, &cookie_name);
    store::delete_verification(db, &identifier).await.map_err(fb)?;
    if expires < now.timestamp_millis() as f64 {
        return Ok(to_error(out, &state_error, "state_mismatch", None));
    }
    let st = State { callback: callback_url, code_verifier, error_url: state_error, new_user_url };

    if let Some(e) = q("error") {
        // `error_description` is not in the callback schema, so Better Auth never passes it on.
        return Ok(to_error(out, &st.error_url, &e, None));
    }
    let Some(code) = q("code").filter(|c| !c.is_empty()) else {
        return Ok(to_error(out, &st.error_url, "no_code", None));
    };
    let Some(tokens) = exchange(cfg, &code, &st.code_verifier).await else {
        return Ok(to_error(out, &st.error_url, "invalid_code", None));
    };
    let Some(profile) = tokens.id_token.as_deref().and_then(decode_jwt) else {
        return Ok(to_error(out, &st.error_url, "unable_to_get_user_info", None));
    };
    let account_id = match profile.get("sub") {
        Some(Value::String(s)) if !s.trim().is_empty() && s != "undefined" && s != "null" => s.clone(),
        Some(Value::Number(n)) if n.as_f64().map(f64::is_finite).unwrap_or(false) => n.to_string(),
        _ => return Ok(to_error(out, &st.error_url, "unable_to_get_user_info", None)),
    };
    let Some(email) = profile.get("email").and_then(|v| v.as_str()).filter(|e| !e.is_empty()) else {
        return Ok(to_error(out, &st.error_url, "email_not_found", None));
    };
    if !email.is_ascii() {
        return Ok(to_error(out, &st.error_url, "unable_to_create_user", None));
    }
    let email = email.to_ascii_lowercase();
    let name = profile.get("name").and_then(|v| v.as_str()).filter(|n| !n.is_empty()).unwrap_or("").to_string();
    // mapProfileToUser: `emailVerified: profile.email_verified === true`; validateMerchantUserInfo
    // checks the same claim.
    let verified = profile.get("email_verified") == Some(&Value::Bool(true));
    let not_verified = |out: Reply| to_error(out, &st.error_url, "email_not_verified", Some("Google has not verified this email address."));

    let enc = |t: &Option<String>| -> Result<Option<String>, Out> {
        match t {
            None => Ok(None),
            Some(t) if t.is_empty() => Ok(Some(String::new())),
            Some(t) => encrypt_token(secret, t).map(Some).ok_or_else(|| fallback("token encryption failed")),
        }
    };
    let access = enc(&tokens.access_token)?;
    let refresh = enc(&tokens.refresh_token)?;

    // findAccountOwnerByKey
    let own = db
        .prepare_cached("select a.id, a.user_id, (u.id is not null) as has_user from account a left join \"user\" u on u.id = a.user_id where a.provider_id = 'google' and a.account_id = $1 limit 2")
        .await
        .map_err(dbe)?;
    let owners = db.query(&own, &[&account_id]).await.map_err(dbe)?;
    if owners.len() > 1 {
        let mut r = out;
        r.status = 500;
        r.body = None;
        return Ok(r);
    }
    let mut is_register = false;
    let user: Value = match owners.first() {
        Some(row) if !row.get::<_, bool>(2) => return Ok(to_error(out, &st.error_url, "unable_to_link_account", None)),
        Some(row) => {
            let account_row_id: String = row.get(0);
            let user_id: String = row.get(1);
            let Some(user) = store::find_user_by_id(db, &user_id).await.map_err(fb)? else {
                return Ok(to_error(out, &st.error_url, "unable_to_link_account", None));
            };
            if !verified {
                return Ok(not_verified(out));
            }
            // updateAccount with the fresh tokens (keys Google left out stay as they were).
            let upd = db
                .prepare_cached(
                    "update account set provider_id = 'google', id_token = coalesce($2, id_token), access_token = coalesce($3, access_token),
                     refresh_token = coalesce($4, refresh_token), access_token_expires_at = coalesce($5, access_token_expires_at),
                     refresh_token_expires_at = coalesce($6, refresh_token_expires_at), updated_at = $7 where id = $1",
                )
                .await
                .map_err(dbe)?;
            let n = db
                .execute(&upd, &[&account_row_id, &tokens.id_token, &access, &refresh, &tokens.access_expires, &tokens.refresh_expires, &now])
                .await
                .map_err(dbe)?;
            if n == 0 {
                return Ok(to_error(out, &st.error_url, "unable_to_update_account", None));
            }
            mark_verified(db, &user, &email, verified, now).await?
        }
        None => match store::find_user_by_email(db, &email).await.map_err(fb)? {
            Some(user) => {
                // Linking Google to an existing member: Google's word and the member's own
                // verified email are both needed (`requireLocalEmailVerified`).
                let local_verified = user.get("emailVerified") == Some(&Value::Bool(true));
                if !verified || !local_verified {
                    return Ok(to_error(out, &st.error_url, "account_not_linked", None));
                }
                let user_id = user.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                insert_account(db, &account_id, &user_id, &access, &refresh, &tokens, now).await?;
                user
            }
            None => {
                if !verified {
                    return Ok(not_verified(out));
                }
                is_register = true;
                let ins = db
                    .prepare_cached(
                        "insert into \"user\" (id, name, email, email_verified, image, created_at, updated_at) values ($1, $2, $3, $4, null, $5, $5)
                         returning id as u_id, name as u_name, email as u_email, email_verified as u_email_verified, image as u_image, created_at as u_created_at, updated_at as u_updated_at",
                    )
                    .await
                    .map_err(dbe)?;
                let row = db.query_one(&ins, &[&store::gen_id(), &name, &email, &verified, &now]).await.map_err(dbe)?;
                let user = store::user_json_prefixed(&row, "u_");
                let user_id = user.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                insert_account(db, &account_id, &user_id, &access, &refresh, &tokens, now).await?;
                user
            }
        },
    };

    let user_id = user.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let ua = req.header("user-agent").unwrap_or("").to_string();
    let ip = if cfg.cloudflare { req.header("cf-connecting-ip").map(str::trim).unwrap_or("").to_string() } else { String::new() };
    let session = store::create_session(db, &user_id, &ip, &ua, now).await.map_err(fb)?;
    store::record_sign_in(db, cfg, req, &user_id, &session, "/callback/google").await;
    let mut out = out;
    store::set_session_cookie(cfg, req, &mut out, secret, &Sess { session, user }, None, now);
    let to = if is_register { st.new_user_url.clone().unwrap_or(st.callback.clone()) } else { st.callback.clone() };
    Ok(out.redirect(&to))
}

/// `if (userInfo.emailVerified && !dbUser.emailVerified && same email) updateUser(emailVerified)`.
async fn mark_verified(db: &store::Db, user: &Value, email: &str, verified: bool, now: DateTime<Utc>) -> Result<Value, Out> {
    let local = user.get("emailVerified") == Some(&Value::Bool(true));
    let same = user.get("email").and_then(|v| v.as_str()) == Some(email);
    if local || !verified || !same {
        return Ok(user.clone());
    }
    let id = user.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let st = db
        .prepare_cached(
            "update \"user\" set email_verified = true, updated_at = $2 where id = $1
             returning id as u_id, name as u_name, email as u_email, email_verified as u_email_verified, image as u_image, created_at as u_created_at, updated_at as u_updated_at",
        )
        .await
        .map_err(dbe)?;
    Ok(match db.query_opt(&st, &[&id, &now]).await.map_err(dbe)? {
        Some(r) => store::user_json_prefixed(&r, "u_"),
        None => user.clone(),
    })
}

/// `createAccount` / `linkAccount` for Google.
async fn insert_account(db: &store::Db, account_id: &str, user_id: &str, access: &Option<String>, refresh: &Option<String>, t: &Tokens, now: DateTime<Utc>) -> Result<(), Out> {
    let st = db
        .prepare_cached(
            "insert into account (id, account_id, provider_id, user_id, access_token, refresh_token, id_token, access_token_expires_at, refresh_token_expires_at, scope, created_at, updated_at)
             values ($1, $2, 'google', $3, $4, $5, $6, $7, $8, $9, $10, $10)",
        )
        .await
        .map_err(dbe)?;
    db.execute(&st, &[&store::gen_id(), &account_id, &user_id, access, refresh, &t.id_token, &t.access_expires, &t.refresh_expires, &t.scope, &now])
        .await
        .map_err(dbe)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_round_trip() {
        let e = encrypt_token("s3cret", "ya29.token").unwrap();
        assert_eq!(e.len() % 2, 0);
        assert_eq!(decrypt_token("s3cret", &e).as_deref(), Some("ya29.token"));
        assert_eq!(decrypt_token("other", &e), None);
    }

    #[test]
    fn appends_query_like_better_auth() {
        assert_eq!(append_query("/login", &[("error", "state_mismatch")]).as_deref(), Some("/login?error=state_mismatch"));
        assert_eq!(append_query("/login?x=1", &[("error", "a b")]).as_deref(), Some("/login?x=1&error=a+b"));
        assert_eq!(
            append_query("http://localhost:3200/api/auth/error", &[("error", "no_code")]).as_deref(),
            Some("http://localhost:3200/api/auth/error?error=no_code")
        );
        assert_eq!(append_query("//evil.test", &[("error", "x")]), None);
    }

    #[test]
    fn reads_jwt_payloads() {
        let p = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(br#"{"sub":"1","email":"a@b.c"}"#);
        let m = decode_jwt(&format!("e30.{p}.sig")).unwrap();
        assert_eq!(m.get("sub").and_then(|v| v.as_str()), Some("1"));
        assert!(decode_jwt("a.b").is_none());
    }
}
