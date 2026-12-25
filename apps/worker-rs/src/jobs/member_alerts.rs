//! A team member's alert choices and the sends made to them, shared by the member messages
//! (daily summary, weekly / monthly reports, the Inbox "chats waiting" email):
//! `parseMemberAlertPrefs` (packages/core/src/member-account/alert-prefs.ts), `memberAccess`
//! (permissions/service.ts, the part these sends read), `alertMembers` and `deliverToMember`
//! (member-account/alerts.ts). Also the IST calendar helpers of `@commerce/dates` they use.

use crate::deliver::{message_on, send_one, store_channels, DeliveryResult, Deps, SendCache};
use chrono::{Datelike, TimeZone, Timelike, Utc};
use serde_json::{json, Map, Value as Json};
use deadpool_postgres::Transaction;
use uuid::Uuid;

pub const DAY_MS: i64 = 86_400_000;
pub const HOUR_MS: i64 = 3_600_000;
/// `IST_OFFSET_MS`: the store zone is India time, fixed.
pub const IST_MS: i64 = 330 * 60_000;

/// One alert's channels (`AlertSwitches`).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Switches {
    pub email: bool,
    pub whatsapp: bool,
    pub push: bool,
}

/// `MemberAlertPrefs`, the fields the worker reads.
#[derive(Clone, Debug)]
pub struct Prefs {
    pub plain: Vec<(&'static str, Switches)>,
    pub daily: Switches,
    pub daily_hour: i64,
    pub daily_last: Option<String>,
    pub weekly: Switches,
    pub weekly_last: Option<String>,
    pub monthly: Switches,
    pub monthly_last: Option<String>,
}

const PUSH_ALERTS: [&str; 7] = ["newOrder", "inboxMessage", "approvalWaiting", "lowStock", "paymentProblem", "contractUpdate", "appErrors"];
const PLAIN: [&str; 8] = ["newOrder", "inboxMessage", "approvalWaiting", "lowStock", "paymentProblem", "contractUpdate", "appErrors", "bugReports"];

impl Prefs {
    pub fn get(&self, alert: &str) -> Switches {
        match alert {
            "dailySummary" => self.daily,
            "weeklyReport" => self.weekly,
            "monthlyReport" => self.monthly,
            a => self.plain.iter().find(|(k, _)| *k == a).map(|(_, s)| *s).unwrap_or_default(),
        }
    }

    /// `alertOn`: email or WhatsApp on.
    pub fn on(&self, alert: &str) -> bool {
        let s = self.get(alert);
        s.email || s.whatsapp
    }
}

fn defaults(is_owner: bool) -> Prefs {
    let owner = if is_owner { Switches { email: true, ..Default::default() } } else { Switches::default() };
    let push = |a: &str| PUSH_ALERTS.contains(&a);
    let with_push = |s: Switches, a: &str| Switches { push: push(a), ..s };
    let off = Switches::default();
    Prefs {
        plain: vec![
            ("newOrder", with_push(owner, "newOrder")),
            ("inboxMessage", with_push(owner, "inboxMessage")),
            ("approvalWaiting", with_push(off, "approvalWaiting")),
            ("lowStock", with_push(off, "lowStock")),
            ("paymentProblem", with_push(owner, "paymentProblem")),
            ("contractUpdate", with_push(owner, "contractUpdate")),
            ("appErrors", with_push(owner, "appErrors")),
            ("bugReports", Switches { email: true, ..Default::default() }),
        ],
        daily: off,
        daily_hour: 20,
        daily_last: None,
        weekly: off,
        weekly_last: None,
        monthly: off,
        monthly_last: None,
    }
}

/// zod `{ email: boolean, whatsapp: boolean, push?: boolean }` (extra keys allowed).
fn stored_switches(v: Option<&Json>) -> Result<Option<(bool, bool, Option<bool>)>, ()> {
    let Some(v) = v else { return Ok(None) };
    let o = v.as_object().ok_or(())?;
    let email = o.get("email").and_then(Json::as_bool).ok_or(())?;
    let whatsapp = o.get("whatsapp").and_then(Json::as_bool).ok_or(())?;
    let push = match o.get("push") {
        None => None,
        Some(Json::Bool(b)) => Some(*b),
        Some(_) => return Err(()),
    };
    Ok(Some((email, whatsapp, push)))
}

/// `lastSentOn: z.string().nullable().optional()`.
fn last_sent(v: &Json) -> Result<Option<String>, ()> {
    match v.get("lastSentOn") {
        None | Some(Json::Null) => Ok(None),
        Some(Json::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(()),
    }
}

/// `parseMemberAlertPrefs(raw, isOwner)`: the stored choices, the defaults when they do not parse.
pub fn parse_prefs(raw: Option<&Json>, is_owner: bool) -> Prefs {
    let d = defaults(is_owner);
    parse_stored(raw, &d).unwrap_or(d)
}

fn parse_stored(raw: Option<&Json>, d: &Prefs) -> Result<Prefs, ()> {
    let o = raw.and_then(Json::as_object).ok_or(())?;
    // Required objects: newOrder, lowStock, paymentProblem, dailySummary, appErrors.
    for k in ["newOrder", "lowStock", "paymentProblem", "dailySummary", "appErrors"] {
        if !o.contains_key(k) {
            return Err(());
        }
    }
    let mut plain = Vec::new();
    for k in PLAIN {
        let s = stored_switches(o.get(k))?;
        plain.push((k, match s {
            Some((email, whatsapp, push)) => Switches { email, whatsapp, push: push.unwrap_or(PUSH_ALERTS.contains(&k)) },
            None => d.get(k),
        }));
    }
    let ds = o.get("dailySummary").ok_or(())?;
    let (de, dw, dp) = stored_switches(Some(ds))?.ok_or(())?;
    let hour = ds.get("hour").and_then(Json::as_f64).ok_or(())?;
    if hour.fract() != 0.0 || !(0.0..=23.0).contains(&hour) {
        return Err(());
    }
    let daily_last = last_sent(ds)?;
    let report = |k: &str| -> Result<(Switches, Option<String>, bool), ()> {
        match o.get(k) {
            None => Ok((Switches::default(), None, false)),
            Some(v) => {
                let (email, _, _) = stored_switches(Some(v))?.ok_or(())?;
                Ok((Switches { email, whatsapp: false, push: false }, last_sent(v)?, true))
            }
        }
    };
    let (weekly, weekly_last, _) = report("weeklyReport")?;
    let (monthly, monthly_last, _) = report("monthlyReport")?;
    Ok(Prefs {
        plain,
        daily: Switches { email: de, whatsapp: dw, push: dp.unwrap_or(false) },
        daily_hour: hour as i64,
        daily_last,
        weekly,
        weekly_last,
        monthly,
        monthly_last,
    })
}

/// `memberAccess`: (isOwner, granted permissions); None when not a member.
pub async fn member_access(tx: &Transaction<'_>, store: Uuid, user: &str) -> anyhow::Result<Option<(bool, Vec<String>)>> {
    let Some(row) = tx
        .query_opt("select r.id, r.slug from store_member m join role r on r.id = m.role_id where m.store_id = $1 and m.user_id = $2 limit 1", &[&store, &user])
        .await?
    else {
        return Ok(None);
    };
    let role: Uuid = row.get(0);
    let slug: String = row.get(1);
    let grants: Vec<String> = tx.query("select permission from role_permission where role_id = $1", &[&role]).await?.iter().map(|r| r.get(0)).collect();
    Ok(Some((slug == "owner", grants)))
}

pub struct Member {
    pub user_id: String,
    pub email: String,
    pub phone: Option<String>,
    pub prefs: Prefs,
}

/// `alertMembers(tx, storeId, alert, permission)`: active members who turned `alert` on and whose
/// role holds `permission` (owners always do).
pub async fn alert_members(tx: &Transaction<'_>, store: Uuid, alert: &str, permission: &str) -> anyhow::Result<Vec<Member>> {
    let rows = tx
        .query(
            "select m.user_id, m.notification_prefs, u.email, u.phone from store_member m join \"user\" u on u.id = m.user_id where m.store_id = $1 and m.status = 'active'",
            &[&store],
        )
        .await?;
    let mut out = Vec::new();
    for r in rows {
        let user: String = r.get(0);
        let Some((is_owner, perms)) = member_access(tx, store, &user).await? else { continue };
        if !is_owner && !perms.iter().any(|p| p == permission) {
            continue;
        }
        let raw: Option<Json> = r.get(1);
        let prefs = parse_prefs(raw.as_ref(), is_owner);
        if prefs.on(alert) {
            out.push(Member { user_id: user, email: r.get(2), phone: r.get(3), prefs });
        }
    }
    Ok(out)
}

/// `deliverToMember`: email to the sign-in address, WhatsApp to the mobile, on the switches given;
/// nothing when the store switched the message off. One notification row per send.
#[allow(clippy::too_many_arguments)]
pub async fn deliver_to_member(tx: &Transaction<'_>, deps: &Deps<'_>, store: Uuid, template: &str, email: &str, phone: Option<&str>, switches: Switches, data: &Json) -> anyhow::Result<Vec<DeliveryResult>> {
    let row = tx.query_opt("select name, notifications, contact_email from store where id = $1", &[&store]).await?;
    let store_name: String = row.as_ref().map(|r| r.get(0)).unwrap_or_default();
    let notifications: Option<Json> = row.as_ref().and_then(|r| r.get(1));
    let contact: Option<String> = row.as_ref().and_then(|r| r.get(2));
    if !message_on(deps, notifications.as_ref(), template).await? {
        return Ok(vec![]);
    }
    let channels = store_channels(tx, store, &store_name, notifications.as_ref(), contact).await?;
    let sid = store.to_string();
    let mut cache = SendCache::default();
    let mut results = Vec::new();
    for channel in &channels {
        let to = if channel.is_email() {
            if switches.email { Some(email.to_string()) } else { None }
        } else {
            match phone {
                Some(p) if switches.whatsapp && !p.is_empty() => Some(p.strip_prefix('+').unwrap_or(p).to_string()),
                _ => None,
            }
        };
        let Some(to) = to.filter(|t| !t.is_empty()) else { continue };
        let r = send_one(tx, deps, &mut cache, &sid, channel, template, data, &to).await?;
        let (status, provider_ref, error) = r.row();
        let id = channel.id();
        tx.execute(
            "insert into notification (id, store_id, channel, template, \"to\", status, provider_ref, error) values ($1, $2, $3, $4, $5, $6, $7, $8)",
            &[&Uuid::now_v7(), &store, &id, &template, &to, &status, &provider_ref, &error],
        )
        .await?;
        results.push(DeliveryResult { channel: id.to_string(), to: to.clone(), ok: status == "sent", error: error.map(String::from), skipped: status == "skipped" });
    }
    Ok(results)
}

/// The template data every staff message starts from (`storeName`, empty order fields).
pub fn plain_data(store_name: &str) -> Map<String, Json> {
    let mut m = Map::new();
    m.insert("storeName".into(), json!(store_name));
    m.insert("customerName".into(), json!(""));
    m.insert("totalLabel".into(), json!(""));
    m.insert("lines".into(), json!([]));
    m.insert("paymentMethodLabel".into(), json!(""));
    m
}

// ---- IST calendar (`@commerce/dates`) ---------------------------------------------------------

/// The IST wall clock of `ms` as a UTC date-time (`wallClock`).
pub fn wall(ms: i64) -> chrono::DateTime<Utc> {
    Utc.timestamp_millis_opt(ms + IST_MS).single().unwrap_or_default()
}

fn utc_midnight(y: i32, m0: i32, d: u32) -> i64 {
    // `Date.UTC(y, m0, d)` with month overflow carried into the year.
    let y = y + m0.div_euclid(12);
    let m = m0.rem_euclid(12) as u32 + 1;
    let first = chrono::NaiveDate::from_ymd_opt(y, m, 1).unwrap_or_default();
    let date = first + chrono::Duration::days(d as i64 - 1);
    date.and_hms_opt(0, 0, 0).unwrap_or_default().and_utc().timestamp_millis()
}

/// `startOfDay(at, IST, days)`.
pub fn start_of_day(ms: i64, days: i64) -> i64 {
    let w = wall(ms);
    utc_midnight(w.year(), w.month0() as i32, w.day()) + days * DAY_MS - IST_MS
}

/// `startOfMonth(at, IST, months)`.
pub fn start_of_month(ms: i64, months: i32) -> i64 {
    let w = wall(ms);
    utc_midnight(w.year(), w.month0() as i32 + months, 1) - IST_MS
}

/// `dayKey(at)`: the IST calendar day, `YYYY-MM-DD`.
pub fn day_key(ms: i64) -> String {
    wall(ms).format("%Y-%m-%d").to_string()
}

/// `dayStart(day)`: the instant an IST calendar day starts.
pub fn day_start(day: &str) -> i64 {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").map(|d| d.and_hms_opt(0, 0, 0).unwrap_or_default().and_utc().timestamp_millis() - IST_MS).unwrap_or(0)
}

pub fn ist_hour(ms: i64) -> u32 {
    wall(ms).hour()
}

/// An instant as a timestamptz parameter (JS `Date`, milliseconds).
pub fn at(ms: i64) -> chrono::DateTime<Utc> {
    Utc.timestamp_millis_opt(ms).single().unwrap_or_default()
}

/// `now` for these sweeps: the clock, or `WRS_NOW` (an ISO instant) in the parity harness.
pub fn now_ms() -> i64 {
    std::env::var("WRS_NOW")
        .ok()
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok())
        .map(|d| d.timestamp_millis())
        .unwrap_or_else(crate::bull::now_ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefs_like_ts() {
        let p = parse_prefs(None, true);
        assert!(p.on("newOrder") && !p.on("dailySummary") && p.get("newOrder").push);
        let raw = json!({ "newOrder": { "email": false, "whatsapp": true }, "lowStock": { "email": false, "whatsapp": false }, "paymentProblem": { "email": true, "whatsapp": false },
            "dailySummary": { "email": true, "whatsapp": false, "hour": 9, "lastSentOn": "2026-12-01" }, "appErrors": { "email": false, "whatsapp": false },
            "weeklyReport": { "email": true, "whatsapp": true } });
        let p = parse_prefs(Some(&raw), false);
        assert!(p.on("newOrder") && p.get("newOrder").push && p.daily_hour == 9 && p.weekly.email && !p.weekly.whatsapp);
        assert_eq!(p.daily_last.as_deref(), Some("2026-12-01"));
        assert!(!p.on("inboxMessage"));
        let bad = json!({ "newOrder": { "email": "yes", "whatsapp": true } });
        assert!(parse_prefs(Some(&bad), true).on("newOrder"));
    }

    #[test]
    fn calendar_like_dates() {
        // 2026-12-07T05:00Z is 10:30 IST, Monday 7 Dec.
        let now = chrono::DateTime::parse_from_rfc3339("2026-12-07T05:00:00Z").unwrap().timestamp_millis();
        assert_eq!(day_key(now), "2026-12-07");
        assert_eq!(at(start_of_day(now, 0)).to_rfc3339(), "2026-12-06T18:30:00+00:00");
        assert_eq!(at(start_of_month(now, -1)).to_rfc3339(), "2026-10-31T18:30:00+00:00");
        assert_eq!(at(start_of_month(now, -12)).to_rfc3339(), "2025-11-30T18:30:00+00:00");
        assert_eq!(day_start("2026-12-07"), start_of_day(now, 0));
    }
}
