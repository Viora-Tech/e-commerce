//! The Umami app (`umami.settings.*`; packages/plugin-umami/src/{settings,client}.ts and
//! packages/api/src/services/umami.service.ts): the settings form with its view and the
//! connection test. Umami sits at the merchant's address: calls go through `outside::fetch_json`
//! (safe fetch unless the origin is in `UMAMI_TRUSTED_ORIGINS`). `createWebsite` (needs the
//! storefront origin) and `report` stay on TS.
use super::outside::{self, Code};
use super::zparse::parse_or;
use super::{exec_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Value};

const ID: &str = "umami";
const CLOUD_HOSTS: [&str; 3] = ["umami.is", "cloud.umami.is", "api.umami.is"];
const CLOUD_API: &str = "https://api.umami.is/v1";
pub(super) const MAX_BYTES: u64 = 2_000_000;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad_request(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

pub(super) fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// `WEBSITE_ID` (a UUID, any case).
fn is_website_id(v: &str) -> bool {
    let b = v.as_bytes();
    b.len() == 36 && b.iter().enumerate().all(|(n, c)| if matches!(n, 8 | 13 | 18 | 23) { *c == b'-' } else { c.is_ascii_hexdigit() })
}

/// `normaliseUmamiUrl`: Ok(None) where TS answers null; non-ASCII text hands back (IDNA).
pub(super) fn normalise(input: &str) -> R<Option<String>> {
    let value = super::mo_values::js_trim(input);
    if value.is_empty() {
        return Ok(None);
    }
    if !value.is_ascii() {
        return Err(hand_back("umami address with non-ASCII text"));
    }
    let has_scheme = regex::Regex::new(r"(?i)^[a-z][a-z0-9+.-]*:").expect("scheme re").is_match(value);
    let text = if has_scheme { value.to_string() } else { format!("https://{value}") };
    let Ok(url) = url::Url::parse(&text) else { return Ok(None) };
    if url.scheme() != "https" && url.scheme() != "http" {
        return Ok(None);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Ok(None);
    }
    if CLOUD_HOSTS.contains(&url.host_str().unwrap_or("")) {
        return Ok(Some("https://cloud.umami.is".into()));
    }
    let re = regex::Regex::new(r"/(script\.js|websites(/.*)?|dashboard(/.*)?|login|settings(/.*)?)$").expect("path re");
    let path = re.replace(url.path(), "").to_string();
    Ok(Some(format!("{}{}", url.origin().ascii_serialization(), path.trim_end_matches('/'))))
}

pub(super) fn is_cloud(u: &str) -> bool {
    url::Url::parse(u).ok().is_some_and(|x| CLOUD_HOSTS.contains(&x.host_str().unwrap_or("")))
}

/// `umamiSettingsView`.
pub(super) fn view(st: &Value) -> R<Value> {
    let tracking = normalise(s(st, "url"))?.is_some() && is_website_id(s(st, "websiteId"));
    let has_key = !s(st, "apiKey").is_empty();
    Ok(json!({
        "url": s(st, "url"),
        "websiteId": s(st, "websiteId"),
        "hasApiKey": has_key,
        "waitForConsent": st.get("waitForConsent").cloned().unwrap_or(Value::Bool(true)),
        "cloud": !s(st, "url").is_empty() && is_cloud(s(st, "url")),
        "tracking": tracking,
        "reporting": tracking && has_key,
    }))
}

pub(super) fn parse_settings(raw: &Value) -> R<Value> {
    let raw = if raw.is_null() { json!({}) } else { raw.clone() };
    parse_or(zprog!("umami_settings"), &raw, &json!({})).map_err(hand_back)
}

/// `requireInstalled` + `loadRow`.
async fn settings(ctx: &Ctx<'_>) -> R<Value> {
    let (installed, raw) = super::kit_batch4::app_entry(ctx, ID).await?;
    if !installed {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Install the Umami app first")));
    }
    parse_settings(&raw)
}

/// `umami.settings.get`.
pub async fn settings_get(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::J(view(&settings(ctx).await?)?))
}

/// `umami.settings.save` (`saveUmamiSettings`).
pub async fn settings_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let patch = super::kit_writes_a::parse_in(zprog!("in_umami_save"), &i)?;
    let mut next = settings(ctx).await?;
    if let Some(v) = patch.get("url").and_then(Value::as_str) {
        next["url"] = if v.is_empty() {
            json!("")
        } else {
            json!(normalise(v)?.ok_or_else(|| bad_request("That does not look like a web address."))?)
        };
    }
    if let Some(v) = patch.get("websiteId").and_then(Value::as_str) {
        if !v.is_empty() && !is_website_id(v) {
            return Err(bad_request("A website id looks like 4f1e2a7c-9b3d-4c5e-8f60-1a2b3c4d5e6f. Copy it from Umami."));
        }
        next["websiteId"] = json!(v.to_ascii_lowercase());
    }
    if let Some(v) = patch.get("apiKey").and_then(Value::as_str) {
        next["apiKey"] = if v.is_empty() {
            json!("")
        } else {
            let Some(secret) = ctx.keys.current.as_deref() else { return Err(hand_back("no SETTINGS_SECRET")) };
            json!(crate::crypto::encrypt_secret(v, secret))
        };
    }
    if let Some(v) = patch.get("waitForConsent").and_then(Value::as_bool) {
        next["waitForConsent"] = json!(v);
    }
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    super::kit_writes_apps1::put_app(ctx, apps, ID, next.clone()).await?;
    let out = V::J(view(&next)?);
    super::writes::record_change(ctx, "umami.settings.save", &i, &out).await;
    Ok(out)
}

pub(super) fn failure(code: Code) -> String {
    match code {
        Code::Unauthorized => "Umami did not accept the API key. Create a new one in Umami and paste it again.",
        Code::NotFound => "Umami has no website with that id. Check the website id, or create one here.",
        Code::BadRequest => "Umami could not answer that question. It may be an older version of Umami.",
        Code::Unreachable => "Could not reach Umami at that address. Check the address and that Umami is running.",
        Code::BadResponse => "Umami sent an answer we could not read. Check the address points at Umami.",
    }
    .to_string()
}

/// `clientFor`: the API base and the decrypted key, or the form's BAD_REQUEST.
pub(super) fn client_for(ctx: &Ctx<'_>, st: &Value) -> R<(String, String)> {
    let Some(url) = normalise(s(st, "url"))? else { return Err(bad_request("Add your Umami address first.")) };
    if s(st, "apiKey").is_empty() {
        return Err(bad_request("Add an Umami API key first."));
    }
    let Some(cur) = ctx.keys.current.clone() else { return Err(hand_back("no SETTINGS_SECRET")) };
    let ring = crate::crypto::Keyring { current: Some(cur), previous: vec![] };
    let key = match crate::crypto::decrypt_secret(s(st, "apiKey"), &ring) {
        Ok(Some(k)) => k,
        Ok(None) => return Err(bad_request("The saved API key can no longer be read. Paste it again.")),
        Err(w) => return Err(hand_back(w)),
    };
    let base = if is_cloud(&url) { CLOUD_API.to_string() } else { format!("{}/api", url.trim_end_matches('/')) };
    Ok((base, key))
}

/// `String(v ?? '')` for what a website answer may hold; anything subtler hands back.
fn js_string(v: Option<&Value>) -> R<String> {
    Ok(match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(t)) => t.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) if n.is_i64() || n.is_u64() => n.to_string(),
        _ => return Err(hand_back("umami website field that is not text")),
    })
}

/// `clip` (trim, first 200 UTF-16 units, empty → null).
fn clip(text: &str) -> Option<String> {
    let t = super::mo_values::js_trim(text);
    let units: Vec<u16> = t.encode_utf16().take(200).collect();
    let out = String::from_utf16_lossy(&units);
    (!out.is_empty()).then_some(out)
}

/// `umami.settings.test` (`testUmami`): reads the website with the saved key, notes the activity.
pub async fn settings_test(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let st = settings(ctx).await?;
    if !is_website_id(s(&st, "websiteId")) {
        return Err(bad_request("Add the Umami website id first."));
    }
    let (base, key) = client_for(ctx, &st)?;
    // The id is a checked UUID: `encodeURIComponent` leaves it as it is.
    let href = format!("{base}/websites/{}", s(&st, "websiteId"));
    let headers = [("accept", "application/json".to_string()), ("authorization", format!("Bearer {key}"))];
    let raw = outside::fetch_json(&href, &headers, "UMAMI_TRUSTED_ORIGINS", 15_000, MAX_BYTES).await.map_err(|c| bad_request(failure(c)))?;
    if !raw.get("id").is_some_and(Value::is_string) {
        return Err(bad_request(failure(Code::BadResponse)));
    }
    let name = js_string(raw.get("name"))?;
    let domain = js_string(raw.get("domain"))?;
    let text = clip(&format!("Connected to {name}"));
    exec_c(
        ctx,
        &format!( // rust-api-ok: fixed SQL fragment (NEW_ID_SQL); values are $n
            r#"insert into "app_installation" ("id", "store_id", "plugin_id", "last_activity", "last_activity_at")
               values ({}, $1, $2, $3, date_trunc('milliseconds', clock_timestamp()))
               on conflict ("store_id", "plugin_id") do update set "last_activity" = excluded."last_activity",
                 "last_activity_at" = excluded."last_activity_at", "last_error" = null, "last_error_at" = null"#,
            super::writes::NEW_ID_SQL
        ),
        &[&ctx.scope.member.store_id, &ID, &text],
    )
    .await?;
    Ok(V::J(json!({ "name": name, "domain": domain })))
}

/// The client's `send` for a POST with a JSON body: statuses mapped as in TS, then the capped
/// body parsed.
async fn post_json(base: &str, key: &str, path: &str, body: &Value) -> Result<Value, Code> {
    let href = format!("{base}{path}");
    let headers = [
        ("accept", "application/json".to_string()),
        ("authorization", format!("Bearer {key}")),
        ("content-type", "application/json".to_string()),
    ];
    let text = body.to_string();
    let f = outside::merchant_send("POST", &href, Some(&text), &headers, "UMAMI_TRUSTED_ORIGINS", 15_000).await.map_err(|_| Code::Unreachable)?;
    match f.status {
        401 | 403 => return Err(Code::Unauthorized),
        404 => return Err(Code::NotFound),
        400 => return Err(Code::BadRequest),
        200..=299 => {}
        n if n >= 500 => return Err(Code::Unreachable),
        _ => return Err(Code::BadResponse),
    }
    let bytes = outside::read_capped(f, MAX_BYTES).await.ok_or(Code::BadResponse)?;
    outside::json_of(&bytes).ok_or(Code::BadResponse)
}

/// `umami.settings.createWebsite` (`createUmamiWebsite`): a website named after the store (else
/// the storefront's host name) for the storefront's host, its id saved lower-cased.
pub async fn settings_create_website(ctx: &Ctx<'_>, i: In) -> R<V> {
    let st = settings(ctx).await?;
    let row = super::query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let name: String = row.and_then(|r| r.get::<_, Option<String>>(0)).unwrap_or_default();
    let origin = super::drafts::storefront_origin(ctx).await?;
    let host = url::Url::parse(&origin).ok().and_then(|u| u.host_str().map(str::to_string)).ok_or_else(|| hand_back("storefront origin has no host"))?;
    let (base, key) = client_for(ctx, &st)?;
    let body = json!({ "name": if name.is_empty() { host.clone() } else { name }, "domain": host });
    let raw = post_json(&base, &key, "/websites", &body).await.map_err(|c| bad_request(failure(c)))?;
    let Some(id) = raw.get("id").and_then(Value::as_str) else { return Err(bad_request(failure(Code::BadResponse))) };
    if !id.is_ascii() {
        return Err(hand_back("umami website id with non-ASCII text (toLowerCase)"));
    }
    let id = id.to_ascii_lowercase();
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    let mut next = st.clone();
    next["websiteId"] = json!(id);
    super::kit_writes_apps1::put_app(ctx, apps, ID, next.clone()).await?;
    let out = V::J(view(&next)?);
    super::writes::record_change(ctx, "umami.settings.createWebsite", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_like_ts() {
        let n = |s: &str| normalise(s).ok().flatten();
        assert_eq!(n("stats.example.test/websites/abc"), Some("https://stats.example.test".into()));
        assert_eq!(n("http://127.0.0.1:4659/um/script.js"), Some("http://127.0.0.1:4659/um".into()));
        assert_eq!(n("https://cloud.umami.is/x"), Some("https://cloud.umami.is".into()));
        assert!(is_website_id("4F1E2A7C-9b3d-4c5e-8f60-1a2b3c4d5e6f") && !is_website_id("4f1e2a7c9b3d"));
        assert_eq!(clip("  hi  "), Some("hi".into()));
    }
}
