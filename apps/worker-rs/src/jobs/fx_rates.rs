//! The daily exchange rates (`refreshExchangeRates`, packages/core/src/markets/rates.ts; queue
//! `{fx}-rates`, 21:30 India time and once at boot): the ECB's euro reference rates turned into
//! units per rupee, plus the dollar- and rupee-pegged currencies, kept in `exchange_rate` for the
//! file's day. A day already kept is left as it is (`on conflict do nothing`).
//!
//! `FX_ECB_URL` points it elsewhere (tests use a fake server). When the ECB cannot be reached the
//! `problem` text uses Bun fetch's words for a refused connection and a timeout (`fetch_words`);
//! other network failures keep reqwest's words (the outcome is only logged; nothing is stored).

use crate::db::Cached;
use super::Ctx;
use regex::Regex;
use serde_json::{json, Value as Json};
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;
use uuid::Uuid;

/// The ECB's latest euro reference rates (XML, about 30 currencies, INR among them).
pub const ECB_DAILY_URL: &str = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";

/// Currencies their central banks fix to the US dollar: units per dollar (`USD_PEGS`).
const USD_PEGS: [(&str, f64); 5] = [("AED", 3.6725), ("SAR", 3.75), ("QAR", 3.64), ("OMR", 0.3845), ("BHD", 0.376)];
/// Nepal's rupee is fixed to ours: 1.6 per rupee (`INR_PEGS`).
const INR_PEGS: [(&str, f64); 1] = [("NPR", 1.6)];

/// `parseEcbDaily`: the day and the units per euro; None when it is not that file.
pub fn parse_ecb_daily(xml: &str) -> Option<(String, HashMap<String, f64>)> {
    static DAY: OnceLock<Regex> = OnceLock::new();
    static RATE: OnceLock<Regex> = OnceLock::new();
    let day = DAY.get_or_init(|| Regex::new(r#"<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]"#).unwrap());
    let rate = RATE.get_or_init(|| Regex::new(r#"<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]"#).unwrap());
    let as_of = day.captures(xml)?.get(1)?.as_str().to_string();
    let mut per_euro = HashMap::new();
    for m in rate.captures_iter(xml) {
        // `Number("1.2.3")` is NaN and `Number("")` cannot match `[0-9.]+`; a failed parse is skipped.
        let r = js_number(&m[2]);
        if r > 0.0 {
            per_euro.insert(m[1].to_string(), r);
        }
    }
    (!per_euro.is_empty()).then_some((as_of, per_euro))
}

/// `Number(s)` for `[0-9.]+`: NaN unless it is one decimal number ("5." and ".5" are numbers,
/// "." is not).
fn js_number(s: &str) -> f64 {
    if s == "." {
        return f64::NAN;
    }
    s.parse::<f64>().unwrap_or(f64::NAN)
}

/// `rupeeRates`: units of each currency per rupee; empty when the file has no INR.
pub fn rupee_rates(per_euro: &HashMap<String, f64>) -> HashMap<String, f64> {
    let mut out = HashMap::new();
    let Some(&rupees_per_euro) = per_euro.get("INR") else { return out };
    out.insert("EUR".to_string(), 1.0 / rupees_per_euro);
    for (code, rate) in per_euro {
        if code != "INR" {
            out.insert(code.clone(), rate / rupees_per_euro);
        }
    }
    if let Some(&usd) = out.get("USD") {
        for (code, peg) in USD_PEGS {
            out.insert(code.to_string(), usd * peg);
        }
    }
    for (code, peg) in INR_PEGS {
        out.insert(code.to_string(), peg);
    }
    out
}

/// `Number.prototype.toFixed(8)` for a positive rate below 1e21: the nearest 8-decimal value,
/// and on an exact tie the larger one (Rust's `{:.8}` would round a tie to even). The tie is
/// found on the double's exact decimal digits and rounded up on the string.
pub fn to_fixed_8(x: f64) -> String {
    let exact = format!("{x:.1100}");
    let dot = exact.find('.').unwrap_or(exact.len());
    if exact.len() > dot + 9 && exact[dot + 9..].trim_end_matches('0') == "5" {
        let mut digits: Vec<u8> = exact[..dot + 9].bytes().filter(|c| *c != b'.').collect();
        let mut i = digits.len();
        loop {
            if i == 0 {
                digits.insert(0, b'1');
                break;
            }
            i -= 1;
            if digits[i] == b'9' {
                digits[i] = b'0';
            } else {
                digits[i] += 1;
                break;
            }
        }
        let s = String::from_utf8(digits).unwrap_or_default();
        let int_len = s.len() - 8;
        return format!("{}.{}", &s[..int_len], &s[int_len..]);
    }
    format!("{x:.8}")
}

/// The message Bun's `fetch` throws for the same failure: `AbortSignal.timeout` gives a
/// TimeoutError, a refused connection a TypeError with the errno in front.
fn fetch_words(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        return "The operation timed out.".into();
    }
    if e.is_connect() {
        let mut src: Option<&(dyn std::error::Error + 'static)> = std::error::Error::source(e);
        while let Some(s) = src {
            if let Some(io) = s.downcast_ref::<std::io::Error>() {
                if io.kind() == std::io::ErrorKind::ConnectionRefused {
                    return "ECONNREFUSED: Unable to connect. Is the computer able to access the url?".into();
                }
            }
            src = s.source();
        }
    }
    e.to_string()
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let url = std::env::var("FX_ECB_URL").ok().filter(|u| !u.is_empty()).unwrap_or_else(|| ECB_DAILY_URL.into());
    let res = match ctx.http.get(&url).timeout(Duration::from_secs(15)).send().await {
        Ok(r) => r,
        Err(e) => return Ok(json!({ "problem": format!("ECB unreachable: {}", fetch_words(&e)) })),
    };
    let status = res.status();
    if !status.is_success() {
        return Ok(json!({ "problem": format!("ECB answered {}", status.as_u16()) }));
    }
    let xml = match res.text().await {
        Ok(t) => t,
        Err(e) => return Ok(json!({ "problem": format!("ECB unreachable: {}", fetch_words(&e)) })),
    };
    let Some((as_of, per_euro)) = parse_ecb_daily(&xml) else {
        return Ok(json!({ "problem": "ECB file had no rates" }));
    };
    let rates = rupee_rates(&per_euro);
    if rates.is_empty() {
        return Ok(json!({ "problem": "ECB file had no INR rate" }));
    }
    let day = chrono::NaiveDate::parse_from_str(&as_of, "%Y-%m-%d")?;
    // exchange_rate is platform-wide (no store column, no row-level security): no store transaction.
    // rust-api-ok: platform-wide table, one statement
    let client = ctx.pool.get().await?;
    // One insert, like drizzle's multi-row `values(...)`: all or nothing, rows in rate order.
    let ids: Vec<Uuid> = rates.iter().map(|_| Uuid::now_v7()).collect();
    let quotes: Vec<String> = rates.iter().map(|(q, _)| q.clone()).collect();
    let values: Vec<String> = rates.iter().map(|(_, r)| to_fixed_8(*r)).collect();
    client
        .exec(
            "insert into exchange_rate (id, base, quote, rate, as_of, source) \
             select u.id, 'INR', u.quote, u.rate::numeric, $4, 'ecb' from unnest($1::uuid[], $2::text[], $3::text[]) as u(id, quote, rate) \
             on conflict do nothing",
            &[&ids, &quotes, &values, &day],
        )
        .await?;
    Ok(json!({ "asOf": as_of, "currencies": rates.len() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn to_fixed_matches_js() {
        assert_eq!(to_fixed_8(1.6), "1.60000000");
        assert_eq!(to_fixed_8(0.011_234_567_89), "0.01123457");
        // 1/512 = 0.001953125 exactly: JS picks the larger, 0.00195313 (Rust's {:.8} gives ...12).
        assert_eq!(to_fixed_8(1.0 / 512.0), "0.00195313");
        assert_eq!(to_fixed_8(0.999_999_995_000_000_1), "1.00000000");
    }

    #[test]
    fn parses_and_converts() {
        let xml = "<Cube time='2026-12-24'><Cube currency='USD' rate='1.04'/><Cube currency='INR' rate='89.5'/><Cube currency='XXX' rate='1.2.3'/></Cube>";
        let (day, per) = parse_ecb_daily(xml).unwrap();
        assert_eq!(day, "2026-12-24");
        assert_eq!(per.len(), 2);
        let r = rupee_rates(&per);
        assert_eq!(r.len(), 2 + 1 + 5 + 1 - 1); // EUR, USD, 5 dollar pegs, NPR (INR itself left out)
        assert!(rupee_rates(&HashMap::from([("USD".to_string(), 1.0)])).is_empty());
    }
}
