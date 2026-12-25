//! `notifications.checkSes` (core/src/notifications/ses-check.ts + notifications-ses/src/check.ts):
//! with the store's own SES keys, GetAccount, GetEmailIdentity (the from address, then its
//! domain) and GetConfigurationSet, answered as `{ errors, warnings }`. SESv2 REST calls signed
//! with SigV4 (GET). The endpoint is `AWS_ENDPOINT_URL_SESV2`, else `AWS_ENDPOINT_URL`, else
//! `https://email.<region>.amazonaws.com`: the AWS SDK reads the same env, so the parity tool
//! points both sides at its fake. Rate limited like `limitOrThrow` on the Redis store.
use super::outside::{self, Opts};
use super::zparse::parse_or;
use super::{query_opt_c, In, R};
use crate::redis::Reply;
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

// ---- limitOrThrow on the Redis store (createRedisRateLimitStore) ---------------------------

static SEQ: AtomicU64 = AtomicU64::new(0);

fn member(now: i64) -> String {
    let mut x = SEQ.fetch_add(1, Ordering::Relaxed) ^ (std::process::id() as u64) << 20 ^ (now as u64).rotate_left(17);
    let mut s = String::new();
    for _ in 0..6 {
        let d = (x % 36) as u8;
        s.push(if d < 10 { (b'0' + d) as char } else { (b'a' + d - 10) as char });
        x /= 36;
    }
    format!("{now}-{s}")
}

fn int(r: &Reply) -> Option<i64> {
    match r {
        Reply::Int(n) => Some(*n),
        Reply::Str(Some(b)) => std::str::from_utf8(b).ok()?.trim().parse().ok(),
        _ => None,
    }
}

/// `limitOrThrow(context, action, rule)`: key `ratelimit:<action>:<store>`; no Redis hands back.
pub(super) async fn limit_or_throw(ctx: &Ctx<'_>, action: &str, limit: i64, window: i64) -> R<()> {
    let rd = ctx.redis.ok_or_else(|| hand_back("no REDIS_URL (rate limit)"))?;
    let now = chrono::Utc::now().timestamp_millis();
    let key = format!("ratelimit:{action}:{}", ctx.scope.member.store_id);
    let cmds = vec![
        vec!["ZREMRANGEBYSCORE".into(), key.clone(), "0".into(), (now - window).to_string()],
        vec!["ZADD".into(), key.clone(), now.to_string(), member(now)],
        vec!["ZRANGE".into(), key.clone(), "0".into(), "0".into(), "WITHSCORES".into()],
        vec!["ZCARD".into(), key.clone()],
        vec!["PEXPIRE".into(), key, window.to_string()],
    ];
    let r = rd.pipeline(&cmds).await.map_err(|e| hand_back(format!("redis: {e}")))?;
    if r.len() != 5 || r.iter().any(|x| matches!(x, Reply::Err(_))) {
        return Err(hand_back("redis: bad rate-limit reply"));
    }
    let count = int(&r[3]).unwrap_or(1);
    if count <= limit {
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
    let minutes = (secs + 59) / 60;
    Err(Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, format!("Too many tries. Try again in about {minutes} minute(s)."))))
}

// ---- SESv2 over REST ---------------------------------------------------------------------

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn hmac(key: &[u8], data: &str) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(key).expect("hmac key");
    m.update(data.as_bytes());
    m.finalize().into_bytes().to_vec()
}

/// `extendedEncodeURIComponent`: everything but `A-Za-z0-9-_.~` percent-encoded.
fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

struct Ses {
    region: String,
    key: String,
    secret: String,
}

/// An SES failure: the error's `name` as the SDK gives it ("" when it has none).
struct SesErr(String);

impl Ses {
    fn base(&self) -> String {
        std::env::var("AWS_ENDPOINT_URL_SESV2")
            .ok()
            .filter(|v| !v.is_empty())
            .or_else(|| std::env::var("AWS_ENDPOINT_URL").ok().filter(|v| !v.is_empty()))
            .unwrap_or_else(|| format!("https://email.{}.amazonaws.com", self.region))
    }

    /// One signed GET; Ok(parsed JSON) on 2xx, else the error's name.
    async fn get(&self, path: &str) -> Result<Value, SesErr> {
        let base = self.base();
        let href = format!("{}{path}", base.trim_end_matches('/'));
        let url = url::Url::parse(&href).map_err(|_| SesErr(String::new()))?;
        let host = match url.port() {
            Some(p) => format!("{}:{p}", url.host_str().unwrap_or("")),
            None => url.host_str().unwrap_or("").to_string(),
        };
        let amz_date = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let date = &amz_date[..8];
        let payload_hash = hex(&Sha256::digest(b""));
        // Non-S3 services sign the already-encoded path encoded once more.
        let canonical_path = url.path().replace('%', "%25");
        let canonical = format!("GET\n{canonical_path}\n\nhost:{host}\nx-amz-date:{amz_date}\n\nhost;x-amz-date\n{payload_hash}");
        let scope = format!("{date}/{}/ses/aws4_request", self.region);
        let to_sign = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}", hex(&Sha256::digest(canonical.as_bytes())));
        let k = hmac(format!("AWS4{}", self.secret).as_bytes(), date);
        let k = hmac(&k, &self.region);
        let k = hmac(&k, "ses");
        let k = hmac(&k, "aws4_request");
        let signature = hex(&hmac(&k, &to_sign));
        let headers = [
            ("x-amz-date", amz_date.clone()),
            ("authorization", format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders=host;x-amz-date, Signature={signature}", self.key)),
        ];
        let opts = Opts { headers: &headers, timeout: Duration::from_millis(15_000), max_redirects: 0, allow_http: false };
        let f = outside::plain_send("GET", url.as_str(), None, &opts).await.map_err(|_| SesErr("NetworkError".into()))?;
        let status = f.status;
        let error_type = f.res.headers().get("x-amzn-errortype").and_then(|v| v.to_str().ok()).map(str::to_string);
        let bytes = outside::read_capped(f, 1_000_000).await.unwrap_or_default();
        let body = outside::json_of(&bytes);
        if (200..300).contains(&status) {
            return body.ok_or_else(|| SesErr(String::new()));
        }
        let sanitize = |s: &str| {
            let s = s.split(':').next().unwrap_or("");
            s.rsplit('#').next().unwrap_or("").to_string()
        };
        let name = error_type
            .map(|t| sanitize(&t))
            .or_else(|| body.as_ref().and_then(|b| b.get("code").or_else(|| b.get("__type")).and_then(Value::as_str).map(sanitize)))
            .unwrap_or_default();
        Err(SesErr(name))
    }
}

const BAD_KEYS: [&str; 6] = ["UnrecognizedClientException", "InvalidClientTokenId", "SignatureDoesNotMatch", "InvalidSignatureException", "IncompleteSignature", "ExpiredTokenException"];

/// `issueOf`.
fn issue_of(e: &SesErr) -> &'static str {
    if BAD_KEYS.contains(&e.0.as_str()) {
        "bad_keys"
    } else if e.0 == "AccessDeniedException" || e.0 == "AccessDenied" {
        "no_permission"
    } else {
        "unreachable"
    }
}

/// `verified(client, identity)`.
async fn verified(ses: &Ses, identity: &str) -> Result<bool, SesErr> {
    match ses.get(&format!("/v2/email/identities/{}", enc(identity))).await {
        Ok(v) => Ok(v.get("VerifiedForSendingStatus") == Some(&Value::Bool(true))),
        Err(e) if e.0 == "NotFoundException" => Ok(false),
        Err(e) => Err(e),
    }
}

/// `notifications.checkSes`.
pub async fn check_ses(ctx: &Ctx<'_>, _i: In) -> R<V> {
    limit_or_throw(ctx, "notifications-ses-check", 20, 10 * 60_000).await?;
    let row = query_opt_c(ctx, r#"select "notifications" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = row.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let settings = parse_or(zprog!("notification_settings"), &raw, &json!({})).map_err(hand_back)?;
    // `decryptNotificationSettings` opens every provider's blobs: one no key opens makes TS throw.
    for (_, p) in settings.get("providers").and_then(Value::as_object).cloned().unwrap_or_default() {
        for (_, v) in p.as_object().cloned().unwrap_or_default() {
            let t = v.as_str().unwrap_or("");
            if (t.starts_with("v1.") || t.starts_with("v2.")) && !matches!(crate::crypto::decrypt_secret(t, ctx.keys), Ok(Some(_))) {
                return Err(hand_back("a notification secret no key opens"));
            }
        }
    }
    let Some(ses) = settings.get("providers").and_then(|p| p.get("ses")).and_then(Value::as_object) else { return Ok(V::Null) };
    let mut cfg = serde_json::Map::new();
    for (k, v) in ses {
        let t = v.as_str().unwrap_or("");
        let plain = if t.starts_with("v1.") || t.starts_with("v2.") {
            match crate::crypto::decrypt_secret(t, ctx.keys) {
                Ok(Some(p)) => p,
                Ok(None) => return Err(hand_back("ses secret no key opens")),
                Err(w) => return Err(hand_back(w)),
            }
        } else {
            t.to_string()
        };
        cfg.insert(k.clone(), json!(plain));
    }
    if !super::kit_batch15::provider_errors("ses", &cfg)?.is_empty() {
        return Ok(V::J(json!({ "errors": ["bad_keys"], "warnings": [] })));
    }
    let g = |k: &str| cfg.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let region = g("region");
    if !region.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
        return Err(hand_back("ses region the SDK may refuse"));
    }
    let from = g("fromEmail");
    let set = super::mo_values::js_trim(&g("configurationSetName")).to_string();
    let client = Ses { region, key: g("accessKeyId"), secret: g("secretAccessKey") };
    let mut errors: Vec<&str> = vec![];
    let mut warnings: Vec<&str> = vec![];
    match client.get("/v2/email/account").await {
        Ok(a) => {
            if a.get("SendingEnabled") == Some(&Value::Bool(false)) {
                errors.push("sending_paused");
            }
            if a.get("ProductionAccessEnabled") == Some(&Value::Bool(false)) {
                warnings.push("sandbox");
            }
        }
        Err(e) => return Ok(V::J(json!({ "errors": [issue_of(&e)], "warnings": warnings }))),
    }
    let domain = from.split('@').nth(1).unwrap_or("").to_string();
    let ok = match verified(&client, &from).await {
        Ok(true) => Ok(true),
        Ok(false) if domain.is_empty() => Ok(false),
        Ok(false) => verified(&client, &domain).await,
        Err(e) => Err(e),
    };
    match ok {
        Ok(true) => {}
        Ok(false) => errors.push("from_not_verified"),
        Err(e) => errors.push(issue_of(&e)),
    }
    if !set.is_empty() {
        if let Err(e) = client.get(&format!("/v2/email/configuration-sets/{}", enc(&set))).await {
            errors.push(if e.0 == "NotFoundException" { "config_set_missing" } else { issue_of(&e) });
        }
    }
    let mut seen: Vec<&str> = vec![];
    for e in errors {
        if !seen.contains(&e) {
            seen.push(e);
        }
    }
    Ok(V::J(json!({ "errors": seen, "warnings": warnings })))
}

#[cfg(test)]
mod tests {
    #[test]
    fn encodes_like_the_sdk() {
        assert_eq!(super::enc("shop@example.test"), "shop%40example.test");
        assert_eq!(super::enc("a(b)!*'"), "a%28b%29%21%2A%27");
    }
}
