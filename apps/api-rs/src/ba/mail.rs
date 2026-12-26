//! The sign-in code email (`deliverPlatformLoginCode`): the platform account's sender, chosen from
//! the same env as `platformEmailFromEnv` (packages/core/src/sender-email/platform.ts), behind the
//! `MailSender` trait so tests swap in a fake.
//!
//! - `SENDER_EMAIL_PROVIDER=ses`: Amazon SES v2 `SendEmail`, signed with SigV4, the same JSON body
//!   as worker-rs (`apps/worker-rs/src/ses.rs`, which matched the AWS SDK on the wire).
//! - `SENDER_EMAIL_PROVIDER=resend`: `POST /emails` like `ResendChannel`.
//! - `SENDER_EMAIL_FALLBACK`: the other one, tried after a retryable failure (`withFallback`).
//! - `dev` (or nothing set): no sender, and the request goes to TS, which prints the code for
//!   the dev login page.
//! - `AUTH_MAIL_FAKE=<file>` (never in production): every email is appended to that file as one
//!   JSON line and nothing is sent. The parity tool uses it.
//!
//! The words are `src/ba/emails/login_code.json`, written by `tools/render_auth_emails.ts` from
//! the TS template (`renderEmail('login_code', …)`), with the code and sender name filled in.
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::future::Future;
use std::pin::Pin;
use std::sync::OnceLock;

pub struct Email {
    pub subject: String,
    pub html: String,
    pub text: String,
}

#[derive(serde::Deserialize)]
struct Template {
    subject: String,
    html: String,
    text: String,
    preview: String,
    /// The card title with placeholders, when it holds values: its size depends on its length.
    #[serde(default)]
    heading: Option<String>,
}

const PREVIEW: &str = "__KPREVIEW__";
const TITLE_STYLE: &str = "__KTITLESTYLE__";
/// `@react-email/preview` pads the hidden preview line with these to 150 UTF-16 units.
const PAD: &str = "\u{A0}\u{200C}\u{200B}\u{200D}\u{200E}\u{200F}\u{FEFF}";

fn login_template() -> Option<&'static Template> {
    static T: OnceLock<Option<Template>> = OnceLock::new();
    T.get_or_init(|| serde_json::from_str(include_str!("emails/login_code.json")).ok()).as_ref()
}

fn invite_template() -> Option<&'static Template> {
    static T: OnceLock<Option<Template>> = OnceLock::new();
    T.get_or_init(|| serde_json::from_str(include_str!("emails/staff_invite.json")).ok()).as_ref()
}

/// Fills a template like `tools/render_auth_emails.ts` `fill`: placeholders in order, values
/// HTML-escaped in the HTML part, the preview line cut and padded, the title sized by length
/// (`fontSize: heading.length > 34 ? '34px' : '40px'`).
fn fill(t: &Template, vals: &[(&str, &str)]) -> Email {
    let sub = |s: &str| vals.iter().fold(s.to_string(), |acc, (h, v)| acc.replace(h, v));
    let sub_html = |s: &str| vals.iter().fold(s.to_string(), |acc, (h, v)| acc.replace(h, &escape_html(v)));
    let mut html = t.html.clone();
    if let Some(h) = &t.heading {
        let style = if sub(h).encode_utf16().count() > 34 { "font-size:34px;line-height:40px" } else { "font-size:40px;line-height:46px" };
        html = html.replace(TITLE_STYLE, style);
    }
    let html = html.split(PREVIEW).map(sub_html).collect::<Vec<_>>().join(&preview_html(&sub(&t.preview)));
    Email { subject: sub(&t.subject), html, text: sub(&t.text) }
}

/// React's text escaping (`escapeTextForBrowser`).
fn escape_html(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\'' => o.push_str("&#x27;"),
            _ => o.push(c),
        }
    }
    o
}

/// The preview line: cut to 150 UTF-16 units (JS `substring`), escaped, padded.
fn preview_html(raw: &str) -> String {
    let mut text = String::new();
    let mut units = 0usize;
    for c in raw.chars() {
        let n = c.len_utf16();
        if units + n > 150 {
            // A surrogate pair cut in half by `substring` leaves a lone surrogate; it cannot be
            // written in Rust, so the cut stops before it (only names past ~120 characters).
            break;
        }
        units += n;
        text.push(c);
    }
    let mut out = escape_html(&text);
    if units < 150 {
        out.push_str("<div>");
        out.push_str(&PAD.repeat(150 - units));
        out.push_str("</div>");
    }
    out
}

/// The sign-in code email for `code`, from `from_name` (the platform's sender name).
pub fn login_code(from_name: &str, code: &str) -> Option<Email> {
    Some(fill(login_template()?, &[("__KSTORE__", from_name), ("__KCODE__", code)]))
}

/// The staff invitation (`deliverPlatformStaffInvite`): the store, the accept link, who invited,
/// the role, and the platform's name (`transport.fromName`).
pub fn staff_invite(platform: &str, store: &str, url: &str, inviter: &str, role: &str) -> Option<Email> {
    Some(fill(
        invite_template()?,
        &[("__KSTORE__", store), ("__KURL__", url), ("__KINVITER__", inviter), ("__KROLE__", role), ("__KPLATFORM__", platform)],
    ))
}

/// `deliverPlatformStaffInvite(...) === 'sent'`.
pub async fn send_staff_invite(p: &Platform, to: &str, store: &str, url: &str, inviter: &str, role: &str) -> bool {
    let Some(email) = staff_invite(&p.from_name, store, url, inviter, role) else {
        eprintln!("auth: staff_invite template missing");
        return false;
    };
    match p.sender.send(to, &email, "staff_invite").await {
        Ok(_) => true,
        Err((e, _)) => {
            eprintln!("auth: invite email not sent: {e}");
            false
        }
    }
}

/// The member account emails (`packages/core/src/member-account/email-change.ts`), written by
/// `tools/render_auth_emails.ts` like the sign-in code: `email_change_code` and
/// `account_deletion_code` (`__KSTORE__`, `__KCODE__`), `email_changed` (`__KSTORE__`, `__KNEW__`:
/// the masked new address).
fn account_template(id: &str) -> Option<Template> {
    let raw = match id {
        "email_change_code" => include_str!("emails/email_change_code.json"),
        "account_deletion_code" => include_str!("emails/account_deletion_code.json"),
        "email_changed" => include_str!("emails/email_changed.json"),
        _ => return None,
    };
    serde_json::from_str(raw).ok()
}

/// `deliverPlatformEmailChangeCode` / `deliverPlatformAccountDeletionCode` /
/// `deliverPlatformEmailChanged`: true when the provider took it.
pub async fn send_account_email(p: &Platform, to: &str, id: &str, vals: &[(&str, &str)]) -> bool {
    let Some(t) = account_template(id) else {
        eprintln!("auth: {id} template missing");
        return false;
    };
    let email = fill(&t, vals);
    match p.sender.send(to, &email, id).await {
        Ok(_) => true,
        Err((e, _)) => {
            eprintln!("auth: {id} email not sent: {e}");
            false
        }
    }
}

/// `SendResult`: Ok(provider reference) or Err((message, retryable)).
pub type Sent = Result<String, (String, bool)>;
pub type BoxFut<'a> = Pin<Box<dyn Future<Output = Sent> + Send + 'a>>;

/// One way to send an email.
pub trait MailSender: Send + Sync {
    fn send<'a>(&'a self, to: &'a str, email: &'a Email, template: &'a str) -> BoxFut<'a>;
}

/// The platform sender and its display name (`transport.fromName`), or None (`dev`: TS handles it).
pub struct Platform {
    pub sender: Box<dyn MailSender>,
    pub from_name: String,
}

/// `platformEmailFromEnv(...).transport`, read once.
pub fn platform() -> Option<&'static Platform> {
    static P: OnceLock<Option<Platform>> = OnceLock::new();
    P.get_or_init(platform_from_env).as_ref()
}

fn env(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.trim().is_empty())
}

fn platform_from_env() -> Option<Platform> {
    let production = std::env::var("NODE_ENV").map(|v| v == "production").unwrap_or(false);
    // `PLATFORM_EMAIL_NAME` defaults to the brand name (`siteConfig.brand.name`).
    let from_name = env("PLATFORM_EMAIL_NAME").or_else(|| env("PASSKEY_RP_NAME"))?;
    if let Some(path) = env("AUTH_MAIL_FAKE") {
        if production {
            eprintln!("auth: AUTH_MAIL_FAKE is ignored in production");
            return None;
        }
        return Some(Platform { sender: Box::new(Fake { path }), from_name });
    }
    let provider = env("SENDER_EMAIL_PROVIDER").unwrap_or_else(|| "dev".into());
    let from_email = env("PLATFORM_EMAIL_FROM")?;
    let build = |p: &str| -> Option<Box<dyn MailSender>> {
        match p {
            "ses" => Some(Box::new(Ses {
                region: env("SES_REGION")?,
                key: env("SES_ACCESS_KEY_ID")?,
                secret: env("SES_SECRET_ACCESS_KEY")?,
                from: format_mailbox(Some(&from_name), &from_email),
                configuration_set: env("SES_CONFIGURATION_SET"),
            })),
            "resend" => Some(Box::new(Resend { key: env("RESEND_API_KEY")?, from: format_mailbox(Some(&from_name), &from_email) })),
            _ => None,
        }
    };
    let primary = build(&provider)?;
    let fallback = env("SENDER_EMAIL_FALLBACK").filter(|f| f != "none" && *f != provider);
    let sender: Box<dyn MailSender> = match fallback {
        // A configured fallback that cannot be built is an env error in TS (it throws): leave
        // sending to TS then.
        Some(f) => Box::new(WithFallback { primary, secondary: build(&f)?, secondary_id: f }),
        None => primary,
    };
    Some(Platform { sender, from_name })
}

/// `cleanDisplayName` + `formatMailbox` (packages/notifications), as worker-rs has them.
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

// ---- SES ----

pub(crate) struct Ses {
    region: String,
    key: String,
    secret: String,
    from: String,
    configuration_set: Option<String>,
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn hmac(key: &[u8], data: &str) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(key).expect("hmac key");
    m.update(data.as_bytes());
    m.finalize().into_bytes().to_vec()
}

/// SigV4 for `POST /v2/email/outbound-emails` (worker-rs `ses::sign_request`).
pub(crate) fn sigv4(region: &str, key: &str, secret: &str, host: &str, path: &str, body: &[u8], amz_date: &str) -> Vec<(String, String)> {
    let date = &amz_date[..8];
    let payload_hash = hex(&Sha256::digest(body));
    let canonical_headers = format!("content-type:application/json\nhost:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n");
    let signed = "content-type;host;x-amz-content-sha256;x-amz-date";
    let canonical = format!("POST\n{path}\n\n{canonical_headers}\n{signed}\n{payload_hash}");
    let scope = format!("{date}/{region}/ses/aws4_request");
    let to_sign = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}", hex(&Sha256::digest(canonical.as_bytes())));
    let k = hmac(format!("AWS4{secret}").as_bytes(), date);
    let k = hmac(&k, region);
    let k = hmac(&k, "ses");
    let k = hmac(&k, "aws4_request");
    let signature = hex(&hmac(&k, &to_sign));
    vec![
        ("x-amz-date".into(), amz_date.into()),
        ("x-amz-content-sha256".into(), payload_hash),
        ("authorization".into(), format!("AWS4-HMAC-SHA256 Credential={key}/{scope}, SignedHeaders={signed}, Signature={signature}")),
    ]
}

impl Ses {
    fn body(&self, to: &str, e: &Email) -> Value {
        let part = |d: &str| json!({ "Data": d, "Charset": "UTF-8" });
        let mut body = Map::new();
        body.insert("Content".into(), json!({ "Simple": { "Subject": part(&e.subject), "Body": { "Text": part(&e.text), "Html": part(&e.html) } } }));
        body.insert("FromEmailAddress".into(), json!(self.from));
        body.insert("Destination".into(), json!({ "ToAddresses": [to] }));
        if let Some(set) = &self.configuration_set {
            body.insert("ConfigurationSetName".into(), json!(set));
        }
        Value::Object(body)
    }
}

impl MailSender for Ses {
    fn send<'a>(&'a self, to: &'a str, email: &'a Email, _template: &'a str) -> BoxFut<'a> {
        Box::pin(async move {
            let base = env("SES_ENDPOINT").unwrap_or_else(|| format!("https://email.{}.amazonaws.com", self.region));
            let base = base.trim_end_matches('/');
            let path = "/v2/email/outbound-emails";
            let host = base.split("://").nth(1).unwrap_or(base).split('/').next().unwrap_or("").to_string();
            let body = serde_json::to_vec(&self.body(to, email)).unwrap_or_default();
            let amz_date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
            let mut req = super::http().post(format!("{base}{path}")).header("content-type", "application/json");
            for (k, v) in sigv4(&self.region, &self.key, &self.secret, &host, path, &body, &amz_date) {
                req = req.header(k, v);
            }
            let res = req.body(body).send().await.map_err(|e| (format!("SES unreachable: {e}"), true))?;
            let status = res.status().as_u16();
            let v: Value = res.json().await.unwrap_or(Value::Null);
            if (200..300).contains(&status) {
                return v.get("MessageId").and_then(|m| m.as_str()).filter(|m| !m.is_empty()).map(str::to_string).ok_or(("SES returned no MessageId".into(), false));
            }
            let msg = v.get("message").or_else(|| v.get("Message")).and_then(|m| m.as_str()).map(str::to_string).unwrap_or_else(|| format!("HTTP {status}"));
            Err((msg, status == 429 || status >= 500))
        })
    }
}

// ---- Resend ----

pub(crate) struct Resend {
    key: String,
    from: String,
}

/// Resend tag values: ASCII letters, digits, `_` and `-`, at most 256.
fn tag_value(v: &str) -> String {
    v.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).take(256).collect()
}

impl MailSender for Resend {
    fn send<'a>(&'a self, to: &'a str, email: &'a Email, template: &'a str) -> BoxFut<'a> {
        Box::pin(async move {
            let base = env("RESEND_API_URL").unwrap_or_else(|| "https://api.resend.com".into());
            let body = json!({
                "from": self.from,
                "to": [to],
                "subject": email.subject,
                "html": email.html,
                "text": email.text,
                "tags": [{ "name": "template", "value": tag_value(template) }],
            });
            let res = super::http()
                .post(format!("{}/emails", base.trim_end_matches('/')))
                .header("authorization", format!("Bearer {}", self.key))
                .header("content-type", "application/json")
                .body(body.to_string())
                .send()
                .await
                .map_err(|e| (format!("Resend unreachable: {e}"), true))?;
            let status = res.status().as_u16();
            let v: Value = res.json().await.unwrap_or(Value::Null);
            if (200..300).contains(&status) {
                return v.get("id").and_then(|m| m.as_str()).filter(|m| !m.is_empty()).map(str::to_string).ok_or(("Resend returned no id".into(), false));
            }
            let name = v.get("name").and_then(|m| m.as_str()).unwrap_or("");
            let detail = v.get("message").and_then(|m| m.as_str()).unwrap_or("");
            let retryable = status == 429 || status >= 500 || matches!(name, "application_error" | "internal_server_error");
            Err((format!("Resend {status} {name}: {detail}"), retryable))
        })
    }
}

// ---- fallback and fake ----

struct WithFallback {
    primary: Box<dyn MailSender>,
    secondary: Box<dyn MailSender>,
    secondary_id: String,
}

impl MailSender for WithFallback {
    fn send<'a>(&'a self, to: &'a str, email: &'a Email, template: &'a str) -> BoxFut<'a> {
        Box::pin(async move {
            match self.primary.send(to, email, template).await {
                Ok(r) => Ok(r),
                Err((e, false)) => Err((e, false)),
                Err((e, true)) => match self.secondary.send(to, email, template).await {
                    Ok(r) => Ok(format!("{}:{r}", self.secondary_id)),
                    Err((e2, retry)) => Err((format!("{e}; fallback {}: {e2}", self.secondary_id), retry)),
                },
            }
        })
    }
}

/// Test sender: appends `{to, template, subject, text, html}` to a file.
struct Fake {
    path: String,
}

impl MailSender for Fake {
    fn send<'a>(&'a self, to: &'a str, email: &'a Email, template: &'a str) -> BoxFut<'a> {
        Box::pin(async move {
            use std::io::Write;
            let line = json!({ "to": to, "template": template, "subject": email.subject, "text": email.text, "html": email.html }).to_string();
            let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&self.path).map_err(|e| (format!("fake mail: {e}"), false))?;
            writeln!(f, "{line}").map_err(|e| (format!("fake mail: {e}"), false))?;
            Ok("fake".into())
        })
    }
}

/// `deliverPlatformLoginCode`: true when the provider took it.
pub async fn send_login_code(p: &Platform, to: &str, code: &str) -> bool {
    let Some(email) = login_code(&p.from_name, code) else {
        eprintln!("auth: login_code template missing");
        return false;
    };
    match p.sender.send(to, &email, "login_code").await {
        Ok(_) => true,
        Err((e, _)) => {
            eprintln!("auth: sign-in code not sent: {e}");
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fills_the_template() {
        let e = login_code("A & B", "012345").expect("template");
        assert!(e.subject.contains("012345") && e.subject.contains("A & B"));
        assert!(e.html.contains("A &amp; B") && !e.html.contains("__K"));
        assert!(e.text.contains("012345"));
    }

    #[test]
    fn fills_the_invite_and_sizes_the_title() {
        let short = staff_invite("K", "Shop", "http://x/accept-invitation/a", "o@x.test", "Staff").expect("template");
        assert!(short.html.contains("font-size:40px;line-height:46px") && !short.html.contains("__K"));
        let long = staff_invite("A very long platform name", "A very long store name", "u", "o@x.test", "Staff").expect("template");
        assert!(long.html.contains("font-size:34px;line-height:40px"));
        assert!(long.subject.contains("A very long store name"));
    }

    #[test]
    fn preview_is_padded_to_150_units() {
        let p = preview_html("abc");
        assert!(p.starts_with("abc<div>"));
        assert_eq!(p.matches('\u{FEFF}').count(), 147);
        assert!(!preview_html(&"x".repeat(200)).contains("<div>"));
    }

    #[test]
    fn mailboxes() {
        assert_eq!(format_mailbox(Some("Koomerce"), "a@b.c"), "Koomerce <a@b.c>");
        assert_eq!(format_mailbox(Some("A, B"), "a@b.c"), "\"A, B\" <a@b.c>");
        assert_eq!(format_mailbox(None, "a@b.c"), "a@b.c");
    }
}
