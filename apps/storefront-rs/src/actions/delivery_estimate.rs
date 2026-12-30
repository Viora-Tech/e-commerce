//! The product page's PIN code check in Rust: `POST /rs/actions/theme/delivery` `{pincode}` is
//! Next's `estimateDeliveryAction` (apps/storefront/src/lib/shipping-actions.ts, answered at
//! `/theme-actions/island-delivery`): 30 checks a minute per store and IP (the same Redis count
//! Next keeps), then `estimateForPincode` (lib/shipping.ts): the store's primary domestic
//! courier's serviceability (cached a day under the same key Next uses) and the dispatch
//! calendar (`estimateDelivery`, packages/shipping/src/estimate.ts).
//!
//! The courier is the checkout's own adapter list (`checkout::quote::domestic_providers`): only
//! couriers whose adapters are in Rust. It answers `501` + `x-rs-fallback` (Next answers the
//! check whole) for: a courier not ported (or a branch of one), India Post switched on, no Redis,
//! a Redis error on the rate limit, a store calendar that gives no date. Tests never reach a real
//! courier (`net_guard.rs`; `STOREFRONT_RS_COURIER_FAKE` points couriers at a local fake).
use super::checkout::delivery_db as db;
use super::checkout::quote;
use super::db::write_tx;
use super::delivery::dates;
use super::delivery::Policy;
use super::{fallback, json_res, Ctx};
use crate::couriers::base::CourierErr;
use crate::AnyErr;
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::{json, Value};

const RATE_LIMITED: &str = "Too many checks. Try again in a minute.";
const NOT_DELIVERED: &str = "We do not deliver to this PIN code yet.";
/// `SERVICEABILITY_TTL_SECONDS`.
const SERVICEABILITY_TTL: u64 = 24 * 3600;

/// `parsePincode`: the PIN code, or the shopper's words.
pub fn parse_pincode(input: Option<&str>) -> Result<String, &'static str> {
    let Some(s) = input else { return Err("Enter your 6-digit PIN code.") };
    let cleaned: String = s.chars().filter(|c| !(c.is_whitespace() || *c == '-' || *c == '\u{feff}')).collect();
    if cleaned.is_empty() {
        return Err("Enter your 6-digit PIN code.");
    }
    if cleaned.len() != 6 || !cleaned.bytes().all(|b| b.is_ascii_digit()) {
        return Err("A PIN code is 6 digits, like 110001.");
    }
    if cleaned.starts_with('0') {
        return Err("That doesn't look like an Indian PIN code - none start with 0.");
    }
    Ok(cleaned)
}

/// `remoteExtraDays`.
pub fn remote_extra_days(pin: &str) -> f64 {
    const R: [(&str, f64); 5] = [("744", 4.0), ("68255", 5.0), ("737", 2.0), ("79", 2.0), ("194", 3.0)];
    R.iter().find(|(p, _)| pin.starts_with(p)).map_or(0.0, |r| r.1)
}

const SHORT_MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

/// `formatShortDate` (en-IN: "Tue, 18 Aug").
pub fn short_date(civil: &str) -> String {
    use chrono::Datelike;
    let Ok(d) = chrono::NaiveDate::parse_from_str(civil, "%Y-%m-%d") else { return civil.to_string() };
    let wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][d.weekday().num_days_from_monday() as usize];
    format!("{wd}, {} {}", d.day(), SHORT_MONTHS[d.month0() as usize])
}

/// `formatDeliveryRange`.
fn range(earliest: &str, latest: &str) -> String {
    if earliest == latest {
        short_date(earliest)
    } else {
        format!("{} - {}", short_date(earliest), short_date(latest))
    }
}

/// A JSON number as JavaScript writes it (whole numbers without `.0`).
fn num(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 9e15 {
        json!(x as i64)
    } else {
        json!(x)
    }
}

/// `estimateDelivery` once the courier has answered (or not): `answer` is its serviceability,
/// `provider` the courier asked (None: no courier, or it failed, so `fallback` and "policy").
pub fn compose(pin: &str, policy: &Policy, policy_j: &Value, answer: Option<&Value>, provider: Option<&str>, now_ms: i64) -> Result<Value, ()> {
    let _ = policy_j;
    if let Some(a) = answer {
        if a.get("serviceable").and_then(Value::as_bool) != Some(true) {
            let reason = a.get("reason").and_then(Value::as_str).unwrap_or(NOT_DELIVERED);
            return Ok(json!({ "ok": true, "serviceable": false, "pincode": pin, "reason": reason }));
        }
    }
    let n = |k: &str| answer.and_then(|a| a.get(k)).and_then(Value::as_f64);
    let extra = if n("minTransitDays").is_none() && n("maxTransitDays").is_none() { remote_extra_days(pin) } else { 0.0 };
    let min = n("minTransitDays").unwrap_or(policy.default_min_transit_days + extra);
    let max = n("maxTransitDays").unwrap_or(policy.default_max_transit_days + extra);
    let (dispatch, today, earliest, latest) = dates::estimate_full(now_ms, min, max, policy)?;
    let cod = policy.cod_allowed && answer.and_then(|a| a.get("codAvailable")).and_then(Value::as_bool).unwrap_or(true);
    let from = answer.and_then(|a| a.get("provider")).and_then(Value::as_str).or(provider).unwrap_or("policy");
    Ok(json!({
        "ok": true,
        "serviceable": true,
        "pincode": pin,
        "codAvailable": cod,
        "dateRange": range(&earliest, &latest),
        "earliestDate": earliest,
        "latestDate": latest,
        "dispatchDate": dispatch,
        "dispatchLabel": short_date(&dispatch),
        "dispatchesToday": today,
        "fallback": provider.is_none(),
        "remoteExtraDays": num(extra),
        "provider": from,
    }))
}

/// `serviceabilityKey` (the courier app's saved settings fingerprinted, as stored).
pub fn serviceability_key(store: &uuid::Uuid, provider: &str, fingerprint: &str, pin: &str) -> String {
    format!("{{shipping}}:serviceability:v2:{store}:{provider}:{fingerprint}:{pin}")
}

/// What the store's settings say before any courier is asked.
struct Facts {
    policy: Policy,
    policy_j: Value,
    /// The primary domestic courier, if any.
    provider: Option<super::checkout::live::LiveProvider>,
}

/// The check, or why Next does it.
pub(super) async fn estimate(ctx: &Ctx, body: &[u8]) -> Result<Response, AnyErr> {
    let b: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    // `str(body.pincode, 12)`: a string, cut to 12 UTF-16 units (a PIN code is ASCII anyway).
    let raw: String = match b.get("pincode") {
        Some(Value::String(s)) => s.chars().take(12).collect(),
        _ => String::new(),
    };
    // `rateLimited('delivery-estimate:ip', `${storeId}:${ip}`, { limit: 30, windowMs: 60_000 })`.
    let ip = crate::platform::rate_limit::client_ip(&ctx.headers, ctx.st.trusted_proxy, None);
    let key = format!("ratelimit:delivery-estimate:ip:{}:{ip}", ctx.store);
    match crate::feeds::ratelimit::hit(key, 30, 60_000).await {
        Ok(v) if !v.ok => return Ok(json_res(StatusCode::OK, &json!({ "ok": false, "error": RATE_LIMITED }))),
        Ok(_) => {}
        Err(_) => return Ok(fallback("delivery:rate-limit")),
    }
    let secret = ctx.st.secret.clone();
    let c = ctx.st.pool.get().await?;
    let facts: Result<Result<Facts, &'static str>, AnyErr> = write_tx!(&c, ctx.store, ctx.catalog, |tx| async {
        let settings = db::load_shipping_settings(tx).await?;
        let policy_j = db::shipping_policy(&settings).to_value();
        let Ok(policy) = serde_json::from_value::<Policy>(policy_j.clone()) else { return Ok(Err("delivery:policy")) };
        // India Post may be the primary courier for an estimate (it is no checkout courier).
        if db::active_courier_ids(&settings).iter().any(|id| id == "indiapost" || id == "india-post") {
            return Ok(Err("delivery:india-post"));
        }
        let apps: Option<Value> = tx.query("select apps from store where store.id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
        let (installed, _) = db::apps_settings(&apps.unwrap_or(Value::Null));
        let Some(list) = quote::domestic_providers(&settings, &installed, &secret)? else { return Ok(Err("delivery:courier-not-ported")) };
        Ok(Ok(Facts { policy, policy_j, provider: list.into_iter().next() }))
    });
    let facts = match facts? {
        Ok(f) => f,
        Err(why) => return Ok(fallback(why)),
    };
    let now_ms = chrono::Utc::now().timestamp_millis();
    let pin = match parse_pincode(Some(&raw)) {
        Ok(p) => p,
        Err(m) => return Ok(json_res(StatusCode::OK, &json!({ "ok": false, "error": m }))),
    };
    let Some(p) = facts.provider.as_ref() else {
        return Ok(match compose(&pin, &facts.policy, &facts.policy_j, None, None, now_ms) {
            Ok(v) => json_res(StatusCode::OK, &v),
            Err(()) => fallback("delivery:calendar"),
        });
    };
    let Some(redis) = super::redis::shared() else { return Ok(fallback("delivery:no-redis")) };
    let origin = facts.policy_j.get("originPincode").and_then(Value::as_str).unwrap_or("").to_string();
    let key = serviceability_key(&ctx.store, &p.id, &quote::fingerprint(p.settings.as_ref()), &pin);
    let mut answer: Option<Value> = redis.get(&key).await.and_then(|t| serde_json::from_str(&t).ok()).filter(|v: &Value| !v.is_null());
    let mut reachable = true;
    if answer.is_none() {
        let q = json!({ "originPincode": origin, "destinationPincode": pin });
        match p.courier.check_serviceability(&q).await {
            Ok(a) => {
                redis.set_ex(&key, &a.to_string(), SERVICEABILITY_TTL).await;
                answer = Some(a);
            }
            Err(CourierErr::Port(why)) => {
                let _ = why;
                return Ok(fallback("delivery:courier-branch"));
            }
            Err(_) => {
                // Next logs it and falls back to the store's transit days.
                reachable = false;
            }
        }
    }
    let provider = reachable.then_some(p.id.as_str());
    Ok(match compose(&pin, &facts.policy, &facts.policy_j, answer.as_ref(), provider, now_ms) {
        Ok(v) => json_res(StatusCode::OK, &v),
        Err(()) => fallback("delivery:calendar"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn policy() -> (Policy, Value) {
        let j = json!({
            "originPincode": "110001", "cutoff": "14:00", "timeZone": "Asia/Kolkata",
            "workingDays": [1, 2, 3, 4, 5, 6], "holidays": [], "defaultMinTransitDays": 2,
            "defaultMaxTransitDays": 5, "codAllowed": true
        });
        (serde_json::from_value(j.clone()).unwrap(), j)
    }

    /// Mon 17 Aug 2026, 10:00 IST.
    const MON_10: i64 = 1_786_944_600_000;

    #[test]
    fn pincode_words_match_ts() {
        assert_eq!(parse_pincode(None), Err("Enter your 6-digit PIN code."));
        assert_eq!(parse_pincode(Some("  ")), Err("Enter your 6-digit PIN code."));
        assert_eq!(parse_pincode(Some("12345")), Err("A PIN code is 6 digits, like 110001."));
        assert_eq!(parse_pincode(Some("012345")), Err("That doesn't look like an Indian PIN code - none start with 0."));
        assert_eq!(parse_pincode(Some("110 001")), Ok("110001".into()));
        assert_eq!(parse_pincode(Some("560-001")), Ok("560001".into()));
    }

    #[test]
    fn dates_and_words() {
        assert_eq!(short_date("2026-08-18"), "Tue, 18 Aug");
        assert_eq!(short_date("2026-09-03"), "Thu, 3 Sept");
        assert_eq!(remote_extra_days("744101"), 4.0);
        assert_eq!(remote_extra_days("110001"), 0.0);
        assert_eq!(serviceability_key(&uuid::Uuid::nil(), "delhivery", "ab", "560001"), "{shipping}:serviceability:v2:00000000-0000-0000-0000-000000000000:delhivery:ab:560001");
    }

    #[test]
    fn courier_answer_and_fallback() {
        let (p, j) = policy();
        let a = json!({ "serviceable": true, "minTransitDays": 1, "maxTransitDays": 3, "codAvailable": false });
        let v = compose("560001", &p, &j, Some(&a), Some("delhivery"), MON_10).unwrap();
        assert_eq!(v["dispatchDate"], "2026-08-17");
        assert_eq!(v["dispatchesToday"], true);
        assert_eq!(v["earliestDate"], "2026-08-18");
        assert_eq!(v["latestDate"], "2026-08-20");
        assert_eq!(v["dateRange"], "Tue, 18 Aug - Thu, 20 Aug");
        assert_eq!(v["dispatchLabel"], "Mon, 17 Aug");
        assert_eq!((v["codAvailable"].clone(), v["fallback"].clone(), v["provider"].clone()), (json!(false), json!(false), json!("delhivery")));
        assert_eq!(v["remoteExtraDays"], json!(0));
        // No courier (or it failed): the store's days, a remote PIN code's extra days, "policy".
        let v = compose("744101", &p, &j, None, None, MON_10).unwrap();
        assert_eq!((v["fallback"].clone(), v["provider"].clone(), v["remoteExtraDays"].clone()), (json!(true), json!("policy"), json!(4)));
        assert_eq!(v["earliestDate"], "2026-08-24");
        // A courier's no is the answer.
        let no = json!({ "serviceable": false });
        assert_eq!(
            compose("560001", &p, &j, Some(&no), Some("delhivery"), MON_10).unwrap(),
            json!({ "ok": true, "serviceable": false, "pincode": "560001", "reason": NOT_DELIVERED })
        );
    }

    /// The built-in demo courier answers on this machine (no network), as the estimate reads it.
    #[tokio::test]
    async fn demo_courier_answers_offline() {
        let f = crate::couriers::base::factory("fake").unwrap();
        let c = (f.make)(&json!({})).unwrap();
        let a = c.check_serviceability(&json!({ "originPincode": "110001", "destinationPincode": "560001" })).await.unwrap();
        let (p, j) = policy();
        let v = compose("560001", &p, &j, Some(&a), Some("fake"), MON_10).unwrap();
        assert_eq!(v["provider"], "fake");
        assert_eq!(v["ok"], true);
    }
}
