//! `GET /rs/actions/theme/cart-drawer`: the Cart drawer & upsells app's drawer data for the
//! shopper's cart, the same JSON as Next's `cartUpsellDrawerAction` (apps/storefront/src/lib/
//! cart-upsell-actions.ts): `null` when the app is not live, else `DrawerData`. Next asks here
//! only while `STOREFRONT_RS_ACTIONS` names `drawer` (`theme-actions/cart-drawer`).
//!
//! Which version (`requestCartDrawer`): the live Version A, or Version B for a measured visitor
//! the A/B split draws into it (`drawerArm`: the rollouts' hash on `wc_vid`, after a yes to
//! analytics and not for a crawler). Then `cartUpsellView` (view.rs), the delivery date
//! (`drawerDeliveryBy`, the store's own calendar) and the Reviews app's stars on the cards.
//!
//! Read-only apart from `getCart`'s re-price write (the same write Next's read does). It hands
//! the request back to Next (`501` + `x-rs-fallback`) for:
//! - `drawer:preview`: a `wc_cart_preview` cookie (the sandbox preview link's draft);
//! - `drawer:editor`: the theme editor's canvas (`x-theme-design-mode: 1`, sample lines);
//! - `drawer:gift-sync`: the automatic gift would add or take out a gift, or rewrite its
//!   `cu_gift` memory cookie (Next writes the cart and the cookie, then reads again);
//!   `drawer:gift-cookie`: a `cu_gift` value Rust is unsure it reads like Next;
//! - `drawer:delivery-pincode`: the delivery line is on and the signed-in shopper has a saved
//!   Indian PIN code (Next asks the courier cache); `drawer:delivery-policy` /
//!   `drawer:delivery-calendar`: shipping settings or a calendar Rust is unsure of;
//! - `drawer:config`: a stored config in a shape Rust does not read exactly as the schema;
//! - `drawer:preorder-date`: a variant override's ship date JavaScript may read differently;
//! - `discount segments`: a discount limited to customer segments (the engine's own hand-back).
mod cards;
mod config;
mod rewards;
mod view;

use super::checkout::delivery_db;
use super::db::write_tx;
use super::delivery::{dates, Policy};
use super::{cookie, fallback, Ctx};
use crate::{text, AnyErr};
use axum::http::{HeaderValue, StatusCode};
use axum::response::Response;
use serde_json::{json, Value};
use uuid::Uuid;

/// The cookie the preview link sets.
const PREVIEW_COOKIE: &str = "wc_cart_preview";
/// The automatic gift's session memory.
const GIFT_COOKIE: &str = "cu_gift";
/// Most of the traffic Version B may take.
const MAX_B: f64 = 99.0;

enum Answer {
    Json(Value),
    Fallback(&'static str),
}

/// `drawerArm` → true for Version B.
fn arm_b(test_id: &str, visitor: Option<&str>, traffic_percent: f64) -> bool {
    let Some(v) = visitor else { return false };
    let split = js_round(traffic_percent).clamp(1.0, MAX_B);
    if super::deals::ab_bucket(test_id, v, "traffic") >= 1.0 {
        return false;
    }
    super::deals::ab_bucket(test_id, v, "arm") < split / 100.0
}

/// `Math.round`.
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `parseGiftMemory` of the cookie: Ok(memory) when absent or clearly read, Err when unsure.
fn gift_memory(raw: Option<&str>) -> Result<rewards::Memory, ()> {
    let Some(raw) = raw.filter(|r| !r.is_empty()) else { return Ok(rewards::Memory::default()) };
    let decoded = percent_encoding::percent_decode_str(raw).decode_utf8().map_err(|_| ())?;
    let v: Value = serde_json::from_str(&decoded).map_err(|_| ())?;
    let list = |k: &str| -> Result<Vec<String>, ()> {
        match v.get(k) {
            None => Ok(vec![]),
            Some(Value::Array(a)) if a.len() <= 8 => {
                let out: Vec<String> = a.iter().map(|x| x.as_str().filter(|s| super::visitor::is_uuid_text(s)).map(String::from).ok_or(())).collect::<Result<_, _>>()?;
                let mut seen = std::collections::HashSet::new();
                if out.iter().all(|x| seen.insert(x.clone())) {
                    Ok(out)
                } else {
                    Err(())
                }
            }
            Some(_) => Err(()),
        }
    };
    if !v.is_object() {
        return Err(());
    }
    Ok(rewards::Memory { added: list("added")?, declined: list("declined")? })
}

/// `ratingSummaries`: product → (average of published reviews to one decimal, count).
async fn ratings(tx: &super::db::WTx<'_>, ids: &[Uuid]) -> Result<std::collections::HashMap<Uuid, (f64, i64)>, AnyErr> {
    let mut stars: std::collections::HashMap<Uuid, (i64, i64)> = std::collections::HashMap::new();
    let ids = ids.to_vec();
    for r in tx
        .query("select product_id, rating, count(*)::int from review where product_id = any($1) and status = 'published' group by product_id, rating", &[&ids])
        .await?
    {
        let Some(id) = r.get::<_, Option<Uuid>>(0) else { continue };
        let (rating, n): (i32, i32) = (r.get(1), r.get(2));
        let s = stars.entry(id).or_default();
        s.0 += i64::from(n);
        s.1 += i64::from(n) * i64::from(rating);
    }
    Ok(stars.into_iter().map(|(id, (c, t))| (id, (if c > 0 { ((t as f64 / c as f64) * 10.0 + 0.5).floor() / 10.0 } else { 0.0 }, c))).collect())
}

/// The drawer for this request, or why Next draws it.
async fn read(ctx: &Ctx) -> Result<Answer, AnyErr> {
    let h = &ctx.headers;
    if cookie(h, PREVIEW_COOKIE).is_some() {
        return Ok(Answer::Fallback("drawer:preview"));
    }
    if h.get("x-theme-design-mode").and_then(|v| v.to_str().ok()) == Some("1") {
        return Ok(Answer::Fallback("drawer:editor"));
    }
    let memory = match gift_memory(cookie(h, GIFT_COOKIE)) {
        Ok(m) => m,
        Err(()) => return Ok(Answer::Fallback("drawer:gift-cookie")),
    };
    let cart_id = super::cart_cookie(h);
    let token = cookie(h, "wc_customer").map(str::to_string);
    // `requestMarketId`: the market header Next's proxy set (none: every product).
    let market = h.get("x-market-id").and_then(|v| v.to_str().ok()).and_then(|v| Uuid::parse_str(v).ok());
    // `marketAbroad`: the page's market sells abroad only.
    let own: Vec<String> = h
        .get("x-market-own-countries")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(',')
        .map(|c| c.trim().to_uppercase())
        .filter(|c| c.len() == 2 && c.bytes().all(|b| b.is_ascii_uppercase()))
        .collect();
    let abroad = !own.is_empty() && !own.iter().any(|c| c == "IN");
    let secret = ctx.st.secret.clone();
    let c = ctx.st.pool.get().await?;
    write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        // `liveCartDrawers`.
        let apps: Option<Value> = tx.query("select apps, preferences from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
        if !super::deals::app_installed(apps.as_ref(), "cart-upsell") {
            return Ok(Answer::Json(Value::Null));
        }
        let rows = tx.query("select id, role, live, traffic_percent from cart_drawer where role is not null", &[]).await?;
        let row = |role: &str| rows.iter().find(|r| r.get::<_, Option<String>>(1).as_deref() == Some(role));
        let Some(a) = row("a") else { return Ok(Answer::Json(Value::Null)) };
        let Some(a_live) = a.get::<_, Option<Value>>(2) else { return Ok(Answer::Json(Value::Null)) };
        let mut live = a_live;
        if let Some(b) = row("b") {
            if let Some(b_live) = b.get::<_, Option<Value>>(2) {
                // `measuredVisitor`: a yes to analytics, not a crawler, a `wc_vid` uuid.
                let bot = super::visitor::is_bot_user_agent(h.get("user-agent").and_then(|v| v.to_str().ok()));
                let visitor = if bot { None } else { super::visitor::discovery_visitor(tx, h).await? };
                let id: Uuid = b.get(0);
                let traffic = b.get::<_, Option<i32>>(3).map(f64::from).unwrap_or(50.0);
                // B goes live only while A's config parses (`aConfig && b && bConfig`).
                if config::parse(&live).is_ok() && config::parse(&b_live).is_ok() && arm_b(&id.to_string(), visitor.as_deref(), traffic) {
                    live = b_live;
                }
            }
        }
        let config = match config::parse(&live) {
            Ok(c) => c,
            Err(why) => return Ok(Answer::Fallback(why)),
        };
        let me = super::checkout::store_credit::session_shopper(tx, token.as_deref(), &secret).await?;
        let email = me.as_ref().and_then(|m| m.1.clone());
        let v = match view::view(tx, &config, cart_id, email, market).await {
            Ok(Ok(v)) => v,
            Ok(Err(why)) => return Ok(Answer::Fallback(why)),
            Err(e) if e.to_string() == super::deals::NOT_PORTED_DISPLACED => return Ok(Answer::Fallback("discount segments")),
            Err(e) => return Err(e),
        };
        let mut data = v.data;
        // "Get it by …" (`drawerDeliveryBy`): the store's own calendar, never a courier.
        if config.delivery && !v.lines.is_empty() {
            let shipped = v.lines.iter().any(|l| l.requires_shipping && !l.gift_card);
            if !abroad && shipped && !v.lines.iter().any(|l| l.preorder) {
                let saved = match &me {
                    Some((id, _)) => tx
                        .query("select pincode, country from customer_address where customer_id = $1 and is_default = true limit 1", &[id])
                        .await?
                        .first()
                        .is_some_and(|r| r.get::<_, Option<String>>(1).as_deref() == Some("IN") && r.get::<_, Option<String>>(0).is_some_and(|p| !p.is_empty())),
                    None => false,
                };
                if saved {
                    return Ok(Answer::Fallback("drawer:delivery-pincode"));
                }
                let settings = delivery_db::load_shipping_settings(tx).await?;
                let Ok(policy) = serde_json::from_value::<Policy>(delivery_db::shipping_policy(&settings).to_value()) else {
                    return Ok(Answer::Fallback("drawer:delivery-policy"));
                };
                let now_ms = chrono::Utc::now().timestamp_millis();
                match dates::estimate_full(now_ms, policy.default_min_transit_days, policy.default_max_transit_days, &policy) {
                    Ok((_, _, _, latest)) => {
                        data["deliveryBy"] = json!({ "label": super::delivery_estimate::short_date(&latest), "date": latest });
                    }
                    Err(()) => return Ok(Answer::Fallback("drawer:delivery-calendar")),
                }
            }
        }
        // Stars on the upsell cards (the Reviews app's published reviews, when installed).
        let upsell_ids: Vec<Uuid> = data["upsells"].as_array().map(|a| a.iter().filter_map(|u| u["productId"].as_str().and_then(|s| Uuid::parse_str(s).ok())).collect()).unwrap_or_default();
        if config.upsells.show_rating && !upsell_ids.is_empty() && crate::pages::data::reviews::from_apps(apps.as_ref()).is_some() {
            let r = ratings(tx, &upsell_ids).await?;
            if let Some(Value::Array(list)) = data.get_mut("upsells") {
                for (u, id) in list.iter_mut().zip(&upsell_ids) {
                    u["rating"] = match r.get(id) {
                        Some((value, count)) if *count > 0 => json!({ "value": view::n(*value), "count": count }),
                        _ => Value::Null,
                    };
                }
            }
        }
        // The automatic gift: Next adds or takes it out (a write), then reads the drawer again.
        if cart_id.is_some() {
            let tiers = rewards::gift_tiers(&config, v.progress.as_ref());
            if !tiers.is_empty() {
                let lines: Vec<(String, i64)> = v.lines.iter().map(|l| (l.product.to_string(), l.quantity)).collect();
                if rewards::gift_sync_needed(&tiers, &lines, &memory) {
                    return Ok(Answer::Fallback("drawer:gift-sync"));
                }
            }
        }
        Ok::<_, AnyErr>(Answer::Json(data))
    })
}

/// The route.
pub(super) async fn drawer(ctx: &Ctx) -> Result<Response, AnyErr> {
    Ok(match read(ctx).await? {
        Answer::Json(v) => {
            let mut r = text(StatusCode::OK, "application/json", v.to_string());
            r.headers_mut().insert("cache-control", HeaderValue::from_static("private, no-store"));
            r
        }
        Answer::Fallback(why) => fallback(why),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gift_cookie_reading() {
        assert_eq!(gift_memory(None), Ok(rewards::Memory::default()));
        let id = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
        let raw = format!("%7B%22added%22%3A%5B%22{id}%22%5D%2C%22declined%22%3A%5B%5D%7D");
        assert_eq!(gift_memory(Some(&raw)), Ok(rewards::Memory { added: vec![id.into()], declined: vec![] }));
        assert!(gift_memory(Some("not json")).is_err());
        assert!(gift_memory(Some("%7B%22added%22%3A%5B1%5D%7D")).is_err());
    }

    #[test]
    fn version_b_split() {
        assert!(!arm_b("t", None, 99.0));
        let many: usize = (0..2000).filter(|i| arm_b("test-b", Some(&format!("v{i}")), 30.0)).count();
        assert!((450..750).contains(&many), "{many}");
    }
}
