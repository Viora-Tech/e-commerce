//! SOURCE OF TRUTH KEYWORDS: Snapmint plans read, Razorpay EMI banks read, EMI plans cache
//! WHAT:  The merchant's Snapmint plans (from Snapmint's merchant widget script) and Razorpay card
//!        EMI banks (from Razorpay's public Methods API) for the EMI widget, as Next reads them
//!        (`snapmint-terms.ts`, `razorpay-emi-terms.ts`, parsers in `@commerce/plugin-emi`).
//! WHY:   The widget shows the real plans; Rust must show the same ones Next does.
//! HOW:   Kept per merchant id / key id in this process for 6 hours (a failed read 10 minutes). A
//!        page waits at most 1.5 s for a read; past that it goes on without (an estimate) while
//!        the read finishes in the background (up to 10 s) and fills the cache. A stale copy
//!        answers at once while a new read runs. `SNAPMINT_SCRIPT_BASE` / `RAZORPAY_API_BASE`
//!        point the reads at a local fake (tests, parity runs); never set them in production.

use regex::Regex;
use serde::de::{Deserializer, MapAccess, Visitor};
use serde_json::Value as Json;
use std::collections::HashMap;
use std::fmt;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::watch;

const KEEP: Duration = Duration::from_secs(6 * 60 * 60);
const KEEP_FAILED: Duration = Duration::from_secs(10 * 60);
const WAIT: Duration = Duration::from_millis(1_500);
const READ_TIMEOUT: Duration = Duration::from_secs(10);

/// Snapmint plan terms: months, down payment %, instalment %, least and most rupees.
pub type SnapmintTerms = [f64; 5];
/// A Razorpay bank: code, least amount in paise, and [months, yearly rate %] per plan.
pub type RazorpayBank = (String, f64, Vec<(i64, f64)>);

#[derive(Clone)]
struct Kept<T> {
    at: Instant,
    value: Option<T>,
    ok: bool,
}

struct Cache<T> {
    kept: HashMap<String, Kept<T>>,
    pending: HashMap<String, watch::Receiver<bool>>,
}

impl<T> Default for Cache<T> {
    fn default() -> Self {
        Cache { kept: HashMap::new(), pending: HashMap::new() }
    }
}

fn fresh<T>(k: &Kept<T>) -> bool {
    k.at.elapsed() < if k.ok { KEEP } else { KEEP_FAILED }
}

fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().timeout(READ_TIMEOUT).build().expect("http client"))
}

async fn body(url: &str) -> Option<String> {
    let res = client().get(url).send().await.ok()?;
    if !res.status().is_success() {
        return None;
    }
    res.text().await.ok()
}

async fn read<T: Clone + Send + 'static>(
    cache: &'static Mutex<Cache<T>>,
    key: String,
    url: String,
    parse: fn(&str) -> Option<T>,
    done: watch::Sender<bool>,
) {
    let value = body(&url).await.and_then(|b| parse(&b));
    {
        let mut c = cache.lock().unwrap();
        c.kept.insert(key.clone(), Kept { at: Instant::now(), ok: value.is_some(), value });
        c.pending.remove(&key);
    }
    let _ = done.send(true);
}

/// The cached read: a fresh copy, a stale good copy while a new read runs, or the read itself
/// if it finishes within `WAIT`; else None.
async fn cached<T: Clone + Send + 'static>(
    cache: &'static Mutex<Cache<T>>,
    key: &str,
    url: String,
    parse: fn(&str) -> Option<T>,
) -> Option<T> {
    // Before the read is spawned, so a test that reaches out fails on its own thread.
    crate::net_guard::check(&url);
    let mut rx = {
        let mut c = cache.lock().unwrap();
        let hit = c.kept.get(key).cloned();
        if let Some(h) = &hit {
            if fresh(h) {
                return h.value.clone();
            }
        }
        let rx = match c.pending.get(key) {
            Some(rx) => rx.clone(),
            None => {
                let (tx, rx) = watch::channel(false);
                c.pending.insert(key.to_string(), rx.clone());
                tokio::spawn(read(cache, key.to_string(), url, parse, tx));
                rx
            }
        };
        if let Some(h) = hit.filter(|h| h.ok) {
            return h.value;
        }
        rx
    };
    let finished = matches!(tokio::time::timeout(WAIT, rx.wait_for(|d| *d)).await, Ok(Ok(_)));
    if !finished {
        return None;
    }
    cache.lock().unwrap().kept.get(key).and_then(|k| k.value.clone())
}

/// What this process already holds, never waiting (`keptSnapmintPlanTerms`,
/// `keptRazorpayEmiBanks`): a fresh copy, else a stale good copy or None while a new read starts
/// in the background (only inside a Tokio runtime; there is none in plain unit tests).
fn kept<T: Clone + Send + 'static>(cache: &'static Mutex<Cache<T>>, key: &str, url: String, parse: fn(&str) -> Option<T>) -> Option<T> {
    let mut c = cache.lock().unwrap();
    let hit = c.kept.get(key).cloned();
    if let Some(h) = hit.as_ref().filter(|h| fresh(h)) {
        return h.value.clone();
    }
    if !c.pending.contains_key(key) {
        if let Ok(rt) = tokio::runtime::Handle::try_current() {
            crate::net_guard::check(&url);
            let (tx, rx) = watch::channel(false);
            c.pending.insert(key.to_string(), rx);
            rt.spawn(read(cache, key.to_string(), url, parse, tx));
        }
    }
    hit.filter(|h| h.ok).and_then(|h| h.value)
}

// ---- Snapmint ----

/// `isSnapmintMerchantId`.
pub fn snapmint_id(v: &str) -> bool {
    !v.is_empty() && v.len() <= 40 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// JavaScript `Number(string)` for the decimal forms a provider sends ('' is 0).
fn js_str_number(s: &str) -> f64 {
    let t = s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    if t.is_empty() {
        return 0.0;
    }
    match t {
        "Infinity" | "+Infinity" => f64::INFINITY,
        "-Infinity" => f64::NEG_INFINITY,
        _ if t.bytes().any(|b| b.is_ascii_alphabetic() && b != b'e' && b != b'E') => f64::NAN,
        _ => t.parse().unwrap_or(f64::NAN),
    }
}

/// JavaScript `Number(v)`; None is `undefined` (NaN).
fn js_number(v: Option<&Json>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Json::Null) => 0.0,
        Some(Json::Bool(b)) => f64::from(u8::from(*b)),
        Some(Json::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Json::String(s)) => js_str_number(s),
        Some(Json::Array(a)) if a.is_empty() => 0.0,
        Some(_) => f64::NAN,
    }
}

/// `num` in `snapmint-script.ts`: a number, or a numeric string that is not blank.
fn snap_num(v: Option<&Json>) -> Option<f64> {
    let n = match v {
        Some(Json::Number(n)) => n.as_f64()?,
        Some(Json::String(s)) if !s.trim().is_empty() => js_str_number(s),
        _ => return None,
    };
    n.is_finite().then_some(n)
}

fn terms_of(raw: &Json) -> Option<SnapmintTerms> {
    let o = raw.as_object()?;
    let months = snap_num(o.get("tenure"))?;
    let dp = snap_num(o.get("dpPercent"))?;
    let emi = snap_num(o.get("emiPercent"))?;
    let min = snap_num(o.get("minAmount")).unwrap_or(0.0);
    let max = snap_num(o.get("maxAmount"))?;
    if months.fract() != 0.0 || !(1.0..=60.0).contains(&months) {
        return None;
    }
    if !(0.0..100.0).contains(&dp) || emi <= 0.0 || emi > 100.0 || min < 0.0 || max < min {
        return None;
    }
    Some([months, dp, emi, min, max])
}

/// `parseSnapmintPlanTerms`: the plans in Snapmint's merchant script, or None.
pub fn parse_snapmint(script: &str) -> Option<Vec<SnapmintTerms>> {
    static PLANS: OnceLock<Regex> = OnceLock::new();
    static ESCAPE: OnceLock<Regex> = OnceLock::new();
    let plans = PLANS.get_or_init(|| Regex::new(r"plans\s*:\s*JSON\.parse\(\s*'((?:[^'\\]|\\.)*)'\s*\)").expect("plans"));
    let escape = ESCAPE.get_or_init(|| Regex::new(r"\\(.)").expect("escape"));
    let inner = plans.captures(script)?.get(1)?.as_str();
    if inner.is_empty() {
        return None;
    }
    let list: Json = serde_json::from_str(&escape.replace_all(inner, "$1")).ok()?;
    let terms: Vec<SnapmintTerms> = list.as_array()?.iter().filter_map(terms_of).collect();
    (!terms.is_empty()).then_some(terms)
}

fn snapmint_cache() -> &'static Mutex<Cache<Vec<SnapmintTerms>>> {
    static C: OnceLock<Mutex<Cache<Vec<SnapmintTerms>>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(Cache::default()))
}

fn snapmint_url(merchant: &str) -> String {
    match std::env::var("SNAPMINT_SCRIPT_BASE").ok().filter(|b| !b.is_empty()) {
        Some(b) => format!("{b}{merchant}"),
        None => format!("https://checkout-merchant.snapmint.com/js/v1/{merchant}"),
    }
}

/// `snapmintPlanTerms`: the merchant's plans, or None (the page estimates).
pub async fn snapmint_terms(merchant: &str) -> Option<Vec<SnapmintTerms>> {
    if !snapmint_id(merchant) {
        return None;
    }
    cached(snapmint_cache(), merchant, snapmint_url(merchant), parse_snapmint).await
}

/// `keptSnapmintPlanTerms`: the plans this process holds, never waiting (the cart's line).
pub fn kept_snapmint_terms(merchant: &str) -> Option<Vec<SnapmintTerms>> {
    if !snapmint_id(merchant) {
        return None;
    }
    kept(snapmint_cache(), merchant, snapmint_url(merchant), parse_snapmint)
}

// ---- Razorpay ----

/// A JSON object's entries in JavaScript's `Object.entries` order (array-index keys ascending,
/// then the rest as sent), or None for anything that is not an object.
struct Entries(Option<Vec<(String, Json)>>);

impl<'de> serde::Deserialize<'de> for Entries {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Entries;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("any JSON")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut m: A) -> Result<Entries, A::Error> {
                let mut out: Vec<(String, Json)> = vec![];
                while let Some((k, v)) = m.next_entry::<String, Json>()? {
                    match out.iter_mut().find(|(x, _)| *x == k) {
                        Some(slot) => slot.1 = v,
                        None => out.push((k, v)),
                    }
                }
                Ok(Entries(Some(js_order(out))))
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut s: A) -> Result<Entries, A::Error> {
                while s.next_element::<serde::de::IgnoredAny>()?.is_some() {}
                Ok(Entries(None))
            }
            fn visit_bool<E>(self, _: bool) -> Result<Entries, E> {
                Ok(Entries(None))
            }
            fn visit_i64<E>(self, _: i64) -> Result<Entries, E> {
                Ok(Entries(None))
            }
            fn visit_u64<E>(self, _: u64) -> Result<Entries, E> {
                Ok(Entries(None))
            }
            fn visit_f64<E>(self, _: f64) -> Result<Entries, E> {
                Ok(Entries(None))
            }
            fn visit_str<E>(self, _: &str) -> Result<Entries, E> {
                Ok(Entries(None))
            }
            fn visit_unit<E>(self) -> Result<Entries, E> {
                Ok(Entries(None))
            }
        }
        d.deserialize_any(V)
    }
}

fn array_index(k: &str) -> Option<u32> {
    let n: u32 = k.parse().ok()?;
    (n != u32::MAX && n.to_string() == k).then_some(n)
}

fn js_order(list: Vec<(String, Json)>) -> Vec<(String, Json)> {
    let (mut idx, rest): (Vec<_>, Vec<_>) = list.into_iter().partition(|(k, _)| array_index(k).is_some());
    idx.sort_by_key(|(k, _)| array_index(k));
    idx.extend(rest);
    idx
}

#[derive(serde::Deserialize)]
struct Methods {
    #[serde(default)]
    emi_plans: Option<Entries>,
}

/// `plansOf`: [months, rate %], months ascending.
fn plans_of(raw: Option<&Json>) -> Vec<(i64, f64)> {
    let pairs: Vec<(f64, f64)> = match raw {
        Some(Json::Array(a)) => a
            .iter()
            .filter_map(Json::as_object)
            .map(|p| {
                let pick = |a: &str, b: &str| p.get(a).filter(|v| !v.is_null()).or_else(|| p.get(b));
                (js_number(pick("duration", "months")), js_number(pick("interest", "rate")))
            })
            .collect(),
        Some(Json::Object(o)) => {
            let list: Vec<(String, Json)> = o.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
            js_order(list).iter().map(|(k, v)| (js_str_number(k), js_number(Some(v)))).collect()
        }
        _ => vec![],
    };
    let mut plans: Vec<(i64, f64)> = pairs
        .into_iter()
        .filter(|(m, r)| m.fract() == 0.0 && *m > 0.0 && *m <= 60.0 && r.is_finite() && *r >= 0.0 && *r < 100.0)
        .map(|(m, r)| (m as i64, r))
        .collect();
    plans.sort_by_key(|p| p.0);
    plans
}

/// `parseRazorpayEmiPlans`: the banks in Razorpay's Methods answer, or None.
pub fn parse_razorpay(body: &str) -> Option<Vec<RazorpayBank>> {
    let top: Json = serde_json::from_str(body).ok()?;
    if !top.is_object() {
        return None;
    }
    let m: Methods = serde_json::from_str(body).ok()?;
    let entries = m.emi_plans.and_then(|e| e.0)?;
    let code_ok = |c: &str| (2..=20).contains(&c.len()) && c.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
    let mut banks = vec![];
    for (code, raw) in entries {
        let Some(o) = raw.as_object() else { continue };
        if !code_ok(&code) {
            continue;
        }
        let plans = plans_of(o.get("plans"));
        let min = js_number(Some(o.get("min_amount").filter(|v| !v.is_null()).unwrap_or(&Json::from(0))));
        if plans.is_empty() {
            continue;
        }
        banks.push((code, if min.is_finite() && min > 0.0 { min } else { 0.0 }, plans));
    }
    Some(banks)
}

/// `razorpayMethodsUrl`: Razorpay's Methods API for a public key id, or the fake's.
fn methods_url(key: &str) -> Option<String> {
    let rest = key.strip_prefix("rzp_test_").or_else(|| key.strip_prefix("rzp_live_"))?;
    if !(6..=40).contains(&rest.len()) || !rest.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    let base = std::env::var("RAZORPAY_API_BASE").ok().filter(|b| !b.is_empty()).unwrap_or_else(|| "https://api.razorpay.com/v1/".into());
    Some(format!("{base}methods?key_id={key}"))
}

fn razorpay_cache() -> &'static Mutex<Cache<Vec<RazorpayBank>>> {
    static C: OnceLock<Mutex<Cache<Vec<RazorpayBank>>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(Cache::default()))
}

/// `razorpayEmiBanks`: the merchant's card EMI banks, or None.
pub async fn razorpay_banks(key: Option<&str>) -> Option<Vec<RazorpayBank>> {
    let key = key?;
    let url = methods_url(key)?;
    cached(razorpay_cache(), key, url, parse_razorpay).await
}

/// `keptRazorpayEmiBanks`: the banks this process holds, never waiting (the cart's line).
pub fn kept_razorpay_banks(key: Option<&str>) -> Option<Vec<RazorpayBank>> {
    let key = key?;
    let url = methods_url(key)?;
    kept(razorpay_cache(), key, url, parse_razorpay)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapmint_script() {
        let s = r#"var x = { plans : JSON.parse('[{\"tenure\":3,\"dpPercent\":\"25\",\"emiPercent\":25,\"minAmount\":1500,\"maxAmount\":200000},{\"tenure\":6,\"dpPercent\":0,\"emiPercent\":17.5,\"maxAmount\":200000},{\"tenure\":0}]') }"#;
        let t = parse_snapmint(s).unwrap();
        assert_eq!(t, vec![[3.0, 25.0, 25.0, 1500.0, 200000.0], [6.0, 0.0, 17.5, 0.0, 200000.0]]);
        assert!(parse_snapmint("nothing").is_none());
    }

    #[test]
    fn razorpay_methods() {
        let b = r#"{"emi_plans":{"ZZZZ":{"plans":{"6":"15","3":15},"min_amount":300000},"HDFC_DC":{"plans":[{"duration":9,"interest":14.5}]},"BAD!":{"plans":{"3":1}},"KKBK":{"plans":{}}}}"#;
        let banks = parse_razorpay(b).unwrap();
        assert_eq!(banks, vec![("ZZZZ".into(), 300000.0, vec![(3, 15.0), (6, 15.0)]), ("HDFC_DC".into(), 0.0, vec![(9, 14.5)])]);
        assert!(parse_razorpay(r#"{"emi_plans":[]}"#).is_none());
        assert_eq!(methods_url("rzp_test_ABC123").as_deref(), Some("https://api.razorpay.com/v1/methods?key_id=rzp_test_ABC123"));
        assert!(methods_url("rzp_x_ABC123").is_none());
    }
}
