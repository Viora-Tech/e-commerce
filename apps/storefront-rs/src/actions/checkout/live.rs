//! The live courier questions inside the delivery quote: core shipping/delivery-options/quotes.ts
//! `gatherProviderAnswers` + `askProvider`, and health.ts (`breakerOpen`, `recordCourierCall`).
//!
//! Every domestic courier app is asked at once. A fresh cached answer (under 6 h) is used as is;
//! otherwise the app is asked live (`checkServiceability` with `quoteOptions` or `quoteRate`,
//! prepaid and, when some Standard option allows it, COD) within 800 ms, or 3 s when nothing is
//! cached to stand in. A miss, an error or an open breaker takes the stale cached answer (up to
//! 7 days old), else the app is `failed`. The live call keeps running after the deadline: when it
//! ends it is recorded for the health line and the breaker (3 failures in 60 s skip the app for
//! 5 min) and a real answer is written to the cache for the next shopper, as TS does.
//!
//! The adapters are api-rs's ports (`crate::couriers`). An adapter branch they do not read
//! (`CourierErr::Port`) inside the deadline hands the whole quote back to Next: a rate call
//! changes nothing at the courier, so Next simply asks again. One that comes after the deadline
//! is dropped (not recorded, not cached).
use super::super::redis;
use super::super::zodish::J;
use super::delivery_db as db;
use crate::couriers::base::{self as cb, Courier, CourierErr};
use serde_json::{json, Map, Value};
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

/// `CHECKOUT_COURIER_DEADLINE_MS`.
const DEADLINE_MS: u64 = 800;
/// `CHECKOUT_COLD_DEADLINE_MS`.
const COLD_DEADLINE_MS: u64 = 3000;
/// `DELIVERY_QUOTE_FRESH_MS`.
pub const FRESH_MS: f64 = 6.0 * 3600.0 * 1000.0;
/// `DELIVERY_QUOTE_TTL_SECONDS`.
const QUOTE_TTL: u64 = 7 * 24 * 3600;
/// `ASSUMED_WEIGHT_GRAMS`.
const ASSUMED_WEIGHT_GRAMS: f64 = 500.0;
const BREAKER_FAILURES: i64 = 3;
const BREAKER_WINDOW: u64 = 60;
const BREAKER_OPEN: u64 = 5 * 60;
const HEALTH_KEEP: usize = 50;
const HEALTH_TTL: u64 = 24 * 3600;

/// One courier app checkout may ask: its id and label, the adapter, and its stored settings
/// (hashed into the cache key).
#[derive(Clone)]
pub struct LiveProvider {
    pub id: String,
    pub label: String,
    pub courier: Arc<dyn Courier>,
    pub settings: Option<J>,
}

/// `CheckoutQuoteQuery`.
#[derive(Clone, Debug)]
pub struct Query {
    pub origin: String,
    pub dest: String,
    pub weight: f64,
    pub dims: Option<db::Dims>,
    pub value: f64,
    pub want_cod: bool,
}

/// Why the quote goes back to Next.
pub type Back = &'static str;

fn now_ms() -> f64 {
    chrono::Utc::now().timestamp_millis() as f64
}

fn iso(ms: f64) -> String {
    chrono::DateTime::from_timestamp_millis(ms as i64).unwrap_or_default().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

pub fn breaker_key(store: &Uuid, provider: &str) -> String {
    format!("{{shipping}}:delivery-breaker:{store}:{provider}")
}
pub fn failures_key(store: &Uuid, provider: &str) -> String {
    format!("{{shipping}}:delivery-breaker-fails:{store}:{provider}")
}
pub fn calls_key(store: &Uuid, provider: &str) -> String {
    format!("{{shipping}}:delivery-health:{store}:{provider}")
}

/// JS `Math.round` for a value that is not negative-half sensitive here (paise to rupees).
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// `value ?? fallback` for JSON read from an adapter (missing or null both fall through).
fn nullish<'a>(v: Option<&'a Value>) -> Option<&'a Value> {
    v.filter(|x| !x.is_null())
}

fn or_null(v: Option<&Value>) -> Value {
    v.cloned().unwrap_or(Value::Null)
}

/// JS truthiness of a JSON value.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// The rate query (`RateQuery`) for one payment mode.
fn rate_query(q: &Query, mode: &str) -> Value {
    let mut m = Map::new();
    m.insert("originPincode".into(), json!(q.origin));
    m.insert("destinationPincode".into(), json!(q.dest));
    let w = if q.weight != 0.0 && !q.weight.is_nan() { q.weight } else { ASSUMED_WEIGHT_GRAMS };
    m.insert("weightGrams".into(), num(w));
    m.insert("declaredValuePaise".into(), num(q.value));
    m.insert("paymentMode".into(), json!(mode));
    if let Some(d) = &q.dims {
        m.insert("dimensionsCm".into(), json!({ "length": num(d.l), "width": num(d.w), "height": num(d.h) }));
    }
    Value::Object(m)
}

fn num(f: f64) -> Value {
    if f.fract() == 0.0 && f.abs() < 9.0e15 {
        Value::from(f as i64)
    } else {
        serde_json::Number::from_f64(f).map_or(Value::Null, Value::Number)
    }
}

/// `insuranceLine`: the insurance charges added up, or null with none. Charges that are not a
/// list throw in TS (a `TypeError` message as the failure): not read here.
fn insurance_line(o: &Value) -> Result<Value, CourierErr> {
    let Some(charges) = o.get("charges").and_then(Value::as_array) else { return Err(CourierErr::port("rate option without charges")) };
    let lines: Vec<&Value> = charges.iter().filter(|c| c.get("kind").and_then(Value::as_str) == Some("insurance")).collect();
    if lines.is_empty() {
        return Ok(Value::Null);
    }
    let mut sum = 0.0;
    for c in lines {
        match c.get("pricePaise").and_then(Value::as_f64) {
            Some(p) => sum += p,
            None => return Err(CourierErr::port("insurance charge without a number")),
        }
    }
    Ok(num(sum))
}

/// `askProvider`: one app's answer (`{serviceable, notServed?, services}`), all its calls at once.
pub async fn ask_provider(p: &dyn Courier, label: &str, q: &Query) -> Result<Value, CourierErr> {
    let served_q = json!({
        "originPincode": q.origin,
        "destinationPincode": q.dest,
        "weightGrams": num(q.weight),
        "declaredValue": num(js_round(q.value / 100.0)),
    });
    let pre_q = rate_query(q, "prepaid");
    let cod_q = rate_query(q, "cod");
    if p.has("quoteOptions") {
        let (pre, cod, svc) = futures_util::join!(
            p.quote_options(&pre_q),
            async {
                if q.want_cod {
                    p.quote_options(&cod_q).await
                } else {
                    Ok(vec![])
                }
            },
            p.check_serviceability(&served_q)
        );
        // A branch the port does not read never stands as a settled failure.
        for e in [pre.as_ref().err(), cod.as_ref().err(), svc.as_ref().err()].into_iter().flatten() {
            if let CourierErr::Port(why) = e {
                return Err(CourierErr::Port(why.clone()));
            }
        }
        let service = svc.ok();
        let options = match pre {
            Ok(o) => o,
            Err(e) if service.is_none() => return Err(e),
            Err(_) => vec![],
        };
        let cod_opts = cod.unwrap_or_default();
        let cod_by_id = |id: &Value| -> Value {
            // `new Map(...)`: a later row with the same service id wins.
            cod_opts.iter().rev().find(|o| o.get("serviceId").unwrap_or(&Value::Null) == id).map(|o| o.get("pricePaise").cloned().unwrap_or(Value::Null)).unwrap_or(Value::Null)
        };
        let sv = |k: &str| service.as_ref().and_then(|s| nullish(s.get(k)));
        let mut services = vec![];
        for o in &options {
            let id = o.get("serviceId").cloned().unwrap_or(Value::Null);
            let mut s = Map::new();
            s.insert("serviceId".into(), id.clone());
            s.insert("serviceLabel".into(), or_null(o.get("serviceLabel")));
            s.insert("carrier".into(), or_null(o.get("carrier")));
            s.insert("pricePaise".into(), or_null(o.get("pricePaise")));
            let codp = cod_by_id(&id);
            s.insert("codPricePaise".into(), codp);
            s.insert("insurancePaise".into(), insurance_line(o)?);
            s.insert("minTransitDays".into(), or_null(nullish(o.get("minTransitDays")).or(sv("minTransitDays"))));
            s.insert("maxTransitDays".into(), or_null(nullish(o.get("maxTransitDays")).or(sv("maxTransitDays"))));
            s.insert("codAvailable".into(), or_null(nullish(o.get("codAvailable")).or(sv("codAvailable"))));
            services.push(Value::Object(s));
        }
        let mut a = Map::new();
        let serviceable = match &service {
            Some(s) => or_null(s.get("serviceable")),
            None if !options.is_empty() => Value::Bool(true),
            None => Value::Null,
        };
        a.insert("serviceable".into(), serviceable);
        if let Some(ns) = service.as_ref().and_then(|s| s.get("notServed")).filter(|v| truthy(Some(v))) {
            a.insert("notServed".into(), ns.clone());
        }
        a.insert("services".into(), Value::Array(services));
        return Ok(Value::Object(a));
    }
    let has_rate = p.has("quoteRate");
    let (pre, cod, svc) = futures_util::join!(
        async {
            if has_rate {
                p.quote_rate(&pre_q).await
            } else {
                Ok(None)
            }
        },
        async {
            if has_rate && q.want_cod {
                p.quote_rate(&cod_q).await
            } else {
                Ok(None)
            }
        },
        p.check_serviceability(&served_q)
    );
    for e in [pre.as_ref().err(), cod.as_ref().err(), svc.as_ref().err()].into_iter().flatten() {
        if let CourierErr::Port(why) = e {
            return Err(CourierErr::Port(why.clone()));
        }
    }
    let (service, svc_err) = match svc {
        Ok(s) => (Some(s), None),
        Err(e) => (None, Some(e)),
    };
    let price = pre.ok().flatten();
    if service.is_none() && price.is_none() {
        return Err(svc_err.unwrap_or_else(|| CourierErr::Plain("no answer".into())));
    }
    let sv = |k: &str| service.as_ref().and_then(|s| nullish(s.get(k)));
    let pr = |k: &str| price.as_ref().and_then(|s| nullish(s.get(k)));
    let cod_price = match cod {
        Ok(Some(c)) => or_null(nullish(c.get("pricePaise"))),
        _ => Value::Null,
    };
    let mut s = Map::new();
    s.insert("serviceId".into(), json!(""));
    s.insert("serviceLabel".into(), json!(label));
    s.insert("carrier".into(), Value::Null);
    s.insert("pricePaise".into(), or_null(pr("pricePaise")));
    s.insert("codPricePaise".into(), cod_price);
    s.insert("insurancePaise".into(), Value::Null);
    s.insert("minTransitDays".into(), or_null(pr("minTransitDays").or(sv("minTransitDays"))));
    s.insert("maxTransitDays".into(), or_null(pr("maxTransitDays").or(sv("maxTransitDays"))));
    s.insert("codAvailable".into(), or_null(sv("codAvailable")));
    let mut a = Map::new();
    a.insert("serviceable".into(), match &service {
        Some(x) => or_null(x.get("serviceable")),
        None => Value::Bool(true),
    });
    if let Some(ns) = service.as_ref().and_then(|x| x.get("notServed")).filter(|v| truthy(Some(v))) {
        a.insert("notServed".into(), ns.clone());
    }
    a.insert("services".into(), Value::Array(vec![Value::Object(s)]));
    Ok(Value::Object(a))
}

/// `recordCourierCall`: the call for the health line, a failure towards the breaker.
async fn record_call(store: Uuid, provider: &str, at: f64, ok: bool, ms: f64, error: Option<String>) {
    let Some(r) = redis::shared() else { return };
    let call = json!({ "at": num(at), "ok": ok, "ms": num(ms), "error": error });
    let key = calls_key(&store, provider);
    let _ = r
        .pipeline(&[
            vec!["MULTI".into()],
            vec!["LPUSH".into(), key.clone(), call.to_string()],
            vec!["LTRIM".into(), key.clone(), "0".into(), (HEALTH_KEEP - 1).to_string()],
            vec!["EXPIRE".into(), key, HEALTH_TTL.to_string()],
            vec!["EXEC".into()],
        ])
        .await;
    if ok {
        return;
    }
    if r.incr(&failures_key(&store, provider), BREAKER_WINDOW).await == Some(BREAKER_FAILURES) {
        let state = json!({ "since": iso(at), "error": error });
        r.set_ex(&breaker_key(&store, provider), &state.to_string(), BREAKER_OPEN).await;
    }
}

/// The `{at, answer}` cache entry, read as `cacheGet` does (a reply that is not JSON is a miss).
async fn read_entry(key: &str) -> Option<Value> {
    let text = redis::shared()?.get(key).await?;
    serde_json::from_str::<Value>(&text).ok().filter(|v| !v.is_null())
}

fn with_base(p: &LiveProvider) -> J {
    let mut a = J::obj();
    a.set("providerId", J::Str(p.id.clone()));
    a.set("providerLabel", J::Str(p.label.clone()));
    a
}

fn spread(a: &mut J, answer: &Value) {
    if let J::Obj(kv) = J::from_value(answer) {
        for (k, v) in kv {
            a.set(&k, v);
        }
    }
}

fn failed(p: &LiveProvider, cache_only: bool, error: &str, ms: Option<f64>) -> J {
    let mut a = with_base(p);
    a.set("status", J::Str("failed".into()));
    a.set("source", J::Str(if cache_only { "cache" } else { "live" }.into()));
    a.set("ms", ms.map_or(J::Null, J::Num));
    a.set("error", J::Str(error.into()));
    a.set("serviceable", J::Null);
    a.set("services", J::Arr(vec![]));
    a
}

/// One app's answer, as `gatherProviderAnswers` makes it.
async fn one(store: Uuid, p: &LiveProvider, q: &Query, cache_only: bool) -> Result<J, Back> {
    let key = super::quote::quote_key(&store, &p.id, &super::quote::fingerprint(p.settings.as_ref()), &q.origin, &q.dest, q.weight, q.value, q.dims.as_ref());
    let entry = read_entry(&key).await;
    let open: Option<Value> = if cache_only { None } else { read_entry(&breaker_key(&store, &p.id)).await };
    // `entry?.answer`: a truthy answer.
    let answer = entry.as_ref().and_then(|e| e.get("answer")).filter(|a| truthy(Some(a))).cloned();
    let at = entry.as_ref().and_then(|e| e.get("at")).and_then(Value::as_f64).unwrap_or(f64::NAN);
    let from_cache = |stale: bool, why: Option<&str>| -> Option<J> {
        let ans = answer.as_ref()?;
        let mut a = with_base(p);
        spread(&mut a, ans);
        a.set("status", J::Str("ok".into()));
        a.set("source", J::Str("cache".into()));
        a.set("ms", J::Null);
        a.set("error", why.map_or(J::Null, |w| J::Str(w.into())));
        a.set("stale", J::Bool(stale));
        Some(a)
    };
    if answer.is_some() && now_ms() - at < FRESH_MS {
        return Ok(from_cache(false, None).expect("answer"));
    }
    if cache_only {
        return Ok(from_cache(true, None).unwrap_or_else(|| failed(p, true, "No cached answer", None)));
    }
    if let Some(o) = open {
        let since = match o.get("since") {
            Some(Value::String(s)) => s.clone(),
            None | Some(Value::Null) => "undefined".into(),
            Some(v) => v.to_string(),
        };
        let why = format!("Skipped since {since}: failing");
        return Ok(from_cache(true, Some(&why)).unwrap_or_else(|| failed(p, false, &why, None)));
    }
    let deadline = if answer.is_some() { DEADLINE_MS } else { DEADLINE_MS.max(COLD_DEADLINE_MS) };
    let started = now_ms();
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<Value, CourierErr>>();
    {
        let courier = p.courier.clone();
        let label = p.label.clone();
        let q = q.clone();
        let id = p.id.clone();
        let key = key.clone();
        tokio::spawn(async move {
            let res = ask_provider(courier.as_ref(), &label, &q).await;
            let _ = tx.send(res.clone());
            match res {
                Ok(answer) => {
                    record_call(store, &id, started, true, now_ms() - started, None).await;
                    if let Some(r) = redis::shared() {
                        let entry = json!({ "at": num(now_ms()), "answer": answer });
                        r.set_ex(&key, &entry.to_string(), QUOTE_TTL).await;
                    }
                }
                Err(CourierErr::Port(_)) => {}
                Err(e) => record_call(store, &id, started, false, now_ms() - started, Some(cb::describe(&e))).await,
            }
        });
    }
    match tokio::time::timeout(Duration::from_millis(deadline), rx).await {
        Err(_) => {
            let why = format!("No answer within {deadline} ms");
            Ok(from_cache(true, Some(&why)).unwrap_or_else(|| {
                let mut f = failed(p, false, &why, None);
                f.set("lateKey", J::Str(key.clone()));
                f
            }))
        }
        Ok(Err(_)) => Err("courier call ended without an answer"),
        Ok(Ok(Ok(answer))) => {
            let ms = now_ms() - started;
            let mut a = with_base(p);
            spread(&mut a, &answer);
            a.set("status", J::Str("ok".into()));
            a.set("source", J::Str("live".into()));
            a.set("ms", J::Num(ms));
            a.set("error", J::Null);
            Ok(a)
        }
        Ok(Ok(Err(CourierErr::Port(_)))) => Err("courier answer not read"),
        Ok(Ok(Err(e))) => {
            let ms = now_ms() - started;
            let why = cb::describe(&e);
            Ok(from_cache(true, Some(&why)).unwrap_or_else(|| failed(p, false, &why, Some(ms))))
        }
    }
}

/// `gatherProviderAnswers`: every app's answer, in parallel, in the apps' order.
pub async fn gather(store: Uuid, providers: &[LiveProvider], q: &Query, cache_only: bool) -> Result<Vec<J>, Back> {
    let all = futures_util::future::join_all(providers.iter().map(|p| one(store, p, q, cache_only))).await;
    all.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::couriers::base::{Fut, Kind};

    struct Stub {
        options: Option<Result<Vec<Value>, CourierErr>>,
        rate: Option<Result<Option<Value>, CourierErr>>,
        served: Result<Value, CourierErr>,
    }
    impl Courier for Stub {
        fn id(&self) -> &str {
            "stub"
        }
        fn label(&self) -> &str {
            "Stub"
        }
        fn has(&self, m: &str) -> bool {
            (m == "quoteOptions" && self.options.is_some()) || (m == "quoteRate" && self.rate.is_some())
        }
        fn quote_options<'a>(&'a self, q: &'a Value) -> Fut<'a, Vec<Value>> {
            let cod = q["paymentMode"] == "cod";
            let r = self.options.clone().unwrap();
            Box::pin(async move {
                r.map(|v| {
                    v.into_iter()
                        .map(|mut o| {
                            if cod {
                                o["pricePaise"] = json!(o["pricePaise"].as_i64().unwrap() + 3000);
                            }
                            o
                        })
                        .collect()
                })
            })
        }
        fn quote_rate<'a>(&'a self, q: &'a Value) -> Fut<'a, Option<Value>> {
            let cod = q["paymentMode"] == "cod";
            let r = self.rate.clone().unwrap();
            Box::pin(async move { r.map(|o| o.map(|mut o| {
                if cod {
                    o["pricePaise"] = json!(9900);
                }
                o
            })) })
        }
        fn check_serviceability<'a>(&'a self, _q: &'a Value) -> Fut<'a, Value> {
            let r = self.served.clone();
            Box::pin(async move { r })
        }
    }

    fn q(want_cod: bool) -> Query {
        Query { origin: "400070".into(), dest: "560001".into(), weight: 0.0, dims: None, value: 549_950.0, want_cod }
    }

    fn opt(id: &str, price: i64, charges: Value) -> Value {
        json!({ "serviceId": id, "serviceLabel": format!("S{id}"), "carrier": "Ekart", "pricePaise": price, "charges": charges, "minTransitDays": null })
    }

    #[tokio::test]
    async fn options_with_cod_insurance_and_serviceability() {
        let s = Stub {
            options: Some(Ok(vec![opt("a", 5000, json!([{ "kind": "insurance", "pricePaise": 100 }, { "kind": "insurance", "pricePaise": 50 }])), opt("b", 7000, json!([]))])),
            rate: None,
            served: Ok(json!({ "serviceable": true, "minTransitDays": 2, "maxTransitDays": 4, "codAvailable": true, "notServed": "" })),
        };
        let a = ask_provider(&s, "Stub", &q(true)).await.unwrap();
        assert_eq!(
            a,
            json!({ "serviceable": true, "services": [
                { "serviceId": "a", "serviceLabel": "Sa", "carrier": "Ekart", "pricePaise": 5000, "codPricePaise": 8000, "insurancePaise": 150, "minTransitDays": 2, "maxTransitDays": 4, "codAvailable": true },
                { "serviceId": "b", "serviceLabel": "Sb", "carrier": "Ekart", "pricePaise": 7000, "codPricePaise": 10000, "insurancePaise": null, "minTransitDays": 2, "maxTransitDays": 4, "codAvailable": true }
            ]})
        );
        let a = ask_provider(&s, "Stub", &q(false)).await.unwrap();
        assert_eq!(a["services"][0]["codPricePaise"], Value::Null);
    }

    #[tokio::test]
    async fn options_failing_with_serviceability_or_without() {
        let err = CourierErr::courier(Kind::Unavailable, "Stub", "down");
        let s = Stub { options: Some(Err(err.clone())), rate: None, served: Ok(json!({ "serviceable": false, "notServed": "embargo" })) };
        assert_eq!(ask_provider(&s, "Stub", &q(true)).await.unwrap(), json!({ "serviceable": false, "notServed": "embargo", "services": [] }));
        let s = Stub { options: Some(Err(err.clone())), rate: None, served: Err(err.clone()) };
        assert_eq!(cb::describe(&ask_provider(&s, "Stub", &q(true)).await.unwrap_err()), "The courier did not answer.");
        let s = Stub { options: Some(Ok(vec![])), rate: None, served: Err(err) };
        assert_eq!(ask_provider(&s, "Stub", &q(true)).await.unwrap(), json!({ "serviceable": null, "services": [] }));
    }

    #[tokio::test]
    async fn rate_branch_and_serviceability_only() {
        let s = Stub { options: None, rate: Some(Ok(Some(json!({ "pricePaise": 6100, "minTransitDays": 3 })))), served: Err(CourierErr::Plain("x".into())) };
        assert_eq!(
            ask_provider(&s, "Stub", &q(true)).await.unwrap(),
            json!({ "serviceable": true, "services": [{ "serviceId": "", "serviceLabel": "Stub", "carrier": null, "pricePaise": 6100, "codPricePaise": 9900, "insurancePaise": null, "minTransitDays": 3, "maxTransitDays": null, "codAvailable": null }] })
        );
        let s = Stub { options: None, rate: None, served: Err(CourierErr::Plain("boom".into())) };
        assert_eq!(cb::describe(&ask_provider(&s, "Stub", &q(true)).await.unwrap_err()), "boom");
        let s = Stub { options: None, rate: None, served: Ok(json!({ "serviceable": true, "codAvailable": false })) };
        assert_eq!(ask_provider(&s, "Stub", &q(true)).await.unwrap()["services"][0]["codAvailable"], json!(false));
    }

    #[tokio::test]
    async fn port_branches_hand_back() {
        let s = Stub { options: Some(Ok(vec![json!({ "serviceId": "a", "pricePaise": 1 })])), rate: None, served: Ok(json!({ "serviceable": true })) };
        assert!(matches!(ask_provider(&s, "Stub", &q(false)).await, Err(CourierErr::Port(_))));
        let s = Stub { options: Some(Err(CourierErr::port("x"))), rate: None, served: Ok(json!({ "serviceable": true })) };
        assert!(matches!(ask_provider(&s, "Stub", &q(false)).await, Err(CourierErr::Port(_))));
    }

    #[test]
    fn rate_query_shape() {
        let mut qq = q(true);
        qq.dims = Some(db::Dims { l: 25.0, w: 20.0, h: 6.0 });
        assert_eq!(
            rate_query(&qq, "cod"),
            json!({ "originPincode": "400070", "destinationPincode": "560001", "weightGrams": 500, "declaredValuePaise": 549950, "paymentMode": "cod", "dimensionsCm": { "length": 25, "width": 20, "height": 6 } })
        );
        assert_eq!(js_round(549_950.0 / 100.0), 5500.0);
    }
}
