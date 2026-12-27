//! `parsePaymentSettings` (core payments/settings.ts and the schemas it uses: adjustments,
//! capture, methods, routing, manual rows, bank transfer abroad, payment rules) and
//! `manualCancelHoursOf`. A stored blob that fails the schema reads as the defaults, like TS.
//!
//! A copy of `apps/api-rs/src/procs/payment_settings.rs` (schema part) and its `zodish.rs`;
//! move both into `crates/commerce-rules` when api-rs is free to change. Keep in step with TS.
pub mod zodish;
use zodish::{J, Z};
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

/// `parsePaymentSettings(raw)` as JSON: the parsed blob with zod's defaults filled in, or
/// `defaultPaymentSettings` when it fails the schema (or is missing).
pub fn parse_or_default(raw: Option<&Value>) -> Value {
    match parsed(raw) {
        Some(s) => s.to_value(),
        None => serde_json::json!({
            "enabled": ["cod"],
            "providers": {},
            "adjustments": {},
            "expireUnpaidAfterMinutes": 30,
            "manualCancelAfterHours": 0,
            "duplicateCheckoutHours": 24,
            "unpaidCheckoutsPerHour": 5,
        }),
    }
}

/// `manualCancelHoursOf(parsePaymentSettings(raw))`: hours before an unpaid UPI / bank transfer
/// order is cancelled; 0 when off. Defaults (blob missing or failing the schema): off.
pub fn manual_cancel_hours(raw: Option<&Value>) -> f64 {
    let Some(s) = parsed(raw) else { return 0.0 };
    let auto = s.get("manualAutoCancel").and_then(J::as_str);
    let after = s.get("manualCancelAfterHours").and_then(J::as_f64).unwrap_or(0.0);
    if auto == Some("off") || (auto != Some("on") && after <= 0.0) {
        return 0.0;
    }
    let hours = if after > 0.0 { after } else { 6.0 };
    hours.clamp(1.0, 72.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn manual_cancel_hours_like_ts() {
        assert_eq!(manual_cancel_hours(None), 0.0);
        assert_eq!(manual_cancel_hours(Some(&json!({}))), 0.0);
        assert_eq!(manual_cancel_hours(Some(&json!({"manualAutoCancel": "on"}))), 6.0);
        assert_eq!(manual_cancel_hours(Some(&json!({"manualCancelAfterHours": 100}))), 72.0);
        assert_eq!(manual_cancel_hours(Some(&json!({"manualAutoCancel": "off", "manualCancelAfterHours": 5}))), 0.0);
        // A blob failing the schema is the defaults: off.
        assert_eq!(manual_cancel_hours(Some(&json!({"manualCancelAfterHours": 5, "methods": [{"id": "bad", "on": true}]}))), 0.0);
        assert_eq!(manual_cancel_hours(Some(&json!({"manualCancelAfterHours": 5}))), 5.0);
    }
}
