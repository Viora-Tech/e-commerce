//! back-in-stock: the work of one `{back-in-stock}-restock` job, a copy of
//! `createBackInStockWorker`'s processor (apps/worker/src/back-in-stock.ts) and
//! `sendRestockAlerts` (packages/plugin-back-in-stock/src/notify.ts). One alert per confirmed
//! signup on the restocked variant, oldest first, in batches of the store's "alerts per minute"
//! (a minute's pause between batches), stopping when the variant's stock runs out, skipping a
//! signup past the platform's free monthly quota (it waits for the next restock). Each sent alert
//! adds one to `back_in_stock_usage` and marks the signup notified, in its own short transaction.
//!
//! `worker-rs restock <store> <variant>` runs one job (parity harness). The queue consumer itself
//! is not moved: like the notifications queue it needs per-store fairness (see docs/plan.md).
//! Channels and sending are src/deliver.rs (stores with the development log channels are refused).
use crate::db::Cached;
use super::cart_suggestions::text::{is_js_ws, js_trim, u16len};
use super::prune::js_now;
use super::Ctx;
use crate::db::with_store;
use crate::deliver::{self, Channel, Deps, SendCache};
use crate::order_notify::storefront_origin;
use crate::ses::SendResult;
use chrono::{DateTime, Datelike, Utc};
use futures_util::FutureExt;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

const TEMPLATE: &str = "back_in_stock_alert";
const STOP_LABEL: &str = "Stop these alerts";
const UNSUBSCRIBE_PATH: &str = "api/back-in-stock/unsubscribe";

/// The settings the send reads (`BackInStockStoreSettings`).
#[derive(Debug, Clone, PartialEq)]
pub struct Settings {
    pub email_enabled: bool,
    pub whatsapp_enabled: bool,
    pub batch_size: i64,
    pub unlimited: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { email_enabled: true, whatsapp_enabled: false, batch_size: 200, unlimited: false }
    }
}

/// zod 4 `z.uuid()`: versions 1-8 with the RFC variant, or the nil / max uuid (lower case).
fn is_uuid(s: &str) -> bool {
    if s == "00000000-0000-0000-0000-000000000000" || s == "ffffffff-ffff-ffff-ffff-ffffffffffff" {
        return true;
    }
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            14 => (b'1'..=b'8').contains(c),
            19 => matches!(c, b'8' | b'9' | b'a' | b'b' | b'A' | b'B'),
            _ => c.is_ascii_hexdigit(),
        })
}

/// `parseBackInStockStoreSettings`: the stored row when the whole object passes the zod schema,
/// else every default.
pub fn parse_settings(raw: Option<&Json>) -> Settings {
    // `raw ?? {}`.
    let empty = Map::new();
    let o = match raw {
        None | Some(Json::Null) => &empty,
        Some(Json::Object(o)) => o,
        Some(_) => return Settings::default(),
    };
    let missing_or = |k: &str, f: &dyn Fn(&Json) -> bool| o.get(k).is_none_or(f);
    let boolean = |v: &Json| v.is_boolean();
    let string = |v: &Json| v.is_string();
    let words = |max: usize| move |v: &Json| v.as_str().is_some_and(|s| u16len(js_trim(s)) <= max);
    let one_of = |opts: &'static [&'static str]| move |v: &Json| v.as_str().is_some_and(|s| opts.contains(&s));
    let hex = |v: &Json| v.as_str().is_some_and(|s| s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit()));
    let uuids = |max: usize| move |v: &Json| v.as_array().is_some_and(|a| a.len() <= max && a.iter().all(|x| x.as_str().is_some_and(is_uuid)));
    let batch = |v: &Json| v.as_f64().is_some_and(|n| n.fract() == 0.0 && (1.0..=2000.0).contains(&n));
    let ok = ["enabled", "emailEnabled", "whatsappEnabled", "newsletterPrechecked", "doubleOptIn", "askPhone", "unlimited"].iter().all(|k| missing_or(k, &boolean))
        && ["confirmSubject", "confirmBody", "alertSubject", "alertBody"].iter().all(|k| missing_or(k, &string))
        && [("title", 80), ("buttonText", 60), ("popupHeading", 80), ("popupDescription", 300), ("emailPlaceholder", 60), ("emailError", 120), ("submitText", 60), ("disclaimer", 300), ("successHeading", 80), ("successMessage", 300), ("newsletterText", 200)]
            .iter()
            .all(|(k, m)| missing_or(k, &words(*m)))
        && missing_or("batchSize", &batch)
        && missing_or("buttonStyle", &one_of(&["theme", "custom"]))
        && missing_or("buttonBackground", &hex)
        && missing_or("buttonTextColor", &hex)
        && missing_or("buttonRadius", &one_of(&["none", "small", "medium", "large", "full"]))
        && missing_or("display", &one_of(&["popup", "inline"]))
        && missing_or("newsletter", &one_of(&["off", "ask"]))
        && missing_or("showOn", &one_of(&["all", "collections", "products"]))
        && missing_or("collectionIds", &uuids(500))
        && missing_or("productIds", &uuids(2000));
    if !ok {
        return Settings::default();
    }
    let d = Settings::default();
    let b = |k: &str, dv: bool| o.get(k).and_then(Json::as_bool).unwrap_or(dv);
    Settings {
        email_enabled: b("emailEnabled", d.email_enabled),
        whatsapp_enabled: b("whatsappEnabled", d.whatsapp_enabled),
        batch_size: o.get("batchSize").and_then(Json::as_f64).map(|f| f as i64).unwrap_or(d.batch_size),
        unlimited: b("unlimited", d.unlimited),
    }
}

/// `loadPlatformQuota(env)`: (free emails, free WhatsApp messages) a month.
pub fn platform_quota(get: impl Fn(&str) -> Option<String>) -> (f64, f64) {
    let num = |k: &str, dv: f64| {
        // `Number(undefined)` is NaN; `Number('')` and blank are 0.
        let n = match get(k) {
            None => f64::NAN,
            Some(s) => {
                let t = s.trim_matches(is_js_ws);
                if t.is_empty() {
                    0.0
                } else if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
                    u64::from_str_radix(h, 16).map(|x| x as f64).unwrap_or(f64::NAN)
                } else if t.bytes().all(|c| c.is_ascii_digit() || matches!(c, b'.' | b'e' | b'E' | b'+' | b'-')) {
                    t.parse::<f64>().unwrap_or(f64::NAN)
                } else {
                    f64::NAN
                }
            }
        };
        if n.is_finite() && n >= 0.0 {
            n
        } else {
            dv
        }
    };
    (num("BACK_IN_STOCK_FREE_EMAIL_QUOTA", 1000.0), num("BACK_IN_STOCK_FREE_WHATSAPP_QUOTA", 0.0))
}

/// JS `encodeURIComponent`.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        if c.is_ascii_alphanumeric() || "-_.!~*'()".contains(c) {
            out.push(c);
        } else {
            let mut buf = [0u8; 4];
            for b in c.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    out
}

/// `currentPeriod(now)`: the UTC month.
fn period(now: DateTime<Utc>) -> String {
    format!("{}-{:02}", now.year(), now.month())
}

struct Signup {
    id: Uuid,
    email: Option<String>,
    phone: Option<String>,
    unsubscribe_token: String,
}

/// One restock job: the outcome `{ sent, skippedQuota, failed, stoppedForStock }`.
pub async fn restock(ctx: &Ctx, store: &str, variant: Uuid) -> anyhow::Result<Json> {
    let sid: Uuid = store.parse()?;
    let storefront = std::env::var("STOREFRONT_URL").ok().filter(|s| !s.is_empty());
    let (settings, channels, origin, suppressions) = with_store(&ctx.pool, store, move |tx| {
        async move {
            let row = tx.q_opt("select name, notifications, contact_email from store where id = $1", &[&sid]).await?;
            let name: String = row.as_ref().map(|r| r.get(0)).unwrap_or_default();
            let notifications: Option<Json> = row.as_ref().and_then(|r| r.get(1));
            let contact: Option<String> = row.as_ref().and_then(|r| r.get(2));
            let raw: Option<Json> = tx.q_opt("select settings from back_in_stock_settings where store_id = $1", &[&sid]).await?.map(|r| r.get(0));
            let settings = parse_settings(raw.as_ref());
            let channels = deliver::store_channels(tx, sid, &name, notifications.as_ref(), contact).await?;
            let suppressions = SendCache::with_suppressions(tx).await?;
            let origin = match &storefront {
                Some(url) => Some(storefront_origin(tx, sid, url).await?),
                None => None,
            };
            Ok((settings, channels, origin, suppressions))
        }
        .boxed()
    })
    .await?;
    let channels: Vec<Channel> = channels
        .into_iter()
        .filter(|c| if c.is_email() { settings.email_enabled } else { settings.whatsapp_enabled })
        .collect();
    let outcome = |sent: i64, skipped: i64, failed: i64, stopped: bool| json!({ "sent": sent, "skippedQuota": skipped, "failed": failed, "stoppedForStock": stopped });
    if channels.is_empty() {
        return Ok(outcome(0, 0, 0, false));
    }
    let (product_title, handle, variant_title, store_name) = with_store(&ctx.pool, store, move |tx| {
        async move {
            let row = tx
                .q_opt("select p.title, p.handle, v.title from variant v inner join product p on p.id = v.product_id where v.id = $1", &[&variant])
                .await?;
            let name: Option<String> = tx.q_opt("select name from store where id = $1", &[&sid]).await?.map(|r| r.get(0));
            Ok((
                row.as_ref().map(|r| r.get::<_, String>(0)).unwrap_or_default(),
                row.as_ref().map(|r| r.get::<_, String>(1)).unwrap_or_default(),
                row.as_ref().map(|r| r.get::<_, String>(2)),
                name.unwrap_or_default(),
            ))
        }
        .boxed()
    })
    .await?;
    let base = origin.unwrap_or_default().trim_end_matches('/').to_string();
    let quota = platform_quota(|k| std::env::var(k).ok());

    let signups: Vec<Signup> = with_store(&ctx.pool, store, move |tx| {
        async move {
            Ok(tx
                .q(
                    "select id, email, phone, unsubscribe_token from back_in_stock_signup \
                     where store_id = $1 and variant_id = $2 and status = 'confirmed' order by created_at",
                    &[&sid, &variant],
                )
                .await?
                .iter()
                .map(|r| Signup { id: r.get(0), email: r.get(1), phone: r.get(2), unsubscribe_token: r.get(3) })
                .collect())
        }
        .boxed()
    })
    .await?;
    let size = settings.batch_size.max(1) as usize;
    let batches: Vec<&[Signup]> = signups.chunks(size).collect();
    let render = crate::render::Renderer::default();
    let deps = Deps { http: &ctx.http, render: &render };
    let (mut sent, mut skipped, mut failed, mut stopped) = (0, 0, 0, false);
    for (b, batch) in batches.iter().enumerate() {
        // `availableStockFor`: on hand less reserved over every location.
        let available: i64 = with_store(&ctx.pool, store, move |tx| {
            async move {
                Ok(tx
                    // rust-api-ok: stock is re-checked live before each batch so sending stops when it runs out, as TS
                    .q("select on_hand, reserved from inventory_level where variant_id = $1", &[&variant])
                    .await?
                    .iter()
                    .map(|r| r.get::<_, i32>(0) as i64 - r.get::<_, i32>(1) as i64)
                    .sum())
            }
            .boxed()
        })
        .await?;
        if available <= 0 {
            stopped = true;
            eprintln!("[back-in-stock] {store}/{variant}: stock ran out mid-send, stopping");
            break;
        }
        for row in batch.iter() {
            // `channelFor`: an email signup goes by email, else a phone one by WhatsApp.
            let (channel, address) = match (row.email.as_deref().filter(|e| !e.is_empty()), row.phone.as_deref().filter(|p| !p.is_empty())) {
                (Some(e), _) => ("email", e),
                (None, Some(p)) => ("whatsapp", p),
                _ => continue,
            };
            let Some(notifier) = channels.iter().find(|c| c.is_email() == (channel == "email")) else { continue };
            let unlimited = settings.unlimited;
            let free = if channel == "email" { quota.0 } else { quota.1 };
            let now = js_now();
            let p = period(now);
            let ok = unlimited
                || with_store(&ctx.pool, store, {
                    let p = p.clone();
                    move |tx| {
                        async move {
                            let used: i64 = tx
                                // rust-api-ok: the free quota grows with each send, so it is re-read before each message, as TS
                                .q_opt("select sent from back_in_stock_usage where store_id = $1 and period = $2 and channel = $3", &[&sid, &p, &channel])
                                .await?
                                .map(|r| r.get::<_, i32>(0) as i64)
                                .unwrap_or(0);
                            Ok((used as f64) < free)
                        }
                        .boxed()
                    }
                })
                .await?;
            if !ok {
                skipped += 1;
                continue;
            }
            let stop = format!("{base}/{UNSUBSCRIBE_PATH}/{}", encode_uri_component(&row.unsubscribe_token));
            let mut bis = Map::new();
            bis.insert("productTitle".into(), json!(product_title));
            if let Some(t) = variant_title.as_deref().filter(|t| !t.is_empty() && *t != "Default") {
                bis.insert("variantTitle".into(), json!(t));
            }
            bis.insert("productUrl".into(), json!(format!("{base}/products/{}", encode_uri_component(&handle))));
            bis.insert("unsubscribeUrl".into(), json!(stop));
            let data = json!({
                "customerName": "", "totalLabel": "", "lines": [], "paymentMethodLabel": "",
                "storeName": store_name, "backInStock": Json::Object(bis), "links": [{ "label": STOP_LABEL, "url": stop }],
            });
            let mut cache = suppressions.fresh();
            let result = deliver::send_prepared(&deps, &mut cache, store, notifier, TEMPLATE, &data, address).await?;
            if let SendResult::Failed(e) = &result {
                failed += 1;
                eprintln!("[back-in-stock] send failed for signup {}: {e}", row.id);
                continue;
            }
            let id = row.id;
            with_store(&ctx.pool, store, move |tx| {
                async move {
                    let now = js_now();
                    let p = period(now);
                    tx.exec(
                        "insert into back_in_stock_usage (id, store_id, period, channel, sent, updated_at) values ($1, $2, $3, $4, 1, $5) \
                         on conflict (store_id, period, channel) do update set sent = back_in_stock_usage.sent + 1, updated_at = $5",
                        &[&Uuid::now_v7(), &sid, &p, &channel, &now],
                    )
                    .await?;
                    tx.exec("update back_in_stock_signup set status = 'notified', notified_at = $2, updated_at = $2 where id = $1", &[&id, &now])
                        .await?;
                    Ok(())
                }
                .boxed()
            })
            .await?;
            sent += 1;
        }
        // Throttle: one batch a minute.
        if b + 1 < batches.len() {
            tokio::time::sleep(std::time::Duration::from_millis(sleep_ms())).await;
        }
    }
    Ok(outcome(sent, skipped, failed, stopped))
}

/// The pause between batches: a minute (`WRS_BATCH_PAUSE_MS` shortens it for the parity harness,
/// whose TS side gets the same pause through its `sleep` seam).
fn sleep_ms() -> u64 {
    std::env::var("WRS_BATCH_PAUSE_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(60_000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_parse_whole_object() {
        assert_eq!(parse_settings(None), Settings::default());
        let s = parse_settings(Some(&json!({ "whatsappEnabled": true, "batchSize": 2, "unlimited": true })));
        assert_eq!(s, Settings { email_enabled: true, whatsapp_enabled: true, batch_size: 2, unlimited: true });
        // One bad field anywhere: all defaults.
        assert_eq!(parse_settings(Some(&json!({ "batchSize": 2, "buttonBackground": "#12345" }))), Settings::default());
        assert_eq!(parse_settings(Some(&json!({ "batchSize": 2.5 }))), Settings::default());
        assert_eq!(parse_settings(Some(&json!({ "batchSize": 2, "title": format!("  {}  ", "x".repeat(80)) }))).batch_size, 2);
        assert_eq!(parse_settings(Some(&json!({ "batchSize": 2, "productIds": ["123e4567-e89b-02d3-a456-426614174000"] }))), Settings::default());
    }

    #[test]
    fn quota_and_urls() {
        assert_eq!(platform_quota(|_| None), (1000.0, 0.0));
        assert_eq!(platform_quota(|k| Some(if k.contains("EMAIL") { "5".into() } else { "-1".into() })), (5.0, 0.0));
        assert_eq!(platform_quota(|_| Some(" ".into())), (0.0, 0.0));
        assert_eq!(encode_uri_component("a b/ü~'*"), "a%20b%2F%C3%BC~'*");
    }
}
