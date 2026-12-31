//! `ensureStorePlan` (core `billing/service.ts`): a store with no `store_plan` row gets its
//! 14-day Growth trial row, in the call's own transaction, exactly as TS inserts it
//! (`on conflict (store_id) do nothing`, id `newId()`, `trial_ends_at` now + 14 days in JS
//! milliseconds). Callers then read the row as before. Until 31 Dec every Rust copy handed
//! that case back ("store_plan missing after ensureStorePlan (TS throws)").
use super::writes::NEW_ID_SQL;
use super::{query_opt_c, Ctx, R};

/// `TRIAL_DAYS` (core `billing/plans.ts`).
const TRIAL_DAYS: i64 = 14;

/// Inserts the trial row when the store has none; nothing when it has one.
pub async fn ensure(ctx: &Ctx<'_>) -> R<()> {
    let sid = ctx.scope.member.store_id;
    if query_opt_c(ctx, r#"select 1 from "store_plan" where "store_plan"."store_id" = $1"#, &[&sid]).await?.is_some() {
        return Ok(());
    }
    let now = chrono::Utc::now();
    let now = chrono::DateTime::from_timestamp_millis(now.timestamp_millis()).unwrap_or(now);
    let trial_ends = now + chrono::Duration::days(TRIAL_DAYS);
    // rust-api-ok: NEW_ID_SQL is a fixed fragment
    let sql = format!(
        r#"insert into "store_plan" ("id", "store_id", "plan", "interval", "status", "trial_ends_at") values ({NEW_ID_SQL}, $1, 'growth', 'month', 'trialing', $2) on conflict ("store_id") do nothing"#
    );
    let st = ctx.tx.prepare_cached(&sql).await.map_err(super::db_err)?;
    ctx.tx.execute(&st, &[&sid, &trial_ends]).await.map_err(super::db_err)?;
    Ok(())
}
