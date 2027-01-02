//! The Loyalty points app's parts of the account's Orders page: the nav's Points entry
//! (`SignedInLayout`: installed and Placements → Customer accounts → Account page on) and the
//! points card at the top of the page (`OrdersPage`: `LoyaltyStatusSummary` while Placements →
//! Loyalty status is on, the program is live and the shopper is in it).
//!
//! - `settings`: `parseLoyaltySettings` (`@commerce/core` loyalty `settings.ts`): every field
//!   checked as `LoyaltySettingsSchema` checks it; anything it would refuse means the defaults,
//!   as there.
//! - `status`: the card's numbers as `loyaltyViewFor` → `shopperLoyalty` reads them: the member
//!   row (React makes a missing one on this page; Rust never writes, so it hands back
//!   `account:loyalty-member`), `pointsSummary`'s points (the `loyalty` store credit lines left,
//!   capped by the spendable balance, plus ledger-only points) and each active reward's
//!   `rewardBlock`.
//! - `ready_count` / `worth_paise`: `nextRewardOf` and `pointsWorthPaise` (`@commerce/blocks/loyalty`).

use crate::actions::db::WTx;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use serde_json::Value as Json;
use std::collections::HashMap;
use uuid::Uuid;

/// `POINT_PAISE`: one point is ₹1.
pub const POINT_PAISE: i64 = 100;

/// What the Orders page reads of the app's settings.
#[derive(Clone, Debug, PartialEq)]
pub struct Settings {
    /// `pages.account`: the nav's Points entry.
    pub account: bool,
    /// `pages.accountStatus`: the points card.
    pub account_status: bool,
    /// `programStatus === 'live'`.
    pub live: bool,
    pub exclude_tags: Vec<String>,
    /// `testEmails` (trimmed, lower case): who may use a paused program.
    pub test_emails: Vec<String>,
    /// The Points page's "How you earn points" and birthday card.
    pub points_per_100: i64,
    pub review_points: i64,
    pub birthday_points: i64,
    pub expiry_months: i64,
}

const DEFAULTS: Settings = Settings {
    account: true,
    account_status: true,
    live: true,
    exclude_tags: Vec::new(),
    test_emails: Vec::new(),
    points_per_100: 1,
    review_points: 25,
    birthday_points: 100,
    expiry_months: 12,
};

// ---- `LoyaltySettingsSchema.safeParse` ----

/// `z.number().int().min(lo).max(hi)`, absent allowed (the default).
fn int_ok(o: &serde_json::Map<String, Json>, k: &str, lo: i64, hi: i64) -> bool {
    match o.get(k) {
        None => true,
        Some(v) => match v.as_f64() {
            Some(f) if f.fract() == 0.0 && f >= lo as f64 && f <= hi as f64 => true,
            _ => false,
        },
    }
}

fn bool_ok(o: &serde_json::Map<String, Json>, k: &str) -> bool {
    o.get(k).is_none_or(Json::is_boolean)
}

/// JavaScript's `trim()` (its white space and line terminators, the BOM included).
fn js_trim(s: &str) -> &str {
    // Rust's white space has U+0085, JavaScript's does not; JavaScript's has the BOM.
    s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

/// UTF-16 length, as zod's `.min`/`.max` count a string.
fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `z.string()[.trim()].min(lo).max(hi)`.
fn str_ok(v: &Json, trim: bool, lo: usize, hi: usize) -> bool {
    v.as_str().is_some_and(|s| {
        let n = len16(if trim { js_trim(s) } else { s });
        n >= lo && n <= hi
    })
}

fn opt_str_ok(o: &serde_json::Map<String, Json>, k: &str, trim: bool, lo: usize, hi: usize) -> bool {
    o.get(k).is_none_or(|v| str_ok(v, trim, lo, hi))
}

fn enum_ok(o: &serde_json::Map<String, Json>, k: &str, words: &[&str]) -> bool {
    o.get(k).is_none_or(|v| v.as_str().is_some_and(|s| words.contains(&s)))
}

/// `z.array(item).max(n)`, absent allowed.
fn array_ok(o: &serde_json::Map<String, Json>, k: &str, max: usize, item: impl Fn(&Json) -> bool) -> bool {
    o.get(k).is_none_or(|v| v.as_array().is_some_and(|a| a.len() <= max && a.iter().all(&item)))
}

/// `ReferralRewardSchema`, absent allowed.
fn reward_ok(o: &serde_json::Map<String, Json>, k: &str) -> bool {
    let Some(v) = o.get(k) else { return true };
    let Some(r) = v.as_object() else { return false };
    let kind_ok = matches!(r.get("kind").and_then(Json::as_str), Some("points" | "percent" | "fixed"));
    let value_ok = r.contains_key("value") && int_ok(r, "value", 1, 10_000_000);
    let percent_ok = r.get("kind").and_then(Json::as_str) != Some("percent") || r.get("value").and_then(Json::as_f64).is_some_and(|f| f <= 90.0);
    kind_ok && value_ok && percent_ok
}

const SHARE_CHANNELS: [&str; 7] = ["whatsapp", "email", "x", "facebook", "messenger", "threads", "telegram"];

fn valid(o: &serde_json::Map<String, Json>) -> bool {
    let pages_ok = o.get("pages").is_none_or(|p| p.as_object().is_some_and(|p| bool_ok(p, "landing") && bool_ok(p, "account") && bool_ok(p, "accountStatus")));
    let referrals_ok = o.get("referrals").is_none_or(|r| {
        r.as_object().is_some_and(|r| {
            bool_ok(r, "enabled")
                && reward_ok(r, "referrerReward")
                && reward_ok(r, "friendReward")
                && int_ok(r, "maxPerMember", 0, 10_000)
                && opt_str_ok(r, "referrerTag", true, 0, 60)
                && opt_str_ok(r, "friendTag", true, 0, 60)
                && opt_str_ok(r, "orderTag", true, 0, 60)
                && int_ok(r, "codeDays", 1, 365)
                && bool_ok(r, "holdForReturns")
                && array_ok(r, "shareChannels", SHARE_CHANNELS.len(), |c| c.as_str().is_some_and(|c| SHARE_CHANNELS.contains(&c)))
        })
    });
    int_ok(o, "pointsPer100", 0, 100)
        && int_ok(o, "expiryMonths", 0, 60)
        && int_ok(o, "reviewPoints", 0, 10_000)
        && int_ok(o, "birthdayPoints", 0, 10_000)
        && int_ok(o, "reminderDays", 0, 60)
        && bool_ok(o, "pointsAsStoreCredit")
        && opt_str_ok(o, "pointsNameSingular", true, 1, 30)
        && opt_str_ok(o, "pointsNamePlural", true, 1, 30)
        && array_ok(o, "excludeTags", 50, |t| str_ok(t, true, 1, 60))
        && enum_ok(o, "programStatus", &["live", "paused"])
        // `.trim().toLowerCase().max(200)`: the length after both.
        && array_ok(o, "testEmails", 50, |e| e.as_str().is_some_and(|s| len16(&js_trim(s).to_lowercase()) <= 200))
        && bool_ok(o, "includeShipping")
        && bool_ok(o, "includeTaxes")
        && enum_ok(o, "tierBasis", &["points", "spend"])
        && enum_ok(o, "tierWindow", &["lifetime", "rolling_12m"])
        && array_ok(o, "emailsOff", 20, |e| str_ok(e, false, 1, 60))
        && pages_ok
        && referrals_ok
}

/// `parseLoyaltySettings(store.apps.settings.loyalty)`: the defaults when missing or refused.
pub fn settings(raw: Option<&Json>) -> Settings {
    let empty = serde_json::Map::new();
    let o = match raw {
        None | Some(Json::Null) => &empty,
        Some(Json::Object(o)) => o,
        Some(_) => return DEFAULTS,
    };
    if !valid(o) {
        return DEFAULTS;
    }
    let page = |k: &str| o.get("pages").and_then(|p| p.get(k)).and_then(Json::as_bool).unwrap_or(true);
    // Checked whole numbers in range (`valid`), else the default.
    let num = |k: &str, d: i64| o.get(k).and_then(Json::as_f64).map_or(d, |f| f as i64);
    Settings {
        account: page("account"),
        account_status: page("accountStatus"),
        live: o.get("programStatus").and_then(Json::as_str) != Some("paused"),
        exclude_tags: o
            .get("excludeTags")
            .and_then(Json::as_array)
            .map(|a| a.iter().filter_map(Json::as_str).map(|t| js_trim(t).to_string()).collect())
            .unwrap_or_default(),
        test_emails: o
            .get("testEmails")
            .and_then(Json::as_array)
            .map(|a| a.iter().filter_map(Json::as_str).map(|t| js_trim(t).to_lowercase()).collect())
            .unwrap_or_default(),
        points_per_100: num("pointsPer100", DEFAULTS.points_per_100),
        review_points: num("reviewPoints", DEFAULTS.review_points),
        birthday_points: num("birthdayPoints", DEFAULTS.birthday_points),
        expiry_months: num("expiryMonths", DEFAULTS.expiry_months),
    }
}

/// `programOpenTo`: no excluded tag, and a test account while the program is paused.
pub fn open_to(s: &Settings, email: Option<&str>, tags: &[String]) -> bool {
    let excluded: Vec<String> = s.exclude_tags.iter().map(|t| t.to_lowercase()).collect();
    if tags.iter().any(|t| excluded.contains(&t.to_lowercase())) {
        return false;
    }
    if !s.live {
        let email = js_trim(email.unwrap_or("")).to_lowercase();
        return !email.is_empty() && s.test_emails.contains(&email);
    }
    true
}

// ---- The card's arithmetic ----

/// A reward as the member sees it: what `nextRewardOf` reads.
#[derive(Clone, Debug, PartialEq)]
pub struct Offer {
    pub kind: String,
    pub points_cost: i64,
    pub min_points: Option<i64>,
    /// `rewardBlock`: `tier`, `sold_out`, `already_redeemed`, `points`, or none.
    pub block: Option<String>,
}

/// `rewardCost`.
fn reward_cost(r: &Offer) -> i64 {
    if r.kind == "custom_amount_off" {
        r.points_cost.max(r.min_points.unwrap_or(0))
    } else {
        r.points_cost
    }
}

/// `nextRewardOf(rewards, points)`: the count when it is `available`, else 0.
pub fn ready_count(rewards: &[Offer], points: i64) -> usize {
    rewards.iter().filter(|r| r.block.is_none() && reward_cost(r) <= points).count()
}

/// `pointsWorthPaise` at `POINT_PAISE`.
pub fn worth_paise(points: i64) -> i64 {
    if points <= 0 {
        0
    } else {
        points * POINT_PAISE
    }
}

/// `n.toLocaleString('en-IN')` for a whole number: `1,00,000`.
pub fn en_in(n: i64) -> String {
    let digits = n.unsigned_abs().to_string();
    let (head, last3) = digits.split_at(digits.len().saturating_sub(3));
    let mut groups: Vec<&str> = Vec::new();
    let mut rest = head;
    while rest.len() > 2 {
        let (a, b) = rest.split_at(rest.len() - 2);
        groups.push(b);
        rest = a;
    }
    if !rest.is_empty() {
        groups.push(rest);
    }
    groups.reverse();
    let mut out = if n < 0 { "-".to_string() } else { String::new() };
    for g in groups {
        out.push_str(g);
        out.push(',');
    }
    out.push_str(last3);
    out
}

/// The card's inputs: the member's points and the rewards they are offered.
#[derive(Clone, Debug, PartialEq)]
pub struct Status {
    pub points: i64,
    pub rewards: Vec<Offer>,
}

// ---- Points (`pointsSummary`) ----

/// One store credit line, as `openLots` reads it.
pub struct CreditLine {
    pub id: Uuid,
    pub amount: i64,
    pub kind: String,
    pub expires_ms: Option<i64>,
    pub expired_entry: Option<Uuid>,
}

/// `openLots`: what is left of each dated credit (a debit spends the soonest first; an expiry
/// line empties the one it names). Lots with nothing left are dropped.
pub fn open_lots(lines: &[CreditLine]) -> Vec<(Uuid, i64, i64)> {
    // (entry id, expires ms, paise left)
    let mut lots: Vec<(Uuid, i64, i64)> = Vec::new();
    for l in lines {
        if l.amount > 0 {
            if let Some(e) = l.expires_ms {
                lots.push((l.id, e, l.amount));
            }
            continue;
        }
        if l.kind == "expiry" {
            if let Some(x) = l.expired_entry {
                if let Some(lot) = lots.iter_mut().find(|lot| lot.0 == x) {
                    lot.2 = (lot.2 + l.amount).max(0);
                }
                continue;
            }
        }
        let mut left = -l.amount;
        let mut order: Vec<usize> = (0..lots.len()).filter(|&i| lots[i].2 > 0).collect();
        order.sort_by_key(|&i| lots[i].1);
        for i in order {
            if left <= 0 {
                break;
            }
            let take = left.min(lots[i].2);
            lots[i].2 -= take;
            left -= take;
        }
    }
    lots.retain(|l| l.2 > 0);
    lots
}

/// `backedPointsSummary(...).points`: the `loyalty` lines left (unexpired at `now_ms`) plus the
/// never-expiring ones as given, capped by the spendable balance, in whole points.
pub fn backed_points(lines: &[CreditLine], spendable: i64, now_ms: i64) -> i64 {
    let loyalty: Vec<Uuid> = lines.iter().filter(|l| l.kind == "loyalty" && l.amount > 0).map(|l| l.id).collect();
    let lot_paise: i64 = open_lots(lines).iter().filter(|l| loyalty.contains(&l.0) && l.1 > now_ms).map(|l| l.2).sum();
    let never: i64 = lines.iter().filter(|l| l.kind == "loyalty" && l.amount > 0 && l.expires_ms.is_none()).map(|l| l.amount).sum();
    spendable.min(lot_paise + never).max(0).div_euclid(POINT_PAISE)
}

/// One ledger-only line (`credited`, not on the store credit balance).
pub struct LedgerLine {
    pub id: String,
    pub points: i64,
    pub source: String,
    pub earn_key: Option<String>,
    pub created_ms: i64,
    pub expires_ms: Option<i64>,
}

/// `replayLedgerLots(lines, now)`: the points left of each ledger-only credit, summed.
pub fn ledger_points(lines: &[LedgerLine], now_ms: i64) -> i64 {
    ledger_lots(lines, now_ms).iter().map(|l| l.0).sum()
}

/// `replayLedgerLots(lines, now)`: each ledger-only credit still open, as (points left, expires ms).
pub fn ledger_lots(lines: &[LedgerLine], now_ms: i64) -> Vec<(i64, Option<i64>)> {
    let mut sorted: Vec<&LedgerLine> = lines.iter().collect();
    sorted.sort_by(|a, b| a.created_ms.cmp(&b.created_ms).then_with(|| a.id.cmp(&b.id)));
    // (entry id, points left, expires ms)
    let mut lots: Vec<(&str, i64, Option<i64>)> = Vec::new();
    for line in sorted {
        if line.points > 0 {
            lots.push((&line.id, line.points, line.expires_ms));
            continue;
        }
        if line.source == "expiry" {
            if let Some(target) = line.earn_key.as_deref().and_then(|k| k.strip_prefix("expiry:")) {
                if let Some(lot) = lots.iter_mut().find(|l| l.0 == target) {
                    lot.1 = (lot.1 + line.points).max(0);
                }
                continue;
            }
        }
        let mut owed = -line.points;
        let mut alive: Vec<usize> = (0..lots.len()).filter(|&i| lots[i].1 > 0 && lots[i].2.is_none_or(|e| e > line.created_ms)).collect();
        alive.sort_by_key(|&i| lots[i].2.unwrap_or(i64::MAX));
        for i in alive {
            if owed <= 0 {
                break;
            }
            let take = owed.min(lots[i].1);
            lots[i].1 -= take;
            owed -= take;
        }
    }
    lots.iter().filter(|l| l.1 > 0 && l.2.is_none_or(|e| e > now_ms)).map(|l| (l.1, l.2)).collect()
}

// ---- Data ----

/// The points card's inputs for this shopper (`Ok(None)`: no card), or why Next draws the page.
pub async fn status(tx: &Tx<'_>, customer: Uuid, s: &Settings) -> Result<Result<Option<Status>, &'static str>, AnyErr> {
    if !(s.account_status && s.live) {
        return Ok(Ok(None));
    }
    // `canUseProgram`: a real, not erased or merged record without an excluded tag.
    let rows = tx.query("select tags, anonymised_at is not null or merged_into_id is not null from customer where id = $1", &[&customer]).await?;
    let Some(c) = rows.first() else { return Ok(Ok(None)) };
    if c.get::<_, bool>(1) {
        return Ok(Ok(None));
    }
    let excluded: Vec<String> = s.exclude_tags.iter().map(|t| t.to_lowercase()).collect();
    if c.get::<_, Vec<String>>(0).iter().any(|t| excluded.contains(&t.to_lowercase())) {
        return Ok(Ok(None));
    }
    // `ensureMember`: React makes the row here; Rust only reads.
    let member = tx.query("select tier_id from loyalty_member where customer_id = $1", &[&customer]).await?;
    let Some(m) = member.first() else { return Ok(Err("account:loyalty-member")) };
    let tier: Option<Uuid> = m.get(0);

    let now_ms: i64 = tx.query("select floor(extract(epoch from now()) * 1000)::int8", &[]).await?[0].get(0);
    let credit: Vec<CreditLine> = tx
        .query(
            "select id, amount_paise::int8, kind::text, floor(extract(epoch from expires_at) * 1000)::int8, expired_entry_id \
             from store_credit_entry where customer_id = $1 order by id asc",
            &[&customer],
        )
        .await?
        .iter()
        .map(|r| CreditLine { id: r.get(0), amount: r.get(1), kind: r.get(2), expires_ms: r.get(3), expired_entry: r.get(4) })
        .collect();
    let spendable = crate::actions::checkout::store_credit::spendable(&WTx::over(tx.client(), tx.store), customer).await?;
    let ledger: Vec<LedgerLine> = tx
        .query(
            "select id::text, points::int8, source, earn_key, floor(extract(epoch from created_at) * 1000)::int8, \
               floor(extract(epoch from expires_at) * 1000)::int8 \
             from loyalty_entry where customer_id = $1 and status = 'credited' and store_credit_entry_id is null \
             order by created_at asc, id asc",
            &[&customer],
        )
        .await?
        .iter()
        .map(|r| LedgerLine { id: r.get(0), points: r.get(1), source: r.get(2), earn_key: r.get(3), created_ms: r.get(4), expires_ms: r.get(5) })
        .collect();
    let points = backed_points(&credit, spendable, now_ms) + ledger_points(&ledger, now_ms);

    // `listRewards({ activeOnly: true })` with a price, each with its `rewardBlock`.
    let rewards = tx
        .query(
            "select id, type, points_cost::int8, min_points::int8, max_points::int8, min_tier_id, usage_limit::int8, used_count::int8, once_per_customer \
             from loyalty_reward where active = true and points_cost > 0 order by position asc, created_at asc, id asc",
            &[],
        )
        .await?;
    let mut tier_ids: Vec<Uuid> = rewards.iter().filter_map(|r| r.get::<_, Option<Uuid>>(5)).collect();
    tier_ids.extend(tier);
    let thresholds: HashMap<Uuid, i64> = if tier_ids.is_empty() {
        HashMap::new()
    } else {
        tx.query("select id, threshold::int8 from loyalty_tier where id = any($1)", &[&tier_ids]).await?.iter().map(|r| (r.get(0), r.get(1))).collect()
    };
    let mut offers = Vec::with_capacity(rewards.len());
    for r in &rewards {
        let id: Uuid = r.get(0);
        let kind: String = r.get(1);
        let cost_each: i64 = r.get(2);
        let min_points: Option<i64> = r.get(3);
        let max_points: Option<i64> = r.get(4);
        let min_tier: Option<Uuid> = r.get(5);
        let usage_limit: Option<i64> = r.get(6);
        let used: i64 = r.get(7);
        let once: bool = r.get(8);
        let mut block: Option<&str> = None;
        if let Some(need_id) = min_tier {
            let need = thresholds.get(&need_id);
            let have = tier.and_then(|t| thresholds.get(&t));
            if need.is_some_and(|n| have.is_none_or(|h| h < n)) {
                block = Some("tier");
            }
        }
        if block.is_none() && usage_limit.is_some_and(|l| used >= l) {
            block = Some("sold_out");
        }
        if block.is_none() && once {
            let n = tx
                .query("select 1 from loyalty_redemption where reward_id = $1 and customer_id = $2 and status <> 'cancelled' limit 1", &[&id, &customer])
                .await?;
            if !n.is_empty() {
                block = Some("already_redeemed");
            }
        }
        // `rewardPrice(r, custom ? minPoints ?? pointsCost : null)?.cost ?? pointsCost`.
        let cost = if kind == "custom_amount_off" {
            let want = min_points.unwrap_or(cost_each);
            let fits = cost_each > 0 && want != 0 && want % cost_each == 0 && min_points.is_none_or(|m| want >= m) && max_points.is_none_or(|m| want <= m);
            if fits {
                want
            } else {
                cost_each
            }
        } else {
            cost_each
        };
        if block.is_none() && points < cost {
            block = Some("points");
        }
        offers.push(Offer { kind, points_cost: cost_each, min_points, block: block.map(str::to_string) });
    }
    Ok(Ok(Some(Status { points, rewards: offers })))
}
