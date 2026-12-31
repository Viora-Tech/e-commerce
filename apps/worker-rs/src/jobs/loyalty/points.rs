//! Where points live and what a customer holds: copies of
//! - `changeStoreCredit` / `lockStoreCreditBalance` / `spendableStoreCredit` / `storeCreditTimeZone`
//!   / `storeCreditLastDay` (packages/core/src/customers/store-credit*.ts),
//! - `replayLedgerLots` / `ledgerLots` / `creditPoints` (loyalty/balance.ts),
//! - `loyaltyLots` / `backedPointsSummary` / `pointsSummary` (loyalty/ledger.ts).

use super::settings::{points_expiry_at, Settings, POINT_PAISE};
use crate::db::Cached;
use crate::jobs::store_credit::{due_lots, open_lots, open_store_credit_lots, Line};
use chrono::{DateTime, Duration, TimeZone, Utc};
use chrono_tz::Tz;
use deadpool_postgres::Transaction;
use uuid::Uuid;

const DAY_MS: i64 = 86_400_000;
const STORE_CREDIT_MAX_PAISE: i64 = 20_000_000;

// ---- store time ------------------------------------------------------------------------------

/// `storeCreditTimeZone`: the store's zone, `Asia/Kolkata` when empty.
pub async fn store_zone(tx: &Transaction<'_>, store: Uuid) -> anyhow::Result<String> {
    let row = tx.q_opt("select timezone from store where id = $1", &[&store]).await?;
    let tz: Option<String> = row.and_then(|r| r.get(0));
    Ok(tz.filter(|t| !t.is_empty()).unwrap_or_else(|| "Asia/Kolkata".into()))
}

/// `zoneOffsetMs`: the zone's offset at `at`, as Intl reads it (whole seconds). An unknown zone
/// fails like Intl's RangeError.
fn zone_offset_ms(at: DateTime<Utc>, zone: &str) -> anyhow::Result<i64> {
    if zone == "Asia/Kolkata" {
        return Ok(330 * 60_000);
    }
    let tz: Tz = zone.parse().map_err(|_| anyhow::anyhow!("Invalid time zone specified: {zone}"))?;
    let secs = at.timestamp() * 1000;
    let local = tz.timestamp_millis_opt(secs).single().ok_or_else(|| anyhow::anyhow!("bad instant"))?.naive_local();
    Ok(local.and_utc().timestamp_millis() - secs)
}

/// A database time as JS reads it: whole milliseconds (TS `Date`s drop the microseconds).
pub fn ms(t: DateTime<Utc>) -> DateTime<Utc> {
    DateTime::from_timestamp_millis(t.timestamp_millis()).unwrap_or(t)
}

/// `dayKey(at, zone)`: the zone's calendar day, `YYYY-MM-DD`.
pub fn day_key(at: DateTime<Utc>, zone: &str) -> anyhow::Result<String> {
    let wall = at + Duration::milliseconds(zone_offset_ms(at, zone)?);
    Ok(wall.format("%Y-%m-%d").to_string())
}

/// `storeCreditLastDay`: the last day a credit can be spent.
pub fn last_day(expires_at: DateTime<Utc>, zone: &str) -> anyhow::Result<String> {
    day_key(expires_at - Duration::milliseconds(1), zone)
}

// ---- store credit ----------------------------------------------------------------------------

/// `expireDueStoreCredit` under the caller's account lock; returns the balance after.
async fn expire_due(tx: &Transaction<'_>, store: Uuid, account: Uuid, customer: Uuid, balance: i64, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let lots = open_store_credit_lots(tx, customer).await?;
    let mut balance = balance;
    let mut expired = 0i64;
    for lot in due_lots(&lots, now) {
        let amount = lot.remaining.min(balance);
        if amount <= 0 {
            continue;
        }
        balance -= amount;
        expired += amount;
        // rust-api-ok: ledger lines carry the running balance after each line, written in order, as TS
        tx.exec(
            "insert into store_credit_entry (id, store_id, customer_id, amount_paise, balance_after_paise, kind, reason, expired_entry_id) \
             values ($1, $2, $3, $4, $5, 'expiry', 'Store credit expired', $6)",
            &[&Uuid::now_v7(), &store, &customer, &(-(amount as i32)), &(balance as i32), &lot.entry_id],
        )
        .await?;
    }
    if expired > 0 {
        tx.exec("update store_credit_account set balance_paise = balance_paise - $1, updated_at = $2 where id = $3", &[&(expired as i32), &now, &account]).await?;
    }
    Ok(balance)
}

/// `spendableStoreCredit`: the balance less expired credit not yet written off.
pub async fn spendable(tx: &Transaction<'_>, customer: Uuid, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let Some(a) = tx.q_opt("select balance_paise from store_credit_account where customer_id = $1", &[&customer]).await? else {
        return Ok(0);
    };
    let lots = open_store_credit_lots(tx, customer).await?;
    let due: i64 = due_lots(&lots, now).iter().map(|l| l.remaining).sum();
    Ok((a.get::<_, i32>(0) as i64 - due).max(0))
}

pub struct Change<'a> {
    pub customer: Uuid,
    pub amount: i64,
    pub kind: &'a str,
    pub reason: &'a str,
    pub order: Option<Uuid>,
    pub expires_at: Option<DateTime<Utc>>,
}

/// `changeStoreCredit` (system change: no staff, no gift card, not a restore). Returns the line id.
pub async fn change_store_credit(tx: &Transaction<'_>, store: Uuid, c: &Change<'_>, now: DateTime<Utc>) -> anyhow::Result<Uuid> {
    let reason = crate::jobs::affiliates::js_trim(c.reason);
    if c.amount == 0 {
        anyhow::bail!("Enter an amount");
    }
    if reason.is_empty() {
        anyhow::bail!("Give a reason");
    }
    if c.expires_at.is_some() && c.amount < 0 {
        anyhow::bail!("Only added credit can have an expiry date");
    }
    if c.expires_at.is_some_and(|e| e <= now) {
        anyhow::bail!("Pick an expiry date in the future");
    }
    if tx.q_opt("select id from customer where id = $1", &[&c.customer]).await?.is_none() {
        anyhow::bail!("Customer not found");
    }
    tx.exec(
        "insert into store_credit_account (id, store_id, customer_id) values ($1, $2, $3) on conflict do nothing",
        &[&Uuid::now_v7(), &store, &c.customer],
    )
    .await?;
    let Some(a) = tx
        .q_opt("select id, customer_id, balance_paise from store_credit_account where store_id = $1 and customer_id = $2 for update", &[&store, &c.customer])
        .await?
    else {
        anyhow::bail!("Customer not found");
    };
    let account: Uuid = a.get(0);
    let before = expire_due(tx, store, account, c.customer, a.get::<_, i32>(2) as i64, now).await?;
    let next = before + c.amount;
    if next < 0 {
        anyhow::bail!("The store credit balance is too low for that.");
    }
    if next > STORE_CREDIT_MAX_PAISE {
        anyhow::bail!("Store credit cannot go above ₹2,00,000.");
    }
    tx.exec("update store_credit_account set balance_paise = balance_paise + $1, updated_at = $2 where id = $3", &[&(c.amount as i32), &now, &account]).await?;
    let id = Uuid::now_v7();
    let reason: String = reason.chars().take(200).collect();
    tx.exec(
        "insert into store_credit_entry (id, store_id, customer_id, amount_paise, balance_after_paise, kind, reason, order_id, expires_at) \
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        &[&id, &store, &c.customer, &(c.amount as i32), &(next as i32), &c.kind, &reason, &c.order, &c.expires_at],
    )
    .await?;
    Ok(id)
}

/// `creditPoints`: points on the store credit balance as one `loyalty` line expiring
/// `expiryMonths` later. Returns the line and its expiry.
pub async fn credit_points(tx: &Transaction<'_>, store: Uuid, customer: Uuid, points: i64, reason: &str, order: Option<Uuid>, s: &Settings, now: DateTime<Utc>) -> anyhow::Result<(Uuid, Option<DateTime<Utc>>)> {
    let expires_at = points_expiry_at(now, s.expiry_months);
    let c = Change { customer, amount: points * POINT_PAISE, kind: "loyalty", reason, order, expires_at };
    Ok((change_store_credit(tx, store, &c, now).await?, expires_at))
}

// ---- ledger-only points ----------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct LedgerLine {
    pub id: Uuid,
    pub points: i64,
    pub source: String,
    pub earn_key: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PointsLot {
    pub entry_id: Uuid,
    pub remaining: i64,
    pub expires_at: Option<DateTime<Utc>>,
}

/// `replayLedgerLots`. Pure.
pub fn replay_ledger_lots(lines: &[LedgerLine], now: DateTime<Utc>) -> Vec<PointsLot> {
    let mut sorted = lines.to_vec();
    // `a.id.localeCompare(b.id)` on lower-case hex uuids is plain text order.
    sorted.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.id.to_string().cmp(&b.id.to_string())));
    let mut lots: Vec<PointsLot> = vec![];
    for line in &sorted {
        if line.points > 0 {
            lots.push(PointsLot { entry_id: line.id, remaining: line.points, expires_at: line.expires_at });
            continue;
        }
        if line.source == "expiry" {
            if let Some(target) = line.earn_key.as_deref().and_then(|k| k.strip_prefix("expiry:")) {
                if let Some(lot) = lots.iter_mut().find(|l| l.entry_id.to_string() == target) {
                    lot.remaining = (lot.remaining + line.points).max(0);
                }
                continue;
            }
        }
        let mut owed = -line.points;
        let mut alive: Vec<usize> = (0..lots.len()).filter(|&i| lots[i].remaining > 0 && lots[i].expires_at.is_none_or(|e| e > line.created_at)).collect();
        alive.sort_by_key(|&i| lots[i].expires_at.map(|e| e.timestamp_millis()).unwrap_or(i64::MAX));
        for i in alive {
            if owed <= 0 {
                break;
            }
            let take = owed.min(lots[i].remaining);
            lots[i].remaining -= take;
            owed -= take;
        }
    }
    lots.into_iter().filter(|l| l.remaining > 0 && l.expires_at.is_none_or(|e| e > now)).collect()
}

/// The customer's ledger-only credited lines, oldest first.
pub async fn ledger_lines(tx: &Transaction<'_>, customer: Uuid) -> anyhow::Result<Vec<LedgerLine>> {
    let rows = tx
        .q(
            "select id, points, source, earn_key, expires_at, created_at from loyalty_entry \
             where customer_id = $1 and status = 'credited' and store_credit_entry_id is null order by created_at asc, id asc",
            &[&customer],
        )
        .await?;
    Ok(rows
        .iter()
        .map(|r| LedgerLine { id: r.get(0), points: r.get::<_, i32>(1) as i64, source: r.get(2), earn_key: r.get(3), expires_at: r.get::<_, Option<DateTime<Utc>>>(4).map(ms), created_at: ms(r.get(5)) })
        .collect())
}

/// `ledgerLots`.
pub async fn ledger_lots(tx: &Transaction<'_>, customer: Uuid, now: DateTime<Utc>) -> anyhow::Result<Vec<PointsLot>> {
    Ok(replay_ledger_lots(&ledger_lines(tx, customer).await?, now))
}

// ---- points summary --------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
pub struct Summary {
    pub points: i64,
    pub expiring_soon: Option<(i64, String)>,
    pub pending_points: i64,
}

/// `backedPointsSummary`: the store credit part of the customer's points.
pub async fn backed_summary(tx: &Transaction<'_>, store: Uuid, customer: Uuid, soon_days: i64, now: DateTime<Utc>) -> anyhow::Result<Summary> {
    let rows = tx
        .q("select id, amount_paise, kind, expires_at, expired_entry_id from store_credit_entry where customer_id = $1 order by id asc", &[&customer])
        .await?;
    let ledger: Vec<Line> = rows
        .iter()
        .map(|r| Line { id: r.get(0), amount: r.get::<_, i32>(1) as i64, kind: r.get(2), expires_at: r.get::<_, Option<DateTime<Utc>>>(3).map(ms), expired_entry_id: r.get(4) })
        .collect();
    let loyalty: Vec<Uuid> = ledger.iter().filter(|l| l.kind == "loyalty" && l.amount > 0).map(|l| l.id).collect();
    let lots: Vec<_> = open_lots(&ledger).into_iter().filter(|l| loyalty.contains(&l.entry_id) && l.expires_at > now).collect();
    let never: i64 = ledger.iter().filter(|l| l.kind == "loyalty" && l.amount > 0 && l.expires_at.is_none()).map(|l| l.amount).sum();
    let spend = spendable(tx, customer, now).await?;
    let lot_paise: i64 = lots.iter().map(|l| l.remaining).sum();
    let points = spend.min(lot_paise + never).div_euclid(POINT_PAISE);
    let soon_by = now + Duration::milliseconds(soon_days * DAY_MS);
    let mut soon: Vec<_> = lots.iter().filter(|l| l.expires_at <= soon_by).collect();
    soon.sort_by_key(|l| l.expires_at);
    let zone = store_zone(tx, store).await?;
    let expiring = match soon.first() {
        Some(first) if points > 0 => {
            let same: i64 = soon.iter().filter(|l| l.expires_at == first.expires_at).map(|l| l.remaining).sum();
            Some((points.min(same.div_euclid(POINT_PAISE)), last_day(first.expires_at, &zone)?))
        }
        _ => None,
    };
    let pending: i32 = tx
        .q_one("select coalesce(sum(points), 0)::int from loyalty_entry where customer_id = $1 and status = 'pending'", &[&customer])
        .await?
        .get(0);
    Ok(Summary { points, expiring_soon: expiring.filter(|e| e.0 > 0), pending_points: pending as i64 })
}

/// `pointsSummary`: both homes; the soonest expiry wins, the same last day adds up.
pub async fn summary(tx: &Transaction<'_>, store: Uuid, customer: Uuid, soon_days: i64, now: DateTime<Utc>) -> anyhow::Result<Summary> {
    let backed = backed_summary(tx, store, customer, soon_days, now).await?;
    let lots = ledger_lots(tx, customer, now).await?;
    if lots.is_empty() {
        return Ok(backed);
    }
    let points = backed.points + lots.iter().map(|l| l.remaining).sum::<i64>();
    let soon_by = now + Duration::milliseconds(soon_days * DAY_MS);
    let zone = store_zone(tx, store).await?;
    let mut by_day: std::collections::BTreeMap<String, i64> = Default::default();
    for l in &lots {
        let Some(e) = l.expires_at.filter(|e| *e <= soon_by) else { continue };
        *by_day.entry(last_day(e, &zone)?).or_default() += l.remaining;
    }
    if let Some((p, d)) = &backed.expiring_soon {
        *by_day.entry(d.clone()).or_default() += p;
    }
    let expiring = by_day.into_iter().next().map(|(d, p)| (p, d));
    Ok(Summary { points, expiring_soon: expiring, pending_points: backed.pending_points })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(n: u128, points: i64, source: &str, key: Option<String>, exp: Option<i64>, at: i64) -> LedgerLine {
        let t = |d: i64| Utc.timestamp_millis_opt(d * DAY_MS).unwrap();
        LedgerLine { id: Uuid::from_u128(n), points, source: source.into(), earn_key: key, expires_at: exp.map(t), created_at: t(at) }
    }

    #[test]
    fn ledger_replay_like_ts() {
        let now = Utc.timestamp_millis_opt(10 * DAY_MS).unwrap();
        let lines = vec![
            line(1, 100, "order", None, Some(30), 1),
            line(2, 50, "review", None, Some(20), 2),
            line(3, -70, "redemption", None, None, 3),
            line(4, 40, "rule", None, None, 4),
        ];
        // The -70 takes the soonest expiry (50, then 20 of the 100).
        let lots = replay_ledger_lots(&lines, now);
        assert_eq!(lots.iter().map(|l| l.remaining).collect::<Vec<_>>(), vec![80, 40]);
        // An expiry line empties the credit it names.
        let mut more = lines.clone();
        more.push(line(5, -80, "expiry", Some(format!("expiry:{}", Uuid::from_u128(1))), None, 5));
        assert_eq!(replay_ledger_lots(&more, now).iter().map(|l| l.remaining).collect::<Vec<_>>(), vec![40]);
        // Past its expiry at `now`: left out.
        let later = Utc.timestamp_millis_opt(40 * DAY_MS).unwrap();
        assert_eq!(replay_ledger_lots(&lines, later).len(), 1);
    }

    #[test]
    fn zone_days() {
        let at = Utc.with_ymd_and_hms(2026, 12, 31, 20, 0, 0).unwrap();
        assert_eq!(day_key(at, "Asia/Kolkata").unwrap(), "2027-01-01");
        assert_eq!(day_key(at, "America/New_York").unwrap(), "2026-12-31");
        assert!(day_key(at, "Not/AZone").is_err());
        assert_eq!(last_day(Utc.with_ymd_and_hms(2027, 1, 15, 18, 30, 0).unwrap(), "Asia/Kolkata").unwrap(), "2027-01-15");
    }
}
