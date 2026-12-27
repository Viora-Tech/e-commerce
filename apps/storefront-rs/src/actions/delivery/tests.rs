//! Parity with the TS engine on the case file `gen_delivery.ts` writes (`DELIVERY_CASES`, else
//! tools/actions_parity/delivery-cases.json; skipped when it is not there).
use super::parcels::{resolve_parcels, shown_prices, ParcelIn};
use super::*;

fn ms_of(iso: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(iso).map(|d| d.timestamp_millis()).unwrap_or(0)
}

/// Run one case's input (the generator's JSON) through the Rust engine.
pub fn run_case(c: &Value) -> (Value, Value) {
    let b = &c["base"];
    let base = Base {
        config: serde_json::from_value(b["config"].clone()).expect("config"),
        zone: serde_json::from_value(b["zone"].clone()).expect("zone"),
        policy: serde_json::from_value(b["policy"].clone()).expect("policy"),
        now_ms: ms_of(b["now"].as_str().unwrap_or("")),
        insure: b.get("insure").and_then(Value::as_bool),
        decline_insurance: b.get("declineInsurance").and_then(Value::as_bool),
    };
    let parcels: Vec<ParcelIn> = c["parcels"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| ParcelIn { cart: serde_json::from_value(p["cart"].clone()).expect("cart"), answers: serde_json::from_value(p["answers"].clone()).expect("answers") })
        .collect();
    let r = resolve_parcels(&base, &parcels, c["orderValuePaise"].as_f64().unwrap());
    let shown: serde_json::Map<String, Value> = shown_prices(&r).into_iter().map(|(k, v)| (k, Value::from(v))).collect();
    (js_json(&r), js_json(&shown))
}

/// The first path where two JSON values differ (numbers by value).
pub fn diff(a: &Value, b: &Value, path: &str) -> Option<String> {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => (x.as_f64() != y.as_f64()).then(|| format!("{path}: {a} vs {b}")),
        (Value::Object(x), Value::Object(y)) => {
            for k in x.keys().chain(y.keys()) {
                match (x.get(k), y.get(k)) {
                    (Some(p), Some(q)) => {
                        if let Some(d) = diff(p, q, &format!("{path}.{k}")) {
                            return Some(d);
                        }
                    }
                    (p, q) => return Some(format!("{path}.{k}: {:?} vs {:?}", p.map(|v| v.to_string()), q.map(|v| v.to_string()))),
                }
            }
            None
        }
        (Value::Array(x), Value::Array(y)) => {
            if x.len() != y.len() {
                return Some(format!("{path}: length {} vs {}", x.len(), y.len()));
            }
            x.iter().zip(y).enumerate().find_map(|(i, (p, q))| diff(p, q, &format!("{path}[{i}]")))
        }
        _ => (a != b).then(|| format!("{path}: {a} vs {b}")),
    }
}

#[test]
fn delivery_engine_matches_ts_cases() {
    let path = std::env::var("DELIVERY_CASES").unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/tools/actions_parity/delivery-cases.json").into());
    let Ok(text) = std::fs::read_to_string(&path) else {
        eprintln!("no delivery cases at {path}; skipped");
        return;
    };
    let cases: Vec<Value> = serde_json::from_str(&text).unwrap();
    let (mut bad, mut checked, mut shown_keys) = (Vec::new(), 0usize, 0usize);
    for (i, c) in cases.iter().enumerate() {
        let (r, s) = run_case(c);
        checked += 1;
        shown_keys += s.as_object().map_or(0, |o| o.len());
        if let Some(d) = diff(&r, &c["result"], "result").or_else(|| diff(&s, &c["shown"], "shown")) {
            bad.push(format!("case {i}: {d}"));
        }
    }
    eprintln!("delivery cases: {checked} checked, {shown_keys} shown prices, {} mismatches", bad.len());
    for b in bad.iter().take(15) {
        eprintln!("  {b}");
    }
    assert!(bad.is_empty(), "{} of {checked} delivery cases differ", bad.len());
}
