//! WhatsApp round 3 (26 Dec, unswept): `platformApps.completeWhatsapp`, Embedded Signup's finish.
//! TS: api routers/platform-apps.ts (`completeWhatsapp`), core platform-apps/whatsapp-signup.ts
//! (`completeWhatsappSignup`, `WhatsappSignupSchema`, now reading `graph()` =
//! `testBaseUrl('META_GRAPH_BASE_URL')` + `/v26.0` per call, and `newWhatsappPin` with the
//! test-only `WHATSAPP_TEST_PIN`), platform-apps/accounts.ts (`linkPlatformAccount`,
//! `loadPlatformAccount`), api services/provider-settings.ts (`prepareProviderSettings`, through
//! kit_batch15 `prepare_providers`).
//!
//! Money-style safety: the 30-second code can be exchanged once, so every hand-back is decided
//! BEFORE the first Meta call (input, the app's env, SETTINGS_SECRET, a kept PIN that opens, a
//! WhatsApp Business app number, and a dry run of `prepareProviderSettings` with stand-in values
//! that would only hand back on stored data it cannot read). After the first call, `seal` turns
//! any later hand-back into a 500 (the transaction rolls back, as TS's does when a later step
//! throws), so TS never exchanges the same code again.
//!
//! Hands back: a WhatsApp Business app number (`businessApp: true`: coexistence detail and the
//! app's contact/history sync are not ported), a kept PIN that the current key does not open, no
//! SETTINGS_SECRET, input the schema refuses (TS gives the Zod error).
//!
//! Known gaps (after Meta, so answered, not handed back): a Meta error message cut at 300 UTF-16
//! units inside a surrogate pair keeps the whole character here (JS keeps half); a phone number id
//! from `/phone_numbers` that is not a string is a 500 here (JS would coerce it).
use super::*;
use crate::procs::kit_writes_money16::seal;
use hmac::{Hmac, Mac};
use sha2::Sha256;

const SIGNUP_TIMEOUT: Duration = Duration::from_millis(30_000);
const NOT_SET_UP: &str = "WhatsApp Embedded Signup is not set up on this deployment.";
const UNREACHABLE: &str = "Could not reach Meta. Try connecting again.";
const REFUSED: &str = "Meta refused the request.";

fn internal() -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

fn signup_err(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg.into()))
}

/// `graph()` in whatsapp-signup.ts: the same base as `graphApi()`.
fn graph() -> String {
    wa_graph()
}

/// JS `s.slice(0, n)` in UTF-16 units (a cut inside a surrogate pair keeps the whole character).
fn slice16(s: &str, n: usize) -> String {
    let mut out = String::new();
    let mut used = 0;
    for c in s.chars() {
        if used >= n {
            break;
        }
        used += c.len_utf16();
        out.push(c);
    }
    out
}

fn is_id(s: &str) -> bool {
    (5..=25).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
}

struct SignupIn {
    code: String,
    waba: String,
    phone: String,
    business_app: bool,
}

/// `WhatsappSignupSchema` (unknown keys dropped).
fn signup_input(i: &In) -> R<SignupIn> {
    i.object(false)?;
    let raw = i.raw();
    let code = match raw.get("code") {
        Some(Value::String(s)) if (10..=1000).contains(&utf16_len(js_trim(s))) => js_trim(s).to_string(),
        _ => return Err(bad("code")),
    };
    let waba = match raw.get("wabaId") {
        Some(Value::String(s)) if is_id(js_trim(s)) => js_trim(s).to_string(),
        _ => return Err(bad("wabaId")),
    };
    let phone = match raw.get("phoneNumberId") {
        None => String::new(),
        Some(Value::String(s)) if is_id(js_trim(s)) => js_trim(s).to_string(),
        Some(Value::String(s)) if s.is_empty() => String::new(),
        _ => return Err(bad("phoneNumberId")),
    };
    let business_app = match raw.get("businessApp") {
        None => false,
        Some(Value::Bool(b)) => *b,
        _ => return Err(bad("businessApp")),
    };
    Ok(SignupIn { code, waba, phone, business_app })
}

fn env_trim(k: &str) -> Option<String> {
    std::env::var(k).ok().map(|v| js_trim(&v).to_string()).filter(|v| !v.is_empty())
}

/// `newWhatsappPin()`: `WHATSAPP_TEST_PIN` (six digits, not in production), else random.
fn new_pin() -> String {
    if let Ok(fixed) = std::env::var("WHATSAPP_TEST_PIN") {
        let production = std::env::var("NODE_ENV").is_ok_and(|e| e == "production");
        if !production && fixed.len() == 6 && fixed.bytes().all(|b| b.is_ascii_digit()) {
            return fixed;
        }
    }
    use aes_gcm::aead::rand_core::RngCore;
    format!("{:06}", aes_gcm::aead::OsRng.next_u64() % 1_000_000)
}

fn proof(token: &str, app_secret: &str) -> String {
    let mut m = Hmac::<Sha256>::new_from_slice(app_secret.as_bytes()).expect("hmac key");
    m.update(token.as_bytes());
    m.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect()
}

enum Got {
    /// Status and the body as `res.json().catch(() => ({}))` reads it (JSON `null` stays null).
    Body(u16, Value),
    /// fetch threw (or the 30 s abort fired).
    Threw,
}

async fn meta(method: &str, url: &str, form: Option<String>) -> Got {
    let mut hs: Vec<(&str, String)> = vec![("accept", "*/*".to_string())];
    if form.is_some() {
        hs.push(("content-type", "application/x-www-form-urlencoded".to_string()));
    }
    match super::super::pay_net::send(method, url, &hs, form, SIGNUP_TIMEOUT).await {
        Err(_) => Got::Threw,
        Ok(g) => Got::Body(g.status, serde_json::from_str::<Value>(&g.text).unwrap_or_else(|_| Value::Object(Map::new()))),
    }
}

/// `call(fetchImpl, url, init)`: Ok(body) on 2xx; Err(Ok(message)) for `WhatsappSignupError`;
/// Err(Err(())) when TS would throw a TypeError (a `null` body, a non-string `error.message`).
async fn signup_call(method: &str, url: &str, form: Option<String>) -> Result<Value, Result<String, ()>> {
    match meta(method, url, form).await {
        Got::Threw => Err(Ok(UNREACHABLE.into())),
        Got::Body(status, body) if (200..300).contains(&status) => Ok(body),
        Got::Body(_, body) => {
            if body.is_null() {
                return Err(Err(()));
            }
            match body.get("error").filter(|e| !e.is_null()).and_then(|e| e.get("message")) {
                None | Some(Value::Null) => Err(Ok(REFUSED.into())),
                Some(Value::String(m)) => Err(Ok(slice16(m, 300))),
                Some(_) => Err(Err(())),
            }
        }
    }
}

/// The call's answer after Meta was asked: a TypeError is a 500, a signup error a 400.
fn after_meta(r: Result<Value, Result<String, ()>>) -> R<Value> {
    match r {
        Ok(v) => Ok(v),
        Err(Ok(m)) => Err(signup_err(m)),
        Err(Err(())) => Err(internal()),
    }
}

/// The settings `completeWhatsapp` saves: WhatsApp on, its channel set from the signup.
fn next_settings(current: &Value, phone: &str, token: &str, waba: &str) -> Value {
    let mut next = current.clone();
    let mut enabled: Vec<Value> = Vec::new();
    for v in current.get("enabled").and_then(Value::as_array).cloned().unwrap_or_default().into_iter().chain([json!("whatsapp")]) {
        if !enabled.contains(&v) {
            enabled.push(v);
        }
    }
    let mut wa = current.get("providers").and_then(|p| p.get("whatsapp")).and_then(Value::as_object).cloned().unwrap_or_default();
    let lang = wa.get("templateLanguage").and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or("en").to_string();
    wa.insert("phoneNumberId".into(), json!(phone));
    wa.insert("accessToken".into(), json!(token));
    wa.insert("businessAccountId".into(), json!(waba));
    wa.insert("templateLanguage".into(), json!(lang));
    wa.insert("useTextMessages".into(), json!("false"));
    next["enabled"] = Value::Array(enabled);
    if !next.get("providers").is_some_and(Value::is_object) {
        next["providers"] = json!({});
    }
    next["providers"]["whatsapp"] = Value::Object(wa);
    next
}

/// JS `new Date().toISOString()`.
fn iso_now() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// `encodeURIComponent` for an id.
fn uri_component(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

/// A JSON value as JS prints it in a template string (`${code}`).
fn js_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 1e21 => format!("{}", f as i64),
            _ => n.to_string(),
        },
        other => other.to_string(),
    }
}

/// `requestSmbAppData`: one `smb_app_data` ask; Meta's `request_id`, or Meta's words.
async fn smb_ask(app_secret: &str, token: &str, phone: &str, sync_type: &str) -> Result<String, String> {
    let url = format!("{}/{}/smb_app_data?appsecret_proof={}", graph(), uri_component(phone), proof(token, app_secret));
    let hs: Vec<(&str, String)> = vec![("accept", "*/*".to_string()), ("authorization", format!("Bearer {token}")), ("content-type", "application/json".to_string())];
    let body = json!({ "messaging_product": "whatsapp", "sync_type": sync_type }).to_string();
    let got = match super::super::pay_net::send("POST", &url, &hs, Some(body), std::time::Duration::from_millis(30_000)).await {
        Ok(g) => g,
        Err(_) => return Err("Could not reach Meta.".into()),
    };
    let v: Value = serde_json::from_str(&got.text).unwrap_or_else(|_| json!({}));
    let err = v.get("error");
    if !(200..300).contains(&got.status) {
        let code = err.and_then(|e| e.get("code")).filter(|c| truthy(Some(c))).map(|c| format!(" ({})", js_text(c))).unwrap_or_default();
        // A message that is not text makes TS throw a TypeError; its exact words are not rebuilt.
        let msg = match err.and_then(|e| e.get("message")) {
            Some(Value::String(m)) => slice16(m, 200),
            _ => REFUSED.to_string(),
        };
        return Err(format!("{msg}{code}"));
    }
    Ok(match v.get("request_id") {
        Some(Value::String(r)) => slice16(r, 100),
        _ => String::new(),
    })
}

/// `runWhatsappAppSync`: one round of the owed asks (contacts, then history), stopping at the
/// first failure; the detail keys to merge. Never fails.
async fn app_sync(app_secret: &str, token: &str, phone: &str, detail: &Map<String, Value>, at: &str) -> Vec<(String, String)> {
    let get = |k: &str| detail.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let attempts = get("appSyncAttempts").parse::<f64>().unwrap_or(0.0) as i64 + 1;
    let mut patch: Vec<(String, String)> = vec![("appSyncAttempts".into(), attempts.to_string()), ("appSyncAt".into(), at.to_string())];
    let owed = |k: &str| matches!(get(k).as_str(), "pending" | "failed");
    let mut failed = false;
    for (sync_type, key, id_key) in [("smb_app_state_sync", "contactsSync", "contactsRequestId"), ("history", "historySync", "historyRequestId")] {
        if !owed(key) {
            continue;
        }
        match smb_ask(app_secret, token, phone, sync_type).await {
            Ok(id) => {
                patch.push((key.into(), "requested".into()));
                if !id.is_empty() {
                    patch.push((id_key.into(), id));
                }
            }
            Err(m) => {
                patch.push((key.into(), if attempts >= 6 { "gave_up" } else { "failed" }.into()));
                patch.push(("appSyncError".into(), slice16(&m, 200)));
                failed = true;
                break;
            }
        }
    }
    if !failed {
        patch.push(("appSyncError".into(), String::new()));
    }
    patch
}

/// `platformApps.completeWhatsapp`.
pub(super) async fn complete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = signup_input(&i)?;
    let (Some(app_id), Some(app_secret), Some(_config)) = (env_trim("META_APP_ID"), env_trim("META_APP_SECRET"), env_trim("META_WHATSAPP_CONFIG_ID")) else {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, NOT_SET_UP)));
    };
    let Some(secret) = ctx.keys.current.clone() else { return Err(back("completeWhatsapp: no SETTINGS_SECRET")) };
    let sid = ctx.scope.member.store_id;
    // Same number again: keep its PIN, so re-registering does not lock it.
    let existing: Option<Value> = query_opt_c(ctx, r#"select "detail" from "platform_account" where ("platform_account"."store_id" = $1 and "platform_account"."platform" = 'whatsapp')"#, &[&sid])
        .await?
        .map(|r| r.get(0));
    let kept = match existing.as_ref() {
        Some(d) if !input.phone.is_empty() && d.get("phoneNumberId").and_then(Value::as_str) == Some(input.phone.as_str()) && truthy(d.get("pin")) => {
            let Some(blob) = d.get("pin").and_then(Value::as_str) else { return Err(back("completeWhatsapp: a kept PIN that is not text")) };
            let ring = crate::crypto::Keyring { current: Some(secret.clone()), previous: vec![] };
            match crate::crypto::decrypt_secret(blob, &ring) {
                Ok(Some(p)) => Some(p),
                _ => return Err(back("completeWhatsapp: the kept PIN does not open with the current key (TS throws)")),
            }
        }
        _ => None,
    };
    let pin = kept.unwrap_or_else(new_pin);

    // The settings this will save, tried now with stand-in values: anything that would hand back
    // must do so before Meta is asked.
    let srow = query_opt_c(ctx, r#"select "notifications", "apps" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let blob: Option<Value> = srow.as_ref().and_then(|r| r.get(0));
    let apps: Option<Value> = srow.as_ref().and_then(|r| r.get(1));
    let current = super::super::settings_reads::parse_notifications(blob.as_ref()).to_value();
    let reg = super::super::settings_reads::registry("notifications", &super::super::dashboard::apps_installed(apps.as_ref()));
    match super::super::kit_batch15::prepare_providers(ctx, next_settings(&current, "100000", "stand-in-token-0000", &input.waba), &current, &reg, "notification channel") {
        Err(Out::Fallback(why)) => return Err(Out::Fallback(why)),
        _ => {}
    }

    // ---- Meta (outside from here: nothing hands back) ----
    let outside = true;
    let api = graph();
    // 1. The 30-second code → the business token.
    let url = format!("{api}/oauth/access_token?{}", super::super::meta_graph::form(&[("client_id", &app_id), ("client_secret", &app_secret), ("code", &input.code)]));
    let body = after_meta(signup_call("GET", &url, None).await)?;
    if body.is_null() {
        return Err(internal());
    }
    let token = match body.get("access_token") {
        Some(Value::String(t)) if !t.is_empty() => t.clone(),
        None | Some(Value::Null) | Some(Value::Bool(false)) | Some(Value::String(_)) => return Err(signup_err("Meta did not return access. Try connecting again.")),
        Some(Value::Number(n)) if n.as_f64() == Some(0.0) => return Err(signup_err("Meta did not return access. Try connecting again.")),
        Some(_) => return Err(internal()),
    };
    let pf = proof(&token, &app_secret);
    // 2. Our app hears this account's webhooks.
    let form = super::super::meta_graph::form(&[("access_token", &token), ("appsecret_proof", &pf)]);
    after_meta(signup_call("POST", &format!("{api}/{}/subscribed_apps", input.waba), Some(form)).await)?;
    // The session event named no number: read the account's.
    let mut phone = input.phone.clone();
    if phone.is_empty() {
        let q = super::super::meta_graph::form(&[("fields", "id"), ("access_token", &token), ("appsecret_proof", &pf)]);
        let numbers = after_meta(signup_call("GET", &format!("{api}/{}/phone_numbers?{q}", input.waba), None).await)?;
        if numbers.is_null() {
            return Err(internal());
        }
        let found = match numbers.get("data") {
            None | Some(Value::Null) => None,
            Some(Value::Array(list)) => {
                let mut hit = None;
                for n in list {
                    if n.is_null() {
                        return Err(internal());
                    }
                    if truthy(n.get("id")) {
                        hit = Some(n.get("id").cloned().unwrap_or(Value::Null));
                        break;
                    }
                }
                hit
            }
            Some(_) => return Err(internal()),
        };
        phone = match found {
            None => String::new(),
            Some(Value::String(s)) => s,
            Some(_) => return Err(internal()),
        };
        if !is_id(&phone) {
            return Err(signup_err("Meta did not say which number was connected. Try again."));
        }
    }
    // 3. The number joins the Cloud API; a refusal is kept on the account, not thrown.
    let form = super::super::meta_graph::form(&[("access_token", &token), ("appsecret_proof", &pf), ("messaging_product", "whatsapp"), ("pin", &pin)]);
    // A WhatsApp Business app number is already registered: Meta says to skip this (no PIN).
    let (registered, register_error) = if input.business_app {
        (true, None)
    } else {
        match signup_call("POST", &format!("{api}/{phone}/register"), Some(form)).await {
            Ok(_) => (true, None),
            Err(Ok(m)) => (false, Some(m)),
            // A TypeError is an Error too: its message is what TS keeps.
            Err(Err(())) => return Err(internal()),
        }
    };
    // 4. What the merchant recognises the number by; any failure reads as nothing known.
    let fields = if input.business_app { "display_phone_number,verified_name,quality_rating,is_on_biz_app,platform_type" } else { "display_phone_number,verified_name,quality_rating" };
    let q = super::super::meta_graph::form(&[("fields", fields), ("access_token", &token), ("appsecret_proof", &pf)]);
    let shown = match signup_call("GET", &format!("{api}/{phone}?{q}"), None).await {
        Ok(v) if v.is_null() => return Err(internal()),
        Ok(v) => v,
        Err(_) => json!({}),
    };
    let field = |k: &str| shown.get(k).filter(|v| !v.is_null()).cloned();
    let on_biz_app = shown.get("is_on_biz_app").and_then(Value::as_bool);

    // ---- save (sealed) ----
    let next = seal(
        super::super::kit_batch15::prepare_providers(ctx, next_settings(&current, &phone, &token, &input.waba), &current, &reg, "notification channel"),
        outside,
    )?;
    seal(super::super::exec_c(ctx, r#"update "store" set "notifications" = $1 where "store"."id" = $2"#, &[&next, &sid]).await, outside)?;
    let mut detail = Map::new();
    detail.insert("phoneNumberId".into(), json!(phone));
    detail.insert("displayPhone".into(), field("display_phone_number").unwrap_or(json!("")));
    detail.insert("verifiedName".into(), field("verified_name").unwrap_or(json!("")));
    detail.insert("quality".into(), field("quality_rating").unwrap_or(json!("")));
    detail.insert("registered".into(), json!(if registered { "yes" } else { "no" }));
    if let Some(e) = register_error.filter(|e| !e.is_empty()) {
        detail.insert("registerError".into(), json!(slice16(&e, 200)));
    }
    if !pin.is_empty() && !input.business_app {
        detail.insert("pin".into(), json!(crate::crypto::encrypt_secret(&pin, &secret)));
    }
    if input.business_app {
        // `coexistenceDetail()`: the 24-hour window for the contacts and history asks starts now.
        detail.insert("coexistence".into(), json!("yes"));
        detail.insert("appSyncSince".into(), json!(iso_now()));
        detail.insert("contactsSync".into(), json!("pending"));
        detail.insert("historySync".into(), json!("pending"));
        detail.insert("appSyncAttempts".into(), json!("0"));
    }
    if let Some(b) = on_biz_app {
        detail.insert("onBizApp".into(), json!(if b { "yes" } else { "no" }));
    }
    let detail = Value::Object(detail);
    let now = chrono::DateTime::from_timestamp_millis(chrono::Utc::now().timestamp_millis()).unwrap_or_else(chrono::Utc::now);
    seal(
        super::super::exec_c(
            ctx,
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                r#"insert into "platform_account" ("id", "store_id", "platform", "external_id", "status", "detail", "updated_at", "created_at") values ({id}, $1, 'whatsapp', $2, 'active', $3, $4, $4) on conflict ("store_id", "platform") do update set "external_id" = $2, "status" = 'active', "detail" = $3, "updated_at" = $4"#,
                id = super::super::writes::NEW_ID_SQL
            ),
            &[&sid, &input.waba, &detail, &now],
        )
        .await,
        outside,
    )?;
    // A WhatsApp Business app number: ask Meta for the app's contacts, then its chat history, now
    // (`syncWhatsappAppData`; the worker's sweep retries a failed ask inside the window).
    if input.business_app {
        let mut d = match detail {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        let at = iso_now();
        let patch = app_sync(&app_secret, &token, &phone, &d, &at).await;
        for (k, v) in patch {
            d.insert(k, json!(v));
        }
        let when = chrono::DateTime::parse_from_rfc3339(&at).map(|t| t.with_timezone(&chrono::Utc)).unwrap_or_else(|_| chrono::Utc::now());
        seal(
            super::super::exec_c(
                ctx,
                r#"update "platform_account" set "detail" = $1, "updated_at" = $2 where ("platform_account"."store_id" = $3 and "platform_account"."platform" = 'whatsapp')"#,
                &[&Value::Object(d), &when, &sid],
            )
            .await,
            outside,
        )?;
    }
    let out = seal(super::super::leftovers4::account_view(ctx).await, outside)?;
    record_change(ctx, "platformApps.completeWhatsapp", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers_like_js() {
        assert_eq!(slice16("abc", 2), "ab");
        assert!(is_id("12345") && !is_id("1234") && !is_id("１２３４５"));
        assert_eq!(proof("t", "s").len(), 64);
        let n = next_settings(&json!({ "enabled": ["email", "email"], "providers": { "whatsapp": { "templateLanguage": "" } } }), "11111", "tok", "22222");
        assert_eq!(n["enabled"], json!(["email", "whatsapp"]));
        assert_eq!(n["providers"]["whatsapp"]["templateLanguage"], "en");
    }
}
