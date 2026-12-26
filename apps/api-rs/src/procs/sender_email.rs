//! Settings → Notifications → Sender email (`notifications.senderEmail`, `setSenderEmail`,
//! `checkSenderEmail`, `removeSenderEmail`; packages/api/src/routers/notifications.ts,
//! services/sender-email.service.ts, core/src/sender-email/{service,client,platform,dev-provider}.ts
//! and notifications-ses/src/identity.ts).
//!
//! The platform account comes from env like `platformEmailFromEnv`: `SENDER_EMAIL_PROVIDER=dev`
//! (default) keeps sender domains in an offline provider (this process's own memory, as TS keeps
//! its own), `ses`/`resend` with the SES_* keys hold them as SESv2 domain identities
//! (CreateEmailIdentity / GetEmailIdentity / PutEmailIdentityMailFromAttributes /
//! DeleteEmailIdentity, signed with SigV4; endpoint `AWS_ENDPOINT_URL_SESV2` like ses_check.rs),
//! without SES keys a provider that refuses to start one. An env TS would refuse, an SES failure the
//! SDK would retry (5xx, throttling, network) and any failure TS lets escape as a 500 hand back.
use super::outside::{self, Opts};
use super::zparse::parse_or;
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

/// `SenderEmailError` through `senderErrors`: BAD_REQUEST, the reason as message and data.
fn refused(reason: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, reason).with_data(json!({ "reason": reason })))
}

const MAIL_FROM_SUBDOMAIN: &str = "bounce";
const MAIL_FROM_SPF: &str = "v=spf1 include:amazonses.com ~all";
const DMARC_VALUE: &str = "v=DMARC1; p=none;";
const DEFAULT_DKIM_ZONE: &str = "dkim.amazonses.com";

const FREE_MAIL_DOMAINS: [&str; 20] = [
    "gmail.com", "googlemail.com", "yahoo.com", "yahoo.in", "yahoo.co.in", "ymail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
    "icloud.com", "me.com", "aol.com", "rediffmail.com", "proton.me", "protonmail.com", "zoho.com", "zohomail.in", "gmx.com", "mail.com",
];
const TWO_PART_SUFFIXES: [&str; 19] = [
    "co.in", "net.in", "org.in", "firm.in", "gen.in", "ind.in", "ac.in", "edu.in", "gov.in", "co.uk", "org.uk", "com.au", "net.au", "co.nz",
    "com.sg", "com.my", "co.za", "com.br", "co.jp",
];
const SHARED_SUFFIXES: [&str; 15] = [
    "github.io", "myshopify.com", "vercel.app", "netlify.app", "pages.dev", "workers.dev", "r2.dev", "web.app", "firebaseapp.com",
    "herokuapp.com", "blogspot.com", "wixsite.com", "azurewebsites.net", "cloudfront.net", "amazonaws.com",
];

// ---- the platform account (`platformEmailFromEnv`) ------------------------------------------

#[derive(Clone)]
struct SesCreds {
    region: String,
    key: String,
    secret: String,
    config_set: Option<String>,
}

#[derive(Clone)]
enum Ident {
    Dev,
    /// No SES keys: `sesOnlyIdentities`.
    NoSes,
    Ses(SesCreds),
}

struct Platform {
    from_email: String,
    from_name: String,
    ident: Ident,
    reserved: Vec<String>,
    /// `transport !== null`.
    sending: bool,
}

impl Platform {
    fn region(&self) -> String {
        match &self.ident {
            Ident::Ses(c) => c.region.clone(),
            _ => "ap-south-1".into(),
        }
    }
    fn provider_id(&self) -> &'static str {
        match &self.ident {
            Ident::Dev => "dev",
            Ident::NoSes => "none",
            Ident::Ses(_) => "ses",
        }
    }
}

/// An env key as `withoutBlanks` leaves it: blank (whitespace only) is unset; never trimmed.
fn env(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.trim().is_empty())
}

fn plain_email(s: &str) -> bool {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$").expect("email re")).is_match(s)
}

fn platform() -> R<Platform> {
    let provider = env("SENDER_EMAIL_PROVIDER").unwrap_or_else(|| "dev".into());
    if !["dev", "ses", "resend"].contains(&provider.as_str()) {
        return Err(hand_back("SENDER_EMAIL_PROVIDER TS refuses"));
    }
    let fallback = env("SENDER_EMAIL_FALLBACK").unwrap_or_else(|| "none".into());
    if !["none", "ses", "resend"].contains(&fallback.as_str()) {
        return Err(hand_back("SENDER_EMAIL_FALLBACK TS refuses"));
    }
    let from = env("PLATFORM_EMAIL_FROM");
    if let Some(f) = &from {
        if !plain_email(f) {
            return Err(hand_back("PLATFORM_EMAIL_FROM zod may judge differently"));
        }
    }
    let from_name = env("PLATFORM_EMAIL_NAME").unwrap_or_else(|| "Koomerce".into());
    let domains: Vec<String> = env("PLATFORM_DOMAINS").unwrap_or_else(|| "localhost".into()).split(',').map(|d| super::mo_values::js_trim(d).to_lowercase()).filter(|d| !d.is_empty()).collect();
    let mut reserved = domains.clone();
    if let Some(d) = from.as_deref().and_then(|f| f.split('@').nth(1)) {
        reserved.push(d.to_lowercase());
    }
    let ses = match (env("SES_REGION"), env("SES_ACCESS_KEY_ID"), env("SES_SECRET_ACCESS_KEY")) {
        (Some(region), Some(key), Some(secret)) => Some(SesCreds { region, key, secret, config_set: env("SES_CONFIGURATION_SET") }),
        _ => None,
    };
    if provider == "dev" {
        return Ok(Platform {
            from_email: from.unwrap_or_else(|| format!("no-reply@{}", domains.first().map(String::as_str).unwrap_or("localhost"))),
            from_name,
            ident: Ident::Dev,
            reserved,
            sending: false,
        });
    }
    let needs = |p: &str| -> R<()> {
        if p == "ses" && ses.is_none() {
            return Err(hand_back("platform email: ses without SES keys (TS throws)"));
        }
        if p == "resend" && env("RESEND_API_KEY").is_none() {
            return Err(hand_back("platform email: resend without RESEND_API_KEY (TS throws)"));
        }
        Ok(())
    };
    needs(&provider)?;
    if fallback != "none" && fallback != provider {
        needs(&fallback)?;
    }
    let Some(from_email) = from else { return Err(hand_back("platform email without PLATFORM_EMAIL_FROM (TS throws)")) };
    if let Some(c) = &ses {
        if c.region.is_empty() || !c.region.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
            return Err(hand_back("SES region the SDK may refuse"));
        }
    }
    Ok(Platform { from_email, from_name, ident: ses.map(Ident::Ses).unwrap_or(Ident::NoSes), reserved, sending: true })
}

/// `getPlatformEmail().transport !== null` (a platform TS would throw on hands back).
pub(super) fn platform_sending() -> R<bool> {
    platform().map(|p| p.sending)
}

// ---- identity state (`SenderIdentityState`) ---------------------------------------------------

#[derive(Clone, Debug)]
struct State {
    status: &'static str,
    tokens: Vec<String>,
    zone: String,
    mail_from: Option<(String, &'static str)>,
    error: Option<&'static str>,
}

/// Why a provider call failed: `Provider` is an ordinary throw (TS's message is only logged),
/// `Back` is a case to hand back.
enum PErr {
    Provider,
    Back(Out),
}

// ---- the offline provider (`createDevSenderIdentityProvider`) --------------------------------

fn dev_known() -> &'static Mutex<HashMap<String, (Option<String>, u64)>> {
    static K: OnceLock<Mutex<HashMap<String, (Option<String>, u64)>>> = OnceLock::new();
    K.get_or_init(|| Mutex::new(HashMap::new()))
}

fn dev_state(domain: &str, entry: Option<&(Option<String>, u64)>) -> State {
    let outcome = if domain.starts_with("fail.") {
        "failed"
    } else if domain.ends_with(".test") || domain.ends_with(".example") || domain.ends_with(".localhost") {
        "verified"
    } else {
        "pending"
    };
    let status = match entry {
        Some((_, checks)) if *checks > 0 => outcome,
        _ => "pending",
    };
    let tokens = (0..3).map(|i| hex(&Sha256::digest(format!("{domain}:{i}").as_bytes()))[..32].to_string()).collect();
    State {
        status,
        tokens,
        zone: DEFAULT_DKIM_ZONE.into(),
        mail_from: entry.and_then(|e| e.0.clone()).map(|m| (m, status)),
        error: (status == "failed").then_some("records_not_found"),
    }
}

// ---- SESv2 over REST (`SesIdentityProvider`) ---------------------------------------------------

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn hmac(key: &[u8], data: &str) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(key).expect("hmac key");
    m.update(data.as_bytes());
    m.finalize().into_bytes().to_vec()
}

/// `extendedEncodeURIComponent`.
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

/// An SES answer that is not 2xx: the error name as the SDK gives it.
struct SesFail {
    name: String,
}

fn ses_base(c: &SesCreds) -> String {
    std::env::var("AWS_ENDPOINT_URL_SESV2")
        .ok()
        .filter(|v| !v.is_empty())
        .or_else(|| std::env::var("AWS_ENDPOINT_URL").ok().filter(|v| !v.is_empty()))
        .unwrap_or_else(|| format!("https://email.{}.amazonaws.com", c.region))
}

/// One signed SESv2 call. Ok(body) on 2xx, Err(SesFail) for an answer the SDK would not retry,
/// PErr::Back for what it would (5xx, 429, throttling, no answer).
async fn ses_call(c: &SesCreds, method: &str, path: &str, body: Option<&str>) -> Result<Result<Value, SesFail>, Out> {
    let href = format!("{}{path}", ses_base(c).trim_end_matches('/'));
    let url = url::Url::parse(&href).map_err(|_| hand_back("SES endpoint the SDK may read differently"))?;
    let host = match url.port() {
        Some(p) => format!("{}:{p}", url.host_str().unwrap_or("")),
        None => url.host_str().unwrap_or("").to_string(),
    };
    let amz_date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let date = &amz_date[..8];
    let payload = body.unwrap_or("");
    let payload_hash = hex(&Sha256::digest(payload.as_bytes()));
    let canonical_path = url.path().replace('%', "%25");
    let canonical = format!("{method}\n{canonical_path}\n\nhost:{host}\nx-amz-date:{amz_date}\n\nhost;x-amz-date\n{payload_hash}");
    let scope = format!("{date}/{}/ses/aws4_request", c.region);
    let to_sign = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}", hex(&Sha256::digest(canonical.as_bytes())));
    let k = hmac(format!("AWS4{}", c.secret).as_bytes(), date);
    let k = hmac(&k, &c.region);
    let k = hmac(&k, "ses");
    let k = hmac(&k, "aws4_request");
    let signature = hex(&hmac(&k, &to_sign));
    let mut headers = vec![
        ("x-amz-date", amz_date.clone()),
        ("authorization", format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders=host;x-amz-date, Signature={signature}", c.key)),
    ];
    if body.is_some() {
        headers.push(("content-type", "application/json".into()));
    }
    let opts = Opts { headers: &headers, timeout: Duration::from_millis(15_000), max_redirects: 0, allow_http: false };
    let f = outside::plain_send(method, url.as_str(), body, &opts).await.map_err(|_| hand_back("SES unreachable: the SDK retries"))?;
    let status = f.status;
    let error_type = f.res.headers().get("x-amzn-errortype").and_then(|v| v.to_str().ok()).map(str::to_string);
    let bytes = outside::read_capped(f, 1_000_000).await.unwrap_or_default();
    let parsed = outside::json_of(&bytes);
    if (200..300).contains(&status) {
        // DeleteEmailIdentity / PutEmailIdentityMailFromAttributes answer `{}`; an empty body is fine there.
        return Ok(Ok(parsed.unwrap_or_else(|| json!({}))));
    }
    let sanitize = |s: &str| {
        let s = s.split(':').next().unwrap_or("");
        s.rsplit('#').next().unwrap_or("").to_string()
    };
    let name = error_type
        .map(|t| sanitize(&t))
        .or_else(|| parsed.as_ref().and_then(|b| b.get("code").or_else(|| b.get("__type")).and_then(Value::as_str).map(sanitize)))
        .unwrap_or_default();
    if status >= 500 || status == 429 || name.contains("Throttl") || name.contains("TooManyRequests") || name == "RequestTimeout" {
        return Err(hand_back(format!("SES {status} {name}: the SDK retries")));
    }
    Ok(Err(SesFail { name }))
}

fn sget<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    v.get(k).filter(|x| !x.is_null())
}

fn status_of(raw: Option<&str>, verified: bool) -> &'static str {
    if verified || raw == Some("SUCCESS") || raw == Some("Success") {
        "verified"
    } else if raw == Some("FAILED") || raw == Some("Failed") {
        "failed"
    } else {
        "pending"
    }
}

/// `identityState`.
fn identity_state(raw: &Value) -> R<State> {
    let empty = json!({});
    let dkim = sget(raw, "DkimAttributes").unwrap_or(&empty);
    let st = sget(dkim, "Status").or_else(|| sget(raw, "VerificationStatus"));
    let st = match st {
        None => None,
        Some(Value::String(s)) => Some(s.as_str()),
        Some(_) => return Err(hand_back("SES status that is not text")),
    };
    let verified = matches!(sget(raw, "VerifiedForSendingStatus"), Some(Value::Bool(true)));
    let status = status_of(st, verified);
    let tokens = match sget(dkim, "Tokens") {
        None => vec![],
        Some(Value::Array(a)) if a.iter().all(Value::is_string) => a.iter().filter_map(|t| t.as_str().map(str::to_string)).collect(),
        Some(_) => return Err(hand_back("SES DKIM tokens that are not text")),
    };
    let zone = match dkim.get("SigningHostedZone") {
        Some(Value::String(z)) if !z.is_empty() => z.clone(),
        None | Some(Value::Null) | Some(Value::String(_)) => DEFAULT_DKIM_ZONE.into(),
        Some(_) => return Err(hand_back("SES hosted zone that is not text")),
    };
    let mail_from = match sget(raw, "MailFromAttributes") {
        None => None,
        Some(mf) => match mf.get("MailFromDomain") {
            Some(Value::String(d)) if !d.is_empty() => {
                let s = match sget(mf, "MailFromDomainStatus") {
                    None => None,
                    Some(Value::String(s)) => Some(s.as_str()),
                    Some(_) => return Err(hand_back("SES MAIL FROM status that is not text")),
                };
                Some((d.clone(), status_of(s, false)))
            }
            None | Some(Value::Null) | Some(Value::String(_)) => None,
            Some(_) => return Err(hand_back("SES MAIL FROM domain that is not text")),
        },
    };
    let et = raw.get("VerificationInfo").and_then(|v| v.get("ErrorType")).and_then(Value::as_str);
    let error = match et {
        Some("HOST_NOT_FOUND") | Some("TYPE_NOT_FOUND") => Some("records_not_found"),
        Some("INVALID_VALUE") => Some("wrong_value"),
        Some("DNS_SERVER_ERROR") => Some("dns_unreachable"),
        Some("SERVICE_ERROR") => Some("provider_error"),
        _ if status == "failed" => Some("timed_out"),
        _ => None,
    };
    Ok(State { status, tokens, zone, mail_from, error })
}

/// `isOurs`.
fn is_ours(raw: &Value, store: Option<&str>) -> bool {
    let tag = |k: &str| -> Option<String> {
        raw.get("Tags")?.as_array()?.iter().find(|t| t.get("Key").and_then(Value::as_str) == Some(k)).and_then(|t| t.get("Value").and_then(Value::as_str)).map(str::to_string)
    };
    if tag("managed-by").as_deref() != Some("waimers-commerce") {
        return false;
    }
    let owner = tag("store-id").filter(|o| !o.is_empty());
    match (store, owner) {
        (None, _) | (_, None) => true,
        (Some(s), Some(o)) => o == s,
    }
}

async fn ses_get_raw(c: &SesCreds, domain: &str) -> Result<Option<Value>, PErr> {
    match ses_call(c, "GET", &format!("/v2/email/identities/{}", enc(domain)), None).await.map_err(PErr::Back)? {
        Ok(v) => Ok(Some(v)),
        Err(e) if e.name == "NotFoundException" => Ok(None),
        Err(_) => Err(PErr::Provider),
    }
}

// ---- the provider interface ----------------------------------------------------------------

async fn id_get(p: &Platform, domain: &str) -> Result<Option<State>, PErr> {
    match &p.ident {
        Ident::NoSes => Ok(None),
        Ident::Dev => {
            let mut k = dev_known().lock().expect("dev identities");
            let entry = k.get(domain).cloned().unwrap_or((Some(format!("bounce.{domain}")), 0));
            let next = (entry.0, entry.1 + 1);
            k.insert(domain.to_string(), next.clone());
            Ok(Some(dev_state(domain, Some(&next))))
        }
        Ident::Ses(c) => match ses_get_raw(c, domain).await? {
            None => Ok(None),
            Some(raw) => identity_state(&raw).map(Some).map_err(PErr::Back),
        },
    }
}

async fn id_set_mail_from(p: &Platform, domain: &str, mail_from: &str) -> Result<bool, Out> {
    match &p.ident {
        Ident::NoSes => Ok(false),
        Ident::Dev => {
            let mut k = dev_known().lock().expect("dev identities");
            if let Some(e) = k.get_mut(domain) {
                e.0 = Some(mail_from.to_string());
            }
            Ok(true)
        }
        Ident::Ses(c) => {
            let body = format!(r#"{{"MailFromDomain":{},"BehaviorOnMxFailure":"USE_DEFAULT_VALUE"}}"#, json!(mail_from));
            Ok(ses_call(c, "PUT", &format!("/v2/email/identities/{}/mail-from", enc(domain)), Some(&body)).await?.is_ok())
        }
    }
}

async fn id_create(p: &Platform, domain: &str, store: &str) -> Result<State, PErr> {
    let mail_from = format!("{MAIL_FROM_SUBDOMAIN}.{domain}");
    match &p.ident {
        Ident::NoSes => Err(PErr::Provider),
        Ident::Dev => {
            let mut k = dev_known().lock().expect("dev identities");
            let entry = (Some(mail_from), 0);
            k.insert(domain.to_string(), entry.clone());
            Ok(dev_state(domain, Some(&entry)))
        }
        Ident::Ses(c) => {
            let tags = json!([{ "Key": "managed-by", "Value": "waimers-commerce" }, { "Key": "store-id", "Value": store }]);
            let mut body = format!(r#"{{"EmailIdentity":{},"Tags":{}"#, json!(domain), tags);
            if let Some(set) = &c.config_set {
                body.push_str(&format!(r#","ConfigurationSetName":{}"#, json!(set)));
            }
            body.push('}');
            match ses_call(c, "POST", "/v2/email/identities", Some(&body)).await.map_err(PErr::Back)? {
                Ok(_) => {}
                Err(e) if e.name == "AlreadyExistsException" => {
                    let existing = ses_get_raw(c, domain).await?;
                    if !existing.as_ref().is_some_and(|x| is_ours(x, Some(store))) {
                        return Err(PErr::Provider);
                    }
                }
                Err(_) => return Err(PErr::Provider),
            }
            id_set_mail_from(p, domain, &mail_from).await.map_err(PErr::Back)?;
            match id_get(p, domain).await? {
                Some(s) => Ok(s),
                None => Err(PErr::Provider),
            }
        }
    }
}

/// `remove`: Err only where TS's would throw.
async fn id_remove(p: &Platform, domain: &str) -> Result<(), PErr> {
    match &p.ident {
        Ident::NoSes => Ok(()),
        Ident::Dev => {
            dev_known().lock().expect("dev identities").remove(domain);
            Ok(())
        }
        Ident::Ses(c) => {
            let Some(existing) = ses_get_raw(c, domain).await? else { return Ok(()) };
            if !is_ours(&existing, None) {
                return Ok(());
            }
            match ses_call(c, "DELETE", &format!("/v2/email/identities/{}", enc(domain)), None).await.map_err(PErr::Back)? {
                Ok(_) => Ok(()),
                Err(e) if e.name == "NotFoundException" => Ok(()),
                Err(_) => Err(PErr::Provider),
            }
        }
    }
}

/// `createIdentity`: any failure is `provider_failed`; a retry case hands back.
async fn create_identity(p: &Platform, domain: &str, store: &str) -> R<State> {
    match id_create(p, domain, store).await {
        Ok(s) => Ok(s),
        Err(PErr::Provider) => Err(refused("provider_failed")),
        Err(PErr::Back(o)) => Err(o),
    }
}

/// A provider throw TS does not catch (a 500 there): hand back.
fn escaped(e: PErr) -> Out {
    match e {
        PErr::Provider => hand_back("sender identity provider threw outside createIdentity (TS answers 500)"),
        PErr::Back(o) => o,
    }
}

// ---- address rules (`parseSenderAddress`, `senderDnsRecords`, `chooseSender`) ---------------

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

fn overlap(a: &str, b: &str) -> bool {
    a == b || a.ends_with(&format!(".{b}")) || b.ends_with(&format!(".{a}"))
}

/// Ok((email, domain)) or the refusal code.
fn parse_address(raw: &str, platform_domains: &[String]) -> Result<(String, String), &'static str> {
    static LOCAL: OnceLock<regex::Regex> = OnceLock::new();
    static LABEL: OnceLock<regex::Regex> = OnceLock::new();
    static TLD: OnceLock<regex::Regex> = OnceLock::new();
    let local_re = LOCAL.get_or_init(|| regex::Regex::new(r"^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$").expect("local re"));
    let label_re = LABEL.get_or_init(|| regex::Regex::new(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$").expect("label re"));
    let tld_re = TLD.get_or_init(|| regex::Regex::new(r"^[a-z]{2,63}$").expect("tld re"));
    let email = super::mo_values::js_trim(raw).to_lowercase();
    if email.is_empty() {
        return Err("empty");
    }
    if utf16_len(&email) > 254 {
        return Err("too_long");
    }
    let (Some(at), Some(first)) = (email.rfind('@'), email.find('@')) else { return Err("invalid") };
    if at == 0 || at != first {
        return Err("invalid");
    }
    let local = &email[..at];
    let domain = &email[at + 1..];
    if utf16_len(local) > 64 || !local_re.is_match(local) {
        return Err("invalid");
    }
    let labels: Vec<&str> = domain.split('.').collect();
    if labels.len() < 2 || utf16_len(domain) > 253 || !labels.iter().all(|l| label_re.is_match(l)) {
        return Err("invalid");
    }
    if !tld_re.is_match(labels.last().copied().unwrap_or("")) {
        return Err("invalid");
    }
    if FREE_MAIL_DOMAINS.contains(&domain) {
        return Err("free_mail");
    }
    if TWO_PART_SUFFIXES.contains(&domain) || SHARED_SUFFIXES.contains(&domain) {
        return Err("invalid");
    }
    if platform_domains.iter().any(|p| !p.is_empty() && overlap(domain, &p.to_lowercase())) {
        return Err("platform_domain");
    }
    Ok((email.clone(), domain.to_string()))
}

fn registrable(domain: &str) -> String {
    let labels: Vec<&str> = domain.split('.').collect();
    let n = labels.len();
    let last_two = labels[n.saturating_sub(2)..].join(".");
    let take = if TWO_PART_SUFFIXES.contains(&last_two.as_str()) { 3 } else { 2 };
    labels[n.saturating_sub(take)..].join(".")
}

fn host_in(name: &str, zone: &str) -> String {
    if name == zone {
        return "@".into();
    }
    match name.strip_suffix(&format!(".{zone}")) {
        Some(h) => h.to_string(),
        None => name.to_string(),
    }
}

fn record(kind: &str, name: String, value: String, priority: Option<i64>, purpose: &str, zone: &str) -> V {
    let mut f = vec![("type".to_string(), V::S(kind.into())), ("name".to_string(), V::S(name.clone())), ("value".to_string(), V::S(value))];
    if let Some(p) = priority {
        f.push(("priority".into(), V::I(p)));
    }
    f.push(("purpose".into(), V::S(purpose.into())));
    f.push(("host".into(), V::S(host_in(&name, zone))));
    V::O(f)
}

/// `senderDnsRecords`.
fn dns_records(domain: &str, tokens: &[String], hosted_zone: Option<&str>, mail_from: Option<&str>, region: &str) -> Vec<V> {
    let zone = registrable(domain);
    let hz = hosted_zone.filter(|z| !z.is_empty()).unwrap_or(DEFAULT_DKIM_ZONE);
    let mut out: Vec<V> = tokens.iter().map(|t| record("CNAME", format!("{t}._domainkey.{domain}"), format!("{t}.{hz}"), None, "dkim", &zone)).collect();
    if let Some(mf) = mail_from.filter(|m| !m.is_empty()) {
        out.push(record("MX", mf.to_string(), format!("feedback-smtp.{region}.amazonses.com"), Some(10), "mailFrom", &zone));
        out.push(record("TXT", mf.to_string(), MAIL_FROM_SPF.into(), None, "mailFrom", &zone));
    }
    out.push(record("TXT", format!("_dmarc.{zone}"), DMARC_VALUE.into(), None, "dmarc", &zone));
    out
}

/// `cleanDisplayName` + `formatMailbox`.
fn format_mailbox(name: &str, email: &str) -> R<String> {
    if name.contains('\u{feff}') || name.contains('\u{85}') || name.contains('\u{180e}') {
        return Err(hand_back("display name with a space JS and Rust class differently"));
    }
    let swapped: String = name.chars().map(|c| if matches!(c, '\r' | '\n' | '\t' | '<' | '>') { ' ' } else { c }).collect();
    let mut squashed = String::new();
    let mut in_ws = false;
    for c in swapped.chars() {
        if c.is_whitespace() {
            if !in_ws {
                squashed.push(' ');
            }
            in_ws = true;
        } else {
            squashed.push(c);
            in_ws = false;
        }
    }
    let trimmed = super::mo_values::js_trim(&squashed);
    let units: Vec<u16> = trimmed.encode_utf16().take(100).collect();
    let clean = String::from_utf16_lossy(&units);
    if clean.is_empty() {
        return Ok(email.to_string());
    }
    if !clean.is_ascii() {
        use base64::Engine;
        return Ok(format!("=?UTF-8?B?{}?= <{email}>", base64::engine::general_purpose::STANDARD.encode(clean.as_bytes())));
    }
    static BARE: OnceLock<regex::Regex> = OnceLock::new();
    let bare = BARE.get_or_init(|| regex::Regex::new(r"^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~ ]+$").expect("bare re"));
    if bare.is_match(&clean) {
        return Ok(format!("{clean} <{email}>"));
    }
    let quoted: String = clean.chars().flat_map(|c| if c == '"' || c == '\\' { vec!['\\', c] } else { vec![c] }).collect();
    Ok(format!("\"{quoted}\" <{email}>"))
}

// ---- the row ---------------------------------------------------------------------------------

struct Row {
    id: uuid::Uuid,
    domain: String,
    verified_at: Option<DateTime<Utc>>,
    fields: Vec<(String, V)>,
    email: String,
    display_name: Option<String>,
    status: String,
    tokens: Vec<String>,
    hosted_zone: Option<String>,
    mail_from: Option<String>,
}

async fn get_row(ctx: &Ctx<'_>) -> R<Option<Row>> {
    let t = &super::tables::SENDER_EMAIL;
    let rows = query_c(ctx, &t.select(), &[]).await?;
    let Some(r) = rows.first() else { return Ok(None) };
    let fields = t.fields(r);
    let text = |k: &str| match super::field(&fields, k) {
        V::S(s) => Some(s.clone()),
        _ => None,
    };
    let id = text("id").and_then(|s| uuid::Uuid::parse_str(&s).ok()).ok_or_else(|| hand_back("sender row id"))?;
    let verified_at = match super::field(&fields, "verifiedAt") {
        V::Date(d) => Some(*d),
        _ => None,
    };
    let tokens = match super::field(&fields, "dkimTokens") {
        V::J(Value::Array(a)) => a.iter().map(|t| t.as_str().map(str::to_string).ok_or_else(|| hand_back("dkim token that is not text"))).collect::<R<Vec<_>>>()?,
        _ => return Err(hand_back("dkim tokens that are not a list")),
    };
    Ok(Some(Row {
        id,
        domain: text("domain").unwrap_or_default(),
        verified_at,
        email: text("email").unwrap_or_default(),
        display_name: text("displayName"),
        status: text("status").unwrap_or_default(),
        hosted_zone: text("dkimHostedZone"),
        mail_from: text("mailFromDomain"),
        tokens,
        fields,
    }))
}

fn ms_now() -> DateTime<Utc> {
    let n = Utc::now();
    DateTime::from_timestamp_millis(n.timestamp_millis()).unwrap_or(n)
}

/// `stateColumns` written to the row.
async fn write_state(ctx: &Ctx<'_>, id: &uuid::Uuid, st: &State, now: DateTime<Utc>, prev_verified: Option<DateTime<Utc>>, extra: Option<(&str, Option<&str>)>) -> R<()> {
    let verified = st.status == "verified";
    let error: Option<&str> = if verified { None } else { st.error };
    let tokens = json!(st.tokens);
    let mf_domain = st.mail_from.as_ref().map(|m| m.0.clone());
    let mf_status = st.mail_from.as_ref().map(|m| m.1);
    let verified_at = if verified { Some(prev_verified.unwrap_or(now)) } else { None };
    match extra {
        Some((email, name)) => {
            super::exec_c(
                ctx,
                r#"update "sender_email" set "email" = $2, "display_name" = $3, "status" = $4, "error" = $5, "dkim_tokens" = $6, "dkim_hosted_zone" = $7, "mail_from_domain" = $8, "mail_from_status" = $9, "last_checked_at" = $10, "verified_at" = $11, "updated_at" = $10 where "sender_email"."id" = $1"#,
                &[id, &email, &name, &st.status, &error, &tokens, &st.zone, &mf_domain, &mf_status, &now, &verified_at],
            )
            .await?;
        }
        None => {
            super::exec_c(
                ctx,
                r#"update "sender_email" set "status" = $2, "error" = $3, "dkim_tokens" = $4, "dkim_hosted_zone" = $5, "mail_from_domain" = $6, "mail_from_status" = $7, "last_checked_at" = $8, "verified_at" = $9, "updated_at" = $8 where "sender_email"."id" = $1"#,
                &[id, &st.status, &error, &tokens, &st.zone, &mf_domain, &mf_status, &now, &verified_at],
            )
            .await?;
        }
    }
    Ok(())
}

// ---- the card (`senderEmailOverview`) --------------------------------------------------------

async fn overview(ctx: &Ctx<'_>, p: &Platform) -> R<Vec<(String, V)>> {
    let s = query_opt_c(ctx, r#"select "name", "contact_email", "notifications" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let (name, contact, notif): (String, Option<String>, Value) = match &s {
        Some(r) => (r.get::<_, Option<String>>(0).unwrap_or_default(), r.get(1), r.get::<_, Option<Value>>(2).unwrap_or(Value::Null)),
        None => (String::new(), None, Value::Null),
    };
    let settings = parse_or(zprog!("notification_settings"), &notif, &json!({})).map_err(hand_back)?;
    let own_app = settings.get("enabled").and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str() == Some("ses")));
    let row = get_row(ctx).await?;
    // chooseSender
    let sender_name = row.as_ref().and_then(|r| r.display_name.as_deref()).map(super::mo_values::js_trim).filter(|n| !n.is_empty());
    let store_name = super::mo_values::js_trim(&name);
    let from_name = sender_name.map(str::to_string).unwrap_or_else(|| if store_name.is_empty() { p.from_name.clone() } else { store_name.to_string() });
    let on_own = row.as_ref().is_some_and(|r| r.status == "verified" && r.email.to_lowercase().ends_with(&format!("@{}", r.domain.to_lowercase())));
    let (from_email, reply_to, using) = if on_own {
        (row.as_ref().map(|r| r.email.clone()).unwrap_or_default(), None, "own")
    } else {
        (p.from_email.clone(), row.as_ref().map(|r| r.email.clone()).or(contact), "platform")
    };
    let sender = match &row {
        None => V::Null,
        Some(r) => {
            let mut f: Vec<(String, V)> = r.fields.iter().filter(|(k, _)| !matches!(k.as_str(), "storeId" | "provider" | "dkimTokens")).cloned().collect();
            f.push(("records".into(), V::A(dns_records(&r.domain, &r.tokens, r.hosted_zone.as_deref(), r.mail_from.as_deref(), &p.region()))));
            V::O(f)
        }
    };
    Ok(vec![
        ("sender".into(), sender),
        ("storeName".into(), V::S(name.clone())),
        ("ownApp".into(), V::Bool(own_app)),
        ("platformSending".into(), V::Bool(p.sending)),
        (
            "preview".into(),
            V::O(vec![
                ("from".into(), V::S(format_mailbox(&from_name, &from_email)?)),
                ("replyTo".into(), reply_to.map(V::S).unwrap_or(V::Null)),
                ("using".into(), V::S(using.into())),
            ]),
        ),
    ])
}

/// `notifications.senderEmail`.
pub async fn sender_email(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let p = platform()?;
    Ok(V::O(overview(ctx, &p).await?))
}

/// `notifications.setSenderEmail` (`setSenderEmail`).
pub async fn set_sender_email(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = super::kit_writes_a::parse_in(zprog!("in_sender_set"), &i)?;
    // getPlatformEmail would throw only after the limit; checking first keeps TS's count right on a hand-back.
    let p = platform()?;
    super::ses_check::limit_or_throw(ctx, "sender-email-set", 5, 60 * 60_000).await?;
    let raw_email = input.get("email").and_then(Value::as_str).unwrap_or("");
    let (email, domain) = parse_address(raw_email, &p.reserved).map_err(refused)?;
    let display_name: Option<String> = input.get("displayName").and_then(Value::as_str).map(|s| super::mo_values::js_trim(s)).map(|s| {
        let u: Vec<u16> = s.encode_utf16().take(100).collect();
        String::from_utf16_lossy(&u)
    }).filter(|s| !s.is_empty());
    let now = ms_now();
    let store = ctx.scope.member.store_id.to_string();
    let current = get_row(ctx).await?;

    if let Some(cur) = current.as_ref().filter(|c| c.domain == domain) {
        let state = id_get(&p, &domain).await.map_err(escaped)?;
        let fresh = match state {
            Some(s) => s,
            None => create_identity(&p, &domain, &store).await?,
        };
        write_state(ctx, &cur.id, &fresh, now, cur.verified_at, Some((&email, display_name.as_deref()))).await?;
    } else {
        let taken = query_opt_c(ctx, "select sender_domain_taken($1, $2::uuid) as taken", &[&domain, &ctx.scope.member.store_id]).await?;
        if taken.and_then(|r| r.get::<_, Option<bool>>(0)) == Some(true) {
            return Err(refused("domain_taken"));
        }
        let state = create_identity(&p, &domain, &store).await?;
        let verified = state.status == "verified";
        let error: Option<&str> = if verified { None } else { state.error };
        let tokens = json!(state.tokens);
        let mf_domain = state.mail_from.as_ref().map(|m| m.0.clone());
        let mf_status = state.mail_from.as_ref().map(|m| m.1);
        let verified_at = verified.then_some(now);
        let provider = p.provider_id();
        ctx.tx.batch_execute("savepoint api_rs_sender_sp").await.map_err(super::db_err)?;
        let res: Result<(), tokio_postgres::Error> = async {
            if let Some(cur) = &current {
                let st = ctx.tx.prepare_cached(r#"delete from "sender_email" where "sender_email"."id" = $1"#).await?;
                ctx.tx.execute(&st, &[&cur.id]).await?;
            }
            let sql = format!( // rust-api-ok: fixed SQL fragment (NEW_ID_SQL); values are $n
                r#"insert into "sender_email" ("id", "store_id", "email", "domain", "display_name", "status", "error", "provider", "dkim_tokens", "dkim_hosted_zone", "mail_from_domain", "mail_from_status", "last_checked_at", "verified_at", "created_at", "updated_at")
                   values ({}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $12, $12)"#,
                super::writes::NEW_ID_SQL
            );
            let st = ctx.tx.prepare_cached(&sql).await?;
            ctx.tx
                .execute(&st, &[&ctx.scope.member.store_id, &email, &domain, &display_name, &state.status, &error, &provider, &tokens, &state.zone, &mf_domain, &mf_status, &now, &verified_at])
                .await?;
            Ok(())
        }
        .await;
        match res {
            Ok(()) => ctx.tx.batch_execute("release savepoint api_rs_sender_sp").await.map_err(super::db_err)?,
            Err(e) => {
                ctx.tx.batch_execute("rollback to savepoint api_rs_sender_sp; release savepoint api_rs_sender_sp").await.map_err(super::db_err)?;
                if e.code() == Some(&tokio_postgres::error::SqlState::UNIQUE_VIOLATION) {
                    return Err(refused("domain_taken"));
                }
                return Err(super::db_err(e));
            }
        }
        if let Some(cur) = &current {
            // `.catch(() => undefined)`.
            let _ = id_remove(&p, &cur.domain).await;
        }
    }
    let out = V::O(overview(ctx, &p).await?);
    super::writes::record_change(ctx, "notifications.setSenderEmail", &i, &out).await;
    Ok(out)
}

/// `notifications.checkSenderEmail` (`checkSenderEmail` with `restartFailed`).
pub async fn check_sender_email(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let p = platform()?;
    super::ses_check::limit_or_throw(ctx, "sender-email-check", 12, 10 * 60_000).await?;
    let store = ctx.scope.member.store_id.to_string();
    let mut restarted = false;
    if let Some(cur) = get_row(ctx).await? {
        let now = ms_now();
        let mut state = match id_get(&p, &cur.domain).await.map_err(escaped)? {
            None => {
                restarted = true;
                create_identity(&p, &cur.domain, &store).await?
            }
            Some(s) if s.status == "failed" => {
                id_remove(&p, &cur.domain).await.map_err(escaped)?;
                restarted = true;
                create_identity(&p, &cur.domain, &store).await?
            }
            Some(s) => s,
        };
        if state.status == "verified" && state.mail_from.is_none() {
            let mf = format!("{MAIL_FROM_SUBDOMAIN}.{}", cur.domain);
            if id_set_mail_from(&p, &cur.domain, &mf).await? {
                state.mail_from = Some((mf, "pending"));
            }
        }
        write_state(ctx, &cur.id, &state, now, cur.verified_at, None).await?;
    }
    let mut out = overview(ctx, &p).await?;
    out.push(("restarted".into(), V::Bool(restarted)));
    Ok(V::O(out))
}

/// `notifications.removeSenderEmail`.
pub async fn remove_sender_email(ctx: &Ctx<'_>, i: In) -> R<V> {
    let p = platform()?;
    if let Some(cur) = get_row(ctx).await? {
        super::exec_c(ctx, r#"delete from "sender_email" where "sender_email"."id" = $1"#, &[&cur.id]).await?;
        let _ = id_remove(&p, &cur.domain).await;
    }
    let out = V::O(overview(ctx, &p).await?);
    super::writes::record_change(ctx, "notifications.removeSenderEmail", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_like_ts() {
        let none: Vec<String> = vec![];
        assert_eq!(parse_address(" Hello@Shop.Example.Test ", &none), Ok(("hello@shop.example.test".into(), "shop.example.test".into())));
        assert_eq!(parse_address("", &none), Err("empty"));
        assert_eq!(parse_address("a@@b.test", &none), Err("invalid"));
        assert_eq!(parse_address("a@shop.123", &none), Err("invalid"));
        assert_eq!(parse_address("a@co.in", &none), Err("invalid"));
        assert_eq!(parse_address("a@gmail.com", &none), Err("free_mail"));
        assert_eq!(parse_address("a@mail.localhost", &["localhost".to_string()]), Err("platform_domain"));
    }

    #[test]
    fn records_and_mailbox() {
        assert_eq!(registrable("shop.waimers.co.in"), "waimers.co.in");
        assert_eq!(host_in("_dmarc.waimers.in", "waimers.in"), "_dmarc");
        assert_eq!(format_mailbox("  Parity\nShop ", "a@b.test").ok(), Some("Parity Shop <a@b.test>".to_string()));
        assert_eq!(format_mailbox("A \"B\"", "a@b.test").ok(), Some("\"A \\\"B\\\"\" <a@b.test>".to_string()));
        assert_eq!(format_mailbox("", "a@b.test").ok(), Some("a@b.test".to_string()));
    }

    #[test]
    fn dev_tokens_are_stable() {
        let s = dev_state("shop.example.test", None);
        assert_eq!(s.status, "pending");
        assert_eq!(s.tokens.len(), 3);
        assert_eq!(s.tokens[0].len(), 32);
    }
}
