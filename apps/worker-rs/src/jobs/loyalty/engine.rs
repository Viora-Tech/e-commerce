//! The loyalty engine steps the hourly sweep runs, copied from packages/core/src/loyalty:
//! member.ts (`ensureMember`, `lockMember`, `canUseProgram`), rules.ts (`ruleByType`,
//! `rulePoints`, `orderEarnConfig`, `ensureEarnRules`), order-base.ts (`orderPointsBase`),
//! earn-terms.ts (`earnTermsNow`, `orderPointsUnder`, `rateFor`, `termsOfEntry`), earn.ts
//! (`duePointEntryIds`, `creditDueEntry`), extras.ts (review and birthday points), grants.ts
//! (`grantRule`, `grantAnniversaryPoints`), referrals.ts (`completeDueReferrals`), expiry.ts
//! (`recordExpiredPoints`), redemption-use.ts (`codeInUse`, `reopenRedemptions`), redeem.ts
//! (`grantFreeReward`, `expireRedemptions`), notify.ts (the queue and the two expiry emails),
//! tiers.ts (`recalcTier`, `recalcTiersBatch`) and daily.ts (`runLoyaltySweepSteps`).
//!
//! Same SQL effects as TS, step for step and in the same order (tools/parity case `loyalty-points`).
//! Ids are uuidv7 made here, as `newId` makes them in TS.

use super::points::{self, day_key, ms, last_day, ledger_lots, replay_ledger_lots, store_zone, Change, LedgerLine};
use super::settings::{birthdays_on, boosted_points, json_number, order_spend_tags, points_expiry_at, points_for_paise, program_open_to, Settings, POINTS_EXPIRY_NOTICE_DAYS, POINT_PAISE, REVIEW_LOOKBACK_DAYS, REWARD_EXPIRY_NOTICE_DAYS};
use crate::db::Cached;
use crate::jobs::affiliates::js_round;
use chrono::{DateTime, Duration, Utc};
use deadpool_postgres::Transaction;
use serde_json::{json, Value as Json};
use uuid::Uuid;

const DAY_MS: i64 = 86_400_000;
const YEAR_MS: i64 = 365 * DAY_MS;
const GRANT_BATCH: i64 = 200;
/// No 0/O, 1/I/L: codes are read aloud and typed from a phone.
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/// JS `str.slice(0, n)` (UTF-16 units).
fn slice(s: &str, n: usize) -> String {
    let mut units = 0;
    let mut out = String::new();
    for c in s.chars() {
        units += c.len_utf16();
        if units > n {
            break;
        }
        out.push(c);
    }
    out
}

// ---- members ---------------------------------------------------------------------------------

/// `newReferralCode`: 8 random characters.
pub fn new_referral_code() -> String {
    let bytes = Uuid::new_v4();
    bytes.as_bytes()[..8].iter().map(|b| CODE_ALPHABET[(*b as usize) % CODE_ALPHABET.len()] as char).collect()
}

pub struct Member {
    pub id: Uuid,
    pub tier_id: Option<Uuid>,
}

/// `ensureMember`: the member row, made (joined now) when missing.
pub async fn ensure_member(tx: &Transaction<'_>, store: Uuid, customer: Uuid, now: DateTime<Utc>) -> anyhow::Result<Member> {
    for _ in 0..5 {
        if let Some(r) = tx.q_opt("select id, tier_id from loyalty_member where customer_id = $1", &[&customer]).await? {
            return Ok(Member { id: r.get(0), tier_id: r.get(1) });
        }
        tx.exec(
            "insert into loyalty_member (id, store_id, customer_id, referral_code, joined_at, created_at) values ($1, $2, $3, $4, $5, $5) on conflict do nothing",
            &[&Uuid::now_v7(), &store, &customer, &new_referral_code(), &now],
        )
        .await?;
    }
    anyhow::bail!("Could not make a loyalty member row")
}

/// `lockMember`.
pub async fn lock_member(tx: &Transaction<'_>, store: Uuid, customer: Uuid, now: DateTime<Utc>) -> anyhow::Result<Member> {
    ensure_member(tx, store, customer, now).await?;
    let r = tx
        .q_opt("select id, tier_id from loyalty_member where customer_id = $1 for update", &[&customer])
        .await?
        .ok_or_else(|| anyhow::anyhow!("Loyalty member row vanished"))?;
    Ok(Member { id: r.get(0), tier_id: r.get(1) })
}

/// `canUseProgram`.
pub async fn can_use_program(tx: &Transaction<'_>, customer: Uuid, s: &Settings) -> anyhow::Result<bool> {
    let Some(c) = tx.q_opt("select email, tags, anonymised_at, merged_into_id from customer where id = $1", &[&customer]).await? else {
        return Ok(false);
    };
    let anonymised: Option<DateTime<Utc>> = c.get(2);
    let merged: Option<Uuid> = c.get(3);
    if anonymised.is_some() || merged.is_some() {
        return Ok(false);
    }
    let email: Option<String> = c.get(0);
    let tags: Vec<String> = c.get(1);
    Ok(program_open_to(s, email.as_deref(), &tags))
}

// ---- rules -----------------------------------------------------------------------------------

pub struct Rule {
    pub id: Uuid,
    pub points: i64,
    pub enabled: bool,
    pub settings: Json,
}

/// `ruleByType(ctx, type)` (key '').
pub async fn rule_by_type(tx: &Transaction<'_>, kind: &str) -> anyhow::Result<Option<Rule>> {
    let row = tx.q_opt("select id, points, enabled, settings from loyalty_earn_rule where type = $1 and key = ''", &[&kind]).await?;
    Ok(row.map(|r| Rule { id: r.get(0), points: r.get::<_, i32>(1) as i64, enabled: r.get(2), settings: r.get(3) }))
}

/// `rulePoints`: the rule's points when on (0 off), or the v1 number while there is no rule.
pub async fn rule_points(tx: &Transaction<'_>, kind: &str, fallback: i64) -> anyhow::Result<(i64, Option<Uuid>)> {
    Ok(match rule_by_type(tx, kind).await? {
        None => (fallback, None),
        Some(r) => (if r.enabled { r.points } else { 0 }, Some(r.id)),
    })
}

/// `ensureEarnRules`: v1 numbers into three rules for a store that has none.
pub async fn ensure_earn_rules(tx: &Transaction<'_>, store: Uuid, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<bool> {
    let n: i32 = tx.q_one("select count(*)::int from loyalty_earn_rule", &[]).await?.get(0);
    if n > 0 {
        return Ok(false);
    }
    let rules = [
        ("order_spend", s.points_per_100, 0, json!({ "excludeProductTags": [] })),
        ("product_review", s.review_points, 1, json!({})),
        ("birthday", s.birthday_points, 2, json!({})),
    ];
    let (mut ids, mut kinds, mut pts, mut on, mut pos, mut sets) = (vec![], vec![], vec![], vec![], vec![], vec![]);
    for (kind, points, position, settings) in rules {
        ids.push(Uuid::now_v7());
        kinds.push(kind.to_string());
        pts.push(points as i32);
        on.push(points > 0);
        pos.push(position);
        sets.push(settings);
    }
    let made = tx
        .q(
            "insert into loyalty_earn_rule (id, store_id, type, key, points, enabled, position, settings, created_at, updated_at) \
             select i, $2, t, '', p, e, o, s, $8, $8 from unnest($1::uuid[], $3::text[], $4::int[], $5::bool[], $6::int[], $7::jsonb[]) as x(i, t, p, e, o, s) \
             on conflict do nothing returning id",
            &[&ids, &store, &kinds, &pts, &on, &pos, &sets, &now],
        )
        .await?;
    Ok(!made.is_empty())
}

// ---- what an order earns ---------------------------------------------------------------------

/// The earning rule an order entry is worked out under (`LoyaltyEarnTerms`), kept as written.
#[derive(Clone, Debug)]
pub struct Terms {
    pub rate: f64,
    pub include_shipping: bool,
    /// Only `false` takes GST out (`includeTaxes === false`).
    pub include_taxes: Option<bool>,
    pub exclude_tags: Vec<String>,
    pub raw: Json,
}

impl Terms {
    fn from_json(raw: Json) -> Terms {
        Terms {
            rate: raw.get("pointsPer100").and_then(Json::as_f64).unwrap_or(f64::NAN),
            include_shipping: raw.get("includeShipping").and_then(Json::as_bool).unwrap_or(false),
            include_taxes: raw.get("includeTaxes").and_then(Json::as_bool),
            exclude_tags: raw.get("excludeTags").and_then(Json::as_array).map(|a| a.iter().filter_map(Json::as_str).map(String::from).collect()).unwrap_or_default(),
            raw,
        }
    }
    fn with_rate(&self, rate: f64) -> Terms {
        let mut raw = self.raw.clone();
        raw["pointsPer100"] = json_number(rate);
        Terms { rate, raw, ..self.clone() }
    }
}

#[derive(Default)]
pub struct BaseOpts {
    pub include_shipping: bool,
    pub include_taxes: Option<bool>,
    pub exclude_tags: Vec<String>,
    pub refunds_by: Option<DateTime<Utc>>,
}

impl From<&Terms> for BaseOpts {
    fn from(t: &Terms) -> Self {
        BaseOpts { include_shipping: t.include_shipping, include_taxes: t.include_taxes, exclude_tags: t.exclude_tags.clone(), refunds_by: None }
    }
}

pub struct Base {
    pub base_paise: i64,
    pub earns: bool,
}

/// `orderPointsBase`.
pub async fn order_points_base(tx: &Transaction<'_>, order: Uuid, o: &BaseOpts) -> anyhow::Result<Option<Base>> {
    let Some(r) = tx
        .q_opt(
            "select number, customer_id, status, payment_status, fulfillment_status, payment_method, is_test, imported_from, discount_paise, \
             payment_adjustment_paise, shipping_paise, tax_paise, total_paise, carried_over_paise from \"order\" where id = $1",
            &[&order],
        )
        .await?
    else {
        return Ok(None);
    };
    let lines = tx
        .q_one(
            "select coalesce(sum(ol.quantity * ol.unit_price_paise) filter (where not ol.gift_card), 0)::int, \
             coalesce(sum(ol.quantity * ol.unit_price_paise) filter (where not ol.gift_card and not (cardinality($2::text[]) > 0 and coalesce(p.tags, '{}') && $2::text[])), 0)::int \
             from order_line ol left join variant v on v.id = ol.variant_id left join product p on p.id = v.product_id where ol.order_id = $1",
            &[&order, &o.exclude_tags],
        )
        .await?;
    let credit: i32 = tx
        .q_one("select coalesce(sum(amount_paise), 0)::int from payment where order_id = $1 and provider = 'store_credit' and status = 'captured'", &[&order])
        .await?
        .get(0);
    let back: i32 = tx
        .q_one(
            "select coalesce(sum(r.amount_paise), 0)::int from refund r join payment p on p.id = r.payment_id \
             where r.order_id = $1 and r.status in ('processed', 'manual') and p.refund_needed = false and ($2::timestamptz is null or r.created_at <= $2)",
            &[&order, &o.refunds_by],
        )
        .await?
        .get(0);
    let int = |i: usize| r.get::<_, i32>(i) as i64;
    let all_goods = lines.get::<_, i32>(0) as f64;
    let eligible = lines.get::<_, i32>(1) as i64;
    let share = if all_goods > 0.0 { eligible as f64 / all_goods } else { 0.0 };
    let off = int(8) + (-int(9)).max(0);
    let mut goods = eligible - js_round(off as f64 * share);
    if o.include_shipping {
        goods += int(10);
    }
    if o.include_taxes == Some(false) {
        goods -= js_round(int(11) as f64 * share);
    }
    let base_paise = (goods - credit as i64 - back as i64).max(0);
    let customer: Option<Uuid> = r.get(1);
    let status: String = r.get(2);
    let payment_status: String = r.get(3);
    let fulfillment: String = r.get(4);
    let method: Option<String> = r.get(5);
    let imported: Option<String> = r.get(7);
    let carried: Option<i32> = r.get(13);
    let paid = method.as_deref() == Some("cod") || payment_status == "paid" || payment_status == "partially_refunded";
    let mut earns = customer.is_some() && !r.get::<_, bool>(6) && imported.is_none_or(|i| i.is_empty()) && status != "cancelled" && status != "draft";
    if earns && fulfillment == "returned" {
        earns = swapped_not_returned(tx, order).await?;
    }
    earns = earns && carried.is_none_or(|c| (c as i64) < int(12)) && paid;
    Ok(Some(Base { base_paise, earns }))
}

/// `swappedNotReturned`: every received return of the order is an exchange that stayed one.
async fn swapped_not_returned(tx: &Transaction<'_>, order: Uuid) -> anyhow::Result<bool> {
    let rows = tx.q("select kind, resolution from return_request where order_id = $1 and status in ('received', 'resolved')", &[&order]).await?;
    Ok(!rows.is_empty()
        && rows.iter().all(|r| {
            let kind: String = r.get(0);
            let resolution: Option<String> = r.get(1);
            kind == "exchange" && resolution.as_deref().unwrap_or("exchange") == "exchange"
        }))
}

/// `earnTermsNow`: today's order rule as terms, and its rule id.
pub async fn earn_terms_now(tx: &Transaction<'_>, s: &Settings) -> anyhow::Result<(Terms, Option<Uuid>)> {
    let (rate, tags, rule) = match rule_by_type(tx, "order_spend").await? {
        None => (s.points_per_100, vec![], None),
        Some(r) => (if r.enabled { r.points } else { 0 }, order_spend_tags(Some(&r.settings)), Some(r.id)),
    };
    let raw = json!({ "pointsPer100": rate, "includeShipping": s.include_shipping, "includeTaxes": s.include_taxes, "excludeTags": tags });
    Ok((Terms::from_json(raw), rule))
}

fn boosted(base: i64, rate: f64, mbp: Option<i64>, bonus: Option<i64>) -> i64 {
    boosted_points(points_for_paise(base, rate), mbp.unwrap_or(10_000), bonus.unwrap_or(0))
}

/// `rateFor`. Pure.
pub fn rate_for(points: i64, base: i64, mbp: Option<i64>, bonus: Option<i64>, today: f64, exact: bool) -> Option<f64> {
    if base <= 0 {
        return None;
    }
    if boosted(base, today, mbp, bonus) == points {
        return Some(today);
    }
    let mut whole: Vec<f64> = (1..=100).map(|r| r as f64).filter(|r| boosted(base, *r, mbp, bonus) == points).collect();
    whole.sort_by(|a, b| (a - today).abs().partial_cmp(&(b - today).abs()).unwrap_or(std::cmp::Ordering::Equal));
    if let Some(r) = whole.first() {
        return Some(*r);
    }
    if exact {
        return None;
    }
    let multiplier = mbp.unwrap_or(10_000) as f64 / 10_000.0;
    let before = if multiplier > 0.0 { ((points - bonus.unwrap_or(0)) as f64 / multiplier).ceil() } else { 0.0 };
    (before > 0.0).then(|| ((before * 10_000.0) / base as f64) * (1.0 + 1e-9))
}

pub struct Entry {
    pub id: Uuid,
    pub customer: Uuid,
    pub source: String,
    pub status: String,
    pub points: i64,
    pub order: Option<Uuid>,
    pub reason: String,
    pub earn_key: Option<String>,
    pub available_at: DateTime<Utc>,
    pub credited_at: Option<DateTime<Utc>>,
    pub multiplier_bp: Option<i64>,
    pub bonus_points: Option<i64>,
    pub earn_terms: Option<Json>,
}

/// `termsOfEntry` (a waiting entry: no refund is being handled in the sweep).
async fn terms_of_entry(tx: &Transaction<'_>, e: &Entry, s: &Settings) -> anyhow::Result<Terms> {
    if let Some(t) = &e.earn_terms {
        return Ok(Terms::from_json(t.clone()));
    }
    let (terms, _) = earn_terms_now(tx, s).await?;
    let Some(order) = e.order else { return Ok(terms) };
    let credited = e.status == "credited";
    let mut opts = BaseOpts::from(&terms);
    if credited {
        opts.refunds_by = e.credited_at;
    }
    let then = order_points_base(tx, order, &opts).await?;
    let exact = !credited && terms.rate > 0.0;
    let rate = rate_for(e.points, then.map(|b| b.base_paise).unwrap_or(0), e.multiplier_bp, e.bonus_points, terms.rate, exact);
    Ok(match rate {
        None => terms,
        Some(r) => terms.with_rate(r),
    })
}

// ---- the emails queue ------------------------------------------------------------------------

/// `queueLoyaltyEmail`: once per customer and key. True when it was new.
pub async fn queue_email(tx: &Transaction<'_>, store: Uuid, customer: Uuid, template: &str, dedupe: &str, data: Json, now: DateTime<Utc>) -> anyhow::Result<bool> {
    let rows = tx
        .q(
            "insert into loyalty_notification (id, store_id, customer_id, template, dedupe_key, data, created_at) values ($1, $2, $3, $4, $5, $6, $7) \
             on conflict do nothing returning id",
            &[&Uuid::now_v7(), &store, &customer, &template, &slice(dedupe, 200), &data, &now],
        )
        .await?;
    Ok(!rows.is_empty())
}

// ---- crediting -------------------------------------------------------------------------------

/// `duePointEntryIds`: pending entries whose time has come, oldest first.
pub async fn due_entry_ids(tx: &Transaction<'_>, now: DateTime<Utc>) -> anyhow::Result<Vec<Uuid>> {
    let rows = tx.q("select id from loyalty_entry where status = 'pending' and available_at <= $1 order by available_at asc limit 200", &[&now]).await?;
    Ok(rows.iter().map(|r| r.get(0)).collect())
}

const ENTRY_COLS: &str = "id, customer_id, source, status, points, order_id, reason, earn_key, available_at, credited_at, multiplier_bp, bonus_points, earn_terms";

fn entry_of(r: &tokio_postgres::Row) -> Entry {
    let earn_terms: Option<Json> = r.get(12);
    Entry {
        id: r.get(0),
        customer: r.get(1),
        source: r.get(2),
        status: r.get(3),
        points: r.get::<_, i32>(4) as i64,
        order: r.get(5),
        reason: r.get(6),
        earn_key: r.get(7),
        available_at: ms(r.get(8)),
        credited_at: r.get::<_, Option<DateTime<Utc>>>(9).map(ms),
        multiplier_bp: r.get::<_, Option<i32>>(10).map(i64::from),
        bonus_points: r.get::<_, Option<i32>>(11).map(i64::from),
        earn_terms: earn_terms.filter(|t| !t.is_null()),
    }
}

/// What `creditDueEntry` did.
#[derive(Debug, PartialEq)]
pub enum Credit {
    Credited,
    Cancelled,
    Skipped,
}

/// `creditDueEntry`.
pub async fn credit_due_entry(tx: &Transaction<'_>, store: Uuid, entry: Uuid, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<Credit> {
    let row = tx.q_opt(&format!("select {ENTRY_COLS} from loyalty_entry where id = $1 for update"), &[&entry]).await?;
    let Some(e) = row.as_ref().map(entry_of) else { return Ok(Credit::Skipped) };
    if e.status != "pending" || e.available_at > now {
        return Ok(Credit::Skipped);
    }
    let mut points = e.points;
    let mut earn_terms = e.earn_terms.clone();
    if let (true, Some(order)) = (e.source == "order", e.order) {
        let terms = terms_of_entry(tx, &e, s).await?;
        let base = order_points_base(tx, order, &BaseOpts::from(&terms)).await?;
        points = match base {
            Some(b) if b.earns => boosted(b.base_paise, terms.rate, e.multiplier_bp, e.bonus_points),
            _ => 0,
        };
        earn_terms = Some(terms.raw);
    } else if let Some(order) = e.order {
        let base = order_points_base(tx, order, &BaseOpts::default()).await?;
        if !base.is_some_and(|b| b.earns) {
            points = 0;
        }
    }
    if points <= 0 {
        tx.exec("update loyalty_entry set status = 'cancelled' where id = $1", &[&e.id]).await?;
        return Ok(Credit::Cancelled);
    }
    lock_member(tx, store, e.customer, now).await?;
    let mut sc_entry: Option<Uuid> = None;
    let mut expires_at = points_expiry_at(now, s.expiry_months);
    if s.points_as_store_credit {
        let (line, exp) = points::credit_points(tx, store, e.customer, points, &e.reason, e.order, s, now).await?;
        sc_entry = Some(line);
        expires_at = exp;
    }
    tx.exec(
        "update loyalty_entry set status = 'credited', points = $2, earn_terms = $3, credited_at = $4, store_credit_entry_id = $5, expires_at = $6 where id = $1",
        &[&e.id, &(points as i32), &earn_terms, &now, &sc_entry, &expires_at],
    )
    .await?;
    recalc_tier(tx, store, e.customer, s, now).await?;
    let dedupe = format!("earned:{}", e.id);
    if e.source == "birthday" {
        queue_email(tx, store, e.customer, "loyalty_birthday", &dedupe, json!({ "points": points }), now).await?;
    } else if !e.earn_key.as_deref().is_some_and(|k| k.starts_with("visit:") || k.starts_with("streak:")) {
        let balance = points::summary(tx, store, e.customer, 0, now).await?.points;
        let data = json!({ "points": points, "balancePoints": balance, "reason": e.reason });
        queue_email(tx, store, e.customer, "loyalty_points_earned", &dedupe, data, now).await?;
    }
    Ok(Credit::Credited)
}

// ---- review, birthday and rule points --------------------------------------------------------

async fn insert_pending(tx: &Transaction<'_>, store: Uuid, customer: Uuid, source: &str, points: i64, rule: Option<Uuid>, product: Option<Uuid>, year: Option<i32>, reason: &str, now: DateTime<Utc>) -> anyhow::Result<bool> {
    let rows = tx
        .q(
            "insert into loyalty_entry (id, store_id, customer_id, source, status, points, rule_id, product_id, year, reason, available_at) \
             values ($1, $2, $3, $4, 'pending', $5, $6, $7, $8, $9, $10) on conflict do nothing returning id",
            &[&Uuid::now_v7(), &store, &customer, &source, &(points as i32), &rule, &product, &year, &reason, &now],
        )
        .await?;
    Ok(!rows.is_empty())
}

/// `grantReviewPoints`.
pub async fn grant_review_points(tx: &Transaction<'_>, store: Uuid, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let (points, rule) = rule_points(tx, "product_review", s.review_points).await?;
    if points <= 0 {
        return Ok(0);
    }
    let since = now - Duration::days(REVIEW_LOOKBACK_DAYS);
    let rows = tx
        .q(
            "select distinct on (r.customer_id, r.product_id) r.customer_id, r.product_id, p.title \
             from review r join product p on p.id = r.product_id \
             where r.store_id = $1 and r.status = 'published' and r.source = 'storefront' and r.customer_id is not null and r.product_id is not null \
               and r.published_at > $2::timestamptz \
               and exists (select 1 from order_line ol join variant v on v.id = ol.variant_id join \"order\" o on o.id = ol.order_id \
                 where o.store_id = $1 and o.customer_id = r.customer_id and v.product_id = r.product_id and o.status <> 'cancelled' \
                   and o.fulfillment_status in ('delivered', 'partially_delivered')) \
               and not exists (select 1 from loyalty_entry le where le.store_id = $1 and le.source = 'review' \
                 and le.customer_id = r.customer_id and le.product_id = r.product_id) \
             limit $3",
            &[&store, &since, &GRANT_BATCH],
        )
        .await?;
    let mut made = 0;
    for r in rows {
        let (customer, product, title): (Uuid, Uuid, String) = (r.get(0), r.get(1), r.get(2));
        // rust-api-ok: one access check and insert per review, as TS (each once by unique index)
        if !can_use_program(tx, customer, s).await? {
            continue;
        }
        ensure_member(tx, store, customer, now).await?;
        let reason = slice(&format!("Points for reviewing {title}"), 200);
        if insert_pending(tx, store, customer, "review", points, rule, Some(product), None, &reason, now).await? {
            made += 1;
        }
    }
    Ok(made)
}

/// `grantBirthdayPoints`.
pub async fn grant_birthday_points(tx: &Transaction<'_>, store: Uuid, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let (points, rule) = rule_points(tx, "birthday", s.birthday_points).await?;
    if points <= 0 {
        return Ok(0);
    }
    let today = day_key(now, &store_zone(tx, store).await?)?;
    let year: i32 = today[0..4].parse()?;
    let days = birthdays_on(&today);
    let due = tx
        .q(
            "select c.id from customer c where c.birthday = any($1) and c.anonymised_at is null and c.merged_into_id is null \
             and not exists (select 1 from loyalty_entry le where le.customer_id = c.id and le.source = 'birthday' and le.year = $2) limit $3",
            &[&days, &year, &GRANT_BATCH],
        )
        .await?;
    let mut made = 0;
    for c in due {
        let customer: Uuid = c.get(0);
        // rust-api-ok: one access check and insert per customer, as TS (each once by unique index)
        if !can_use_program(tx, customer, s).await? {
            continue;
        }
        ensure_member(tx, store, customer, now).await?;
        if insert_pending(tx, store, customer, "birthday", points, rule, None, Some(year), &format!("Birthday points {year}"), now).await? {
            made += 1;
        }
    }
    Ok(made)
}

/// `grantRule`: the rule's points once for `earnKey`, credited straight away.
async fn grant_rule(tx: &Transaction<'_>, store: Uuid, customer: Uuid, rule: &Rule, earn_key: &str, reason: &str, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<bool> {
    if !rule.enabled || rule.points <= 0 {
        return Ok(false);
    }
    if !can_use_program(tx, customer, s).await? {
        return Ok(false);
    }
    ensure_member(tx, store, customer, now).await?;
    let row = tx
        .q_opt(
            "insert into loyalty_entry (id, store_id, customer_id, source, status, points, rule_id, earn_key, order_id, reason, available_at, created_at) \
             values ($1, $2, $3, 'rule', 'pending', $4, $5, $6, null, $7, $8, $8) on conflict do nothing returning id",
            &[&Uuid::now_v7(), &store, &customer, &(rule.points as i32), &rule.id, &earn_key, &slice(reason, 200), &now],
        )
        .await?;
    let Some(row) = row else { return Ok(false) };
    Box::pin(credit_due_entry(tx, store, row.get(0), s, now)).await?;
    Ok(true)
}

/// `grantAnniversaryPoints`.
async fn grant_anniversary_points(tx: &Transaction<'_>, store: Uuid, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let Some(rule) = rule_by_type(tx, "anniversary").await?.filter(|r| r.enabled && r.points > 0) else { return Ok(0) };
    let zone = store_zone(tx, store).await?;
    let today = day_key(now, &zone)?;
    let year: i32 = today[0..4].parse()?;
    let key = format!("anniversary:{year}");
    let due = tx
        .q(
            "select m.customer_id from loyalty_member m where to_char(m.joined_at at time zone $1, 'MM-DD') = any($2) \
             and extract(year from m.joined_at at time zone $1) < $3::int \
             and not exists (select 1 from loyalty_entry le where le.customer_id = m.customer_id and le.earn_key = $4) limit 200",
            &[&zone, &birthdays_on(&today), &year, &key],
        )
        .await?;
    let mut given = 0;
    for m in due {
        // rust-api-ok: one grant per member, as TS (once per year by the earn key)
        if grant_rule(tx, store, m.get(0), &rule, &key, &format!("Membership anniversary {year}"), s, now).await? {
            given += 1;
        }
    }
    Ok(given)
}

// ---- reward codes ----------------------------------------------------------------------------

pub struct Offer {
    pub kind: String,
    pub value: i64,
    pub product: Option<Uuid>,
    pub min_order: Option<i64>,
}

/// `discountShape`: (type, method, value, bxgy).
fn discount_shape(o: &Offer) -> (&'static str, &'static str, i64, Option<Json>) {
    match o.kind.as_str() {
        "percent_off" => ("order", "percent", o.value, None),
        "free_shipping" => ("shipping", "free_shipping", 0, None),
        "free_product" => {
            let ids: Vec<String> = o.product.map(|p| p.to_string()).into_iter().collect();
            let bxgy = json!({
                "buys": { "kind": "amount", "quantity": 0, "amountPaise": 1, "appliesTo": "products", "ids": ids },
                "gets": { "quantity": 1, "appliesTo": "products", "ids": ids },
                "maxUsesPerOrder": 1,
            });
            ("bxgy", "percent", 10_000, Some(bxgy))
        }
        _ => ("order", "fixed", o.value, None),
    }
}

/// `grantFreeReward` / `issueRedemption` with 0 points: a code (or store credit) given free.
async fn grant_free_reward(tx: &Transaction<'_>, store: Uuid, customer: Uuid, title: &str, offer: &Offer, days: Option<i64>, via: &str, reward: Option<Uuid>, now: DateTime<Utc>) -> anyhow::Result<Uuid> {
    let id = Uuid::now_v7();
    let (mut discount, mut code, mut expires_at, mut sc_entry) = (None::<Uuid>, None::<String>, None::<DateTime<Utc>>, None::<Uuid>);
    if offer.kind == "store_credit" {
        let reason = slice(&format!("Loyalty reward: {title}"), 200);
        let c = Change { customer, amount: offer.value, kind: "adjustment", reason: &reason, order: None, expires_at: None };
        sc_entry = Some(points::change_store_credit(tx, store, &c, now).await?);
    } else {
        let ends = days.filter(|d| *d != 0).map(|d| now + Duration::milliseconds(d * DAY_MS));
        let (kind, method, value, bxgy) = discount_shape(offer);
        let mut made = None;
        for _ in 0..5 {
            let c = format!("REWARD-{}", new_referral_code());
            // rust-api-ok: a retry on the rare clash of a random code, as TS
            let row = tx
                .q_opt(
                    "insert into discount (id, store_id, title, kind, code, type, method, value, bxgy, min_subtotal_paise, usage_limit, usage_per_customer, \
                     customer_eligibility, eligible_ids, starts_at, ends_at, status) \
                     values ($1, $2, $3, 'code', $4, $5, $6, $7, $8, $9, 1, 1, 'customers', $10, $11, $12, 'active') on conflict do nothing returning id",
                    &[
                        &Uuid::now_v7(),
                        &store,
                        &slice(&format!("Loyalty reward \u{b7} {title}"), 120),
                        &c,
                        &kind,
                        &method,
                        &(value as i32),
                        &bxgy,
                        &offer.min_order.map(|m| m as i32),
                        &json!([customer.to_string()]),
                        &now,
                        &ends,
                    ],
                )
                .await?;
            if let Some(r) = row {
                made = Some((r.get::<_, Uuid>(0), c));
                break;
            }
        }
        let (d, c) = made.ok_or_else(|| anyhow::anyhow!("Could not make a reward code"))?;
        discount = Some(d);
        code = Some(c);
        expires_at = ends;
    }
    let status = if offer.kind == "store_credit" { "used" } else { "issued" };
    let title = slice(title, 120);
    tx.exec(
        "insert into loyalty_redemption (id, store_id, customer_id, reward_id, reward_type, title, points, value, discount_id, code, store_credit_entry_id, status, via, expires_at, created_at) \
         values ($1, $2, $3, $4, $5, $6, 0, $7, $8, $9, $10, $11, $12, $13, $14)",
        &[&id, &store, &customer, &reward, &offer.kind, &title, &(offer.value as i32), &discount, &code, &sc_entry, &status, &via, &expires_at, &now],
    )
    .await?;
    let zone = store_zone(tx, store).await?;
    let last = expires_at.map(|e| last_day(e, &zone)).transpose()?;
    let data = json!({ "title": title, "points": 0, "code": code, "lastDay": last });
    queue_email(tx, store, customer, "loyalty_reward_redeemed", &format!("redeemed:{id}"), data, now).await?;
    Ok(id)
}

/// `expireRedemptions`: unused codes past their end.
async fn expire_redemptions(tx: &Transaction<'_>, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let rows = tx
        .q("update loyalty_redemption set status = 'expired' where status = 'issued' and expires_at is not null and expires_at <= $1 returning id", &[&now])
        .await?;
    Ok(rows.len() as i64)
}

/// `codeInUse`.
async fn code_in_use(tx: &Transaction<'_>, discount: Uuid) -> anyhow::Result<bool> {
    let used = tx.q_opt("select used_count from discount where id = $1", &[&discount]).await?.map(|r| r.get::<_, i32>(0)).unwrap_or(0);
    if used > 0 {
        return Ok(true);
    }
    let r = tx
        .q_opt(
            "select u.id from discount_usage u join \"order\" o on o.id = u.order_id where u.discount_id = $1 and (u.counted = true or o.status <> 'cancelled') limit 1",
            &[&discount],
        )
        .await?;
    Ok(r.is_some())
}

/// `reopenRedemptions` for the whole store.
async fn reopen_redemptions(tx: &Transaction<'_>, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let closed = tx
        .q(
            "select r.id, r.discount_id, r.expires_at from loyalty_redemption r join \"order\" o on o.id = r.order_id \
             where r.status = 'used' and r.discount_id is not null and o.status = 'cancelled' limit 200 for update of r",
            &[],
        )
        .await?;
    let mut opened = 0;
    for r in closed {
        let (id, discount, expires): (Uuid, Option<Uuid>, Option<DateTime<Utc>>) = (r.get(0), r.get(1), r.get::<_, Option<DateTime<Utc>>>(2).map(ms));
        let Some(discount) = discount else { continue };
        // rust-api-ok: one use check per code, as TS
        if code_in_use(tx, discount).await? {
            continue;
        }
        let status = if expires.is_some_and(|e| e <= now) { "expired" } else { "issued" };
        tx.exec("update loyalty_redemption set status = $2, order_id = null where id = $1", &[&id, &status]).await?;
        opened += 1;
    }
    Ok(opened)
}

// ---- referrals -------------------------------------------------------------------------------

async fn add_tag(tx: &Transaction<'_>, customer: Uuid, tag: &str, now: DateTime<Utc>) -> anyhow::Result<()> {
    if tag.is_empty() {
        return Ok(());
    }
    tx.exec(
        "update customer set tags = array_append(tags, $2), updated_at = $3 where id = $1 and not ($2 = any(tags))",
        &[&customer, &tag, &now],
    )
    .await?;
    Ok(())
}

/// `completeDueReferrals`.
async fn complete_due_referrals(tx: &Transaction<'_>, store: Uuid, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let due = tx.q("select id from loyalty_referral where status = 'friend_ordered' and available_at <= $1 limit 100", &[&now]).await?;
    let mut done = 0;
    let reward = &s.referrer_reward;
    for d in due {
        let id: Uuid = d.get(0);
        // rust-api-ok: each referral locked and finished on its own, as TS
        let Some(r) = tx.q_opt("select status, friend_order_id, referrer_id from loyalty_referral where id = $1 for update", &[&id]).await? else { continue };
        if r.get::<_, String>(0) != "friend_ordered" {
            continue;
        }
        let (friend_order, referrer): (Option<Uuid>, Uuid) = (r.get(1), r.get(2));
        let base = match friend_order {
            Some(o) => order_points_base(tx, o, &BaseOpts::default()).await?,
            None => None,
        };
        if !base.is_some_and(|b| b.earns && b.base_paise > 0) {
            tx.exec("update loyalty_referral set status = 'rejected', reject_reason = 'order_not_kept' where id = $1", &[&id]).await?;
            continue;
        }
        let mut redemption: Option<Uuid> = None;
        if reward.kind == "points" {
            let row = tx
                .q_opt(
                    "insert into loyalty_entry (id, store_id, customer_id, source, status, points, referral_id, earn_key, reason, available_at, created_at) \
                     values ($1, $2, $3, 'referral', 'pending', $4, $5, $6, 'Points for referring a friend', $7, $7) on conflict do nothing returning id",
                    &[&Uuid::now_v7(), &store, &referrer, &(reward.value as i32), &id, &format!("referral:{id}"), &now],
                )
                .await?;
            if let Some(row) = row {
                credit_due_entry(tx, store, row.get(0), s, now).await?;
            }
        } else {
            let offer = if reward.kind == "percent" {
                Offer { kind: "percent_off".into(), value: reward.value * 100, product: None, min_order: None }
            } else {
                Offer { kind: "amount_off".into(), value: reward.value, product: None, min_order: None }
            };
            redemption = Some(grant_free_reward(tx, store, referrer, "Thanks for referring a friend", &offer, Some(s.code_days), "referral", None, now).await?);
        }
        add_tag(tx, referrer, &s.referrer_tag, now).await?;
        tx.exec(
            "update loyalty_referral set status = 'completed', completed_at = $2, referrer_redemption_id = $3 where id = $1",
            &[&id, &now, &redemption],
        )
        .await?;
        done += 1;
    }
    Ok(done)
}

// ---- expired points --------------------------------------------------------------------------

/// `recordExpiredPoints`.
async fn record_expired_points(tx: &Transaction<'_>, store: Uuid, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let mut written = 0;
    let candidates = tx
        .q(
            "select distinct le.customer_id from loyalty_entry le where le.status = 'credited' and le.store_credit_entry_id is null and le.points > 0 \
             and le.expires_at <= $1 and not exists (select 1 from loyalty_entry x where x.store_id = le.store_id \
             and x.customer_id = le.customer_id and x.earn_key = 'expiry:' || le.id::text) limit 200",
            &[&now],
        )
        .await?;
    for c in candidates {
        let customer: Uuid = c.get(0);
        // rust-api-ok: each customer's ledger replayed on its own, as TS
        let lines: Vec<LedgerLine> = points::ledger_lines(tx, customer).await?;
        let open: Vec<Uuid> = ledger_lots(tx, customer, now).await?.iter().map(|l| l.entry_id).collect();
        for lot in lines.iter().filter(|l| l.points > 0 && l.expires_at.is_some_and(|e| e <= now) && !open.contains(&l.id)) {
            let Some(end) = lot.expires_at else { continue };
            let before: Vec<LedgerLine> = lines.iter().filter(|l| l.created_at < end).cloned().collect();
            let left = replay_ledger_lots(&before, end - Duration::milliseconds(1)).iter().find(|l| l.entry_id == lot.id).map(|l| l.remaining).unwrap_or(0);
            if left <= 0 {
                continue;
            }
            let rows = tx
                .q(
                    "insert into loyalty_entry (id, store_id, customer_id, source, status, points, earn_key, reason, available_at, credited_at, created_at) \
                     values ($1, $2, $3, 'expiry', 'credited', $4, $5, 'Points ran out', $6, $6, $6) on conflict do nothing returning id",
                    &[&Uuid::now_v7(), &store, &customer, &(-(left as i32)), &format!("expiry:{}", lot.id), &end],
                )
                .await?;
            written += rows.len() as i64;
        }
    }
    let lines = tx
        .q(
            "select e.id, e.customer_id, e.amount_paise, e.created_at from store_credit_entry e \
             join store_credit_entry credited_line on credited_line.id = e.expired_entry_id \
             where e.kind = 'expiry' and credited_line.kind = 'loyalty' and not exists (select 1 from loyalty_entry x where x.store_id = e.store_id \
             and x.customer_id = e.customer_id and x.earn_key = 'expiry:' || e.id::text) limit 200",
            &[],
        )
        .await?;
    for l in lines {
        let (id, customer, amount, at): (Uuid, Uuid, i32, DateTime<Utc>) = (l.get(0), l.get(1), l.get(2), ms(l.get(3)));
        let pts = js_round(amount as f64 / POINT_PAISE as f64);
        if pts >= 0 {
            continue;
        }
        // rust-api-ok: one entry per expired store credit line, as TS (once by the earn key)
        let rows = tx
            .q(
                "insert into loyalty_entry (id, store_id, customer_id, source, status, points, earn_key, store_credit_entry_id, reason, available_at, credited_at, created_at) \
                 values ($1, $2, $3, 'expiry', 'credited', $4, $5, $6, 'Points ran out', $7, $7, $7) on conflict do nothing returning id",
                &[&Uuid::now_v7(), &store, &customer, &(pts as i32), &format!("expiry:{id}"), &id, &at],
            )
            .await?;
        written += rows.len() as i64;
    }
    Ok(written)
}

// ---- expiry emails ---------------------------------------------------------------------------

/// `queuePointsExpiryEmails`.
async fn queue_points_expiry_emails(tx: &Transaction<'_>, store: Uuid, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<i64> {
    if s.reminder_days <= 0 {
        return Ok(0);
    }
    let by = now + Duration::days(30);
    let rows = tx
        .q(
            "select distinct customer_id from loyalty_entry where status = 'credited' and points > 0 and expires_at is not null \
             and expires_at > $1 and expires_at <= $2 limit 200",
            &[&now, &by],
        )
        .await?;
    let mut queued = 0;
    for r in rows {
        let customer: Uuid = r.get(0);
        for days in POINTS_EXPIRY_NOTICE_DAYS {
            // rust-api-ok: the points summary per customer and window, as TS
            let sum = points::summary(tx, store, customer, days, now).await?;
            let Some((pts, last)) = &sum.expiring_soon else { continue };
            let data = json!({ "expiringPoints": pts, "lastDay": last, "balancePoints": sum.points, "days": days });
            if queue_email(tx, store, customer, "points_expiring", &format!("points_expiring:{days}:{last}"), data, now).await? {
                queued += 1;
            }
            break;
        }
    }
    Ok(queued)
}

/// `queueRewardExpiryEmails`.
async fn queue_reward_expiry_emails(tx: &Transaction<'_>, store: Uuid, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let rows = tx
        .q(
            "select id, customer_id, title, code, expires_at from loyalty_redemption where status = 'issued' and code is not null \
             and expires_at > $1 and expires_at <= $2 limit 200",
            &[&now, &(now + Duration::days(30))],
        )
        .await?;
    if rows.is_empty() {
        return Ok(0);
    }
    let zone = store_zone(tx, store).await?;
    let mut queued = 0;
    for r in rows {
        let (id, customer, title, code, expires): (Uuid, Uuid, String, Option<String>, Option<DateTime<Utc>>) = (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4));
        let Some(expires) = expires.map(ms) else { continue };
        let left = (expires - now).num_milliseconds() as f64 / DAY_MS as f64;
        let Some(days) = REWARD_EXPIRY_NOTICE_DAYS.iter().copied().find(|d| left <= *d as f64) else { continue };
        let data = json!({ "title": title, "code": code, "lastDay": last_day(expires, &zone)?, "days": days });
        // rust-api-ok: one queued email per code, as TS (once by the dedupe key)
        if queue_email(tx, store, customer, "loyalty_reward_expiring", &format!("reward_expiring:{days}:{id}"), data, now).await? {
            queued += 1;
        }
    }
    Ok(queued)
}

// ---- tiers -----------------------------------------------------------------------------------

struct Tier {
    id: Uuid,
    name: String,
    threshold: i64,
    perks: Json,
    reward: Option<Uuid>,
    tag: Option<String>,
}

const NOT_EARNED: [&str; 4] = ["redemption", "redemption_refund", "expiry", "reset"];

/// `ORDER_NET_PAID` (customers/spent.ts) for an `"order" o` row.
const ORDER_NET_PAID: &str = "greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from \"payment\" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from \"refund\" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))";

/// `tierValue`.
async fn tier_value(tx: &Transaction<'_>, customer: Uuid, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let since = s.tier_rolling_12m.then(|| now - Duration::milliseconds(YEAR_MS));
    if s.tier_by_spend {
        let sql = format!(
            "select (select coalesce(sum({ORDER_NET_PAID}), 0)::int from \"order\" o where o.customer_id = c.id and o.status <> 'draft' and not o.is_test \
             and ($2::timestamptz is null or o.placed_at >= $2)) from customer c where c.id = $1"
        );
        let row = tx.q_opt(&sql, &[&customer, &since]).await?;
        return Ok(row.map(|r| r.get::<_, Option<i32>>(0).unwrap_or(0) as i64).unwrap_or(0));
    }
    let not_earned: Vec<String> = NOT_EARNED.iter().map(|s| s.to_string()).collect();
    let v: i32 = tx
        .q_one(
            "select coalesce(sum(points), 0)::int from loyalty_entry where customer_id = $1 and status = 'credited' and source <> all($2) \
             and ($3::timestamptz is null or created_at >= $3)",
            &[&customer, &not_earned, &since],
        )
        .await?
        .get(0);
    Ok((v as i64).max(0))
}

async fn list_tiers(tx: &Transaction<'_>) -> anyhow::Result<Vec<Tier>> {
    let rows = tx.q("select id, name, threshold, perks, reward_id, customer_tag from loyalty_tier order by threshold asc, position asc, created_at asc", &[]).await?;
    Ok(rows
        .iter()
        .map(|r| Tier { id: r.get(0), name: r.get(1), threshold: r.get::<_, i32>(2) as i64, perks: r.get(3), reward: r.get(4), tag: r.get(5) })
        .collect())
}

/// `recalcTier`: true when the member moved.
pub async fn recalc_tier(tx: &Transaction<'_>, store: Uuid, customer: Uuid, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<bool> {
    let tiers = list_tiers(tx).await?;
    let member = lock_member(tx, store, customer, now).await?;
    let value = tier_value(tx, customer, s, now).await?;
    let next = tiers.iter().filter(|t| value >= t.threshold).last();
    let (from, to) = (member.tier_id, next.map(|t| t.id));
    if from == to {
        return Ok(false);
    }
    tx.exec("update loyalty_member set tier_id = $2, tier_changed_at = $3 where id = $1", &[&member.id, &to, &now]).await?;
    tx.exec(
        "insert into loyalty_tier_change (id, store_id, customer_id, from_tier_id, to_tier_id, created_at) values ($1, $2, $3, $4, $5, $6)",
        &[&Uuid::now_v7(), &store, &customer, &from, &to, &now],
    )
    .await?;
    retag(tx, customer, &tiers, next, now).await?;
    let old = tiers.iter().find(|t| Some(t.id) == from);
    if let Some(next) = next {
        if old.is_none_or(|o| next.threshold > o.threshold) {
            unlock(tx, store, customer, next, now).await?;
        }
    }
    Ok(true)
}

/// `retag`: every tier's tag off the customer, the new tier's on.
async fn retag(tx: &Transaction<'_>, customer: Uuid, tiers: &[Tier], next: Option<&Tier>, at: DateTime<Utc>) -> anyhow::Result<()> {
    let tier_tags: Vec<&str> = tiers.iter().filter_map(|t| t.tag.as_deref()).filter(|t| !t.is_empty()).collect();
    if tier_tags.is_empty() {
        return Ok(());
    }
    let Some(c) = tx.q_opt("select tags from customer where id = $1", &[&customer]).await? else { return Ok(()) };
    let current: Vec<String> = c.get(0);
    let mut tags: Vec<String> = current.iter().filter(|t| !tier_tags.contains(&t.as_str())).cloned().collect();
    if let Some(tag) = next.and_then(|t| t.tag.clone()).filter(|t| !t.is_empty()) {
        tags.push(tag);
    }
    if tags == current {
        return Ok(());
    }
    tx.exec("update customer set tags = $2, updated_at = $3 where id = $1", &[&customer, &tags, &at]).await?;
    Ok(())
}

/// `unlock`: first time on this tier, its free reward and the "tier unlocked" email (each once).
async fn unlock(tx: &Transaction<'_>, store: Uuid, customer: Uuid, tier: &Tier, at: DateTime<Utc>) -> anyhow::Result<()> {
    let dedupe = format!("tier:{}", tier.id);
    let Some(reward_id) = tier.reward else {
        let data = json!({ "tierName": tier.name, "perks": tier.perks, "rewardTitle": null });
        queue_email(tx, store, customer, "loyalty_tier_unlocked", &dedupe, data, at).await?;
        return Ok(());
    };
    let reward = tx
        .q_opt("select id, title, type, value, product_id, min_order_paise, code_days from loyalty_reward where id = $1", &[&reward_id])
        .await?;
    let title: Option<String> = reward.as_ref().map(|r| r.get(1));
    let data = json!({ "tierName": tier.name, "perks": tier.perks, "rewardTitle": title });
    let fresh = queue_email(tx, store, customer, "loyalty_tier_unlocked", &dedupe, data, at).await?;
    if let (true, Some(r)) = (fresh, reward) {
        let offer = Offer {
            kind: r.get(2),
            value: r.get::<_, i32>(3) as i64,
            product: r.get(4),
            min_order: r.get::<_, Option<i32>>(5).map(i64::from),
        };
        let days = r.get::<_, Option<i32>>(6).map(i64::from);
        let title: String = r.get(1);
        Box::pin(grant_free_reward(tx, store, customer, &title, &offer, days, "tier", Some(r.get(0)), at)).await?;
    }
    Ok(())
}

/// `recalcTiersBatch`: members not looked at yet today.
async fn recalc_tiers_batch(tx: &Transaction<'_>, store: Uuid, s: &Settings, day: &str, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let n: i32 = tx.q_one("select count(*)::int from loyalty_tier", &[]).await?.get(0);
    if n == 0 {
        return Ok(0);
    }
    let due = tx.q("select customer_id, id from loyalty_member where tier_checked_day is distinct from $1 limit 300", &[&day]).await?;
    let mut moved = 0;
    for m in &due {
        // rust-api-ok: one recalculation per member, as TS (each under its member lock)
        if recalc_tier(tx, store, m.get(0), s, now).await? {
            moved += 1;
        }
    }
    if !due.is_empty() {
        let ids: Vec<Uuid> = due.iter().map(|m| m.get(1)).collect();
        tx.exec("update loyalty_member set tier_checked_day = $1 where id = any($2)", &[&day, &ids]).await?;
    }
    Ok(moved)
}

// ---- the v2 steps ----------------------------------------------------------------------------

/// `runLoyaltySweepSteps`, in the caller's transaction.
pub async fn run_sweep_steps(tx: &Transaction<'_>, store: Uuid, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<Json> {
    let rules_made = ensure_earn_rules(tx, store, s, now).await?;
    let anniversaries = grant_anniversary_points(tx, store, s, now).await?;
    let referrals = complete_due_referrals(tx, store, s, now).await?;
    let expired = record_expired_points(tx, store, now).await?;
    reopen_redemptions(tx, now).await?;
    let codes = expire_redemptions(tx, now).await?;
    let emails = queue_points_expiry_emails(tx, store, s, now).await? + queue_reward_expiry_emails(tx, store, now).await?;
    let day = day_key(now, &store_zone(tx, store).await?)?;
    let tiers = recalc_tiers_batch(tx, store, s, &day, now).await?;
    Ok(json!({ "rulesMade": rules_made, "anniversaries": anniversaries, "referralsCompleted": referrals, "expiredEntries": expired, "codesExpired": codes, "emailsQueued": emails, "tiersMoved": tiers }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rate_for_like_ts() {
        // Today's rate fits.
        assert_eq!(rate_for(12, 123_456, None, None, 1.0, true), Some(1.0));
        // A whole rate nearest today.
        assert_eq!(rate_for(24, 123_456, None, None, 1.0, true), Some(2.0));
        // No whole rate, exact: null; not exact: the fraction that just reaches the points.
        assert_eq!(rate_for(13, 123_456, None, None, 1.0, true), None);
        let r = rate_for(13, 123_456, None, None, 1.0, false).unwrap();
        assert_eq!(points_for_paise(123_456, r), 13);
        assert_eq!(rate_for(5, 0, None, None, 1.0, false), None);
    }

    #[test]
    fn slices_and_codes() {
        assert_eq!(slice("abcdef", 3), "abc");
        assert_eq!(slice("a\u{1F600}b", 2), "a");
        let c = new_referral_code();
        assert_eq!(c.len(), 8);
        assert!(c.bytes().all(|b| CODE_ALPHABET.contains(&b)));
    }
}
