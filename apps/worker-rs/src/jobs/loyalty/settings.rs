//! The Loyalty points app's settings and pure rules, a copy of packages/core/src/loyalty/settings.ts
//! (`LoyaltySettingsSchema`, `parseLoyaltySettings`, `pointsForPaise`, `pointsExpiryAt`,
//! `birthdaysOn`, `programOpenTo`, `boostedPoints`, `loyaltyEmailKey`, `loyaltyEmailOn`) and the
//! rule settings of `order_spend` (schemas.ts `RULE_SETTINGS`).
//!
//! `parse` follows the zod schema: a value that fails any field's rule makes the whole entry the
//! defaults, as `safeParse` does.

use crate::jobs::affiliates::{arr, bool_, int_in, js_trim, obj, one_of, opt, string};
use chrono::{DateTime, Datelike, Duration, NaiveDate, TimeZone, Utc};
use serde_json::{Map, Value as Json};

pub const LOYALTY_APP_ID: &str = "loyalty";
/// One point is worth ₹1 of store credit.
pub const POINT_PAISE: i64 = 100;
const EARN_PER_PAISE: f64 = 10_000.0;
pub const REVIEW_LOOKBACK_DAYS: i64 = 7;
pub const POINTS_EXPIRY_NOTICE_DAYS: [i64; 2] = [7, 30];
pub const REWARD_EXPIRY_NOTICE_DAYS: [i64; 2] = [3, 30];
const SHARE_CHANNELS: [&str; 7] = ["whatsapp", "email", "x", "facebook", "messenger", "threads", "telegram"];

#[derive(Clone, Debug, PartialEq)]
pub struct Reward {
    pub kind: String,
    pub value: i64,
}

/// The fields the sweep reads (every field is still checked by `parse`).
#[derive(Clone, Debug, PartialEq)]
pub struct Settings {
    pub points_per_100: i64,
    pub expiry_months: i64,
    pub review_points: i64,
    pub birthday_points: i64,
    pub reminder_days: i64,
    pub points_as_store_credit: bool,
    pub exclude_tags: Vec<String>,
    pub paused: bool,
    pub test_emails: Vec<String>,
    pub include_shipping: bool,
    pub include_taxes: bool,
    pub tier_by_spend: bool,
    pub tier_rolling_12m: bool,
    pub emails_off: Vec<String>,
    pub referrer_reward: Reward,
    pub referrer_tag: String,
    pub code_days: i64,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            points_per_100: 1,
            expiry_months: 12,
            review_points: 25,
            birthday_points: 100,
            reminder_days: 14,
            points_as_store_credit: true,
            exclude_tags: vec![],
            paused: false,
            test_emails: vec![],
            include_shipping: false,
            include_taxes: true,
            tier_by_spend: false,
            tier_rolling_12m: false,
            emails_off: vec![],
            referrer_reward: Reward { kind: "points".into(), value: 100 },
            referrer_tag: String::new(),
            code_days: 30,
        }
    }
}

fn reward_ok(v: &Json) -> bool {
    obj(v, |o| {
        let kind = o.get("kind");
        let ok = kind.is_some_and(|k| one_of(k, &["points", "percent", "fixed"])) && o.get("value").is_some_and(|x| int_in(x, 1, 10_000_000));
        ok && (kind.and_then(Json::as_str) != Some("percent") || o.get("value").and_then(Json::as_f64).unwrap_or(0.0) <= 90.0)
    })
}

fn int(o: &Map<String, Json>, k: &str, dflt: i64) -> i64 {
    o.get(k).and_then(Json::as_f64).map(|f| f as i64).unwrap_or(dflt)
}
fn boolean(o: &Map<String, Json>, k: &str, dflt: bool) -> bool {
    o.get(k).and_then(Json::as_bool).unwrap_or(dflt)
}
fn trimmed(o: &Map<String, Json>, k: &str, dflt: &str) -> String {
    o.get(k).and_then(Json::as_str).map(|s| js_trim(s).to_string()).unwrap_or_else(|| dflt.to_string())
}
fn strings(v: Option<&Json>, map: impl Fn(&str) -> String) -> Vec<String> {
    v.and_then(Json::as_array).map(|a| a.iter().filter_map(Json::as_str).map(map).collect()).unwrap_or_default()
}

/// `LoyaltySettingsSchema.safeParse(raw)`: the settings when every rule passes, else `None`.
pub fn parse_strict(raw: &Json) -> Option<Settings> {
    let o = raw.as_object()?;
    let num = |k: &str, hi: i64| opt(o, k, |v| int_in(v, 0, hi));
    let ok = num("pointsPer100", 100)
        && num("expiryMonths", 60)
        && num("reviewPoints", 10_000)
        && num("birthdayPoints", 10_000)
        && num("reminderDays", 60)
        && opt(o, "pointsAsStoreCredit", bool_)
        && opt(o, "pointsNameSingular", |v| string(v, true, 1, 30))
        && opt(o, "pointsNamePlural", |v| string(v, true, 1, 30))
        && opt(o, "excludeTags", |v| arr(v, 50, |x| string(x, true, 1, 60)))
        && opt(o, "programStatus", |v| one_of(v, &["live", "paused"]))
        && opt(o, "testEmails", |v| arr(v, 50, |x| string(x, true, 0, 200)))
        && opt(o, "includeShipping", bool_)
        && opt(o, "includeTaxes", bool_)
        && opt(o, "tierBasis", |v| one_of(v, &["points", "spend"]))
        && opt(o, "tierWindow", |v| one_of(v, &["lifetime", "rolling_12m"]))
        && opt(o, "emailsOff", |v| arr(v, 20, |x| string(x, false, 1, 60)))
        && opt(o, "pages", |v| obj(v, |p| ["landing", "account", "accountStatus"].iter().all(|k| opt(p, k, bool_))))
        && opt(o, "referrals", |v| {
            obj(v, |r| {
                opt(r, "enabled", bool_)
                    && opt(r, "referrerReward", reward_ok)
                    && opt(r, "friendReward", reward_ok)
                    && opt(r, "maxPerMember", |x| int_in(x, 0, 10_000))
                    && ["referrerTag", "friendTag", "orderTag"].iter().all(|k| opt(r, k, |x| string(x, true, 0, 60)))
                    && opt(r, "codeDays", |x| int_in(x, 1, 365))
                    && opt(r, "holdForReturns", bool_)
                    && opt(r, "shareChannels", |x| arr(x, SHARE_CHANNELS.len(), |c| one_of(c, &SHARE_CHANNELS)))
            })
        });
    if !ok {
        return None;
    }
    let d = Settings::default();
    let empty = Map::new();
    let refs = o.get("referrals").and_then(Json::as_object).unwrap_or(&empty);
    let referrer_reward = refs
        .get("referrerReward")
        .and_then(Json::as_object)
        .map(|r| Reward { kind: r.get("kind").and_then(Json::as_str).unwrap_or_default().to_string(), value: int(r, "value", 0) })
        .unwrap_or(d.referrer_reward);
    Some(Settings {
        points_per_100: int(o, "pointsPer100", d.points_per_100),
        expiry_months: int(o, "expiryMonths", d.expiry_months),
        review_points: int(o, "reviewPoints", d.review_points),
        birthday_points: int(o, "birthdayPoints", d.birthday_points),
        reminder_days: int(o, "reminderDays", d.reminder_days),
        points_as_store_credit: boolean(o, "pointsAsStoreCredit", d.points_as_store_credit),
        exclude_tags: strings(o.get("excludeTags"), |s| js_trim(s).to_string()),
        paused: o.get("programStatus").and_then(Json::as_str) == Some("paused"),
        test_emails: strings(o.get("testEmails"), |s| js_trim(s).to_lowercase()),
        include_shipping: boolean(o, "includeShipping", d.include_shipping),
        include_taxes: boolean(o, "includeTaxes", d.include_taxes),
        tier_by_spend: o.get("tierBasis").and_then(Json::as_str) == Some("spend"),
        tier_rolling_12m: o.get("tierWindow").and_then(Json::as_str) == Some("rolling_12m"),
        emails_off: strings(o.get("emailsOff"), str::to_string),
        referrer_reward,
        referrer_tag: trimmed(refs, "referrerTag", ""),
        code_days: int(refs, "codeDays", d.code_days),
    })
}

/// `parseLoyaltySettings(raw)`: missing (null) is `{}`; anything invalid is the defaults.
pub fn parse(raw: Option<&Json>) -> Settings {
    match raw {
        None | Some(Json::Null) => parse_strict(&Json::Object(Map::new())).unwrap_or_default(),
        Some(v) => parse_strict(v).unwrap_or_default(),
    }
}

/// `RULE_SETTINGS.order_spend` through `parseRuleSettings`: the excluded product tags, or none
/// when the settings fail the schema.
pub fn order_spend_tags(raw: Option<&Json>) -> Vec<String> {
    let v = match raw {
        None | Some(Json::Null) => return vec![],
        Some(v) => v,
    };
    let ok = obj(v, |o| opt(o, "excludeProductTags", |x| arr(x, 50, |t| string(t, true, 1, 60))));
    if !ok {
        return vec![];
    }
    strings(v.get("excludeProductTags"), |s| js_trim(s).to_string())
}

/// `pointsForPaise`: whole points for a spend, `floor(spend × rate / ₹100)`; the rate may be a
/// fraction (an old entry's worked-out rate).
pub fn points_for_paise(paise: i64, rate: f64) -> i64 {
    if paise <= 0 || rate <= 0.0 {
        return 0;
    }
    ((paise as f64 * rate) / EARN_PER_PAISE).floor() as i64
}

/// `boostedPoints`.
pub fn boosted_points(base: i64, multiplier_bp: i64, bonus: i64) -> i64 {
    if base <= 0 {
        return 0;
    }
    ((base as f64 * multiplier_bp.max(0) as f64) / 10_000.0).floor() as i64 + bonus.max(0)
}

/// `pointsExpiryAt`: `months` later at the same moment (31 Jan + 1 month = end of February).
pub fn points_expiry_at(from: DateTime<Utc>, months: i64) -> Option<DateTime<Utc>> {
    if months <= 0 {
        return None;
    }
    let day = from.day();
    let total = from.year() as i64 * 12 + from.month0() as i64 + months;
    let (y, m0) = (total.div_euclid(12) as i32, total.rem_euclid(12) as u32);
    let first = NaiveDate::from_ymd_opt(y, m0 + 1, 1)?;
    let next = if m0 == 11 { NaiveDate::from_ymd_opt(y + 1, 1, 1)? } else { NaiveDate::from_ymd_opt(y, m0 + 2, 1)? };
    let last = (next - Duration::days(1)).day();
    let date = first.with_day(day.min(last))?;
    Some(Utc.from_utc_datetime(&date.and_time(from.time())))
}

fn leap(y: i64) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

/// `birthdaysOn(today)`: that `MM-DD`, plus 29 Feb on 28 Feb of a year without one.
pub fn birthdays_on(today: &str) -> Vec<String> {
    let year: i64 = today.get(0..4).and_then(|y| y.parse().ok()).unwrap_or(0);
    let mmdd = today.get(5..).unwrap_or_default().to_string();
    if mmdd == "02-28" && !leap(year) {
        vec!["02-28".into(), "02-29".into()]
    } else {
        vec![mmdd]
    }
}

/// `programOpenTo`.
pub fn program_open_to(s: &Settings, email: Option<&str>, tags: &[String]) -> bool {
    let excluded: Vec<String> = s.exclude_tags.iter().map(|t| t.to_lowercase()).collect();
    if tags.iter().any(|t| excluded.contains(&t.to_lowercase())) {
        return false;
    }
    if s.paused {
        let email = js_trim(email.unwrap_or_default()).to_lowercase();
        return !email.is_empty() && s.test_emails.contains(&email);
    }
    true
}

/// `loyaltyEmailKey`.
pub fn email_key(template: &str, data: &Json) -> String {
    let daily = template == "loyalty_reward_expiring" || template == "points_expiring";
    match data.get("days") {
        Some(Json::Number(n)) if daily => format!("{template}:{}", js_number(n.as_f64().unwrap_or(0.0))),
        _ => template.to_string(),
    }
}

/// `loyaltyEmailOn`.
pub fn email_on(s: &Settings, key: &str) -> bool {
    if key.starts_with("points_expiring") && s.reminder_days == 0 {
        return false;
    }
    !s.emails_off.iter().any(|k| k == key)
}

/// A number as JS writes it in a template string (whole numbers without `.0`).
pub fn js_number(f: f64) -> String {
    if f.fract() == 0.0 && f.abs() < 1e21 {
        format!("{}", f as i64)
    } else {
        format!("{f}")
    }
}

/// A number as `JSON.stringify` writes it into jsonb (whole numbers as integers).
pub fn json_number(f: f64) -> Json {
    if f.fract() == 0.0 && f.abs() <= 9_007_199_254_740_991.0 {
        Json::from(f as i64)
    } else {
        serde_json::Number::from_f64(f).map(Json::Number).unwrap_or(Json::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_and_fallback_like_zod() {
        assert_eq!(parse(None), Settings::default());
        let s = parse(Some(&json!({ "pointsPer100": 2, "excludeTags": [" vip "], "programStatus": "paused", "testEmails": [" A@B.in "] })));
        assert_eq!((s.points_per_100, s.exclude_tags.clone(), s.paused, s.test_emails.clone()), (2, vec!["vip".to_string()], true, vec!["a@b.in".to_string()]));
        // One bad field: everything is the default.
        assert_eq!(parse(Some(&json!({ "pointsPer100": 2, "expiryMonths": 61 }))), Settings::default());
        assert_eq!(parse(Some(&json!({ "pointsPer100": 1.5 }))), Settings::default());
        assert_eq!(parse(Some(&json!({ "referrals": { "referrerReward": { "kind": "percent", "value": 91 } } }))), Settings::default());
        assert_eq!(parse(Some(&json!({ "pointsNameSingular": "   " }))), Settings::default());
        assert_eq!(parse(Some(&json!({ "reviewPoints": null }))), Settings::default());
        assert_eq!(parse(Some(&json!({ "pointsPer100": 3.0 }))).points_per_100, 3);
        assert_eq!(parse(Some(&json!([]))), Settings::default());
    }

    #[test]
    fn pure_rules() {
        assert_eq!(points_for_paise(123_456, 1.0), 12);
        assert_eq!(points_for_paise(0, 1.0), 0);
        assert_eq!(boosted_points(10, 12_500, 3), 15);
        assert_eq!(boosted_points(0, 12_500, 3), 0);
        let jan31 = Utc.with_ymd_and_hms(2027, 1, 31, 10, 0, 0).unwrap();
        assert_eq!(points_expiry_at(jan31, 1), Some(Utc.with_ymd_and_hms(2027, 2, 28, 10, 0, 0).unwrap()));
        assert_eq!(points_expiry_at(jan31, 12), Some(Utc.with_ymd_and_hms(2028, 1, 31, 10, 0, 0).unwrap()));
        assert_eq!(points_expiry_at(jan31, 0), None);
        assert_eq!(birthdays_on("2027-02-28"), vec!["02-28", "02-29"]);
        assert_eq!(birthdays_on("2028-02-28"), vec!["02-28"]);
        assert_eq!(email_key("points_expiring", &json!({ "days": 7 })), "points_expiring:7");
        assert_eq!(email_key("loyalty_birthday", &json!({ "days": 7 })), "loyalty_birthday");
        assert_eq!(order_spend_tags(Some(&json!({ "excludeProductTags": [" gift "] }))), vec!["gift"]);
        assert!(order_spend_tags(Some(&json!({ "excludeProductTags": [""] }))).is_empty());
        assert_eq!(json_number(3.0), json!(3));
    }
}
