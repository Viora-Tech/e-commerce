//! Amazon SES v2 `SendEmail` from Rust, the request `@aws-sdk/client-sesv2` makes for
//! `SesChannel.sendMarketing` / `send` (packages/notifications-ses/src/ses.ts): the same JSON body,
//! field for field, signed with AWS Signature Version 4. Also the platform account from env
//! (`platformEmailFromEnv`, packages/core/src/sender-email/platform.ts), SES only.
//!
//! `SES_ENDPOINT` points it elsewhere (tests: a fake server); unset, it is
//! `https://email.<region>.amazonaws.com`.

use chrono::Utc;
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value as Json};
use sha2::{Digest, Sha256};

#[derive(Clone, Debug)]
pub struct SesConfig {
    pub region: String,
    pub access_key_id: String,
    pub secret_access_key: String,
    pub from_email: String,
    pub from_name: Option<String>,
    pub reply_to: Option<String>,
    pub configuration_set: Option<String>,
    /// `EmailTags`, in insertion order (`store-id` for store sends).
    pub tags: Vec<(String, String)>,
    /// The id the notification row records (`platform_email` for the platform account).
    pub channel_id: String,
}

/// `SendResult`: `{ ok: true, providerRef }` or `{ ok: false, error }`.
#[derive(Clone, Debug, PartialEq)]
pub enum SendResult {
    Sent(String),
    Failed(String),
}

/// `cleanDisplayName`.
pub fn clean_display_name(name: &str) -> String {
    let swapped: String = name.chars().map(|c| if matches!(c, '\r' | '\n' | '\t' | '<' | '>') { ' ' } else { c }).collect();
    let squashed = swapped.split_whitespace().collect::<Vec<_>>().join(" ");
    // JS `slice(0, 100)` counts UTF-16 units.
    let mut out = String::new();
    let mut units = 0;
    for c in squashed.chars() {
        units += c.len_utf16();
        if units > 100 {
            break;
        }
        out.push(c);
    }
    out
}

/// `formatMailbox`.
pub fn format_mailbox(name: Option<&str>, email: &str) -> String {
    let clean = name.map(clean_display_name).unwrap_or_default();
    if clean.is_empty() {
        return email.to_string();
    }
    if !clean.is_ascii() {
        use base64::Engine;
        return format!("=?UTF-8?B?{}?= <{email}>", base64::engine::general_purpose::STANDARD.encode(clean.as_bytes()));
    }
    let bare = clean.chars().all(|c| c.is_ascii_alphanumeric() || "!#$%&'*+-/=?^_`{|}~ ".contains(c));
    if bare {
        return format!("{clean} <{email}>");
    }
    let quoted: String = clean.chars().flat_map(|c| if c == '"' || c == '\\' { vec!['\\', c] } else { vec![c] }).collect();
    format!("\"{quoted}\" <{email}>")
}

fn tag_safe(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'@' | b'-'))
}

/// The JSON body the SDK sends for a simple message, keys in the order `@aws-sdk/client-sesv2`
/// writes them (seen on the wire by tools/parity: Content, FromEmailAddress, Destination,
/// EmailTags, ConfigurationSetName; Subject before Body, Text before Html, Data before Charset).
/// Not yet seen on the wire: where ReplyToAddresses and Headers go (guessed after Destination /
/// after Body); AWS reads JSON by name, so only byte-for-byte parity would notice.
/// A file on an email (`Attachment` of packages/notifications), its bytes already base64.
#[derive(Debug, Clone, PartialEq)]
pub struct Attachment {
    pub filename: String,
    pub content_type: String,
    pub content_base64: String,
}

pub fn send_email_body(cfg: &SesConfig, to: &str, subject: &str, text: &str, html: &str, headers: &[(String, String)]) -> Json {
    send_email_body_with(cfg, to, subject, text, html, headers, &[])
}

/// `SendEmailCommand` as the AWS SDK serialises it; files ride on the simple message
/// (`SesChannel.send`): members in the SDK schema's order (RawContent, FileName,
/// ContentDisposition, ContentTransferEncoding, ContentType).
pub fn send_email_body_with(cfg: &SesConfig, to: &str, subject: &str, text: &str, html: &str, headers: &[(String, String)], attachments: &[Attachment]) -> Json {
    let part = |data: &str| json!({ "Data": data, "Charset": "UTF-8" });
    let mut simple = Map::new();
    simple.insert("Subject".into(), part(subject));
    simple.insert("Body".into(), json!({ "Text": part(text), "Html": part(html) }));
    if !headers.is_empty() {
        simple.insert("Headers".into(), Json::Array(headers.iter().map(|(n, v)| json!({ "Name": n, "Value": v })).collect()));
    }
    if !attachments.is_empty() {
        let files = attachments
            .iter()
            .map(|f| {
                json!({
                    "RawContent": f.content_base64,
                    "FileName": f.filename,
                    "ContentDisposition": "ATTACHMENT",
                    "ContentTransferEncoding": "BASE64",
                    "ContentType": f.content_type,
                })
            })
            .collect();
        simple.insert("Attachments".into(), Json::Array(files));
    }
    let mut body = Map::new();
    body.insert("Content".into(), json!({ "Simple": Json::Object(simple) }));
    body.insert("FromEmailAddress".into(), json!(format_mailbox(cfg.from_name.as_deref(), &cfg.from_email)));
    body.insert("Destination".into(), json!({ "ToAddresses": [to] }));
    if let Some(r) = &cfg.reply_to {
        body.insert("ReplyToAddresses".into(), json!([r]));
    }
    let tags: Vec<Json> = cfg.tags.iter().filter(|(n, v)| tag_safe(n) && tag_safe(v)).map(|(n, v)| json!({ "Name": n, "Value": v })).collect();
    if !tags.is_empty() {
        body.insert("EmailTags".into(), Json::Array(tags));
    }
    if let Some(set) = &cfg.configuration_set {
        body.insert("ConfigurationSetName".into(), json!(set));
    }
    Json::Object(body)
}

type HmacSha256 = Hmac<Sha256>;

fn hmac(key: &[u8], data: &str) -> Vec<u8> {
    let mut m = HmacSha256::new_from_slice(key).expect("hmac key");
    m.update(data.as_bytes());
    m.finalize().into_bytes().to_vec()
}

fn sha_hex(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}

/// SigV4 headers for one POST (host, x-amz-date, x-amz-content-sha256, authorization).
pub fn sign(cfg: &SesConfig, host: &str, path: &str, body: &[u8], amz_date: &str) -> Vec<(String, String)> {
    sign_request(&cfg.region, &cfg.access_key_id, &cfg.secret_access_key, "POST", host, path, body, true, amz_date)
}

/// SigV4 headers for any SES v2 call: `content-type: application/json` is signed only when the
/// call sends one (GET and DELETE send no body).
#[allow(clippy::too_many_arguments)]
pub fn sign_request(region: &str, key: &str, secret: &str, method: &str, host: &str, path: &str, body: &[u8], json_body: bool, amz_date: &str) -> Vec<(String, String)> {
    let date = &amz_date[..8];
    let payload_hash = sha_hex(body);
    let ct = if json_body { "content-type:application/json\n" } else { "" };
    let canonical_headers = format!("{ct}host:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n");
    let signed = if json_body { "content-type;host;x-amz-content-sha256;x-amz-date" } else { "host;x-amz-content-sha256;x-amz-date" };
    let canonical = format!("{method}\n{path}\n\n{canonical_headers}\n{signed}\n{payload_hash}");
    let scope = format!("{date}/{region}/ses/aws4_request");
    let to_sign = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}", sha_hex(canonical.as_bytes()));
    let k = hmac(format!("AWS4{secret}").as_bytes(), date);
    let k = hmac(&k, region);
    let k = hmac(&k, "ses");
    let k = hmac(&k, "aws4_request");
    let signature = hex::encode(hmac(&k, &to_sign));
    vec![
        ("host".into(), host.into()),
        ("x-amz-date".into(), amz_date.into()),
        ("x-amz-content-sha256".into(), payload_hash),
        ("authorization".into(), format!("AWS4-HMAC-SHA256 Credential={key}/{scope}, SignedHeaders={signed}, Signature={signature}")),
    ]
}

/// One `SendEmail` call. Errors read like the SDK's: the service's `message`, else the HTTP status.
pub async fn send(http: &reqwest::Client, cfg: &SesConfig, to: &str, subject: &str, text: &str, html: &str, headers: &[(String, String)]) -> SendResult {
    send_with(http, cfg, to, subject, text, html, headers, &[]).await
}

#[allow(clippy::too_many_arguments)]
pub async fn send_with(http: &reqwest::Client, cfg: &SesConfig, to: &str, subject: &str, text: &str, html: &str, headers: &[(String, String)], attachments: &[Attachment]) -> SendResult {
    if to.is_empty() {
        return SendResult::Failed("recipient has no email".into());
    }
    let base = std::env::var("SES_ENDPOINT").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| format!("https://email.{}.amazonaws.com", cfg.region));
    let base = base.trim_end_matches('/');
    let path = "/v2/email/outbound-emails";
    let host = base.split("://").nth(1).unwrap_or(base).split('/').next().unwrap_or("").to_string();
    let body = serde_json::to_vec(&send_email_body_with(cfg, to, subject, text, html, headers, attachments)).unwrap_or_default();
    let amz_date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let mut req = http.post(format!("{base}{path}")).header("content-type", "application/json").timeout(std::time::Duration::from_secs(15));
    for (k, v) in sign(cfg, &host, path, &body, &amz_date) {
        if k != "host" {
            req = req.header(k, v);
        }
    }
    match req.body(body).send().await {
        Ok(res) => {
            let status = res.status().as_u16();
            let parsed: Json = res.json().await.unwrap_or(Json::Null);
            if (200..300).contains(&status) {
                match parsed.get("MessageId").and_then(Json::as_str) {
                    Some(id) => SendResult::Sent(id.to_string()),
                    None => SendResult::Failed("SES returned no MessageId".into()),
                }
            } else {
                let msg = parsed.get("message").or_else(|| parsed.get("Message")).and_then(Json::as_str).map(String::from);
                SendResult::Failed(msg.unwrap_or_else(|| format!("UnknownError (HTTP {status})")))
            }
        }
        Err(e) => SendResult::Failed(e.to_string()),
    }
}

/// The platform account (`getPlatformEmail().transport`) for one store: `None` when the provider
/// is `dev` (development: nothing is sent). Only the SES provider without a fallback is ported;
/// Resend (as provider or fallback) is refused so such a setup keeps the job on TS.
pub fn platform_ses(store_id: &str) -> anyhow::Result<Option<SesConfig>> {
    let env = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    let provider = env("SENDER_EMAIL_PROVIDER").unwrap_or_else(|| "dev".into());
    if provider == "dev" {
        return Ok(None);
    }
    if provider != "ses" {
        anyhow::bail!("worker-rs sends platform email through SES only (SENDER_EMAIL_PROVIDER={provider})");
    }
    let fallback = env("SENDER_EMAIL_FALLBACK").unwrap_or_else(|| "none".into());
    if fallback != "none" && fallback != "ses" {
        anyhow::bail!("worker-rs has no email fallback (SENDER_EMAIL_FALLBACK={fallback})");
    }
    let (Some(region), Some(key), Some(secret)) = (env("SES_REGION"), env("SES_ACCESS_KEY_ID"), env("SES_SECRET_ACCESS_KEY")) else {
        anyhow::bail!("SENDER_EMAIL_PROVIDER=ses needs SES_REGION, SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY");
    };
    let Some(from) = env("PLATFORM_EMAIL_FROM") else { anyhow::bail!("SENDER_EMAIL_PROVIDER=ses needs PLATFORM_EMAIL_FROM") };
    Ok(Some(SesConfig {
        region,
        access_key_id: key,
        secret_access_key: secret,
        from_email: from,
        from_name: Some(env("PLATFORM_EMAIL_NAME").unwrap_or_else(|| crate::jobs::BRAND_NAME.into())),
        reply_to: None,
        configuration_set: env("SES_CONFIGURATION_SET"),
        tags: vec![("store-id".into(), store_id.into())],
        channel_id: "platform_email".into(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mailbox_like_ts() {
        assert_eq!(format_mailbox(Some("Waimers"), "a@b.in"), "Waimers <a@b.in>");
        assert_eq!(format_mailbox(Some("A \"B\""), "a@b.in"), "\"A \\\"B\\\"\" <a@b.in>");
        assert_eq!(format_mailbox(Some("x\n<y>"), "a@b.in"), "x y <a@b.in>");
        assert_eq!(format_mailbox(Some("वाइमर्स"), "a@b.in"), "=?UTF-8?B?4KS14KS+4KSH4KSu4KSw4KWN4KS4?= <a@b.in>");
        assert_eq!(format_mailbox(Some("  "), "a@b.in"), "a@b.in");
        assert_eq!(format_mailbox(Some("Shop (India)"), "a@b.in"), "\"Shop (India)\" <a@b.in>");
    }
}
