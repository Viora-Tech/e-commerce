//! Inventory reads: `inventory.locations` (core inventory/levels.ts `listLocations`).
use super::writes::{returning_list, row_v};
use super::{db_err, R};
use crate::rpc::V;
use crate::Ctx;

/// The store's active locations, the default first. Like TS it first calls the
/// `ensure_default_location` SQL function, which makes the default location only if a store
/// has none (the same function, so the same write in that one case).
pub async fn locations(ctx: &Ctx<'_>) -> R<V> {
    let sid = ctx.scope.member.store_id;
    ctx.tx
        .query_one("select ensure_default_location($1) as id", &[&sid])
        .await
        .map_err(db_err)?;
    let cols = returning_list(ctx, "location").await?;
    let rows = ctx
        .tx
        .query(
            &format!(
                r#"select {cols} from "location" where "location"."active" = true order by "location"."is_default" desc, "location"."name" asc"#
            ),
            &[],
        )
        .await
        .map_err(db_err)?;
    Ok(V::A(rows.iter().map(row_v).collect()))
}
