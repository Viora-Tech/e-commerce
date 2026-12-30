//! A store's file storage, as TS resolves it (`storageProviderFor` in
//! packages/api/src/services/media.service.ts → `storageForStore` + `resolveStorageProvider` in
//! packages/core/src/media/settings.ts, with `storageRegistryFor` for which providers the store
//! may use): the saved settings (or the deployment's R2_* / S3_* defaults), decrypted with the
//! settings keyring, the first enabled provider whose config validates, else the local folder.
//!
//! R2 and S3 talk to the bucket with AWS SigV4 (the signer is worker-rs `ses.rs`'s, made general
//! for S3: unsigned query presigning for the browser's PUT, signed headers for HEAD, DELETE and
//! PUT). `S3_ENDPOINT_OVERRIDE` (also read by TS `makeS3CompatClient`) points both at another
//! address with path-style URLs: the parity sweep's fake S3 (tools/fake_s3.ts), never a real one.
//! Anything whose URL or signing TS would build differently (a bucket name that is not a plain
//! DNS label, us-east-1, a local file write or delete) hands back.
use super::{query_opt_c, R};
use crate::rpc::Out;
use crate::Ctx;
use hmac::{Hmac, Mac};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// `S3_COMPAT_PRESIGN_SECONDS`.
pub(super) const PRESIGN_SECONDS: i64 = 15 * 60;
/// The local provider's presigned PUT lives a day.
const LOCAL_PRESIGN_SECONDS: i64 = 24 * 60 * 60;
/// CRC32 of no bytes, base64: the checksum the AWS SDK (3.1140) puts on every presigned PUT.
const EMPTY_CRC32: &str = "AAAAAA==";
const EMPTY_SHA256: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/// An S3-compatible bucket (R2 or S3), ready to sign for.
pub(super) struct Bucket {
    pub id: &'static str,
    region: String,
    access_key: String,
    secret_key: String,
    public_base: String,
    key_prefix: String,
    /// `https` or `http`.
    scheme: String,
    /// The Host header (with a port when it is not the scheme's own).
    host: String,
    /// Path before the key: `/bucket` for path style (plus the endpoint's own path), else empty.
    base_path: String,
    /// The bucket's name as configured.
    name: String,
}

pub(super) enum Provider {
    Local { base: String },
    S3(Bucket),
}

/// A presigned upload as TS answers it (`PresignedUpload`).
pub(super) struct Presigned {
    pub url: String,
    pub content_type: String,
    pub expires_in: i64,
}

fn env(k: &str) -> String {
    std::env::var(k).unwrap_or_default()
}

/// RFC 3986 encoding (`extendedEncodeURIComponent`): unreserved characters stay, `/` too when
/// asked (an object key's path).
fn enc(s: &str, keep_slash: bool) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') || (keep_slash && b == b'/') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn hmac(key: &[u8], data: &str) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(key).expect("hmac key");
    m.update(data.as_bytes());
    m.finalize().into_bytes().to_vec()
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn sha_hex(b: &[u8]) -> String {
    hex(&Sha256::digest(b))
}

/// A DNS label bucket the SDK puts in the host name (`isVirtualHostableS3Bucket` without dots).
fn plain_bucket(b: &str) -> bool {
    let n = b.len();
    (3..=63).contains(&n) && b.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-') && !b.starts_with('-') && !b.ends_with('-')
}

impl Bucket {
    fn new(id: &'static str, region: &str, access: &str, secret: &str, bucket: &str, public_base: &str, key_prefix: Option<&str>, aws_host: String) -> R<Bucket> {
        Bucket::new_at(id, region, access, secret, bucket, public_base, key_prefix, aws_host, &env("S3_ENDPOINT_OVERRIDE"))
    }

    /// `new` with the override address given (tests point it at a local fake without the env).
    #[allow(clippy::too_many_arguments)]
    pub(super) fn new_at(id: &'static str, region: &str, access: &str, secret: &str, bucket: &str, public_base: &str, key_prefix: Option<&str>, aws_host: String, over: &str) -> R<Bucket> {
        let public_base = public_base.strip_suffix('/').unwrap_or(public_base).to_string();
        // `${keyPrefix.replace(/^\/|\/$/g, '')}/`: one leading and one trailing slash go.
        let key_prefix = match key_prefix {
            Some(p) if !p.is_empty() => {
                let p = p.strip_prefix('/').unwrap_or(p);
                format!("{}/", p.strip_suffix('/').unwrap_or(p))
            }
            _ => String::new(),
        };
        let (scheme, host, base_path) = if !over.trim().is_empty() {
            let u = url::Url::parse(over.trim()).map_err(|_| back("S3_ENDPOINT_OVERRIDE is not a URL"))?;
            let h = u.host_str().ok_or_else(|| back("S3_ENDPOINT_OVERRIDE has no host"))?;
            let host = match u.port() {
                Some(p) => format!("{h}:{p}"),
                None => h.to_string(),
            };
            let path = u.path().trim_end_matches('/').to_string();
            (u.scheme().to_string(), host, format!("{path}/{}", enc(bucket, false)))
        } else {
            if !plain_bucket(bucket) {
                return Err(back("bucket name the SDK addresses by path"));
            }
            ("https".to_string(), format!("{bucket}.{aws_host}"), String::new())
        };
        Ok(Bucket { id, region: region.to_string(), access_key: access.to_string(), secret_key: secret.to_string(), public_base, key_prefix, scheme, host, base_path, name: bucket.to_string() })
    }

    fn full_key(&self, key: &str) -> String {
        format!("{}{key}", self.key_prefix)
    }

    /// The bucket itself (`HeadBucket`): `/` on its own host, `/<bucket>/` path style.
    pub(super) fn bucket_path(&self) -> String {
        format!("{}/", self.base_path)
    }

    pub(super) fn bucket(&self) -> &str {
        &self.name
    }

    pub(super) fn object_path(&self, key: &str) -> String {
        self.path(key)
    }

    fn path(&self, key: &str) -> String {
        format!("{}/{}", self.base_path, enc(&self.full_key(key), true))
    }

    fn signing_key(&self, day: &str) -> Vec<u8> {
        let k = hmac(format!("AWS4{}", self.secret_key).as_bytes(), day);
        let k = hmac(&k, &self.region);
        let k = hmac(&k, "s3");
        hmac(&k, "aws4_request")
    }

    /// `getSignedUrl(PutObject{ContentType, ContentLength}, { expiresIn: 900, signableHeaders:
    /// content-type, content-length })`, the query the SDK writes, sorted, signature included.
    fn presign_put(&self, key: &str, content_type: &str, size: i64, now: chrono::DateTime<chrono::Utc>) -> String {
        let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
        let day = &amz_date[..8];
        let scope = format!("{day}/{}/s3/aws4_request", self.region);
        let mut q: Vec<(String, String)> = vec![
            ("X-Amz-Algorithm".into(), "AWS4-HMAC-SHA256".into()),
            ("X-Amz-Content-Sha256".into(), "UNSIGNED-PAYLOAD".into()),
            ("X-Amz-Credential".into(), format!("{}/{scope}", self.access_key)),
            ("X-Amz-Date".into(), amz_date.clone()),
            ("X-Amz-Expires".into(), PRESIGN_SECONDS.to_string()),
            ("X-Amz-SignedHeaders".into(), "content-length;content-type;host".into()),
            ("x-amz-checksum-crc32".into(), EMPTY_CRC32.into()),
            ("x-amz-sdk-checksum-algorithm".into(), "CRC32".into()),
            ("x-id".into(), "PutObject".into()),
        ];
        let canon_q = |q: &[(String, String)]| {
            let mut e: Vec<(String, String)> = q.iter().map(|(k, v)| (enc(k, false), enc(v, false))).collect();
            e.sort();
            e.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&")
        };
        let path = self.path(key);
        // Header values as SigV4 canonicalises them: trimmed, inner runs of spaces made one.
        let ct = content_type.split_whitespace().collect::<Vec<_>>().join(" ");
        let creq = format!("PUT\n{path}\n{}\ncontent-length:{size}\ncontent-type:{ct}\nhost:{}\n\ncontent-length;content-type;host\nUNSIGNED-PAYLOAD", canon_q(&q), self.host);
        let sts = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}", sha_hex(creq.as_bytes()));
        let sig = hex(&hmac(&self.signing_key(day), &sts));
        q.push(("X-Amz-Signature".into(), sig));
        format!("{}://{}{path}?{}", self.scheme, self.host, canon_q(&q))
    }

    /// One header-signed request (HEAD, DELETE, PUT) with the body's SHA-256 as its payload hash.
    async fn send(&self, method: reqwest::Method, key: &str, body: Option<(&[u8], &str, Option<&str>)>) -> R<reqwest::Response> {
        self.send_raw(http(), method, &self.path(key), body).await.map_err(|e| back(format!("storage request failed: {e}")))
    }

    /// One header-signed request to `path` (already encoded) through `client`.
    pub(super) async fn send_raw(&self, client: &reqwest::Client, method: reqwest::Method, path: &str, body: Option<(&[u8], &str, Option<&str>)>) -> Result<reqwest::Response, reqwest::Error> {
        let amz_date = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let day = &amz_date[..8];
        let scope = format!("{day}/{}/s3/aws4_request", self.region);
        let payload = body.map(|(b, _, _)| sha_hex(b)).unwrap_or_else(|| EMPTY_SHA256.to_string());
        let mut heads: Vec<(String, String)> = vec![("host".into(), self.host.clone()), ("x-amz-content-sha256".into(), payload.clone()), ("x-amz-date".into(), amz_date.clone())];
        if let Some((b, ct, cache)) = body {
            heads.push(("content-length".into(), b.len().to_string()));
            heads.push(("content-type".into(), ct.to_string()));
            if let Some(c) = cache {
                heads.push(("cache-control".into(), c.to_string()));
            }
        }
        heads.sort();
        let signed = heads.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>().join(";");
        let canon_h: String = heads.iter().map(|(k, v)| format!("{k}:{}\n", v.split_whitespace().collect::<Vec<_>>().join(" "))).collect();
        let creq = format!("{}\n{path}\n\n{canon_h}\n{signed}\n{payload}", method.as_str());
        let sts = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}", sha_hex(creq.as_bytes()));
        let sig = hex(&hmac(&self.signing_key(day), &sts));
        let auth = format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed}, Signature={sig}", self.access_key);
        let mut req = client.request(method, format!("{}://{}{path}", self.scheme, self.host)).header("authorization", auth);
        for (k, v) in &heads {
            if k != "host" && k != "content-length" {
                req = req.header(k.as_str(), v.as_str());
            }
        }
        if let Some((b, _, _)) = body {
            req = req.body(b.to_vec());
        }
        req.send().await
    }
}

fn http() -> &'static reqwest::Client {
    static C: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    // S3_COMPAT_TIMEOUTS: 10 s to connect, 5 minutes a request.
    C.get_or_init(|| reqwest::Client::builder().connect_timeout(std::time::Duration::from_secs(10)).timeout(std::time::Duration::from_secs(300)).build().expect("http client"))
}

impl Provider {
    pub(super) fn id(&self) -> &'static str {
        match self {
            Provider::Local { .. } => "local",
            Provider::S3(b) => b.id,
        }
    }

    pub(super) fn public_url(&self, key: &str) -> String {
        match self {
            Provider::Local { base } => format!("{base}/uploads/{key}"),
            Provider::S3(b) => format!("{}/{}", b.public_base, b.full_key(key)),
        }
    }

    pub(super) fn presign_put(&self, key: &str, content_type: &str, size: i64, now: chrono::DateTime<chrono::Utc>) -> Presigned {
        match self {
            Provider::Local { base } => Presigned { url: format!("{base}/api/uploads?key={}", enc_uri_component(key)), content_type: content_type.to_string(), expires_in: LOCAL_PRESIGN_SECONDS },
            Provider::S3(b) => Presigned { url: b.presign_put(key, content_type, size, now), content_type: content_type.to_string(), expires_in: PRESIGN_SECONDS },
        }
    }

    /// `head(key)`: size and type, None when the object is missing (404).
    pub(super) async fn head(&self, key: &str) -> R<Option<(i64, Option<String>)>> {
        let Provider::S3(b) = self else { return Err(back("local storage file check (TS reads its own folder)")) };
        let res = b.send(reqwest::Method::HEAD, key, None).await?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !res.status().is_success() {
            return Err(back(format!("storage HEAD answered {}", res.status())));
        }
        let size = res.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
        let ct = res.headers().get("content-type").and_then(|v| v.to_str().ok()).filter(|v| !v.is_empty()).map(str::to_string);
        Ok(Some((size, ct)))
    }

    /// `get(key)`: the object's bytes, None when it is missing (404, as `NoSuchKey`/`NotFound`).
    /// Any other answer hands back (TS throws it as a 500 or retries).
    pub(super) async fn get(&self, key: &str) -> R<Option<Vec<u8>>> {
        let Provider::S3(b) = self else { return Err(back("local storage read (TS reads its own folder)")) };
        let res = b.send(reqwest::Method::GET, key, None).await?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !res.status().is_success() {
            return Err(back(format!("storage GET answered {}", res.status())));
        }
        let bytes = res.bytes().await.map_err(|e| back(format!("storage GET body: {e}")))?;
        Ok(Some(bytes.to_vec()))
    }

    pub(super) async fn delete(&self, key: &str) -> R<()> {
        let Provider::S3(b) = self else { return Err(back("local storage delete (TS removes from its own folder)")) };
        let res = b.send(reqwest::Method::DELETE, key, None).await?;
        if !res.status().is_success() {
            return Err(back(format!("storage DELETE answered {}", res.status())));
        }
        Ok(())
    }

    /// `put({ key, body, contentType })`; `cacheControlFor` gives none outside video media.
    pub(super) async fn put(&self, key: &str, body: &[u8], content_type: &str) -> R<()> {
        let Provider::S3(b) = self else { return Err(back("local storage write (TS writes its own folder)")) };
        let video_media = regex::Regex::new(r"^(?:.*/)?stores/[^/]+/media/").expect("re").is_match(key) && content_type.to_lowercase().starts_with("video/");
        let cache = video_media.then_some("public, max-age=31536000, immutable");
        let res = b.send(reqwest::Method::PUT, key, Some((body, content_type, cache))).await?;
        if !res.status().is_success() {
            return Err(back(format!("storage PUT answered {}", res.status())));
        }
        Ok(())
    }
}

/// JS `encodeURIComponent`.
fn enc_uri_component(s: &str) -> String {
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

/// `StorageSettings` as `parseStorageSettings` reads it (a failing blob reads as the defaults).
pub(super) struct Settings {
    pub enabled: Vec<String>,
    pub providers: Map<String, Value>,
}

fn int0(v: Option<&Value>) -> bool {
    v.and_then(Value::as_f64).is_some_and(|n| n >= 0.0 && n.fract() == 0.0 && n <= 9_007_199_254_740_991.0)
}

fn parse_settings(raw: &Value) -> Option<Settings> {
    let o = raw.as_object()?;
    let enabled = match o.get("enabled") {
        None => vec![],
        Some(Value::Array(a)) => a.iter().map(|x| x.as_str().filter(|s| !s.is_empty()).map(str::to_string)).collect::<Option<Vec<_>>>()?,
        Some(_) => return None,
    };
    let providers = match o.get("providers") {
        None => Map::new(),
        Some(Value::Object(p)) => {
            if !p.values().all(|c| c.as_object().is_some_and(|f| f.values().all(Value::is_string))) {
                return None;
            }
            p.clone()
        }
        Some(_) => return None,
    };
    match o.get("migration") {
        None | Some(Value::Null) => {}
        Some(Value::Object(m)) => {
            let s = |k: &str| m.get(k).is_some_and(Value::is_string);
            let ok = m.get("targetProviderId").and_then(Value::as_str).is_some_and(|t| !t.is_empty())
                && m.get("status").and_then(Value::as_str).is_some_and(|t| ["running", "done", "failed"].contains(&t))
                && int0(m.get("total"))
                && int0(m.get("done"))
                && int0(m.get("failed"))
                && s("startedAt")
                && s("updatedAt")
                && m.get("error").is_none_or(Value::is_string);
            if !ok {
                return None;
            }
        }
        Some(_) => return None,
    }
    Some(Settings { enabled, providers })
}

/// `storageDefaultsFromEnv(process.env)`.
pub(super) fn env_defaults() -> Settings {
    let r2: Vec<(&str, String)> = vec![
        ("accountId", env("R2_ACCOUNT_ID")),
        ("accessKeyId", env("R2_ACCESS_KEY_ID")),
        ("secretAccessKey", env("R2_SECRET_ACCESS_KEY")),
        ("bucket", env("R2_BUCKET")),
        ("publicBaseUrl", env("R2_PUBLIC_BASE_URL")),
    ];
    let obj = |f: Vec<(&str, String)>| Value::Object(f.into_iter().map(|(k, v)| (k.to_string(), Value::String(v))).collect());
    if r2.iter().all(|(_, v)| !v.is_empty()) {
        let mut p = Map::new();
        p.insert("r2".into(), obj(r2));
        return Settings { enabled: vec!["r2".into()], providers: p };
    }
    let s3: Vec<(&str, String)> = vec![
        ("accessKeyId", env("S3_ACCESS_KEY_ID")),
        ("secretAccessKey", env("S3_SECRET_ACCESS_KEY")),
        ("region", env("S3_REGION")),
        ("bucket", env("S3_BUCKET")),
        ("publicBaseUrl", env("S3_PUBLIC_BASE_URL")),
        ("pathPrefix", env("S3_PATH_PREFIX")),
    ];
    if s3.iter().take(4).all(|(_, v)| !v.is_empty()) {
        let mut p = Map::new();
        p.insert("s3".into(), obj(s3));
        return Settings { enabled: vec!["s3".into()], providers: p };
    }
    Settings { enabled: vec![], providers: Map::new() }
}

/// `effectiveStorageSettings(store.storage, process.env)` (`loadStorageSettings`).
pub(super) fn effective(raw: Option<&Value>) -> Settings {
    let saved = raw.filter(|r| js_truthy(r)).map(|r| parse_settings(r).unwrap_or(Settings { enabled: vec![], providers: Map::new() }));
    match saved {
        Some(s) if !s.enabled.is_empty() => s,
        _ => env_defaults(),
    }
}

fn js_truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

pub(super) fn bucket_of<'a>(s: &'a Settings, id: &str) -> Option<&'a str> {
    s.providers.get(id).and_then(|p| p.get("bucket")).and_then(Value::as_str)
}

/// `onPlatformStorage(settings, process.env)`: uploads land in the deployment's own bucket.
pub(super) fn on_platform(s: &Settings) -> bool {
    let Some(id) = s.enabled.first() else { return true };
    match bucket_of(s, id) {
        None | Some("") => true,
        Some(b) => b == env("R2_BUCKET") && std::env::var("R2_BUCKET").is_ok() || b == env("S3_BUCKET") && std::env::var("S3_BUCKET").is_ok(),
    }
}

/// `stringField`: a string trimmed, anything else ''.
fn field(cfg: Option<&Value>, k: &str) -> String {
    cfg.and_then(|c| c.get(k)).and_then(Value::as_str).map(|s| s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}').to_string()).unwrap_or_default()
}

fn https_base(s: &str) -> bool {
    s.starts_with("https://") || s.starts_with("http://")
}

/// The factory's `validateConfig` errors, in TS's order and words (`r2Factory`, `s3Factory`;
/// the local folder always validates). None for an id api-rs does not know.
pub(super) fn config_errors(id: &str, cfg: Option<&Value>) -> Option<Vec<String>> {
    let mut errors = vec![];
    match id {
        "r2" => {
            for k in ["accountId", "accessKeyId", "secretAccessKey", "bucket"] {
                if field(cfg, k).is_empty() {
                    errors.push(format!("{k} is required"));
                }
            }
            let acct = field(cfg, "accountId");
            if !acct.is_empty() && !(acct.len() == 32 && acct.bytes().all(|c| c.is_ascii_hexdigit())) {
                errors.push("accountId must be the 32-character Cloudflare account ID".into());
            }
            if !https_base(&field(cfg, "publicBaseUrl")) {
                errors.push("publicBaseUrl must start with https://".into());
            }
        }
        "s3" => {
            for k in ["accessKeyId", "secretAccessKey", "region", "bucket"] {
                if field(cfg, k).is_empty() {
                    errors.push(format!("{k} is required"));
                }
            }
            let public = field(cfg, "publicBaseUrl");
            if !public.is_empty() && !https_base(&public) {
                errors.push("publicBaseUrl must start with https://".into());
            }
        }
        "local" => {}
        _ => return None,
    }
    Some(errors)
}

/// `registry.create(id, config)` with TS's answer: the provider, or the factory's errors. Ids
/// api-rs does not know hand back.
pub(super) fn create_checked(id: &str, cfg: Option<&Value>) -> R<Result<Provider, Vec<String>>> {
    let Some(errors) = config_errors(id, cfg) else { return Err(back(format!("storage provider {id} not known here"))) };
    if !errors.is_empty() {
        return Ok(Err(errors));
    }
    match create(id, cfg)? {
        Some(p) => Ok(Ok(p)),
        None => Err(back("storage config checks disagree")),
    }
}

/// `registry.create(id, config)` for the providers api-rs knows: None when the config does not
/// validate (TS goes on to the next enabled id).
fn create(id: &str, cfg: Option<&Value>) -> R<Option<Provider>> {
    match id {
        "r2" => {
            let (acct, key, secret, bucket, public) = (field(cfg, "accountId"), field(cfg, "accessKeyId"), field(cfg, "secretAccessKey"), field(cfg, "bucket"), field(cfg, "publicBaseUrl"));
            let acct_ok = acct.len() == 32 && acct.bytes().all(|c| c.is_ascii_hexdigit());
            if acct.is_empty() || key.is_empty() || secret.is_empty() || bucket.is_empty() || !acct_ok || !https_base(&public) {
                return Ok(None);
            }
            let host = format!("{acct}.r2.cloudflarestorage.com");
            Ok(Some(Provider::S3(Bucket::new("r2", "auto", &key, &secret, &bucket, &public, None, host)?)))
        }
        "s3" => {
            let (key, secret, region, bucket, public) = (field(cfg, "accessKeyId"), field(cfg, "secretAccessKey"), field(cfg, "region"), field(cfg, "bucket"), field(cfg, "publicBaseUrl"));
            let prefix = field(cfg, "pathPrefix");
            let prefix = prefix.strip_prefix('/').unwrap_or(&prefix);
            let prefix = prefix.strip_suffix('/').unwrap_or(prefix).to_string();
            if key.is_empty() || secret.is_empty() || region.is_empty() || bucket.is_empty() || (!public.is_empty() && !https_base(&public)) {
                return Ok(None);
            }
            if !region.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-') || region == "us-east-1" {
                return Err(back("an S3 region whose endpoint the SDK resolves its own way"));
            }
            // The SDK also takes its S3 address from these when no endpoint is configured.
            if env("S3_ENDPOINT_OVERRIDE").trim().is_empty() && (!env("AWS_ENDPOINT_URL_S3").is_empty() || !env("AWS_ENDPOINT_URL").is_empty()) {
                return Err(back("AWS_ENDPOINT_URL(_S3) set: the SDK's own endpoint rules"));
            }
            let default_public = format!("https://{bucket}.s3.{region}.amazonaws.com");
            let public = if public.is_empty() { default_public } else { public };
            let host = format!("s3.{region}.amazonaws.com");
            Ok(Some(Provider::S3(Bucket::new("s3", &region, &key, &secret, &bucket, &public, Some(&prefix).filter(|p| !p.is_empty()).map(String::as_str), host)?)))
        }
        "local" => {
            let base = cfg.and_then(|c| c.get("baseUrl")).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string).unwrap_or_else(local_default_base);
            Ok(Some(Provider::Local { base: base.strip_suffix('/').unwrap_or(&base).to_string() }))
        }
        _ => Ok(None),
    }
}

pub(super) fn local_default_base() -> String {
    Some(env("ADMIN_URL")).filter(|s| !s.is_empty()).unwrap_or_else(|| "http://localhost:3200".to_string())
}

/// `decryptProviderSettings`: every encrypted value opened; one that does not open hands back
/// (TS throws).
pub(super) fn decrypt(ctx: &Ctx<'_>, providers: &Map<String, Value>) -> R<Map<String, Value>> {
    let mut out = Map::new();
    for (id, cfg) in providers {
        let mut fields = Map::new();
        for (k, v) in cfg.as_object().into_iter().flatten() {
            let s = v.as_str().unwrap_or_default();
            let plain = if s.starts_with("v1.") || s.starts_with("v2.") {
                if ctx.keys.current.is_none() {
                    return Err(back("no SETTINGS_SECRET"));
                }
                match crate::crypto::decrypt_secret(s, ctx.keys) {
                    Ok(Some(t)) => t,
                    _ => return Err(back("a stored storage secret does not decrypt")),
                }
            } else {
                s.to_string()
            };
            fields.insert(k.clone(), Value::String(plain));
        }
        out.insert(id.clone(), Value::Object(fields));
    }
    Ok(out)
}

/// The store's storage settings (`loadStorageSettings`).
pub(super) async fn settings(ctx: &Ctx<'_>) -> R<(Settings, Vec<String>)> {
    let row = query_opt_c(ctx, r#"select "apps", "storage" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let apps: Option<Value> = row.as_ref().and_then(|r| r.get(0));
    let storage: Option<Value> = row.as_ref().and_then(|r| r.get(1));
    Ok((effective(storage.as_ref()), super::dashboard::apps_installed(apps.as_ref())))
}

/// `storageProviderFor(tx, storeId, registriesForStore(...).storage, settingsSecret())`.
pub(super) async fn provider_for(ctx: &Ctx<'_>) -> R<Provider> {
    let (s, installed) = settings(ctx).await?;
    let platform = env_defaults();
    let on_platform_bucket = match (s.enabled.first(), platform.enabled.first()) {
        (Some(a), Some(b)) if a == b => bucket_of(&s, a) == bucket_of(&platform, b),
        _ => false,
    };
    let allowed = |id: &str| id == "local" || ((id == "r2" || id == "s3") && (on_platform_bucket || installed.iter().any(|a| a == id)));
    let providers = decrypt(ctx, &s.providers)?;
    for id in &s.enabled {
        if !allowed(id) {
            continue;
        }
        if let Some(p) = create(id, providers.get(id))? {
            return Ok(p);
        }
    }
    let base = local_default_base();
    Ok(Provider::Local { base: base.strip_suffix('/').unwrap_or(&base).to_string() })
}
