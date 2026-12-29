//! `parsePaymentSettings` (core payments/settings.ts and the schemas it uses: adjustments,
//! capture, methods, routing, manual rows, bank transfer abroad, payment rules) and
//! `checkoutTestMode` (payments/modes.ts). A stored blob that fails the schema reads as the
//! defaults, like TS. Keep in step with those files.
use super::zodish::{J, Z};
use regex::Regex;
use serde_json::Value;
use std::sync::OnceLock;

const MAXN: usize = usize::MAX;
const MAX_INT: f64 = 9_007_199_254_740_991.0;

fn pincode(s: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^[1-9]\d{5}$").expect("re")).is_match(s)
}
/// zod v4 `z.string().uuid()`.
fn uuid_ok(s: &str) -> bool {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$").expect("re")
    })
    .is_match(s)
}
fn currency(s: &str) -> bool {
    s.len() == 3 && s.bytes().all(|b| b.is_ascii_uppercase())
}
fn str_test(min: usize, max: usize, t: fn(&str) -> bool) -> Z {
    Z::Str { trim: false, upper: false, min, max, test: Some(t) }
}
fn text(min: usize, max: usize) -> Z {
    Z::trimmed(min, max)
}
fn rec_str() -> Z {
    Z::Rec(Box::new(Z::str(0, MAXN)), Box::new(Z::str(0, MAXN)))
}
fn unique_currencies(a: &J) -> bool {
    let J::Arr(xs) = a else { return true };
    let mut seen: Vec<&str> = vec![];
    for x in xs {
        let c = x.get("currency").and_then(J::as_str).unwrap_or("");
        if seen.contains(&c) {
            return false;
        }
        seen.push(c);
    }
    true
}

fn schema() -> Z {
    let manual_row = || Z::obj(vec![("on", Z::Bool), ("note", Z::str(0, 500).opt())]).opt();
    let account = Z::obj(vec![
        ("currency", Z::Str { trim: true, upper: true, min: 0, max: MAXN, test: Some(currency) }),
        ("bankName", text(1, 120)),
        ("accountHolder", text(1, 120)),
        ("accountNumber", text(1, 64)),
        ("routingCode", text(0, 64).opt()),
        ("swift", text(0, 16).opt()),
        ("instructions", text(0, 500).opt()),
    ]);
    let rule = Z::Obj(
        vec![
            ("id", Z::str(1, 40)),
            ("name", text(0, 80).def(|| J::Str(String::new()))),
            ("enabled", Z::Bool.def(|| J::Bool(true))),
            ("methods", Z::arr(Z::str(1, 40), 1, 12)),
            ("match", Z::Enum(&["any", "all"]).def(|| J::Str("any".into()))),
            ("totalAbovePaise", Z::int(0.0, MAX_INT).nullable().def(|| J::Null)),
            ("totalBelowPaise", Z::int(0.0, MAX_INT).nullable().def(|| J::Null)),
            ("pincodes", Z::arr(str_test(0, MAXN, pincode), 0, 5000).def(|| J::Arr(vec![]))),
            ("productIds", Z::arr(str_test(0, MAXN, uuid_ok), 0, 200).def(|| J::Arr(vec![]))),
        ],
        None,
    );
    Z::obj(vec![
        ("enabled", Z::arr(Z::str(1, MAXN), 0, MAXN).def(|| J::Arr(vec![J::Str("cod".into())]))),
        ("providers", Z::Rec(Box::new(Z::str(0, MAXN)), Box::new(rec_str())).def(J::obj)),
        ("inactive", Z::Rec(Box::new(Z::str(0, MAXN)), Box::new(Z::arr(Z::str(0, MAXN), 0, MAXN))).opt()),
        (
            "adjustments",
            Z::Rec(
                Box::new(Z::str(0, MAXN)),
                Box::new(Z::obj(vec![
                    ("type", Z::Enum(&["fixed", "percent"])),
                    ("value", Z::int(-10_000_000.0, 10_000_000.0)),
                    ("label", Z::str(0, 60).opt()),
                ])),
            )
            .def(J::obj),
        ),
        ("expireUnpaidAfterMinutes", Z::int(0.0, 10_080.0).def(|| J::Num(30.0))),
        ("manualAutoCancel", Z::Enum(&["on", "off"]).opt()),
        ("manualCancelAfterHours", Z::int(0.0, 720.0).def(|| J::Num(0.0))),
        ("duplicateCheckoutHours", Z::int(0.0, 168.0).def(|| J::Num(24.0))),
        ("unpaidAsDrafts", Z::Enum(&["on", "off"]).opt()),
        ("unpaidCheckoutsPerHour", Z::int(0.0, 50.0).def(|| J::Num(5.0))),
        (
            "methods",
            Z::arr(
                Z::obj(vec![("id", Z::Enum(&["upi", "card", "netbanking", "wallet", "emi", "cod"])), ("on", Z::Bool)]),
                0,
                12,
            )
            .opt(),
        ),
        (
            "routing",
            Z::obj(vec![
                ("order", Z::arr(Z::str(1, 40), 0, 8).def(|| J::Arr(vec![]))),
                ("methods", Z::Rec(Box::new(Z::str(0, MAXN)), Box::new(Z::str(1, 40))).def(J::obj)),
            ])
            .opt(),
        ),
        ("manualRows", Z::obj(vec![("upi", manual_row()), ("bank", manual_row())]).opt()),
        ("intlBank", Z::obj(vec![("on", Z::Bool), ("accounts", Z::arr(account, 0, 12))]).opt()),
        ("methodRules", Z::arr(rule, 0, 20).opt()),
        ("capture", Z::Rec(Box::new(Z::str(0, MAXN)), Box::new(Z::Enum(&["automatic", "manual"]))).opt()),
        ("setupSkippedAt", Z::str(0, 40).opt()),
    ])
}

/// The parsed settings, or None when the stored blob fails the schema (TS then uses the defaults).
fn parsed(raw: Option<&Value>) -> Option<J> {
    let input = raw.map(J::from_value)?;
    let out = schema().parse(Some(&input)).ok().flatten()?;
    // `intlBank.accounts`: one account per currency (the refine zodish cannot hold).
    if let Some(accounts) = out.get("intlBank").and_then(|b| b.get("accounts")) {
        if !unique_currencies(accounts) {
            return None;
        }
    }
    Some(out)
}

/// `PaymentSettingsSchema.parse(input)` for a save (`store.updatePayments`): None where Zod refuses it.
pub fn parse_input(raw: &Value) -> Option<J> {
    parsed(Some(raw))
}

/// `parsePaymentSettings`: the parsed settings, or `defaultPaymentSettings` when the stored blob
/// fails the schema (or is missing).
pub fn parse_payment_settings(raw: Option<&Value>) -> J {
    parsed(raw).unwrap_or_else(|| {
        J::Obj(vec![
            ("enabled".into(), J::Arr(vec![J::Str("cod".into())])),
            ("providers".into(), J::obj()),
            ("adjustments".into(), J::obj()),
            ("expireUnpaidAfterMinutes".into(), J::Num(30.0)),
            ("manualCancelAfterHours".into(), J::Num(0.0)),
            ("duplicateCheckoutHours".into(), J::Num(24.0)),
            ("unpaidCheckoutsPerHour".into(), J::Num(5.0)),
        ])
    })
}

/// settings-home `paymentsChosen`: a gateway switched on with something saved for it, or COD /
/// manual on with settings (the "skip for now" stamp aside) that differ from the defaults.
pub fn payments_chosen(raw: Option<&Value>) -> bool {
    let Some(raw) = raw.filter(|v| !v.is_null()) else { return false };
    let s = parse_payment_settings(Some(raw));
    let on = strings(s.get("enabled"));
    let filled = |j: &J| j.as_str().is_some_and(|v| !v.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}').is_empty());
    let gateway = on.iter().any(|id| {
        ["razorpay", "cashfree"].contains(&id.as_str())
            && match s.get("providers").and_then(|p| p.get(id)) {
                Some(J::Obj(cfg)) => cfg.iter().any(|(_, v)| filled(v)),
                _ => false,
            }
    });
    if gateway {
        return true;
    }
    let offline = on.iter().any(|id| id == "cod" || id == "manual");
    let without_skip = |j: J| match j {
        J::Obj(o) => J::Obj(o.into_iter().filter(|(k, _)| k != "setupSkippedAt").collect()),
        x => x,
    };
    offline && without_skip(s) != without_skip(parse_payment_settings(None))
}

fn strings(j: Option<&J>) -> Vec<String> {
    match j {
        Some(J::Arr(a)) => a.iter().filter_map(|x| x.as_str().map(String::from)).collect(),
        _ => vec![],
    }
}

/// `parsePaymentSettings(raw).enabled` (`['cod']` for a blob that fails or is missing).
pub fn enabled(raw: Option<&Value>) -> Vec<String> {
    match parsed(raw) {
        Some(s) => strings(s.get("enabled")),
        None => vec!["cod".into()],
    }
}

const MODE_GATEWAY_IDS: [&str; 5] = ["razorpay", "cashfree", "decentro", "snapmint", "velocity"];

/// `keySetMode` for the set in use (`hasValues` already true).
fn key_set_mode(cfg: &[(String, J)]) -> Option<&'static str> {
    let get = |k: &str| cfg.iter().find(|(x, _)| x == k).and_then(|(_, v)| v.as_str());
    let key_id = get("keyId").unwrap_or("");
    if key_id.starts_with("rzp_test_") {
        return Some("test");
    }
    if key_id.starts_with("rzp_live_") {
        return Some("live");
    }
    if let Some(m) = get("mode") {
        if !m.is_empty() {
            return Some(if m == "live" { "live" } else { "test" });
        }
    }
    match get("oauthMode") {
        Some("test") => return Some("test"),
        Some("live") => return Some("live"),
        _ => {}
    }
    if get("appId").is_some_and(|x| !x.is_empty()) || get("clientId").is_some_and(|x| !x.is_empty()) {
        return Some("test");
    }
    None
}

/// `checkoutTestMode(parsePaymentSettings(raw))`.
pub fn test_mode(raw: Option<&Value>) -> bool {
    let Some(s) = parsed(raw) else { return false };
    let enabled = strings(s.get("enabled"));
    let inactive = |id: &str| matches!(s.get("inactive"), Some(J::Obj(e)) if e.iter().any(|(k, _)| k == id));
    MODE_GATEWAY_IDS.iter().any(|id| {
        if !enabled.iter().any(|e| e == id) || inactive(id) {
            return false;
        }
        let Some(J::Obj(cfg)) = s.get("providers").and_then(|p| p.get(id)) else { return false };
        let has_values = cfg.iter().any(|(_, v)| v.as_str().is_some_and(|x| !x.is_empty()));
        has_values && key_set_mode(cfg).unwrap_or("live") == "test"
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_mode_like_ts() {
        let v = |s: &str| serde_json::from_str::<Value>(s).unwrap();
        assert!(!test_mode(None));
        assert!(test_mode(Some(&v(r#"{"enabled":["razorpay"],"providers":{"razorpay":{"keyId":"rzp_test_1"}}}"#))));
        assert!(!test_mode(Some(&v(r#"{"enabled":["razorpay"],"providers":{"razorpay":{"keyId":"rzp_live_1"}}}"#))));
        assert!(!test_mode(Some(&v(r#"{"enabled":["razorpay"],"inactive":{"razorpay":["razorpay"]},"providers":{"razorpay":{"keyId":"rzp_test_1"}}}"#))));
        assert!(test_mode(Some(&v(r#"{"enabled":["cashfree"],"providers":{"cashfree":{"mode":"sandbox"}}}"#))));
        // A blob that fails the schema reads as the defaults.
        assert!(!test_mode(Some(&v(r#"{"enabled":["razorpay"],"expireUnpaidAfterMinutes":-1,"providers":{"razorpay":{"keyId":"rzp_test_1"}}}"#))));
        assert_eq!(enabled(Some(&v(r#"{"enabled":[""]}"#))), vec!["cod".to_string()]);
        assert_eq!(enabled(Some(&v(r#"{}"#))), vec!["cod".to_string()]);
    }
}
