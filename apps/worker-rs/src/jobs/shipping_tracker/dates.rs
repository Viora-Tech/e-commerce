//! The date readers the courier adapters share: `courierTimeToIso` (packages/shipping/src/
//! courier-time.ts) and `calendarDayOf` (packages/dates), with JS `toISOString` output.

use chrono::{DateTime, Duration, NaiveDate, Utc};

pub use crate::jobs::prune::js_now;

/// The demo courier's clock: `WRS_NOW` (an ISO instant, parity runs only) or now.
pub fn demo_now() -> DateTime<Utc> {
    std::env::var("WRS_NOW")
        .ok()
        .and_then(|v| DateTime::parse_from_rfc3339(&v).ok())
        .map(|t| t.with_timezone(&Utc))
        .unwrap_or_else(js_now)
}

/// `Date.UTC(y, month0, d, h, mi)` with JS rollover (day 32, hour -5 and the like carry over).
pub fn js_date_utc(y: i64, month0: i64, d: i64, h: i64, mi: i64, s: i64) -> Option<DateTime<Utc>> {
    let months = y * 12 + month0;
    let (yy, mm) = (months.div_euclid(12), months.rem_euclid(12));
    let first = NaiveDate::from_ymd_opt(i32::try_from(yy).ok()?, u32::try_from(mm + 1).ok()?, 1)?;
    let t = first.and_hms_opt(0, 0, 0)?.and_utc();
    Some(t + Duration::days(d - 1) + Duration::hours(h) + Duration::minutes(mi) + Duration::seconds(s))
}

/// `new Date(raw)` / `Date.parse(raw)` for the shapes couriers send: ISO with or without a
/// zone (no zone: the worker's zone, UTC) and a bare `YYYY-MM-DD` (UTC midnight). Other shapes
/// JS may still read come back None.
pub fn js_date_parse(raw: &str) -> Option<DateTime<Utc>> {
    let s = raw.trim();
    if let Some(t) = parse_zoned(s) {
        return Some(t);
    }
    if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        if s.len() == 10 {
            return Some(d.and_hms_opt(0, 0, 0)?.and_utc());
        }
    }
    for f in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M"] {
        if let Ok(t) = chrono::NaiveDateTime::parse_from_str(s, f) {
            return Some(t.and_utc());
        }
    }
    None
}

/// `Date.prototype.toISOString`.
pub fn iso_ms(t: DateTime<Utc>) -> String {
    t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// A value that names its own zone, as `Date.parse` reads the common shapes (ISO with Z or
/// an offset, with or without the colon).
fn parse_zoned(s: &str) -> Option<DateTime<Utc>> {
    if let Ok(t) = DateTime::parse_from_rfc3339(s) {
        return Some(t.with_timezone(&Utc));
    }
    // "2026-12-20 10:00:00+05:30" / "...+0530" / no seconds.
    let fixed = s.replacen(' ', "T", 1);
    for f in ["%Y-%m-%dT%H:%M:%S%.f%:z", "%Y-%m-%dT%H:%M:%S%.f%z", "%Y-%m-%dT%H:%M%:z", "%Y-%m-%dT%H:%M%z"] {
        if let Ok(t) = DateTime::parse_from_str(&fixed, f) {
            return Some(t.with_timezone(&Utc));
        }
    }
    let z = fixed.strip_suffix('Z').or_else(|| fixed.strip_suffix('z'))?;
    for f in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M"] {
        if let Ok(t) = chrono::NaiveDateTime::parse_from_str(z, f) {
            return Some(t.and_utc());
        }
    }
    None
}

/// `courierTimeToIso`: a courier's India time without a zone ("2026-12-20 10:05", "20-12-2026
/// 10:05:00") as an ISO instant; a value with its own zone as it says; None when unreadable.
pub fn courier_time_to_iso(raw: Option<&str>) -> Option<String> {
    let s = raw.map(str::trim).unwrap_or("");
    if s.is_empty() {
        return None;
    }
    let time = r"(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?";
    let ymd = regex::Regex::new(&format!(r"^(\d{{4}})[-/.](\d{{1,2}})[-/.](\d{{1,2}}){time}$")).unwrap();
    let dmy = regex::Regex::new(&format!(r"^(\d{{1,2}})[-/.](\d{{1,2}})[-/.](\d{{4}}){time}$")).unwrap();
    let parts = if let Some(c) = ymd.captures(s) {
        Some((c[1].to_string(), c[2].to_string(), c[3].to_string(), c.get(4), c.get(5), c.get(6)))
    } else {
        dmy.captures(s).map(|c| (c[3].to_string(), c[2].to_string(), c[1].to_string(), c.get(4), c.get(5), c.get(6)))
    };
    if let Some((y, m, d, h, mi, sec)) = parts {
        let n = |v: Option<regex::Match>| v.map_or(Some(0), |m| m.as_str().parse::<u32>().ok());
        let day = NaiveDate::from_ymd_opt(y.parse().ok()?, m.parse().ok()?, d.parse().ok()?)?;
        let t = day.and_hms_opt(n(h)?, n(mi)?, n(sec)?)?;
        return Some(iso_ms(t.and_utc() - Duration::minutes(330)));
    }
    if !regex::Regex::new(r"(?i)(?:Z|[+-]\d{2}:?\d{2})$").unwrap().is_match(s) {
        return None;
    }
    parse_zoned(s).map(iso_ms)
}

/// `calendarDayOf(raw)` for a string, in India time: `YYYY-MM-DD` or None.
pub fn calendar_day_of(raw: &str) -> Option<String> {
    let s = raw.trim();
    let ymd = regex::Regex::new(r"^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[ T]\d)").unwrap();
    let dmy = regex::Regex::new(r"^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:$|[ T]\d)").unwrap();
    let named = regex::Regex::new(r"(?i)(?:Z|[+-]\d{2}:?\d{2})$").unwrap().is_match(s);
    if ymd.is_match(s) && named {
        let at = parse_zoned(s)?;
        return Some((at + Duration::minutes(330)).format("%Y-%m-%d").to_string());
    }
    let (y, m, d) = if let Some(c) = ymd.captures(s) {
        (c[1].to_string(), c[2].to_string(), c[3].to_string())
    } else if let Some(c) = dmy.captures(s) {
        (c[3].to_string(), c[2].to_string(), c[1].to_string())
    } else {
        return None;
    };
    let day = NaiveDate::from_ymd_opt(y.parse().ok()?, m.parse().ok()?, d.parse().ok()?)?;
    Some(day.format("%Y-%m-%d").to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn courier_times() {
        assert_eq!(courier_time_to_iso(Some("2026-12-20 10:05")).as_deref(), Some("2026-12-20T04:35:00.000Z"));
        assert_eq!(courier_time_to_iso(Some("08-05-2026 20:12:48")).as_deref(), Some("2026-05-08T14:42:48.000Z"));
        assert_eq!(courier_time_to_iso(Some("2026-02-31")), None);
        assert_eq!(courier_time_to_iso(Some("2026-12-20T10:00:00Z")).as_deref(), Some("2026-12-20T10:00:00.000Z"));
        assert_eq!(courier_time_to_iso(Some("2026-12-20T10:00:00.123+05:30")).as_deref(), Some("2026-12-20T04:30:00.123Z"));
        assert_eq!(courier_time_to_iso(Some("soon")), None);
    }

    #[test]
    fn calendar_days() {
        assert_eq!(calendar_day_of("30-11-2026").as_deref(), Some("2026-11-30"));
        assert_eq!(calendar_day_of("2026-12-28").as_deref(), Some("2026-12-28"));
        assert_eq!(calendar_day_of("2026-12-27T20:00:00.000Z").as_deref(), Some("2026-12-28"));
        assert_eq!(calendar_day_of(""), None);
    }
}
