//! The platform's Shopify app install (packages/plugin-shopify-import/src/app-install.ts, the
//! router's `completeAppInstall` / `claimAppInstall` in packages/api/src/routers/shopify-import.ts,
//! `connectApp` + `saveConnection` in connection.ts, core `verifyShopifyQueryHmac` in
//! platform-apps/signatures.ts and `linkPlatformAccount` in platform-apps/accounts.ts).
//!
//! - `verify_shopify_query_hmac`: Shopify's hex HMAC over the sorted query (plain or
//!   form-encoded), constant time.
//! - The signed install state (`shopify-app-install:<secret>`, 30 minutes) and the callback check.
//! - The one-time code exchange at `https://{shop}/admin/oauth/access_token` (or the parity fake
//!   `API_RS_SHOPIFY_FAKE`; tests pass a local fake's address), 30 s, redirects not followed.
//! - The sealed launch grant (`encryptSecret` keyed `shopify-app-grant:<secret>`, 30 minutes).
//! - `shopifyImport.completeAppInstall`: after the code exchange nothing hands back (the code is
//!   spent: a replay on TS could only fail), every later failure is the procedure's own error.
//! - `shopifyImport.claimAppInstall`: one deliberate difference, a claimed grant is marked used
//!   in Redis (`shopify-install-claim:<sha256 of the seal>`, 30 minutes, `SET NX`), so a copied
//!   cookie cannot connect the same shop a second time; the mark is dropped again when the
//!   connect fails, so the merchant can retry.
//!
//! No `Debug` on anything holding a token; tokens never reach a log line or a hand-back reason.
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_shopify_import as si;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, outside, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use base64::Engine;
use chrono::{DateTime, Datelike, Utc};
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::time::Duration;
use subtle::ConstantTimeEq;

/// `RS_ADMIN_SHOPIFY_INSTALL=1`: the two procedures and the three routes answer here; off, both
/// procedures stay on TS (`kept_on_ts`) and the routes hand back.
pub(crate) const SWITCH: &str = "RS_ADMIN_SHOPIFY_INSTALL";

pub(crate) fn on() -> bool {
    std::env::var(SWITCH).is_ok_and(|v| v == "1")
}

/// `shopifyAppFromEnv(process.env)`: (clientId, clientSecret).
pub(crate) fn app() -> Option<(String, String)> {
    si::app_from_env()
}

/// `loadEnv(process.env).ADMIN_URL`.
pub(crate) fn admin() -> R<String> {
    si::admin_url()
}

/// Where the code exchange goes: `https://{shop}`, or the parity fake (`API_RS_SHOPIFY_FAKE`).
pub(crate) fn exchange_base(shop: &str) -> String {
    si::shop_url(shop, "")
}

/// `LAUNCH_STORE`: the state's store for an install Shopify started.
pub(crate) const LAUNCH_STORE: &str = "";
const GRANT_TTL_MS: i64 = 30 * 60_000;
const ERR_UNVERIFIED: &str = "Shopify’s reply could not be verified. Start the install again.";
const ERR_EXPIRED: &str = "This install link expired. Start the install again.";
const ERR_GRANT: &str = "This install link expired. Install the app from Shopify again.";
const CLAIM_MARK_MS: i64 = 30 * 60_000;

fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && bool::from(a.ct_eq(b))
}

fn hmac_hex(key: &str, msg: &str) -> String {
    let mut m = Hmac::<Sha256>::new_from_slice(key.as_bytes()).expect("hmac takes any key");
    m.update(msg.as_bytes());
    m.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

/// The first value of `key` (`URLSearchParams.get`).
pub(crate) fn get<'a>(pairs: &'a [(String, String)], key: &str) -> Option<&'a str> {
    pairs.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

/// `new URLSearchParams(text)`: form pairs (a leading `?` dropped).
pub(crate) fn parse_query(text: &str) -> Vec<(String, String)> {
    let t = text.strip_prefix('?').unwrap_or(text);
    url::form_urlencoded::parse(t.as_bytes()).into_owned().collect()
}

/// `URLSearchParams.toString()`.
pub(crate) fn serialize_query(pairs: &[(String, String)]) -> String {
    url::form_urlencoded::Serializer::new(String::new()).extend_pairs(pairs.iter()).finish()
}

/// `verifyShopifyQueryHmac(params, clientSecret)`.
pub(crate) fn verify_shopify_query_hmac(pairs: &[(String, String)], client_secret: &str) -> bool {
    let given = get(pairs, "hmac").unwrap_or("");
    if given.is_empty() || client_secret.is_empty() {
        return false;
    }
    // `given.toLowerCase()`: no non-ASCII character lower-cases into a hex digit.
    if !given.is_ascii() {
        return false;
    }
    let mac = given.to_ascii_lowercase();
    let mut sorted: Vec<&(String, String)> = pairs.iter().filter(|(k, _)| k != "hmac" && k != "signature").collect();
    // JS `a < b` on strings compares UTF-16 units; `Array.prototype.sort` is stable, like this.
    sorted.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
    let plain = sorted.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&");
    let encoded = url::form_urlencoded::Serializer::new(String::new()).extend_pairs(sorted.iter().map(|(k, v)| (k, v))).finish();
    same(mac.as_bytes(), hmac_hex(client_secret, &plain).as_bytes()) || (encoded != plain && same(mac.as_bytes(), hmac_hex(client_secret, &encoded).as_bytes()))
}

/// A verified install state: (storeId, shop).
pub(crate) struct InstallState {
    pub store_id: String,
    pub shop: String,
}

/// `verifyInstallState(raw, secret, now)`: Ok(None) is TS's `null`; Err hands back (a signed
/// payload only TS could read: never one we or TS signed).
fn verify_install_state(raw: &str, secret: &str, now_ms: i64) -> R<Option<InstallState>> {
    let mut parts = raw.split('.');
    let payload = parts.next().unwrap_or("");
    let given = parts.next().unwrap_or("");
    if payload.is_empty() || given.is_empty() {
        return Ok(None);
    }
    let mut m = Hmac::<Sha256>::new_from_slice(format!("shopify-app-install:{secret}").as_bytes()).expect("hmac takes any key");
    m.update(payload.as_bytes());
    let expected = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(m.finalize().into_bytes());
    if !same(expected.as_bytes(), given.as_bytes()) {
        return Ok(None);
    }
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(payload).map_err(|_| back("signed install state not strict base64url"))?;
    let text = String::from_utf8(bytes).map_err(|_| back("signed install state not UTF-8"))?;
    let v: Value = serde_json::from_str(&text).map_err(|_| back("signed install state serde cannot read"))?;
    // `s.storeId` on null throws inside the try: null.
    let Value::Object(o) = v else { return Ok(None) };
    let (Some(Value::String(store_id)), Some(Value::String(shop))) = (o.get("storeId"), o.get("shop")) else { return Ok(None) };
    match o.get("exp") {
        // `undefined < now` is false: a state without `exp` passes (we always sign one).
        None => {}
        Some(Value::Number(n)) => {
            if n.as_f64().is_none_or(|e| e < now_ms as f64) {
                return Ok(None);
            }
        }
        Some(_) => return Err(back("install state exp not a number (JS compares loosely)")),
    }
    Ok(Some(InstallState { store_id: store_id.clone(), shop: shop.clone() }))
}

/// `checkInstallCallback(query, app, secret)`: Ok(Err(message)) is the `ShopifyOAuthError`.
pub(crate) fn check_install_callback(pairs: &[(String, String)], client_secret: &str, secret: &str, now_ms: i64) -> R<Result<(InstallState, String), &'static str>> {
    if !verify_shopify_query_hmac(pairs, client_secret) {
        return Ok(Err(ERR_UNVERIFIED));
    }
    let shop = si::normalise_shop(get(pairs, "shop").unwrap_or(""))?;
    let state = verify_install_state(get(pairs, "state").unwrap_or(""), secret, now_ms)?;
    let code = get(pairs, "code").filter(|c| !c.is_empty());
    match (shop, state, code) {
        (Some(shop), Some(state), Some(code)) if state.shop == shop => Ok(Ok((InstallState { store_id: state.store_id, shop }, code.to_string()))),
        _ => Ok(Err(ERR_EXPIRED)),
    }
}

/// `shopifyInstallUrl(app, { shopDomain, storeId, adminUrl, secret })` for a shop already
/// normalised; None when it does not normalise (TS throws `ShopifyOAuthError`).
pub(crate) fn install_url(client_id: &str, shop_domain: &str, store_id: &str, admin: &str, secret: &str) -> R<Option<String>> {
    let Some(shop) = si::normalise_shop(shop_domain)? else { return Ok(None) };
    let state = si::sign_install_state(store_id, &shop, secret)?;
    let q = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", client_id)
        .append_pair("scope", &si::ALL_SCOPE_HANDLES.join(","))
        .append_pair("redirect_uri", &format!("{}/api/apps/shopify-import/oauth/callback", admin.trim_end_matches('/')))
        .append_pair("state", &state)
        .finish();
    Ok(Some(format!("https://{shop}/admin/oauth/authorize?{q}")))
}

/// `shopifyLaunchUrl(app, query, { adminUrl, secret })`.
pub(crate) fn launch_url(client_id: &str, client_secret: &str, pairs: &[(String, String)], admin: &str, secret: &str) -> R<Option<String>> {
    if get(pairs, "hmac").unwrap_or("").is_empty() || !verify_shopify_query_hmac(pairs, client_secret) {
        return Ok(None);
    }
    let Some(shop) = si::normalise_shop(get(pairs, "shop").unwrap_or(""))? else { return Ok(None) };
    install_url(client_id, &shop, LAUNCH_STORE, admin, secret)
}

/// How the code exchange failed.
pub(crate) enum ExFail {
    /// A `ShopifyOAuthError` (the router answers 400 with it).
    OAuth(String),
    /// Anything else TS throws (oRPC's 500).
    Internal,
    /// A redirect (TS's fetch follows it): the code was not spent here, TS decides.
    Back(&'static str),
}

/// `inSeconds(s, now)`: an ISO time, None when `s` is not a positive number; Err when JS would
/// throw (out of the Date range).
fn in_seconds(v: Option<&Value>, now_ms: i64) -> Result<Value, ()> {
    let Some(s) = v.and_then(Value::as_f64).filter(|s| *s > 0.0) else { return Ok(Value::Null) };
    let ms = (now_ms as f64 + s * 1000.0).trunc();
    if ms.abs() > 8.64e15 {
        return Err(());
    }
    let d = DateTime::from_timestamp_millis(ms as i64).ok_or(())?;
    Ok(Value::String(js_iso(d)?))
}

/// `Date.prototype.toISOString`.
fn js_iso(d: DateTime<Utc>) -> Result<String, ()> {
    let y = d.year();
    let rest = d.format("-%m-%dT%H:%M:%S%.3fZ").to_string();
    Ok(if (0..=9999).contains(&y) { format!("{y:04}{rest}") } else if y > 9999 { format!("+{y:06}{rest}") } else { return Err(()) })
}

/// `tokenCall` for the one-time code (`exchangeInstallCode`): the `AppToken` as a JSON object
/// (`accessToken`, `scope`, `expiresAt`, `refreshToken`, `refreshExpiresAt`, in that order).
/// `base` is `https://{shop}` (or a fake's address).
pub(crate) async fn exchange_install_code(base: &str, client_id: &str, client_secret: &str, code: &str) -> Result<Map<String, Value>, ExFail> {
    let url = format!("{}/admin/oauth/access_token", base.trim_end_matches('/'));
    let body = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", client_id)
        .append_pair("client_secret", client_secret)
        .append_pair("code", code)
        .append_pair("expiring", "1")
        .finish();
    let headers = [("content-type", "application/x-www-form-urlencoded".to_string()), ("accept", "application/json".to_string())];
    let opts = outside::Opts { headers: &headers, timeout: Duration::from_secs(30), max_redirects: 0, allow_http: true };
    let Ok(f) = outside::plain_send("POST", &url, Some(&body), &opts).await else {
        return Err(ExFail::OAuth("Could not reach Shopify. Try again in a moment.".into()));
    };
    if (300..400).contains(&f.status) {
        return Err(ExFail::Back("Shopify's token endpoint redirected (TS's fetch follows it)"));
    }
    if f.status == 400 || f.status == 401 {
        return Err(ExFail::OAuth("Shopify refused the app’s access. Install the app again.".into()));
    }
    if !(200..300).contains(&f.status) {
        return Err(ExFail::OAuth(format!("Shopify could not issue access ({}).", f.status)));
    }
    // `res.json().catch(() => ({}))`: a body that does not read is `{}`.
    let t = match f.res.bytes().await {
        Ok(b) => outside::json_of(&b).unwrap_or_else(|| json!({})),
        Err(_) => json!({}),
    };
    // `t.access_token` on null throws (TypeError).
    if t.is_null() {
        return Err(ExFail::Internal);
    }
    let access = match t.get("access_token") {
        Some(Value::String(s)) if !s.is_empty() => s.clone(),
        None | Some(Value::Null) | Some(Value::String(_)) | Some(Value::Bool(false)) => return Err(ExFail::OAuth("Shopify did not return an access token.".into())),
        Some(Value::Number(n)) if n.as_f64() == Some(0.0) => return Err(ExFail::OAuth("Shopify did not return an access token.".into())),
        // A truthy token that is not text: TS would go on with it; refused here (see the handoff).
        Some(_) => return Err(ExFail::Internal),
    };
    let now_ms = Utc::now().timestamp_millis();
    let expires_at = in_seconds(t.get("expires_in"), now_ms).map_err(|_| ExFail::Internal)?;
    let refresh_expires_at = in_seconds(t.get("refresh_token_expires_in"), now_ms).map_err(|_| ExFail::Internal)?;
    let nullish = |v: Option<&Value>, d: Value| match v {
        None | Some(Value::Null) => d,
        Some(x) => x.clone(),
    };
    let mut m = Map::new();
    m.insert("accessToken".into(), Value::String(access));
    m.insert("scope".into(), nullish(t.get("scope"), json!("")));
    m.insert("expiresAt".into(), expires_at);
    m.insert("refreshToken".into(), nullish(t.get("refresh_token"), Value::Null));
    m.insert("refreshExpiresAt".into(), refresh_expires_at);
    Ok(m)
}

fn grant_key(secret: &str) -> String {
    format!("shopify-app-grant:{secret}")
}

/// `sealInstallGrant({ shop, token }, secret)`.
pub(crate) fn seal_install_grant(shop: &str, token: &Map<String, Value>, secret: &str, now_ms: i64) -> String {
    let plain = json!({ "shop": shop, "token": Value::Object(token.clone()), "exp": now_ms + GRANT_TTL_MS }).to_string();
    crate::crypto::encrypt_secret(&plain, &grant_key(secret))
}

/// `openInstallGrant(raw, secret)`: (shop, token), Ok(None) when TS answers null; Err hands back.
/// `decryptSecret` tries the grant key, then `SETTINGS_SECRET_PREVIOUS` as they are.
pub(crate) fn open_install_grant(raw: &str, secret: &str, previous: &[String], now_ms: i64) -> R<Option<(String, Map<String, Value>)>> {
    let ring = crate::crypto::Keyring { current: Some(grant_key(secret)), previous: previous.to_vec() };
    let plain = match crate::crypto::decrypt_secret(raw, &ring) {
        Err(_) => return Err(back("a sealed grant only TS can read")),
        Ok(None) => return Ok(None),
        Ok(Some(p)) => p,
    };
    let Ok(Value::Object(g)) = serde_json::from_str::<Value>(&plain) else {
        // JSON.parse throwing, null (`g.shop` throws) and non-objects: null.
        return Ok(None);
    };
    let Some(Value::String(shop)) = g.get("shop") else { return Ok(None) };
    let Some(Value::Object(token)) = g.get("token") else { return Ok(None) };
    if !si::truthy(token.get("accessToken")) {
        return Ok(None);
    }
    match g.get("exp") {
        None => {}
        Some(Value::Number(n)) => {
            if n.as_f64().is_none_or(|e| e < now_ms as f64) {
                return Ok(None);
            }
        }
        Some(_) => return Err(back("grant exp not a number (JS compares loosely)")),
    }
    Ok(Some((shop.clone(), token.clone())))
}

/// After the code is spent: a hand-back becomes oRPC's 500 (TS could only fail the replay).
fn spent(o: Out) -> Out {
    match o {
        Out::Fallback(_) => Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error")),
        other => other,
    }
}

fn not_set_up() -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "The Koomerce Shopify app is not set up on this deployment."))
}

/// `connectAppAndLink`: `connectApp` (one `shop` query with the new token, the credential saved
/// encrypted with `mode: 'app'` and the token minus `scope`), then `linkPlatformAccount`.
async fn connect_and_link(ctx: &Ctx<'_>, shop_domain: &str, token: &Map<String, Value>, secret: &str) -> R<V> {
    let Some(shop) = si::normalise_shop(shop_domain)? else { return Err(si::bad(si::ERR_DOMAIN)) };
    let Some(Value::String(access)) = token.get("accessToken") else { return Err(si::internal()) };
    let data = si::gql(&shop, access, si::SHOP_QUERY, 10.0, 2).await?;
    let name = si::shop_name_of(&data)?;
    let mut cred = Map::new();
    cred.insert("mode".into(), json!("app"));
    for (k, v) in token {
        if k != "scope" {
            cred.insert(k.clone(), v.clone());
        }
    }
    let blob = crate::crypto::encrypt_secret(&Value::Object(cred).to_string(), secret);
    let hint = si::mask_token(access).unwrap_or_else(|| {
        // `maskToken` slices UTF-16 units; a Shopify token is ASCII, this only keeps TS's answer.
        let u: Vec<u16> = access.encode_utf16().collect();
        format!("••••{}", String::from_utf16_lossy(&u[u.len().saturating_sub(4)..]))
    });
    let at = now();
    let sid = ctx.scope.member.store_id;
    let existing = query_opt_c(ctx, r#"select "id" from "shopify_import_connection" where "shopify_import_connection"."store_id" = $1"#, &[&sid]).await?;
    match existing {
        Some(r) => {
            let id: uuid::Uuid = r.get(0);
            exec_c(
                ctx,
                r#"update "shopify_import_connection" set "shop_domain" = $1, "access_token" = $2, "shop_name" = $3, "verified_at" = $4, "updated_at" = $4 where ("shopify_import_connection"."id" = $5 and "shopify_import_connection"."store_id" = $6)"#,
                &[&shop, &blob, &name, &at, &id, &sid],
            )
            .await?;
        }
        None => {
            exec_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "shopify_import_connection" ("id", "store_id", "shop_domain", "access_token", "shop_name", "verified_at", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $5)"#),
                &[&sid, &shop, &blob, &name, &at],
            )
            .await?;
        }
    }
    let detail = json!({ "shopName": name.clone().unwrap_or_default() });
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            r#"insert into "platform_account" ("id", "store_id", "platform", "external_id", "status", "detail", "updated_at", "created_at") values ({NEW_ID_SQL}, $1, 'shopify', $2, 'active', $3, $4, $4) on conflict ("store_id", "platform") do update set "external_id" = $2, "status" = 'active', "detail" = $3, "updated_at" = $4"#
        ),
        &[&sid, &shop, &detail, &now()],
    )
    .await?;
    Ok(V::obj()
        .set("shopDomain", shop)
        .set("shopName", name.map(V::S).unwrap_or(V::Null))
        .set("authMode", "app")
        .set("tokenHint", hint)
        .set("verifiedAt", V::Date(at))
        .build())
}

/// `shopifyImport.completeAppInstall`: Shopify's hmac, our state for this store (or for no store,
/// an install Shopify started), the code exchange, then the connection saved.
pub async fn complete_app_install(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_si_complete_app_install"), &i)?;
    si::installed(ctx).await?;
    let Some((client_id, client_secret)) = si::app_from_env() else { return Err(not_set_up()) };
    let secret = si::secret(ctx)?;
    let pairs = parse_query(s_at(&input, "callback").unwrap_or_default());
    let (state, code) = match check_install_callback(&pairs, &client_secret, &secret, Utc::now().timestamp_millis())? {
        Ok(x) => x,
        Err(msg) => return Err(si::bad(msg)),
    };
    if state.store_id != LAUNCH_STORE && state.store_id != ctx.scope.member.store_id.to_string() {
        return Err(Out::Err(RpcError::new("FORBIDDEN", 403, "This install was started for another store.")));
    }
    let token = match exchange_install_code(&exchange_base(&state.shop), &client_id, &client_secret, &code).await {
        Ok(t) => t,
        Err(ExFail::OAuth(m)) => return Err(si::bad(m)),
        Err(ExFail::Internal) => return Err(si::internal()),
        Err(ExFail::Back(why)) => return Err(back(why)),
    };
    // The code is spent from here: never hand back.
    let out = connect_and_link(ctx, &state.shop, &token, &secret).await.map_err(spent)?;
    record_change(ctx, "shopifyImport.completeAppInstall", &i, &out).await;
    Ok(out)
}

fn claim_key(seal: &str) -> String {
    format!("shopify-install-claim:{}", Sha256::digest(seal.as_bytes()).iter().map(|b| format!("{b:02x}")).collect::<String>())
}

/// `SET key 1 PX 30min NX`: true the first time a grant is claimed, false on a replay.
async fn mark_claimed(redis: &crate::redis::Redis, key: &str) -> R<bool> {
    let s = |x: &str| x.to_string();
    let set = redis
        .pipeline(&[vec![s("SET"), key.to_string(), s("1"), s("PX"), CLAIM_MARK_MS.to_string(), s("NX")]])
        .await
        .map_err(|_| back("redis: the claim's one-time mark"))?;
    match set.first() {
        Some(crate::redis::Reply::Status(st)) if st == "OK" => Ok(true),
        Some(crate::redis::Reply::Str(None)) => Ok(false),
        _ => Err(back("redis: unexpected reply to the claim's mark")),
    }
}

/// The mark dropped after a failed connect, so the merchant can try the same grant again.
async fn unmark(redis: &crate::redis::Redis, key: &str) {
    let _ = redis.pipeline(&[vec!["DEL".to_string(), key.to_string()]]).await;
}

/// `shopifyImport.claimAppInstall`: the sealed launch grant, once, on the member's store.
pub async fn claim_app_install(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_si_claim_app_install"), &i)?;
    si::installed(ctx).await?;
    let secret = si::secret(ctx)?;
    let raw = s_at(&input, "grant").unwrap_or_default().to_string();
    let Some((shop, token)) = open_install_grant(&raw, &secret, &ctx.keys.previous, Utc::now().timestamp_millis())? else {
        return Err(si::bad(ERR_GRANT));
    };
    let Some(redis) = ctx.redis else { return Err(back("no REDIS_URL on api-rs (the claim's one-time mark)")) };
    let key = claim_key(&raw);
    if !mark_claimed(redis, &key).await? {
        return Err(si::bad(ERR_GRANT));
    }
    let out = match connect_and_link(ctx, &shop, &token, &secret).await {
        Ok(v) => v,
        Err(e) => {
            unmark(redis, &key).await;
            return Err(e);
        }
    };
    record_change(ctx, "shopifyImport.claimAppInstall", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP_SECRET: &str = "shpss_app_secret";
    const SECRET: &str = "settings-secret-0123456789";

    fn pairs(q: &str) -> Vec<(String, String)> {
        parse_query(q)
    }

    /// Shopify's signature over a query (the plain sorted form).
    fn shopify_signed(q: &str) -> String {
        let p = pairs(q);
        let mut sorted: Vec<&(String, String)> = p.iter().collect();
        sorted.sort_by(|a, b| a.0.cmp(&b.0));
        let plain = sorted.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&");
        format!("{q}&hmac={}", hmac_hex(APP_SECRET, &plain))
    }

    fn now_ms() -> i64 {
        Utc::now().timestamp_millis()
    }

    #[test]
    fn shopify_hmac_checks() {
        let q = shopify_signed("shop=waimers.myshopify.com&timestamp=1700000000&host=YWRtaW4");
        assert!(verify_shopify_query_hmac(&pairs(&q), APP_SECRET));
        // Upper-case hex is accepted (`toLowerCase`).
        let upper = format!("{}{}", &q[..q.find("hmac=").unwrap() + 5], q[q.find("hmac=").unwrap() + 5..].to_ascii_uppercase());
        assert!(verify_shopify_query_hmac(&pairs(&upper), APP_SECRET));
        // A changed value, another secret, no hmac, an empty secret: refused.
        assert!(!verify_shopify_query_hmac(&pairs(&q.replace("waimers", "evil")), APP_SECRET));
        assert!(!verify_shopify_query_hmac(&pairs(&q), "another"));
        assert!(!verify_shopify_query_hmac(&pairs("shop=waimers.myshopify.com"), APP_SECRET));
        assert!(!verify_shopify_query_hmac(&pairs(&q), ""));
        // `signature` is left out of the message, like `hmac`.
        assert!(verify_shopify_query_hmac(&pairs(&format!("{q}&signature=x")), APP_SECRET));
        // The form-encoded message is accepted too.
        let p = pairs("shop=a.myshopify.com&state=a b");
        let enc = "shop=a.myshopify.com&state=a+b";
        let q2 = format!("shop=a.myshopify.com&state=a+b&hmac={}", hmac_hex(APP_SECRET, enc));
        assert_eq!(p, pairs("shop=a.myshopify.com&state=a+b"));
        assert!(verify_shopify_query_hmac(&pairs(&q2), APP_SECRET));
    }

    fn callback(state: &str, shop: &str) -> Vec<(String, String)> {
        let q = serialize_query(&[("code".into(), "c0de".into()), ("shop".into(), shop.into()), ("state".into(), state.into()), ("timestamp".into(), "1".into())]);
        pairs(&shopify_signed(&q))
    }

    #[test]
    fn install_state_and_callback() {
        let state = si::sign_install_state("store-1", "waimers.myshopify.com", SECRET).ok().unwrap();
        let (s, code) = check_install_callback(&callback(&state, "waimers.myshopify.com"), APP_SECRET, SECRET, now_ms()).ok().unwrap().unwrap();
        assert_eq!((s.store_id.as_str(), s.shop.as_str(), code.as_str()), ("store-1", "waimers.myshopify.com", "c0de"));
        // The shop in the query must be the state's.
        assert_eq!(check_install_callback(&callback(&state, "other.myshopify.com"), APP_SECRET, SECRET, now_ms()).ok().unwrap().err(), Some(ERR_EXPIRED));
        // A tampered state (payload changed, signature kept) and a state signed with another secret.
        let (payload, sig) = state.split_once('.').unwrap();
        let forged_payload = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(
            String::from_utf8(base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(payload).unwrap()).unwrap().replace("store-1", "store-2"),
        );
        let forged = format!("{forged_payload}.{sig}");
        assert_eq!(check_install_callback(&callback(&forged, "waimers.myshopify.com"), APP_SECRET, SECRET, now_ms()).ok().unwrap().err(), Some(ERR_EXPIRED));
        let foreign = si::sign_install_state("store-1", "waimers.myshopify.com", "another-secret-0123456").ok().unwrap();
        assert_eq!(check_install_callback(&callback(&foreign, "waimers.myshopify.com"), APP_SECRET, SECRET, now_ms()).ok().unwrap().err(), Some(ERR_EXPIRED));
        // Expired (30 minutes).
        assert_eq!(check_install_callback(&callback(&state, "waimers.myshopify.com"), APP_SECRET, SECRET, now_ms() + 31 * 60_000).ok().unwrap().err(), Some(ERR_EXPIRED));
        // A bad Shopify hmac comes first.
        let mut bad = callback(&state, "waimers.myshopify.com");
        bad.last_mut().unwrap().1 = "00".repeat(32);
        assert_eq!(check_install_callback(&bad, APP_SECRET, SECRET, now_ms()).ok().unwrap().err(), Some(ERR_UNVERIFIED));
    }

    #[test]
    fn launch_url_only_for_a_signed_shop() {
        let q = shopify_signed("shop=WaiMers.myshopify.com&timestamp=1");
        let url = launch_url("cid", APP_SECRET, &pairs(&q), "https://admin.example.test/", SECRET).ok().unwrap().unwrap();
        assert!(url.starts_with("https://waimers.myshopify.com/admin/oauth/authorize?client_id=cid&scope=read_products%2C"));
        assert!(url.contains("&redirect_uri=https%3A%2F%2Fadmin.example.test%2Fapi%2Fapps%2Fshopify-import%2Foauth%2Fcallback&state="));
        // The state is for no store.
        let state = url::Url::parse(&url).unwrap().query_pairs().find(|(k, _)| k == "state").unwrap().1.into_owned();
        let s = verify_install_state(&state, SECRET, now_ms()).ok().unwrap().unwrap();
        assert_eq!((s.store_id.as_str(), s.shop.as_str()), (LAUNCH_STORE, "waimers.myshopify.com"));
        assert!(launch_url("cid", APP_SECRET, &pairs("shop=waimers.myshopify.com"), "https://a", SECRET).ok().unwrap().is_none());
        assert!(launch_url("cid", APP_SECRET, &pairs(&q.replace("WaiMers", "evil")), "https://a", SECRET).ok().unwrap().is_none());
        let not_shop = shopify_signed("shop=evil.example.com&timestamp=1");
        assert!(launch_url("cid", APP_SECRET, &pairs(&not_shop), "https://a", SECRET).ok().unwrap().is_none());
    }

    #[test]
    fn sealed_grant_round_trip_tamper_and_expiry() {
        let mut token = Map::new();
        token.insert("accessToken".into(), json!("shpua_x"));
        token.insert("scope".into(), json!("read_products"));
        token.insert("expiresAt".into(), Value::Null);
        token.insert("refreshToken".into(), json!("shprt_y"));
        token.insert("refreshExpiresAt".into(), Value::Null);
        let now = now_ms();
        let seal = seal_install_grant("waimers.myshopify.com", &token, SECRET, now);
        let (shop, back_token) = open_install_grant(&seal, SECRET, &[], now).ok().unwrap().unwrap();
        assert_eq!(shop, "waimers.myshopify.com");
        assert_eq!(back_token, token);
        // Expired, another secret, a flipped character: null.
        assert!(open_install_grant(&seal, SECRET, &[], now + 31 * 60_000).ok().unwrap().is_none());
        assert!(open_install_grant(&seal, "another-secret-0123456", &[], now).ok().unwrap().is_none());
        let mut chars: Vec<char> = seal.chars().collect();
        let last = chars.len() - 2;
        chars[last] = if chars[last] == 'A' { 'B' } else { 'A' };
        assert!(open_install_grant(&chars.into_iter().collect::<String>(), SECRET, &[], now).ok().unwrap().is_none());
        // Sealed under a previous secret: still opens through SETTINGS_SECRET_PREVIOUS only when
        // that list holds the grant key itself (TS passes the raw previous secrets).
        assert!(open_install_grant(&seal, "rotated-secret-012345678", &[SECRET.to_string()], now).ok().unwrap().is_none());
    }

    #[test]
    fn iso_like_js() {
        assert_eq!(js_iso(DateTime::from_timestamp_millis(1_700_000_000_123).unwrap()).unwrap(), "2023-11-14T22:13:20.123Z");
        assert_eq!(in_seconds(Some(&json!(3600)), 1_700_000_000_000).unwrap(), json!("2023-11-14T23:13:20.000Z"));
        assert_eq!(in_seconds(Some(&json!(0.0015)), 1_700_000_000_000).unwrap(), json!("2023-11-14T22:13:20.001Z"));
        assert_eq!(in_seconds(Some(&json!(0)), 1).unwrap(), Value::Null);
        assert_eq!(in_seconds(Some(&json!("3600")), 1).unwrap(), Value::Null);
        assert_eq!(in_seconds(None, 1).unwrap(), Value::Null);
        assert!(in_seconds(Some(&json!(1e300)), 1).is_err());
    }

    /// A local fake Redis (RESP): `SET … NX` and `DEL` on an in-memory set.
    async fn fake_redis() -> crate::redis::Redis {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let keys = std::sync::Arc::new(std::sync::Mutex::new(std::collections::HashSet::<String>::new()));
            loop {
                let (sock, _) = listener.accept().await.unwrap();
                let keys = keys.clone();
                tokio::spawn(async move {
                    let mut r = BufReader::new(sock);
                    loop {
                        let mut line = String::new();
                        if r.read_line(&mut line).await.unwrap_or(0) == 0 {
                            return;
                        }
                        let n: usize = line.trim()[1..].parse().unwrap();
                        let mut args = vec![];
                        for _ in 0..n {
                            let mut len = String::new();
                            r.read_line(&mut len).await.unwrap();
                            let mut arg = String::new();
                            r.read_line(&mut arg).await.unwrap();
                            args.push(arg.trim_end().to_string());
                        }
                        let reply = match args[0].as_str() {
                            "SET" if keys.lock().unwrap().insert(args[1].clone()) => "+OK\r\n",
                            "SET" => "$-1\r\n",
                            "DEL" => {
                                keys.lock().unwrap().remove(&args[1]);
                                ":1\r\n"
                            }
                            _ => "-ERR unknown\r\n",
                        };
                        r.get_mut().write_all(reply.as_bytes()).await.unwrap();
                    }
                });
            }
        });
        crate::redis::Redis::from_url(&format!("redis://127.0.0.1:{port}")).unwrap()
    }

    #[tokio::test]
    async fn a_claimed_grant_cannot_be_replayed() {
        let redis = fake_redis().await;
        let key = claim_key("v2.seal");
        assert!(key.starts_with("shopify-install-claim:") && !key.contains("v2.seal"));
        assert!(mark_claimed(&redis, &key).await.ok().unwrap());
        // The same seal again: refused (the procedure answers "This install link expired…").
        assert!(!mark_claimed(&redis, &key).await.ok().unwrap());
        // Another grant is its own.
        assert!(mark_claimed(&redis, &claim_key("v2.other")).await.ok().unwrap());
        // A failed connect drops the mark: the merchant may try again.
        unmark(&redis, &key).await;
        assert!(mark_claimed(&redis, &key).await.ok().unwrap());
    }

    /// A local fake of Shopify's token endpoint: answers every POST with `status` and `body`,
    /// recording the form it got.
    async fn fake(status: u16, body: &'static str) -> (String, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
        let seen = std::sync::Arc::new(std::sync::Mutex::new(vec![]));
        let s2 = seen.clone();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(axum::routing::post(move |uri: axum::http::Uri, b: String| {
            let s = s2.clone();
            async move {
                s.lock().unwrap().push(format!("{} {b}", uri.path()));
                (axum::http::StatusCode::from_u16(status).unwrap(), [("content-type", "application/json")], body)
            }
        }));
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        (origin, seen)
    }

    fn oauth_msg(r: Result<Map<String, Value>, ExFail>) -> String {
        match r {
            Err(ExFail::OAuth(m)) => m,
            Err(ExFail::Internal) => "internal".into(),
            Err(ExFail::Back(_)) => "back".into(),
            Ok(_) => "ok".into(),
        }
    }

    #[tokio::test]
    async fn code_exchange_on_a_local_fake() {
        let (base, seen) = fake(200, r#"{"access_token":"shpua_abc","scope":"read_products","expires_in":3600,"refresh_token":"shprt_def","refresh_token_expires_in":7776000}"#).await;
        let t = exchange_install_code(&base, "cid", "csecret", "c0de").await.ok().unwrap();
        let keys: Vec<&String> = t.keys().collect();
        assert_eq!(keys, ["accessToken", "scope", "expiresAt", "refreshToken", "refreshExpiresAt"]);
        assert_eq!(t["accessToken"], "shpua_abc");
        assert!(t["expiresAt"].as_str().unwrap().ends_with('Z'));
        assert_eq!(seen.lock().unwrap()[0], "/admin/oauth/access_token client_id=cid&client_secret=csecret&code=c0de&expiring=1");
        let (base, _) = fake(200, r#"{"access_token":"shpat_static"}"#).await;
        let t = exchange_install_code(&base, "cid", "s", "c").await.ok().unwrap();
        assert_eq!((t["scope"].clone(), t["expiresAt"].clone(), t["refreshToken"].clone()), (json!(""), Value::Null, Value::Null));
        // Refusals, in TS's words.
        let (base, _) = fake(400, r#"{"error":"invalid_request"}"#).await;
        assert_eq!(oauth_msg(exchange_install_code(&base, "c", "s", "used").await), "Shopify refused the app’s access. Install the app again.");
        let (base, _) = fake(503, "{}").await;
        assert_eq!(oauth_msg(exchange_install_code(&base, "c", "s", "x").await), "Shopify could not issue access (503).");
        let (base, _) = fake(200, "not json").await;
        assert_eq!(oauth_msg(exchange_install_code(&base, "c", "s", "x").await), "Shopify did not return an access token.");
        let (base, _) = fake(200, "null").await;
        assert_eq!(oauth_msg(exchange_install_code(&base, "c", "s", "x").await), "internal");
        let (base, _) = fake(302, "{}").await;
        assert_eq!(oauth_msg(exchange_install_code(&base, "c", "s", "x").await), "back");
        // Nothing listening: "Could not reach Shopify".
        assert_eq!(oauth_msg(exchange_install_code("http://127.0.0.1:9", "c", "s", "x").await), "Could not reach Shopify. Try again in a moment.");
    }
}
