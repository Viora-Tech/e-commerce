//! `computeDeliveryEstimate` (@commerce/shipping delivery-date.ts): dispatch day from the cutoff
//! in the store's time zone, then transit counted on delivery days; holidays (dated and
//! yearly `MM-DD`) apply to both. `Err` where TS throws (no working day, bad cutoff, unknown
//! time zone, a calendar with no day within 400 days).
use super::Policy;
use chrono::{Datelike, TimeZone, Timelike};
use std::collections::HashSet;

const SCAN: usize = 400;

/// Day number (days since 1970-01-01) of a real `YYYY-MM-DD`, like `tryDayNumber`.
pub fn day_number(civil: &str) -> Option<i64> {
    let b = civil.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    if !civil.chars().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return None;
    }
    let y: i32 = civil[0..4].parse().ok()?;
    let m: u32 = civil[5..7].parse().ok()?;
    let d: u32 = civil[8..10].parse().ok()?;
    // Date.UTC maps years 0..99 to 1900..1999, so the round trip fails for them.
    if y < 100 {
        return None;
    }
    let date = chrono::NaiveDate::from_ymd_opt(y, m, d)?;
    Some(date.signed_duration_since(chrono::NaiveDate::from_ymd_opt(1970, 1, 1).unwrap()).num_days())
}

fn from_day(n: i64) -> String {
    let d = chrono::NaiveDate::from_ymd_opt(1970, 1, 1).unwrap() + chrono::Duration::days(n);
    format!("{:04}-{:02}-{:02}", d.year(), d.month(), d.day())
}

fn weekday(n: i64) -> i64 {
    (((n + 3) % 7) + 7) % 7 + 1
}

struct Cal {
    working: HashSet<i64>,
    delivery: HashSet<i64>,
    holidays: HashSet<i64>,
    recurring: HashSet<String>,
}

fn days_set(v: &[f64]) -> HashSet<i64> {
    v.iter().filter(|d| d.fract() == 0.0 && **d >= 1.0 && **d <= 7.0).map(|d| *d as i64).collect()
}

fn calendar(p: &Policy) -> Result<Cal, ()> {
    let working = days_set(&p.working_days);
    if working.is_empty() {
        return Err(());
    }
    let holidays = p.holidays.iter().filter_map(|h| day_number(h)).collect();
    let recurring = p
        .holidays
        .iter()
        .filter(|h| h.len() == 5 && h.as_bytes()[2] == b'-' && h.chars().enumerate().all(|(i, c)| i == 2 || c.is_ascii_digit()))
        .cloned()
        .collect();
    let mut delivery = days_set(p.delivery_days.as_deref().unwrap_or(&[]));
    if delivery.is_empty() {
        delivery = working.clone();
    }
    Ok(Cal { working, delivery, holidays, recurring })
}

impl Cal {
    fn open(&self, n: i64, week: &HashSet<i64>) -> bool {
        week.contains(&weekday(n)) && !self.holidays.contains(&n) && !self.recurring.contains(&from_day(n)[5..])
    }
    fn next(&self, n: i64, delivery: bool) -> Result<i64, ()> {
        let week = if delivery { &self.delivery } else { &self.working };
        let mut c = n;
        for _ in 0..SCAN {
            c += 1;
            if self.open(c, week) {
                return Ok(c);
            }
        }
        Err(())
    }
}

/// `parseCutoff`.
fn cutoff_minutes(c: &str) -> Result<i64, ()> {
    let t = super::routes::js_trim(c);
    let (h, m) = t.split_once(':').ok_or(())?;
    if h.is_empty() || h.len() > 2 || m.len() != 2 || !h.bytes().all(|b| b.is_ascii_digit()) || !m.bytes().all(|b| b.is_ascii_digit()) {
        return Err(());
    }
    let (h, m): (i64, i64) = (h.parse().map_err(|_| ())?, m.parse().map_err(|_| ())?);
    if h > 23 || m > 59 {
        return Err(());
    }
    Ok(h * 60 + m)
}

/// The civil day number and minutes since midnight at `now_ms` in `tz` (`zonedNow`).
fn zoned(now_ms: i64, tz: &str) -> Result<(i64, i64), ()> {
    let zone: chrono_tz::Tz = tz.parse().ok().or_else(|| chrono_tz::TZ_VARIANTS.iter().copied().find(|z| z.name().eq_ignore_ascii_case(tz))).ok_or(())?;
    let t = zone.timestamp_millis_opt(now_ms).single().ok_or(())?;
    let date = t.date_naive();
    let n = date.signed_duration_since(chrono::NaiveDate::from_ymd_opt(1970, 1, 1).unwrap()).num_days();
    Ok((n, t.hour() as i64 * 60 + t.minute() as i64))
}

/// `[earliest, latest]` dates.
pub fn estimate(now_ms: i64, min: f64, max: f64, p: &Policy) -> Result<(String, String), ()> {
    estimate_full(now_ms, min, max, p).map(|(_, _, earliest, latest)| (earliest, latest))
}

/// The whole `computeDeliveryEstimate` answer (the product page's PIN code check):
/// `(dispatchDate, dispatchesToday, earliestDate, latestDate)`.
pub fn estimate_full(now_ms: i64, min: f64, max: f64, p: &Policy) -> Result<(String, bool, String, String), ()> {
    let cal = calendar(p)?;
    let cut = cutoff_minutes(&p.cutoff)?;
    let (today, minutes) = zoned(now_ms, &p.time_zone)?;
    let mut lo = min.ceil().max(1.0);
    let mut hi = max.ceil().max(1.0);
    if lo > hi {
        std::mem::swap(&mut lo, &mut hi);
    }
    let today_ok = cal.open(today, &cal.working) && minutes < cut;
    let dispatch = if today_ok { today } else { cal.next(today, false)? };
    let add = |days: f64| -> Result<i64, ()> {
        let mut c = dispatch;
        let mut i = 0.0;
        while i < days {
            c = cal.next(c, true)?;
            i += 1.0;
        }
        Ok(c)
    };
    Ok((from_day(dispatch), today_ok, from_day(add(lo)?), from_day(add(hi)?)))
}
