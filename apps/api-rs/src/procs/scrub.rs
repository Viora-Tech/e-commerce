//! `scrubAudit` (packages/observability/src/scrub-audit.ts) for JSON values: what an activity
//! row may keep of a procedure's input.
use regex::Regex;
use serde_json::{Map, Value};
use std::sync::OnceLock;

const REDACTED: &str = "[redacted]";
const MAX_STRING: usize = 500;
const MAX_ITEMS: usize = 50;
const MAX_DEPTH: usize = 6;

const SENSITIVE_KEYS: &[&str] = &[
    "email", "emailaddress", "phone", "phonenumber", "mobile", "address", "address1", "address2",
    "billingaddress", "shippingaddress", "ipaddress", "otp", "cookie", "cookies", "setcookie",
    "authorization",
];

fn re(cell: &'static OnceLock<Regex>, src: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(src).expect("scrub regex"))
}

fn normalise(key: &str) -> String {
    key.to_lowercase().replace(['-', '_'], "")
}

fn sensitive_key(key: &str) -> bool {
    if key.is_empty() {
        return false;
    }
    static PART: OnceLock<Regex> = OnceLock::new();
    static AUDIT: OnceLock<Regex> = OnceLock::new();
    let k = normalise(key);
    SENSITIVE_KEYS.contains(&k.as_str())
        || re(&PART, "secret|token|passw|apikey|privatekey|authorization|cookie").is_match(&k)
        || re(
            &AUDIT,
            "^(keyid|cvv|cvc|upi|upiid|vpa|pan|aadhaar|ifsc|bankaccount|accountnumber)$|credential|signature",
        )
        .is_match(&k)
}

fn scrub_string(s: &str) -> String {
    static SECRET: OnceLock<Regex> = OnceLock::new();
    static EMAIL: OnceLock<Regex> = OnceLock::new();
    static UPI: OnceLock<Regex> = OnceLock::new();
    let t = re(
        &SECRET,
        r"\b(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|(?:rzp|sk|pk|rk|whsec|ghp|gho|ghs|xox[a-z])_[A-Za-z0-9_]{8,}|[A-Za-z0-9_]{40,})",
    )
    .replace_all(s, REDACTED);
    let t = re(&EMAIL, r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}").replace_all(&t, REDACTED);
    let t = re(&UPI, r"[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}\b").replace_all(&t, REDACTED);
    // JS length / slice count UTF-16 units.
    let units: Vec<u16> = t.encode_utf16().collect();
    if units.len() > MAX_STRING {
        let mut cut = String::from_utf16_lossy(&units[..MAX_STRING - 1]);
        cut.push('…');
        cut
    } else {
        t.into_owned()
    }
}

fn scrub_value(v: &Value, key: &str, depth: usize) -> Value {
    if sensitive_key(key) {
        return match v {
            Value::Null => Value::Null,
            Value::String(s) if s.is_empty() => v.clone(),
            _ => Value::String(REDACTED.into()),
        };
    }
    match v {
        Value::String(s) => Value::String(scrub_string(s)),
        Value::Array(_) | Value::Object(_) if depth >= MAX_DEPTH => Value::String("…".into()),
        Value::Array(a) => {
            let mut items: Vec<Value> =
                a.iter().take(MAX_ITEMS).map(|x| scrub_value(x, "", depth + 1)).collect();
            if a.len() > MAX_ITEMS {
                items.push(Value::String(format!("… {} more", a.len() - MAX_ITEMS)));
            }
            Value::Array(items)
        }
        Value::Object(o) => {
            let mut out = Map::new();
            for (k, x) in o {
                out.insert(k.clone(), scrub_value(x, k, depth + 1));
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

pub fn scrub_audit(v: &Value) -> Value {
    scrub_value(v, "", 0)
}

/// `scrubAudit(label)` for a string label.
pub fn scrub_label(s: &str) -> String {
    scrub_string(s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn scrubs_like_ts() {
        let v = json!({ "orderId": "x", "body": "mail a@b.com now", "phone": "98", "accessToken": "" });
        assert_eq!(
            scrub_audit(&v),
            json!({ "orderId": "x", "body": "mail [redacted] now", "phone": "[redacted]", "accessToken": "" })
        );
    }
}
