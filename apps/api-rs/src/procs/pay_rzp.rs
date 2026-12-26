//! "Connect Razorpay" after the merchant approved (packages/payments-razorpay/src/oauth.ts with
//! packages/api/src/services/payments-oauth.service.ts and core payments/credentials.ts):
//! - `payments.razorpayOAuthComplete` on a valid state: the code exchange, the webhook
//!   registration with a new secret, the key set saved (`connectPaymentGateway`), the gateway
//!   marked healthy;
//! - `payments.fixWebhook` for a Connect account: re-point the saved webhook, or register a new
//!   one and save its secret;
//! - `refresh_tokens`: `refreshPaymentCredentials` for `payments.setup` (the access token renewed
//!   a week before it runs out).
//!
//! Hosts: `RAZORPAY_AUTH_BASE_URL` (token endpoint, default https://auth.razorpay.com) and
//! `RAZORPAY_BASE_URL` (webhooks, default https://api.razorpay.com), the overrides oauth.ts
//! reads too (tests: the local fake). Every check that could hand back runs before the first
//! request (the save is planned with stand-in tokens first); after it, every outcome is answered
//! here in TS's words.
use super::pay_core::{self as pc, bad, hand_back};
use super::pay_net::{header_ok, js_string, js_to_number, js_truthy, json_or_empty, send, NetErr};
use super::writes::record_change;
use super::{In, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{json, Map, Value};
use std::time::Duration;

/// TS sets no timeout on these requests; a request this slow is answered as a failure.
const WAIT: Duration = Duration::from_secs(120);
const REFRESH_BEFORE_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const EVENTS: [&str; 7] = ["payment.authorized", "payment.captured", "payment.failed", "refund.processed", "refund.failed", "qr_code.credited", "qr_code.closed"];

fn internal() -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

fn env_trim(k: &str) -> Option<String> {
    std::env::var(k).ok().map(|v| super::input::js_trim(&v).to_string()).filter(|v| !v.is_empty())
}

/// `razorpayOAuthApp(process.env)`: client id and secret, both set.
pub(super) fn oauth_app() -> Option<(String, String)> {
    Some((env_trim("RAZORPAY_OAUTH_CLIENT_ID")?, env_trim("RAZORPAY_OAUTH_CLIENT_SECRET")?))
}

/// `testBaseUrl(k) || fallback` (in production only a loopback override counts).
fn base(k: &str, fallback: &str) -> String {
    super::kit_writes_money2::test_base(k).unwrap_or_else(|| fallback.to_string())
}

/// JS `encodeURIComponent`.
fn encode_component(s: &str) -> String {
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

/// `randomBytes(18).toString('base64url')`.
fn new_webhook_secret() -> R<String> {
    use base64::Engine;
    use ring::rand::SecureRandom;
    let mut b = [0u8; 18];
    ring::rand::SystemRandom::new().fill(&mut b).map_err(|_| hand_back("no randomness"))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b))
}

/// `RazorpayTokens`, as `oauthConfigFields` saves them.
struct Tokens {
    access: String,
    refresh: String,
    public: String,
    account: String,
    expires_at: String,
}

impl Tokens {
    /// `oauthConfigFields(tokens)`.
    fn fields(&self) -> Map<String, Value> {
        let mut m = Map::new();
        m.insert("keyId".into(), json!(self.public));
        m.insert("accessToken".into(), json!(self.access));
        m.insert("refreshToken".into(), json!(self.refresh));
        m.insert("accessExpiresAt".into(), json!(self.expires_at));
        if !self.account.is_empty() {
            m.insert("accountId".into(), json!(self.account));
        }
        m
    }

    fn ascii(&self) -> bool {
        [&self.access, &self.refresh, &self.public, &self.account].iter().all(|s| s.is_ascii())
    }
}

/// `describeError(body, status)` of the token endpoint.
fn describe_error(body: &Value, status: u16) -> String {
    let get = |k: &str| body.as_object().and_then(|o| o.get(k)).filter(|v| !v.is_null());
    if let Some(Value::String(e)) = get("error") {
        return get("error_description").map(js_string).unwrap_or_else(|| e.clone());
    }
    let nested = get("error").and_then(|e| e.as_object()).and_then(|o| o.get("description")).filter(|v| !v.is_null());
    nested.or(get("error_description")).map(js_string).unwrap_or_else(|| format!("Razorpay answered {status}"))
}

/// `tokenRequest(fetch, body, now)`: the tokens, or the message of the Error TS throws.
async fn token_request(body: Value, now_ms: i64) -> Result<Tokens, String> {
    let url = format!("{}/token", base("RAZORPAY_AUTH_BASE_URL", "https://auth.razorpay.com"));
    let headers = [("content-type", "application/json".to_string())];
    let got = match send("POST", &url, &headers, Some(body.to_string()), WAIT).await {
        Ok(g) => g,
        Err(NetErr::Failed(words)) => return Err(words),
        Err(NetErr::Timeout) => return Err("The operation timed out.".into()),
    };
    let json = json_or_empty(&got.text);
    let field = |k: &str| json.as_object().and_then(|o| o.get(k)).cloned().unwrap_or(Value::Null);
    let ok = (200..300).contains(&got.status);
    if !ok || !js_truthy(&field("access_token")) || !js_truthy(&field("refresh_token")) || !js_truthy(&field("public_token")) {
        return Err(describe_error(&json, got.status));
    }
    let ttl = match field("expires_in") {
        Value::Null => None,
        v => js_to_number(&v).filter(|n| *n != 0.0),
    }
    .unwrap_or(90.0 * 24.0 * 60.0 * 60.0);
    let ms = (now_ms as f64 + ttl * 1000.0).trunc();
    let expires = if ms.abs() <= 8.64e15 { chrono::DateTime::from_timestamp_millis(ms as i64) } else { None };
    let Some(expires) = expires else { return Err("Invalid time value".into()) };
    let account = match field("razorpay_account_id") {
        Value::Null => String::new(),
        v => js_string(&v),
    };
    Ok(Tokens {
        access: js_string(&field("access_token")),
        refresh: js_string(&field("refresh_token")),
        public: js_string(&field("public_token")),
        account,
        expires_at: pc::js_iso(expires),
    })
}

/// `json.error?.description ?? \`Razorpay answered ${status}\`` of the webhook calls.
fn webhook_error(text: &str, status: u16) -> String {
    let json = json_or_empty(text);
    json.get("error")
        .filter(|e| e.is_object())
        .and_then(|e| e.get("description"))
        .filter(|d| !d.is_null())
        .map(js_string)
        .unwrap_or_else(|| format!("Razorpay answered {status}"))
}

fn bearer(token: &str) -> Result<Vec<(&'static str, String)>, String> {
    let auth = format!("Bearer {token}");
    if !header_ok(&auth) {
        return Err("Header 'Authorization' has invalid value".into());
    }
    Ok(vec![("authorization", auth), ("content-type", "application/json".to_string())])
}

/// `registerRazorpayWebhook`: the new webhook's id, or the message of the Error TS throws.
async fn register_webhook(access: &str, account: &str, url: &str, secret: &str) -> Result<String, String> {
    let headers = bearer(access)?;
    let target = format!("{}/v2/accounts/{}/webhooks", base("RAZORPAY_BASE_URL", "https://api.razorpay.com"), encode_component(account));
    let body = json!({ "url": url, "secret": secret, "events": EVENTS });
    let got = match send("POST", &target, &headers, Some(body.to_string()), WAIT).await {
        Ok(g) => g,
        Err(NetErr::Failed(words)) => return Err(words),
        Err(NetErr::Timeout) => return Err("The operation timed out.".into()),
    };
    let json = json_or_empty(&got.text);
    let id = json.as_object().and_then(|o| o.get("id")).cloned().unwrap_or(Value::Null);
    if !(200..300).contains(&got.status) || !js_truthy(&id) {
        return Err(webhook_error(&got.text, got.status));
    }
    Ok(js_string(&id))
}

/// `updateRazorpayWebhook`: false when Razorpay no longer has it; Err with TS's message.
async fn update_webhook(access: &str, account: &str, webhook: &str, url: &str) -> Result<bool, String> {
    let headers = bearer(access)?;
    let target = format!("{}/v2/accounts/{}/webhooks/{}", base("RAZORPAY_BASE_URL", "https://api.razorpay.com"), encode_component(account), encode_component(webhook));
    let body = json!({ "url": url, "events": EVENTS });
    let got = match send("PATCH", &target, &headers, Some(body.to_string()), WAIT).await {
        Ok(g) => g,
        Err(NetErr::Failed(words)) => return Err(words),
        Err(NetErr::Timeout) => return Err("The operation timed out.".into()),
    };
    if got.status == 404 {
        return Ok(false);
    }
    if !(200..300).contains(&got.status) {
        return Err(webhook_error(&got.text, got.status));
    }
    Ok(true)
}

fn text_of<'a>(cfg: &'a Value, k: &str) -> &'a str {
    cfg.get(k).and_then(Value::as_str).unwrap_or("")
}

/// `payments.razorpayOAuthComplete` once the state is this store's and fresh.
pub(super) async fn complete(ctx: &Ctx<'_>, i: &In, code: &str, mode: &'static str, redirect: &str) -> R<V> {
    let (client_id, client_secret) = oauth_app().ok_or_else(|| bad("Connect Razorpay is not set up here."))?;
    // Before the first request: everything the save needs, tried once with stand-in tokens.
    let reg = pc::registry(ctx).await?;
    let store = ctx.scope.member.store_id.to_string();
    let hook_url = pc::webhook_url(&pc::worker_url()?, "razorpay", &store);
    let webhook_secret = new_webhook_secret()?;
    let saved_before = super::pay_setup::ever_saved(ctx).await?;
    let (masked, current) = pc::settings_for_change(ctx, &reg).await?;
    let fields_for = |t: &Tokens, webhook_id: &str| {
        let mut f = t.fields();
        f.insert("keySecret".into(), json!(""));
        f.insert("webhookSecret".into(), json!(webhook_secret));
        f.insert("webhookId".into(), json!(webhook_id));
        f.insert("oauthMode".into(), json!(mode));
        f
    };
    let stand_in = Tokens {
        access: "pw-plan".into(),
        refresh: "pw-plan".into(),
        public: format!("rzp_{mode}_pwplan"),
        account: "acc_pwplan".into(),
        expires_at: pc::js_iso(chrono::Utc::now()),
    };
    let tried = super::pay_setup::connect_change(masked.clone(), "razorpay", &fields_for(&stand_in, "hook_pwplan"), Some(mode), saved_before, &store, None)
        .and_then(|s| pc::finish_settings(ctx, &reg, &current, s));
    if let Err(Out::Fallback(why)) = tried {
        return Err(Out::Fallback(why));
    }

    // The code exchange: a refusal is an Error in TS (500).
    let now_ms = chrono::Utc::now().timestamp_millis();
    let body = json!({ "client_id": client_id, "client_secret": client_secret, "grant_type": "authorization_code", "redirect_uri": redirect, "code": code, "mode": mode });
    let tokens = token_request(body, now_ms).await.map_err(|_| internal())?;
    let (webhook_id, webhook_error) = match register_webhook(&tokens.access, &tokens.account, &hook_url, &webhook_secret).await {
        Ok(id) => (id, None),
        Err(e) => (String::new(), Some(e)),
    };
    let changed = super::pay_setup::connect_change(masked, "razorpay", &fields_for(&tokens, &webhook_id), Some(mode), saved_before, &store, None)?;
    let next = pc::finish_settings(ctx, &reg, &current, changed).map_err(|e| match e {
        Out::Fallback(_) => internal(),
        other => other,
    })?;
    pc::update_payments(ctx, &next).await?;
    pc::mark_healthy(ctx, "razorpay").await?;
    let out = V::J(match webhook_error {
        Some(e) => json!({ "webhook": "failed", "webhookError": e }),
        None => json!({ "webhook": "registered" }),
    });
    record_change(ctx, "payments.razorpayOAuthComplete", i, &out).await;
    Ok(out)
}

/// `fixRazorpayWebhook` for a Connect account (`accessToken` and `accountId` saved).
pub(super) async fn fix(ctx: &Ctx<'_>, saved: &Value) -> R<Value> {
    let reg = pc::registry(ctx).await?;
    let store = ctx.scope.member.store_id.to_string();
    let url = pc::webhook_url(&pc::worker_url()?, "razorpay", &store);
    let webhook_secret = new_webhook_secret()?;
    let (masked, current) = pc::settings_for_change(ctx, &reg).await?;
    let change = |s: Value, id: &str| {
        let mut s = s;
        let mut p = pc::providers_of(&s);
        let mut r = p.get("razorpay").and_then(Value::as_object).cloned().unwrap_or_default();
        r.insert("webhookSecret".into(), json!(webhook_secret));
        r.insert("webhookId".into(), json!(id));
        p.insert("razorpay".into(), Value::Object(r));
        s["providers"] = Value::Object(p);
        s
    };
    if let Err(Out::Fallback(why)) = pc::finish_settings(ctx, &reg, &current, change(masked.clone(), "hook_pwplan")) {
        return Err(Out::Fallback(why));
    }
    let said_no = |m: String| json!({ "ok": false, "message": format!("Razorpay said no: {m}") });
    let switched_on = json!({ "ok": true, "message": "Payment updates are switched back on." });
    let (access, account, webhook) = (text_of(saved, "accessToken"), text_of(saved, "accountId"), text_of(saved, "webhookId"));
    if !webhook.is_empty() {
        match update_webhook(access, account, webhook, &url).await {
            Ok(true) => return Ok(switched_on),
            Ok(false) => {}
            Err(m) => return Ok(said_no(m)),
        }
    }
    let id = match register_webhook(access, account, &url, &webhook_secret).await {
        Ok(id) => id,
        Err(m) => return Ok(said_no(m)),
    };
    let next = match pc::finish_settings(ctx, &reg, &current, change(masked, &id)) {
        Ok(n) => n,
        Err(Out::Err(e)) => return Ok(said_no(e.message.clone())),
        Err(_) => return Err(internal()),
    };
    pc::update_payments(ctx, &next).await?;
    Ok(switched_on)
}

/// `tokenRefreshDue(expiresAt, now)`; a date `Date.parse` might read differently hands back.
fn refresh_due(expires: &str, now_ms: i64) -> R<bool> {
    if expires.is_empty() {
        return Ok(true);
    }
    let at = chrono::DateTime::parse_from_rfc3339(expires).map_err(|_| hand_back("accessExpiresAt is not an ISO time"))?;
    Ok(at.timestamp_millis() - now_ms < REFRESH_BEFORE_MS)
}

/// `refreshPaymentCredentials` (payments.setup): when Razorpay is installed and its Connect
/// access token has under a week left, renew it and save the settings re-encrypted
/// (`encryptPaymentSettings`). Once the renewal is certain to be asked for, setup's page is built
/// once from the stored settings before the request, so the page after it cannot hand back.
/// Refusals are dropped, as TS drops them; tokens that are not ASCII are not saved. True when
/// new tokens were saved.
pub(super) async fn refresh_tokens(ctx: &Ctx<'_>, reg: &[&Value]) -> R<bool> {
    if !pc::in_registry(reg, "razorpay") {
        return Ok(false);
    }
    let settings = pc::load_settings(ctx).await?;
    let decrypted = pc::decrypted_providers(ctx, &settings)?;
    let Some(saved) = decrypted.get("razorpay").cloned() else { return Ok(false) };
    let (access, refresh) = (text_of(&saved, "accessToken"), text_of(&saved, "refreshToken"));
    if access.is_empty() || refresh.is_empty() {
        return Ok(false);
    }
    let now_ms = chrono::Utc::now().timestamp_millis();
    if !refresh_due(text_of(&saved, "accessExpiresAt"), now_ms)? {
        return Ok(false);
    }
    let Some((client_id, client_secret)) = oauth_app() else { return Ok(false) };
    let Some(secret) = ctx.keys.current.clone() else { return Err(hand_back("no SETTINGS_SECRET")) };
    if decrypted.values().any(|c| !c.as_object().is_some_and(|o| o.values().all(Value::is_string))) {
        return Err(hand_back("payment provider config with a non-text value"));
    }
    Plan { settings, decrypted, saved, client_id, client_secret, secret, now_ms }.run(ctx, reg).await
}

struct Plan {
    settings: Value,
    decrypted: Map<String, Value>,
    saved: Value,
    client_id: String,
    client_secret: String,
    secret: String,
    now_ms: i64,
}

impl Plan {
    async fn run(self, ctx: &Ctx<'_>, reg: &[&Value]) -> R<bool> {
        // Setup's page, built once before the request: anything in it that could hand back does so now.
        super::pay_view::view(ctx, reg, &self.settings).await?;
        let body = json!({ "client_id": self.client_id, "client_secret": self.client_secret, "grant_type": "refresh_token", "refresh_token": text_of(&self.saved, "refreshToken") });
        let tokens = match token_request(body, self.now_ms).await {
            Ok(t) if t.ascii() => t,
            _ => return Ok(false),
        };
        let mut providers = self.decrypted;
        let mut cfg = self.saved.as_object().cloned().unwrap_or_default();
        cfg.extend(tokens.fields());
        providers.insert("razorpay".into(), Value::Object(cfg));
        for (id, cfg) in providers.iter_mut() {
            let Some(m) = cfg.as_object_mut() else { continue };
            for (k, v) in m.iter_mut() {
                let s = v.as_str().unwrap_or("").to_string();
                let encrypted = s.starts_with("v1.") || s.starts_with("v2.");
                if !encrypted && !s.is_empty() && super::settings_reads::is_secret(reg, id, k) {
                    *v = Value::String(crate::crypto::encrypt_secret(&s, &self.secret));
                }
            }
        }
        let mut next = self.settings;
        next["providers"] = Value::Object(providers);
        pc::update_payments(ctx, &next).await?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn token_errors_like_ts() {
        assert_eq!(super::describe_error(&json!({"error": "invalid_grant", "error_description": "Code expired"}), 400), "Code expired");
        assert_eq!(super::describe_error(&json!({"error": "invalid_grant"}), 400), "invalid_grant");
        assert_eq!(super::describe_error(&json!({"error": {"description": "Bad code"}}), 400), "Bad code");
        assert_eq!(super::describe_error(&json!({}), 502), "Razorpay answered 502");
        assert_eq!(super::encode_component("acc_1/2 x"), "acc_1%2F2%20x");
        assert_eq!(super::webhook_error("{\"error\":{\"description\":\"No\"}}", 400), "No");
        assert_eq!(super::webhook_error("", 500), "Razorpay answered 500");
    }
}
