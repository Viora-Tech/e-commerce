//! The sender domain check (`sender-email-verify` sweep, every 5 minutes): `pollSenderEmails` and
//! `checkSenderEmail` (packages/core/src/sender-email/service.ts) with the platform account's SES
//! identities (`SesIdentityProvider`, packages/notifications-ses/src/identity.ts). Every pending
//! sender domain, and every verified one not checked for a day, is asked about in SES; the answer
//! is written on the store's `sender_email` row. A domain SES no longer knows is started again;
//! a verified one without its MAIL FROM gets it set.
//!
//! The SES v2 calls are the SDK's REST JSON requests (same paths and bodies), signed with SigV4.
//! `SES_ENDPOINT` points them elsewhere (tests: a fake server). The development provider
//! (`SENDER_EMAIL_PROVIDER=dev`, the default; `createDevSenderIdentityProvider`) decides offline
//! from the domain alone. Error texts in the log are worded by Rust, not by the SDK; the counts
//! and rows are the same.

use crate::db::Cached;
use super::Ctx;
use chrono::{DateTime, DurationRound, Utc};
use serde_json::{json, Value as Json};
use std::time::Duration;
use deadpool_postgres::Transaction;

/// `MAIL_FROM_SUBDOMAIN` (packages/core/src/sender-email/client.ts).
const MAIL_FROM_SUBDOMAIN: &str = "bounce";
/// Documented default when SES leaves `SigningHostedZone` out.
const DEFAULT_DKIM_ZONE: &str = "dkim.amazonses.com";
const MANAGED_TAG: (&str, &str) = ("managed-by", "waimers-commerce");
const STORE_TAG: &str = "store-id";

/// `SenderIdentityState`.
#[derive(Clone, Debug, PartialEq)]
pub struct IdentityState {
    pub status: &'static str,
    pub dkim_tokens: Vec<String>,
    pub dkim_hosted_zone: String,
    pub mail_from: Option<(String, &'static str)>,
    pub error: Option<&'static str>,
}

fn status_of(raw: Option<&str>, verified: bool) -> &'static str {
    match raw {
        _ if verified => "verified",
        Some("SUCCESS") | Some("Success") => "verified",
        Some("FAILED") | Some("Failed") => "failed",
        _ => "pending",
    }
}

/// `identityState`: the GetEmailIdentity answer to our state.
pub fn identity_state(raw: &Json) -> IdentityState {
    let dkim = &raw["DkimAttributes"];
    let status = status_of(dkim["Status"].as_str().or_else(|| raw["VerificationStatus"].as_str()), raw["VerifiedForSendingStatus"].as_bool() == Some(true));
    let zone = dkim["SigningHostedZone"].as_str().filter(|z| !z.is_empty()).unwrap_or(DEFAULT_DKIM_ZONE);
    let mf = &raw["MailFromAttributes"];
    let mail_from = mf["MailFromDomain"].as_str().filter(|d| !d.is_empty()).map(|d| (d.to_string(), status_of(mf["MailFromDomainStatus"].as_str(), false)));
    let error = match raw["VerificationInfo"]["ErrorType"].as_str() {
        Some("HOST_NOT_FOUND") | Some("TYPE_NOT_FOUND") => Some("records_not_found"),
        Some("INVALID_VALUE") => Some("wrong_value"),
        Some("DNS_SERVER_ERROR") => Some("dns_unreachable"),
        Some("SERVICE_ERROR") => Some("provider_error"),
        _ if status == "failed" => Some("timed_out"),
        _ => None,
    };
    let tokens = dkim["Tokens"].as_array().map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect()).unwrap_or_default();
    IdentityState { status, dkim_tokens: tokens, dkim_hosted_zone: zone.to_string(), mail_from, error }
}

fn tag_value<'a>(raw: &'a Json, key: &str) -> Option<&'a str> {
    raw["Tags"].as_array()?.iter().find(|t| t["Key"].as_str() == Some(key))?["Value"].as_str()
}

/// `isOurs`: made by this platform (and, when both say, for this store).
fn is_ours(raw: &Json, store: Option<&str>) -> bool {
    if tag_value(raw, MANAGED_TAG.0) != Some(MANAGED_TAG.1) {
        return false;
    }
    let owner = tag_value(raw, STORE_TAG);
    match (store, owner) {
        (Some(s), Some(o)) => s == o,
        _ => true,
    }
}

/// An SES v2 error: the SDK's error name (`x-amzn-errortype`, else the body's `__type` / `code`)
/// and its message.
#[derive(Debug)]
struct SesError {
    name: String,
    message: String,
}

impl std::fmt::Display for SesError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.name, self.message)
    }
}
impl std::error::Error for SesError {}

/// The platform account's identities: SES with keys, or none (`sesOnlyIdentities`: nothing exists
/// and nothing can be made).
pub enum Identities {
    /// `createDevSenderIdentityProvider`: never touches the network.
    Dev,
    Ses { region: String, key: String, secret: String, configuration_set: Option<String>, base: String },
    None,
}

impl Identities {
    /// `getPlatformEmail().identities`, from env.
    pub fn from_env() -> anyhow::Result<Identities> {
        let env = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
        let provider = env("SENDER_EMAIL_PROVIDER").unwrap_or_else(|| "dev".into());
        let fallback = env("SENDER_EMAIL_FALLBACK").unwrap_or_else(|| "none".into());
        // The env schema's enums (packages/config/src/env.ts).
        if !["dev", "ses", "resend"].contains(&provider.as_str()) || !["none", "ses", "resend"].contains(&fallback.as_str()) {
            anyhow::bail!("Invalid platform email environment: SENDER_EMAIL_PROVIDER={provider} SENDER_EMAIL_FALLBACK={fallback}");
        }
        if provider == "dev" {
            return Ok(Identities::Dev);
        }
        let ses = match (env("SES_REGION"), env("SES_ACCESS_KEY_ID"), env("SES_SECRET_ACCESS_KEY")) {
            (Some(region), Some(key), Some(secret)) => Some((region, key, secret)),
            _ => None,
        };
        // `requireKeys` for the provider and the fallback, then the platform address.
        let resend = env("RESEND_API_KEY").is_some();
        let require = |p: &str, role: &str| -> anyhow::Result<()> {
            if p == "ses" && ses.is_none() {
                anyhow::bail!("{role}=ses needs SES_REGION, SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY");
            }
            if p == "resend" && !resend {
                anyhow::bail!("{role}=resend needs RESEND_API_KEY");
            }
            Ok(())
        };
        require(&provider, "SENDER_EMAIL_PROVIDER")?;
        if fallback != "none" && fallback != provider {
            require(&fallback, "SENDER_EMAIL_FALLBACK")?;
        }
        if env("PLATFORM_EMAIL_FROM").is_none() {
            anyhow::bail!("SENDER_EMAIL_PROVIDER={provider} needs PLATFORM_EMAIL_FROM");
        }
        Ok(match ses {
            Some((region, key, secret)) => {
                let base = env("SES_ENDPOINT").unwrap_or_else(|| format!("https://email.{region}.amazonaws.com"));
                Identities::Ses { base: base.trim_end_matches('/').to_string(), region, key, secret, configuration_set: env("SES_CONFIGURATION_SET") }
            }
            None => Identities::None,
        })
    }

    /// The dev provider's state for a domain it has checked at least once: `*.test`, `*.example`
    /// and `*.localhost` verify, `fail.*` fails, the rest stays pending; tokens hash the domain.
    fn dev_state(domain: &str, mail_from: Option<String>, checked: bool) -> IdentityState {
        use sha2::{Digest, Sha256};
        let status = if !checked {
            "pending"
        } else if domain.starts_with("fail.") {
            "failed"
        } else if [".test", ".example", ".localhost"].iter().any(|t| domain.ends_with(t)) {
            "verified"
        } else {
            "pending"
        };
        let tokens = (0..3).map(|i| hex::encode(Sha256::digest(format!("{domain}:{i}").as_bytes()))[..32].to_string()).collect();
        IdentityState {
            status,
            dkim_tokens: tokens,
            dkim_hosted_zone: DEFAULT_DKIM_ZONE.into(),
            mail_from: mail_from.map(|d| (d, status)),
            error: if status == "failed" { Some("records_not_found") } else { None },
        }
    }

    async fn call(&self, http: &reqwest::Client, method: &str, path: &str, body: Option<Json>) -> anyhow::Result<Json> {
        let Identities::Ses { region, key, secret, base, .. } = self else { anyhow::bail!("no SES keys") };
        let host = base.split("://").nth(1).unwrap_or(base).split('/').next().unwrap_or("").to_string();
        let bytes = body.as_ref().map(|b| serde_json::to_vec(b).unwrap_or_default()).unwrap_or_default();
        let amz_date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let m = reqwest::Method::from_bytes(method.as_bytes())?;
        let mut req = http.request(m, format!("{base}{path}")).timeout(Duration::from_secs(15));
        if body.is_some() {
            req = req.header("content-type", "application/json");
        }
        for (k, v) in crate::ses::sign_request(region, key, secret, method, &host, path, &bytes, body.is_some(), &amz_date) {
            if k != "host" {
                req = req.header(k, v);
            }
        }
        if body.is_some() {
            req = req.body(bytes);
        }
        let res = req.send().await?;
        let status = res.status().as_u16();
        let header_name = res.headers().get("x-amzn-errortype").and_then(|v| v.to_str().ok()).map(|v| v.split(':').next().unwrap_or(v).to_string());
        let text = res.text().await.unwrap_or_default();
        let parsed: Json = serde_json::from_str(&text).unwrap_or(Json::Null);
        if (200..300).contains(&status) {
            return Ok(if parsed.is_null() { json!({}) } else { parsed });
        }
        let name = header_name
            .or_else(|| parsed["__type"].as_str().map(|t| t.rsplit('#').next().unwrap_or(t).to_string()))
            .or_else(|| parsed["code"].as_str().map(String::from))
            .unwrap_or_else(|| "UnknownError".into());
        let message = parsed["message"].as_str().or_else(|| parsed["Message"].as_str()).unwrap_or("").to_string();
        Err(SesError { name, message }.into())
    }

    fn is_named(err: &anyhow::Error, name: &str) -> bool {
        err.downcast_ref::<SesError>().map(|e| e.name == name).unwrap_or(false)
    }

    async fn get_raw(&self, http: &reqwest::Client, domain: &str) -> anyhow::Result<Option<Json>> {
        if matches!(self, Identities::None) {
            return Ok(None);
        }
        match self.call(http, "GET", &format!("/v2/email/identities/{domain}"), None).await {
            Ok(raw) => Ok(Some(raw)),
            Err(e) if Self::is_named(&e, "NotFoundException") => Ok(None),
            Err(e) => Err(e),
        }
    }

    pub async fn get(&self, http: &reqwest::Client, domain: &str) -> anyhow::Result<Option<IdentityState>> {
        if matches!(self, Identities::Dev) {
            // A worker process never made the identity (the admin did), so the dev provider takes
            // it as known with its default MAIL FROM, now checked once.
            return Ok(Some(Self::dev_state(domain, Some(format!("{MAIL_FROM_SUBDOMAIN}.{domain}")), true)));
        }
        Ok(self.get_raw(http, domain).await?.map(|r| identity_state(&r)))
    }

    /// Never fails: false when SES refused.
    pub async fn set_mail_from(&self, http: &reqwest::Client, domain: &str, mail_from: &str) -> bool {
        match self {
            Identities::None => return false,
            Identities::Dev => return true,
            Identities::Ses { .. } => {}
        }
        let body = json!({ "MailFromDomain": mail_from, "BehaviorOnMxFailure": "USE_DEFAULT_VALUE" });
        self.call(http, "PUT", &format!("/v2/email/identities/{domain}/mail-from"), Some(body)).await.is_ok()
    }

    pub async fn create(&self, http: &reqwest::Client, domain: &str, mail_from: Option<&str>, store: Option<&str>) -> anyhow::Result<IdentityState> {
        if matches!(self, Identities::Dev) {
            return Ok(Self::dev_state(domain, mail_from.map(String::from), false));
        }
        let Identities::Ses { configuration_set, .. } = self else {
            anyhow::bail!("store sender domains need the Amazon SES keys (SES_*); Resend sends the platform address only");
        };
        // The SDK writes the members in its schema order: EmailIdentity, Tags, ..., ConfigurationSetName.
        let mut tags = vec![json!({ "Key": MANAGED_TAG.0, "Value": MANAGED_TAG.1 })];
        if let Some(s) = store {
            tags.push(json!({ "Key": STORE_TAG, "Value": s }));
        }
        let mut body = serde_json::Map::new();
        body.insert("EmailIdentity".into(), json!(domain));
        body.insert("Tags".into(), Json::Array(tags));
        if let Some(c) = configuration_set {
            body.insert("ConfigurationSetName".into(), json!(c));
        }
        if let Err(e) = self.call(http, "POST", "/v2/email/identities", Some(Json::Object(body))).await {
            if !Self::is_named(&e, "AlreadyExistsException") {
                return Err(e);
            }
            let existing = self.get_raw(http, domain).await?;
            if !existing.map(|r| is_ours(&r, store)).unwrap_or(false) {
                anyhow::bail!("{domain} is already set up in the email account by someone else");
            }
        }
        if let Some(mf) = mail_from {
            self.set_mail_from(http, domain, mf).await;
        }
        match self.get(http, domain).await? {
            Some(s) => Ok(s),
            None => anyhow::bail!("SES identity {domain} vanished right after it was created"),
        }
    }
}

/// `checkSenderEmail` without `restartFailed` (the poll never restarts a failed domain). Returns
/// the row's new status, or None when the store has no sender row.
async fn check(tx: &Transaction<'_>, http: &reqwest::Client, ids: &Identities, store: &str) -> anyhow::Result<Option<String>> {
    let Some(row) = tx.q_opt("select id, domain, verified_at from sender_email limit 1", &[]).await? else { return Ok(None) };
    let id: uuid::Uuid = row.get(0);
    let domain: String = row.get(1);
    // Times go through a JS Date in TS: milliseconds, the rest cut off.
    let ms = |t: DateTime<Utc>| t.duration_trunc(chrono::Duration::milliseconds(1)).unwrap_or(t);
    let verified_at: Option<DateTime<Utc>> = row.get::<_, Option<DateTime<Utc>>>(2).map(ms);
    let now = ms(Utc::now());
    let mail_from = format!("{MAIL_FROM_SUBDOMAIN}.{domain}");
    let mut state = match ids.get(http, &domain).await? {
        Some(s) => s,
        None => match ids.create(http, &domain, Some(&mail_from), Some(store)).await {
            Ok(s) => s,
            Err(e) => anyhow::bail!("Could not start verifying {domain}: {e}"),
        },
    };
    // SES refuses MAIL FROM on some pending identities; try again once DKIM is through.
    if state.status == "verified" && state.mail_from.is_none() && ids.set_mail_from(http, &domain, &mail_from).await {
        state.mail_from = Some((mail_from.clone(), "pending"));
    }
    let verified = state.status == "verified";
    let error = if verified { None } else { state.error };
    let verified_at = if verified { Some(verified_at.unwrap_or(now)) } else { None };
    let (mf_domain, mf_status) = match &state.mail_from {
        Some((d, s)) => (Some(d.clone()), Some(s.to_string())),
        None => (None, None),
    };
    let tokens = json!(state.dkim_tokens);
    let out = tx
        .q_opt(
            "update sender_email set status = $2, error = $3, dkim_tokens = $4, dkim_hosted_zone = $5, mail_from_domain = $6, mail_from_status = $7, last_checked_at = $8, verified_at = $9, updated_at = $8 where id = $1 returning status",
            &[&id, &state.status, &error, &tokens, &state.dkim_hosted_zone, &mf_domain, &mf_status, &now, &verified_at],
        )
        .await?;
    Ok(out.map(|r| r.get(0)))
}

/// `pollSenderEmails`: `{ checked, verified, failed }`; one store failing never blocks the rest.
pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let ids = Identities::from_env()?;
    let stores = crate::db::store_ids(&ctx.pool, "select stores_with_sender_email_checks()", &[]).await?;
    let (mut checked, mut verified, mut failed) = (0, 0, 0);
    for store in stores {
        let r: anyhow::Result<Option<String>> = async {
            let mut client = ctx.pool.get().await?;
            let tx = client.transaction().await?;
            // rust-api-ok: one transaction per store (row-level security needs app.store_id per store)
            tx.exec("select set_config('app.store_id', $1, true)", &[&store]).await?;
            let out = check(&tx, &ctx.http, &ids, &store).await?;
            tx.commit().await?;
            Ok(out)
        }
        .await;
        match r {
            Ok(status) => {
                checked += 1;
                if status.as_deref() == Some("verified") {
                    verified += 1;
                }
            }
            Err(e) => {
                failed += 1;
                eprintln!("[sender-email] check for {store} failed: {e}");
            }
        }
    }
    Ok(json!({ "checked": checked, "verified": verified, "failed": failed }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn state_like_ts() {
        let s = identity_state(&json!({ "DkimAttributes": { "Status": "PENDING", "Tokens": ["a", "b"] }, "VerificationInfo": { "ErrorType": "HOST_NOT_FOUND" } }));
        assert_eq!((s.status, s.error, s.dkim_hosted_zone.as_str()), ("pending", Some("records_not_found"), DEFAULT_DKIM_ZONE));
        let s = identity_state(&json!({ "VerificationStatus": "FAILED" }));
        assert_eq!((s.status, s.error), ("failed", Some("timed_out")));
        let s = identity_state(&json!({ "VerifiedForSendingStatus": true, "MailFromAttributes": { "MailFromDomain": "mail.x.in", "MailFromDomainStatus": "SUCCESS" } }));
        assert_eq!(s.mail_from, Some(("mail.x.in".to_string(), "verified")));
        assert!(is_ours(&json!({ "Tags": [{ "Key": "managed-by", "Value": "waimers-commerce" }] }), Some("s")));
        assert!(!is_ours(&json!({ "Tags": [{ "Key": "managed-by", "Value": "waimers-commerce" }, { "Key": "store-id", "Value": "t" }] }), Some("s")));
    }
}
