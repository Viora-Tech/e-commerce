//! The sample messages (`sampleTemplateDataByTemplate`, packages/notifications/src/samples.ts),
//! written by `tools/gen_mail_cases.ts`, and `sampleTemplateDataFor`'s dates a few days ahead.
use chrono::{DateTime, Datelike, Utc};
use serde_json::{Map, Value};
use std::sync::OnceLock;

fn all() -> &'static Map<String, Value> {
    static S: OnceLock<Map<String, Value>> = OnceLock::new();
    S.get_or_init(|| serde_json::from_str(include_str!("samples.json")).unwrap_or_default())
}

/// `sampleTemplateDataByTemplate[id]`.
pub fn by_template(id: &str) -> Option<Value> {
    all().get(id).cloned()
}

const SHORT: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
const LONG: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_MS: i64 = 86_400_000;
const IST_MS: i64 = 19_800_000;

/// `formatInZone(now + days, { day: 'numeric', month, year: 'numeric' }, { locale: 'en-GB' })` in
/// Asia/Kolkata (as `email_preview::date_label`).
pub fn date_label(now_ms: i64, days: i64, long: bool) -> String {
    let at = DateTime::<Utc>::from_timestamp_millis(now_ms + days * DAY_MS + IST_MS).unwrap_or_default();
    let d = at.date_naive();
    let m = d.month0() as usize;
    format!("{} {} {}", d.day(), if long { LONG[m] } else { SHORT[m] }, d.year())
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(_) => true,
    }
}

/// `sampleTemplateDataFor(id, now)`.
pub fn dated(id: &str, now_ms: i64) -> Option<Value> {
    let mut s = by_template(id)?;
    let o = s.as_object_mut()?;
    let set_in = |o: &mut Map<String, Value>, outer: &str, inner: &str, days: i64, long: bool, need_inner: bool| {
        let ok = match o.get(outer) {
            Some(v) if need_inner => truthy(v.get(inner)),
            v => truthy(v),
        };
        if !ok {
            return;
        }
        if need_inner {
            if let Some(Value::Object(m)) = o.get_mut(outer) {
                m.insert(inner.into(), Value::String(date_label(now_ms, days, long)));
            }
        } else {
            o.insert(outer.into(), Value::String(date_label(now_ms, days, long)));
        }
    };
    // `balance` is spread whole when present, its pay-by date replaced.
    if truthy(o.get("balance")) {
        if let Some(Value::Object(m)) = o.get_mut("balance") {
            m.insert("payByLabel".into(), Value::String(date_label(now_ms, 7, false)));
        }
    }
    set_in(o, "deadlineLabel", "", 2, false, false);
    set_in(o, "giftCard", "expiresLabel", 365, false, true);
    set_in(o, "review", "rewardUntil", 30, true, true);
    set_in(o, "planBill", "dueLabel", 5, false, true);
    set_in(o, "purchaseOrder", "expectedLabel", 14, false, true);
    Some(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dated_samples_and_default_designs_match_ts() {
        let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/mail/cases/_samples.json")).unwrap();
        let file: Value = serde_json::from_str(&raw).unwrap();
        let at = file["at"].as_i64().unwrap();
        for (id, want) in file["dated"].as_object().unwrap() {
            assert_eq!(dated(id, at).as_ref(), Some(want), "dated sample {id}");
        }
        let defaults = file["defaults"].as_object().unwrap();
        for (id, _) in super::super::TEMPLATES {
            let got = super::super::designable(id).then(|| super::super::design::default_design(id, &dated(id, at).unwrap()));
            assert_eq!(got.as_ref(), defaults.get(*id), "default design {id}");
        }
    }
}
