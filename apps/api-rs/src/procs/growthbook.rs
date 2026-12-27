//! The GrowthBook app (`growthbook.*`; packages/plugin-growthbook/src/{settings,client}.ts and
//! packages/api/src/services/growthbook.service.ts): the settings form with its view, the
//! connection test and the experiment list. GrowthBook sits at the merchant's address, so calls go
//! through `outside::safe_get` unless the origin is in `GROWTHBOOK_TRUSTED_ORIGINS`.
use super::outside::{self, Code};
use super::zparse::parse_or;
use super::{In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Value};

const ID: &str = "growthbook";
const CLOUD_HOSTS: [&str; 4] = ["growthbook.io", "app.growthbook.io", "cdn.growthbook.io", "api.growthbook.io"];
const CLOUD_CDN: &str = "https://cdn.growthbook.io";
const CLOUD_API: &str = "https://api.growthbook.io";
const CLOUD_APP: &str = "https://app.growthbook.io";
const MAX_BYTES: u64 = 4_000_000;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad_request(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// `CLIENT_KEY`.
fn is_client_key(v: &str) -> bool {
    let Some(rest) = v.strip_prefix("sdk-") else { return false };
    (4..=64).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// `normaliseGrowthbookUrl`: Ok(None) where TS answers null; Err to hand back (non-ASCII
/// text, where WHATWG URL and the url crate may part on IDNA).
fn normalise(input: &str) -> R<Option<String>> {
    let value = super::mo_values::js_trim(input);
    if value.is_empty() {
        return Ok(None);
    }
    if !value.is_ascii() {
        return Err(hand_back("growthbook address with non-ASCII text"));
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
        return Ok(Some(CLOUD_CDN.into()));
    }
    let path = regex::Regex::new(r"/api(/.*)?$").expect("api re").replace(url.path(), "").to_string();
    let path = path.trim_end_matches('/');
    Ok(Some(format!("{}{path}", url.origin().ascii_serialization())))
}

fn is_cloud(api_host: &str) -> bool {
    url::Url::parse(api_host).ok().is_some_and(|u| CLOUD_HOSTS.contains(&u.host_str().unwrap_or("")))
}

/// `growthbookConnection`: the normalised host and client key, or None.
fn connection(st: &Value) -> R<Option<(String, String)>> {
    let host = normalise(s(st, "apiHost"))?;
    Ok(match host {
        Some(h) if is_client_key(s(st, "clientKey")) => Some((h, s(st, "clientKey").to_string())),
        _ => None,
    })
}

/// `growthbookSettingsView`.
fn view(st: &Value) -> R<Value> {
    let assigning = connection(st)?.is_some();
    let open_url = if !s(st, "appUrl").is_empty() {
        normalise(s(st, "appUrl"))?
    } else if is_cloud(s(st, "apiHost")) {
        Some(CLOUD_APP.to_string())
    } else {
        None
    };
    let has_secret = !s(st, "secretKey").is_empty();
    Ok(json!({
        "apiHost": s(st, "apiHost"),
        "clientKey": s(st, "clientKey"),
        "decryptionKey": s(st, "decryptionKey"),
        "appUrl": s(st, "appUrl"),
        "hasSecretKey": has_secret,
        "cloud": !s(st, "apiHost").is_empty() && is_cloud(s(st, "apiHost")),
        "assigning": assigning,
        "listing": assigning && has_secret,
        "openUrl": open_url,
    }))
}

/// `parseGrowthbookSettings(appSettingsOf(apps, 'growthbook'))`.
fn parse_settings(raw: &Value) -> R<Value> {
    let raw = if raw.is_null() { json!({}) } else { raw.clone() };
    parse_or(zprog!("growthbook_settings"), &raw, &json!({})).map_err(hand_back)
}

/// `requireInstalled` + `loadRow` (no lock).
async fn settings(ctx: &Ctx<'_>) -> R<Value> {
    let (installed, raw) = super::kit_batch4::app_entry(ctx, ID).await?;
    if !installed {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Install the GrowthBook app first")));
    }
    parse_settings(&raw)
}

/// `growthbook.settings.get`.
pub async fn settings_get(ctx: &Ctx<'_>, _i: In) -> R<V> {
    Ok(V::J(view(&settings(ctx).await?)?))
}

/// `growthbook.settings.save` (`saveGrowthbookSettings`): addresses normalised, the client key
/// checked, a new secret key encrypted.
pub async fn settings_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let patch = super::kit_writes_a::parse_in(zprog!("in_growthbook_save"), &i)?;
    settings(ctx).await?;
    let apps = super::kit_writes_apps1::lock_apps(ctx).await?;
    let mut next = parse_settings(apps.get("settings").and_then(|x| x.get(ID)).unwrap_or(&Value::Null))?;
    let address = |v: &str| -> R<String> {
        if v.is_empty() {
            return Ok(String::new());
        }
        normalise(v)?.ok_or_else(|| bad_request("That does not look like a web address."))
    };
    if let Some(v) = patch.get("apiHost").and_then(Value::as_str) {
        next["apiHost"] = json!(address(v)?);
    }
    if let Some(v) = patch.get("appUrl").and_then(Value::as_str) {
        next["appUrl"] = json!(address(v)?);
    }
    if let Some(v) = patch.get("clientKey").and_then(Value::as_str) {
        if !v.is_empty() && !is_client_key(v) {
            return Err(bad_request("A client key starts with sdk-, for example sdk-AbC123xyz. Copy it from SDK Connections in GrowthBook."));
        }
        next["clientKey"] = json!(v);
    }
    if let Some(v) = patch.get("decryptionKey").and_then(Value::as_str) {
        next["decryptionKey"] = json!(v);
    }
    if let Some(v) = patch.get("secretKey").and_then(Value::as_str) {
        next["secretKey"] = if v.is_empty() {
            json!("")
        } else {
            let Some(secret) = ctx.keys.current.as_deref() else { return Err(hand_back("no SETTINGS_SECRET")) };
            json!(crate::crypto::encrypt_secret(v, secret))
        };
    }
    super::kit_writes_apps1::put_app(ctx, apps, ID, next.clone()).await?;
    let out = V::J(view(&next)?);
    super::writes::record_change(ctx, "growthbook.settings.save", &i, &out).await;
    Ok(out)
}

/// GrowthBook's error messages (`GrowthbookError`).
fn failure(code: Code) -> String {
    match code {
        Code::Unauthorized => "GrowthBook did not accept the secret API key. Create a read-only key in GrowthBook and paste it again.",
        Code::NotFound => "GrowthBook has no SDK connection with that client key. Copy it again from SDK Connections.",
        Code::BadRequest => "GrowthBook could not answer that question. It may be an older version.",
        Code::Unreachable => "Could not reach GrowthBook at that address. Check the address and that GrowthBook is running.",
        Code::BadResponse => "GrowthBook sent an answer we could not read. Check the address points at GrowthBook’s API.",
    }
    .to_string()
}

/// `getJson`: Ok(json) or Err(GrowthbookError message).
async fn get_json(href: &str, headers: &[(&str, String)]) -> Result<Value, String> {
    outside::fetch_json(href, headers, "GROWTHBOOK_TRUSTED_ORIGINS", 10_000, MAX_BYTES).await.map_err(failure)
}

fn str_of(v: Option<&Value>) -> &str {
    v.and_then(Value::as_str).unwrap_or("")
}

/// `toExperiment`.
fn to_experiment(raw: &Value) -> Option<Value> {
    let o = raw.as_object()?;
    let id = o.get("id")?.as_str()?;
    let status = match str_of(o.get("status")) {
        x @ ("draft" | "running" | "stopped") => x,
        _ => "draft",
    };
    let variations: Vec<Value> = o
        .get("variations")
        .and_then(Value::as_array)
        .map(|l| l.iter().filter(|v| v.is_object()).enumerate().map(|(n, v)| {
            let key = str_of(v.get("key"));
            json!({ "id": n, "key": if key.is_empty() { n.to_string() } else { key.to_string() }, "name": str_of(v.get("name")) })
        }).collect())
        .unwrap_or_default();
    let phase = o.get("phases").and_then(Value::as_array).and_then(|l| l.iter().filter(|p| p.is_object()).last());
    let summary = o.get("resultSummary").filter(|x| x.is_object());
    let or = |a: &str, b: &str| if a.is_empty() { b.to_string() } else { a.to_string() };
    let tracking = str_of(o.get("trackingKey"));
    let started = str_of(phase.and_then(|p| p.get("dateStarted")));
    let result = summary.map(|x| str_of(x.get("status"))).filter(|x| !x.is_empty());
    Some(json!({
        "id": id,
        "trackingKey": or(tracking, id),
        "name": or(str_of(o.get("name")), &or(tracking, id)),
        "status": status,
        "archived": o.get("archived") == Some(&Value::Bool(true)),
        "variations": variations,
        "startedAt": if started.is_empty() { Value::Null } else { json!(started) },
        "result": result,
    }))
}

/// `sortExperiments`: running, draft, stopped; newest start first within each (ISO text order).
fn sort_experiments(list: &mut [Value]) {
    let rank = |e: &Value| match str_of(e.get("status")) {
        "running" => 0,
        "draft" => 1,
        _ => 2,
    };
    list.sort_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| str_of(b.get("startedAt")).cmp(str_of(a.get("startedAt")))));
}

fn api_base(host: &str) -> String {
    format!("{}/api/v1", if is_cloud(host) { CLOUD_API.to_string() } else { host.trim_end_matches('/').to_string() })
}

/// `client.experiments(secretKey)`.
async fn experiments(host: &str, secret_key: &str) -> Result<Vec<Value>, String> {
    let href = format!("{}/experiments?limit=100", api_base(host));
    let raw = get_json(&href, &[("accept", "application/json".into()), ("authorization", format!("Bearer {secret_key}"))]).await?;
    let list = raw.get("experiments").and_then(Value::as_array).ok_or_else(|| failure(Code::BadResponse))?;
    let mut out: Vec<Value> = list.iter().filter_map(to_experiment).collect();
    sort_experiments(&mut out);
    Ok(out)
}

/// `secretOf`: the saved secret key, decrypted with the current key only.
fn secret_of(ctx: &Ctx<'_>, st: &Value) -> R<Result<String, String>> {
    let Some(cur) = ctx.keys.current.clone() else { return Err(hand_back("no SETTINGS_SECRET")) };
    let ring = crate::crypto::Keyring { current: Some(cur), previous: vec![] };
    Ok(match crate::crypto::decrypt_secret(s(st, "secretKey"), &ring) {
        Ok(Some(t)) => Ok(t),
        Ok(None) => Err("The saved secret key can no longer be read. Paste it again.".into()),
        Err(w) => return Err(hand_back(w)),
    })
}

const NOT_CONNECTED: &str = "Add your GrowthBook address and SDK client key first.";

/// `growthbook.settings.test` (`testGrowthbook`): the features count, and with a secret key the
/// experiment count.
pub async fn settings_test(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let st = settings(ctx).await?;
    let Some((host, key)) = connection(&st)? else { return Err(bad_request(NOT_CONNECTED)) };
    let href = format!("{}/api/features/{key}", host.trim_end_matches('/'));
    let payload = get_json(&href, &[("accept", "application/json".into())]).await.map_err(bad_request)?;
    let ok = payload.is_object() && (payload.get("features").is_some_and(Value::is_object) || payload.get("encryptedFeatures").is_some_and(Value::is_string));
    if !ok {
        return Err(bad_request(failure(Code::BadResponse)));
    }
    // `Object.keys(payload.features).length` for any object (an array counts its items).
    let features = match payload.get("features") {
        Some(Value::Object(m)) => m.len(),
        Some(Value::Array(l)) => l.len(),
        _ => 0,
    };
    if s(&st, "secretKey").is_empty() {
        return Ok(V::J(json!({ "features": features, "experiments": null })));
    }
    let secret = secret_of(ctx, &st)?.map_err(bad_request)?;
    let list = experiments(&host, &secret).await.map_err(bad_request)?;
    Ok(V::J(json!({ "features": features, "experiments": list.len() })))
}

/// `growthbook.experiments` (`growthbookExperimentsFor`): a drawable state, never an error.
pub async fn experiments_list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let st = settings(ctx).await?;
    let v = view(&st)?;
    if v["assigning"] != Value::Bool(true) {
        return Ok(V::J(json!({ "state": "not-connected" })));
    }
    if v["listing"] != Value::Bool(true) {
        return Ok(V::J(json!({ "state": "no-key" })));
    }
    let Some((host, _)) = connection(&st)? else { return Ok(V::J(json!({ "state": "error", "message": NOT_CONNECTED }))) };
    let secret = match secret_of(ctx, &st)? {
        Ok(t) => t,
        Err(m) => return Ok(V::J(json!({ "state": "error", "message": m }))),
    };
    Ok(V::J(match experiments(&host, &secret).await {
        Ok(list) => json!({ "state": "ready", "experiments": list.into_iter().filter(|e| e["archived"] != Value::Bool(true)).collect::<Vec<_>>() }),
        Err(m) => json!({ "state": "error", "message": m }),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_like_ts() {
        let n = |s: &str| normalise(s).ok().flatten();
        assert_eq!(n("gb.example.test"), Some("https://gb.example.test".into()));
        assert_eq!(n("http://gb.example.test:3100/api/features/"), Some("http://gb.example.test:3100".into()));
        assert_eq!(n("https://app.growthbook.io/x"), Some(CLOUD_CDN.into()));
        assert_eq!(n("ftp://x.test"), None);
        assert_eq!(n("https://u:p@x.test"), None);
        assert!(is_client_key("sdk-AbC123xyz") && !is_client_key("sdk-ab") && !is_client_key("key-AbC123"));
    }

    #[test]
    fn experiments_like_ts() {
        let e = to_experiment(&json!({ "id": "e1", "status": "weird", "variations": [{ "name": "A" }, 3, { "key": "b" }], "phases": [{ "dateStarted": "2026-01-01" }, { "dateStarted": "2026-02-01" }], "resultSummary": { "status": "won" } })).unwrap();
        assert_eq!(e["status"], "draft");
        assert_eq!(e["variations"], json!([{ "id": 0, "key": "0", "name": "A" }, { "id": 1, "key": "b", "name": "" }]));
        assert_eq!(e["startedAt"], "2026-02-01");
        assert_eq!(e["result"], "won");
        assert_eq!(e["name"], "e1");
    }
}
