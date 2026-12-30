//! Writes, money (round 13): store credit (`storeCredit.adjust`, `storeCredit.moveGiftCards` and
//! the ledger every other change goes through: `changeStoreCredit`, expiry replay, spent credit
//! coming back), gift cards (`giftCards.issue/update/setDisabled/adjust/createProduct/
//! saveSettings`), `orders.refund` for money that never touches a gateway (gift card, store
//! credit, cash on delivery, recorded by hand), `orders.capture`'s refusals, `customers.merge` and
//! `customerPrivacy.anonymise`. Every ledger row, balance and outbox row is the one TS writes.
//!
//! What hands back to TS (nothing here ever calls a gateway, storage or a sender):
//! - a refund or capture through a gateway other than Razorpay (Razorpay's: kit_writes_money2.rs);
//! - a gift card issued with `send` (it emails the code) and `giftCards.resend` (not routed);
//! - store credit whose holder would be a NEW customer made from an email or phone
//!   (`createCustomer` stays on TS), for a refund and for a moved gift card;
//! - an erasure with return photos or videos (their files are deleted through the store's
//!   storage) or one that answers a data request;
//! - a merge where both customers have loyalty point entries (once-only points both earned);
//! - text whose JS case folding or UTF-16 cut Rust cannot copy byte for byte.
use super::kit_writes_a::{back, now, opt_uuid_at, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::{uid, uid_at};
use super::kit_writes_f::{not_found, note_tags_changed, privacy_event};
use super::mo_values::js_trim;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Datelike, Utc};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

type Dt = DateTime<Utc>;

fn store_of(ctx: &Ctx<'_>) -> Uuid {
    ctx.scope.member.store_id
}

fn bad(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// JS `s.slice(0, n)` on UTF-16 units; a cut through a surrogate pair hands back.
fn slice16(s: &str, n: usize) -> R<String> {
    let mut out = String::new();
    let mut used = 0;
    for c in s.chars() {
        let w = c.len_utf16();
        if used + w > n {
            if used < n {
                return Err(back("text cut inside a surrogate pair (TS answers)"));
            }
            break;
        }
        used += w;
        out.push(c);
    }
    Ok(out)
}

/// JS `toLowerCase()` where Rust gives the same answer (ASCII); anything else hands back.
fn lower_ascii(s: &str) -> R<String> {
    if s.is_ascii() {
        Ok(s.to_ascii_lowercase())
    } else {
        Err(back("non-ASCII text: JS case folding (TS answers)"))
    }
}

/// packages/money `formatMoney(minor, 'INR')`, the en-IN output of Intl.
pub(super) fn format_inr(paise: i64) -> String {
    let neg = paise < 0;
    let a = paise.unsigned_abs();
    let whole = (a / 100).to_string();
    let frac = a % 100;
    let len = whole.len();
    let grouped = if len <= 3 {
        whole.clone()
    } else {
        let (head, tail) = whole.split_at(len - 3);
        let mut parts: Vec<&str> = Vec::new();
        let first = head.len() % 2;
        if first == 1 {
            parts.push(&head[..1]);
        }
        let mut i = first;
        while i < head.len() {
            parts.push(&head[i..i + 2]);
            i += 2;
        }
        format!("{},{tail}", parts.join(","))
    };
    let sign = if neg { "-" } else { "" };
    if frac == 0 {
        format!("{sign}₹{grouped}")
    } else {
        format!("{sign}₹{grouped}.{frac:02}")
    }
}

/// JS `Math.round` for the money maths here (half up).
fn js_round(x: f64) -> i64 {
    (x + 0.5).floor() as i64
}

// ---- store credit: the ledger ------------------------------------------------------------------

/// The most a balance may hold, as for a gift card: ₹2,00,000.
const STORE_CREDIT_MAX_PAISE: i64 = 20_000_000;
/// `STORE_CREDIT_RELEASED`: the error a released hold's payment carries.
const STORE_CREDIT_RELEASED: &str = "Order cancelled before it was paid";

/// `StoreCreditError`: its reason and message. The caller maps it (404/400, or a refund refusal).
#[derive(Debug, Clone)]
pub(super) struct ScErr {
    pub not_found: bool,
    pub msg: String,
}

fn sc_err(not_found: bool, msg: &str) -> ScErr {
    ScErr { not_found, msg: msg.to_string() }
}

/// One ledger line, as much of it as the replay needs.
#[derive(Debug, Clone)]
pub(super) struct Line {
    pub id: Uuid,
    pub amount: i64,
    pub kind: String,
    pub expires: Option<Dt>,
    pub expired_entry: Option<Uuid>,
    pub order: Option<Uuid>,
}

/// A credit with an expiry date and what is still left of it.
#[derive(Debug, Clone)]
pub(super) struct Lot {
    pub entry: Uuid,
    pub expires: Dt,
    pub left: i64,
}

/// `openLots`: replays the ledger (oldest first); a debit takes from the credit that expires
/// soonest first, credit that never expires last; an `expiry` line empties the credit it names.
/// `on_spend` hears each part of every debit (amount, the credit's expiry and line id; both None
/// for credit that never expires).
pub(super) fn open_lots(lines: &[Line], mut on_spend: impl FnMut(&Line, i64, Option<Dt>, Option<Uuid>)) -> Vec<Lot> {
    let mut lots: Vec<Lot> = Vec::new();
    for line in lines {
        if line.amount > 0 {
            if let Some(e) = line.expires {
                lots.push(Lot { entry: line.id, expires: e, left: line.amount });
            }
            continue;
        }
        if line.kind == "expiry" {
            if let Some(x) = line.expired_entry {
                if let Some(lot) = lots.iter_mut().find(|l| l.entry == x) {
                    lot.left = (lot.left + line.amount).max(0);
                }
                continue;
            }
        }
        let mut left = -line.amount;
        let mut order: Vec<usize> = (0..lots.len()).filter(|&i| lots[i].left > 0).collect();
        order.sort_by_key(|&i| lots[i].expires);
        for i in order {
            if left <= 0 {
                break;
            }
            let take = left.min(lots[i].left);
            lots[i].left -= take;
            left -= take;
            on_spend(line, take, Some(lots[i].expires), Some(lots[i].entry));
        }
        if left > 0 {
            on_spend(line, left, None, None);
        }
    }
    lots.into_iter().filter(|l| l.left > 0).collect()
}

/// The customer's ledger in the order it was written (ids are time-ordered uuidv7).
pub(super) async fn ledger_of(ctx: &Ctx<'_>, customer: Uuid) -> R<Vec<Line>> {
    let rows = query_c(
        ctx,
        r#"select "id", "amount_paise", "kind", "expires_at", "expired_entry_id", "order_id" from "store_credit_entry" where "store_credit_entry"."customer_id" = $1 order by "store_credit_entry"."id" asc"#,
        &[&customer],
    )
    .await?;
    Ok(rows
        .iter()
        .map(|r| Line {
            id: r.get(0),
            amount: r.get::<_, i32>(1) as i64,
            kind: r.get(2),
            expires: r.get(3),
            expired_entry: r.get(4),
            order: r.get(5),
        })
        .collect())
}

/// `openStoreCreditLots`: the credits with an expiry date that still hold money, soonest first
/// (none without a dated credit ever).
pub(super) async fn open_store_credit_lots(ctx: &Ctx<'_>, customer: Uuid) -> R<Vec<Lot>> {
    let dated = query_opt_c(
        ctx,
        r#"select "id" from "store_credit_entry" where ("store_credit_entry"."customer_id" = $1 and "store_credit_entry"."expires_at" is not null) limit 1"#,
        &[&customer],
    )
    .await?;
    if dated.is_none() {
        return Ok(Vec::new());
    }
    let mut lots = open_lots(&ledger_of(ctx, customer).await?, |_, _, _, _| {});
    lots.sort_by_key(|l| l.expires);
    Ok(lots)
}

/// `expireDueStoreCredit`: an `expiry` line for every credit whose date has come and still holds
/// money, taken off the balance. The caller holds the account's row lock. (balance after, taken)
pub(super) async fn expire_due(ctx: &Ctx<'_>, account: Uuid, customer: Uuid, balance: i64, at: Dt) -> R<(i64, i64)> {
    let lots = open_store_credit_lots(ctx, customer).await?;
    let mut balance = balance;
    let mut expired = 0i64;
    for lot in lots.iter().filter(|l| l.expires <= at) {
        let amount = lot.left.min(balance);
        if amount <= 0 {
            continue;
        }
        balance -= amount;
        expired += amount;
        exec_c(
            ctx,
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                r#"insert into "store_credit_entry" ("id", "store_id", "customer_id", "amount_paise", "balance_after_paise", "kind", "reason", "staff_user_id", "staff_email", "order_id", "expires_at", "expired_entry_id", "gift_card_id", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'expiry', 'Store credit expired', default, default, default, default, $5, default, default)"#
            ),
            &[&store_of(ctx), &customer, &(-(amount as i32)), &(balance as i32), &lot.entry],
        )
        .await?;
    }
    if expired > 0 {
        exec_c(
            ctx,
            r#"update "store_credit_account" set "balance_paise" = ("store_credit_account"."balance_paise" - $1), "updated_at" = $2 where "store_credit_account"."id" = $3"#,
            &[&(expired as i32), &at, &account],
        )
        .await?;
    }
    Ok((balance, expired))
}

/// `lockStoreCreditBalance`: locks the customer's account row, takes off anything expired and
/// returns the balance that can be spent; 0 with no account (nothing is made).
pub(super) async fn lock_balance(ctx: &Ctx<'_>, customer: Uuid, at: Dt) -> R<i64> {
    let Some(a) = query_opt_c(
        ctx,
        r#"select "id", "customer_id", "balance_paise" from "store_credit_account" where ("store_credit_account"."store_id" = $1 and "store_credit_account"."customer_id" = $2) for update"#,
        &[&store_of(ctx), &customer],
    )
    .await?
    else {
        return Ok(0);
    };
    Ok(expire_due(ctx, a.get(0), a.get(1), a.get::<_, i32>(2) as i64, at).await?.0)
}

/// One `changeStoreCredit` call.
#[derive(Debug, Clone, Default)]
pub(super) struct Change {
    pub customer: Uuid,
    pub amount: i64,
    pub kind: String,
    pub reason: String,
    pub staff_user: Option<String>,
    pub staff_email: Option<String>,
    pub order: Option<Uuid>,
    pub expires: Option<Dt>,
    pub gift_card: Option<Uuid>,
    pub restores_spent: bool,
}

/// `changeStoreCredit`: credits or debits the balance and writes the ledger line. The account row
/// is locked first; expired credit leaves first. Ok(Err) is TS's `StoreCreditError` (the caller's
/// transaction must not keep what this wrote: an `Out::Err` rolls back, a savepoint too).
pub(super) async fn change_store_credit(ctx: &Ctx<'_>, c: &Change, at: Dt) -> R<Result<(i64, Uuid), ScErr>> {
    let reason = js_trim(&c.reason).to_string();
    if c.amount == 0 {
        return Ok(Err(sc_err(false, "Enter an amount")));
    }
    if reason.is_empty() {
        return Ok(Err(sc_err(false, "Give a reason")));
    }
    if c.expires.is_some() && c.amount < 0 {
        return Ok(Err(sc_err(false, "Only added credit can have an expiry date")));
    }
    if let Some(e) = c.expires {
        if !c.restores_spent && e <= at {
            return Ok(Err(sc_err(false, "Pick an expiry date in the future")));
        }
    }
    if query_opt_c(ctx, r#"select "id" from "customer" where "customer"."id" = $1"#, &[&c.customer]).await?.is_none() {
        return Ok(Err(sc_err(true, "Customer not found")));
    }
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "store_credit_account" ("id", "store_id", "customer_id", "balance_paise", "created_at", "updated_at") values ({NEW_ID_SQL}, $1, $2, default, default, default) on conflict do nothing"#),
        &[&store_of(ctx), &c.customer],
    )
    .await?;
    let Some(a) = query_opt_c(
        ctx,
        r#"select "id", "balance_paise" from "store_credit_account" where ("store_credit_account"."store_id" = $1 and "store_credit_account"."customer_id" = $2) for update"#,
        &[&store_of(ctx), &c.customer],
    )
    .await?
    else {
        return Ok(Err(sc_err(true, "Customer not found")));
    };
    let account: Uuid = a.get(0);
    let (before, _) = expire_due(ctx, account, c.customer, a.get::<_, i32>(1) as i64, at).await?;
    let next = before + c.amount;
    if next < 0 {
        return Ok(Err(sc_err(false, "The store credit balance is too low for that.")));
    }
    if next > STORE_CREDIT_MAX_PAISE {
        return Ok(Err(sc_err(false, "Store credit cannot go above ₹2,00,000.")));
    }
    exec_c(
        ctx,
        r#"update "store_credit_account" set "balance_paise" = ("store_credit_account"."balance_paise" + $1), "updated_at" = $2 where "store_credit_account"."id" = $3"#,
        &[&(c.amount as i32), &now(), &account],
    )
    .await?;
    let reason = slice16(&reason, 200)?;
    let row = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "store_credit_entry" ("id", "store_id", "customer_id", "amount_paise", "balance_after_paise", "kind", "reason", "staff_user_id", "staff_email", "order_id", "expires_at", "expired_entry_id", "gift_card_id", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, default, $11, default) returning "id""#
        ),
        &[&store_of(ctx), &c.customer, &(c.amount as i32), &(next as i32), &c.kind, &reason, &c.staff_user, &c.staff_email, &c.order, &c.expires, &c.gift_card],
    )
    .await?;
    Ok(Ok((next, row.get(0))))
}

/// The store's time zone for store credit (`store.timezone || 'Asia/Kolkata'`).
async fn credit_time_zone(ctx: &Ctx<'_>) -> R<String> {
    let tz: Option<String> = query_opt_c(ctx, r#"select "timezone" from "store" where "store"."id" = $1"#, &[&store_of(ctx)]).await?.and_then(|r| r.get(0));
    Ok(tz.filter(|t| !t.is_empty()).unwrap_or_else(|| "Asia/Kolkata".to_string()))
}

/// `storeCreditExpiryAt(day, timeZone)` = `startOfDay(dayStart(day, tz), tz, 1)`: the next
/// midnight after the day, with the zone offset taken at the day's start (as TS does).
pub(super) async fn credit_expiry_at(ctx: &Ctx<'_>, day: &str) -> R<Dt> {
    let tz = credit_time_zone(ctx).await?;
    let row = query_one_c(
        ctx,
        // rust-api-ok: one row from a two-row CTE
        "with u as (select ($1 || 'T00:00:00Z')::timestamptz as u), \
              d as (select u.u - ((u.u at time zone $2) - (u.u at time zone 'UTC')) as ds from u) \
         select ((date_trunc('day', d.ds at time zone $2) + interval '1 day') at time zone 'UTC') - ((d.ds at time zone $2) - (d.ds at time zone 'UTC')) from d",
        &[&day, &tz],
    )
    .await?;
    Ok(row.get(0))
}

/// The store's today (`storeToday`: `dateInZone(now, store.timezone ?? 'Asia/Kolkata')`).
async fn store_today(ctx: &Ctx<'_>) -> R<String> {
    let tz: Option<String> = query_opt_c(ctx, r#"select "timezone" from "store" where "store"."id" = $1"#, &[&store_of(ctx)]).await?.and_then(|r| r.get(0));
    let tz = tz.unwrap_or_else(|| "Asia/Kolkata".to_string());
    if tz.is_empty() {
        return Err(back("store time zone is empty (Intl throws on TS)"));
    }
    let row = query_one_c(ctx, "select to_char($1::timestamptz at time zone $2, 'YYYY-MM-DD')", &[&now(), &tz]).await?;
    Ok(row.get(0))
}

/// A piece of store credit coming back (`StoreCreditReturnPiece`).
#[derive(Debug, Clone)]
pub(super) struct Piece {
    pub amount: i64,
    pub expires: Option<Dt>,
    pub restores_spent: bool,
    pub points: bool,
}

#[derive(Debug, Clone)]
struct SpentPart {
    amount: i64,
    expires: Option<Dt>,
    points: bool,
}

/// `spentStoreCreditParts`: who paid the order with store credit, and each part of what they
/// spent with the expiry of the credit it came from.
async fn spent_parts(ctx: &Ctx<'_>, order: Uuid) -> R<(Option<Uuid>, Vec<SpentPart>)> {
    let spender: Option<Uuid> = query_opt_c(
        ctx,
        r#"select "customer_id" from "store_credit_entry" where ("store_credit_entry"."order_id" = $1 and "store_credit_entry"."kind" = 'payment') limit 1"#,
        &[&order],
    )
    .await?
    .map(|r| r.get(0));
    let Some(customer) = spender else { return Ok((None, Vec::new())) };
    let lines = ledger_of(ctx, customer).await?;
    let points: Vec<Uuid> = lines.iter().filter(|l| l.kind == "loyalty").map(|l| l.id).collect();
    let mut parts: Vec<SpentPart> = Vec::new();
    open_lots(&lines, |line, amount, expires, entry| {
        if line.kind != "payment" || line.order != Some(order) {
            return;
        }
        let is_points = entry.is_some_and(|e| points.contains(&e));
        parts.push(SpentPart { amount, expires, points: is_points });
    });
    Ok((Some(customer), parts))
}

/// `splitReturn`: `amount` of the spent parts, latest expiry first (never-expiring first of
/// all), after skipping what came back already; anything over comes back never expiring.
fn split_return(parts: &[SpentPart], amount: i64, already: i64) -> Vec<SpentPart> {
    let time = |d: Option<Dt>| d.map(|x| x.timestamp_millis() as f64).unwrap_or(f64::INFINITY);
    let mut ordered: Vec<SpentPart> = parts.to_vec();
    ordered.sort_by(|a, b| time(b.expires).partial_cmp(&time(a.expires)).unwrap_or(std::cmp::Ordering::Equal));
    let mut out: Vec<SpentPart> = Vec::new();
    let push = |out: &mut Vec<SpentPart>, amount: i64, expires: Option<Dt>, points: bool| {
        if let Some(same) = out.iter_mut().find(|o| time(o.expires) == time(expires) && o.points == points) {
            same.amount += amount;
        } else {
            out.push(SpentPart { amount, expires, points });
        }
    };
    let mut skip = already;
    let mut left = amount;
    for part in &ordered {
        if left <= 0 {
            break;
        }
        let mut available = part.amount;
        let skipped = skip.min(available);
        skip -= skipped;
        available -= skipped;
        if available <= 0 {
            continue;
        }
        let take = left.min(available);
        push(&mut out, take, part.expires, part.points);
        left -= take;
    }
    if left > 0 {
        push(&mut out, left, None, false);
    }
    out
}

/// `returnedSpentPaise`: the order's store credit already given back (released holds, refunds).
async fn returned_spent(ctx: &Ctx<'_>, order: Uuid) -> R<i64> {
    let paid = query_c(
        ctx,
        r#"select "id", "status", "error", "amount_paise" from "payment" where ("payment"."order_id" = $1 and "payment"."provider" = 'store_credit')"#,
        &[&order],
    )
    .await?;
    let released: i64 = paid
        .iter()
        .filter(|p| p.get::<_, String>(1) == "cancelled" && p.get::<_, Option<String>>(2).as_deref() == Some(STORE_CREDIT_RELEASED))
        .map(|p| p.get::<_, i32>(3) as i64)
        .sum();
    let ids: Vec<Uuid> = paid.iter().map(|p| p.get(0)).collect();
    let refunded = if ids.is_empty() {
        0
    } else {
        query_one_c(
            ctx,
            r#"select coalesce(sum("amount_paise"), 0)::int8 from "refund" where ("refund"."payment_id" = any($1) and "refund"."status" <> 'failed')"#,
            &[&ids],
        )
        .await?
        .get::<_, i64>(0)
    };
    Ok(released + refunded)
}

/// `spentStoreCreditReturn`: how spent store credit comes back. `expires_on`: None = left out
/// (each part keeps its credit's expiry), Some(None) = never, Some(Some(day)) = staff's day.
pub(super) async fn spent_return(ctx: &Ctx<'_>, order: Uuid, customer: Uuid, amount: i64, expires_on: Option<Option<&str>>, open: i64) -> R<Vec<Piece>> {
    let chosen: Option<Option<Dt>> = match expires_on {
        None => None,
        Some(None) => Some(None),
        Some(Some(day)) => Some(Some(credit_expiry_at(ctx, day).await?)),
    };
    let (spender, parts) = spent_parts(ctx, order).await?;
    if spender != Some(customer) {
        return Ok(vec![Piece { amount, expires: chosen.flatten(), restores_spent: false, points: false }]);
    }
    let already = returned_spent(ctx, order).await? - open;
    let pieces = split_return(&parts, amount, already);
    let Some(chosen) = chosen else {
        return Ok(pieces.into_iter().map(|p| Piece { amount: p.amount, expires: p.expires, restores_spent: true, points: p.points }).collect());
    };
    let points: Vec<&SpentPart> = pieces.iter().filter(|p| p.points).collect();
    let rest = amount - points.iter().map(|p| p.amount).sum::<i64>();
    let mut out = Vec::new();
    if rest > 0 {
        out.push(Piece { amount: rest, expires: chosen, restores_spent: false, points: false });
    }
    for p in points {
        out.push(Piece { amount: p.amount, expires: p.expires, restores_spent: true, points: true });
    }
    Ok(out)
}

/// `payOrderWithStoreCredit` (for "Collect payment → Store credit" and the drafts' credit): takes
/// `amount` from the order's customer's balance for that order.
#[allow(dead_code)] // for collectPayment / drafts (next round)
pub(super) async fn pay_order_with_store_credit(ctx: &Ctx<'_>, order: Uuid, amount: i64, staff_user: Option<String>, staff_email: Option<String>) -> R<Result<i64, ScErr>> {
    let o = query_opt_c(ctx, r#"select "id", "number", "customer_id" from "order" where "order"."id" = $1"#, &[&order]).await?;
    let Some((number, Some(customer))) = o.map(|r| (r.get::<_, i32>(1), r.get::<_, Option<Uuid>>(2))) else {
        return Ok(Err(sc_err(false, "This order has no customer, so there is no store credit to take.")));
    };
    let c = Change {
        customer,
        amount: -amount,
        kind: "payment".into(),
        reason: format!("Paid order #{number}"),
        staff_user,
        staff_email,
        order: Some(order),
        ..Default::default()
    };
    Ok(change_store_credit(ctx, &c, now()).await?.map(|(b, _)| b))
}

/// `refundToStoreCredit`: onto the balance of the order's customer. An order with no customer but
/// an email or phone would make a customer record (`createCustomer`): that hands back. An order
/// with neither is refused. `spent`: the order's own store credit payment coming back.
pub(super) async fn refund_to_store_credit(ctx: &Ctx<'_>, order: Uuid, amount: i64, staff_email: Option<String>, reason: Option<String>, expires_on: Option<Option<&str>>, spent: bool) -> R<Result<(Uuid, i64), ScErr>> {
    let Some(o) = query_opt_c(ctx, r#"select "number", "customer_id", "email", "phone" from "order" where "order"."id" = $1"#, &[&order]).await? else {
        return Ok(Err(sc_err(true, "Order not found")));
    };
    let number: i32 = o.get(0);
    let customer = match o.get::<_, Option<Uuid>>(1) {
        Some(c) => c,
        None => {
            let email: Option<String> = o.get(2);
            let phone: Option<String> = o.get(3);
            let has = |s: &Option<String>| s.as_deref().is_some_and(|x| !js_trim(x).is_empty());
            if has(&email) || has(&phone) {
                return Err(back("store credit holder would be made from the order's email or phone (createCustomer stays on TS)"));
            }
            return Ok(Err(sc_err(false, "This order has no customer to hold store credit; refund to the original payment instead.")));
        }
    };
    let pieces = if spent {
        spent_return(ctx, order, customer, amount, expires_on, 0).await?
    } else {
        let expires = match expires_on.flatten() {
            Some(day) => Some(credit_expiry_at(ctx, day).await?),
            None => None,
        };
        vec![Piece { amount, expires, restores_spent: false, points: false }]
    };
    let mut balance = 0;
    for p in pieces {
        let c = Change {
            customer,
            amount: p.amount,
            kind: if p.points { "loyalty".into() } else { "refund".into() },
            reason: reason.clone().unwrap_or_else(|| format!("Refund for order #{number}")),
            staff_user: None,
            staff_email: staff_email.clone(),
            order: Some(order),
            expires: p.expires,
            gift_card: None,
            restores_spent: p.restores_spent,
        };
        match change_store_credit(ctx, &c, now()).await? {
            Ok((b, _)) => balance = b,
            Err(e) => return Ok(Err(e)),
        }
    }
    Ok(Ok((customer, balance)))
}

/// A StoreCreditError as `storeCredit.*` reports it: a missing customer 404, the rest 400.
fn sc_out(e: ScErr) -> Out {
    if e.not_found {
        not_found(&e.msg)
    } else {
        bad(e.msg)
    }
}

// ---- storeCredit.adjust / storeCredit.moveGiftCards -------------------------------------------

/// `storeCredit.adjust`: staff add (with an optional expiry day) or remove credit with a reason.
pub async fn sc_adjust(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_sc_adjust"), &i)?;
    let customer = uid_at(&input, "customerId")?;
    let amount = input.get("amountPaise").and_then(Value::as_i64).ok_or_else(|| back("input: amountPaise"))?;
    if amount == 0 {
        return Err(back("input: zod refine refuses 0 (TS answers)"));
    }
    let reason = s_at(&input, "reason").unwrap_or_default().to_string();
    let expires = match s_at(&input, "expiresOn") {
        Some(day) if !day.is_empty() => Some(credit_expiry_at(ctx, day).await?),
        _ => None,
    };
    let c = Change {
        customer,
        amount,
        kind: "adjustment".into(),
        reason,
        staff_user: Some(ctx.scope.member.user_id.clone()),
        staff_email: Some(ctx.session.email.clone()),
        expires,
        ..Default::default()
    };
    let (balance, entry) = change_store_credit(ctx, &c, now()).await?.map_err(sc_out)?;
    let out = V::obj().set("balancePaise", balance).set("entryId", entry.to_string()).build();
    record_change(ctx, "storeCredit.adjust", &i, &out).await;
    Ok(out)
}

fn skipped(id: Uuid, reason: &str) -> V {
    V::obj().set("giftCardId", id.to_string()).set("status", "skipped").set("reason", reason).build()
}

/// `moveGiftCardToStoreCredit` for one card, inside the caller's savepoint. Ok(Err) is a
/// StoreCreditError (the caller rolls the savepoint back and reports it as refused).
async fn move_one_card(ctx: &Ctx<'_>, id: Uuid) -> R<Result<V, ScErr>> {
    let Some(card) = query_opt_c(
        ctx,
        r#"select "disabled_at" is not null, "balance_paise", "currency", "expires_on"::text, "customer_id", "recipient_email", "recipient_name", "last_characters" from "gift_card" where "gift_card"."id" = $1 for update"#,
        &[&id],
    )
    .await?
    else {
        return Ok(Ok(skipped(id, "not_found")));
    };
    if let Some(done) = query_opt_c(ctx, r#"select "customer_id", "amount_paise" from "store_credit_entry" where "store_credit_entry"."gift_card_id" = $1"#, &[&id]).await? {
        return Ok(Ok(V::obj()
            .set("giftCardId", id.to_string())
            .set("status", "already_moved")
            .set("customerId", done.get::<_, Uuid>(0).to_string())
            .set("amountPaise", done.get::<_, i32>(1))
            .build()));
    }
    let balance = card.get::<_, i32>(1) as i64;
    if card.get::<_, bool>(0) {
        return Ok(Ok(skipped(id, "disabled")));
    }
    if balance <= 0 {
        return Ok(Ok(skipped(id, "empty")));
    }
    if card.get::<_, String>(2) != "INR" {
        return Ok(Ok(skipped(id, "currency")));
    }
    let expires_on: Option<String> = card.get(3);
    if let Some(day) = expires_on.as_deref() {
        if day < store_today(ctx).await?.as_str() {
            return Ok(Ok(skipped(id, "expired")));
        }
    }
    // `holderOf`: the card's customer when they still exist; else one found or made from its email.
    let mut holder: Option<Uuid> = None;
    if let Some(c) = card.get::<_, Option<Uuid>>(4) {
        holder = query_opt_c(ctx, r#"select "id" from "customer" where "customer"."id" = $1"#, &[&c]).await?.map(|r| r.get(0));
    }
    let customer = match holder {
        Some(c) => c,
        None => {
            let email: Option<String> = card.get(5);
            if email.as_deref().map(js_trim).is_none_or(str::is_empty) {
                return Ok(Ok(skipped(id, "no_customer")));
            }
            return Err(back("gift card's holder is found or made from its email (createCustomer stays on TS)"));
        }
    };
    let last: String = card.get(7);
    let expires = match expires_on.as_deref() {
        Some(day) => Some(credit_expiry_at(ctx, day).await?),
        None => None,
    };
    let author = Some(ctx.session.email.clone());
    let c = Change {
        customer,
        amount: balance,
        kind: "adjustment".into(),
        reason: format!("Moved from gift card ending {last}"),
        staff_user: Some(ctx.scope.member.user_id.clone()),
        staff_email: author.clone(),
        gift_card: Some(id),
        expires,
        ..Default::default()
    };
    if let Err(e) = change_store_credit(ctx, &c, now()).await? {
        return Ok(Err(e));
    }
    if gift_card_balance(ctx, id, -balance, "adjustment", None, None, Some("Moved to the customer's store credit balance"), author.as_deref()).await?.is_err() {
        return Err(back("gift card balance change refused while moving (TS answers 500)"));
    }
    set_card_disabled(ctx, id, true, author.as_deref()).await?;
    Ok(Ok(V::obj()
        .set("giftCardId", id.to_string())
        .set("status", "moved")
        .set("customerId", customer.to_string())
        .set("amountPaise", balance)
        .build()))
}

/// `storeCredit.moveGiftCards`: each picked card (once) in its own savepoint; a StoreCreditError
/// rolls that card back and reports it as refused.
pub async fn sc_move_gift_cards(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_sc_move_gift_cards"), &i)?;
    let mut ids: Vec<Uuid> = Vec::new();
    for v in input.get("giftCardIds").and_then(Value::as_array).cloned().unwrap_or_default() {
        let id = uid(v.as_str().unwrap_or_default())?;
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    if ctx.keys.current.is_none() {
        return Err(back("no SETTINGS_SECRET"));
    }
    let mut results: Vec<V> = Vec::new();
    for id in ids {
        exec_c(ctx, "savepoint money_move_card", &[]).await?;
        match move_one_card(ctx, id).await? {
            Ok(v) => {
                exec_c(ctx, "release savepoint money_move_card", &[]).await?;
                results.push(v);
            }
            Err(e) => {
                exec_c(ctx, "rollback to savepoint money_move_card", &[]).await?;
                results.push(V::obj().set("giftCardId", id.to_string()).set("status", "skipped").set("reason", "refused").set("message", e.msg).build());
            }
        }
    }
    let out = V::A(results);
    record_change(ctx, "storeCredit.moveGiftCards", &i, &out).await;
    Ok(out)
}

// ---- gift cards ------------------------------------------------------------------------------

const GIFT_CARD_MAX_VALUE_PAISE: i64 = 20_000_000;
const GIFT_CARD_CODE_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// `GiftCardError`: the reason and message `giftCards.*` turn into a 400 (409 for a taken code)
/// with `data.reason`.
#[derive(Debug, Clone)]
pub(super) struct GcErr {
    pub reason: &'static str,
    pub msg: String,
}

impl GcErr {
    fn new(reason: &'static str, msg: &str) -> GcErr {
        GcErr { reason, msg: msg.to_string() }
    }
    fn into_out(self) -> Out {
        let (code, status) = if self.reason == "code_taken" { ("CONFLICT", 409) } else { ("BAD_REQUEST", 400) };
        Out::Err(RpcError::new(code, status, self.msg).with_data(json!({ "reason": self.reason })))
    }
}

/// A whole `gift_card` row as Drizzle's `returning()` hands it back (`expires_on` as its text).
async fn card_cols(ctx: &Ctx<'_>) -> R<String> {
    Ok(returning_list(ctx, "gift_card").await?.replace(r#""expires_on" as "expiresOn""#, r#""expires_on"::text as "expiresOn""#))
}

/// `normaliseGiftCardCode`: upper case, letters and digits only. Non-ASCII hands back (JS upper
/// casing can turn one letter into two, e.g. ß → SS).
fn normalise_code(raw: &str) -> R<String> {
    if !raw.is_ascii() {
        return Err(back("gift card code with non-ASCII text (JS upper casing)"));
    }
    Ok(raw.to_ascii_uppercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect())
}

/// `generateGiftCardCode`: 12 characters from the unambiguous alphabet.
fn generate_code() -> String {
    use aes_gcm::aead::rand_core::RngCore;
    let mut bytes = [0u8; 12];
    aes_gcm::aead::OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| GIFT_CARD_CODE_ALPHABET[(b & 31) as usize] as char).collect()
}

/// `hashGiftCardCode(storeId, code)`.
fn code_hash(store: Uuid, code: &str) -> String {
    Sha256::digest(format!("{store}:{code}").as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `x?.trim().toLowerCase() || null` on an optional email.
fn email_or_null(v: &Value, k: &str) -> R<Option<String>> {
    match s_at(v, k) {
        Some(s) => {
            let t = lower_ascii(js_trim(s))?;
            Ok(if t.is_empty() { None } else { Some(t) })
        }
        None => Ok(None),
    }
}

/// `x?.trim() || null`.
fn trim_or_null(v: &Value, k: &str) -> Option<String> {
    s_at(v, k).map(js_trim).filter(|s| !s.is_empty()).map(String::from)
}

/// `changeGiftCardBalance`: money back onto a card (a refund) or a merchant adjustment; disabled
/// and expired cards too; never below zero or above ₹2,00,000. Ok(Ok(row)) is the updated row.
#[allow(clippy::too_many_arguments)]
pub(super) async fn gift_card_balance(ctx: &Ctx<'_>, id: Uuid, amount: i64, kind: &str, order: Option<Uuid>, payment: Option<Uuid>, note: Option<&str>, author: Option<&str>) -> R<Result<V, GcErr>> {
    if amount == 0 {
        return Ok(Err(GcErr::new("invalid", "Enter an amount")));
    }
    let Some(card) = query_opt_c(ctx, r#"select "balance_paise" from "gift_card" where "gift_card"."id" = $1 for update"#, &[&id]).await? else {
        return Ok(Err(GcErr::new("not_found", "Gift card not found")));
    };
    let next = card.get::<_, i32>(0) as i64 + amount;
    if next < 0 {
        return Ok(Err(GcErr::new("invalid", "The balance cannot go below zero")));
    }
    if next > GIFT_CARD_MAX_VALUE_PAISE {
        return Ok(Err(GcErr::new("invalid", "The balance cannot go above ₹2,00,000")));
    }
    let cols = card_cols(ctx).await?;
    let row = query_one_c(
        ctx,
        // rust-api-ok: the column list is built from the table's own columns
        &format!(r#"update "gift_card" set "balance_paise" = $1, "updated_at" = $2 where "gift_card"."id" = $3 returning {cols}"#),
        &[&(next as i32), &now(), &id],
    )
    .await?;
    let note = note.map(js_trim).filter(|s| !s.is_empty());
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "gift_card_transaction" ("id", "store_id", "gift_card_id", "kind", "amount_paise", "balance_after_paise", "order_id", "payment_id", "note", "author", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, $9, default)"#),
        &[&store_of(ctx), &id, &kind, &(amount as i32), &(next as i32), &order, &payment, &note, &author],
    )
    .await?;
    Ok(Ok(row_v(&row)))
}

/// `setGiftCardDisabled`: switch a card off or on, with a zero-amount history line; None when
/// there is no such card.
async fn set_card_disabled(ctx: &Ctx<'_>, id: Uuid, disabled: bool, author: Option<&str>) -> R<Option<V>> {
    let cols = card_cols(ctx).await?;
    let at = now();
    let disabled_at: Option<Dt> = disabled.then_some(at);
    let Some(row) = query_opt_c(
        ctx,
        // rust-api-ok: the column list is built from the table's own columns
        &format!(r#"update "gift_card" set "disabled_at" = $1, "updated_at" = $2 where "gift_card"."id" = $3 returning {cols}, "balance_paise" as "__balance""#),
        &[&disabled_at, &at, &id],
    )
    .await?
    else {
        return Ok(None);
    };
    let balance: i32 = row.get("__balance");
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "gift_card_transaction" ("id", "store_id", "gift_card_id", "kind", "amount_paise", "balance_after_paise", "order_id", "payment_id", "note", "author", "created_at") values ({NEW_ID_SQL}, $1, $2, 'adjustment', 0, $3, default, default, $4, $5, default)"#),
        &[&store_of(ctx), &id, &balance, &(if disabled { "Card disabled" } else { "Card enabled" }), &author],
    )
    .await?;
    let V::O(mut fields) = row_v(&row) else { return Ok(None) };
    fields.retain(|(k, _)| k != "__balance");
    Ok(Some(V::O(fields)))
}

/// `giftCards.issue` (`issueGiftCard`, manual): the code comes back in full once; only its hash
/// and an encrypted copy are stored. `send` (email the code) hands back.
pub async fn gc_issue(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_gc_issue"), &i)?;
    if input.get("send").and_then(Value::as_bool) == Some(true) {
        return Err(back("giftCards.issue with send emails the code (sends stay on TS)"));
    }
    let secret = ctx.keys.current.clone().ok_or_else(|| back("no SETTINGS_SECRET"))?;
    let value = input.get("valuePaise").and_then(Value::as_i64).ok_or_else(|| back("input: valuePaise"))?;
    if value <= 0 || value > GIFT_CARD_MAX_VALUE_PAISE {
        return Err(GcErr::new("invalid", "Enter a gift card value between ₹1 and ₹2,00,000").into_out());
    }
    let customer = opt_uuid_at(&input, "customerId")?;
    if let Some(c) = customer {
        if query_opt_c(ctx, r#"select "id" from "customer" where "customer"."id" = $1"#, &[&c]).await?.is_none() {
            return Err(GcErr::new("invalid", "Customer not found").into_out());
        }
    }
    let mut code = generate_code();
    if let Some(raw) = s_at(&input, "code").filter(|s| !js_trim(s).is_empty()) {
        code = normalise_code(raw)?;
        if code.len() < 8 || code.len() > 20 {
            return Err(GcErr::new("invalid", "Gift card codes are 8 to 20 letters and digits").into_out());
        }
    }
    let store = store_of(ctx);
    let hash = code_hash(store, &code);
    if query_opt_c(ctx, r#"select "id" from "gift_card" where "gift_card"."code_hash" = $1"#, &[&hash]).await?.is_some() {
        return Err(GcErr::new("code_taken", "Another gift card already uses this code").into_out());
    }
    let expires_on = s_at(&input, "expiresOn").filter(|s| !s.is_empty()).map(String::from);
    if let Some(day) = expires_on.as_deref() {
        if day < store_today(ctx).await?.as_str() {
            return Err(GcErr::new("invalid", "The expiry date is in the past").into_out());
        }
    }
    let cipher = crate::crypto::encrypt_secret(&code, &secret);
    let last: String = code.chars().skip(code.len().saturating_sub(4)).collect();
    let created_by = ctx.session.email.clone();
    let row = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "gift_card" ("id", "store_id", "code_hash", "code_cipher", "last_characters", "initial_value_paise", "balance_paise", "expires_on", "customer_id", "recipient_email", "recipient_name", "message", "note", "source", "order_id", "order_line_id", "line_index", "created_by") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $5, $6::text::date, $7, $8, $9, $10, $11, 'manual', null, null, null, $12) returning "id", "initial_value_paise", "balance_paise""#
        ),
        &[
            &store,
            &hash,
            &cipher,
            &last,
            &(value as i32),
            &expires_on,
            &customer,
            &email_or_null(&input, "recipientEmail")?,
            &trim_or_null(&input, "recipientName"),
            &trim_or_null(&input, "message"),
            &trim_or_null(&input, "note"),
            &created_by,
        ],
    )
    .await?;
    let id: Uuid = row.get(0);
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "gift_card_transaction" ("id", "store_id", "gift_card_id", "kind", "amount_paise", "balance_after_paise", "order_id", "payment_id", "note", "author", "created_at") values ({NEW_ID_SQL}, $1, $2, 'issue', $3, $4, null, default, default, $5, default)"#),
        &[&store, &id, &row.get::<_, i32>(1), &row.get::<_, i32>(2), &created_by],
    )
    .await?;
    let out = V::obj().set("id", id.to_string()).set("code", code).set("delivery", V::A(Vec::new())).build();
    record_change(ctx, "giftCards.issue", &i, &out).await;
    Ok(out)
}

/// `giftCards.update` (`updateGiftCard`): only the fields sent change; the row, or null.
pub async fn gc_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_gc_update"), &i)?;
    let id = uid_at(&input, "id")?;
    let mut sets: Vec<String> = vec![r#""updated_at" = $2"#.into()];
    let mut vals: Vec<Box<dyn tokio_postgres::types::ToSql + Sync + Send>> = vec![Box::new(id), Box::new(now())];
    let mut put = |col: &str, cast: &str, v: Box<dyn tokio_postgres::types::ToSql + Sync + Send>| {
        vals.push(v);
        sets.push(format!(r#""{col}" = ${}{cast}"#, vals.len()));
    };
    if input.get("expiresOn").is_some() {
        put("expires_on", "::text::date", Box::new(s_at(&input, "expiresOn").map(String::from)));
    }
    if input.get("note").is_some() {
        put("note", "", Box::new(trim_or_null(&input, "note")));
    }
    if let Some(c) = opt_uuid_at(&input, "customerId")? {
        if query_opt_c(ctx, r#"select "id" from "customer" where "customer"."id" = $1"#, &[&c]).await?.is_none() {
            // Not wrapped in `surface` on TS: the GiftCardError is a 500 there.
            return Err(back("giftCards.update: customer not found (TS answers 500)"));
        }
    }
    if input.get("customerId").is_some() {
        put("customer_id", "", Box::new(opt_uuid_at(&input, "customerId")?));
    }
    if input.get("recipientEmail").is_some() {
        put("recipient_email", "", Box::new(email_or_null(&input, "recipientEmail")?));
    }
    if input.get("recipientName").is_some() {
        put("recipient_name", "", Box::new(trim_or_null(&input, "recipientName")));
    }
    if input.get("usageLimit").is_some() {
        put("usage_limit", "", Box::new(input.get("usageLimit").and_then(Value::as_i64).map(|n| n as i32)));
    }
    let cols = card_cols(ctx).await?;
    let p: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = vals.iter().map(|b| b.as_ref() as &(dyn tokio_postgres::types::ToSql + Sync)).collect();
    let row = query_opt_c(
        ctx,
        // rust-api-ok: column names and casts are fixed strings above; the column list is the table's own
        &format!(r#"update "gift_card" set {} where "gift_card"."id" = $1 returning {cols}"#, sets.join(", ")),
        &p,
    )
    .await?;
    let out = row.as_ref().map(row_v).unwrap_or(V::Null);
    record_change(ctx, "giftCards.update", &i, &out).await;
    Ok(out)
}

/// `giftCards.setDisabled`: the row, or null.
pub async fn gc_set_disabled(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_gc_set_disabled"), &i)?;
    let id = uid_at(&input, "id")?;
    let disabled = input.get("disabled").and_then(Value::as_bool).unwrap_or(false);
    let out = set_card_disabled(ctx, id, disabled, Some(&ctx.session.email)).await?.unwrap_or(V::Null);
    record_change(ctx, "giftCards.setDisabled", &i, &out).await;
    Ok(out)
}

/// `giftCards.adjust`: a merchant adjustment with a note.
pub async fn gc_adjust(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_gc_adjust"), &i)?;
    let id = uid_at(&input, "id")?;
    let amount = input.get("amountPaise").and_then(Value::as_i64).ok_or_else(|| back("input: amountPaise"))?;
    if amount == 0 {
        return Err(back("input: zod refine refuses 0 (TS answers)"));
    }
    let note = s_at(&input, "note").map(String::from);
    let out = gift_card_balance(ctx, id, amount, "adjustment", None, None, note.as_deref(), Some(&ctx.session.email)).await?.map_err(GcErr::into_out)?;
    record_change(ctx, "giftCards.adjust", &i, &out).await;
    Ok(out)
}

/// `createGiftCardProduct`'s `slug`.
fn gift_slug(s: &str) -> R<String> {
    let lower = lower_ascii(s)?;
    let mut out = String::new();
    let mut dash = false;
    for c in lower.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if dash {
                out.push('-');
                dash = false;
            }
            out.push(c);
        } else {
            dash = true;
        }
    }
    if dash {
        out.push('-');
    }
    let trimmed = out.trim_matches('-');
    let cut: String = trimmed.chars().take(60).collect();
    Ok(if cut.is_empty() { "gift-card".to_string() } else { cut })
}

/// `giftCards.createProduct`: a draft product with one "Denomination" option and an untracked,
/// untaxed variant per value.
pub async fn gc_create_product(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_gc_create_product"), &i)?;
    let title = js_trim(s_at(&input, "title").unwrap_or_default()).to_string();
    if title.is_empty() {
        return Err(GcErr::new("invalid", "Give the gift card product a title").into_out());
    }
    let mut values: Vec<i64> = Vec::new();
    for v in input.get("denominationsPaise").and_then(Value::as_array).cloned().unwrap_or_default() {
        let n = v.as_i64().ok_or_else(|| back("input: denominationsPaise"))?;
        if !values.contains(&n) {
            values.push(n);
        }
    }
    values.sort_unstable();
    if values.is_empty() {
        return Err(GcErr::new("invalid", "Add at least one denomination").into_out());
    }
    if values.iter().any(|&v| v <= 0 || v > GIFT_CARD_MAX_VALUE_PAISE) {
        return Err(GcErr::new("invalid", "Denominations are between ₹1 and ₹2,00,000").into_out());
    }
    let store = store_of(ctx);
    let base = gift_slug(&title)?;
    let taken: Vec<String> = query_c(ctx, r#"select "handle" from "product" where "product"."store_id" = $1"#, &[&store]).await?.iter().map(|r| r.get(0)).collect();
    let mut handle = base.clone();
    let mut n = 2;
    while taken.contains(&handle) {
        handle = format!("{base}-{n}");
        n += 1;
    }
    let p: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "product" ("id", "store_id", "handle", "title", "product_type", "status", "is_gift_card", "tax_included") values ({NEW_ID_SQL}, $1, $2, $3, 'Gift card', 'draft', true, true) returning "id""#),
        &[&store, &handle, &title],
    )
    .await?
    .get(0);
    let opt: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "product_option" ("id", "store_id", "product_id", "name", "position") values ({NEW_ID_SQL}, $1, $2, 'Denomination', 0) returning "id""#),
        &[&store, &p],
    )
    .await?
    .get(0);
    for (i_, value) in values.iter().enumerate() {
        let label = format_inr(*value);
        let pos = i_ as i32;
        let ov: Uuid = query_one_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "product_option_value" ("id", "store_id", "option_id", "value", "position") values ({NEW_ID_SQL}, $1, $2, $3, $4) returning "id""#),
            &[&store, &opt, &label, &pos],
        )
        .await?
        .get(0);
        let v: Uuid = query_one_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "variant" ("id", "store_id", "product_id", "title", "price_paise", "taxable", "track_inventory", "weight_grams", "position") values ({NEW_ID_SQL}, $1, $2, $3, $4, false, false, 0, $5) returning "id""#),
            &[&store, &p, &label, &(*value as i32), &pos],
        )
        .await?
        .get(0);
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "variant_option_value" ("id", "store_id", "variant_id", "option_value_id") values ({NEW_ID_SQL}, $1, $2, $3)"#),
            &[&store, &v, &ov],
        )
        .await?;
    }
    let out = V::obj().set("id", p.to_string()).build();
    record_change(ctx, "giftCards.createProduct", &i, &out).await;
    Ok(out)
}

/// `giftCards.saveSettings`: the parsed settings onto the store, answered back.
pub async fn gc_save_settings(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_gc_save_settings"), &i)?;
    let months = input.get("expiryMonths").cloned().unwrap_or(Value::Null);
    let mut m = Map::new();
    m.insert("expiryMonths".into(), months.clone());
    let settings = Value::Object(m);
    exec_c(ctx, r#"update "store" set "gift_cards" = $1 where "store"."id" = $2"#, &[&settings, &store_of(ctx)]).await?;
    let out = V::obj().set("expiryMonths", match months.as_i64() { Some(n) => V::I(n), None => V::Null }).build();
    record_change(ctx, "giftCards.saveSettings", &i, &out).await;
    Ok(out)
}

// ---- orders.refund / orders.capture ----------------------------------------------------------

const IMPORTED_READ_ONLY: &str = "This order was imported and is read-only. Notes and tags can still be changed.";

/// `assertNotImported({ paymentId })`.
async fn payment_imported(ctx: &Ctx<'_>, payment: Uuid) -> R<bool> {
    Ok(query_opt_c(
        ctx,
        r#"select "order"."imported_from" from "payment" inner join "order" on "order"."id" = "payment"."order_id" where "payment"."id" = $1"#,
        &[&payment],
    )
    .await?
    .and_then(|r| r.get::<_, Option<String>>(0))
    .is_some())
}

/// `refundPresentment(p, already, paise)`: what a refund is in the payment's own currency; None
/// on a rupee payment.
fn refund_presentment(currency: &str, amount_minor: Option<i64>, payment_paise: i64, already: i64, paise: i64) -> Option<(String, i64)> {
    let cur = currency.to_ascii_uppercase();
    let minor = amount_minor?;
    if cur == "INR" {
        return None;
    }
    let to_minor = |p: i64| -> i64 {
        if p >= payment_paise {
            minor
        } else {
            js_round((minor as f64 * p as f64) / payment_paise as f64)
        }
    };
    Some((cur, (to_minor(already + paise) - to_minor(already)).max(0)))
}

/// The gateway a refund goes through, resolved before anything moves (None: not usable).
enum Gate {
    Razorpay(Option<super::kit_writes_money2::Rzp>),
    Other(Option<super::kit_writes_money3::Gw>),
}

/// `orders.refund` (`refundOrderPayment` → `refundPayment`): money paid from a gift card goes
/// back onto it, store credit onto the balance, cash on delivery and money recorded by hand is
/// only recorded. A gateway refund goes through Razorpay, Cashfree, Snapmint, Velocity or
/// Decentro (kit_writes_money2/3); any other gateway hands back before anything is written.
pub async fn orders_refund(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_refund"), &i)?;
    let payment = uid_at(&input, "paymentId")?;
    let amount = input.get("amountPaise").and_then(Value::as_i64).ok_or_else(|| back("input: amountPaise"))?;
    let manual = input.get("manual").and_then(Value::as_bool) == Some(true);
    let method = s_at(&input, "method").map(String::from);
    let reason: Option<String> = s_at(&input, "reason").map(String::from);
    let expires_on: Option<Option<String>> = match input.get("storeCreditExpiresOn") {
        None => None,
        Some(Value::String(s)) => Some(Some(s.clone())),
        Some(_) => Some(None),
    };
    let hand_only = manual || method.as_deref() == Some("store_credit");
    if !hand_only && payment_imported(ctx, payment).await? {
        return Err(bad(IMPORTED_READ_ONLY));
    }
    if query_opt_c(ctx, r#"select "id" from "payment" where "payment"."id" = $1"#, &[&payment]).await?.is_none() {
        let out = V::Null;
        record_change(ctx, "orders.refund", &i, &out).await;
        return Ok(out);
    }
    if amount <= 0 {
        return Err(bad("Refund amount must be a positive whole number of paise"));
    }
    let Some(head) = query_opt_c(ctx, r#"select "order_id" from "payment" where "payment"."id" = $1"#, &[&payment]).await? else {
        return Err(bad("Payment not found"));
    };
    let order: Uuid = head.get(0);
    query_c(ctx, r#"select "id" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let Some(p) = query_opt_c(
        ctx,
        r#"select "store_id", "status", "amount_paise", "provider", "provider_payment_id", "currency", "amount_minor"::int8, "provider_ref" from "payment" where "payment"."id" = $1 for update"#,
        &[&payment],
    )
    .await?
    else {
        return Err(bad("Payment not found"));
    };
    if p.get::<_, Uuid>(0) != store_of(ctx) {
        return Err(back("payment of another store on this order (TS refuses)"));
    }
    let status: String = p.get(1);
    if status != "captured" && status != "refunded" {
        return Err(bad("Only captured payments can be refunded"));
    }
    let paid = p.get::<_, i32>(2) as i64;
    let provider: String = p.get(3);
    let provider_payment_id: Option<String> = p.get(4);
    let currency: String = p.get(5);
    let amount_minor: Option<i64> = p.get(6);
    let provider_ref: Option<String> = p.get(7);
    let already = query_one_c(
        ctx,
        r#"select coalesce(sum("amount_paise"), 0)::int8 from "refund" where ("refund"."payment_id" = $1 and "refund"."status" <> 'failed')"#,
        &[&payment],
    )
    .await?
    .get::<_, i64>(0);
    let remaining = paid - already;
    if amount > remaining {
        return Err(bad(format!("Only {remaining} paise left to refund on this payment")));
    }
    let to_gift_card = provider == "gift_card";
    let store_credit = (method.as_deref() == Some("store_credit") || provider == "store_credit") && !to_gift_card;
    let offline = provider == "cod" || provider == "manual" || ((manual || store_credit) && !to_gift_card);
    // A gateway refund: the provider is resolved before anything moves, as `providerForPayment`
    // is in TS. Gateways not ported (an app's own provider) stay on TS.
    let gateway = if !to_gift_card && !offline {
        if provider == "razorpay" || provider == "razorpay_upi" {
            Some(Gate::Razorpay(super::kit_writes_money2::admin_razorpay(ctx, &provider).await?))
        } else if super::kit_writes_money3::OTHER_GATEWAYS.contains(&provider.as_str()) {
            Some(Gate::Other(super::kit_writes_money3::admin_gateway(ctx, &provider).await?))
        } else {
            return Err(back(format!("gateway refund through {provider} (not ported)")));
        }
    } else {
        None
    };
    let row_method: Option<String> = if store_credit {
        Some("store_credit".into())
    } else if offline {
        method.clone()
    } else {
        None
    };
    if store_credit {
        let staff = Some(ctx.session.email.clone());
        let exp = expires_on.as_ref().map(|o| o.as_deref());
        if let Err(e) = refund_to_store_credit(ctx, order, amount, staff, None, exp, provider == "store_credit").await? {
            return Err(bad(e.msg));
        }
    }
    let mut refund_status = "manual";
    let mut provider_refund_id: Option<String> = None;
    let mut presentment: Option<(String, i64)> = None;
    if to_gift_card {
        let Some(card) = provider_payment_id.clone() else {
            return Err(bad("Gift card payment has no card"));
        };
        refund_status = "processed";
        provider_refund_id = Some(card);
    } else if let Some(gate) = gateway {
        if matches!(gate, Gate::Razorpay(None) | Gate::Other(None)) {
            return Err(bad(format!("Payment provider {provider} is not installed")));
        }
        let Some(ppid) = provider_payment_id.clone() else {
            return Err(bad("Gateway has not reported a payment id for this payment yet"));
        };
        presentment = refund_presentment(&currency, amount_minor, paid, already, amount);
        if presentment.as_ref().is_some_and(|(_, m)| *m <= 0) {
            return Err(bad("This refund is less than one unit of the payment currency"));
        }
        let key = format!("rf_{}_{already}", payment.simple().to_string().chars().take(20).collect::<String>());
        let note = match &reason {
            Some(r) => Some(slice16(r, 256)?),
            None => None,
        };
        let (rid, st) = match gate {
            Gate::Razorpay(Some(gw)) => {
                let send = presentment.as_ref().map(|(_, m)| *m).unwrap_or(amount);
                super::kit_writes_money2::rzp_refund_once(&gw, &ppid, send, note, &key).await.map_err(gateway_refused)?
            }
            Gate::Other(Some(gw)) => {
                let c = super::kit_writes_money3::RefundCtx { provider_ref: provider_ref.as_deref(), refund_key: &key, whole: already == 0 && amount >= paid, note: reason.as_deref() };
                super::kit_writes_money3::refund(&gw, &ppid, amount, &c).await.map_err(gateway_refused)?
            }
            _ => return Err(bad(format!("Payment provider {provider} is not installed"))),
        };
        refund_status = st;
        provider_refund_id = Some(rid);
    } else if !store_credit {
        presentment = refund_presentment(&currency, amount_minor, paid, already, amount);
    }
    let cols = returning_list(ctx, "refund").await?;
    let (cur, minor): (Option<String>, Option<i64>) = match &presentment {
        Some((c, m)) => (Some(c.clone()), Some(*m)),
        None => (None, None),
    };
    let row = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment; the column list is the table's own
            r#"insert into "refund" ("id", "store_id", "order_id", "payment_id", "amount_paise", "reason", "status", "provider_refund_id", "method", "gift_card_id", "currency", "amount_minor") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, null, coalesce($9, 'INR'), $10) returning {cols}, "id" as "__id""#
        ),
        &[&store_of(ctx), &order, &payment, &(amount as i32), &reason, &refund_status, &provider_refund_id, &row_method, &cur, &minor],
    )
    .await?;
    let refund_id: Uuid = row.get("__id");
    if to_gift_card {
        let card = provider_payment_id.as_deref().map(uid).transpose()?;
        let Some(card) = card else { return Err(bad("Gift card payment has no card")) };
        if let Err(e) = gift_card_balance(ctx, card, amount, "refund", Some(order), Some(payment), reason.as_deref(), None).await? {
            return Err(bad(e.msg));
        }
    }
    if already + amount >= paid {
        exec_c(ctx, r#"update "payment" set "status" = 'refunded' where "payment"."id" = $1"#, &[&payment]).await?;
    }
    super::order_recompute::recompute(ctx, order).await?;
    if refund_status != "failed" {
        outbox(ctx, "refund.created", json!({ "orderId": order.to_string(), "refundId": refund_id.to_string() })).await?;
    }
    let V::O(mut fields) = row_v(&row) else { return Err(back("refund row")) };
    fields.retain(|(k, _)| k != "__id");
    let out = V::O(fields);
    record_change(ctx, "orders.refund", &i, &out).await;
    Ok(out)
}

/// `orders.capture` (`capturePayment`): an authorised Razorpay payment is captured through the
/// store's Razorpay keys, then recorded by `applyPaymentStatus`.
pub async fn orders_capture(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_orders_capture"), &i)?;
    let payment = uid_at(&input, "paymentId")?;
    let Some(head) = query_opt_c(ctx, r#"select "order_id" from "payment" where "payment"."id" = $1"#, &[&payment]).await? else {
        return Err(not_found("Payment not found"));
    };
    let order: Uuid = head.get(0);
    query_c(ctx, r#"select "id" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let Some(p) = query_opt_c(ctx, r#"select "status", "provider", "provider_payment_id", "currency", "amount_minor"::int8, "amount_paise" from "payment" where "payment"."id" = $1 for update"#, &[&payment]).await? else {
        return Err(bad("Payment not found"));
    };
    if p.get::<_, String>(0) != "authorized" {
        return Err(bad("Only an authorised payment can be captured"));
    }
    let provider: String = p.get(1);
    // Only the Razorpay adapters can capture (MANUAL_CAPTURE_GATEWAYS); any other provider has no
    // `capture`, installed or not, and Razorpay only when the store's provider resolves.
    let gw = if provider == "razorpay" || provider == "razorpay_upi" { super::kit_writes_money2::admin_razorpay(ctx, &provider).await? } else { None };
    let Some(gw) = gw else { return Err(bad(format!("{provider} cannot capture payments from here"))) };
    let Some(ppid) = p.get::<_, Option<String>>(2) else {
        return Err(bad("The gateway has not reported a payment id yet"));
    };
    // The capture must never hand back after Razorpay took the money: a checkout draft (which the
    // capture would convert) hands back before the call.
    let draft = query_opt_c(ctx, r#"select 1 from "order" where ("order"."id" = $1 and "order"."status" = 'draft' and "order"."draft_source" = 'checkout')"#, &[&order]).await?;
    if draft.is_some() {
        return Err(back("capture on a checkout draft (convertCheckoutDraft stays on TS)"));
    }
    let currency: String = p.get(3);
    let minor: Option<i64> = p.get(4);
    let (amount, cur) = match minor {
        Some(m) if !currency.eq_ignore_ascii_case("INR") => (m, currency.to_ascii_uppercase()),
        _ => (i64::from(p.get::<_, i32>(5)), "INR".to_string()),
    };
    let (status, id) = super::kit_writes_money2::rzp_capture(&gw, &ppid, amount, &cur).await?;
    let Some(applied) = super::kit_writes_money2::apply_payment_status(ctx, payment, status, Some(&id)).await? else {
        return Err(not_found("Payment not found"));
    };
    let out = V::obj().set("status", V::S(applied.status)).build();
    record_change(ctx, "orders.capture", &i, &out).await;
    Ok(out)
}

// ---- customers.merge -------------------------------------------------------------------------

/// The customer columns a merge reads.
const MERGE_COLS: &str = r#""id", "name", "email", "phone", "phone_index", "phone_verified_at", "tags", "note", "gstin", "business_name", "default_address", "accepts_marketing", "accepts_whatsapp", "accepts_sms", "unsubscribed_at", "marketing_consent_at", "marketing_consent_source", "anonymised_at" is not null or "merged_into_id" is not null"#;

#[derive(Debug, Clone)]
struct Cust {
    id: Uuid,
    name: Option<String>,
    email: Option<String>,
    phone: Option<String>,
    phone_index: Option<String>,
    phone_verified_at: Option<Dt>,
    tags: Vec<String>,
    note: Option<String>,
    gstin: Option<String>,
    business_name: Option<String>,
    default_address: Option<Value>,
    accepts_marketing: bool,
    accepts_whatsapp: bool,
    accepts_sms: bool,
    unsubscribed_at: Option<Dt>,
    marketing_consent_at: Option<Dt>,
    marketing_consent_source: Option<String>,
    closed: bool,
}

fn cust_of(r: &tokio_postgres::Row) -> Cust {
    Cust {
        id: r.get(0),
        name: r.get(1),
        email: r.get(2),
        phone: r.get(3),
        phone_index: r.get(4),
        phone_verified_at: r.get(5),
        tags: r.get::<_, Option<Vec<String>>>(6).unwrap_or_default(),
        note: r.get(7),
        gstin: r.get(8),
        business_name: r.get(9),
        default_address: r.get(10),
        accepts_marketing: r.get(11),
        accepts_whatsapp: r.get(12),
        accepts_sms: r.get(13),
        unsubscribed_at: r.get(14),
        marketing_consent_at: r.get(15),
        marketing_consent_source: r.get(16),
        closed: r.get(17),
    }
}

/// `labelOf`: their name, else their email, else "a customer".
fn label_of(name: Option<&str>, email: Option<&str>) -> String {
    let n = name.map(js_trim).unwrap_or_default();
    if !n.is_empty() {
        return n.to_string();
    }
    match email {
        Some(e) if !e.is_empty() => e.to_string(),
        _ => "a customer".to_string(),
    }
}

/// `unionTags`: both lists, the first spelling of each tag (no case), at most 50.
fn union_tags(a: &[String], b: &[String]) -> R<Vec<String>> {
    let mut seen: Vec<String> = Vec::new();
    let mut out: Vec<String> = Vec::new();
    for t in a.iter().chain(b.iter()) {
        let k = lower_ascii(t)?;
        if seen.contains(&k) {
            continue;
        }
        seen.push(k);
        out.push(t.clone());
    }
    out.truncate(50);
    Ok(out)
}

#[derive(Debug, Clone, Default)]
struct Counts {
    orders: i64,
    addresses: i64,
    store_credit: i64,
    gift_cards: i64,
    identities: i64,
    passkeys: i64,
    carts: i64,
    notes: i64,
    reviews: i64,
    conversations: i64,
}

impl Counts {
    fn pairs(&self) -> Vec<(&'static str, i64)> {
        vec![
            ("orders", self.orders),
            ("addresses", self.addresses),
            ("storeCreditPaise", self.store_credit),
            ("giftCards", self.gift_cards),
            ("identities", self.identities),
            ("passkeys", self.passkeys),
            ("carts", self.carts),
            ("notes", self.notes),
            ("reviews", self.reviews),
            ("conversations", self.conversations),
        ]
    }
    fn v(&self) -> V {
        V::O(self.pairs().into_iter().map(|(k, n)| (k.to_string(), V::I(n))).collect())
    }
}

/// `countMoves`: what the merged customer holds.
async fn count_moves(ctx: &Ctx<'_>, id: Uuid) -> R<Counts> {
    let n = |t: &str| format!(r#"(select count(*)::int8 from "{t}" where store_id = $1 and customer_id = $2)"#);
    let sql = format!(
        // rust-api-ok: table names are fixed strings below
        "select {}, {}, {}, {}, {}, {}, {}, ({} + {}), {}, (select coalesce(sum(balance_paise), 0)::int8 from store_credit_account where store_id = $1 and customer_id = $2)",
        n("order"),
        n("customer_address"),
        n("gift_card"),
        n("customer_identity"),
        n("customer_passkey"),
        n("cart"),
        n("customer_note"),
        n("review"),
        n("review_question"),
        n("inbox_conversation")
    );
    let r = query_one_c(ctx, &sql, &[&store_of(ctx), &id]).await?;
    Ok(Counts {
        orders: r.get(0),
        addresses: r.get(1),
        gift_cards: r.get(2),
        identities: r.get(3),
        passkeys: r.get(4),
        carts: r.get(5),
        notes: r.get(6),
        reviews: r.get(7),
        conversations: r.get(8),
        store_credit: r.get(9),
    })
}

/// `moveStoreCredit`: the merged customer's spendable balance leaves with one line and arrives on
/// the kept customer in parts that keep their expiry dates (loyalty points stay points).
async fn move_store_credit(ctx: &Ctx<'_>, kept: &Cust, merged: &Cust, at: Dt) -> R<Result<i64, ScErr>> {
    let balance = lock_balance(ctx, merged.id, at).await?;
    if balance <= 0 {
        return Ok(Ok(0));
    }
    let ledger = ledger_of(ctx, merged.id).await?;
    let mut lots: Vec<Lot> = open_lots(&ledger, |_, _, _, _| {}).into_iter().filter(|l| l.expires > at).collect();
    lots.sort_by_key(|l| l.expires);
    let point_ids: Vec<Uuid> = ledger.iter().filter(|l| l.kind == "loyalty" && l.amount > 0).map(|l| l.id).collect();
    let never_points: i64 = ledger.iter().filter(|l| l.kind == "loyalty" && l.amount > 0 && l.expires.is_none()).map(|l| l.amount).sum();
    let staff_user = Some(ctx.scope.member.user_id.clone());
    let staff_email = Some(ctx.session.email.clone());
    let out = Change {
        customer: merged.id,
        amount: -balance,
        kind: "adjustment".into(),
        reason: format!("Moved to {} (customers merged)", label_of(kept.name.as_deref(), kept.email.as_deref())),
        staff_user: staff_user.clone(),
        staff_email: staff_email.clone(),
        ..Default::default()
    };
    if let Err(e) = change_store_credit(ctx, &out, at).await? {
        return Ok(Err(e));
    }
    let reason = format!("Moved from {} (customers merged)", label_of(merged.name.as_deref(), merged.email.as_deref()));
    let mut left = balance;
    for lot in &lots {
        let amount = lot.left.min(left);
        if amount <= 0 {
            continue;
        }
        left -= amount;
        let c = Change {
            customer: kept.id,
            amount,
            kind: if point_ids.contains(&lot.entry) { "loyalty".into() } else { "adjustment".into() },
            reason: reason.clone(),
            staff_user: staff_user.clone(),
            staff_email: staff_email.clone(),
            expires: Some(lot.expires),
            ..Default::default()
        };
        if let Err(e) = change_store_credit(ctx, &c, at).await? {
            return Ok(Err(e));
        }
    }
    let left_points = left.min(never_points);
    for (amount, kind) in [(left_points, "loyalty"), (left - left_points, "adjustment")] {
        if amount <= 0 {
            continue;
        }
        let c = Change { customer: kept.id, amount, kind: kind.into(), reason: reason.clone(), staff_user: staff_user.clone(), staff_email: staff_email.clone(), ..Default::default() };
        if let Err(e) = change_store_credit(ctx, &c, at).await? {
            return Ok(Err(e));
        }
    }
    Ok(Ok(balance))
}

/// `mergedConsent`: the latest choice per channel across both, the unsubscribe that still stands,
/// and the newest consent record.
async fn merged_consent(ctx: &Ctx<'_>, kept: &Cust, merged: &Cust) -> R<(bool, bool, bool, Option<Dt>, Option<Dt>, Option<String>)> {
    let events = query_c(
        ctx,
        r#"select "channel", "granted", "created_at" from "marketing_consent_event" where "marketing_consent_event"."customer_id" = any($1) order by "marketing_consent_event"."created_at" desc, "marketing_consent_event"."id" desc"#,
        &[&vec![kept.id, merged.id]],
    )
    .await?;
    let latest = |ch: &str| events.iter().find(|e| e.get::<_, String>(0) == ch).map(|e| e.get::<_, bool>(1));
    let email = latest("email").unwrap_or(kept.accepts_marketing);
    let whatsapp = latest("whatsapp").unwrap_or(kept.accepts_whatsapp);
    let sms = latest("sms").unwrap_or(kept.accepts_sms);
    let latest_grant: Option<Dt> = events.iter().find(|e| e.get::<_, bool>(1)).map(|e| e.get(2));
    let unsubscribed = [kept.unsubscribed_at, merged.unsubscribed_at].into_iter().flatten().max();
    let unsubscribed_at = match unsubscribed {
        Some(u) if !latest_grant.is_some_and(|g| g > u) => Some(u),
        _ => None,
    };
    let mut consent: Vec<&Cust> = [kept, merged].into_iter().filter(|c| c.marketing_consent_at.is_some()).collect();
    consent.sort_by(|a, b| b.marketing_consent_at.cmp(&a.marketing_consent_at));
    let first = consent.first();
    Ok((email, whatsapp, sms, unsubscribed_at, first.and_then(|c| c.marketing_consent_at), first.and_then(|c| c.marketing_consent_source.clone())))
}

/// `moveMergedRows`: everything else of theirs onto the kept customer; their sign-ins end.
async fn move_merged_rows(ctx: &Ctx<'_>, kept: Uuid, merged: Uuid) -> R<()> {
    let store = store_of(ctx);
    let d = query_one_c(
        ctx,
        r#"select coalesce(bool_or("is_default"), false), coalesce(bool_or("is_default_billing"), false) from "customer_address" where "customer_address"."customer_id" = $1"#,
        &[&kept],
    )
    .await?;
    let (ship, bill): (bool, bool) = (d.get(0), d.get(1));
    let mut set = vec![r#""customer_id" = $1"#.to_string()];
    if ship {
        set.push(r#""is_default" = false"#.into());
    }
    if bill {
        set.push(r#""is_default_billing" = false"#.into());
    }
    exec_c(
        ctx,
        // rust-api-ok: fixed column assignments
        &format!(r#"update "customer_address" set {} where "customer_address"."customer_id" = $2"#, set.join(", ")),
        &[&kept, &merged],
    )
    .await?;
    for t in [
        "order",
        "cart",
        "gift_card",
        "discount_usage",
        "customer_note",
        "inbox_conversation",
        "marketing_consent_event",
        "marketing_message",
        "marketing_automation_run",
        "automation_run",
        "cookie_consent",
        "data_request",
        "customer_identity",
        "customer_passkey",
    ] {
        // rust-api-ok: table names are fixed strings
        exec_c(ctx, &format!(r#"update "{t}" set "customer_id" = $1 where "{t}"."customer_id" = $2"#), &[&kept, &merged]).await?;
    }
    for t in ["customer_session", "customer_otp", "customer_login_ticket"] {
        // rust-api-ok: table names are fixed strings
        exec_c(ctx, &format!(r#"delete from "{t}" where "{t}"."customer_id" = $1"#), &[&merged]).await?;
    }
    exec_c(ctx, r#"update "company_contract" set "signer_customer_id" = $1 where "company_contract"."signer_customer_id" = $2"#, &[&kept, &merged]).await?;
    exec_c(ctx, r#"delete from "company_contract_signer" where "company_contract_signer"."customer_id" = $1"#, &[&merged]).await?;
    exec_c(
        ctx,
        "update product_view k set viewed_at = greatest(k.viewed_at, m.viewed_at) from product_view m \
         where k.store_id = $1 and m.store_id = $1 and k.customer_id = $2 and m.customer_id = $3 and k.product_id = m.product_id",
        &[&store, &kept, &merged],
    )
    .await?;
    exec_c(
        ctx,
        "delete from product_view m where m.store_id = $1 and m.customer_id = $3 \
         and exists (select 1 from product_view k where k.store_id = $1 and k.customer_id = $2 and k.product_id = m.product_id)",
        &[&store, &kept, &merged],
    )
    .await?;
    exec_c(ctx, r#"update "product_view" set "customer_id" = $1 where "product_view"."customer_id" = $2"#, &[&kept, &merged]).await?;
    exec_c(
        ctx,
        r#"delete from "metafield" m where m.store_id = $1 and m.owner_type = 'customer' and m.owner_id = $3
           and exists (select 1 from "metafield" k where k.owner_type = 'customer' and k.owner_id = $2 and k.definition_id = m.definition_id)"#,
        &[&store, &kept, &merged],
    )
    .await?;
    exec_c(ctx, r#"update "metafield" set "owner_id" = $1 where ("metafield"."owner_type" = 'customer' and "metafield"."owner_id" = $2)"#, &[&kept, &merged]).await?;
    exec_c(
        ctx,
        "update discount set eligible_ids = (select coalesce(jsonb_agg(distinct v), '[]'::jsonb) from ( \
           select case when e = $3 then $2 else e end as v from jsonb_array_elements_text(eligible_ids) e) x), updated_at = now() \
         where store_id = $1 and eligible_ids ? $3",
        &[&store, &kept.to_string(), &merged.to_string()],
    )
    .await?;
    for t in ["review", "review_question", "affiliate_commission"] {
        // rust-api-ok: table names are fixed strings
        exec_c(ctx, &format!("update {t} set customer_id = $2 where store_id = $1 and customer_id = $3"), &[&store, &kept, &merged]).await?;
    }
    exec_c(ctx, r#"update "loyalty_entry" set "customer_id" = $1 where "loyalty_entry"."customer_id" = $2"#, &[&kept, &merged]).await?;
    exec_c(
        ctx,
        "update affiliate set customer_id = case \
            when exists (select 1 from affiliate k where k.store_id = $1 and k.customer_id = $2) \
            then null else $2::uuid end, updated_at = now() \
         where store_id = $1 and customer_id = $3",
        &[&store, &kept, &merged],
    )
    .await?;
    Ok(())
}

/// `customers.merge`: everything `mergeId` holds moves onto `keepId` in this transaction; the
/// other record is closed as an erased stub. Needs delete too.
pub async fn customers_merge(ctx: &Ctx<'_>, i: In) -> R<V> {
    if !ctx.scope.can("customers.delete") || ctx.scope.must_ask("customers.delete") {
        return Err(back("customers.merge also needs customers.delete (TS checks it)"));
    }
    let input = parse_in(zprog!("in_customers_merge"), &i)?;
    let (keep_s, merge_s) = (s_at(&input, "keepId").unwrap_or_default(), s_at(&input, "mergeId").unwrap_or_default());
    if keep_s.chars().any(|c| c.is_ascii_uppercase()) || merge_s.chars().any(|c| c.is_ascii_uppercase()) {
        return Err(back("upper-case customer id: TS compares the strings"));
    }
    let keep_id = uid_at(&input, "keepId")?;
    let merge_id = uid_at(&input, "mergeId")?;
    if keep_id == merge_id {
        return Err(bad("Pick a different customer to merge with."));
    }
    let rows = query_c(
        ctx,
        // rust-api-ok: MERGE_COLS is a fixed column list
        &format!(r#"select {MERGE_COLS} from "customer" where "customer"."id" = any($1) order by "customer"."id" asc for update"#),
        &[&vec![keep_id, merge_id]],
    )
    .await?;
    let all: Vec<Cust> = rows.iter().map(cust_of).collect();
    let (Some(kept), Some(merged)) = (all.iter().find(|c| c.id == keep_id).cloned(), all.iter().find(|c| c.id == merge_id).cloned()) else {
        return Err(not_found("Customer not found"));
    };
    if kept.closed || merged.closed {
        return Err(bad("An erased or already merged customer cannot be merged."));
    }
    let both_loyalty = query_one_c(
        ctx,
        r#"select exists (select 1 from "loyalty_entry" where "customer_id" = $1) and exists (select 1 from "loyalty_entry" where "customer_id" = $2)"#,
        &[&kept.id, &merged.id],
    )
    .await?
    .get::<_, bool>(0);
    if both_loyalty {
        return Err(back("both customers have loyalty points: once-only points both earned (TS answers)"));
    }
    let at = now();
    let mut moved = count_moves(ctx, merged.id).await?;
    let want = |field: &str| input.get("keep").and_then(|k| k.get(field)).and_then(Value::as_str) == Some("merged");
    let has = |c: &Cust, field: &str| -> bool {
        match field {
            "email" => c.email.as_deref().is_some_and(|s| !s.is_empty()),
            "phone" => c.phone.as_deref().is_some_and(|s| !s.is_empty()),
            _ => c.name.as_deref().is_some_and(|s| !s.is_empty()),
        }
    };
    let source = |field: &str| -> &Cust {
        let (w, other) = if want(field) { (&merged, &kept) } else { (&kept, &merged) };
        if has(w, field) {
            w
        } else {
            other
        }
    };
    let phone_from = source("phone").clone();
    let next_email = source("email").email.clone();
    let next_name = source("name").name.clone();
    moved.store_credit = move_store_credit(ctx, &kept, &merged, at).await?.map_err(|e| bad(e.msg))?;
    let (am, aw, asms, unsub, consent_at, consent_src) = merged_consent(ctx, &kept, &merged).await?;
    move_merged_rows(ctx, kept.id, merged.id).await?;
    exec_c(
        ctx,
        r#"update "customer" set "email" = null, "phone" = null, "phone_index" = null, "phone_verified_at" = null, "name" = null, "gstin" = null, "business_name" = null, "default_address" = null, "tags" = '{}', "note" = null, "accepts_marketing" = false, "accepts_whatsapp" = false, "accepts_sms" = false, "marketing_consent_source" = null, "unsubscribed_at" = $1, "anonymised_at" = $1, "merged_into_id" = $2, "updated_at" = $1 where "customer"."id" = $3"#,
        &[&at, &kept.id, &merged.id],
    )
    .await?;
    let tags = union_tags(&kept.tags, &merged.tags)?;
    let notes: Vec<String> = [kept.note.as_deref(), merged.note.as_deref()].into_iter().flatten().map(|n| js_trim(n).to_string()).filter(|n| !n.is_empty()).collect();
    let note = if notes.is_empty() { None } else { Some(slice16(&notes.join("\n\n"), 2000)?) };
    let gstin = kept.gstin.clone().or(merged.gstin.clone());
    let business = if kept.gstin.as_deref().is_some_and(|g| !g.is_empty()) { kept.business_name.clone() } else { merged.business_name.clone().or(kept.business_name.clone()) };
    let address = kept.default_address.clone().filter(|v| !v.is_null()).or(merged.default_address.clone().filter(|v| !v.is_null()));
    exec_c(
        ctx,
        r#"update "customer" set "email" = $1, "name" = $2, "phone" = $3, "phone_index" = $4, "phone_verified_at" = $5, "accepts_marketing" = $6, "accepts_whatsapp" = $7, "accepts_sms" = $8, "unsubscribed_at" = $9, "marketing_consent_at" = $10, "marketing_consent_source" = $11, "tags" = $12, "note" = $13, "gstin" = $14, "business_name" = $15, "default_address" = $16, "updated_at" = $17 where "customer"."id" = $18"#,
        &[&next_email, &next_name, &phone_from.phone, &phone_from.phone_index, &phone_from.phone_verified_at, &am, &aw, &asms, &unsub, &consent_at, &consent_src, &tags, &note, &gstin, &business, &address, &at, &kept.id],
    )
    .await?;
    let plural = |n: i64, one: &str, many: &str| format!("{n} {}", if n == 1 { one } else { many });
    let mut facts: Vec<String> = Vec::new();
    if moved.orders > 0 {
        facts.push(plural(moved.orders, "order", "orders"));
    }
    if moved.addresses > 0 {
        facts.push(plural(moved.addresses, "address", "addresses"));
    }
    if moved.store_credit > 0 {
        facts.push(format!("{} store credit", format_inr(moved.store_credit)));
    }
    let what = if facts.is_empty() { String::new() } else { format!(": {} moved here", facts.join(", ")) };
    let author = Some(ctx.session.email.clone());
    let kept_note = format!("Merged with {}{what}", label_of(merged.name.as_deref(), merged.email.as_deref()));
    let merged_note = format!("Merged into {}; this record was closed", label_of(next_name.as_deref(), next_email.as_deref()));
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "customer_note" ("id", "store_id", "customer_id", "body", "author", "created_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5), ({NEW_ID_SQL}, $1, $6, $7, $4, $5)"#),
        &[&store_of(ctx), &kept.id, &kept_note, &author, &at, &merged.id, &merged_note],
    )
    .await?;
    for (id, other, role) in [(kept.id, merged.id, "kept"), (merged.id, kept.id, "merged")] {
        let mut detail = Map::new();
        detail.insert("role".into(), json!(role));
        detail.insert("otherCustomerId".into(), json!(other.to_string()));
        for (k, n) in moved.pairs() {
            detail.insert(k.into(), json!(n));
        }
        privacy_event(ctx, None, Some(id), "customer.merged", Value::Object(detail), at).await?;
    }
    note_tags_changed(ctx, kept.id, &kept.tags, &tags).await?;
    outbox(ctx, "customer.updated", json!({ "customerId": kept.id.to_string() })).await?;
    let out = V::obj().set("ok", true).set("keptId", kept.id.to_string()).set("moved", moved.v()).build();
    record_change(ctx, "customers.merge", &i, &out).await;
    Ok(out)
}

// ---- customerPrivacy.anonymise ---------------------------------------------------------------

const INVOICE_RETENTION_YEARS: i32 = 8;
const ERASED: &str = "Erased";
/// `CONTACT_NOTE_PATTERN` (core order/contact.ts).
const CONTACT_NOTE_PATTERN: &str = "^(Email changed from|Phone changed from|Name changed from|Name set to|Shipping address changed from|Shipping address set to|Billing address changed from|Billing address set to|Billing address is now the shipping address|GSTIN changed from|Company name changed from)";

/// `scrubTracking`: only each scan's time and status stay (keys TS would drop as undefined stay
/// out). None: write nothing (a falsy value TS skips).
fn scrub_tracking(raw: &Value) -> Option<Value> {
    let truthy = match raw {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    };
    if !truthy {
        return None;
    }
    let empty = Map::new();
    let o = match raw {
        Value::Object(o) => o,
        Value::Array(_) => &empty,
        other => return Some(other.clone()),
    };
    let mut out = Map::new();
    let copy = |out: &mut Map<String, Value>, src: &Map<String, Value>, k: &str| {
        if let Some(v) = src.get(k) {
            out.insert(k.to_string(), v.clone());
        }
    };
    copy(&mut out, o, "waybill");
    copy(&mut out, o, "status");
    let events: Vec<Value> = match o.get("events") {
        Some(Value::Array(a)) => a
            .iter()
            .map(|e| {
                let mut ev = Map::new();
                if let Value::Object(eo) = e {
                    copy(&mut ev, eo, "at");
                    copy(&mut ev, eo, "status");
                }
                ev.insert("description".into(), json!(ERASED));
                Value::Object(ev)
            })
            .collect(),
        _ => Vec::new(),
    };
    out.insert("events".into(), Value::Array(events));
    copy(&mut out, o, "expectedDate");
    Some(Value::Object(out))
}

/// `retentionCutoff`: the same instant `INVOICE_RETENTION_YEARS` earlier (29 Feb rolls to 1 Mar,
/// as `setUTCFullYear` does).
fn retention_cutoff(at: Dt) -> Dt {
    let y = at.year() - INVOICE_RETENTION_YEARS;
    at.with_year(y).unwrap_or_else(|| {
        let d = chrono::NaiveDate::from_ymd_opt(y, 3, 1).expect("1 March");
        DateTime::<Utc>::from_naive_utc_and_offset(d.and_time(at.time()), Utc)
    })
}

/// `customer_otp` key of a phone code (`destinationHash(storeId, purpose, mobile)`).
fn otp_key(store: Uuid, purpose: &str, mobile: &str) -> String {
    Sha256::digest(format!("{store}:{purpose}:{mobile}").as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `eraseContractSigner`: signed contracts stay as proof without contact details; open ones go
/// back to draft; their signer rows go.
async fn erase_contract_signer(ctx: &Ctx<'_>, customer: Uuid, email: Option<&str>, at: Dt) -> R<i64> {
    let lower = email.map(lower_ascii).transpose()?;
    let theirs = if lower.is_some() {
        r#"("company_contract"."signer_customer_id" = $1 or lower("company_contract"."sent_to_email") = $2)"#
    } else {
        r#"("company_contract"."signer_customer_id" = $1 and $2::text is null)"#
    };
    let kept = query_c(
        ctx,
        // rust-api-ok: `theirs` is one of two fixed conditions
        &format!(r#"update "company_contract" set "sent_to_email" = null, "signed_ip" = null, "signed_user_agent" = null where ({theirs} and "company_contract"."status" = 'signed') returning "id""#),
        &[&customer, &lower],
    )
    .await?;
    let open: Vec<Uuid> = query_c(
        ctx,
        &format!(
            // rust-api-ok: `theirs` is one of two fixed conditions
            r#"update "company_contract" set "status" = 'draft', "signer_customer_id" = null, "token_hash" = null, "token_expires_at" = null, "snapshot" = null, "snapshot_sha256" = null, "sent_to_name" = null, "sent_to_email" = null, "sent_at" = null, "viewed_at" = null, "updated_at" = $3 where ({theirs} and "company_contract"."status" <> 'signed') returning "id""#
        ),
        &[&customer, &lower, &at],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    if !open.is_empty() {
        exec_c(
            ctx,
            r#"update "company_contract_event" set "message" = 'Erased' where ("company_contract_event"."contract_id" = any($1) and "company_contract_event"."message" is not null)"#,
            &[&open],
        )
        .await?;
    }
    exec_c(ctx, r#"delete from "company_contract_signer" where "company_contract_signer"."customer_id" = $1"#, &[&customer]).await?;
    Ok(kept.len() as i64)
}

/// `customerPrivacy.anonymise` (`anonymiseCustomer`): personal data goes, invoice data stays
/// inside the retention period. Return photos (storage deletes) and answering a data request hand
/// back.
pub async fn privacy_anonymise(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_privacy_anonymise"), &i)?;
    let id = uid_at(&input, "customerId")?;
    if input.get("dataRequestId").is_some_and(|v| !v.is_null()) {
        return Err(back("anonymise answering a data request (TS checks and closes it)"));
    }
    if ctx.keys.current.is_none() {
        return Err(back("no SETTINGS_SECRET"));
    }
    let store = store_of(ctx);
    let at = now();
    let Some(cu) = query_opt_c(ctx, r#"select "email", "phone", "anonymised_at" is not null from "customer" where "customer"."id" = $1"#, &[&id]).await? else {
        return Err(not_found("Customer not found"));
    };
    if cu.get::<_, bool>(2) {
        return Err(bad("Already erased"));
    }
    let email: Option<String> = cu.get(0);
    let email_lower = email.as_deref().map(lower_ascii).transpose()?;
    let raw_phone = crate::crypto::decrypt_phone(cu.get(1), ctx.keys).map_err(|w| back(format!("phone: {w}")))?;
    let mobile = raw_phone.filter(|p| !p.is_empty()).and_then(|p| super::customers::normalise_mobile(&p));

    let sessions = query_c(ctx, r#"delete from "customer_session" where "customer_session"."customer_id" = $1 returning "id""#, &[&id]).await?.len() as i64;
    exec_c(ctx, r#"delete from "customer_otp" where "customer_otp"."customer_id" = $1"#, &[&id]).await?;
    if let Some(m) = mobile.as_deref() {
        exec_c(
            ctx,
            r#"delete from "customer_otp" where "customer_otp"."destination_hash" = any($1)"#,
            &[&vec![otp_key(store, "login", m), otp_key(store, "checkout_address", m)]],
        )
        .await?;
    }
    exec_c(ctx, r#"delete from "customer_identity" where "customer_identity"."customer_id" = $1"#, &[&id]).await?;
    exec_c(ctx, r#"delete from "customer_passkey" where "customer_passkey"."customer_id" = $1"#, &[&id]).await?;
    exec_c(ctx, r#"delete from "product_view" where "product_view"."customer_id" = $1"#, &[&id]).await?;
    exec_c(ctx, r#"delete from "customer_login_ticket" where "customer_login_ticket"."customer_id" = $1"#, &[&id]).await?;
    if let Some(e) = email.as_deref().filter(|e| !e.is_empty()) {
        exec_c(ctx, r#"delete from "customer_login_ticket" where "customer_login_ticket"."email" = $1"#, &[&e]).await?;
        exec_c(ctx, r#"delete from "customer_login_code" where "customer_login_code"."email" = $1"#, &[&e]).await?;
    }
    exec_c(ctx, r#"delete from "metafield" where ("metafield"."owner_type" = 'customer' and "metafield"."owner_id" = any($1))"#, &[&vec![id]]).await?;
    let contracts_kept = erase_contract_signer(ctx, id, email.as_deref().filter(|e| !e.is_empty()), at).await?;
    let addresses = query_c(ctx, r#"delete from "customer_address" where "customer_address"."customer_id" = $1 returning "id""#, &[&id]).await?.len() as i64;

    let orders = query_c(ctx, r#"select "id", "placed_at", "shipping_address_id", "billing_address_id" from "order" where "order"."customer_id" = $1"#, &[&id]).await?;
    let cutoff = retention_cutoff(at);
    let snaps = |r: &tokio_postgres::Row| -> Vec<Uuid> { [r.get::<_, Option<Uuid>>(2), r.get::<_, Option<Uuid>>(3)].into_iter().flatten().collect() };
    let kept_n = orders.iter().filter(|o| o.get::<_, Dt>(1) >= cutoff).count() as i64;
    let old: Vec<&tokio_postgres::Row> = orders.iter().filter(|o| o.get::<_, Dt>(1) < cutoff).collect();
    if !orders.is_empty() {
        let order_ids: Vec<Uuid> = orders.iter().map(|o| o.get(0)).collect();
        let returns = query_c(
            ctx,
            r#"select coalesce(array_length("photos", 1), 0), "video_url" is not null, "address_id" from "return_request" where "return_request"."order_id" = any($1)"#,
            &[&order_ids],
        )
        .await?;
        if returns.iter().any(|r| r.get::<_, i32>(0) > 0 || r.get::<_, bool>(1)) {
            return Err(back("return photos or videos to delete through the store's storage (TS answers)"));
        }
        exec_c(
            ctx,
            r#"update "order" set "email" = null, "phone" = null, "customer_note" = null, "attribution" = null, "visitor_id" = null where "order"."customer_id" = $1"#,
            &[&id],
        )
        .await?;
        let snapshot_ids: Vec<Uuid> = orders.iter().flat_map(snaps).collect();
        if !snapshot_ids.is_empty() {
            exec_c(ctx, r#"update "address" set "phone" = '' where "address"."id" = any($1)"#, &[&snapshot_ids]).await?;
        }
        exec_c(
            ctx,
            r#"update "order_note" set "body" = $1 where ("order_note"."order_id" = any($2) and "order_note"."body" ~ $3)"#,
            &[&ERASED, &order_ids, &CONTACT_NOTE_PATTERN],
        )
        .await?;
        exec_c(ctx, r#"update "notification" set "to" = $1 where "notification"."order_id" = any($2)"#, &[&ERASED, &order_ids]).await?;
        let pickup: Vec<Uuid> = returns.iter().filter_map(|r| r.get::<_, Option<Uuid>>(2)).collect();
        if !pickup.is_empty() {
            exec_c(
                ctx,
                r#"update "address" set "name" = $1, "line1" = $1, "line2" = null, "phone" = '' where "address"."id" = any($2)"#,
                &[&ERASED, &pickup],
            )
            .await?;
        }
        exec_c(
            ctx,
            r#"update "return_request" set "customer_note" = null, "photos" = '{}', "video_url" = null, "serial_number" = null where "return_request"."order_id" = any($1)"#,
            &[&order_ids],
        )
        .await?;
        let shipments = query_c(ctx, r#"select "id", "waybill", "tracking" from "shipment" where "shipment"."order_id" = any($1)"#, &[&order_ids]).await?;
        let mut waybills: Vec<Option<String>> = Vec::new();
        for s in &shipments {
            let tracking: Option<Value> = s.get(2);
            if let Some(t) = tracking.as_ref().and_then(scrub_tracking) {
                exec_c(ctx, r#"update "shipment" set "tracking" = $1 where "shipment"."id" = $2"#, &[&t, &s.get::<_, Uuid>(0)]).await?;
            }
            let w: Option<String> = s.get(1);
            if !waybills.contains(&w) {
                waybills.push(w);
            }
        }
        if !waybills.is_empty() {
            exec_c(
                ctx,
                r#"update "shipment_webhook_event" set "payload" = jsonb_build_object('waybill', "shipment_webhook_event"."waybill", 'eventId', "shipment_webhook_event"."event_id") where "shipment_webhook_event"."waybill" = any($1)"#,
                &[&waybills],
            )
            .await?;
        }
    }
    if !old.is_empty() {
        exec_c(
            ctx,
            r#"update "order" set "buyer_gstin" = null, "buyer_business_name" = null where ("order"."customer_id" = $1 and "order"."placed_at" < $2)"#,
            &[&id, &cutoff],
        )
        .await?;
        let old_snaps: Vec<Uuid> = old.iter().flat_map(|r| snaps(r)).collect();
        if !old_snaps.is_empty() {
            exec_c(
                ctx,
                r#"update "address" set "name" = $1, "line1" = $1, "line2" = null, "city" = $1, "pincode" = '000000' where "address"."id" = any($2)"#,
                &[&ERASED, &old_snaps],
            )
            .await?;
        }
    }
    let cart_where = if email.as_deref().is_some_and(|e| !e.is_empty()) {
        r#"("cart"."customer_id" = $1 or "cart"."email" = $2)"#
    } else {
        r#"("cart"."customer_id" = $1 and $2::text is null)"#
    };
    let cart_email = email.clone().filter(|e| !e.is_empty());
    exec_c(
        ctx,
        // rust-api-ok: `cart_where` is one of two fixed conditions
        &format!(r#"update "cart" set "email" = null, "phone" = null, "phone_verified_index" = null, "phone_verified_at" = null, "customer_name" = null, "attribution" = null, "visitor_id" = null where {cart_where}"#),
        &[&id, &cart_email],
    )
    .await?;
    exec_c(ctx, r#"update "discount_usage" set "email" = null where "discount_usage"."customer_id" = $1"#, &[&id]).await?;
    exec_c(
        ctx,
        r#"update "marketing_automation_run" set "email" = null, "phone" = null, "name" = null, "status" = case when "marketing_automation_run"."status" = 'active' then 'stopped' else "marketing_automation_run"."status" end, "stop_reason" = coalesce("marketing_automation_run"."stop_reason", 'erased') where "marketing_automation_run"."customer_id" = $1"#,
        &[&id],
    )
    .await?;
    exec_c(
        ctx,
        r#"update "marketing_message" set "to" = $1, "status" = case when "marketing_message"."status" = 'queued' then 'skipped' else "marketing_message"."status" end where "marketing_message"."customer_id" = $2"#,
        &[&ERASED, &id],
    )
    .await?;
    exec_c(ctx, r#"update "gift_card" set "recipient_email" = null, "recipient_name" = null where "gift_card"."customer_id" = $1"#, &[&id]).await?;
    exec_c(ctx, r#"update "data_request" set "contact_email" = null, "contact_phone" = null, "note" = null where "data_request"."customer_id" = $1"#, &[&id]).await?;
    let lower = email_lower.clone().filter(|e| !e.is_empty());
    let has_email = email.as_deref().is_some_and(|e| !e.is_empty());
    match (has_email, mobile.as_deref()) {
        (true, Some(m)) => {
            exec_c(ctx, "delete from back_in_stock_signup where store_id = $1 and (lower(email) = $2 or right(phone, 10) = $3)", &[&store, &lower, &m]).await?;
        }
        (true, None) => {
            exec_c(ctx, "delete from back_in_stock_signup where store_id = $1 and (lower(email) = $2)", &[&store, &lower]).await?;
        }
        (false, Some(m)) => {
            exec_c(ctx, "delete from back_in_stock_signup where store_id = $1 and (right(phone, 10) = $2)", &[&store, &m]).await?;
        }
        (false, None) => {}
    }
    if has_email {
        exec_c(ctx, r#"delete from "newsletter_signup" where "newsletter_signup"."email" = $1"#, &[&lower]).await?;
        exec_c(ctx, r#"delete from "email_feedback_event" where "email_feedback_event"."email" = $1"#, &[&lower]).await?;
        exec_c(ctx, r#"delete from "email_suppression" where "email_suppression"."email" = $1"#, &[&lower]).await?;
        exec_c(ctx, "delete from contact_message where store_id = $1 and lower(email) = $2", &[&store, &lower]).await?;
        exec_c(ctx, "delete from review_request where store_id = $1 and lower(email) = $2", &[&store, &lower]).await?;
        exec_c(
            ctx,
            "update review set reviewer_email = null, reviewer_name = 'A customer', customer_id = null where store_id = $1 and (lower(reviewer_email) = $2 or customer_id = $3)",
            &[&store, &lower, &id],
        )
        .await?;
    }
    let affiliate_of = if has_email { "(customer_id = $2 or lower(email) = $3)" } else { "(customer_id = $2 and $3::text is null)" };
    exec_c(
        ctx,
        // rust-api-ok: `affiliate_of` is one of two fixed conditions
        &format!("update discount set status = 'disabled', updated_at = now() where store_id = $1 and id in (select discount_id from affiliate where store_id = $1 and {affiliate_of})"),
        &[&store, &id, &lower],
    )
    .await?;
    exec_c(
        ctx,
        // rust-api-ok: `affiliate_of` is one of two fixed conditions
        &format!("update affiliate set name = 'Former affiliate', email = null, phone_index = null, social = '', message = '', note = '', payout_method = null, payout_details = null, payout_hint = null, has_pan = false, gst_registered = false, signed_terms = signed_terms - 'ip' - 'device', customer_id = null, status = 'suspended', updated_at = now() where store_id = $1 and {affiliate_of}"),
        &[&store, &id, &lower],
    )
    .await?;
    exec_c(ctx, "update affiliate_commission set customer_id = null where store_id = $1 and customer_id = $2", &[&store, &id]).await?;
    exec_c(
        ctx,
        r#"update "customer" set "email" = null, "phone" = null, "phone_index" = null, "phone_verified_at" = null, "name" = null, "gstin" = null, "business_name" = null, "birthday" = null, "default_address" = null, "tags" = '{}', "note" = null, "accepts_marketing" = false, "accepts_whatsapp" = false, "accepts_sms" = false, "marketing_consent_source" = null, "unsubscribed_at" = $1, "anonymised_at" = $1, "updated_at" = $1 where "customer"."id" = $2"#,
        &[&at, &id],
    )
    .await?;
    let detail = json!({
        "ordersKept": kept_n,
        "ordersErased": old.len() as i64,
        "contractsKept": contracts_kept,
        "addressesDeleted": addresses,
        "sessionsEnded": sessions,
        "returnPhotosDeleted": 0,
        "returnPhotosFailed": 0,
        "retentionYears": INVOICE_RETENTION_YEARS,
    });
    privacy_event(ctx, None, Some(id), "customer.anonymised", detail, at).await?;
    let out = V::obj()
        .set("customerId", id.to_string())
        .set("ordersKept", kept_n)
        .set("ordersErased", old.len() as i64)
        .set("contractsKept", contracts_kept)
        .set("addressesDeleted", addresses)
        .set("sessionsEnded", sessions)
        .set("returnPhotosDeleted", 0i64)
        .set("returnPhotosFailed", 0i64)
        .build();
    record_change(ctx, "customerPrivacy.anonymise", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(k: u128, amount: i64, kind: &str, expires: Option<i64>, expired: Option<u128>, order: Option<u128>) -> Line {
        Line {
            id: Uuid::from_u128(k),
            amount,
            kind: kind.into(),
            expires: expires.map(|d| DateTime::<Utc>::from_timestamp(d, 0).unwrap()),
            expired_entry: expired.map(Uuid::from_u128),
            order: order.map(Uuid::from_u128),
        }
    }

    #[test]
    fn lots_spend_soonest_first_and_expiry_empties() {
        let lines = vec![
            line(1, 1000, "adjustment", None, None, None),
            line(2, 500, "adjustment", Some(200), None, None),
            line(3, 300, "adjustment", Some(100), None, None),
            line(4, -400, "payment", None, None, Some(9)),
            line(5, -100, "expiry", None, Some(2), None),
        ];
        let mut parts = Vec::new();
        let lots = open_lots(&lines, |l, a, e, _| {
            if l.kind == "payment" {
                parts.push((a, e.map(|d| d.timestamp())));
            }
        });
        assert_eq!(parts, vec![(300, Some(100)), (100, Some(200))]);
        assert_eq!(lots.len(), 1);
        assert_eq!(lots[0].left, 300);
    }

    #[test]
    fn split_return_latest_first_after_skip() {
        let at = |d: i64| Some(DateTime::<Utc>::from_timestamp(d, 0).unwrap());
        let parts = vec![SpentPart { amount: 300, expires: at(100), points: false }, SpentPart { amount: 200, expires: None, points: false }];
        let out = split_return(&parts, 400, 100);
        assert_eq!(out.iter().map(|p| (p.amount, p.expires.map(|d| d.timestamp()))).collect::<Vec<_>>(), vec![(100, None), (300, Some(100))]);
        let over = split_return(&parts, 600, 0);
        assert_eq!(over.iter().map(|p| p.amount).collect::<Vec<_>>(), vec![300, 300]);
    }

    #[test]
    fn money_and_text() {
        assert_eq!(format_inr(20_000_000), "₹2,00,000");
        assert_eq!(format_inr(25_050), "₹250.50");
        assert_eq!(gift_slug(" Parity W Gift Card! ").ok().as_deref(), Some("parity-w-gift-card"));
        assert_eq!(gift_slug("!!!").ok().as_deref(), Some("gift-card"));
        assert_eq!(normalise_code(" pw-w-code-01 ").ok().as_deref(), Some("PWWCODE01"));
        assert_eq!(refund_presentment("usd", Some(1000), 80_000, 0, 40_000), Some(("USD".into(), 500)));
        assert_eq!(refund_presentment("INR", Some(1000), 80_000, 0, 40_000), None);
    }

    #[test]
    fn tracking_scrub_and_cutoff() {
        let t = json!({ "waybill": "W1", "status": "in_transit", "events": [{ "at": "x", "status": "s", "location": "Pune", "description": "Ravi" }], "consignee": "Ravi" });
        assert_eq!(scrub_tracking(&t), Some(json!({ "waybill": "W1", "status": "in_transit", "events": [{ "at": "x", "status": "s", "description": "Erased" }] })));
        assert_eq!(scrub_tracking(&json!(null)), None);
        let leap = DateTime::parse_from_rfc3339("2028-02-29T10:00:00Z").unwrap().with_timezone(&Utc);
        assert_eq!(retention_cutoff(leap).to_rfc3339(), "2020-02-29T10:00:00+00:00");
        let leap2 = DateTime::parse_from_rfc3339("2032-02-29T10:00:00Z").unwrap().with_timezone(&Utc);
        assert_eq!(retention_cutoff(leap2).to_rfc3339(), "2024-02-29T10:00:00+00:00");
    }
}

/// A gateway refund that failed (a 500 here) goes to TS since #1968: TS words the refusal
/// ("Razorpay refused the refund: ...") as a 400. TS sends the same refund key, and every adapter
/// treats a repeat of that key as the same refund, so the retry never refunds twice.
pub(super) fn gateway_refused(e: crate::rpc::Out) -> crate::rpc::Out {
    match e {
        crate::rpc::Out::Err(ref r) if r.status == 500 => super::kit_writes_a::back("refund: the gateway refused (TS words gatewayRefusal)"),
        other => other,
    }
}
