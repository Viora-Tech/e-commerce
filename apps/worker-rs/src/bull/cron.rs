//! Next run of a cron `pattern` scheduler, like BullMQ's `defaultRepeatStrategy` (cron-parser):
//! the first match strictly after `max(now, prevMillis, startDate)`, in the scheduler's `tz`
//! (UTC when none).

use chrono::{TimeZone, Utc};
use chrono_tz::Tz;
use croner::Cron;

pub fn next_millis(pattern: &str, tz: Option<&str>, after_ms: i64) -> anyhow::Result<i64> {
    let cron = Cron::new(pattern).with_seconds_optional().parse()?;
    let tz: Tz = tz.unwrap_or("UTC").parse().map_err(|e| anyhow::anyhow!("bad tz: {e}"))?;
    let at = Utc
        .timestamp_millis_opt(after_ms)
        .single()
        .ok_or_else(|| anyhow::anyhow!("bad time"))?
        .with_timezone(&tz);
    let next = cron.find_next_occurrence(&at, false)?;
    Ok(next.timestamp_millis())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retention_time_in_india() {
        // 2026-12-24 10:00 IST -> next 03:30 IST is 2026-12-25 03:30 IST = 2026-12-24 22:00 UTC.
        let after = Utc.with_ymd_and_hms(2026, 12, 24, 4, 30, 0).unwrap().timestamp_millis();
        let want = Utc.with_ymd_and_hms(2026, 12, 24, 22, 0, 0).unwrap().timestamp_millis();
        assert_eq!(next_millis("30 3 * * *", Some("Asia/Kolkata"), after).unwrap(), want);
        // Exactly on a match: strictly after, so the next day.
        assert_eq!(next_millis("30 3 * * *", Some("Asia/Kolkata"), want).unwrap(), want + 86_400_000);
    }
}
