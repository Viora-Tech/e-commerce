//! The demo courier (packages/shipping/src/fake.ts `FakeShippingProvider`): no account, no HTTP.
//! A provider is made fresh for every request in TS too, so its `created` map is always empty
//! when `track` runs from a procedure: the parcel reads "created" as of now.

use super::courier_core::{Courier, Factory, Fut};
use serde_json::{json, Value};

pub fn factory() -> Option<Factory> {
    Some(Factory {
        id: "fake",
        label: "Demo courier (no account needed)",
        fields: &[],
        capabilities: &["serviceability", "create_shipment", "tracking", "cancel", "reverse_pickup"],
        serviceability_without_credentials: false,
        make: |_| Ok(Box::new(Demo)),
    })
}

struct Demo;

/// `fnv1a` over UTF-16 code units (`charCodeAt`).
fn fnv1a(input: &str) -> u32 {
    let mut hash: u32 = 0x811c9dc5;
    for c in input.encode_utf16() {
        hash ^= c as u32;
        hash = hash.wrapping_mul(0x01000193);
    }
    hash
}

/// `bandForPincode`: `Number(pincode.slice(0, 2))`, NaN for anything not a number.
fn band(pincode: &str) -> (i64, i64) {
    let head: String = pincode.chars().take(2).collect();
    let t = head.trim();
    let circle = if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) };
    let is = |set: &[f64]| set.contains(&circle);
    if is(&[11.0, 40.0, 41.0, 50.0, 56.0, 60.0, 70.0]) {
        (1, 3)
    } else if is(&[73.0, 74.0, 78.0, 79.0, 68.0]) {
        (5, 9)
    } else {
        (2, 5)
    }
}

fn now_ms() -> i64 {
    super::kit_writes_a::now().timestamp_millis()
}

/// `n.toString(36)`.
fn base36(mut n: i64) -> String {
    const D: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(D[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

fn iso(ms: i64) -> String {
    chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms)
        .map(|d| d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
        .unwrap_or_default()
}

impl Courier for Demo {
    fn id(&self) -> &str {
        "fake"
    }
    fn label(&self) -> &str {
        "Demo courier (no account needed)"
    }
    fn has(&self, method: &str) -> bool {
        matches!(method, "createReturnPickup")
    }
    fn check_serviceability<'a>(&'a self, q: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let o = q.get("originPincode").and_then(Value::as_str).unwrap_or("");
            let d = q.get("destinationPincode").and_then(Value::as_str).unwrap_or("");
            let bucket = fnv1a(&format!("{o}->{d}")) % 100;
            if bucket < 3 {
                return Ok(json!({
                    "provider": "fake", "serviceable": false, "codAvailable": false, "prepaidAvailable": false,
                    "minTransitDays": null, "maxTransitDays": null,
                    "reason": "Demo courier: this PIN code is in the unserviceable sample.",
                }));
            }
            let (min, max) = band(d);
            let jitter = (bucket % 2) as i64;
            Ok(json!({
                "provider": "fake", "serviceable": true, "codAvailable": bucket >= 15, "prepaidAvailable": true,
                "minTransitDays": min + jitter, "maxTransitDays": max + jitter, "reason": null,
            }))
        })
    }
    fn create_shipment<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let n = input.get("orderNumber").and_then(Value::as_i64).unwrap_or(0);
            let stamp = base36(now_ms());
            let tail: String = stamp.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect::<String>().to_uppercase();
            let waybill = format!("DEMO{n:08}{tail}");
            let grams = input.get("weightGrams").and_then(Value::as_f64).unwrap_or(0.0);
            let kilos = ((grams / 1000.0).ceil() as i64).max(1);
            Ok(json!({ "waybill": waybill, "providerRef": waybill, "chargePaise": 4000 + 2000 * kilos }))
        })
    }
    fn track<'a>(&'a self, waybill: &'a str) -> Fut<'a, Value> {
        Box::pin(async move {
            // A fresh provider: nothing created, so hours = 0 and only the first stage shows.
            let at = now_ms();
            Ok(json!({
                "waybill": waybill,
                "status": "created",
                "events": [{ "at": iso(at), "status": "created", "description": "Demo courier: created" }],
            }))
        })
    }
    fn cancel<'a>(&'a self, _waybill: &'a str, _cref: Option<&'a Value>) -> Fut<'a, ()> {
        Box::pin(async { Ok(()) })
    }
    fn create_return_pickup<'a>(&'a self, input: &'a Value) -> Fut<'a, Value> {
        Box::pin(async move {
            let r: String = input.get("reference").and_then(Value::as_str).unwrap_or("").chars().filter(|c| c.is_ascii_alphanumeric()).collect();
            let waybill = format!("DEMORET{r}");
            Ok(json!({ "waybill": waybill, "providerRef": waybill }))
        })
    }
    fn verify_credentials(&self) -> Fut<'_, Value> {
        Box::pin(async {
            Ok(json!({ "ok": true, "message": "The demo courier needs no credentials. Estimates are generated locally and are NOT real courier data - switch to Delhivery before launch." }))
        })
    }
}
