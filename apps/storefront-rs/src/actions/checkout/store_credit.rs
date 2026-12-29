//! The store credit checkout offers (checkout page: `me ? storeCreditOf(...).balancePaise : 0`,
//! `storeCreditOffered`): the signed-in shopper of the `wc_customer` session (`customerForSession`)
//! and their spendable balance (`spendableStoreCredit`: the account balance less credit past its
//! expiry date that the sweep has not taken off yet, replayed from the ledger, soonest expiry
//! spent first). A guest, an unknown or expired session or an erased shopper: 0.
use crate::actions::db::WTx;
use crate::AnyErr;
use sha2::{Digest, Sha256};
use uuid::Uuid;

/// The session's customer, as `customerForSession` finds them.
pub async fn session_customer(tx: &WTx<'_>, token: Option<&str>, secret: &str) -> Result<Option<Uuid>, AnyErr> {
    Ok(session_shopper(tx, token, secret).await?.map(|(id, _)| id))
}

/// `customerForSession`: the session's customer id and email.
pub async fn session_shopper(tx: &WTx<'_>, token: Option<&str>, secret: &str) -> Result<Option<(Uuid, Option<String>)>, AnyErr> {
    let Some(t) = token.filter(|t| (20..=100).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')) else {
        return Ok(None);
    };
    let hash: String = Sha256::digest(t.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    let rows = tx
        .query(
            "select c.id, c.email, c.phone from customer_session s inner join customer c on c.id = s.customer_id \
             where s.token_hash = $1 and s.expires_at > now() and c.anonymised_at is null",
            &[&hash],
        )
        .await?;
    let Some(r) = rows.first() else { return Ok(None) };
    let email: Option<String> = r.get(1);
    let stored: Option<String> = r.get(2);
    // `decryptCustomerPhone`: a blob no key opens reads as no phone.
    let phone = match stored {
        Some(p) if crate::webhooks_pay::secrets::is_encrypted(&p) => crate::webhooks_pay::secrets::decrypt(&p, secret, &[]).ok(),
        other => other,
    };
    if email.as_deref().is_none_or(str::is_empty) && phone.as_deref().is_none_or(str::is_empty) {
        return Ok(None);
    }
    Ok(Some((r.get(0), email)))
}

struct Lot {
    id: Uuid,
    expires_ms: i64,
    left: i64,
}

/// `spendableStoreCredit` at the database's `now()`.
pub async fn spendable(tx: &WTx<'_>, customer: Uuid) -> Result<i64, AnyErr> {
    let acc = tx.query("select balance_paise from store_credit_account where customer_id = $1", &[&customer]).await?;
    let Some(a) = acc.first() else { return Ok(0) };
    let balance: i32 = a.get(0);
    let lines = tx
        .query(
            "select id, amount_paise, kind::text, (extract(epoch from expires_at) * 1000)::int8, expired_entry_id, \
               (extract(epoch from now()) * 1000)::int8 \
             from store_credit_entry where customer_id = $1 order by id asc",
            &[&customer],
        )
        .await?;
    // `hasExpiringCredit`: most customers never had a dated credit.
    let mut now_ms = 0i64;
    let mut lots: Vec<Lot> = Vec::new();
    if lines.iter().any(|l| l.get::<_, Option<i64>>(3).is_some()) {
        for l in &lines {
            now_ms = l.get(5);
            let amount = l.get::<_, i32>(1) as i64;
            let kind: String = l.get(2);
            let expires: Option<i64> = l.get(3);
            let expired: Option<Uuid> = l.get(4);
            if amount > 0 {
                if let Some(e) = expires {
                    lots.push(Lot { id: l.get(0), expires_ms: e, left: amount });
                }
                continue;
            }
            if kind == "expiry" {
                if let Some(x) = expired {
                    if let Some(lot) = lots.iter_mut().find(|lot| lot.id == x) {
                        lot.left = (lot.left + amount).max(0);
                    }
                    continue;
                }
            }
            let mut left = -amount;
            let mut order: Vec<usize> = (0..lots.len()).filter(|&i| lots[i].left > 0).collect();
            order.sort_by_key(|&i| lots[i].expires_ms);
            for i in order {
                if left <= 0 {
                    break;
                }
                let take = left.min(lots[i].left);
                lots[i].left -= take;
                left -= take;
            }
        }
    }
    let due: i64 = lots.iter().filter(|l| l.left > 0 && l.expires_ms <= now_ms).map(|l| l.left).sum();
    Ok((balance as i64 - due).max(0))
}
