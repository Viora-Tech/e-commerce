//! `payments.setup` (packages/api/src/routers/payments.ts with payments-setup.service.ts
//! `paymentsSetup` and razorpay-websites.service.ts): everything Settings › Payments and the
//! first-time setup show, after renewing a Connect Razorpay token that is due (`pay_rzp`), and
//! `payments.testOrderLink` (core payments/test-order.ts, cart/abandoned.ts `recoveryUrl`): the
//! ₹1 test product, a fresh cart holding it, and the signed storefront link.
use super::pay_core::{self as pc, hand_back};
use super::writes::record_change;
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};

const EVENTS: [&str; 7] = ["payment.authorized", "payment.captured", "payment.failed", "refund.processed", "refund.failed", "qr_code.credited", "qr_code.closed"];
const WEBHOOK_GRACE_MS: i64 = 15 * 60_000;
const WEBHOOK_LOOKBACK_MS: i64 = 14 * 24 * 60 * 60_000;
const WEBSITE_LOOKBACK_MS: i64 = 7 * 24 * 60 * 60_000;

/// The Connection apps in the payments category, as `getRegistries().summaries()` lists them:
/// plugin id, name, the payment factories it provides (main one first) and the main factory's
/// online methods.
const GATEWAY_APPS: [(&str, &str, &str, &[&str]); 5] = [
    ("razorpay", "Razorpay", "razorpay", &["upi", "card", "netbanking", "wallet", "emi"]),
    ("cashfree", "Cashfree", "cashfree", &["upi", "card", "netbanking", "wallet", "emi"]),
    ("decentro", "Decentro", "decentro", &["upi"]),
    ("snapmint", "Snapmint", "snapmint", &["emi"]),
    ("velocity", "Velocity", "velocity", &["emi"]),
];

/// `registry.get(id)?.methods`: the online methods a factory of the store's registry takes.
fn supports(reg: &[&Value], id: &str) -> Option<&'static [&'static str]> {
    if !pc::in_registry(reg, id) {
        return None;
    }
    GATEWAY_APPS.iter().find(|a| a.2 == id).map(|a| a.3)
}

fn label(reg: &[&Value], id: &str) -> String {
    reg.iter().find(|f| f["id"] == id).and_then(|f| f["label"].as_str()).unwrap_or(id).to_string()
}

fn iso(d: DateTime<Utc>) -> String {
    pc::js_iso(d)
}

/// `Date.parse` of a saved ISO time; None when missing. Other text hands back.
fn parse_time(v: &str) -> R<Option<i64>> {
    if v.is_empty() {
        return Ok(None);
    }
    chrono::DateTime::parse_from_rfc3339(v).map(|d| Some(d.timestamp_millis())).map_err(|_| hand_back("saved time is not ISO (Date.parse)"))
}

/// `activeGatewaysOf(settings)`.
fn active_gateways(s: &Value) -> Vec<String> {
    let inactive = s.get("inactive").and_then(Value::as_object);
    let on: Vec<String> = pc::enabled_of(s).into_iter().filter(|id| pc::is_gateway(id) && !inactive.is_some_and(|m| m.contains_key(id))).collect();
    let Some(order) = s.get("routing").filter(|r| r.is_object()).map(|r| pc::strings(r.get("order"))) else { return on };
    let ordered: Vec<String> = order.into_iter().filter(|id| on.contains(id)).collect();
    let mut out = ordered.clone();
    out.extend(on.into_iter().filter(|id| !ordered.contains(id)));
    out
}

/// `routeMethods(settings, supports)`.
fn route_methods(s: &Value, reg: &[&Value]) -> Map<String, Value> {
    let active = active_gateways(s);
    let can_take = |id: &str, m: &str| supports(reg, id).is_none_or(|l| l.contains(&m));
    let picked = s.get("routing").and_then(|r| r.get("methods"));
    let mut out = Map::new();
    for m in pc::ONLINE {
        let choice = picked.and_then(|p| p.get(m)).and_then(Value::as_str).filter(|p| !p.is_empty());
        let v = match choice {
            Some(p) if active.iter().any(|a| a == p) && can_take(p, m) => Some(p.to_string()),
            _ => active.iter().find(|id| can_take(id, m)).cloned(),
        };
        out.insert(m.into(), v.map(Value::String).unwrap_or(Value::Null));
    }
    out
}

/// `gatewayStatus(tx, registry, settings, decrypted, id, methods, now)`.
async fn gateway_status(ctx: &Ctx<'_>, reg: &[&Value], s: &Value, decrypted: &Map<String, Value>, id: &str, methods: &pc::Methods, now: i64) -> R<Value> {
    let store = ctx.scope.member.store_id;
    let cfg = decrypted.get(id).cloned().unwrap_or_else(|| json!({}));
    let text = |k: &str| cfg.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let via = if !text("accessToken").is_empty() { "oauth" } else { "keys" };
    let mut problems: Vec<Value> = Vec::new();
    if !pc::in_registry(reg, id) {
        problems.push(json!({ "code": "config_invalid", "detail": format!("unknown payment provider: {id}") }));
    } else {
        let own = cfg.as_object().cloned().unwrap_or_default();
        let errors = pc::payment_errors(id, &own)?;
        if !errors.is_empty() {
            problems.push(json!({ "code": "config_invalid", "detail": errors.join(", ") }));
        }
    }
    if via == "oauth" {
        if let Some(at) = parse_time(&text("accessExpiresAt"))? {
            if at < now {
                problems.push(json!({ "code": "reconnect" }));
            }
        }
    }
    let saved_methods = s.get("methods").and_then(Value::as_array).is_some_and(|a| !a.is_empty());
    if saved_methods && pc::online_on(methods).is_empty() {
        problems.push(json!({ "code": "no_online_methods" }));
    }
    let family = pc::family(reg, id);
    let last = query_opt_c(
        ctx,
        r#"select "amount_paise", "created_at" from "payment" where ("payment"."store_id" = $1 and "payment"."provider" = any($2) and "payment"."status" in ('captured', 'refunded')) order by "payment"."created_at" desc limit 1"#,
        &[&store, &family],
    )
    .await?
    .map(|r| (r.get::<_, i32>(0), r.get::<_, DateTime<Utc>>(1)));
    let update = query_opt_c(
        ctx,
        r#"select "received_at" from "payment_event" where ("payment_event"."store_id" = $1 and "payment_event"."provider" = $2) order by "payment_event"."received_at" desc limit 1"#,
        &[&store, &id],
    )
    .await?
    .map(|r| r.get::<_, DateTime<Utc>>(0));
    if let Some((_, at)) = last {
        let age = now - at.timestamp_millis();
        let silent = update.is_none_or(|u| u.timestamp_millis() < at.timestamp_millis());
        if silent && age > WEBHOOK_GRACE_MS && age < WEBHOOK_LOOKBACK_MS {
            problems.push(json!({ "code": "webhook_silent", "fix": if via == "oauth" { "reregister" } else { "dashboard" } }));
        }
    }
    Ok(json!({
        "id": id,
        "label": label(reg, id),
        "mode": pc::key_sets(decrypted, id).active,
        "via": via,
        "lastPayment": last.map(|(a, at)| json!({ "amountPaise": a, "at": iso(at) })),
        "lastUpdateAt": update.map(iso),
        "problems": problems,
    }))
}

/// `gatewayApps(installed, settings)`.
fn gateway_apps(installed: &[String], s: &Value) -> Vec<Value> {
    let enabled = pc::enabled_of(s);
    let providers = pc::providers_of(s);
    GATEWAY_APPS
        .iter()
        .map(|(id, name, main, methods)| {
            let is_installed = installed.iter().any(|a| a == id);
            let sets = pc::key_sets(&providers, main);
            json!({
                "id": id,
                "name": name,
                "installed": is_installed,
                "connected": is_installed && enabled.iter().any(|e| e == main),
                "methods": methods,
                "configured": sets.test.is_some() || sets.live.is_some(),
                "inactive": pc::is_inactive(s, main),
                "mode": sets.active,
                "keys": { "test": sets.test.is_some(), "live": sets.live.is_some() },
            })
        })
        .collect()
}

/// `routingGateways(settings, registry)`.
fn routing_gateways(s: &Value, reg: &[&Value]) -> Vec<Value> {
    let active = active_gateways(s);
    let providers = pc::providers_of(s);
    let usable = |id: &str| pc::in_registry(reg, id) && pc::key_sets(&providers, id).active.is_some();
    let mut out: Vec<Value> = active.iter().map(|id| json!({ "id": id, "label": label(reg, id), "active": true })).collect();
    for id in pc::GATEWAYS {
        if usable(id) && !active.iter().any(|a| a == id) {
            out.push(json!({ "id": id, "label": label(reg, id), "active": false }));
        }
    }
    out
}

/// `availableProviders(registry)`.
fn available(reg: &[&Value]) -> Vec<Value> {
    reg.iter()
        .map(|f| {
            let mut o = Map::new();
            o.insert("id".into(), f["id"].clone());
            o.insert("label".into(), f["label"].clone());
            o.insert("fields".into(), if f["fields"].is_array() { f["fields"].clone() } else { json!([]) });
            if let Some(c) = f.get("credentialsFrom").filter(|c| c.as_str().is_some_and(|s| !s.is_empty())) {
                o.insert("credentialsFrom".into(), c.clone());
            }
            Value::Object(o)
        })
        .collect()
}

/// `razorpayWebsites(tx, storeId)`.
async fn razorpay_websites(ctx: &Ctx<'_>) -> R<Vec<String>> {
    let rows = query_c(
        ctx,
        r#"select "hostname" from "store_domain" where ("store_domain"."store_id" = $1 and "store_domain"."status" = 'active') order by "store_domain"."is_primary" desc, "store_domain"."kind" desc, "store_domain"."created_at" asc"#,
        &[&ctx.scope.member.store_id],
    )
    .await?;
    let mut out: Vec<String> = Vec::new();
    for r in rows {
        let h = r.get::<_, String>(0).to_lowercase();
        if !out.contains(&h) {
            out.push(h);
        }
    }
    Ok(out.into_iter().filter(|h| !(h == "localhost" || h.ends_with(".localhost"))).collect())
}

/// `isWebsiteNotRegistered(error)` (ASCII case-insensitive, like JS `/i` on these words).
fn website_not_registered(error: Option<&str>) -> bool {
    let Some(e) = error.filter(|e| !e.is_empty()) else { return false };
    let l = e.to_ascii_lowercase();
    l.contains("website") && (l.contains("does not match") || l.contains("not registered") || l.contains("payment_risk_check_failed"))
}

/// `latestRazorpayWebsiteBlock(tx, storeId, now)`.
async fn website_block(ctx: &Ctx<'_>, now: i64) -> R<Value> {
    let since = DateTime::<Utc>::from_timestamp_millis(now - WEBSITE_LOOKBACK_MS).ok_or_else(|| hand_back("clock"))?;
    let rows = query_c(
        ctx,
        r#"select "created_at", "order_id", "error" from "payment" where ("payment"."store_id" = $1 and "payment"."provider" in ('razorpay', 'razorpay_upi') and "payment"."status" = 'failed' and "payment"."created_at" >= $2 and "payment"."error" ilike '%website%') order by "payment"."created_at" desc limit 20"#,
        &[&ctx.scope.member.store_id, &since],
    )
    .await?;
    for r in rows {
        let error: Option<String> = r.get(2);
        if website_not_registered(error.as_deref()) {
            return Ok(json!({ "at": iso(r.get::<_, DateTime<Utc>>(0)), "orderId": r.get::<_, uuid::Uuid>(1).to_string(), "error": error.unwrap_or_default() }));
        }
    }
    Ok(Value::Null)
}

/// `paymentsSetup(tx, storeId, registry, installedApps, env)` on the given (parsed) settings.
pub(super) async fn view(ctx: &Ctx<'_>, reg: &[&Value], s: &Value) -> R<Value> {
    let now = chrono::Utc::now().timestamp_millis();
    let store = ctx.scope.member.store_id.to_string();
    let worker = pc::worker_url()?;
    let installed = super::kit::installed(ctx).await?;
    let decrypted = pc::decrypted_providers(ctx, s)?;
    let methods = pc::checkout_methods(s);
    let enabled = pc::enabled_of(s);
    let primary_id = enabled.iter().find(|e| pc::is_gateway(e)).cloned().or_else(|| {
        pc::GATEWAYS
            .iter()
            .find(|id| pc::in_registry(reg, id) && decrypted.get(**id).and_then(Value::as_object).is_some_and(|o| o.values().any(super::pay_net::js_truthy)))
            .map(|id| id.to_string())
    });
    let primary = match &primary_id {
        Some(id) => gateway_status(ctx, reg, s, &decrypted, id, &methods, now).await?,
        None => Value::Null,
    };
    let gateway_on = primary_id.as_ref().is_some_and(|id| enabled.contains(id));
    let online = gateway_on && !pc::online_on(&methods).is_empty();
    let offline = enabled.iter().any(|e| e == "cod" || e == "manual");
    let gateways = gateway_apps(&installed, s);
    let test_mode = gateways.iter().any(|g| g["connected"] == true && g["mode"] == "test");
    let manual = decrypted.get("manual").cloned().unwrap_or_else(|| json!({}));
    let manual_on = enabled.iter().any(|e| e == "manual");
    let rows = s.get("manualRows");
    let manual_row = |id: &str| {
        let ready = pc::manual_row_ready(id, &manual);
        let note = rows.and_then(|r| r.get(id)).and_then(|r| r.get("note")).filter(|n| !n.is_null()).cloned().unwrap_or(json!(""));
        json!({ "ready": ready, "on": manual_on && ready && pc::manual_row_on(rows, id), "note": note })
    };
    let detail = |k: &str| manual.get(k).filter(|v| !v.is_null()).cloned().unwrap_or(json!(""));
    let presented = super::settings_reads::present(ctx, super::payment_settings::parse_payment_settings(Some(s)), reg)?.to_value();
    let or = |k: &str, d: Value| s.get(k).filter(|v| !v.is_null()).cloned().unwrap_or(d);
    let capture: Map<String, Value> = pc::GATEWAYS
        .iter()
        .map(|id| {
            let manual_ok = *id == "razorpay";
            let chosen = s.get("capture").and_then(|c| c.get(*id)).and_then(Value::as_str) == Some("manual");
            (id.to_string(), json!({ "mode": if chosen && manual_ok { "manual" } else { "automatic" }, "manualSupported": manual_ok }))
        })
        .collect();
    let supports_map: Map<String, Value> = pc::GATEWAYS.iter().map(|id| (id.to_string(), json!(supports(reg, id).unwrap_or(&pc::ONLINE)))).collect();
    let hooks: Map<String, Value> = pc::GATEWAYS.iter().map(|id| (id.to_string(), json!(pc::webhook_url(&worker, id, &store)))).collect();
    Ok(json!({
        "settings": presented,
        "available": available(reg),
        "methods": pc::methods_value(&methods),
        "primary": primary,
        "gateways": gateways,
        "testMode": test_mode,
        "canTakePayments": online || offline,
        "canTakeOnline": online,
        "manualMethods": {
            "upi": manual_row("upi"),
            "bank": manual_row("bank"),
            "details": {
                "upiId": detail("upiId"),
                "payeeName": detail("payeeName"),
                "bankName": detail("bankName"),
                "accountName": detail("accountName"),
                "accountNumber": detail("accountNumber"),
                "ifsc": detail("ifsc"),
            },
            "adjustment": s.get("adjustments").and_then(|a| a.get("manual")).filter(|v| !v.is_null()).cloned().unwrap_or(Value::Null),
            "cod": enabled.iter().any(|e| e == "cod"),
        },
        "intlBank": or("intlBank", json!({ "on": false, "accounts": [] })),
        "routing": {
            "saved": s.get("routing").is_some_and(|r| r.is_object()),
            "gateways": routing_gateways(s, reg),
            "methods": route_methods(s, reg),
            "supports": supports_map,
        },
        "methodRules": or("methodRules", json!([])),
        "ruleMethods": enabled,
        "capture": capture,
        "showSetup": !gateway_on && s.get("setupSkippedAt").is_none_or(|v| !super::pay_net::js_truthy(v)),
        "razorpayOAuth": super::pay_rzp::oauth_app().is_some(),
        "webhookUrls": hooks,
        "razorpayWebhookEvents": EVENTS,
        "razorpayWebsites": razorpay_websites(ctx).await?,
        "razorpayWebsiteBlock": website_block(ctx, now).await?,
    }))
}

/// `payments.setup` (a read: no activity row). Renews a due Connect Razorpay token first.
pub async fn setup(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let reg = pc::registry(ctx).await?;
    super::pay_rzp::refresh_tokens(ctx, &reg).await?;
    let s = pc::load_settings(ctx).await?;
    let out = view(ctx, &reg, &s).await;
    // After a renewal the page was already built once before the request (`refresh_tokens`).
    Ok(V::J(out?))
}

/// `ensurePaymentTestProduct`: the hidden ₹1 draft product's variant, created on first use.
async fn test_variant(ctx: &Ctx<'_>) -> R<uuid::Uuid> {
    let store = ctx.scope.member.store_id;
    let found = query_opt_c(
        ctx,
        r#"select "variant"."id" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where ("product"."handle" = 'payment-test' and "product"."store_id" = $1) limit 1"#,
        &[&store],
    )
    .await?;
    if let Some(r) = found {
        exec_c(
            ctx,
            r#"update "product" set "is_system_test" = true where ("product"."handle" = 'payment-test' and "product"."store_id" = $1 and "product"."is_system_test" = false)"#,
            &[&store],
        )
        .await?;
        return Ok(r.get(0));
    }
    let new_id = super::writes::NEW_ID_SQL;
    let p: uuid::Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "product" ("id", "store_id", "handle", "title", "status", "tags", "vendor", "is_system_test") values ({new_id}, $1, 'payment-test', 'Payment test (₹1)', 'draft', array['payment-test'], 'Settings → Payments', true) returning "id""#),
        &[&store],
    )
    .await?
    .get(0);
    let v: uuid::Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "variant" ("id", "store_id", "product_id", "title", "sku", "price_paise", "track_inventory", "taxable", "weight_grams") values ({new_id}, $1, $2, 'Default', 'PAYMENT-TEST', 100, false, false, 10) returning "id""#),
        &[&store, &p],
    )
    .await?
    .get(0);
    Ok(v)
}

/// `addToCart(ctx, cartId, variantId, 1)` on a fresh cart: the plain case (no market, no
/// pre-order, untracked stock, no cart limit); anything else hands back before a row is written.
async fn plain_line(ctx: &Ctx<'_>, variant: uuid::Uuid) -> R<i32> {
    let r = query_one_c(
        ctx,
        r#"select "variant"."hidden_on_store", "variant"."price_paise", "variant"."track_inventory", "product"."launch_at", "product"."preorder_campaign_id", "product"."preorder_enabled", "product"."is_gift_card" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id" = $1"#,
        &[&variant],
    )
    .await?;
    let hidden: bool = r.get(0);
    let price: Option<i32> = r.get(1);
    let tracked: bool = r.get(2);
    let launch: Option<DateTime<Utc>> = r.get(3);
    let campaign: Option<uuid::Uuid> = r.get(4);
    // A variant's pre-order override only narrows the product's switch, so off stays off.
    let preorder: bool = r.get(5);
    let gift: bool = r.get(6);
    if hidden || price.is_none() || campaign.is_some() || preorder || (tracked && !gift) || launch.is_some_and(|l| l > Utc::now()) {
        return Err(hand_back("payment test product was changed (addToCart rules stay on TS)"));
    }
    let prefs: Option<Value> = query_one_c(ctx, r#"select "preferences" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.get(0);
    let limit = prefs.as_ref().and_then(|p| p.pointer("/checkout/cartLimit"));
    let limited = limit.is_some_and(|l| l.get("maxPerProduct").is_some_and(|m| m.as_f64() != Some(0.0)) || l.get("overrides").is_some_and(|o| o.as_array().is_none_or(|a| !a.is_empty())));
    if limited && !gift {
        return Err(hand_back("cart limit set (addToCart rules stay on TS)"));
    }
    Ok(price.unwrap_or(0))
}

/// `payments.testOrderLink`.
pub async fn test_order_link(ctx: &Ctx<'_>, i: In) -> R<V> {
    let secret = ctx.keys.current.clone().ok_or_else(|| hand_back("no SETTINGS_SECRET"))?;
    let origin = super::drafts::storefront_origin(ctx).await?;
    let variant = test_variant(ctx).await?;
    let unit = plain_line(ctx, variant).await?;
    let store = ctx.scope.member.store_id;
    let new_id = super::writes::NEW_ID_SQL;
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let cart: uuid::Uuid = query_one_c(ctx, &format!(r#"insert into "cart" ("id", "store_id") values ({new_id}, $1) returning "id""#), &[&store]).await?.get(0);
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "cart_line" ("id", "store_id", "cart_id", "variant_id", "quantity", "unit_price_paise", "preorder", "preorder_campaign_id") values ({new_id}, $1, $2, $3, 1, $4, false, null)"#),
        &[&store, &cart, &variant, &unit],
    )
    .await?;
    let token = super::drafts::sign_order_token("recovery", &cart.to_string(), &secret, 7 * 24 * 60 * 60_000);
    let out = V::J(json!({ "url": format!("{}/checkout/recover/{token}", origin.strip_suffix('/').unwrap_or(&origin)) }));
    record_change(ctx, "payments.testOrderLink", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn website_words() {
        assert!(super::website_not_registered(Some("Payment blocked as WEBSITE does not match registered website(s)")));
        assert!(!super::website_not_registered(Some("website down")));
        assert!(!super::website_not_registered(None));
    }
}
