//! store-credit-expiry: a copy of `createStoreCreditExpiry` / `sweepExpiredStoreCredit` /
//! `expireDueStoreCredit` / `openLots` (packages/core/src/customers/store-credit-expiry.ts).
//! Money: the ledger replay must match TS line for line (tools/parity, store-credit fixtures).

use crate::db::Cached;
use super::prune::js_now;
use super::Ctx;
use crate::db::{store_ids, with_store};
use chrono::{DateTime, Duration, Utc};
use deadpool_postgres::Transaction;
use futures_util::FutureExt;
use serde_json::{json, Value as Json};
use uuid::Uuid;

#[derive(Clone, Debug)]
pub struct Line {
    pub id: Uuid,
    pub amount: i64,
    pub kind: String,
    pub expires_at: Option<DateTime<Utc>>,
    pub expired_entry_id: Option<Uuid>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Lot {
    pub entry_id: Uuid,
    pub expires_at: DateTime<Utc>,
    pub remaining: i64,
}

/// `openLots`: replay the ledger oldest first; a debit takes from the soonest-expiring credit
/// first; an `expiry` line empties the credit it names.
pub fn open_lots(lines: &[Line]) -> Vec<Lot> {
    let mut lots: Vec<Lot> = Vec::new();
    for line in lines {
        if line.amount > 0 {
            if let Some(exp) = line.expires_at {
                lots.push(Lot { entry_id: line.id, expires_at: exp, remaining: line.amount });
            }
            continue;
        }
        if line.kind == "expiry" {
            if let Some(target) = line.expired_entry_id {
                if let Some(lot) = lots.iter_mut().find(|l| l.entry_id == target) {
                    lot.remaining = (lot.remaining + line.amount).max(0);
                }
                continue;
            }
        }
        let mut left = -line.amount;
        // Soonest first among lots with money left (a stable sort, like JS's).
        let mut order: Vec<usize> = (0..lots.len()).filter(|&i| lots[i].remaining > 0).collect();
        order.sort_by_key(|&i| lots[i].expires_at);
        for i in order {
            if left <= 0 {
                break;
            }
            let take = left.min(lots[i].remaining);
            lots[i].remaining -= take;
            left -= take;
        }
    }
    lots.into_iter().filter(|l| l.remaining > 0).collect()
}

/// `dueLots`: date reached, soonest first.
pub fn due_lots(lots: &[Lot], now: DateTime<Utc>) -> Vec<Lot> {
    let mut due: Vec<Lot> = lots.iter().filter(|l| l.expires_at <= now).cloned().collect();
    due.sort_by_key(|l| l.expires_at);
    due
}

pub async fn open_store_credit_lots(tx: &Transaction<'_>, customer: Uuid) -> anyhow::Result<Vec<Lot>> {
    let has = tx
        .q_opt("select id from store_credit_entry where customer_id = $1 and expires_at is not null limit 1", &[&customer])
        .await?;
    if has.is_none() {
        return Ok(vec![]);
    }
    let rows = tx
        .q(
            "select id, amount_paise, kind, expires_at, expired_entry_id from store_credit_entry where customer_id = $1 order by id asc",
            &[&customer],
        )
        .await?;
    let lines: Vec<Line> = rows
        .iter()
        .map(|r| Line {
            id: r.get(0),
            amount: r.get::<_, i32>(1) as i64,
            kind: r.get(2),
            expires_at: r.get(3),
            expired_entry_id: r.get(4),
        })
        .collect();
    let mut lots = open_lots(&lines);
    lots.sort_by_key(|l| l.expires_at);
    Ok(lots)
}

/// `expireDueStoreCredit`: one `expiry` line per due credit, balance taken down. Caller holds
/// the account row lock.
async fn expire_due(tx: &Transaction<'_>, store: Uuid, account: Uuid, customer: Uuid, balance_paise: i64, now: DateTime<Utc>) -> anyhow::Result<i64> {
    let lots = open_store_credit_lots(tx, customer).await?;
    let mut balance = balance_paise;
    let mut expired = 0i64;
    for lot in due_lots(&lots, now) {
        let amount = lot.remaining.min(balance);
        if amount <= 0 {
            continue;
        }
        balance -= amount;
        expired += amount;
        // Ids are uuidv7 made by the app (`newId`), time-ordered like the ledger expects.
        // rust-api-ok: ledger lines carry the running balance after each line, written in order, as TS
        tx.exec(
            "insert into store_credit_entry (id, store_id, customer_id, amount_paise, balance_after_paise, kind, reason, expired_entry_id) \
             values ($1, $2, $3, $4, $5, 'expiry', 'Store credit expired', $6)",
            &[&Uuid::now_v7(), &store, &customer, &(-(amount as i32)), &(balance as i32), &lot.entry_id],
        )
        .await?;
    }
    if expired > 0 {
        tx.exec(
            "update store_credit_account set balance_paise = balance_paise - $1, updated_at = $2 where id = $3",
            &[&(expired as i32), &now, &account],
        )
        .await?;
    }
    Ok(expired)
}

/// `sweepExpiredStoreCredit` for one store.
async fn sweep_store(tx: &Transaction<'_>, store: Uuid, now: DateTime<Utc>) -> anyhow::Result<(i64, i64)> {
    let since = now - Duration::days(30);
    let rows = tx
        .q(
            "select distinct e.customer_id from store_credit_entry e where e.store_id = $1 and e.expires_at is not null \
             and e.expires_at <= $2 and e.expires_at > $3 \
             and not exists (select 1 from store_credit_entry x where x.expired_entry_id = e.id)",
            &[&store, &now, &since],
        )
        .await?;
    let (mut customers, mut expired_paise) = (0i64, 0i64);
    for r in rows {
        let customer: Uuid = r.get(0);
        let Some(acc) = tx
            // rust-api-ok: each account is locked (for update) and expired on its own, as TS
            .q_opt("select id, customer_id, balance_paise from store_credit_account where customer_id = $1 for update", &[&customer])
            .await?
        else {
            continue;
        };
        let done = expire_due(tx, store, acc.get(0), acc.get(1), acc.get::<_, i32>(2) as i64, now).await?;
        if done > 0 {
            customers += 1;
            expired_paise += done;
        }
    }
    Ok((customers, expired_paise))
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let now = js_now();
    let stores = store_ids(&ctx.pool, "select stores_with_store_credit_expiring($1::timestamptz) as id", &[&now]).await?;
    let (mut customers, mut expired_paise) = (0i64, 0i64);
    for store in &stores {
        let sid: Uuid = store.parse()?;
        match with_store(&ctx.pool, store, |tx| async move { sweep_store(tx, sid, now).await }.boxed()).await {
            Ok((c, e)) => {
                customers += c;
                expired_paise += e;
            }
            Err(e) => eprintln!("store credit expiry failed {store}: {e:#}"),
        }
    }
    Ok(json!({ "stores": stores.len(), "customers": customers, "expiredPaise": expired_paise }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn t(d: u32) -> Option<DateTime<Utc>> {
        Some(Utc.with_ymd_and_hms(2026, 12, d, 0, 0, 0).unwrap())
    }
    fn line(n: u128, amount: i64, kind: &str, exp: Option<DateTime<Utc>>, target: Option<u128>) -> Line {
        Line { id: Uuid::from_u128(n), amount, kind: kind.into(), expires_at: exp, expired_entry_id: target.map(Uuid::from_u128) }
    }

    #[test]
    fn spends_soonest_first_then_non_expiring() {
        let lines = vec![
            line(1, 1000, "credit", t(20), None),
            line(2, 500, "credit", t(10), None),
            line(3, 300, "credit", None, None),
            line(4, -700, "spend", None, None),
        ];
        // 500 from the 10th credit, 200 from the 20th.
        assert_eq!(open_lots(&lines), vec![Lot { entry_id: Uuid::from_u128(1), expires_at: t(20).unwrap(), remaining: 800 }]);
    }

    #[test]
    fn expiry_line_empties_its_credit() {
        let lines = vec![line(1, 1000, "credit", t(10), None), line(2, -1000, "expiry", None, Some(1))];
        assert!(open_lots(&lines).is_empty());
    }
}
