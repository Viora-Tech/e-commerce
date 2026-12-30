//! Storage checks (30 Dec): `store.verifyStorage` and `store.testStorageConnection`
//! (packages/api/src/routers/store.ts → services/media.service.ts `verifyStorageCredentials`,
//! `testStorageConnection`, `verifyWithUploads`, `checkBrowserUploads`).
//!
//! - `verifyStorage`: the store's saved provider (or the deployment's bucket) resolved like
//!   `resolveStorageProvider` against `storageRegistryFor` (every provider on the platform bucket,
//!   else the installed ones), with every enabled id's errors (`r2: bucket is required`) joined by
//!   `; `; then the provider's own check and the browser upload (CORS) check.
//! - `testStorageConnection`: the form's unsaved values (a masked secret is the saved one,
//!   `mergeMaskedSecrets`) through the same checks, limited to 5 tries in 5 minutes per store
//!   (`storage-test-connection`, counted after everything that could hand back).
//!
//! The provider checks copy what the AWS SDK (client-s3 3.1140) does and says:
//! - Amazon S3 (`S3StorageProvider.verifyCredentials`): PUT `.waimers-connection-test`, HEAD it,
//!   DELETE it whatever happened (its failure ignored); `describeS3Error` on the error's name.
//! - Cloudflare R2: HEAD the bucket.
//! - The local folder: "Files are written to <dir> on this machine."
//! - An error's name is the XML `<Code>`, else `NotFound` for a 404, else `Unknown`; its message
//!   the XML `<Message>` (entities decoded), else `UnknownError`. 500/502/503/504 and the
//!   throttling codes are tried 3 times, like the SDK's standard retry. No redirects are followed.
//!   `tools/storage_verify_gen.ts` records what the real TS providers answer to 26 scripted bucket
//!   answers (`storage_verify_cases.json`); `cargo test storage_verify` replays them.
//!
//! Hands back (before the limit is counted and before any outside call): input Zod would refuse,
//! a stored secret that does not decrypt (TS throws), no Redis for the limit, `ADMIN_URL` that is
//! not a URL (TS's `loadEnv` throws), an S3 config `storage.rs` would address differently
//! (us-east-1, a dotted bucket name, `AWS_ENDPOINT_URL`).
//!
//! Known difference: when the bucket cannot be reached at all (DNS, refused, TLS, timeout), TS
//! says "Could not reach S3: <Node's error text>"; here the text after the colon is reqwest's.
use super::kit_writes_a::back;
use super::storage::{self, Bucket, Provider};
use super::{In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{Map, Value};

pub const ROUTES: &[(&str, Spec)] = &[
    // Both are changes to TS's approval check (not reads); neither is logged.
    ("store.verifyStorage", Spec { required: Some("settings.read"), any: &[], write: true }),
    ("store.testStorageConnection", Spec { required: Some("settings.manage"), any: &[], write: true }),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "store.verifyStorage" => verify_storage(ctx).await,
        "store.testStorageConnection" => test_connection(ctx, i).await,
        _ => return None,
    })
}

/// `{ ok, message }`.
fn answer(ok: bool, message: impl Into<String>) -> V {
    V::obj().set("ok", ok).set("message", message.into()).build()
}

/// `new URL(loadEnv(process.env).ADMIN_URL).origin` (zod `.url()` with its default).
fn admin_origin() -> R<String> {
    let raw = std::env::var("ADMIN_URL").unwrap_or_else(|_| "http://localhost:3200".into());
    let u = url::Url::parse(&raw).map_err(|_| back("ADMIN_URL is not a URL (TS's loadEnv throws)"))?;
    Ok(u.origin().ascii_serialization())
}

/// `localStorageFactory.validateConfig(raw).config.dir`.
fn local_dir(cfg: Option<&Value>) -> String {
    let given = cfg.and_then(|c| c.get("dir")).and_then(Value::as_str).map(str::trim).unwrap_or("");
    if !given.is_empty() {
        return given.to_string();
    }
    let env = std::env::var("LOCAL_STORAGE_DIR").unwrap_or_default();
    let env = env.trim();
    if env.is_empty() { "./.data/uploads".to_string() } else { env.to_string() }
}

/// A provider ready to check: the provider and, for the local folder, where it writes.
pub(super) struct Checked {
    pub provider: Provider,
    pub dir: String,
}

fn checked(id: &str, cfg: Option<&Value>) -> R<Result<Checked, Vec<String>>> {
    Ok(storage::create_checked(id, cfg)?.map(|provider| Checked { provider, dir: local_dir(cfg) }))
}

// ---- store.verifyStorage -----------------------------------------------------------------------

async fn verify_storage(ctx: &Ctx<'_>) -> R<V> {
    let (s, installed) = storage::settings(ctx).await?;
    let platform = storage::env_defaults();
    // `storageRegistryFor`: the platform bucket gets every provider, anything else the installed.
    let on_platform = match (s.enabled.first(), platform.enabled.first()) {
        (Some(a), Some(b)) if a == b => storage::bucket_of(&s, a) == storage::bucket_of(&platform, b),
        _ => false,
    };
    let in_registry = |id: &str| id == "local" || ((id == "r2" || id == "s3") && (on_platform || installed.iter().any(|a| a == id)));
    let providers = storage::decrypt(ctx, &s.providers)?;
    let origin = admin_origin()?;
    let mut errors: Vec<String> = vec![];
    let mut found: Option<Checked> = None;
    for id in &s.enabled {
        if !in_registry(id) {
            errors.push(format!("{id}: unknown storage provider: {id}"));
            continue;
        }
        let cfg = providers.get(id).cloned().unwrap_or_else(|| Value::Object(Map::new()));
        match checked(id, Some(&cfg))? {
            Ok(c) => {
                found = Some(c);
                break;
            }
            Err(e) => errors.push(format!("{id}: {}", e.join(", "))),
        }
    }
    if !errors.is_empty() {
        return Ok(answer(false, errors.join("; ")));
    }
    let c = match found {
        Some(c) => c,
        None => match checked("local", Some(&Value::Object(Map::new())))? {
            Ok(c) => c,
            Err(_) => return Err(back("local storage did not validate")),
        },
    };
    let (ok, message) = verify_with_uploads(&c, &origin).await;
    Ok(answer(ok, message))
}

// ---- store.testStorageConnection ---------------------------------------------------------------

async fn test_connection(ctx: &Ctx<'_>, i: In) -> R<V> {
    // z.object({ providerId: z.string().min(1), fields: z.record(z.string(), z.string()) })
    let Value::Object(o) = i.raw() else { return Err(back("input: not an object (TS gives the Zod error)")) };
    let provider_id = match o.get("providerId") {
        Some(Value::String(p)) if !p.is_empty() => p.clone(),
        _ => return Err(back("input: providerId (TS gives the Zod error)")),
    };
    let raw = match o.get("fields") {
        Some(Value::Object(f)) if f.values().all(Value::is_string) => f.clone(),
        _ => return Err(back("input: fields (TS gives the Zod error)")),
    };
    // Everything that could hand back first: the registry, the saved settings, the build.
    let (s, installed) = storage::settings(ctx).await?;
    let label = match provider_id.as_str() {
        "local" => Some("Local disk"),
        "r2" if installed.iter().any(|a| a == "r2") => Some("Cloudflare R2"),
        "s3" if installed.iter().any(|a| a == "s3") => Some("Amazon S3"),
        _ => None,
    };
    let mut plan: Result<Result<Checked, String>, &'static str> = Err("missing");
    let mut origin = String::new();
    if label.is_some() {
        let providers = storage::decrypt(ctx, &s.providers)?;
        let stored = providers.get(&provider_id).and_then(Value::as_object).cloned().unwrap_or_default();
        plan = match super::kit_writes_store2::merge_masked(&stored, &raw) {
            Err(_) => Err("merge"),
            Ok(merged) => Ok(match checked(&provider_id, Some(&Value::Object(merged)))? {
                Ok(c) => Ok(c),
                Err(e) => Err(e.join(", ")),
            }),
        };
        origin = admin_origin()?;
    }
    let store_id = ctx.scope.member.store_id.to_string();
    if let Some(m) = super::kit_writes_store2::rate_limit(ctx, "storage-test-connection", &store_id, 5, 5 * 60_000).await? {
        return Err(Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, format!("Too many attempts. Try again in about {m} minute(s)."))));
    }
    let c = match plan {
        Err("missing") => return Ok(answer(false, "This storage connection is not available.")),
        Err(_) => return Ok(answer(false, "To change where this connects, type the secret again (it is not reused for a new address).")),
        Ok(Err(errors)) => return Ok(answer(false, errors)),
        Ok(Ok(c)) => c,
    };
    let (ok, message) = verify_with_uploads(&c, &origin).await;
    Ok(answer(ok, message))
}

// ---- verifyWithUploads -------------------------------------------------------------------------

/// `verifyWithUploads(provider)`: the provider's own check, then the browser upload check.
pub(super) async fn verify_with_uploads(c: &Checked, origin: &str) -> (bool, String) {
    let creds = verify_credentials(c).await;
    if !creds.0 {
        return creds;
    }
    match check_browser_uploads(&c.provider, origin).await {
        Some(blocked) => (false, blocked),
        None => creds,
    }
}

const TEST_OBJECT_KEY: &str = ".waimers-connection-test";
const TEST_OBJECT_BODY: &[u8] = b"waimers connection test";

/// `provider.verifyCredentials()`.
async fn verify_credentials(c: &Checked) -> (bool, String) {
    match &c.provider {
        Provider::Local { .. } => (true, format!("Files are written to {} on this machine.", c.dir)),
        Provider::S3(b) if b.id == "r2" => match sdk_call(b, reqwest::Method::HEAD, &b.bucket_path(), None).await {
            Ok(()) => (true, format!("Connected to bucket \"{}\".", b.bucket())),
            Err(e) => (false, describe_r2(b.bucket(), &e)),
        },
        Provider::S3(b) => {
            let path = b.object_path(TEST_OBJECT_KEY);
            if let Err(e) = sdk_call(b, reqwest::Method::PUT, &path, Some((TEST_OBJECT_BODY, "text/plain", None))).await {
                return (false, describe_s3(b.bucket(), &e));
            }
            let head = sdk_call(b, reqwest::Method::HEAD, &path, None).await;
            // `finally`: the delete always runs, its failure changes nothing.
            let _ = sdk_call(b, reqwest::Method::DELETE, &path, None).await;
            match head {
                Ok(()) => (true, format!("Connected to bucket \"{}\". Put, head and delete all worked.", b.bucket())),
                Err(e) => (false, describe_s3(b.bucket(), &e)),
            }
        }
    }
}

/// An SDK error as the providers see it: `err.name` and `err.message`.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct SdkErr {
    pub name: String,
    pub message: String,
}

/// `describeS3Error(bucket, err)`.
fn describe_s3(bucket: &str, e: &SdkErr) -> String {
    match e.name.as_str() {
        "NoSuchBucket" => format!("Bucket \"{bucket}\" does not exist in this region on this account."),
        "InvalidAccessKeyId" => "AWS rejected the access key ID. Double check it was copied in full.".into(),
        "SignatureDoesNotMatch" => "AWS rejected the secret access key. Re-paste it — it is only shown once when the IAM user is created.".into(),
        "AccessDenied" | "403" => format!("AWS accepted the keys but refused the request. Check the IAM policy grants s3:PutObject, s3:GetObject and s3:DeleteObject on \"{bucket}/*\"."),
        "PermanentRedirect" | "AuthorizationHeaderMalformed" => "This bucket is not in the region you entered. Check the bucket's region in the S3 console.".into(),
        _ => format!("Could not reach S3: {}", e.message),
    }
}

/// `R2StorageProvider.verifyCredentials`'s catch.
fn describe_r2(bucket: &str, e: &SdkErr) -> String {
    match e.name.as_str() {
        "NotFound" | "NoSuchBucket" => format!("Bucket \"{bucket}\" does not exist on this account."),
        "InvalidAccessKeyId" | "SignatureDoesNotMatch" | "403" => "R2 rejected the access key or secret. Create an R2 API token with Object Read & Write.".into(),
        _ => format!("Could not reach R2: {}", e.message),
    }
}

/// The SDK's throttling error codes (`@smithy/service-error-classification`).
const THROTTLING: &[&str] = &[
    "BandwidthLimitExceeded",
    "EC2ThrottledException",
    "LimitExceededException",
    "PriorRequestNotComplete",
    "ProvisionedThroughputExceededException",
    "RequestLimitExceeded",
    "RequestThrottled",
    "RequestThrottledException",
    "SlowDown",
    "ThrottledException",
    "Throttling",
    "ThrottlingException",
    "TooManyRequestsException",
    "TransactionInProgressException",
];

/// The client the checks use: no redirects (the SDK follows none), the SDK's timeouts.
fn sdk_http() -> &'static reqwest::Client {
    static C: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    C.get_or_init(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(std::time::Duration::from_secs(10))
            .timeout(std::time::Duration::from_secs(120))
            .build()
            .expect("http client")
    })
}

/// One SDK call (`client.send`): up to 3 attempts for transient answers and network errors.
async fn sdk_call(b: &Bucket, method: reqwest::Method, path: &str, body: Option<(&[u8], &str, Option<&str>)>) -> Result<(), SdkErr> {
    let mut attempt = 0u32;
    loop {
        attempt += 1;
        let (err, retry) = match b.send_raw(sdk_http(), method.clone(), path, body).await {
            Ok(res) => {
                let status = res.status().as_u16();
                if (200..300).contains(&status) {
                    return Ok(());
                }
                let text = res.text().await.unwrap_or_default();
                let e = error_of(status, &text);
                let retry = matches!(status, 500 | 502 | 503 | 504) || THROTTLING.contains(&e.name.as_str());
                (e, retry)
            }
            Err(e) => (SdkErr { name: "Error".into(), message: e.to_string() }, true),
        };
        if !retry || attempt >= 3 {
            return Err(err);
        }
        // The standard strategy's backoff, without its jitter: 100 ms, then 200 ms.
        tokio::time::sleep(std::time::Duration::from_millis(100 << (attempt - 1))).await;
    }
}

/// `AwsRestXmlProtocol.handleError`: the code and message from the XML body.
pub(super) fn error_of(status: u16, body: &str) -> SdkErr {
    let tag = |t: &str| -> Option<String> {
        let open = format!("<{t}>");
        let start = body.find(&open)? + open.len();
        let end = body[start..].find(&format!("</{t}>"))? + start;
        Some(xml_text(&body[start..end]))
    };
    let code = tag("Code");
    let name = code.unwrap_or_else(|| if status == 404 { "NotFound".into() } else { "Unknown".into() });
    let message = tag("Message").unwrap_or_else(|| "UnknownError".into());
    SdkErr { name, message }
}

/// XML text with its entities decoded (the SDK's fast-xml-parser).
fn xml_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let tail = &rest[i..];
        let Some(end) = tail.find(';') else {
            out.push_str(tail);
            return out;
        };
        let ent = &tail[1..end];
        let ch = match ent {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ if ent.starts_with("#x") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
            _ if ent.starts_with('#') => ent[1..].parse::<u32>().ok().and_then(char::from_u32),
            _ => None,
        };
        match ch {
            Some(c) => {
                out.push(c);
                rest = &tail[end + 1..];
            }
            None => {
                out.push('&');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// `corsRuleFor(origin)`: `JSON.stringify(rule, null, 2)`.
fn cors_rule_for(origin: &str) -> String {
    let rule = serde_json::json!([{
        "AllowedOrigins": [origin],
        "AllowedMethods": ["GET", "PUT", "HEAD"],
        "AllowedHeaders": ["*"],
        "ExposeHeaders": ["ETag"],
        "MaxAgeSeconds": 3600,
    }]);
    serde_json::to_string_pretty(&rule).unwrap_or_default()
}

/// `randomUUID()`.
fn random_uuid() -> String {
    use ring::rand::SecureRandom;
    let mut b = [0u8; 16];
    let _ = ring::rand::SystemRandom::new().fill(&mut b);
    uuid::Builder::from_random_bytes(b).into_uuid().to_string()
}

/// `checkBrowserUploads(provider, origin)`: None when the browser may upload, else the message.
/// The preflight is asked the way the browser asks it; a failed request never blocks (TS catches).
pub(super) async fn check_browser_uploads(provider: &Provider, origin: &str) -> Option<String> {
    let signed = provider.presign_put(&format!("cors-check/{}.txt", random_uuid()), "text/plain", 1, chrono::Utc::now());
    if !(signed.url.starts_with("http://") || signed.url.starts_with("https://")) {
        return None;
    }
    let same = url::Url::parse(&signed.url).map(|u| u.origin().ascii_serialization() == origin).unwrap_or(false);
    if same {
        return None;
    }
    let res = preflight_http()
        .request(reqwest::Method::OPTIONS, &signed.url)
        .header("origin", origin)
        .header("access-control-request-method", "PUT")
        .header("access-control-request-headers", "content-type")
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await;
    let res = match res {
        Ok(r) => r,
        Err(_) => return None,
    };
    let allowed = res.headers().get("access-control-allow-origin").and_then(|v| v.to_str().ok()).map(str::to_string);
    if res.status().is_success() && (allowed.as_deref() == Some(origin) || allowed.as_deref() == Some("*")) {
        return None;
    }
    Some(format!(
        "Connected, but uploads from your browser are blocked. Add this CORS rule to the bucket (bucket settings, CORS policy), then test again:\n{}",
        cors_rule_for(origin)
    ))
}

/// `fetch` for the preflight: follows redirects like fetch does.
fn preflight_http() -> &'static reqwest::Client {
    static C: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().connect_timeout(std::time::Duration::from_secs(10)).build().expect("http client"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct Fake {
        ops: Value,
        counts: HashMap<String, usize>,
        log: Vec<(String, String)>,
    }

    async fn serve(state: Arc<Mutex<Fake>>) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let app = axum::Router::new().fallback(move |req: axum::extract::Request| {
            let state = state.clone();
            async move {
                let method = req.method().to_string();
                let path = percent_encoding::percent_decode_str(req.uri().path()).decode_utf8_lossy().to_string();
                let re = regex::Regex::new(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}").unwrap();
                let path = re.replace_all(&path, "<uuid>").to_string();
                let mut f = state.lock().unwrap();
                f.log.push((method.clone(), path));
                let n = *f.counts.get(&method).unwrap_or(&0);
                f.counts.insert(method.clone(), n + 1);
                let default = serde_json::json!([{ "status": if method == "DELETE" { 204 } else { 200 } }]);
                let list = f.ops.get(&method).cloned().unwrap_or(default);
                let list = list.as_array().unwrap();
                let r = &list[n.min(list.len() - 1)];
                let status = axum::http::StatusCode::from_u16(r["status"].as_u64().unwrap() as u16).unwrap();
                let mut b = axum::http::Response::builder().status(status);
                if let Some(Value::String(_)) = r.get("body") {
                    b = b.header("content-type", "application/xml");
                }
                for (k, v) in r.get("headers").and_then(Value::as_object).into_iter().flatten() {
                    b = b.header(k.as_str(), v.as_str().unwrap());
                }
                b.body(axum::body::Body::from(r.get("body").and_then(Value::as_str).unwrap_or("").to_string())).unwrap()
            }
        });
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        format!("http://{addr}")
    }

    fn provider(kind: &str, over: &str) -> Provider {
        let (key, secret) = ("AKIAPARITYFAKE000001", "parity-fake-secret-not-a-real-key");
        match kind {
            "s3" => Provider::S3(Bucket::new_at("s3", "ap-south-1", key, secret, "parity-bucket", "https://parity-bucket.s3.ap-south-1.amazonaws.com", Some("waimers"), "s3.ap-south-1.amazonaws.com".into(), over).unwrap_or_else(|_| panic!("bucket"))),
            _ => Provider::S3(Bucket::new_at("r2", "auto", key, secret, "parity-r2", "https://pub-parity.r2.dev", None, "0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com".into(), over).unwrap_or_else(|_| panic!("bucket"))),
        }
    }

    /// Every case `tools/storage_verify_gen.ts` recorded from the real TS providers.
    #[tokio::test]
    async fn storage_verify_matches_ts_cases() {
        let cases: Vec<Value> = serde_json::from_str(include_str!("storage_verify_cases.json")).unwrap();
        assert!(cases.len() >= 20);
        let state = Arc::new(Mutex::new(Fake::default()));
        let url = serve(state.clone()).await;
        for c in &cases {
            {
                let mut f = state.lock().unwrap();
                f.ops = c["ops"].clone();
                f.counts.clear();
                f.log.clear();
            }
            let checked = Checked { provider: provider(c["provider"].as_str().unwrap(), &url), dir: String::new() };
            let (ok, message) = verify_with_uploads(&checked, c["origin"].as_str().unwrap()).await;
            let name = c["name"].as_str().unwrap();
            assert_eq!(ok, c["answer"]["ok"].as_bool().unwrap(), "{name}");
            assert_eq!(message, c["answer"]["message"].as_str().unwrap(), "{name}");
            let want: Vec<(String, String)> = c["requests"].as_array().unwrap().iter().map(|r| (r[0].as_str().unwrap().to_string(), r[1].as_str().unwrap().to_string())).collect();
            assert_eq!(state.lock().unwrap().log, want, "{name}");
        }
    }

    #[test]
    fn storage_verify_error_names() {
        assert_eq!(error_of(403, ""), SdkErr { name: "Unknown".into(), message: "UnknownError".into() });
        assert_eq!(error_of(404, ""), SdkErr { name: "NotFound".into(), message: "UnknownError".into() });
        let e = error_of(400, "<Error><Code>X</Code><Message>a &amp; b &#65;&#x42;</Message></Error>");
        assert_eq!(e, SdkErr { name: "X".into(), message: "a & b AB".into() });
    }

    #[test]
    fn storage_verify_config_errors() {
        let cfg = serde_json::json!({ "accountId": "nothex", "publicBaseUrl": "ftp://x" });
        assert_eq!(
            storage::config_errors("r2", Some(&cfg)).unwrap(),
            vec!["accessKeyId is required", "secretAccessKey is required", "bucket is required", "accountId must be the 32-character Cloudflare account ID", "publicBaseUrl must start with https://"]
        );
        let cfg = serde_json::json!({ "accessKeyId": " k ", "secretAccessKey": "s", "region": "ap-south-1", "bucket": "b", "publicBaseUrl": "cdn.example" });
        assert_eq!(storage::config_errors("s3", Some(&cfg)).unwrap(), vec!["publicBaseUrl must start with https://"]);
        assert!(storage::config_errors("gcs", None).is_none());
        assert!(storage::config_errors("local", None).unwrap().is_empty());
    }

    #[test]
    fn storage_verify_cors_rule_layout() {
        assert_eq!(
            cors_rule_for("http://localhost:3200"),
            "[\n  {\n    \"AllowedOrigins\": [\n      \"http://localhost:3200\"\n    ],\n    \"AllowedMethods\": [\n      \"GET\",\n      \"PUT\",\n      \"HEAD\"\n    ],\n    \"AllowedHeaders\": [\n      \"*\"\n    ],\n    \"ExposeHeaders\": [\n      \"ETag\"\n    ],\n    \"MaxAgeSeconds\": 3600\n  }\n]"
        );
    }
}
