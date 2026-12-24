//! One message to one person, like `deliverMessageTo` (packages/core/src/notifications/deliver-email.ts)
//! with `storeNotificationChannels` (core sender-email/channels.ts): the store's name filled in,
//! nothing sent when the merchant switched the message off, the suppression list checked, the
//! email rendered by the TS render step (src/render.rs) and sent through the platform SES account
//! (src/ses.rs) as `chooseSender` picks From / Reply-To, one `notification` row per send.
//!
//! Ported channel set: the platform sender only. A store with channels of its own (its own SES,
//! WhatsApp, ... in `store.notifications.enabled`) is refused with an error, so such jobs stay on
//! TS until those channels are ported. The development log channel is not ported either.

use crate::render::Renderer;
use crate::ses::{self, SendResult, SesConfig};
use deadpool_postgres::Transaction;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

const SUPPRESSED_PREFIX: &str = "suppressed:";
const ALWAYS_SEND: [&str; 2] = ["login_code", "login_link"];

fn suppressed_error(reason: &str) -> String {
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
    let default = (vec![], vec![]);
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
    (enabled, off)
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
    let row = tx.query_opt("select name, notifications, contact_email from store where id = $1", &[&store]).await?;
    let store_name: String = row.as_ref().map(|r| r.get(0)).unwrap_or_default();
    let notifications: Option<Json> = row.as_ref().and_then(|r| r.get(1));
    let contact: Option<String> = row.as_ref().and_then(|r| r.get(2));
    let to_email = to_email.filter(|e| !e.is_empty());
    let to_phone = to_phone.filter(|p| !p.is_empty());
    let (enabled, off) = notification_settings(notifications.as_ref());
    if to_email.is_none() && to_phone.is_none() {
        return Ok(vec![]);
    }
    if off.iter().any(|t| t == template) && deps.render.switchable().await?.iter().any(|t| t == template) {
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

    // storeNotificationChannels: only the platform sender is ported.
    if !enabled.is_empty() {
        anyhow::bail!("store has its own notification channels ({}); not ported to worker-rs", enabled.join(", "));
    }
    let sid = store.to_string();
    let Some(platform) = ses::platform_ses(&sid)? else {
        let env = std::env::var("NODE_ENV").unwrap_or_default();
        if env == "production" || env == "test" {
            return Ok(vec![]);
        }
        anyhow::bail!("no platform email account and the development log channel is not ported");
    };
    let sender = tx
        .query_opt("select display_name, email, domain, status from sender_email limit 1", &[])
        .await?
        .map(|r| (r.get::<_, Option<String>>(0), r.get::<_, String>(1), r.get::<_, String>(2), r.get::<_, String>(3)));
    let channel = choose_sender(platform, &store_name, sender, contact);

    let mut results = Vec::new();
    // The platform channel needs an email.
    let Some(address) = to_email else { return Ok(results) };
    let suppressed: Option<String> = if ALWAYS_SEND.contains(&template) {
        None
    } else {
        let key = address.trim().to_lowercase();
        tx.query_opt("select reason from email_suppression where cleared_at is null and email = $1 limit 1", &[&key]).await?.map(|r| r.get(0))
    };
    let r = match suppressed {
        Some(reason) => SendResult::Failed(suppressed_error(&reason)),
        None => {
            let body = deps.render.email(&sid, template, &full).await?;
            ses::send(deps.http, &channel, address, &body.subject, &body.text, &body.html, &[]).await
        }
    };
    let (status, provider_ref, error) = match &r {
        SendResult::Sent(id) => ("sent", Some(id.as_str()), None),
        SendResult::Failed(e) if e.starts_with(SUPPRESSED_PREFIX) => ("skipped", None, Some(e.as_str())),
        SendResult::Failed(e) => ("failed", None, Some(e.as_str())),
    };
    tx.execute(
        "insert into notification (id, store_id, channel, template, \"to\", status, provider_ref, error) values ($1, $2, $3, $4, $5, $6, $7, $8)",
        &[&Uuid::now_v7(), &store, &channel.channel_id, &template, &address, &status, &provider_ref, &error],
    )
    .await?;
    results.push(DeliveryResult {
        channel: channel.channel_id.clone(),
        to: address.to_string(),
        ok: matches!(r, SendResult::Sent(_)),
        error: error.map(String::from),
        skipped: status == "skipped",
    });
    Ok(results)
}
