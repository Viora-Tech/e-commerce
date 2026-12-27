//! The delivery quote at checkout (docs/actions-plan.md, checkout delivery step 3):
//! `checkoutDelivery` (storefront lib/delivery-options.ts) as a route,
//! `POST /rs/actions/checkout/delivery-quote` `{pincode, stateCode, insure?, quoteId?}`.
//!
//! Same answer as Next: `null` when the Delivery options app is off or nothing ships, else
//! `{zone, delivery: {quoteId, status, options, insurance, parcelDates, parcels}}`, and the
//! same side effects in Dragonfly: the quote snapshot (`{shipping}:delivery-snapshot:...`,
//! 30 min, `shown` prices added on a repeat ask) and the hourly quote / backup counters
//! (`recordCheckoutQuote`).
//!
//! Courier answers come from the shared quote cache only (`gatherProviderAnswers` with every
//! app's answer fresh, under 6 h): Rust never calls a courier yet. It hands the request back
//! to Next (501 + `x-rs-fallback`) when that is not enough:
//! - a connected domestic courier with no fresh cached answer (Next asks it live);
//! - a cart that may ship as more than one parcel (several active locations, a
//!   pre-order line, a snapshot of a split cart) or whose products' rules share no courier
//!   (`ruleGroups`): the split pricing (`cartDeliveryParcels`, `ruleSplitter`) is not ported.
use super::super::db::WTx;
use super::super::delivery::{
    self as engine,
    parcels::{resolve_parcels, shown_prices, ParcelIn},
    pick::option_candidates,
    routes::{half_kg_steps, routes_from_answers, selector_matches, Route},
    rules::match_rules,
    Base, CartItem, DeliveryConfig, ProviderAnswer, RouteRule,
};
use super::super::redis;
use super::super::zodish::J;
use super::delivery_db as db;
use super::zone;
use crate::webhooks_pay::{courier, gw::js_num_str, secrets};
use crate::AnyErr;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use uuid::Uuid;

pub const SNAPSHOT_TTL: u64 = 30 * 60;
const FRESH_MS: i64 = 6 * 3600 * 1000;
const COUNTER_TTL: u64 = 25 * 3600;

pub enum Quote {
    /// The route's JSON answer.
    Answer(J),
    /// Next does it (why).
    Fallback(&'static str),
}

fn hex16(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// `courierSettingsFingerprint`.
fn fingerprint(settings: Option<&J>) -> String {
    hex16(&settings.cloned().unwrap_or(J::Null).stringify())
}

/// `valueBucket`.
fn value_bucket(v: f64) -> &'static str {
    if v < 200_000.0 {
        "0-2k"
    } else if v < 500_000.0 {
        "2-5k"
    } else {
        "5k+"
    }
}

/// `deliveryQuoteKey`.
pub fn quote_key(store: &Uuid, provider: &str, fp: &str, origin: &str, dest: &str, weight: f64, value: f64, dims: Option<&db::Dims>) -> String {
    let boxk = dims.map(|d| format!(":{}x{}x{}cm", js_num_str(d.l), js_num_str(d.w), js_num_str(d.h))).unwrap_or_default();
    format!(
        "{{shipping}}:delivery-quote:v4:{store}:{provider}:{fp}:{origin}>{dest}:{}g:{}{boxk}",
        js_num_str(half_kg_steps(weight) * 500.0),
        value_bucket(value)
    )
}

/// `deliverySnapshotKey`.
pub fn snapshot_key(store: &Uuid, quote: &str) -> String {
    format!("{{shipping}}:delivery-snapshot:{store}:{quote}")
}

/// A courier the store can give new work: (id, label). Domestic only (the quote asks only
/// those: `servesDestination(p, 'IN') && !p.requiresTrackingNumber`).
struct Provider {
    id: String,
    label: &'static str,
}

/// `validateConfig` of the domestic couriers the webhooks port does not check.
fn valid_other(id: &str, r: &HashMap<String, String>) -> bool {
    let g = |k: &str| r.get(k).map(String::as_str);
    let filled = |k: &str| g(k).is_some_and(|v| !v.trim().is_empty());
    let pin = courier::valid_pincode(g("originPincode").map(str::trim));
    match id {
        "rapidshyp" => filled("apiKey") && filled("storeName") && filled("pickupAddressName") && pin && courier::base_url_ok(g("baseUrl"), &["rapidshyp.com"]),
        "bluedart" => {
            let area = g("originArea").map(str::trim).unwrap_or("");
            filled("clientId")
                && filled("clientSecret")
                && filled("loginId")
                && filled("licenceKey")
                && filled("customerCode")
                && area.len() == 3
                && area.bytes().all(|b| b.is_ascii_alphabetic())
                && pin
                && courier::base_url_ok(g("baseUrl"), &["bluedart.com"])
        }
        "dtdc" => {
            filled("apiKey")
                && filled("customerCode")
                && pin
                && filled("trackingUsername") == filled("trackingPassword")
                && courier::base_url_ok(g("baseUrl"), &["shipsy.io", "shipsy.in"])
        }
        "fake" => true,
        _ => false,
    }
}

fn label_of(id: &str) -> Option<&'static str> {
    Some(match id {
        "delhivery" => "Delhivery",
        "shiprocket" => "Shiprocket",
        "shipway" => "Shipway",
        "ekart" => "Ekart",
        "shadowfax" => "Shadowfax",
        "xpressbees" => "Xpressbees",
        "bluedart" => "Blue Dart",
        "dtdc" => "DTDC",
        "rapidshyp" => "RapidShyp",
        "fake" => "Demo courier (no account needed)",
        _ => return None,
    })
}

/// `activeShippingProviders(...).providers`, the domestic ones: active, in the store's
/// registry (installed app, or the built-in demo courier), saved config valid. Every stored
/// secret is opened first, and one that does not open throws, as `decryptShippingSettings`.
/// None: an active courier Rust does not know (Next decides).
fn domestic_providers(settings: &J, installed: &[String], secret: &str) -> Result<Option<Vec<Provider>>, AnyErr> {
    let mut saved: HashMap<String, HashMap<String, String>> = HashMap::new();
    if let Some(J::Obj(ps)) = settings.get("providers") {
        for (pid, cfg) in ps {
            let mut m = HashMap::new();
            if let J::Obj(kv) = cfg {
                for (k, v) in kv {
                    let v = v.as_str().unwrap_or_default();
                    let plain = if secrets::is_encrypted(v) { secrets::decrypt(v, secret, &[])? } else { v.to_string() };
                    m.insert(k.clone(), plain);
                }
            }
            saved.insert(pid.clone(), m);
        }
    }
    let empty = HashMap::new();
    let mut out = vec![];
    for id in db::active_courier_ids(settings) {
        if !(id == "fake" || installed.contains(&id)) {
            continue;
        }
        // India Post needs a tracking number first; the rest ship abroad only.
        if matches!(id.as_str(), "indiapost" | "india-post" | "dhl-express" | "fedex" | "shipglobal") {
            continue;
        }
        let Some(label) = label_of(&id) else { return Ok(None) };
        let cfg = saved.get(&id).unwrap_or(&empty);
        let ok = courier::validate(&id, cfg).is_some() || valid_other(&id, cfg);
        if ok {
            out.push(Provider { id, label });
        }
    }
    Ok(Some(out))
}

/// `gatherProviderAnswers` when every app's cached answer is fresh: the answers as TS makes
/// them from the cache, or None (some app would be asked live).
async fn cached_answers(store: &Uuid, providers: &[Provider], settings: &J, origin: &str, dest: &str, parcel: &db::Parcel, value: f64, now_ms: i64) -> Option<Vec<J>> {
    let mut out = vec![];
    for p in providers {
        let fp = fingerprint(settings.get("providers").and_then(|ps| ps.get(&p.id)));
        let key = quote_key(store, &p.id, &fp, origin, dest, parcel.billed, value, parcel.dims.as_ref());
        let text = redis::shared()?.get(&key).await?;
        let entry: Value = serde_json::from_str(&text).ok()?;
        let at = entry.get("at").and_then(Value::as_f64)?;
        let answer = entry.get("answer").filter(|a| !a.is_null() && a.as_bool() != Some(false))?;
        if (now_ms as f64) - at >= FRESH_MS as f64 {
            return None;
        }
        let mut a = J::obj();
        a.set("providerId", J::Str(p.id.clone()));
        a.set("providerLabel", J::Str(p.label.into()));
        if let J::Obj(kv) = J::from_value(answer) {
            for (k, v) in kv {
                a.set(&k, v);
            }
        }
        a.set("status", J::Str("ok".into()));
        a.set("source", J::Str("cache".into()));
        a.set("ms", J::Null);
        a.set("error", J::Null);
        a.set("stale", J::Bool(false));
        out.push(a);
    }
    Some(out)
}

fn typed<T: serde::de::DeserializeOwned>(j: &J) -> Result<T, AnyErr> {
    Ok(serde_json::from_value(j.to_value())?)
}

/// rule-split.ts `ruleGroups` is not null: the cart's products' rules share no courier.
fn rule_groups_split(config: &DeliveryConfig, items: &[CartItem], answers: &[ProviderAnswer], weight: f64) -> bool {
    let mut sorted: Vec<&engine::DeliveryOption> = config.options.iter().collect();
    sorted.sort_by(|a, b| a.position.partial_cmp(&b.position).unwrap_or(std::cmp::Ordering::Equal));
    let list = config.layout.as_deref() == Some("list");
    let option = if list { sorted.iter().find(|o| o.enabled) } else { sorted.iter().find(|o| o.enabled && o.speed == "standard") };
    let Some(option) = option else { return false };
    if items.len() < 2 {
        return false;
    }
    let listed = list || option.couriers.show == "list";
    let all = match_rules(&config.rules, &option.id, items).winners;
    let routes = routes_from_answers(answers, &config.route_settings, weight);
    let candidates = option_candidates(&routes, option, listed, &all);
    if candidates.is_empty() {
        return false;
    }
    let pool_of = |rules: &[&RouteRule], cands: &[Route]| -> Vec<String> {
        let mut keys: Vec<String> = vec![];
        for r in cands.iter().filter(|route| rules.iter().all(|rule| rule.routes.iter().any(|s| selector_matches(route, s)))) {
            if !keys.contains(&r.key) {
                keys.push(r.key.clone());
            }
        }
        keys
    };
    if all.is_empty() || !pool_of(&all, &candidates).is_empty() {
        return false;
    }
    // Groups by winning rules, merged while their pools overlap; two or more left: a split.
    let mut by_rules: Vec<(String, usize, Vec<String>)> = vec![];
    for item in items {
        let winners = match_rules(&config.rules, &option.id, std::slice::from_ref(item)).winners;
        if winners.is_empty() {
            continue;
        }
        let mut ids: Vec<&str> = winners.iter().map(|r| r.id.as_str()).collect();
        ids.sort();
        let key = ids.join(",");
        match by_rules.iter_mut().find(|g| g.0 == key) {
            Some(g) => g.1 += 1,
            None => by_rules.push((key, 1, pool_of(&winners, &candidates))),
        }
    }
    by_rules.sort_by(|a, b| b.1.cmp(&a.1));
    let mut merged: Vec<Vec<String>> = vec![];
    for (_, _, pool) in by_rules {
        match merged.iter_mut().find(|m| m.iter().any(|k| pool.contains(k))) {
            Some(into) => into.retain(|k| pool.contains(k)),
            None => merged.push(pool),
        }
    }
    merged.len() >= 2
}

/// Whether the cart may ship as more than one parcel by location (`cartDeliveryParcels`):
/// more than one active location (routing may split stock), or a pre-order line (its own
/// parcel). Wider than routing on purpose: a false alarm only hands the quote to Next.
async fn may_split(tx: &WTx<'_>, cart: Uuid) -> Result<bool, AnyErr> {
    let places: i64 = tx.query("select count(*) from location where active", &[]).await?[0].get(0);
    if places > 1 {
        return Ok(true);
    }
    let pre: i64 = tx
        .query(
            "select count(*) from cart_line join variant on variant.id = cart_line.variant_id join product on product.id = variant.product_id \
             where cart_line.cart_id = $1 and (product.preorder_enabled or variant.preorder_override is not null)",
            &[&cart],
        )
        .await?[0]
        .get(0);
    Ok(pre > 0)
}

fn engine_cart(value: f64, parcel: &db::Parcel, items: &[J]) -> J {
    let mut c = J::obj();
    c.set("valuePaise", J::Num(value));
    c.set("weightGrams", J::Num(parcel.billed));
    c.set("items", J::Arr(items.to_vec()));
    c
}

/// `checkoutDelivery(tx, storeId, cartId, to, {insure, quoteId})`.
pub async fn checkout_delivery(tx: &WTx<'_>, cart: Uuid, to: &zone::To, insure: Option<bool>, quote_id: Option<&str>, secret: &str) -> Result<Quote, AnyErr> {
    let Some(config_j) = db::active_delivery_config(tx).await? else { return Ok(Quote::Answer(J::Null)) };
    let zq = zone::quote_cart_shipping(tx, cart, to).await?;
    let Some(measure) = zq.measure else { return Ok(Quote::Answer(J::Null)) };
    let value = measure.0;
    let settings = db::load_shipping_settings(tx).await?;
    let policy = db::shipping_policy(&settings);
    let lines = db::cart_line_keys(tx, cart).await?;
    let cart_key = db::cart_key_of(&lines, value);
    let Some(r) = redis::shared() else { return Ok(Quote::Fallback("no redis")) };
    let previous: Option<Value> = match quote_id {
        Some(q) => r.get(&snapshot_key(&tx.store, q)).await.and_then(|t| serde_json::from_str(&t).ok()),
        None => None,
    };
    let apps: Option<Value> = tx.query("select apps from store where store.id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    let (installed, _) = db::apps_settings(&apps.unwrap_or(Value::Null));
    let Some(providers) = domestic_providers(&settings, &installed, secret)? else { return Ok(Quote::Fallback("courier not ported")) };
    let version = config_j.get("version").and_then(J::as_str).unwrap_or_default().to_string();
    let reuse = previous.filter(|p| {
        let answered = p.get("answers").and_then(Value::as_array).into_iter().flatten().chain(
            p.get("parcels").and_then(Value::as_array).into_iter().flatten().flat_map(|x| x.get("answers").and_then(Value::as_array).into_iter().flatten()),
        );
        let offered = |a: &Value| providers.iter().any(|pr| Some(pr.id.as_str()) == a.get("providerId").and_then(Value::as_str));
        answered.collect::<Vec<_>>().iter().all(|a| offered(a))
            && p.get("cartKey").and_then(Value::as_str) == Some(cart_key.as_str())
            && p.get("pincode").and_then(Value::as_str) == Some(to.pincode.as_str())
            && p.get("configVersion").and_then(Value::as_str) == Some(version.as_str())
    });
    let now_ms = chrono::Utc::now().timestamp_millis();
    let config: DeliveryConfig = typed(&config_j)?;
    let base = Base {
        config: config.clone(),
        zone: typed(&zq.json)?,
        policy: typed(&policy)?,
        now_ms,
        insure,
        decline_insurance: None,
    };
    let parcel = db::cart_parcel_for(tx, &lines, &settings).await?;
    let ids: Vec<Uuid> = lines.iter().map(|l| l.0).collect();
    let items_j = db::cart_item_facts(tx, &ids).await?;
    let items: Vec<CartItem> = items_j.iter().map(typed).collect::<Result<_, _>>()?;
    let cart_j = engine_cart(value, &parcel, &items_j);
    let answers_j: Vec<J> = match &reuse {
        Some(snap) => {
            if snap.get("parcels").and_then(Value::as_array).is_some_and(|p| p.len() > 1) {
                return Ok(Quote::Fallback("split cart snapshot"));
            }
            snap.get("answers").and_then(Value::as_array).map(|a| a.iter().map(J::from_value).collect()).unwrap_or_default()
        }
        None => {
            if may_split(tx, cart).await? {
                return Ok(Quote::Fallback("cart may ship as several parcels"));
            }
            let origin = policy.get("originPincode").and_then(J::as_str).unwrap_or_default().to_string();
            match cached_answers(&tx.store, &providers, &settings, &origin, &to.pincode, &parcel, value, now_ms).await {
                Some(a) => a,
                None => return Ok(Quote::Fallback("courier answer not cached")),
            }
        }
    };
    let answers: Vec<ProviderAnswer> = answers_j.iter().map(typed).collect::<Result<_, _>>()?;
    if reuse.is_none() && rule_groups_split(&config, &items, &answers, parcel.billed) {
        return Ok(Quote::Fallback("split by product rules"));
    }
    let result = resolve_parcels(&base, &[ParcelIn { cart: typed(&cart_j)?, answers }], value);
    let result_v = engine::js_json(&result);
    if reuse.is_none() {
        // `recordCheckoutQuote`
        let hour = now_ms.div_euclid(3_600_000);
        let store = tx.store;
        if r.incr(&format!("{{shipping}}:delivery-quotes:{store}:{hour}"), COUNTER_TTL).await.is_some() {
            let backup = result.status == "none" || result_v["options"].as_array().is_some_and(|o| o.iter().any(|x| x["source"] == "backup"));
            if backup {
                r.incr(&format!("{{shipping}}:delivery-backup:{store}:{hour}"), COUNTER_TTL).await;
            }
        }
    }
    let quote_id = match reuse.as_ref().and_then(|s| s.get("quoteId")).and_then(Value::as_str) {
        Some(q) => q.to_string(),
        None => tx.query("select gen_random_uuid()::text", &[]).await?[0].get(0),
    };
    let mut shown = match reuse.as_ref().and_then(|s| s.get("shown")) {
        Some(v @ Value::Object(_)) => J::from_value(v),
        _ => J::obj(),
    };
    for (k, v) in shown_prices(&result) {
        shown.set(&k, J::Num(v));
    }
    let created = match reuse.as_ref().and_then(|s| s.get("createdAt")).and_then(Value::as_str) {
        Some(c) => c.to_string(),
        None => chrono::DateTime::from_timestamp_millis(now_ms).unwrap_or_default().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(),
    };
    let mut snap = J::obj();
    snap.set("quoteId", J::Str(quote_id.clone()));
    snap.set("cartKey", J::Str(cart_key));
    snap.set("pincode", J::Str(to.pincode.clone()));
    snap.set("configVersion", J::Str(version));
    snap.set("answers", J::Arr(answers_j));
    snap.set("shown", shown);
    snap.set("createdAt", J::Str(created));
    r.set_ex(&snapshot_key(&tx.store, &quote_id), &snap.stringify(), SNAPSHOT_TTL).await;

    let options = result_v["options"].as_array().cloned().unwrap_or_default();
    let offering = options.iter().find(|o| o["insurance"]["offered"] == Value::Bool(true));
    let mut insurance = J::obj();
    insurance.set("offered", J::Bool(offering.is_some()));
    insurance.set("on", J::Bool(offering.is_some_and(|o| o["insurance"]["on"] == Value::Bool(true))));
    let price = offering.and_then(|o| o["insurance"]["extraPaise"].as_f64().or_else(|| o["insurance"]["pricePaise"].as_f64()));
    insurance.set("pricePaise", price.map_or(J::Null, J::Num));
    let mut delivery = J::obj();
    delivery.set("quoteId", J::Str(quote_id));
    delivery.set("status", J::Str(result.status.into()));
    delivery.set("options", J::from_value(&Value::Array(options)));
    delivery.set("insurance", insurance);
    delivery.set("parcelDates", J::obj());
    delivery.set("parcels", J::Arr(vec![]));
    let mut out = J::obj();
    out.set("zone", zq.json);
    out.set("delivery", delivery);
    Ok(Quote::Answer(out))
}
