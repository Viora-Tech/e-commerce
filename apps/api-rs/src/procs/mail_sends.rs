//! Store emails sent (and previewed) inside a request, on the Rust renderer (`crate::mail`) and
//! the store's channels as TS `storeNotificationChannels` builds them
//! (packages/core/src/sender-email/channels.ts; the transports are in `mail/channels.rs`):
//! the apps the store enabled (decrypted from its settings; only the installed apps' factories),
//! its own Amazon SES tagged with the store, WhatsApp (Meta Cloud API), the platform sender
//! (`platformEmailFromEnv`, `chooseSender`, SES or Resend with the fallback) when the store has
//! no email app, the suppression list loaded up front, and the store's look and saved design on
//! every email (`withEmailBrand`, `withEmailDesigns`).
//!
//! Ported (TS file in brackets):
//! - `notifications.sendTest` (services/notifications.service.ts `sendTestMessage`): the sample
//!   message to the signed-in staff member through each email channel, the 5-per-10-minutes limit.
//! - `orders.previewMessage` (core notifications/preview.ts `previewOrderMessage`).
//! - `orders.previewRecovery` and `orders.sendRecovery` (services/draft.service.ts,
//!   core notifications/deliver.ts `deliverCartRecovery`, `recoveryConsented`).
//! - `customers.sendEmail` (services/customer-email.service.ts `emailCustomer`).
//! - `giftCards.resend` (core gift-cards/service.ts `deliverGiftCard`).
//! - `marketing.campaigns.testSend` for block campaigns (core marketing/campaigns.ts
//!   `testSendCampaignEmail`, `renderMarketingEmail` in `mail/marketing.rs`).
//! - `yearRecap.sendTest` lives in `recap.rs` and sends through `marketing_send` here.
//!
//! Every hand-back is decided before the first send (and before the rate limit counts a hit):
//! the dev log channels (`log`, `log-sms`, or the log fallback in development), a platform env TS
//! would refuse, a stored secret no key opens, a provider config the factory check is unsure of,
//! the team reports (their layout needs the dark logo), the store look `store_brand_json` hands
//! back on, a WhatsApp template not listed in `mail/whatsapp.rs`, WhatsApp previews in template
//! mode (`whatsappTemplateSpec`), a draft invoice with store credit on it (`draftStoreCreditDue`),
//! a visual-builder campaign design (MJML), a gift card code that is not plain ASCII, a store SES
//! region that is not a plain host label, and a WhatsApp token that is not a plain header value.
use super::mail_data::{self, format_inr};
use super::writes::record_change;
use super::writes::NEW_ID_SQL;
use super::{exec_c, query_c, query_opt_c, In, Spec, R};
use crate::crypto::Keyring;
use crate::mail::channels::{self as ch, Body, EmailChannel, Endpoints, Kind, Sent, WhatsappConfig};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;
use uuid::Uuid;

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("notifications.sendTest", spec("settings.manage", true)),
    ("orders.previewMessage", spec("orders.read", false)),
    ("orders.previewRecovery", spec("orders.read", false)),
    ("orders.sendRecovery", spec("orders.write", true)),
    ("customers.sendEmail", spec("customers.write", true)),
    ("giftCards.resend", spec("products.write", true)),
    ("marketing.campaigns.testSend", spec("marketing.send", true)),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "notifications.sendTest" => send_test(ctx, i).await,
        "orders.previewMessage" => preview_message(ctx, i).await,
        "orders.previewRecovery" => preview_recovery(ctx, i).await,
        "orders.sendRecovery" => send_recovery(ctx, i).await,
        "customers.sendEmail" => send_email(ctx, i).await,
        "giftCards.resend" => resend_gift_card(ctx, i).await,
        "marketing.campaigns.testSend" => campaign_test_send(ctx, i).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

fn err(code: &'static str, status: u16, msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new(code, status, msg))
}

fn js_trim(s: &str) -> &str {
    crate::mail::js::trim(s)
}

/// The partners' addresses (tests of the transports use local fakes, see `mail/channels.rs`).
fn endpoints() -> Endpoints {
    Endpoints::from_env()
}

// ---- the store's channels ---------------------------------------------------------------------------

pub enum Chan {
    Email(EmailChannel),
    Whatsapp(WhatsappConfig),
    /// `log` / `log-sms` (or the development log fallback): only TS prints them.
    Log { email: bool },
}

impl Chan {
    pub fn id(&self) -> &str {
        match self {
            Chan::Email(e) => &e.id,
            Chan::Whatsapp(_) => "whatsapp",
            Chan::Log { email: true } => "log",
            Chan::Log { email: false } => "log-sms",
        }
    }
    pub fn email(&self) -> bool {
        matches!(self, Chan::Email(_) | Chan::Log { email: true })
    }
}

pub struct Channels {
    pub list: Vec<Chan>,
    /// `activeSuppressions`: (stored email, reason).
    pub suppressed: Vec<(String, String)>,
}

impl Channels {
    /// `channels.find((c) => c.requires === 'phone')`.
    pub fn phone(&self) -> Option<&Chan> {
        self.list.iter().find(|c| !c.email())
    }
}

/// Which installed app makes each notification channel (`providers.json`).
fn plugin_of(id: &str) -> Option<&'static str> {
    match id {
        "log" | "log-sms" => Some("core"),
        "ses" => Some("ses"),
        "whatsapp" => Some("whatsapp"),
        _ => None,
    }
}

/// `storeNotificationChannels(tx, storeId, { registry, settingsSecret, previousSecrets })`.
pub async fn store_channels(ctx: &Ctx<'_>, ring: &Keyring) -> R<Channels> {
    if ring.current.is_none() {
        return Err(back("no SETTINGS_SECRET"));
    }
    let sid = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "apps", "notifications", "name", "contact_email" from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let apps: Option<Value> = row.as_ref().and_then(|r| r.get(0));
    let blob: Option<Value> = row.as_ref().and_then(|r| r.get(1));
    let store_name: String = row.as_ref().and_then(|r| r.get::<_, Option<String>>(2)).unwrap_or_default();
    let contact: Option<String> = row.as_ref().and_then(|r| r.get(3));
    let installed = super::dashboard::apps_installed(apps.as_ref());
    let settings = super::settings_reads::parse_notifications(blob.as_ref()).to_value();
    let providers = super::leftovers4::decrypt_providers(&settings["providers"], ring, "notification settings")?;
    let empty = Map::new();
    let store = sid.to_string();
    let mut list = Vec::new();
    for id in settings["enabled"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        let Some(plugin) = plugin_of(id) else { continue };
        if plugin != "core" && !installed.iter().any(|x| x == plugin) {
            continue;
        }
        let cfg = providers.get(id).and_then(Value::as_object).unwrap_or(&empty);
        if !super::kit_batch15::provider_errors(id, cfg)?.is_empty() {
            continue;
        }
        list.push(match id {
            "log" => Chan::Log { email: true },
            "log-sms" => Chan::Log { email: false },
            "ses" => {
                let c = ch::store_ses(cfg, &store).ok_or_else(|| back("SES config: the factory checks disagree"))?;
                // The region goes into the host name: only what the AWS SDK accepts as one.
                let region_ok = matches!(&c.primary, ch::Transport::Ses { keys, .. } if !keys.region.is_empty() && keys.region.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'));
                if !region_ok {
                    return Err(back("SES region the SDK may refuse"));
                }
                Chan::Email(c)
            }
            _ => {
                let w = ch::whatsapp_config(cfg).ok_or_else(|| back("WhatsApp config: the factory checks disagree"))?;
                if !super::pay_net::header_ok(&format!("Bearer {}", w.access_token)) {
                    return Err(back("WhatsApp access token is not a plain header value"));
                }
                Chan::Whatsapp(w)
            }
        });
    }
    let suppressed = query_c(ctx, r#"select "email", "reason" from "email_suppression" where "email_suppression"."cleared_at" is null"#, &[])
        .await?
        .iter()
        .map(|r| (r.get::<_, String>(0), r.get::<_, String>(1)))
        .collect();
    let platform = ch::platform_from_env().map_err(back)?;
    let dev = !matches!(std::env::var("NODE_ENV").unwrap_or_default().as_str(), "production" | "test");
    match platform {
        None if !list.iter().any(Chan::email) && dev => list.push(Chan::Log { email: true }),
        None => {}
        Some(_) if list.iter().any(|c| c.email() && c.id() != "log") => {}
        Some(p) => {
            let sender = query_opt_c(ctx, r#"select "display_name", "email", "domain", "status" from "sender_email" limit 1"#, &[])
                .await?
                .map(|r| (r.get::<_, Option<String>>(0), r.get::<_, String>(1), r.get::<_, String>(2), r.get::<_, String>(3)));
            let chosen = ch::choose_sender(&store_name, sender.as_ref(), &p.from_email, &p.from_name, contact.as_deref());
            list.push(Chan::Email(ch::platform_channel(&p, &chosen, &store)));
        }
    }
    Ok(Channels { list, suppressed })
}

/// The ring TS passes as `settingsSecret` alone (no previous keys).
fn current_ring(ctx: &Ctx<'_>) -> R<Keyring> {
    let current = ctx.keys.current.clone().ok_or_else(|| back("no SETTINGS_SECRET"))?;
    Ok(Keyring { current: Some(current), previous: vec![] })
}

/// `savedTemplateDesign(tx, storeId, template)`: the stored design when it parses.
async fn saved_design(ctx: &Ctx<'_>, template: &str) -> R<Option<Value>> {
    let row = query_opt_c(
        ctx,
        r#"select "design" from "email_template_design" where ("email_template_design"."store_id" = $1 and "email_template_design"."template" = $2)"#,
        &[&ctx.scope.member.store_id, &template],
    )
    .await?;
    Ok(row.and_then(|r| r.get::<_, Option<Value>>(0)).filter(|d| crate::mail::design::parse(d).is_some()))
}

fn render(template: &str, data: &Value) -> R<Body> {
    if crate::mail::is_report(template) {
        return Err(back("a team report email (its layout needs the dark logo and button colours)"));
    }
    let b = crate::mail::render_email(template, data).ok_or_else(|| back(format!("{template}: a layout the Rust renderer does not draw")))?;
    Ok(Body { subject: b.subject, text: b.text, html: b.html })
}

/// What one email channel's `send` renders: the data with the store's look (`withEmailBrand`,
/// unless `brand` is set) and its saved design (`withEmailDesigns`, unless `design` is set).
async fn transactional_body(ctx: &Ctx<'_>, template: &str, data: &Value) -> R<Body> {
    let mut d = data.clone();
    let o = d.as_object_mut().ok_or_else(|| back("template data is not an object"))?;
    if !crate::mail::js::j(data).k("brand").truthy() {
        o.insert("brand".into(), super::email_preview::store_brand_json(ctx).await?);
    }
    if !o.contains_key("design") && crate::mail::designable(template) {
        if let Some(design) = saved_design(ctx, template).await? {
            o.insert("design".into(), design);
        }
    }
    render(template, &d)
}

/// One transactional email through a channel: the suppression guard, then the transport.
async fn email_send(ep: &Endpoints, chans: &Channels, c: &EmailChannel, to: &str, template: &str, body: &Body) -> Sent {
    if !ch::always_sends(template) {
        if let Some(reason) = ch::suppression_for(&chans.suppressed, to) {
            return Sent::Err { error: ch::suppressed_error(reason), retryable: false };
        }
    }
    ch::send_email(ep, c, to, body, Kind::Template(template)).await
}

/// `marketingChannels(..).email.sendMarketing({ kind: 'email', to, subject, html, text })`, with
/// the suppression guard. None: the store has no email channel. Hands back on a log channel.
pub async fn marketing_send(ctx: &Ctx<'_>, to: &str, body: impl FnOnce() -> R<Body>) -> R<Option<Sent>> {
    let chans = store_channels(ctx, &current_ring(ctx)?).await?;
    let Some(first) = chans.list.iter().find(|c| c.email()) else { return Ok(None) };
    let Chan::Email(c) = first else { return Err(back("the development log channel (TS prints the email)")) };
    let body = body()?;
    if let Some(reason) = ch::suppression_for(&chans.suppressed, to) {
        return Ok(Some(Sent::Err { error: ch::suppressed_error(reason), retryable: false }));
    }
    Ok(Some(ch::send_email(&endpoints(), c, to, &body, Kind::Marketing).await))
}

/// Whether there is an email channel to send marketing through (`!channels.email`), before the
/// email is built (the year recap reads facts first).
pub async fn marketing_channel_ready(ctx: &Ctx<'_>) -> R<bool> {
    let chans = store_channels(ctx, &current_ring(ctx)?).await?;
    match chans.list.iter().find(|c| c.email()) {
        None => Ok(false),
        Some(Chan::Email(_)) => Ok(true),
        Some(_) => Err(back("the development log channel (TS prints the email)")),
    }
}

/// `{ channel, to, ok, error?, skipped? }`.
fn result(channel: &str, to: &str, r: &Sent, with_skipped: bool) -> V {
    let mut o = V::obj().set("channel", channel).set("to", to).set("ok", r.ok());
    if let Some(e) = r.error() {
        o = o.set("error", e);
    }
    if with_skipped && r.suppressed() {
        o = o.set("skipped", true);
    }
    o.build()
}

async fn log_notification(ctx: &Ctx<'_>, channel: &str, template: &str, to: &str, r: &Sent) -> R<()> {
    let (status, provider_ref, error) = r.row();
    exec_c(
        ctx,
        &format!(r#"insert into "notification" ("id", "store_id", "channel", "template", "to", "status", "provider_ref", "error") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7)"#),
        &[&ctx.scope.member.store_id, &channel, &template, &to, &status, &provider_ref, &error],
    )
    .await?;
    Ok(())
}

// ---- input helpers ------------------------------------------------------------------------------------

/// `MESSAGE_CATALOGUE.map((m) => m.id)`.
fn message_ids() -> &'static [String] {
    static IDS: OnceLock<Vec<String>> = OnceLock::new();
    IDS.get_or_init(|| {
        let all: Vec<Value> = serde_json::from_str(include_str!("consts/message_catalogue.json")).unwrap_or_default();
        all.iter().filter_map(|m| m["id"].as_str().map(str::to_string)).collect()
    })
}

/// `isMessageOn`: a switchable (automatic) message the store turned off.
async fn message_on(ctx: &Ctx<'_>, template: &str) -> R<bool> {
    let all: Vec<Value> = serde_json::from_str(include_str!("consts/message_catalogue.json")).unwrap_or_default();
    let switchable = all.iter().any(|m| m["id"].as_str() == Some(template) && m["trigger"].as_str() == Some("auto"));
    if !switchable {
        return Ok(true);
    }
    let blob: Option<Value> = query_opt_c(ctx, r#"select "notifications" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let s = super::settings_reads::parse_notifications(blob.as_ref()).to_value();
    Ok(!s["off"].as_array().is_some_and(|a| a.iter().any(|x| x.as_str() == Some(template))))
}

/// `customMessage`: None when absent; the trimmed fields when valid; Err on a Zod refusal.
fn custom_of(o: &Map<String, Value>) -> R<Option<Value>> {
    match o.get("custom") {
        None => Ok(None),
        Some(Value::Object(c)) => {
            let mut out = Map::new();
            for (k, max) in [("subject", 200usize), ("message", 2000)] {
                match c.get(k) {
                    None => {}
                    Some(Value::String(s)) => {
                        let t = js_trim(s);
                        if t.encode_utf16().count() > max {
                            return Err(bad("custom"));
                        }
                        out.insert(k.into(), json!(t));
                    }
                    _ => return Err(bad("custom")),
                }
            }
            Ok(Some(Value::Object(out)))
        }
        _ => Err(bad("custom")),
    }
}

fn uuid_in(o: &Map<String, Value>, k: &str) -> R<Uuid> {
    o.get(k).and_then(super::input::uuid_item).and_then(|s| Uuid::parse_str(&s).ok()).ok_or_else(|| bad(k))
}

fn email_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$").expect("email re"))
}

// ---- notifications.sendTest ---------------------------------------------------------------------------

async fn send_test(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = match i.raw().as_object().map(|o| o.get("id")) {
        Some(Some(Value::String(s))) if message_ids().iter().any(|m| m == s) => s.clone(),
        _ => return Err(bad("id")),
    };
    let to = ctx.session.email.clone();
    if to.is_empty() {
        return Err(err("BAD_REQUEST", 400, "Your account has no email address."));
    }
    // Everything that could hand back runs before the limit counts this call.
    let chans = store_channels(ctx, ctx.keys).await?;
    let emails: Vec<&Chan> = chans.list.iter().filter(|c| c.email()).collect();
    if emails.iter().any(|c| matches!(c, Chan::Log { .. })) {
        return Err(back("the development log channel (TS prints the email)"));
    }
    let name = super::email_preview::store_name(ctx).await?;
    let mut data = crate::mail::samples::dated(&id, chrono::Utc::now().timestamp_millis()).ok_or_else(|| back(format!("no sample for {id}")))?;
    if !name.is_empty() {
        data["storeName"] = json!(name);
    }
    let body = if emails.is_empty() { None } else { Some(transactional_body(ctx, &id, &data).await?) };
    if let Some(minutes) = super::kit_writes_store2::rate_limit(ctx, "notifications-send-test", &ctx.scope.member.store_id.to_string(), 5, 10 * 60_000).await? {
        return Err(err("TOO_MANY_REQUESTS", 429, format!("Too many test messages. Try again in about {minutes} minute(s).")));
    }
    let out = match body {
        None => V::obj().set("ok", false).set("sent", 0i64).set("error", "no_channel").set("to", to.as_str()).build(),
        Some(body) => {
            let ep = endpoints();
            let (mut sent, mut last): (i64, Option<String>) = (0, None);
            for c in &emails {
                let Chan::Email(c) = c else { continue };
                let r = email_send(&ep, &chans, c, &to, &id, &body).await;
                match r.error() {
                    None => sent += 1,
                    Some(e) => last = Some(e.to_string()),
                }
            }
            let mut o = V::obj().set("ok", sent > 0).set("sent", sent);
            if sent == 0 {
                if let Some(e) = last {
                    o = o.set("error", e);
                }
            }
            o.set("to", to.as_str()).build()
        }
    };
    record_change(ctx, "notifications.sendTest", &i, &out).await;
    Ok(out)
}

// ---- orders.previewMessage ----------------------------------------------------------------------------

const ORDER_PREVIEW_TEMPLATES: [&str; 6] = ["draft_invoice", "balance_request", "payment_reminder", "order_link", "cod_pay_online", "order_placed"];

/// `whatsappAsSent(channel, message)` for the store's phone channel: test mode only.
fn whatsapp_as_sent(c: &Chan, template: &str, data: &Value) -> R<(String, bool)> {
    match c {
        Chan::Whatsapp(w) if w.use_text_messages => Ok((crate::mail::render_whatsapp(template, data).ok_or_else(|| back("WhatsApp text"))?, true)),
        Chan::Whatsapp(_) => Err(back("WhatsApp preview in template mode (whatsappTemplateSpec stays on TS)")),
        _ => Err(back("the development SMS log channel")),
    }
}

fn recipient(email: &Option<String>, phone: &Option<String>) -> V {
    let mut o = V::obj();
    if let Some(e) = email {
        o = o.set("email", e.as_str());
    }
    if let Some(p) = phone {
        o = o.set("phone", p.as_str());
    }
    o.build()
}

fn spread(base: &Map<String, Value>, extra: &[(&str, Value)]) -> Value {
    let mut m = base.clone();
    for (k, v) in extra {
        m.insert((*k).to_string(), v.clone());
    }
    Value::Object(m)
}

async fn preview_message(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = i.raw().as_object().ok_or_else(|| bad("not an object"))?;
    let order = uuid_in(o, "orderId")?;
    let template = o.get("template").and_then(Value::as_str).filter(|t| ORDER_PREVIEW_TEMPLATES.contains(t)).ok_or_else(|| bad("template"))?.to_string();
    let custom = custom_of(o)?;
    let secret = ctx.keys.current.clone().ok_or_else(|| back("no SETTINGS_SECRET"))?;
    let chans = store_channels(ctx, &current_ring(ctx)?).await?;
    let origin = super::drafts::storefront_origin(ctx).await?;
    let Some(built) = mail_data::build_template_data(ctx, &order, &origin, &secret).await? else {
        return Err(err("NOT_FOUND", 404, "Order not found"));
    };
    let order_s = order.to_string();
    let mut action_url: Option<String> = None;
    if template == "balance_request" && built.balance_owed > 0 {
        action_url = Some(mail_data::balance_url(&order_s, &secret, &origin));
    }
    let mut reminder = false;
    if template == "draft_invoice" {
        let from_checkout = built.draft_source.as_deref() == Some("checkout");
        action_url = Some(if from_checkout { mail_data::thank_you_url(&order_s, built.number, &secret, &origin) } else { mail_data::invoice_url(&order_s, &secret, &origin) });
        let sent = query_opt_c(ctx, r#"select 1 from "notification" where "order_id" = $1 and "template" = 'draft_invoice' and "status" = 'sent' limit 1"#, &[&order]).await?;
        reminder = from_checkout || sent.is_some();
        if query_opt_c(ctx, r#"select 1 from "payment" where "order_id" = $1 and "provider" = 'store_credit' limit 1"#, &[&order]).await?.is_some() {
            return Err(back("a draft invoice with store credit (draftStoreCreditDue)"));
        }
    }
    let credit = if template == "order_placed" { mail_data::order_placed_credit(ctx, &order).await? } else { None };
    let design = saved_design(ctx, &template).await?;
    let brand = super::email_preview::store_brand_json(ctx).await?;
    let mut base = built.data.clone();
    if let Some(c) = &credit {
        base.insert("storeCredit".into(), c.clone());
    }
    if let Some(d) = &design {
        base.insert("design".into(), d.clone());
    }
    let mut extra: Vec<(&str, Value)> = vec![("brand", brand)];
    if let Some(u) = &action_url {
        extra.push(("actionUrl", json!(u)));
    }
    if reminder {
        extra.push(("reminder", json!(true)));
    }
    if let Some(c) = &custom {
        extra.push(("custom", c.clone()));
    }
    let data = spread(&base, &extra);
    let email = render(&template, &data)?;
    let default_subject = if custom.as_ref().and_then(|c| c.get("subject")).and_then(Value::as_str).is_some_and(|s| !s.is_empty()) {
        let plain = if reminder { spread(&base, &[("reminder", json!(true))]) } else { Value::Object(base.clone()) };
        render(&template, &plain)?.subject
    } else {
        email.subject.clone()
    };
    let chat = crate::mail::render_whatsapp(&template, &data).ok_or_else(|| back("WhatsApp text"))?;
    let sent = match chans.phone() {
        Some(c) => Some(whatsapp_as_sent(c, &template, &data)?),
        None => None,
    };
    let on = message_on(ctx, &template).await?;
    Ok(V::obj()
        .set("to", recipient(&built.email, &built.phone))
        .set("subject", email.subject)
        .set("defaultSubject", default_subject)
        .set("html", email.html)
        .set("whatsapp", sent.as_ref().map(|s| s.0.clone()))
        .set("whatsappNote", sent.as_ref().is_some_and(|s| s.1))
        .set("chatText", chat)
        .set("on", on)
        .build())
}

// ---- abandoned checkouts ------------------------------------------------------------------------------

async fn preview_recovery(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = i.raw().as_object().ok_or_else(|| bad("not an object"))?;
    let cart = uuid_in(o, "cartId")?;
    let custom = custom_of(o)?;
    let secret = ctx.keys.current.clone().ok_or_else(|| back("no SETTINGS_SECRET"))?;
    let origin = super::drafts::storefront_origin(ctx).await?;
    let chans = store_channels(ctx, &current_ring(ctx)?).await?;
    let action = mail_data::recovery_url(&cart.to_string(), &secret, &origin);
    let Some(built) = mail_data::build_cart_template_data(ctx, &cart, &action).await? else {
        return Err(err("NOT_FOUND", 404, "Checkout not found"));
    };
    let template = "checkout_recovery";
    let brand = super::email_preview::store_brand_json(ctx).await?;
    let design = saved_design(ctx, template).await?;
    let mut base = built.data.clone();
    if let Some(d) = &design {
        base.insert("design".into(), d.clone());
    }
    let mut extra: Vec<(&str, Value)> = vec![("brand", brand)];
    if let Some(c) = &custom {
        extra.push(("custom", c.clone()));
    }
    let data = spread(&base, &extra);
    let email = render(template, &data)?;
    let default_subject = if custom.as_ref().and_then(|c| c.get("subject")).and_then(Value::as_str).is_some_and(|s| !s.is_empty()) {
        render(template, &Value::Object(base.clone()))?.subject
    } else {
        email.subject.clone()
    };
    let sent = match chans.phone() {
        Some(c) => Some(whatsapp_as_sent(c, template, &data)?),
        None => None,
    };
    let chat = crate::mail::render_whatsapp(template, &data).ok_or_else(|| back("WhatsApp text"))?;
    Ok(V::obj()
        .set("to", recipient(&built.email, &built.phone))
        .set("subject", email.subject)
        .set("defaultSubject", default_subject)
        .set("html", email.html)
        .set("whatsapp", sent.as_ref().map(|s| s.0.clone()))
        .set("whatsappNote", sent.as_ref().is_some_and(|s| s.1))
        .set("chatText", chat)
        .set("on", true)
        .build())
}

/// `phoneLookupVariants(raw)`.
fn phone_variants(raw: &str) -> Vec<String> {
    let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    if digits.is_empty() {
        return vec![];
    }
    let local = if digits.len() >= 10 { digits[digits.len() - 10..].to_string() } else { digits.clone() };
    let mut out: Vec<String> = Vec::new();
    for v in [digits.clone(), local.clone(), format!("91{local}"), format!("0{local}")] {
        if !out.contains(&v) {
            out.push(v);
        }
    }
    out
}

/// `recoveryConsented(ctx, cartId, requires, to, secret)` with the cart's customer already read.
async fn recovery_consented(ctx: &Ctx<'_>, customer: Option<Uuid>, email: bool, to: &str, secret: &str) -> R<bool> {
    let variants = if email { vec![] } else { phone_variants(to) };
    let owner_email = email.then(|| js_trim(to).to_lowercase());
    let owns = email || !variants.is_empty();
    if customer.is_none() && !owns {
        return Ok(true);
    }
    let indexes: Vec<String> = variants.iter().map(|v| crate::crypto::phone_blind_index(v, secret)).collect();
    let flag = if email { "accepts_marketing" } else { "accepts_whatsapp" };
    // rust-api-ok: only fixed SQL fragments (a fixed column name) go into the text, never values
    let sql = format!(
        r#"select "{flag}", "unsubscribed_at" is not null, "anonymised_at" is not null from "customer" where ("id" = $1 or ($2 and "email" = $3) or ($4 and ("phone_index" = any($5) or "phone" = any($6))))"#
    );
    let rows = query_c(ctx, &sql, &[&customer, &email, &owner_email, &(!email && owns), &indexes, &variants]).await?;
    Ok(rows.iter().all(|r| r.get::<_, bool>(0) && !r.get::<_, bool>(1) && !r.get::<_, bool>(2)))
}

enum Plan<'a> {
    Email(&'a EmailChannel, String),
    Whatsapp(&'a WhatsappConfig, String, Option<String>),
    NoConsent(&'a str, String),
}

async fn send_recovery(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = i.raw().as_object().ok_or_else(|| bad("not an object"))?;
    let cart = uuid_in(o, "cartId")?;
    let custom = custom_of(o)?;
    let secret = ctx.keys.current.clone().ok_or_else(|| back("no SETTINGS_SECRET"))?;
    let origin = super::drafts::storefront_origin(ctx).await?;
    let action = mail_data::recovery_url(&cart.to_string(), &secret, &origin);
    let template = "checkout_recovery";
    let no_channel = || err("PRECONDITION_FAILED", 412, "Enable an email or WhatsApp channel in Settings first");
    let Some(built) = mail_data::build_cart_template_data(ctx, &cart, &action).await? else { return Err(no_channel()) };
    let mut data = Value::Object(built.data.clone());
    if let Some(c) = &custom {
        data["custom"] = c.clone();
    }
    let chans = store_channels(ctx, &current_ring(ctx)?).await?;
    let done: Vec<String> = query_c(ctx, r#"select "channel" from "notification" where "cart_id" = $1 and "template" = 'checkout_recovery' and "status" in ('sent', 'skipped')"#, &[&cart])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    // Decide every channel (and render) before the first send.
    let mut plans: Vec<Plan> = Vec::new();
    let mut body: Option<Body> = None;
    for c in &chans.list {
        let to = if c.email() { built.email.clone() } else { built.phone.clone() };
        let Some(to) = to.filter(|t| !t.is_empty()) else { continue };
        if done.iter().any(|d| d == c.id()) {
            continue;
        }
        if !recovery_consented(ctx, built.customer, c.email(), &to, &secret).await? {
            plans.push(Plan::NoConsent(c.id(), to));
            continue;
        }
        match c {
            Chan::Log { .. } => return Err(back("the development log channel (TS prints the message)")),
            Chan::Email(e) => {
                if body.is_none() {
                    body = Some(transactional_body(ctx, template, &data).await?);
                }
                plans.push(Plan::Email(e, to));
            }
            Chan::Whatsapp(w) => {
                let payload = match ch::whatsapp_to(&to) {
                    None => None,
                    Some(digits) => Some(crate::mail::whatsapp::payload(w, template, &data, &digits).ok_or_else(|| back("WhatsApp message for checkout_recovery"))?),
                };
                plans.push(Plan::Whatsapp(w, to, payload));
            }
        }
    }
    let ep = endpoints();
    let mut results: Vec<V> = Vec::new();
    let (mut sent, mut all_no_consent) = (0i64, true);
    for p in &plans {
        let (id, to, r) = match p {
            Plan::NoConsent(id, to) => {
                results.push(V::obj().set("channel", *id).set("to", to.as_str()).set("ok", false).set("error", "no_consent").build());
                continue;
            }
            Plan::Email(e, to) => (e.id.as_str(), to, email_send(&ep, &chans, e, to, template, body.as_ref().expect("rendered")).await),
            Plan::Whatsapp(w, to, payload) => (
                "whatsapp",
                to,
                match payload {
                    None => Sent::Err { error: "recipient has no phone".into(), retryable: false },
                    Some(b) => ch::graph_post(&ep, w, b.clone()).await,
                },
            ),
        };
        all_no_consent = false;
        let (status, provider_ref, error) = r.row();
        exec_c(
            ctx,
            &format!(
                r#"insert into "notification" ("id", "store_id", "cart_id", "channel", "template", "to", "status", "provider_ref", "error") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8)
                   on conflict ("cart_id", "channel", "template") where cart_id is not null do update set "status" = excluded."status", "provider_ref" = excluded."provider_ref", "error" = excluded."error""#
            ),
            &[&ctx.scope.member.store_id, &cart, &id, &template, &to.as_str(), &status, &provider_ref, &error],
        )
        .await?;
        if r.ok() {
            sent += 1;
        }
        results.push(result(id, to, &r, true));
    }
    if sent > 0 {
        let at = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(chrono::Utc::now().timestamp_millis()).unwrap_or_default();
        exec_c(ctx, r#"update "cart" set "recovery_sent_at" = $2 where "cart"."id" = $1"#, &[&cart, &at]).await?;
    }
    if results.is_empty() {
        return Err(no_channel());
    }
    if all_no_consent {
        return Err(err("PRECONDITION_FAILED", 412, "This customer has not agreed to marketing messages, so no recovery was sent"));
    }
    let out = V::obj().set("sent", sent).set("results", results).build();
    record_change(ctx, "orders.sendRecovery", &i, &out).await;
    Ok(out)
}

// ---- customers.sendEmail ------------------------------------------------------------------------------

/// A required `z.string().trim().min(min).max(max)`.
fn trimmed(o: &Map<String, Value>, k: &str, min: usize, max: usize) -> R<String> {
    match o.get(k) {
        Some(Value::String(s)) => {
            let t = js_trim(s);
            let n = t.encode_utf16().count();
            if n < min || n > max {
                return Err(bad(k));
            }
            Ok(t.to_string())
        }
        _ => Err(bad(k)),
    }
}

async fn send_email(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let o = i.raw().as_object().ok_or_else(|| bad("not an object"))?;
    let id = uuid_in(o, "id")?;
    let subject = trimmed(o, "subject", 1, 200)?;
    let message = trimmed(o, "message", 1, 5000)?;
    let Some(row) = query_opt_c(ctx, r#"select "email", "name" from "customer" where "customer"."id" = $1"#, &[&id]).await? else {
        return Err(err("NOT_FOUND", 404, "Customer not found"));
    };
    let email: Option<String> = row.get(0);
    let Some(email) = email.filter(|e| !e.is_empty()) else {
        return Err(err("BAD_REQUEST", 400, "This customer has no email address"));
    };
    let name: Option<String> = row.get(1);
    let template = "customer_message";
    let store_name = super::email_preview::store_name(ctx).await?;
    let chans = store_channels(ctx, &current_ring(ctx)?).await?;
    let data = json!({
        "customerName": name.map(|n| n.split(' ').next().unwrap_or("").to_string()).unwrap_or_default(),
        "totalLabel": "",
        "lines": [],
        "paymentMethodLabel": "",
        "custom": { "subject": subject, "message": message },
        "storeName": store_name,
    });
    let emails: Vec<&Chan> = chans.list.iter().filter(|c| c.email()).collect();
    if emails.iter().any(|c| matches!(c, Chan::Log { .. })) {
        return Err(back("the development log channel (TS prints the email)"));
    }
    let body = if emails.is_empty() { None } else { Some(transactional_body(ctx, template, &data).await?) };
    let ep = endpoints();
    let mut results: Vec<(String, Sent)> = Vec::new();
    for c in emails {
        let Chan::Email(c) = c else { continue };
        let r = email_send(&ep, &chans, c, &email, template, body.as_ref().expect("rendered")).await;
        log_notification(ctx, &c.id, template, &email, &r).await?;
        results.push((c.id.clone(), r));
    }
    if results.is_empty() {
        return Err(err("PRECONDITION_FAILED", 412, "Set up an email channel in Settings → Notifications first"));
    }
    if !results.iter().any(|(_, r)| r.ok()) {
        let msg = match results[0].1.error().filter(|e| !e.is_empty()) {
            Some(e) => format!("The email was not sent: {e}"),
            None => "The email was not sent".into(),
        };
        return Err(err("BAD_GATEWAY", 502, msg));
    }
    let author = ctx.session.email.clone();
    exec_c(
        ctx,
        &format!(r#"insert into "customer_note" ("id", "store_id", "customer_id", "body", "author") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
        &[&ctx.scope.member.store_id, &id, &format!("Emailed: {subject}"), &author],
    )
    .await?;
    let out = V::obj().set("sentTo", email.as_str()).build();
    record_change(ctx, "customers.sendEmail", &i, &out).await;
    Ok(out)
}

// ---- giftCards.resend ---------------------------------------------------------------------------------

fn gift_card_error(reason: &str, msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(json!({ "reason": reason })))
}

/// `formatGiftCardCode`: upper case, letters and digits only, in groups of four.
fn format_gift_card_code(code: &str) -> R<String> {
    if !code.is_ascii() {
        return Err(back("gift card code with non-ASCII text (JS upper casing)"));
    }
    let clean: Vec<char> = code.to_ascii_uppercase().chars().filter(char::is_ascii_alphanumeric).collect();
    Ok(clean.chunks(4).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join(" "))
}

/// `longDate(ymd)`: "21 November 2026".
fn long_ymd(d: chrono::NaiveDate) -> String {
    use chrono::Datelike;
    const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    format!("{} {} {}", d.day(), MONTHS[d.month0() as usize], d.year())
}

async fn resend_gift_card(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let o = i.raw().as_object().ok_or_else(|| bad("not an object"))?;
    let id = uuid_in(o, "id")?;
    let to_in = match o.get("to") {
        None => None,
        Some(Value::String(s)) if email_re().is_match(s) => Some(s.clone()),
        Some(_) => return Err(bad("to")),
    };
    // `giftCardChannels` runs before the card is read.
    let chans = store_channels(ctx, &current_ring(ctx)?).await?;
    let emails: Vec<&Chan> = chans.list.iter().filter(|c| c.email()).collect();
    let row = query_opt_c(
        ctx,
        r#"select "gift_card"."code_cipher", "gift_card"."recipient_email", "customer"."email", "gift_card"."recipient_name", "customer"."name", "gift_card"."balance_paise"::int8, "gift_card"."expires_on", "gift_card"."message"
           from "gift_card" left join "customer" on "customer"."id" = "gift_card"."customer_id" where "gift_card"."id" = $1"#,
        &[&id],
    )
    .await?;
    let Some(row) = row else { return Err(gift_card_error("not_found", "Gift card not found")) };
    let cipher: Option<String> = row.get(0);
    let Some(cipher) = cipher else { return Err(gift_card_error("not_allowed", "This gift card code can no longer be sent")) };
    let (recipient, cu_email): (Option<String>, Option<String>) = (row.get(1), row.get(2));
    let to = to_in.map(|t| js_trim(&t).to_lowercase()).filter(|t| !t.is_empty()).or(recipient.filter(|r| !r.is_empty())).or(cu_email.filter(|e| !e.is_empty()));
    let out = match to {
        None => V::J(json!([{ "channel": "email", "to": "", "ok": false, "error": "No email address to send to" }])),
        Some(to) if emails.is_empty() => V::J(json!([{ "channel": "email", "to": to, "ok": false, "error": "No email channel is enabled" }])),
        Some(to) => {
            if emails.iter().any(|c| matches!(c, Chan::Log { .. })) {
                return Err(back("the development log channel (TS prints the email)"));
            }
            let code = match crate::crypto::decrypt_secret(&cipher, &current_ring(ctx)?) {
                Ok(Some(c)) => c,
                _ => return Err(back("gift card code does not decrypt (TS throws)")),
            };
            let store_name = super::email_preview::store_name(ctx).await?;
            let (rname, cname): (Option<String>, Option<String>) = (row.get(3), row.get(4));
            let balance: i64 = row.get(5);
            let expires: Option<chrono::NaiveDate> = row.get(6);
            let message: Option<String> = row.get(7);
            let mut gc = Map::new();
            gc.insert("code".into(), json!(format_gift_card_code(&code)?));
            gc.insert("balanceLabel".into(), json!(format_inr(balance)));
            if let Some(d) = expires {
                gc.insert("expiresLabel".into(), json!(long_ymd(d)));
            }
            if let Some(m) = message {
                gc.insert("message".into(), json!(m));
            }
            let data = json!({
                "storeName": store_name,
                "customerName": rname.filter(|n| !n.is_empty()).or(cname.filter(|n| !n.is_empty())).unwrap_or_else(|| "there".into()),
                "totalLabel": format_inr(balance),
                "lines": [],
                "paymentMethodLabel": "",
                "giftCard": Value::Object(gc),
            });
            let template = "gift_card_issued";
            let body = transactional_body(ctx, template, &data).await?;
            let ep = endpoints();
            let mut results: Vec<V> = Vec::new();
            let mut any = false;
            for c in emails {
                let Chan::Email(c) = c else { continue };
                let r = email_send(&ep, &chans, c, &to, template, &body).await;
                log_notification(ctx, &c.id, template, &to, &r).await?;
                any |= r.ok();
                results.push(result(&c.id, &to, &r, false));
            }
            if any {
                let at = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(chrono::Utc::now().timestamp_millis()).unwrap_or_default();
                exec_c(ctx, r#"update "gift_card" set "delivered_at" = $2 where "gift_card"."id" = $1"#, &[&id, &at]).await?;
            }
            V::A(results)
        }
    };
    record_change(ctx, "giftCards.resend", &i, &out).await;
    Ok(out)
}

// ---- marketing.campaigns.testSend ---------------------------------------------------------------------

async fn campaign_test_send(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = super::kit_writes_a::parse_in(crate::zprog!("in_campaigns_test_send"), &i)?;
    if i.raw().get("design").is_some_and(|d| !d.is_null()) {
        return Err(back("a visual-builder design (MJML compile stays on TS)"));
    }
    let s = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let blocks = input.get("blocks").and_then(Value::as_array).cloned().unwrap_or_default();
    let origin = super::drafts::storefront_origin(ctx).await?;
    let row = query_opt_c(ctx, r#"select "name", "address" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let store_name: String = row.as_ref().and_then(|r| r.get::<_, Option<String>>(0)).unwrap_or_default();
    let address = super::email_preview::email_footer_address(row.as_ref().and_then(|r| r.get::<_, Option<Value>>(1)).as_ref());
    let merge: Vec<(&'static str, String)> = vec![("first_name", "Asha".into()), ("name", "Asha Menon".into()), ("store_name", store_name.clone()), ("shop_url", origin.clone())];
    let (prefix, subject, preview) = (s("testPrefix"), s("subject"), s("previewText"));
    let to = s("to");
    let full_subject = js_trim(&format!("{prefix} {}", crate::mail::marketing::apply_merge_tags(&subject, &merge))).to_string();
    let r = marketing_send(ctx, &to, || {
        let mctx = crate::mail::marketing::Ctx { store_name: &store_name, store_address: address.as_deref(), shop_url: &origin, preview_text: &preview, merge: merge.clone() };
        let (html, text) = crate::mail::marketing::render(&blocks, &mctx);
        Ok(Body { subject: full_subject.clone(), text, html })
    })
    .await?;
    match r {
        None => Err(err("BAD_REQUEST", 400, "no email channel is enabled")),
        Some(Sent::Ok(_)) => Ok(V::obj().set("ok", true).build()),
        Some(Sent::Err { error, .. }) => Err(err("BAD_REQUEST", 400, error)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phone_variants_like_ts() {
        assert_eq!(phone_variants("+91 98765 43210"), vec!["919876543210", "9876543210", "09876543210"]);
        assert_eq!(phone_variants("9876543210"), vec!["9876543210", "919876543210", "09876543210"]);
        assert!(phone_variants("abc").is_empty());
    }

    #[test]
    fn gift_card_codes_and_dates() {
        assert_eq!(format_gift_card_code("abcd-efgh-jkl").ok().as_deref(), Some("ABCD EFGH JKL"));
        assert_eq!(long_ymd(chrono::NaiveDate::from_ymd_opt(2027, 9, 3).unwrap()), "3 September 2027");
    }

    #[test]
    fn custom_message_and_inputs() {
        let o = |v: Value| v.as_object().cloned().unwrap();
        assert_eq!(custom_of(&o(json!({}))).ok().flatten(), None);
        assert_eq!(custom_of(&o(json!({ "custom": { "subject": "  Hi " } }))).ok().flatten(), Some(json!({ "subject": "Hi" })));
        assert!(custom_of(&o(json!({ "custom": null }))).is_err());
        assert!(custom_of(&o(json!({ "custom": { "message": "x".repeat(2001) } }))).is_err());
        assert!(email_re().is_match("asha@waimers.in"));
        assert!(!email_re().is_match("asha@waimers"));
        assert!(message_ids().iter().any(|m| m == "order_placed"));
        let prog = crate::zprog!("in_campaigns_test_send");
        let ok = super::super::zparse::safe_parse(prog, &json!({ "to": "a@b.in", "subject": "Hi", "blocks": [{ "id": "x", "type": "divider" }] })).ok().flatten().unwrap();
        assert_eq!(ok["testPrefix"], "[Test]");
        assert_eq!(ok["previewText"], "");
        assert!(super::super::zparse::safe_parse(prog, &json!({ "to": "nope", "subject": "Hi", "blocks": [] })).ok().flatten().is_none());
    }
}
