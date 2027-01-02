//! The store's sending channels as TS `storeNotificationChannels` builds them
//! (packages/core/src/sender-email/channels.ts), the transport half: what one channel sends and
//! how. Copied from worker-rs (`apps/worker-rs/src/deliver.rs`, `ses.rs`) and made to take its
//! addresses from [`Endpoints`] so tests send to local fakes only.
//!
//! - Amazon SES v2 `SendEmail` (`SesChannel.send` / `sendMarketing`, packages/notifications-ses):
//!   the JSON body field for field, SigV4. The SDK's own retries (3 attempts on throttling, 5xx and
//!   network errors) are repeated; `retryable` as `sesRetryable` decides it.
//! - Resend `POST /emails` (`ResendChannel`, packages/notifications-resend).
//! - `withFallback` (packages/notifications/src/fallback.ts): the second transport only after a
//!   retryable failure; its id prefixes the reference.
//! - WhatsApp Cloud API (`WhatsappChannel.send`): the exact `JSON.stringify` body, the Graph errors.
//! - The platform account from env (`platformEmailFromEnv`) and `chooseSender`.
//! - The suppression guard's refusal (`suppressedError`).
//!
//! The procedures that read the store (settings, sender row, suppression list) are in
//! `procs/mail_sends.rs`; rendering is `crate::mail::render_email`.
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::sync::OnceLock;
use std::time::Duration;

/// Where each partner is reached. Production: the real hosts (or the AWS SDK's endpoint env);
/// tests: local fakes.
#[derive(Clone, Debug)]
pub struct Endpoints {
    /// `None`: `https://email.<region>.amazonaws.com`.
    pub ses: Option<String>,
    /// `RESEND_API_URL`.
    pub resend: String,
    /// The Graph base with its version (`graphApi()`).
    pub graph: String,
}

fn env(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.trim().is_empty())
}

/// `http://127.0.0.1:…`, `http://localhost:…` or `http://[::1]:…`.
pub fn is_loopback(url: &str) -> bool {
    let Some((_, rest)) = url.split_once("://") else { return false };
    let host_port = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = if let Some(h) = host_port.strip_prefix('[') { h.split(']').next().unwrap_or("") } else { host_port.split(':').next().unwrap_or("") };
    matches!(host.to_ascii_lowercase().as_str(), "127.0.0.1" | "localhost" | "::1")
}

/// A test address from `var`; with `NODE_ENV=production` only a loopback one is taken, so a stray
/// variable on the live server never sends a store's keys elsewhere (`testBaseUrl`).
fn test_base(var: &str) -> Option<String> {
    let v = env(var)?;
    let production = std::env::var("NODE_ENV").is_ok_and(|e| e == "production");
    (!production || is_loopback(&v)).then(|| v.trim_end_matches('/').to_string())
}

impl Endpoints {
    pub fn from_env() -> Endpoints {
        Endpoints {
            // The AWS SDK reads these itself, in TS too.
            ses: env("AWS_ENDPOINT_URL_SESV2").or_else(|| env("AWS_ENDPOINT_URL")).map(|s| s.trim_end_matches('/').to_string()),
            resend: test_base("RESEND_API_URL").unwrap_or_else(|| "https://api.resend.com".into()),
            graph: match test_base("META_GRAPH_BASE_URL") {
                Some(b) => format!("{b}/v26.0"),
                None => "https://graph.facebook.com/v26.0".into(),
            },
        }
    }
}

/// Every request made with it sends a message (SES, Resend, WhatsApp): marked for `sent_out`.
fn http() -> &'static reqwest::Client {
    crate::procs::sent_out::mark();
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(15)).build().unwrap_or_default())
}

/// `SendResult`: the provider's reference, or the error and whether another provider may try.
#[derive(Clone, Debug, PartialEq)]
pub enum Sent {
    Ok(String),
    Err { error: String, retryable: bool },
}

impl Sent {
    fn fail(error: impl Into<String>) -> Sent {
        Sent::Err { error: error.into(), retryable: false }
    }
    pub fn ok(&self) -> bool {
        matches!(self, Sent::Ok(_))
    }
    pub fn error(&self) -> Option<&str> {
        match self {
            Sent::Ok(_) => None,
            Sent::Err { error, .. } => Some(error),
        }
    }
    /// `isSuppressed`.
    pub fn suppressed(&self) -> bool {
        self.error().is_some_and(|e| e.starts_with(SUPPRESSED_PREFIX))
    }
    /// (status, provider_ref, error) for a `notification` row (`sendStatus`).
    pub fn row(&self) -> (&'static str, Option<&str>, Option<&str>) {
        match self {
            Sent::Ok(r) => ("sent", Some(r), None),
            Sent::Err { error, .. } if error.starts_with(SUPPRESSED_PREFIX) => ("skipped", None, Some(error)),
            Sent::Err { error, .. } => ("failed", None, Some(error)),
        }
    }
}

// ---- suppression guard ----------------------------------------------------------------------------

pub const SUPPRESSED_PREFIX: &str = "suppressed:";

/// Sign-in codes and links always go (`ALWAYS_SEND`).
pub fn always_sends(template: &str) -> bool {
    matches!(template, "login_code" | "login_link")
}

/// `suppressedError(reason).error`.
pub fn suppressed_error(reason: &str) -> String {
    let why = match reason {
        "hard_bounce" => "this address bounced",
        "soft_bounces" => "this address kept bouncing",
        "complaint" => "this address marked the store\u{2019}s email as spam",
        other => other,
    };
    format!("{SUPPRESSED_PREFIX} {reason}: not sent because {why} (Allow again on the customer page)")
}

/// The reason an address is on the list (`email.trim().toLowerCase()`), if it is.
pub fn suppression_for<'a>(list: &'a [(String, String)], email: &str) -> Option<&'a str> {
    let key = crate::mail::js::trim(email).to_lowercase();
    list.iter().find(|(e, _)| *e == key).map(|(_, r)| r.as_str())
}

// ---- mailboxes ------------------------------------------------------------------------------------

/// `cleanDisplayName` + `formatMailbox`.
pub fn format_mailbox(name: Option<&str>, email: &str) -> String {
    let swapped: String = name.unwrap_or("").chars().map(|c| if matches!(c, '\r' | '\n' | '\t' | '<' | '>') { ' ' } else { c }).collect();
    let squashed = swapped.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut clean = String::new();
    let mut units = 0;
    for c in squashed.chars() {
        units += c.len_utf16();
        if units > 100 {
            break;
        }
        clean.push(c);
    }
    if clean.is_empty() {
        return email.to_string();
    }
    if !clean.is_ascii() {
        use base64::Engine;
        return format!("=?UTF-8?B?{}?= <{email}>", base64::engine::general_purpose::STANDARD.encode(clean.as_bytes()));
    }
    if clean.chars().all(|c| c.is_ascii_alphanumeric() || "!#$%&'*+-/=?^_`{|}~ ".contains(c)) {
        return format!("{clean} <{email}>");
    }
    let quoted: String = clean.chars().flat_map(|c| if c == '"' || c == '\\' { vec!['\\', c] } else { vec![c] }).collect();
    format!("\"{quoted}\" <{email}>")
}

#[derive(Clone, Debug, PartialEq)]
pub struct Mailbox {
    pub from_email: String,
    pub from_name: Option<String>,
    pub reply_to: Option<String>,
}

// ---- transports -----------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
pub struct SesKeys {
    pub region: String,
    pub key: String,
    pub secret: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Transport {
    Ses { keys: SesKeys, mailbox: Mailbox, config_set: Option<String>, tags: Vec<(String, String)> },
    Resend { key: String, mailbox: Mailbox },
}

/// One email channel: its id in the notification log, and the fallback (`withFallback`).
#[derive(Clone, Debug, PartialEq)]
pub struct EmailChannel {
    pub id: String,
    pub primary: Transport,
    pub fallback: Option<(String, Transport)>,
}

/// An email ready to go.
#[derive(Clone, Debug, PartialEq)]
pub struct Body {
    pub subject: String,
    pub text: String,
    pub html: String,
}

/// `send` (a transactional template, its id for Resend's tag) or `sendMarketing`.
#[derive(Clone, Copy, Debug)]
pub enum Kind<'a> {
    Template(&'a str),
    Marketing,
}

/// `channel.send` / `channel.sendMarketing` for an email channel (suppression already checked).
pub async fn send_email(ep: &Endpoints, ch: &EmailChannel, to: &str, body: &Body, kind: Kind<'_>) -> Sent {
    if to.is_empty() {
        return Sent::fail("recipient has no email");
    }
    let first = send_via(ep, &ch.primary, to, body, kind).await;
    let Some((id, second)) = &ch.fallback else { return first };
    let (e1, retry) = match &first {
        Sent::Ok(_) => return first,
        Sent::Err { error, retryable } => (error.clone(), *retryable),
    };
    if !retry {
        return first;
    }
    match send_via(ep, second, to, body, kind).await {
        Sent::Ok(r) => Sent::Ok(format!("{id}:{r}")),
        Sent::Err { error, retryable } => Sent::Err { error: format!("{e1}; fallback {id}: {error}"), retryable },
    }
}

async fn send_via(ep: &Endpoints, t: &Transport, to: &str, body: &Body, kind: Kind<'_>) -> Sent {
    match t {
        Transport::Ses { .. } => {
            // The SDK's standard retry: up to 3 attempts for throttling, 5xx and network errors.
            let mut attempt = 0;
            loop {
                attempt += 1;
                let r = ses_once(ep, t, to, body).await;
                match &r {
                    Sent::Err { retryable: true, .. } if attempt < 3 => tokio::time::sleep(Duration::from_millis(100 << (attempt - 1))).await,
                    _ => return r,
                }
            }
        }
        Transport::Resend { key, mailbox } => resend_once(ep, key, mailbox, to, body, kind).await,
    }
}

fn tag_safe(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'@' | b'-'))
}

/// The `SendEmailCommand` body as the AWS SDK writes it (key order seen on the wire by
/// worker-rs's parity tool).
pub fn ses_body(t: &Transport, to: &str, b: &Body) -> Value {
    let Transport::Ses { mailbox, config_set, tags, .. } = t else { return Value::Null };
    let part = |d: &str| json!({ "Data": d, "Charset": "UTF-8" });
    let mut out = Map::new();
    out.insert("Content".into(), json!({ "Simple": { "Subject": part(&b.subject), "Body": { "Text": part(&b.text), "Html": part(&b.html) } } }));
    out.insert("FromEmailAddress".into(), json!(format_mailbox(mailbox.from_name.as_deref(), &mailbox.from_email)));
    out.insert("Destination".into(), json!({ "ToAddresses": [to] }));
    if let Some(r) = mailbox.reply_to.as_deref().filter(|r| !r.is_empty()) {
        out.insert("ReplyToAddresses".into(), json!([r]));
    }
    let tags: Vec<Value> = tags.iter().filter(|(n, v)| tag_safe(n) && tag_safe(v)).map(|(n, v)| json!({ "Name": n, "Value": v })).collect();
    if !tags.is_empty() {
        out.insert("EmailTags".into(), Value::Array(tags));
    }
    if let Some(set) = config_set {
        out.insert("ConfigurationSetName".into(), json!(set));
    }
    Value::Object(out)
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn hmac(key: &[u8], data: &str) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(key).expect("hmac key");
    m.update(data.as_bytes());
    m.finalize().into_bytes().to_vec()
}

/// SigV4 headers for `POST <path>` with a JSON body.
pub fn sigv4(k: &SesKeys, host: &str, path: &str, body: &[u8], amz_date: &str) -> Vec<(String, String)> {
    let date = &amz_date[..8];
    let payload_hash = hex(&Sha256::digest(body));
    let canonical_headers = format!("content-type:application/json\nhost:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n");
    let signed = "content-type;host;x-amz-content-sha256;x-amz-date";
    let canonical = format!("POST\n{path}\n\n{canonical_headers}\n{signed}\n{payload_hash}");
    let scope = format!("{date}/{}/ses/aws4_request", k.region);
    let to_sign = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}", hex(&Sha256::digest(canonical.as_bytes())));
    let s = hmac(format!("AWS4{}", k.secret).as_bytes(), date);
    let s = hmac(&s, &k.region);
    let s = hmac(&s, "ses");
    let s = hmac(&s, "aws4_request");
    vec![
        ("x-amz-date".into(), amz_date.into()),
        ("x-amz-content-sha256".into(), payload_hash),
        ("authorization".into(), format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed}, Signature={}", k.key, hex(&hmac(&s, &to_sign)))),
    ]
}

/// SES errors that mean the account or the service failed (`PROVIDER_ERRORS`).
const SES_PROVIDER_ERRORS: [&str; 9] = [
    "ThrottlingException",
    "TooManyRequestsException",
    "LimitExceededException",
    "SendingPausedException",
    "AccountSuspendedException",
    "InternalFailure",
    "ServiceUnavailable",
    "ServiceUnavailableException",
    "TimeoutError",
];

async fn ses_once(ep: &Endpoints, t: &Transport, to: &str, b: &Body) -> Sent {
    let Transport::Ses { keys, .. } = t else { return Sent::fail("not SES") };
    let base = ep.ses.clone().unwrap_or_else(|| format!("https://email.{}.amazonaws.com", keys.region));
    let base = base.trim_end_matches('/');
    let path = "/v2/email/outbound-emails";
    let host = base.split("://").nth(1).unwrap_or(base).split('/').next().unwrap_or("").to_string();
    let body = serde_json::to_vec(&ses_body(t, to, b)).unwrap_or_default();
    let amz_date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let mut req = http().post(format!("{base}{path}")).header("content-type", "application/json");
    for (k, v) in sigv4(keys, &host, path, &body, &amz_date) {
        req = req.header(k, v);
    }
    let res = match req.body(body).send().await {
        Ok(r) => r,
        Err(e) => return Sent::Err { error: e.to_string(), retryable: true },
    };
    let status = res.status().as_u16();
    let name_header = res.headers().get("x-amzn-errortype").and_then(|v| v.to_str().ok()).map(|s| s.split(':').next().unwrap_or("").to_string());
    let v: Value = res.json().await.unwrap_or(Value::Null);
    if (200..300).contains(&status) {
        return match v.get("MessageId").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            Some(id) => Sent::Ok(id.to_string()),
            None => Sent::fail("SES returned no MessageId"),
        };
    }
    let body_name = v.get("__type").or_else(|| v.get("code")).and_then(Value::as_str).map(|s| s.rsplit('#').next().unwrap_or(s).to_string());
    let name = name_header.filter(|s| !s.is_empty()).or(body_name).unwrap_or_default();
    let msg = v.get("message").or_else(|| v.get("Message")).and_then(Value::as_str).map(String::from).filter(|m| !m.is_empty());
    let error = msg.unwrap_or_else(|| if name.is_empty() { "UnknownError".into() } else { name.clone() });
    let retryable = status == 429 || status >= 500 || SES_PROVIDER_ERRORS.contains(&name.as_str());
    Sent::Err { error, retryable }
}

/// Resend tag values: ASCII letters, digits, `_` and `-`, at most 256.
fn tag_value(v: &str) -> String {
    v.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).take(256).collect()
}

const RESEND_PROVIDER_ERRORS: [&str; 5] = ["rate_limit_exceeded", "daily_quota_exceeded", "monthly_quota_exceeded", "application_error", "internal_server_error"];

/// The `POST /emails` body (`envelope` then the message fields).
pub fn resend_body(mailbox: &Mailbox, to: &str, b: &Body, kind: Kind<'_>) -> Value {
    let mut o = Map::new();
    o.insert("from".into(), json!(format_mailbox(mailbox.from_name.as_deref(), &mailbox.from_email)));
    o.insert("to".into(), json!([to]));
    if let Some(r) = mailbox.reply_to.as_deref().filter(|r| !r.is_empty()) {
        o.insert("reply_to".into(), json!(r));
    }
    o.insert("subject".into(), json!(b.subject));
    o.insert("html".into(), json!(b.html));
    o.insert("text".into(), json!(b.text));
    let tag = match kind {
        Kind::Template(t) => json!({ "name": "template", "value": tag_value(t) }),
        Kind::Marketing => json!({ "name": "kind", "value": "marketing" }),
    };
    o.insert("tags".into(), json!([tag]));
    Value::Object(o)
}

async fn resend_once(ep: &Endpoints, key: &str, mailbox: &Mailbox, to: &str, b: &Body, kind: Kind<'_>) -> Sent {
    let body = resend_body(mailbox, to, b, kind).to_string();
    let res = http()
        .post(format!("{}/emails", ep.resend.trim_end_matches('/')))
        .header("authorization", format!("Bearer {key}"))
        .header("content-type", "application/json")
        .body(body)
        .send()
        .await;
    let res = match res {
        Ok(r) => r,
        Err(e) => return Sent::Err { error: format!("Resend unreachable: {e}"), retryable: true },
    };
    let status = res.status();
    let code = status.as_u16();
    let v: Value = res.json().await.unwrap_or(Value::Null);
    if status.is_success() {
        return match v.get("id").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            Some(id) => Sent::Ok(id.to_string()),
            None => Sent::fail("Resend returned no id"),
        };
    }
    let name = v.get("name").and_then(Value::as_str).unwrap_or("");
    let detail = v.get("message").and_then(Value::as_str).map(String::from).unwrap_or_else(|| status.canonical_reason().unwrap_or("").to_string());
    let error = format!("Resend {code}{}: {detail}", if name.is_empty() { String::new() } else { format!(" {name}") });
    let retryable = code == 429 || code >= 500 || RESEND_PROVIDER_ERRORS.contains(&name);
    Sent::Err { error, retryable }
}

// ---- WhatsApp -------------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
pub struct WhatsappConfig {
    pub phone_number_id: String,
    pub access_token: String,
    pub template_language: String,
    pub use_text_messages: bool,
}

/// `whatsappFactory.validateConfig`: None when the factory refuses it.
pub fn whatsapp_config(raw: &Map<String, Value>) -> Option<WhatsappConfig> {
    let get = |k: &str| raw.get(k).and_then(Value::as_str).filter(|s| !s.is_empty());
    let id = get("phoneNumberId")?;
    if !id.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let token = get("accessToken")?;
    Some(WhatsappConfig {
        phone_number_id: id.into(),
        access_token: token.into(),
        template_language: get("templateLanguage").map(str::trim).filter(|s| !s.is_empty()).unwrap_or("en").into(),
        use_text_messages: get("useTextMessages") == Some("true"),
    })
}

/// `whatsappTo`: the full number with its country code, digits only.
pub fn whatsapp_to(phone: &str) -> Option<String> {
    let raw = crate::mail::js::trim(phone);
    let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    if digits.is_empty() {
        return None;
    }
    if raw.starts_with('+') {
        return Some(digits);
    }
    let b = digits.as_bytes();
    let indian = (b.len() == 10 && matches!(b[0], b'6'..=b'9')) || (b.len() == 11 && b[0] == b'0' && matches!(b[1], b'6'..=b'9'));
    if indian {
        return Some(format!("91{}", &digits[digits.len() - 10..]));
    }
    Some(digits)
}

/// `WhatsappChannel.post`: one Graph call with the exact body.
pub async fn graph_post(ep: &Endpoints, w: &WhatsappConfig, body: String) -> Sent {
    let url = format!("{}/{}/messages", ep.graph.trim_end_matches('/'), w.phone_number_id);
    let res = http()
        .post(url)
        .header("authorization", format!("Bearer {}", w.access_token))
        .header("content-type", "application/json")
        .body(body)
        .send()
        .await;
    let res = match res {
        Ok(r) => r,
        Err(e) => return Sent::Err { error: e.to_string(), retryable: true },
    };
    let status = res.status().as_u16();
    let parsed: Value = res.json().await.unwrap_or(json!({}));
    if !(200..300).contains(&status) {
        return Sent::fail(parsed.pointer("/error/message").and_then(Value::as_str).map(String::from).unwrap_or_else(|| format!("HTTP {status}")));
    }
    match parsed.pointer("/messages/0/id").and_then(Value::as_str) {
        Some(id) if !id.is_empty() => Sent::Ok(id.into()),
        _ => Sent::fail("no message id in response"),
    }
}

// ---- the store's own SES (`sesFactory`) -----------------------------------------------------------

fn email_ok(s: &str) -> bool {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^[^\s@]+@[^\s@]+\.[^\s@]+$").expect("re")).is_match(s)
}

/// `sesFactory.validateConfig` + `forStore(storeId)`: the store's own SES channel, or None.
pub fn store_ses(raw: &Map<String, Value>, store: &str) -> Option<EmailChannel> {
    let get = |k: &str| raw.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from);
    let (region, key, secret, from) = (get("region")?, get("accessKeyId")?, get("secretAccessKey")?, get("fromEmail")?);
    if !email_ok(&from) {
        return None;
    }
    let trimmed = |k: &str| get(k).map(|s| crate::mail::js::trim(&s).to_string()).filter(|s| !s.is_empty());
    let set = trimmed("configurationSetName");
    let topic = trimmed("eventsTopicArn");
    if set.as_deref().is_some_and(|s| !regex::Regex::new(r"^[A-Za-z0-9_-]{1,64}$").expect("re").is_match(s)) {
        return None;
    }
    if topic.as_deref().is_some_and(|t| !regex::Regex::new(r"^arn:aws:sns:[a-z]{2}(-[a-z]+)+-\d:\d{12}:[A-Za-z0-9_-]{1,256}$").expect("re").is_match(t)) {
        return None;
    }
    if topic.is_some() && set.is_none() {
        return None;
    }
    Some(EmailChannel {
        id: "ses".into(),
        primary: Transport::Ses {
            keys: SesKeys { region, key, secret },
            mailbox: Mailbox { from_email: from, from_name: get("fromName"), reply_to: None },
            config_set: set,
            tags: vec![("store-id".into(), store.into())],
        },
        fallback: None,
    })
}

// ---- the platform account (`platformEmailFromEnv`) and `chooseSender` ----------------------------

#[derive(Clone, Debug, PartialEq)]
pub struct Platform {
    pub provider: String,
    /// `SENDER_EMAIL_FALLBACK` when it is another provider.
    pub fallback: Option<String>,
    pub ses: Option<SesKeys>,
    pub resend_key: Option<String>,
    pub config_set: Option<String>,
    pub from_email: String,
    pub from_name: String,
}

fn plain_email(s: &str) -> bool {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$").expect("email re")).is_match(s)
}

/// `getPlatformEmail()`: Ok(None) for `dev` (no transport); Err(reason) where TS would throw or
/// where this copy is unsure (the caller hands back).
pub fn platform_from_env() -> Result<Option<Platform>, String> {
    let provider = env("SENDER_EMAIL_PROVIDER").unwrap_or_else(|| "dev".into());
    if !["dev", "ses", "resend"].contains(&provider.as_str()) {
        return Err("SENDER_EMAIL_PROVIDER TS refuses".into());
    }
    let fallback = env("SENDER_EMAIL_FALLBACK").unwrap_or_else(|| "none".into());
    if !["none", "ses", "resend"].contains(&fallback.as_str()) {
        return Err("SENDER_EMAIL_FALLBACK TS refuses".into());
    }
    let from = env("PLATFORM_EMAIL_FROM");
    if from.as_deref().is_some_and(|f| !plain_email(f)) {
        return Err("PLATFORM_EMAIL_FROM zod may judge differently".into());
    }
    if provider == "dev" {
        return Ok(None);
    }
    let ses = match (env("SES_REGION"), env("SES_ACCESS_KEY_ID"), env("SES_SECRET_ACCESS_KEY")) {
        (Some(region), Some(key), Some(secret)) => Some(SesKeys { region, key, secret }),
        _ => None,
    };
    let resend_key = env("RESEND_API_KEY");
    let needs = |p: &str| -> Result<(), String> {
        if p == "ses" && ses.is_none() {
            return Err("platform email: ses without SES keys (TS throws)".into());
        }
        if p == "resend" && resend_key.is_none() {
            return Err("platform email: resend without RESEND_API_KEY (TS throws)".into());
        }
        Ok(())
    };
    needs(&provider)?;
    let fallback = (fallback != "none" && fallback != provider).then_some(fallback);
    if let Some(f) = &fallback {
        needs(f)?;
    }
    let Some(from_email) = from else { return Err("platform email without PLATFORM_EMAIL_FROM (TS throws)".into()) };
    if let Some(k) = &ses {
        if !k.region.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
            return Err("SES region the SDK may refuse".into());
        }
    }
    Ok(Some(Platform {
        provider,
        fallback,
        ses,
        resend_key,
        config_set: env("SES_CONFIGURATION_SET"),
        from_email,
        from_name: env("PLATFORM_EMAIL_NAME").unwrap_or_else(|| "Koomerce".into()),
    }))
}

/// The store's `sender_email` row: (display name, email, domain, status).
pub type SenderRow = (Option<String>, String, String, String);

/// `ChosenSender`.
#[derive(Clone, Debug, PartialEq)]
pub struct Chosen {
    pub from_name: String,
    pub from_email: String,
    pub reply_to: Option<String>,
    pub own: bool,
}

/// `chooseSender({ storeName, sender, platform, contactEmail })`.
pub fn choose_sender(store_name: &str, sender: Option<&SenderRow>, p_from_email: &str, p_from_name: &str, contact: Option<&str>) -> Chosen {
    let js_trim = crate::mail::js::trim;
    let display = sender.and_then(|s| s.0.as_deref()).map(js_trim).filter(|s| !s.is_empty());
    let name = display.map(String::from).or_else(|| Some(js_trim(store_name).to_string()).filter(|s| !s.is_empty())).unwrap_or_else(|| p_from_name.to_string());
    let own = sender.is_some_and(|(_, email, domain, status)| status == "verified" && email.to_lowercase().ends_with(&format!("@{}", domain.to_lowercase())));
    if own {
        return Chosen { from_name: name, from_email: sender.map(|s| s.1.clone()).unwrap_or_default(), reply_to: None, own: true };
    }
    // `sender?.email ?? contactEmail ?? undefined`.
    let reply_to = sender.map(|s| s.1.clone()).or_else(|| contact.map(String::from));
    Chosen { from_name: name, from_email: p_from_email.to_string(), reply_to, own: false }
}

/// `transport.channel(sender, { storeId })`.
pub fn platform_channel(p: &Platform, s: &Chosen, store: &str) -> EmailChannel {
    let via = |provider: &str, s: &Chosen| -> Transport {
        let mailbox = Mailbox { from_email: s.from_email.clone(), from_name: Some(s.from_name.clone()), reply_to: s.reply_to.clone() };
        match (provider, &p.ses) {
            ("ses", Some(keys)) => Transport::Ses { keys: keys.clone(), mailbox, config_set: p.config_set.clone(), tags: vec![("store-id".into(), store.into())] },
            _ => Transport::Resend { key: p.resend_key.clone().unwrap_or_default(), mailbox },
        }
    };
    let as_platform = |s: &Chosen| -> Chosen {
        if !s.own {
            return s.clone();
        }
        Chosen { from_name: s.from_name.clone(), from_email: p.from_email.clone(), reply_to: Some(s.from_email.clone()), own: false }
    };
    let id = "platform_email".to_string();
    if s.own && p.ses.is_some() {
        let primary = via("ses", s);
        let fallback = p.fallback.as_ref().map(|_| ("resend".to_string(), via("resend", &as_platform(s))));
        return EmailChannel { id, primary, fallback };
    }
    let s = as_platform(s);
    let primary = via(&p.provider, &s);
    let fallback = p.fallback.as_ref().map(|f| (f.clone(), via(f, &s)));
    EmailChannel { id, primary, fallback }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::routing::post;
    use std::sync::{Arc, Mutex};

    type Seen = Arc<Mutex<Vec<(String, String)>>>;

    /// A local fake answering every POST with `status` and `body`, recording (path, body).
    async fn fake(status: u16, body: &'static str) -> (String, Seen) {
        let seen: Seen = Arc::new(Mutex::new(vec![]));
        let s2 = seen.clone();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new().fallback(post(move |uri: axum::http::Uri, b: String| {
            let s = s2.clone();
            async move {
                s.lock().unwrap().push((uri.path().to_string(), b));
                (axum::http::StatusCode::from_u16(status).unwrap(), [("content-type", "application/json")], body)
            }
        }));
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        (origin, seen)
    }

    fn body() -> Body {
        Body { subject: "Hi".into(), text: "t".into(), html: "<p>h</p>".into() }
    }

    fn platform(provider: &str, fallback: Option<&str>) -> Platform {
        Platform {
            provider: provider.into(),
            fallback: fallback.map(String::from),
            ses: Some(SesKeys { region: "ap-south-1".into(), key: "AK".into(), secret: "SK".into() }),
            resend_key: Some("re_x".into()),
            config_set: Some("events".into()),
            from_email: "no-reply@mail.koomerce.app".into(),
            from_name: "Koomerce".into(),
        }
    }

    #[test]
    fn mailboxes_and_senders_like_ts() {
        assert_eq!(format_mailbox(Some("Waimers"), "a@b.in"), "Waimers <a@b.in>");
        assert_eq!(format_mailbox(Some("Shop (India)"), "a@b.in"), "\"Shop (India)\" <a@b.in>");
        assert_eq!(format_mailbox(Some("  "), "a@b.in"), "a@b.in");
        let row: SenderRow = (None, "hi@waimers.in".into(), "waimers.in".into(), "verified".into());
        let c = choose_sender(" Waimers ", Some(&row), "p@x.in", "Koomerce", Some("c@x.in"));
        assert_eq!((c.from_name.as_str(), c.from_email.as_str(), c.reply_to.clone(), c.own), ("Waimers", "hi@waimers.in", None, true));
        let pending: SenderRow = (Some(" Team ".into()), "hi@waimers.in".into(), "waimers.in".into(), "pending".into());
        let c = choose_sender("W", Some(&pending), "p@x.in", "Koomerce", Some("c@x.in"));
        assert_eq!((c.from_name.as_str(), c.from_email.as_str(), c.reply_to.as_deref(), c.own), ("Team", "p@x.in", Some("hi@waimers.in"), false));
        let c = choose_sender("", None, "p@x.in", "Koomerce", Some("c@x.in"));
        assert_eq!((c.from_name.as_str(), c.reply_to.as_deref()), ("Koomerce", Some("c@x.in")));
    }

    #[test]
    fn platform_channels_like_platform_email_from_env() {
        let own = Chosen { from_name: "W".into(), from_email: "hi@w.in".into(), reply_to: None, own: true };
        let ch = platform_channel(&platform("resend", Some("ses")), &own, "s1");
        assert!(matches!(&ch.primary, Transport::Ses { mailbox, .. } if mailbox.from_email == "hi@w.in"));
        let (fid, ft) = ch.fallback.clone().unwrap();
        assert_eq!(fid, "resend");
        assert!(matches!(&ft, Transport::Resend { mailbox, .. } if mailbox.from_email == "no-reply@mail.koomerce.app" && mailbox.reply_to.as_deref() == Some("hi@w.in")));
        let ch = platform_channel(&platform("ses", None), &own, "s1");
        assert!(ch.fallback.is_none());
        let shared = Chosen { from_name: "W".into(), from_email: "no-reply@mail.koomerce.app".into(), reply_to: Some("c@w.in".into()), own: false };
        let ch = platform_channel(&platform("resend", Some("ses")), &shared, "s1");
        assert!(matches!(ch.primary, Transport::Resend { .. }));
        assert_eq!(ch.fallback.as_ref().map(|f| f.0.as_str()), Some("ses"));
    }

    #[test]
    fn ses_body_keys_in_sdk_order() {
        let ch = platform_channel(&platform("ses", None), &Chosen { from_name: "W".into(), from_email: "p@x.in".into(), reply_to: Some("r@x.in".into()), own: false }, "store-1");
        let b = serde_json::to_string(&ses_body(&ch.primary, "a@b.in", &body())).unwrap();
        assert_eq!(
            b,
            r#"{"Content":{"Simple":{"Subject":{"Data":"Hi","Charset":"UTF-8"},"Body":{"Text":{"Data":"t","Charset":"UTF-8"},"Html":{"Data":"<p>h</p>","Charset":"UTF-8"}}}},"FromEmailAddress":"W <p@x.in>","Destination":{"ToAddresses":["a@b.in"]},"ReplyToAddresses":["r@x.in"],"EmailTags":[{"Name":"store-id","Value":"store-1"}],"ConfigurationSetName":"events"}"#
        );
    }

    #[test]
    fn whatsapp_numbers_and_suppression() {
        assert_eq!(whatsapp_to("9876543210").as_deref(), Some("919876543210"));
        assert_eq!(whatsapp_to("+44 7700 900123").as_deref(), Some("447700900123"));
        assert_eq!(whatsapp_to(" abc "), None);
        let list = vec![("a@b.in".to_string(), "hard_bounce".to_string())];
        assert_eq!(suppression_for(&list, " A@B.in "), Some("hard_bounce"));
        let e = suppressed_error("hard_bounce");
        assert!(e.starts_with("suppressed: hard_bounce: not sent because this address bounced"));
        assert_eq!(Sent::Err { error: e, retryable: false }.row().0, "skipped");
    }

    #[tokio::test]
    async fn ses_failure_falls_back_to_resend_on_local_fakes() {
        let (ses, ses_seen) = fake(503, r#"{"message":"down"}"#).await;
        let (resend, resend_seen) = fake(200, r#"{"id":"re_1"}"#).await;
        let ep = Endpoints { ses: Some(ses), resend, graph: "http://127.0.0.1:9".into() };
        let ch = platform_channel(&platform("ses", Some("resend")), &Chosen { from_name: "W".into(), from_email: "p@x.in".into(), reply_to: None, own: false }, "s");
        let r = send_email(&ep, &ch, "a@b.in", &body(), Kind::Template("order_placed")).await;
        assert_eq!(r, Sent::Ok("resend:re_1".into()));
        assert_eq!(ses_seen.lock().unwrap().len(), 3, "the SDK's three attempts");
        let sent = resend_seen.lock().unwrap();
        assert_eq!(sent[0].0, "/emails");
        let v: Value = serde_json::from_str(&sent[0].1).unwrap();
        assert_eq!(v["tags"], json!([{ "name": "template", "value": "order_placed" }]));
    }

    #[tokio::test]
    async fn refused_message_never_falls_back() {
        let (ses, _) = fake(400, r#"{"message":"Email address is not verified."}"#).await;
        let (resend, resend_seen) = fake(200, r#"{"id":"re_1"}"#).await;
        let ep = Endpoints { ses: Some(ses), resend, graph: "http://127.0.0.1:9".into() };
        let ch = platform_channel(&platform("ses", Some("resend")), &Chosen { from_name: "W".into(), from_email: "p@x.in".into(), reply_to: None, own: false }, "s");
        let r = send_email(&ep, &ch, "a@b.in", &body(), Kind::Marketing).await;
        assert_eq!(r, Sent::Err { error: "Email address is not verified.".into(), retryable: false });
        assert!(resend_seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn whatsapp_post_on_a_local_fake() {
        let (graph, seen) = fake(200, r#"{"messages":[{"id":"wamid.1"}]}"#).await;
        let ep = Endpoints { ses: None, resend: "http://127.0.0.1:9".into(), graph: format!("{graph}/v26.0") };
        let w = WhatsappConfig { phone_number_id: "123".into(), access_token: "t".into(), template_language: "en".into(), use_text_messages: false };
        assert_eq!(graph_post(&ep, &w, "{}".into()).await, Sent::Ok("wamid.1".into()));
        assert_eq!(seen.lock().unwrap()[0].0, "/v26.0/123/messages");
        let (bad, _) = fake(400, r#"{"error":{"message":"Template name does not exist"}}"#).await;
        let ep = Endpoints { graph: format!("{bad}/v26.0"), ..ep };
        assert_eq!(graph_post(&ep, &w, "{}".into()).await.error(), Some("Template name does not exist"));
    }
}
