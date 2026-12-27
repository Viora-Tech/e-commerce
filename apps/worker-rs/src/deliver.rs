//! One message to one person, like `deliverMessageTo` (packages/core/src/notifications/deliver-email.ts)
//! with `storeNotificationChannels` (core sender-email/channels.ts): the store's name filled in,
//! nothing sent when the merchant switched the message off, the suppression list checked, the
//! email rendered by the TS render step (src/render.rs) and sent through the platform SES account
//! (src/ses.rs) as `chooseSender` picks From / Reply-To, one `notification` row per send.
//!
//! Channels (`storeNotificationChannels`): the apps in `store.notifications.enabled`, in that
//! order, with their settings decrypted (src/secrets.rs) and checked like each factory's
//! `validateConfig` (a bad config drops the channel, as `resolveNotificationChannels` does):
//! `ses` (the store's own Amazon SES account, tagged with the store) and `whatsapp` (Meta Graph
//! API, `WhatsappChannel.send`). Then the platform sender, unless the store has its own email.
//! The suppression list guards every email channel. The development log channels are not
//! ported: a store that enabled one is refused with an error (it stays on TS).
//!
//! `WHATSAPP_GRAPH_URL` points WhatsApp elsewhere (tests: a fake server); unset it is
//! `https://graph.facebook.com/v26.0` (GRAPH_API).

use crate::db::Cached;
use crate::render::Renderer;
use crate::ses::{self, SendResult, SesConfig};
use deadpool_postgres::Transaction;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

pub const SUPPRESSED_PREFIX: &str = "suppressed:";
const ALWAYS_SEND: [&str; 2] = ["login_code", "login_link"];

pub fn suppressed_error(reason: &str) -> String {
    let why = match reason {
        "hard_bounce" => "this address bounced",
        "soft_bounces" => "this address kept bouncing",
        "complaint" => "this address marked the store\u{2019}s email as spam",
        other => other,
    };
    format!("{SUPPRESSED_PREFIX} {reason}: not sent because {why} (Allow again on the customer page)")
}

/// `parseNotificationSettings(raw)`: (enabled, off); anything that fails the schema is the default.
pub fn notification_settings(raw: Option<&Json>) -> (Vec<String>, Vec<String>) {
    parse_settings(raw).unwrap_or_default()
}

/// The schema check of `parseNotificationSettings`: `None` when it fails (TS then uses the defaults).
pub fn parse_settings(raw: Option<&Json>) -> Option<(Vec<String>, Vec<String>)> {
    let default = None;
    let Some(Json::Object(o)) = raw else { return default };
    let strings = |v: Option<&Json>, max_len: usize, max_items: usize| -> Option<Vec<String>> {
        match v {
            None => Some(vec![]),
            Some(Json::Array(a)) if a.len() <= max_items => a
                .iter()
                .map(|x| x.as_str().filter(|s| !s.is_empty() && s.encode_utf16().count() <= max_len).map(String::from))
                .collect(),
            _ => None,
        }
    };
    let Some(enabled) = strings(o.get("enabled"), usize::MAX, usize::MAX) else { return default };
    let Some(off) = strings(o.get("off"), 64, 64) else { return default };
    if let Some(p) = o.get("providers") {
        let ok = p.as_object().is_some_and(|m| m.values().all(|v| v.as_object().is_some_and(|f| f.values().all(Json::is_string))));
        if !ok {
            return default;
        }
    }
    if o.get("recoverAbandoned").is_some_and(|v| !v.is_boolean()) {
        return default;
    }
    Some((enabled, off))
}

/// `isMessageOn(parseNotificationSettings(raw), template)`.
pub async fn message_on(deps: &Deps<'_>, notifications: Option<&Json>, template: &str) -> anyhow::Result<bool> {
    let (_, off) = notification_settings(notifications);
    Ok(!(off.iter().any(|t| t == template) && deps.render.switchable().await?.iter().any(|t| t == template)))
}

/// `chooseSender` + the platform channel's mailbox (`platformEmailFromEnv().transport.channel`).
pub fn choose_sender(mut cfg: SesConfig, store_name: &str, sender: Option<(Option<String>, String, String, String)>, contact: Option<String>) -> SesConfig {
    let platform_name = cfg.from_name.clone().unwrap_or_default();
    let display = sender.as_ref().and_then(|s| s.0.as_deref()).map(str::trim).filter(|s| !s.is_empty());
    let name = display.map(String::from).or_else(|| Some(store_name.trim().to_string()).filter(|s| !s.is_empty())).unwrap_or(platform_name);
    let own = sender.as_ref().is_some_and(|(_, email, domain, status)| status == "verified" && email.to_lowercase().ends_with(&format!("@{}", domain.to_lowercase())));
    cfg.from_name = Some(name);
    if own {
        cfg.from_email = sender.unwrap().1;
        cfg.reply_to = None;
    } else {
        cfg.reply_to = sender.map(|s| s.1).or(contact);
    }
    cfg
}

#[derive(Debug, Clone)]
pub struct DeliveryResult {
    pub channel: String,
    pub to: String,
    pub ok: bool,
    pub error: Option<String>,
    pub skipped: bool,
}

impl DeliveryResult {
    pub fn to_json(&self) -> Json {
        let mut o = Map::new();
        o.insert("channel".into(), json!(self.channel));
        o.insert("to".into(), json!(self.to));
        o.insert("ok".into(), json!(self.ok));
        if let Some(e) = &self.error {
            o.insert("error".into(), json!(e));
        }
        if self.skipped {
            o.insert("skipped".into(), json!(true));
        }
        Json::Object(o)
    }
}

pub struct Deps<'a> {
    pub http: &'a reqwest::Client,
    pub render: &'a Renderer,
}

/// `deliverMessageTo(ctx, template, to, data, opts)` inside the store's transaction.
pub async fn deliver_message_to(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, template: &str, to_email: Option<&str>, to_phone: Option<&str>, data: &Json) -> anyhow::Result<Vec<DeliveryResult>> {
    let row = tx.q_opt("select name, notifications, contact_email from store where id = $1", &[&store]).await?;
    let store_name: String = row.as_ref().map(|r| r.get(0)).unwrap_or_default();
    let notifications: Option<Json> = row.as_ref().and_then(|r| r.get(1));
    let contact: Option<String> = row.as_ref().and_then(|r| r.get(2));
    let to_email = to_email.filter(|e| !e.is_empty());
    let to_phone = to_phone.filter(|p| !p.is_empty());
    if to_email.is_none() && to_phone.is_none() {
        return Ok(vec![]);
    }
    if !message_on(deps, notifications.as_ref(), template).await? {
        return Ok(vec![]);
    }
    let mut full = Map::new();
    full.insert("customerName".into(), json!(""));
    full.insert("totalLabel".into(), json!(""));
    full.insert("lines".into(), json!([]));
    full.insert("paymentMethodLabel".into(), json!(""));
    if let Json::Object(d) = data {
        for (k, v) in d {
            full.insert(k.clone(), v.clone());
        }
    }
    full.insert("storeName".into(), json!(store_name));
    let full = Json::Object(full);

    let sid = store.to_string();
    let channels = store_channels(tx, store, &store_name, notifications.as_ref(), contact).await?;

    let mut results = Vec::new();
    let mut cache = SendCache::default();
    let mut notes = Notes::default();
    for channel in &channels {
        let address = if channel.is_email() { to_email } else { to_phone };
        let Some(address) = address else { continue };
        let r = send_one(tx, deps, &mut cache, &sid, channel, template, &full, address).await?;
        let (status, _, error) = r.row();
        let id = channel.id();
        notes.push(None, id, template, address, r.row());
        results.push(DeliveryResult { channel: id.to_string(), to: address.to_string(), ok: matches!(r, SendResult::Sent(_)), error: error.map(String::from), skipped: status == "skipped" });
    }
    notes.write(tx, store, false).await?;
    Ok(results)
}

/// Notification rows gathered while sending, written in one insert after the sends (same rows,
/// ids and order as one insert per send; all in the caller's transaction).
#[derive(Default)]
pub struct Notes {
    ids: Vec<Uuid>,
    orders: Vec<Option<Uuid>>,
    channels: Vec<String>,
    templates: Vec<String>,
    to: Vec<String>,
    status: Vec<String>,
    refs: Vec<Option<String>>,
    errors: Vec<Option<String>>,
}

const NOTES_INSERT: &str = "insert into notification (id, store_id, order_id, channel, template, \"to\", status, provider_ref, error) \
     select u.id, $1, u.order_id, u.channel, u.template, u.t, u.status, u.provider_ref, u.error \
     from unnest($2::uuid[], $3::uuid[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[]) as u(id, order_id, channel, template, t, status, provider_ref, error)";
const NOTES_UPSERT: &str = "insert into notification (id, store_id, order_id, channel, template, \"to\", status, provider_ref, error) \
     select u.id, $1, u.order_id, u.channel, u.template, u.t, u.status, u.provider_ref, u.error \
     from unnest($2::uuid[], $3::uuid[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[]) as u(id, order_id, channel, template, t, status, provider_ref, error) \
     on conflict (order_id, channel, template) do update set status = excluded.status, provider_ref = excluded.provider_ref, error = excluded.error";

impl Notes {
    /// One row: (status, provider_ref, error) as `SendResult::row` gives them.
    pub fn push(&mut self, order: Option<Uuid>, channel: &str, template: &str, to: &str, row: (&str, Option<&str>, Option<&str>)) {
        self.ids.push(Uuid::now_v7());
        self.orders.push(order);
        self.channels.push(channel.into());
        self.templates.push(template.into());
        self.to.push(to.into());
        self.status.push(row.0.into());
        self.refs.push(row.1.map(String::from));
        self.errors.push(row.2.map(String::from));
    }

    /// Writes the rows; `upsert` updates the order's row for that channel and template.
    pub async fn write(&self, tx: &Transaction<'_>, store: Uuid, upsert: bool) -> anyhow::Result<()> {
        if self.ids.is_empty() {
            return Ok(());
        }
        let sql = if upsert { NOTES_UPSERT } else { NOTES_INSERT };
        let mut seen = std::collections::HashSet::new();
        if upsert && !self.channels.iter().all(|c| seen.insert(c)) {
            // A channel twice (one upsert cannot touch a row twice): one row at a time, as before.
            for i in 0..self.ids.len() {
                // rust-api-ok: rare fallback when one channel id repeats; same writes in the same order
                tx.exec(sql, &[&store, &self.ids[i..=i].to_vec(), &self.orders[i..=i].to_vec(), &self.channels[i..=i].to_vec(), &self.templates[i..=i].to_vec(), &self.to[i..=i].to_vec(), &self.status[i..=i].to_vec(), &self.refs[i..=i].to_vec(), &self.errors[i..=i].to_vec()]).await?;
            }
            return Ok(());
        }
        tx.exec(sql, &[&store, &self.ids, &self.orders, &self.channels, &self.templates, &self.to, &self.status, &self.refs, &self.errors]).await?;
        Ok(())
    }
}

impl SendResult {
    /// (status, provider_ref, error) as the notification row records them (`sendStatus`).
    pub fn row(&self) -> (&'static str, Option<&str>, Option<&str>) {
        match self {
            SendResult::Sent(id) => ("sent", Some(id.as_str()), None),
            SendResult::Failed(e) if e.starts_with(SUPPRESSED_PREFIX) => ("skipped", None, Some(e.as_str())),
            SendResult::Failed(e) => ("failed", None, Some(e.as_str())),
        }
    }
}

/// What one delivery loads once and reuses across its channels.
#[derive(Default)]
pub struct SendCache {
    suppressions: Option<Vec<(String, String)>>,
    rendered: Option<crate::render::EmailBody>,
    /// Files every email of this message carries (apps' `emailAttachments`).
    pub attachments: Vec<ses::Attachment>,
}

impl SendCache {
    /// The suppression list loaded now (`storeNotificationChannels` loads it with the channels),
    /// for sends made later outside the transaction ([`send_prepared`]).
    pub async fn with_suppressions(tx: &Transaction<'_>) -> anyhow::Result<SendCache> {
        Ok(SendCache { suppressions: Some(active_suppressions(tx).await?), ..Default::default() })
    }

    /// The same suppression list, nothing rendered yet (a message with other data).
    pub fn fresh(&self) -> SendCache {
        SendCache { suppressions: self.suppressions.clone(), ..Default::default() }
    }
}

/// `channel.send({ to, template, data })` for one ported channel, the suppression guard on email.
#[allow(clippy::too_many_arguments)]
pub async fn send_one(tx: &Transaction<'_>, deps: &Deps<'_>, cache: &mut SendCache, sid: &str, channel: &Channel, template: &str, data: &Json, address: &str) -> anyhow::Result<SendResult> {
    if channel.is_email() && cache.suppressions.is_none() {
        cache.suppressions = Some(active_suppressions(tx).await?);
    }
    send_prepared(deps, cache, sid, channel, template, data, address).await
}

/// [`send_one`] with the suppression list already in `cache` (no transaction needed).
pub async fn send_prepared(deps: &Deps<'_>, cache: &mut SendCache, sid: &str, channel: &Channel, template: &str, data: &Json, address: &str) -> anyhow::Result<SendResult> {
    Ok(match channel {
        Channel::Email(cfg) => {
            let key = address.trim().to_lowercase();
            let list = cache.suppressions.as_ref().ok_or_else(|| anyhow::anyhow!("suppression list not loaded"))?;
            let reason = if ALWAYS_SEND.contains(&template) { None } else { list.iter().find(|(e, _)| *e == key).map(|(_, r)| r.clone()) };
            match reason {
                Some(reason) => SendResult::Failed(suppressed_error(&reason)),
                None => {
                    if cache.rendered.is_none() {
                        cache.rendered = Some(deps.render.email(sid, template, data).await?);
                    }
                    let body = cache.rendered.as_ref().unwrap();
                    ses::send_with(deps.http, cfg, address, &body.subject, &body.text, &body.html, &[], &cache.attachments).await
                }
            }
        }
        Channel::Whatsapp(w) => match whatsapp_to(address) {
            None => SendResult::Failed("recipient has no phone".into()),
            Some(to) => {
                let body = deps.render.whatsapp_body(template, data, address, &to, w.use_text_messages, &w.template_language).await?;
                graph_post(deps.http, w, body).await
            }
        },
    })
}

/// `activeSuppressions(tx)`: address (lower case) and reason, for the store in the transaction.
pub async fn active_suppressions(tx: &Transaction<'_>) -> anyhow::Result<Vec<(String, String)>> {
    Ok(tx.q("select email, reason::text from email_suppression where cleared_at is null", &[]).await?.iter().map(|r| (r.get(0), r.get(1))).collect())
}

#[derive(Debug, Clone, PartialEq)]
pub struct WhatsappConfig {
    pub phone_number_id: String,
    pub access_token: String,
    pub template_language: String,
    pub use_text_messages: bool,
}

#[derive(Debug, Clone)]
pub enum Channel {
    Email(SesConfig),
    Whatsapp(WhatsappConfig),
}

impl Channel {
    pub fn is_email(&self) -> bool {
        matches!(self, Channel::Email(_))
    }
    pub fn id(&self) -> &str {
        match self {
            Channel::Email(c) => &c.channel_id,
            Channel::Whatsapp(_) => "whatsapp",
        }
    }
}

fn email_ok(s: &str) -> bool {
    regex::Regex::new(r"^[^\s@]+@[^\s@]+\.[^\s@]+$").unwrap().is_match(s)
}

/// `sesFactory.validateConfig` + `forStore(storeId)`.
pub fn ses_config(raw: &Map<String, Json>, store: &str) -> Option<SesConfig> {
    let get = |k: &str| raw.get(k).and_then(Json::as_str).filter(|s| !s.is_empty()).map(String::from);
    let (region, key, secret, from) = (get("region")?, get("accessKeyId")?, get("secretAccessKey")?, get("fromEmail")?);
    if !email_ok(&from) {
        return None;
    }
    let trimmed = |k: &str| get(k).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let set = trimmed("configurationSetName");
    let topic = trimmed("eventsTopicArn");
    if set.as_deref().is_some_and(|s| !regex::Regex::new(r"^[A-Za-z0-9_-]{1,64}$").unwrap().is_match(s)) {
        return None;
    }
    if topic.as_deref().is_some_and(|t| !regex::Regex::new(r"^arn:aws:sns:[a-z]{2}(-[a-z]+)+-\d:\d{12}:[A-Za-z0-9_-]{1,256}$").unwrap().is_match(t)) {
        return None;
    }
    if topic.is_some() && set.is_none() {
        return None;
    }
    Some(SesConfig {
        region,
        access_key_id: key,
        secret_access_key: secret,
        from_email: from,
        from_name: get("fromName"),
        reply_to: None,
        configuration_set: set,
        tags: vec![("store-id".into(), store.into())],
        channel_id: "ses".into(),
    })
}

/// `whatsappFactory.validateConfig`.
pub fn whatsapp_config(raw: &Map<String, Json>) -> Option<WhatsappConfig> {
    let get = |k: &str| raw.get(k).and_then(Json::as_str).filter(|s| !s.is_empty());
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

/// `storeNotificationChannels` for the ported channel apps.
pub async fn store_channels(tx: &Transaction<'_>, store: Uuid, store_name: &str, notifications: Option<&Json>, contact: Option<String>) -> anyhow::Result<Vec<Channel>> {
    let parsed = parse_settings(notifications);
    let providers = match parsed {
        Some(_) => notifications.and_then(|n| n.get("providers")).and_then(Json::as_object).cloned().unwrap_or_default(),
        None => Map::new(),
    };
    let enabled = parsed.map(|p| p.0).unwrap_or_default();
    let keyring = crate::secrets::keyring_from_env();
    let sid = store.to_string();
    // decryptProviderSettings opens every stored secret (not only enabled ones); one that no key
    // opens fails the whole send, as in TS.
    let mut decrypted: Map<String, Json> = Map::new();
    for (id, cfg) in &providers {
        let mut out = Map::new();
        for (k, v) in cfg.as_object().into_iter().flatten() {
            let v = v.as_str().unwrap_or_default();
            let v = if crate::secrets::is_encrypted(v) { crate::secrets::decrypt(v, &keyring)? } else { v.to_string() };
            out.insert(k.clone(), json!(v));
        }
        decrypted.insert(id.clone(), Json::Object(out));
    }
    let empty = Map::new();
    let mut channels = Vec::new();
    for id in &enabled {
        let cfg = decrypted.get(id).and_then(Json::as_object).unwrap_or(&empty);
        match id.as_str() {
            "ses" => channels.extend(ses_config(cfg, &sid).map(Channel::Email)),
            "whatsapp" => channels.extend(whatsapp_config(cfg).map(Channel::Whatsapp)),
            "log" | "log_sms" => anyhow::bail!("store uses the development log channel {id}; not ported to worker-rs"),
            // An id no factory knows: resolveNotificationChannels drops it.
            _ => {}
        }
    }
    let owns_email = channels.iter().any(Channel::is_email);
    match ses::platform_ses(&sid)? {
        Some(platform) => {
            if !owns_email {
                let sender = tx
                    .q_opt("select display_name, email, domain, status from sender_email limit 1", &[])
                    .await?
                    .map(|r| (r.get::<_, Option<String>>(0), r.get::<_, String>(1), r.get::<_, String>(2), r.get::<_, String>(3)));
                channels.push(Channel::Email(choose_sender(platform, store_name, sender, contact)));
            }
        }
        None => {
            let env = std::env::var("NODE_ENV").unwrap_or_default();
            if !owns_email && env != "production" && env != "test" {
                anyhow::bail!("no platform email account and the development log channel is not ported");
            }
        }
    }
    Ok(channels)
}

/// `whatsappTo`: the full number with its country code, digits only.
pub fn whatsapp_to(phone: &str) -> Option<String> {
    let raw = phone.trim();
    let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    if digits.is_empty() {
        return None;
    }
    if raw.starts_with('+') {
        return Some(digits);
    }
    let indian = (digits.len() == 10 && matches!(digits.as_bytes()[0], b'6'..=b'9')) || (digits.len() == 11 && digits.starts_with('0') && matches!(digits.as_bytes()[1], b'6'..=b'9'));
    if indian {
        return Some(format!("91{}", &digits[digits.len() - 10..]));
    }
    Some(digits)
}

/// `WhatsappChannel.post`: one Graph call; the body is the exact `JSON.stringify` of the payload.
pub async fn graph_post(http: &reqwest::Client, w: &WhatsappConfig, body: String) -> SendResult {
    let base = std::env::var("WHATSAPP_GRAPH_URL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "https://graph.facebook.com/v26.0".into());
    let url = format!("{}/{}/messages", base.trim_end_matches('/'), w.phone_number_id);
    let res = http
        .post(url)
        .header("authorization", format!("Bearer {}", w.access_token))
        .header("content-type", "application/json")
        .timeout(std::time::Duration::from_secs(15))
        .body(body)
        .send()
        .await;
    let res = match res {
        Ok(r) => r,
        Err(e) => return SendResult::Failed(e.to_string()),
    };
    let status = res.status().as_u16();
    let parsed: Json = res.json().await.unwrap_or(json!({}));
    if !(200..300).contains(&status) {
        return SendResult::Failed(parsed.pointer("/error/message").and_then(Json::as_str).map(String::from).unwrap_or_else(|| format!("HTTP {status}")));
    }
    match parsed.pointer("/messages/0/id").and_then(Json::as_str) {
        Some(id) if !id.is_empty() => SendResult::Sent(id.into()),
        _ => SendResult::Failed("no message id in response".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whatsapp_numbers_like_ts() {
        assert_eq!(whatsapp_to("9876543210").as_deref(), Some("919876543210"));
        assert_eq!(whatsapp_to("09876543210").as_deref(), Some("919876543210"));
        assert_eq!(whatsapp_to("+44 7700 900123").as_deref(), Some("447700900123"));
        assert_eq!(whatsapp_to("12345").as_deref(), Some("12345"));
        assert_eq!(whatsapp_to(" abc "), None);
    }

    #[test]
    fn ses_config_like_factory() {
        let m = |v: Json| v.as_object().unwrap().clone();
        let ok = m(json!({"region":"eu-west-1","accessKeyId":"A","secretAccessKey":"S","fromEmail":"a@b.in","configurationSetName":" set-1 "}));
        assert_eq!(ses_config(&ok, "s").unwrap().configuration_set.as_deref(), Some("set-1"));
        assert!(ses_config(&m(json!({"region":"r","accessKeyId":"A","secretAccessKey":"S","fromEmail":"nope"})), "s").is_none());
        assert!(ses_config(&m(json!({"region":"r","accessKeyId":"A","secretAccessKey":"S","fromEmail":"a@b.in","eventsTopicArn":"arn:aws:sns:ap-south-1:123456789012:t"})), "s").is_none());
        assert!(whatsapp_config(&m(json!({"phoneNumberId":"12a","accessToken":"t"}))).is_none());
        assert_eq!(whatsapp_config(&m(json!({"phoneNumberId":"12","accessToken":"t","useTextMessages":"true"}))).unwrap().template_language, "en");
    }
}
