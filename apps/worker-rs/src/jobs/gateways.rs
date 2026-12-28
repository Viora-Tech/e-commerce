//! A store's payment gateways as the money sweeps ask them (packages/payments-*), for the calls
//! the Rust sweeps make: the fee on a payment (`fetchCharges`: Razorpay, Razorpay UPI QR,
//! Cashfree) and a pending refund's state (`fetchRefundStatus`: Decentro, Snapmint).
//!
//! - `started_providers`: `resolveStartedPaymentProviders` limited to those gateways: the
//!   gateway's app must be installed and its saved keys (`configFor`, `credentialsFrom`) must
//!   pass the factory's `validateConfig`. Enabled or switched off does not matter here: a started
//!   payment keeps its gateway. Every saved secret is opened first, as TS does, so one that will
//!   not open fails the store.
//! - `refresh_credentials`: `refreshPaymentCredentials` (Razorpay Connect, the only gateway with
//!   `refreshCredentials`): a token with under a week left is renewed and the settings saved
//!   again with every secret field encrypted (`encryptPaymentSettings`).
//!
//! Test seams, as the TS adapters read them (`testBaseUrl`, loopback only in production):
//! `RAZORPAY_BASE_URL`, `RAZORPAY_AUTH_BASE_URL`, `CASHFREE_BASE_URL`, `DECENTRO_BASE_URL`,
//! `SNAPMINT_BASE_URL`.

use super::apps::parse_installed;
use crate::db::Cached;
use deadpool_postgres::Transaction;
use serde_json::{json, Map, Value as Json};
use std::time::Duration;
use uuid::Uuid;

/// `CASHFREE_TIMEOUT_MS`, `DECENTRO_TIMEOUT_MS`, `SNAPMINT_TIMEOUT_MS`.
const GATEWAY_TIMEOUT: Duration = Duration::from_secs(15);
/// `REFRESH_BEFORE_MS` (payments-razorpay oauth.ts).
const REFRESH_BEFORE_MS: i64 = 7 * 24 * 60 * 60 * 1000;

/// What `fetchCharges` reports (`PaymentCharges`).
#[derive(Debug, Clone, Default)]
pub struct Charges {
    pub fee: Option<f64>,
    pub fee_tax: Option<f64>,
    /// The method detail as built (validated by `PaymentMethodDetailSchema` before it is kept).
    pub method: Option<Json>,
    pub gross: Option<i64>,
    pub settled_base: Option<i64>,
}

enum Kind {
    Razorpay { key_id: String, key_secret: String, access_token: Option<String> },
    Cashfree { app_id: String, secret_key: String, live: bool },
    Decentro { client_id: String, client_secret: String, live: bool },
    Snapmint { token: String, live: bool },
}

pub struct Gateway {
    pub id: String,
    kind: Kind,
}

// ---- small JS helpers ---------------------------------------------------------------------------

pub fn js_truthy(v: Option<&Json>) -> bool {
    match v {
        None | Some(Json::Null) => false,
        Some(Json::Bool(b)) => *b,
        Some(Json::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Json::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `a ?? b`: the first value that is neither missing nor null.
fn coalesce<'a>(vals: &[Option<&'a Json>]) -> Option<&'a Json> {
    vals.iter().flatten().copied().find(|v| !v.is_null())
}

/// `Math.round` for the non-negative amounts here.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `testBaseUrl(name)`: the variable without trailing slashes; with `NODE_ENV=production` only a
/// loopback address counts.
pub fn test_base(name: &str) -> Option<String> {
    let v = std::env::var(name).ok().filter(|s| !s.is_empty())?;
    let production = std::env::var("NODE_ENV").is_ok_and(|e| e == "production");
    if production {
        let re = regex::Regex::new(r"(?i)^[a-z][a-z0-9+.-]*://(127\.0\.0\.1|localhost|\[::1\])(:\d+)?([/?#]|$)").expect("re");
        if !re.is_match(&v) {
            return None;
        }
    }
    Some(v.trim_end_matches('/').to_string())
}

/// `encodeURIComponent`.
pub fn encode_component(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn str_of<'a>(cfg: &'a Map<String, Json>, k: &str) -> &'a str {
    cfg.get(k).and_then(Json::as_str).unwrap_or("")
}

// ---- registry ----------------------------------------------------------------------------------

/// The plugin that brings each gateway the Rust sweeps ask, and the key set it reads
/// (`credentialsFrom`).
fn plugin_of(id: &str) -> Option<(&'static str, Option<&'static str>)> {
    Some(match id {
        "razorpay" => ("razorpay", None),
        "razorpay_upi" => ("razorpay", Some("razorpay")),
        "cashfree" => ("cashfree", None),
        "decentro" => ("decentro", None),
        "snapmint" => ("snapmint", None),
        _ => return None,
    })
}

/// `registry.configFor(id, saved)`.
fn config_for(id: &str, saved: &Map<String, Json>) -> Map<String, Json> {
    let mut out = Map::new();
    if let Some((_, Some(from))) = plugin_of(id) {
        if let Some(Json::Object(o)) = saved.get(from) {
            out.extend(o.clone());
        }
    }
    if let Some(Json::Object(o)) = saved.get(id) {
        out.extend(o.clone());
    }
    out
}

/// The factory's `validateConfig` + `create`: None when the keys fail the check.
fn create(id: &str, cfg: &Map<String, Json>) -> Option<Gateway> {
    let trim = |k: &str| crate::payment_settings::zodish::js_trim(str_of(cfg, k)).to_string();
    let live = str_of(cfg, "mode") == "live";
    let kind = match id {
        "razorpay" | "razorpay_upi" => {
            let oauth = !str_of(cfg, "accessToken").is_empty();
            if !str_of(cfg, "keyId").starts_with("rzp_") || (!oauth && str_of(cfg, "keySecret").is_empty()) || str_of(cfg, "webhookSecret").is_empty() {
                return None;
            }
            Kind::Razorpay {
                key_id: str_of(cfg, "keyId").to_string(),
                key_secret: str_of(cfg, "keySecret").to_string(),
                access_token: oauth.then(|| str_of(cfg, "accessToken").to_string()),
            }
        }
        "cashfree" => {
            if str_of(cfg, "appId").is_empty() || str_of(cfg, "secretKey").is_empty() {
                return None;
            }
            Kind::Cashfree { app_id: str_of(cfg, "appId").to_string(), secret_key: str_of(cfg, "secretKey").to_string(), live }
        }
        "decentro" => {
            if trim("clientId").is_empty() || trim("clientSecret").is_empty() || trim("consumerUrn").is_empty() {
                return None;
            }
            Kind::Decentro { client_id: trim("clientId"), client_secret: trim("clientSecret"), live }
        }
        "snapmint" => {
            if trim("merchantId").is_empty() || str_of(cfg, "merchantKey").is_empty() || str_of(cfg, "merchantToken").is_empty() {
                return None;
            }
            Kind::Snapmint { token: str_of(cfg, "merchantToken").to_string(), live }
        }
        _ => return None,
    };
    Some(Gateway { id: id.to_string(), kind })
}

/// `decryptPaymentSettings(settings).providers`: every encrypted value opened, or an error.
fn decrypt_providers(providers: &Map<String, Json>, keyring: &[String]) -> anyhow::Result<Map<String, Json>> {
    let mut out = Map::new();
    for (id, cfg) in providers {
        let mut c = Map::new();
        for (k, v) in cfg.as_object().into_iter().flatten() {
            let s = v.as_str().unwrap_or("");
            let plain = if crate::secrets::is_encrypted(s) { crate::secrets::decrypt(s, keyring)? } else { s.to_string() };
            c.insert(k.clone(), json!(plain));
        }
        out.insert(id.clone(), Json::Object(c));
    }
    Ok(out)
}

/// The store's installed apps and parsed payment settings (defaults when the blob fails).
async fn store_row(tx: &Transaction<'_>, store: Uuid) -> anyhow::Result<(Vec<String>, Json)> {
    // rust-api-ok: one store row inside the caller's store transaction
    let row = tx.q_opt("select apps, payments from store where id = $1", &[&store]).await?;
    let apps: Option<Json> = row.as_ref().and_then(|r| r.get(0));
    let payments: Option<Json> = row.as_ref().and_then(|r| r.get(1));
    Ok((parse_installed(apps.as_ref()), crate::payment_settings::parse_or_default(payments.as_ref())))
}

/// `resolveStartedPaymentProviders(registry, parsePaymentSettings(store.payments), secret)`, for
/// the gateways named in `wanted` (the ones a sweep can ask).
pub async fn started_providers(tx: &Transaction<'_>, store: Uuid, wanted: &[&str]) -> anyhow::Result<Vec<Gateway>> {
    let (installed, settings) = store_row(tx, store).await?;
    let keyring = crate::secrets::keyring_from_env();
    let saved = settings.get("providers").and_then(Json::as_object).cloned().unwrap_or_default();
    let decrypted = decrypt_providers(&saved, &keyring)?;
    let mut out = Vec::new();
    // Enabled ones first, then the rest of the registry (core, then apps in config order).
    let enabled: Vec<String> = settings.get("enabled").and_then(Json::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
    let mut order: Vec<String> = enabled;
    for id in ["razorpay", "razorpay_upi", "cashfree", "decentro", "snapmint"] {
        if !order.iter().any(|x| x == id) {
            order.push(id.to_string());
        }
    }
    for id in order {
        if !wanted.contains(&id.as_str()) || out.iter().any(|g: &Gateway| g.id == id) {
            continue;
        }
        let Some((plugin, _)) = plugin_of(&id) else { continue };
        if !installed.iter().any(|p| p == plugin) {
            continue;
        }
        if let Some(g) = create(&id, &config_for(&id, &decrypted)) {
            out.push(g);
        }
    }
    Ok(out)
}

// ---- Razorpay Connect token refresh ------------------------------------------------------------

/// Whether a saved access token is due a refresh (`tokenRefreshDue`): missing or unreadable is due.
fn refresh_due(expires: &str, now_ms: i64) -> bool {
    match chrono::DateTime::parse_from_rfc3339(expires) {
        Ok(at) => at.timestamp_millis() - now_ms < REFRESH_BEFORE_MS,
        Err(_) => true,
    }
}

fn env_trim(k: &str) -> Option<String> {
    std::env::var(k).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

/// `describeError(body, status)`.
fn describe_error(body: &Json, status: u16) -> String {
    let get = |k: &str| body.get(k).filter(|v| !v.is_null());
    if let Some(Json::String(e)) = get("error") {
        return get("error_description").map(js_string).unwrap_or_else(|| e.clone());
    }
    let nested = get("error").and_then(|e| e.get("description")).filter(|v| !v.is_null());
    nested.or(get("error_description")).map(js_string).unwrap_or_else(|| format!("Razorpay answered {status}"))
}

fn js_string(v: &Json) -> String {
    match v {
        Json::String(s) => s.clone(),
        other => other.to_string(),
    }
}

/// `refreshOAuthConfig` + `tokenRequest`: the new config fields, None when nothing is due, Err
/// with the refusal's words.
async fn refresh_oauth(http: &reqwest::Client, saved: &Map<String, Json>, now_ms: i64) -> Result<Option<Map<String, Json>>, String> {
    let (access, refresh) = (str_of(saved, "accessToken"), str_of(saved, "refreshToken"));
    if access.is_empty() || refresh.is_empty() {
        return Ok(None);
    }
    if !refresh_due(str_of(saved, "accessExpiresAt"), now_ms) {
        return Ok(None);
    }
    let (Some(client_id), Some(client_secret)) = (env_trim("RAZORPAY_OAUTH_CLIENT_ID"), env_trim("RAZORPAY_OAUTH_CLIENT_SECRET")) else { return Ok(None) };
    let url = format!("{}/token", test_base("RAZORPAY_AUTH_BASE_URL").unwrap_or_else(|| "https://auth.razorpay.com".into()));
    let body = json!({ "client_id": client_id, "client_secret": client_secret, "grant_type": "refresh_token", "refresh_token": refresh });
    let res = http.post(url).header("content-type", "application/json").body(body.to_string()).send().await.map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| e.to_string())?;
    let j: Json = serde_json::from_str(&text).unwrap_or_else(|_| json!({}));
    let f = |k: &str| j.get(k).cloned().unwrap_or(Json::Null);
    if !(200..300).contains(&status) || !js_truthy(Some(&f("access_token"))) || !js_truthy(Some(&f("refresh_token"))) || !js_truthy(Some(&f("public_token"))) {
        return Err(describe_error(&j, status));
    }
    let ttl = match f("expires_in") {
        Json::Null => 0.0,
        Json::Number(n) => n.as_f64().unwrap_or(0.0),
        Json::String(s) => s.trim().parse::<f64>().unwrap_or(0.0),
        _ => 0.0,
    };
    let ttl = if ttl == 0.0 || ttl.is_nan() { 90.0 * 24.0 * 60.0 * 60.0 } else { ttl };
    let ms = (now_ms as f64 + ttl * 1000.0).trunc() as i64;
    let expires = chrono::DateTime::from_timestamp_millis(ms).ok_or_else(|| "Invalid time value".to_string())?;
    let mut out = Map::new();
    out.insert("keyId".into(), json!(js_string(&f("public_token"))));
    out.insert("accessToken".into(), json!(js_string(&f("access_token"))));
    out.insert("refreshToken".into(), json!(js_string(&f("refresh_token"))));
    out.insert("accessExpiresAt".into(), json!(expires.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)));
    if js_truthy(Some(&f("razorpay_account_id"))) {
        out.insert("accountId".into(), json!(js_string(&f("razorpay_account_id"))));
    }
    Ok(Some(out))
}

/// Field names encrypted at rest (`SECRET_KEY`), plus the fields a factory flags `secret`
/// whose names do not say so (Snapmint's `merchantKey`), when that factory is in the registry.
fn is_secret_field(installed: &[String], id: &str, key: &str) -> bool {
    let re = regex::Regex::new(r"(?i)secret|token|password").expect("re");
    let base = id.split('~').next().unwrap_or(id);
    re.is_match(key) || (base == "snapmint" && key == "merchantKey" && installed.iter().any(|p| p == "snapmint"))
}

/// `refreshPaymentCredentials(ctx, registry, secret)`: Razorpay Connect tokens with under a week
/// left are renewed; when one was, the settings are written again, every secret field
/// encrypted. A refusal is logged and kept quiet (the old token may still work).
pub async fn refresh_credentials(tx: &Transaction<'_>, store: Uuid, http: &reqwest::Client) -> anyhow::Result<()> {
    let (installed, settings) = store_row(tx, store).await?;
    if !installed.iter().any(|p| p == "razorpay") {
        return Ok(());
    }
    let keyring = crate::secrets::keyring_from_env();
    let saved = settings.get("providers").and_then(Json::as_object).cloned().unwrap_or_default();
    let mut providers = decrypt_providers(&saved, &keyring)?;
    let Some(Json::Object(rzp)) = providers.get("razorpay").cloned() else { return Ok(()) };
    let now_ms = crate::bull::now_ms();
    let patch = match refresh_oauth(http, &rzp, now_ms).await {
        Ok(Some(p)) => p,
        Ok(None) => return Ok(()),
        Err(e) => {
            eprintln!("[payments] razorpay token refresh failed store={store}: {e}");
            return Ok(());
        }
    };
    let mut next_rzp = rzp;
    next_rzp.extend(patch);
    providers.insert("razorpay".into(), Json::Object(next_rzp));
    let secret = std::env::var("SETTINGS_SECRET").unwrap_or_default();
    for (id, cfg) in providers.iter_mut() {
        let Some(m) = cfg.as_object_mut() else { continue };
        for (k, v) in m.iter_mut() {
            let s = v.as_str().unwrap_or("").to_string();
            if !s.is_empty() && !crate::secrets::is_encrypted(&s) && is_secret_field(&installed, id, k) {
                *v = json!(crate::secrets::encrypt(&s, &secret)?);
            }
        }
    }
    let mut next = settings;
    next["providers"] = Json::Object(providers);
    tx.exec("update store set payments = $1 where id = $2", &[&next, &store]).await?;
    Ok(())
}

// ---- calls -------------------------------------------------------------------------------------

fn timeout_words(name: &str, e: &reqwest::Error) -> String {
    if e.is_timeout() {
        format!("{name} did not answer in 15s")
    } else {
        e.to_string()
    }
}

/// `{ status, json }` of one request (a body that is not JSON reads as `{}`).
async fn send(req: reqwest::RequestBuilder, name: &str) -> anyhow::Result<(u16, Json)> {
    let res = req.timeout(GATEWAY_TIMEOUT).send().await.map_err(|e| anyhow::anyhow!(timeout_words(name, &e)))?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| anyhow::anyhow!(timeout_words(name, &e)))?;
    let json = if text.is_empty() { json!({}) } else { serde_json::from_str(&text).unwrap_or_else(|_| json!({})) };
    Ok((status, json))
}

/// A Decentro refusal (`DecentroApiError`).
struct DecentroErr {
    message: String,
    status: u16,
    key: Option<String>,
}

impl DecentroErr {
    /// `isNoSuchTransaction`.
    fn no_such(&self) -> bool {
        let key = self.key.clone().unwrap_or_default();
        self.key.as_deref() == Some("error_no_transaction_found")
            || self.status == 404
            || regex::Regex::new(r"(?i)reference").expect("re").is_match(&key)
            || regex::Regex::new(r"(?i)invalid reference id").expect("re").is_match(&self.message)
    }
}

impl Gateway {
    /// `fetchCharges({ providerRef, providerPaymentId })`: None for a payment that did not take
    /// money (or a Cashfree payment not `SUCCESS`).
    pub async fn fetch_charges(&self, http: &reqwest::Client, provider_ref: &str, payment_id: &str) -> anyhow::Result<Option<Charges>> {
        match &self.kind {
            Kind::Razorpay { key_id, key_secret, access_token } => {
                let base = test_base("RAZORPAY_BASE_URL").unwrap_or_else(|| "https://api.razorpay.com".into());
                // The SDK's `payments.fetch(id, { 'expand[]': 'card' })`, as axios writes its query.
                let mut req = http.get(format!("{base}/v1/payments/{payment_id}?expand%5Bexpand%5D=card")).header("User-Agent", "razorpay-node@2.9.8").header("Accept", "application/json, text/plain, */*");
                req = match access_token {
                    Some(t) => req.header("Authorization", format!("Bearer {t}")),
                    None => req.basic_auth(key_id, Some(key_secret)),
                };
                let (status, p) = send(req, "Razorpay").await?;
                if !(200..300).contains(&status) {
                    anyhow::bail!("Razorpay answered {status}");
                }
                let st = p.get("status").and_then(Json::as_str).unwrap_or("");
                if st != "captured" && st != "refunded" {
                    return Ok(None);
                }
                razorpay_charges(&p).map(Some)
            }
            Kind::Cashfree { app_id, secret_key, live } => {
                let order = format!("/orders/{provider_ref}");
                let pay = cashfree_get(http, app_id, secret_key, *live, &format!("{order}/payments/{payment_id}")).await?.map_err(|(m, _)| anyhow::anyhow!(m))?;
                if pay.get("payment_status").and_then(Json::as_str) != Some("SUCCESS") {
                    return Ok(None);
                }
                let settlement = match cashfree_get(http, app_id, secret_key, *live, &format!("{order}/settlements")).await? {
                    Ok(s) => Some(s),
                    Err((_, 404)) => None,
                    Err((m, _)) => anyhow::bail!(m),
                };
                cashfree_charges(&pay, settlement.as_ref(), payment_id).map(Some)
            }
            _ => anyhow::bail!("{} has no fetchCharges", self.id),
        }
    }

    /// `fetchRefundStatus({ providerRefundId, providerRef })`.
    pub async fn fetch_refund_status(&self, http: &reqwest::Client, refund_id: &str) -> anyhow::Result<&'static str> {
        match &self.kind {
            Kind::Decentro { client_id, client_secret, live } => {
                let id = encode_component(refund_id);
                let lookup = |key: &str| {
                    let host = test_base("DECENTRO_BASE_URL").unwrap_or_else(|| if *live { "https://api.decentro.tech".into() } else { "https://staging.api.decentro.tech".into() });
                    let url = format!("{host}/v3/payments/transaction/status?{key}={id}");
                    let req = http
                        .get(url)
                        .header("client_id", client_id.as_str())
                        .header("client_secret", client_secret.as_str())
                        .header("content-type", "application/json")
                        .header("accept", "application/json");
                    async move {
                        let (status, j) = send(req, "Decentro").await?;
                        let call = coalesce(&[j.get("api_status"), j.get("status")]).and_then(Json::as_str).unwrap_or("").to_uppercase();
                        if !(200..300).contains(&status) || call == "FAILURE" {
                            let message = j.get("message").and_then(Json::as_str).map(String::from).unwrap_or_else(|| format!("Decentro request failed ({status})"));
                            return Ok::<_, anyhow::Error>(Err(DecentroErr { message, status, key: j.get("response_key").and_then(Json::as_str).map(String::from) }));
                        }
                        Ok(Ok(j))
                    }
                };
                let res = match lookup("decentro_txn_id").await? {
                    Ok(j) => j,
                    Err(e) if e.no_such() => match lookup("reference_id").await? {
                        Ok(j) => j,
                        Err(again) if again.no_such() => return Ok("pending"),
                        Err(again) => anyhow::bail!(again.message),
                    },
                    Err(e) => anyhow::bail!(e.message),
                };
                let s = res.pointer("/data/transaction_status").and_then(Json::as_str).unwrap_or("").to_uppercase();
                Ok(match s.as_str() {
                    "REFUNDED" | "SUCCESS" => "processed",
                    "REFUND_FAILED" | "FAILED" | "FAILURE" => "failed",
                    _ => "pending",
                })
            }
            Kind::Snapmint { token, live } => {
                let base = test_base("SNAPMINT_BASE_URL").unwrap_or_else(|| if *live { "https://api.snapmint.com".into() } else { "https://sandboxapi.snapmint.com".into() });
                // `new URL(path, base)`: an absolute path keeps only the base's origin.
                let mut url = reqwest::Url::parse(&base)?.join("/v1/merchants/orders/refund_status")?;
                url.query_pairs_mut().append_pair("refund_id", refund_id);
                let req = http.get(url).header("accept", "application/json").header("content-type", "application/json").header("authorization", format!("Bearer {token}"));
                let (status, j) = send(req, "Snapmint").await?;
                let failed = !(200..300).contains(&status) || j.get("status").and_then(Json::as_str).is_some_and(|s| s.to_lowercase() == "error");
                if failed {
                    let code = j.get("code").and_then(Json::as_str).filter(|c| !c.is_empty());
                    let words = j.get("message").and_then(Json::as_str).filter(|c| !c.is_empty()).map(String::from).unwrap_or_else(|| format!("Snapmint request failed ({status})"));
                    anyhow::bail!("{}", match code {
                        Some(c) => format!("{words} ({c})"),
                        None => words,
                    });
                }
                let found = j.get("refund_array").and_then(Json::as_array).and_then(|a| {
                    a.iter().find(|x| match x.get("refund_id") {
                        Some(Json::String(s)) => s == refund_id,
                        Some(Json::Number(n)) => n.to_string() == refund_id,
                        Some(Json::Null) | None => refund_id == "undefined",
                        Some(other) => other.to_string() == refund_id,
                    })
                });
                let s = found.and_then(|f| f.get("status")).and_then(Json::as_str).unwrap_or("").to_lowercase();
                Ok(match s.as_str() {
                    "completed" => "processed",
                    "rejected" => "failed",
                    _ => "pending",
                })
            }
            _ => anyhow::bail!("{} has no fetchRefundStatus", self.id),
        }
    }
}

/// One Cashfree GET (`cashfreeRequest`): Ok(json), or Err((message, status)) on a refusal.
async fn cashfree_get(http: &reqwest::Client, app_id: &str, secret: &str, live: bool, path: &str) -> anyhow::Result<Result<Json, (String, u16)>> {
    let host = test_base("CASHFREE_BASE_URL").unwrap_or_else(|| if live { "https://api.cashfree.com/pg".into() } else { "https://sandbox.cashfree.com/pg".into() });
    let req = http
        .get(format!("{host}{path}"))
        .header("x-client-id", app_id)
        .header("x-client-secret", secret)
        .header("x-api-version", "2026-01-01")
        .header("content-type", "application/json");
    let (status, j) = send(req, "Cashfree").await?;
    if !(200..300).contains(&status) {
        let message = j.get("message").and_then(Json::as_str).map(String::from).unwrap_or_else(|| format!("Cashfree request failed ({status})"));
        return Ok(Err((message, status)));
    }
    Ok(Ok(j))
}

/// `paise(v)` (Razorpay): a finite non-negative number, rounded; anything else null.
fn rzp_paise(v: Option<&Json>) -> Option<i64> {
    match v {
        Some(Json::Number(n)) => n.as_f64().filter(|f| f.is_finite() && *f >= 0.0).map(|f| js_round(f) as i64),
        _ => None,
    }
}

/// `x.toUpperCase()` on a value TS assumes is text: Err like the TypeError it throws otherwise.
fn upper(v: &Json) -> anyhow::Result<String> {
    match v {
        Json::String(s) => Ok(s.to_uppercase()),
        _ => anyhow::bail!("x.toUpperCase is not a function"),
    }
}

/// Razorpay `chargesOf`.
fn razorpay_charges(p: &Json) -> anyhow::Result<Charges> {
    let fee = rzp_paise(p.get("fee"));
    let foreign = match p.get("currency") {
        Some(c) if js_truthy(Some(c)) => upper(c)? != "INR",
        _ => false,
    };
    let gross = if foreign { rzp_paise(p.get("base_amount")) } else { rzp_paise(p.get("amount")) };
    let inr_base = match p.get("base_currency") {
        Some(c) if js_truthy(Some(c)) => upper(c)? == "INR",
        _ => true,
    };
    let settled = if foreign && inr_base { rzp_paise(p.get("base_amount")) } else { None };
    Ok(Charges {
        fee: fee.map(|f| f as f64),
        fee_tax: fee.map(|f| rzp_paise(p.get("tax")).unwrap_or(0).min(f) as f64),
        method: razorpay_method(p)?,
        gross,
        settled_base: settled.filter(|s| *s > 0),
    })
}

/// Razorpay `methodOf`.
fn razorpay_method(p: &Json) -> anyhow::Result<Option<Json>> {
    let Some(m) = p.get("method").filter(|m| js_truthy(Some(m))) else { return Ok(None) };
    let kind = match m.as_str() {
        Some(k @ ("upi" | "card" | "netbanking" | "wallet" | "emi" | "cardless_emi" | "paylater")) => k,
        _ => "other",
    };
    let card = p.get("card").filter(|c| !c.is_null());
    let mut out = Map::new();
    out.insert("kind".into(), json!(kind));
    if let Some(t @ ("credit" | "debit" | "prepaid")) = card.and_then(|c| c.get("type")).and_then(Json::as_str) {
        out.insert("cardType".into(), json!(t));
    }
    if let Some(n) = card.and_then(|c| c.get("network")).filter(|n| js_truthy(Some(n))) {
        let lower = match n {
            Json::String(s) => s.to_lowercase(),
            _ => anyhow::bail!("card.network.toLowerCase is not a function"),
        };
        let net = match lower.as_str() {
            "american express" => Some("amex"),
            "diners club" => Some("diners"),
            "mastercard" => Some("mastercard"),
            "maestro" => Some("maestro"),
            "rupay" => Some("rupay"),
            "visa" => Some("visa"),
            _ => None,
        };
        if let Some(net) = net {
            out.insert("network".into(), json!(net));
        }
    }
    if let Some(i) = coalesce(&[card.and_then(|c| c.get("international")), p.get("international")]) {
        out.insert("international".into(), i.clone());
    }
    if let Some(sub) = card.and_then(|c| c.get("sub_type")).filter(|s| js_truthy(Some(s))) {
        out.insert("corporate".into(), json!(sub.as_str() == Some("business")));
    }
    if let Some(pr) = coalesce(&[p.get("bank"), p.get("wallet")]) {
        out.insert("provider".into(), pr.clone());
    }
    Ok(Some(Json::Object(out)))
}

/// Cashfree `rupeesToPaise`: a positive finite number of rupees, else 0.
fn cf_paise(v: Option<&Json>) -> i64 {
    match v {
        Some(Json::Number(n)) => n.as_f64().filter(|f| f.is_finite() && *f > 0.0).map(|f| js_round(f * 100.0) as i64).unwrap_or(0),
        _ => 0,
    }
}

fn num(v: Option<&Json>) -> f64 {
    v.and_then(Json::as_f64).unwrap_or(0.0)
}

/// Cashfree `settledBaseOf`.
fn cf_settled_base(d: Option<&Json>) -> anyhow::Result<Option<i64>> {
    let Some(d) = d.filter(|d| !d.is_null()) else { return Ok(None) };
    let Some(cur) = d.get("payment_currency").filter(|c| js_truthy(Some(c))) else { return Ok(None) };
    if upper(cur)? == "INR" {
        return Ok(None);
    }
    if let Some(cc) = d.get("charges_currency").filter(|c| js_truthy(Some(c))) {
        if upper(cc)? != "INR" {
            return Ok(None);
        }
    }
    let settled = cf_paise(d.get("settlement_amount"));
    let rate = coalesce(&[d.get("forex_conversion_rate")]).map(|v| num(Some(v))).unwrap_or(0.0);
    let amount = coalesce(&[d.get("payment_amount")]).map(|v| num(Some(v))).unwrap_or(0.0);
    if settled <= 0 || !(rate > 0.0) || !(amount > 0.0) {
        return Ok(None);
    }
    let base = settled
        + cf_paise(d.get("pg_service_charge"))
        + cf_paise(d.get("pg_service_tax"))
        + cf_paise(d.get("forex_conversion_handling_charge"))
        + cf_paise(d.get("forex_conversion_handling_tax"));
    let close = |expected: f64| expected > 0.0 && ((base as f64) - expected).abs() <= expected * 0.1;
    Ok((close(amount * rate * 100.0) || close((amount / rate) * 100.0)).then_some(base))
}

/// Cashfree `cashfreeMethodOf`.
fn cf_method(group: Option<&Json>, method: Option<&Json>) -> anyhow::Result<Option<Json>> {
    let Some(g) = group.filter(|g| js_truthy(Some(g))) else { return Ok(None) };
    let (kind, card_type) = match g.as_str().unwrap_or("") {
        "credit_card" => ("card", Some("credit")),
        "debit_card" => ("card", Some("debit")),
        "prepaid_card" => ("card", Some("prepaid")),
        "credit_card_emi" => ("emi", Some("credit")),
        "debit_card_emi" => ("emi", Some("debit")),
        "upi" | "upi_credit_card" | "upi_ppi" | "upi_ppi_offline" => ("upi", None),
        "net_banking" => ("netbanking", None),
        "wallet" => ("wallet", None),
        "cardless_emi" => ("cardless_emi", None),
        "pay_later" => ("paylater", None),
        _ => ("other", None),
    };
    let m = method.filter(|m| !m.is_null());
    let pick = |k: &str| m.and_then(|m| m.get(k)).filter(|v| !v.is_null());
    let card = coalesce(&[pick("card"), pick("emi")]);
    let mut out = Map::new();
    out.insert("kind".into(), json!(kind));
    if let Some(t) = card_type {
        out.insert("cardType".into(), json!(t));
    }
    if let Some(n) = card.and_then(|c| c.get("card_network")).filter(|n| js_truthy(Some(n))) {
        let lower = match n {
            Json::String(s) => s.to_lowercase(),
            _ => anyhow::bail!("card_network.toLowerCase is not a function"),
        };
        let net = match lower.as_str() {
            "visa" => Some("visa"),
            "mastercard" => Some("mastercard"),
            "rupay" => Some("rupay"),
            "amex" | "american express" => Some("amex"),
            "diners" | "diners club" => Some("diners"),
            "maestro" => Some("maestro"),
            _ => None,
        };
        if let Some(net) = net {
            out.insert("network".into(), json!(net));
        }
    }
    if let Some(sub) = card.and_then(|c| c.get("card_sub_type")).filter(|s| js_truthy(Some(s))) {
        out.insert("corporate".into(), json!(upper(sub)? == "C"));
    }
    if let Some(country) = card.and_then(|c| c.get("card_country")).filter(|s| js_truthy(Some(s))) {
        out.insert("international".into(), json!(upper(country)? != "IN"));
    }
    let instrument = coalesce(&[pick("app"), pick("cardless_emi"), pick("paylater")]);
    let provider = coalesce(&[instrument.and_then(|i| i.get("provider")), pick("netbanking").and_then(|n| n.get("netbanking_bank_name"))]);
    if let Some(p) = provider {
        out.insert("provider".into(), p.clone());
    }
    Ok(Some(Json::Object(out)))
}

/// Cashfree `chargesOfPayment(pay, settlement, paymentId)`.
fn cashfree_charges(pay: &Json, settlement: Option<&Json>, payment_id: &str) -> anyhow::Result<Charges> {
    let details = settlement.and_then(|s| s.get("payment_details")).filter(|d| !d.is_null());
    let same = match details.and_then(|d| d.get("cf_payment_id")) {
        None | Some(Json::Null) => true,
        Some(Json::String(s)) => s == payment_id,
        Some(other) => other.to_string() == payment_id,
    };
    let settled = if same { cf_settled_base(details)? } else { None };
    // `chargesFromSettlement`.
    let (fee, fee_tax) = match details.filter(|_| same) {
        Some(d) if !(d.get("pg_service_charge").is_none_or(Json::is_null) && d.get("pg_service_tax").is_none_or(Json::is_null)) => {
            let customer = match d.get("charged_to") {
                Some(c) if !c.is_null() => upper(c)? == "CUSTOMER",
                _ => false,
            };
            if customer {
                (Some(0.0), Some(0.0))
            } else {
                let tax = cf_paise(d.get("pg_service_tax")) + cf_paise(d.get("forex_conversion_handling_tax"));
                let charge = cf_paise(d.get("pg_service_charge")) + cf_paise(d.get("forex_conversion_handling_charge"));
                (Some((charge + tax) as f64), Some(tax as f64))
            }
        }
        _ => (None, None),
    };
    let amount = cf_paise(pay.get("payment_amount"));
    Ok(Charges {
        fee,
        fee_tax,
        method: cf_method(pay.get("payment_group"), pay.get("payment_method"))?,
        gross: settled.or((amount != 0).then_some(amount)),
        settled_base: settled,
    })
}

/// `PaymentMethodDetailSchema.safeParse(method)`: the detail as zod returns it, or None.
pub fn method_detail(m: &Json) -> Option<Json> {
    let o = m.as_object()?;
    let kind = o.get("kind").and_then(Json::as_str)?;
    if !["upi", "card", "netbanking", "wallet", "emi", "cardless_emi", "paylater", "other"].contains(&kind) {
        return None;
    }
    let mut out = Map::new();
    out.insert("kind".into(), json!(kind));
    if let Some(v) = o.get("cardType") {
        let t = v.as_str().filter(|t| ["credit", "debit", "prepaid"].contains(t))?;
        out.insert("cardType".into(), json!(t));
    }
    if let Some(v) = o.get("network") {
        let s = v.as_str().filter(|s| s.encode_utf16().count() <= 40)?;
        out.insert("network".into(), json!(s));
    }
    for k in ["international", "corporate"] {
        if let Some(v) = o.get(k) {
            out.insert(k.into(), json!(v.as_bool()?));
        }
    }
    if let Some(v) = o.get("provider") {
        let s = v.as_str().filter(|s| s.encode_utf16().count() <= 120)?;
        out.insert("provider".into(), json!(s));
    }
    Some(Json::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn razorpay_fee_and_method() {
        let c = razorpay_charges(&json!({ "status": "captured", "amount": 10000, "fee": 236, "tax": 36, "method": "card", "card": { "type": "credit", "network": "Visa", "sub_type": "business", "international": false } })).unwrap();
        assert_eq!(c.fee, Some(236.0));
        assert_eq!(c.fee_tax, Some(36.0));
        assert_eq!(c.gross, Some(10000));
        assert_eq!(c.method.unwrap(), json!({ "kind": "card", "cardType": "credit", "network": "visa", "international": false, "corporate": true }));
    }

    #[test]
    fn cashfree_settlement() {
        let pay = json!({ "payment_status": "SUCCESS", "payment_amount": 6, "payment_group": "upi" });
        let s = json!({ "payment_details": { "cf_payment_id": 42, "pg_service_charge": 0.12, "pg_service_tax": 0.02 } });
        let c = cashfree_charges(&pay, Some(&s), "42").unwrap();
        assert_eq!(c.fee, Some(14.0));
        assert_eq!(c.fee_tax, Some(2.0));
        assert_eq!(c.gross, Some(600));
    }

    #[test]
    fn method_schema() {
        assert!(method_detail(&json!({ "kind": "upi", "provider": 5 })).is_none());
        assert_eq!(method_detail(&json!({ "kind": "upi", "extra": 1 })).unwrap(), json!({ "kind": "upi" }));
    }
}
