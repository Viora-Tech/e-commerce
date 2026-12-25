//! `customers.previewMerge` (core customers/merge.ts `previewCustomerMerge`): both customers and
//! what would move from `mergeId` onto `keepId`. Writes nothing. Refusals in the router's words.
use super::{cell, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::Ctx;

fn refused(code: &'static str, status: u16, msg: &'static str) -> Out {
    Out::Err(RpcError::new(code, status, msg))
}

pub async fn preview(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let keep = i.uuid("keepId")?;
    let merge = i.uuid("mergeId")?;
    if keep == merge {
        return Err(refused("BAD_REQUEST", 400, "Pick a different customer to merge with."));
    }
    let ids: Vec<uuid::Uuid> = [&keep, &merge].iter().map(|s| s.parse().map_err(|_| super::bad_input("id"))).collect::<R<_>>()?;
    let rows = query_c(
        ctx,
        r#"select "id", "name", "email", "phone", "tags", "anonymised_at" is not null, "merged_into_id" is not null from "customer" where "customer"."id" = any($1) order by "customer"."id" asc"#,
        &[&ids],
    )
    .await?;
    // `rows.find((r) => r.id === keepId)`: string equality, so an upper-case id is not found.
    let find = |id: &str| rows.iter().find(|r| r.get::<_, uuid::Uuid>(0).to_string() == id);
    let (Some(k), Some(m)) = (find(&keep), find(&merge)) else {
        return Err(refused("NOT_FOUND", 404, "Customer not found"));
    };
    if [k, m].iter().any(|r| r.get::<_, bool>(5) || r.get::<_, bool>(6)) {
        return Err(refused("BAD_REQUEST", 400, "An erased or already merged customer cannot be merged."));
    }
    let summary = |r: &tokio_postgres::Row| {
        V::obj()
            .set("id", cell(r, 0))
            .set("name", cell(r, 1))
            .set("email", cell(r, 2))
            .set("hasPhone", r.get::<_, Option<String>>(3).is_some_and(|p| !p.is_empty()))
            .set("tags", cell(r, 4))
            .build()
    };
    let store = ctx.scope.member.store_id;
    let c = query_opt_c(
        ctx,
        r#"select (select count(*)::int from "order" where store_id = $1 and customer_id = $2), (select count(*)::int from "customer_address" where store_id = $1 and customer_id = $2), (select count(*)::int from "gift_card" where store_id = $1 and customer_id = $2), (select count(*)::int from "customer_identity" where store_id = $1 and customer_id = $2), (select count(*)::int from "customer_passkey" where store_id = $1 and customer_id = $2), (select count(*)::int from "cart" where store_id = $1 and customer_id = $2), (select count(*)::int from "customer_note" where store_id = $1 and customer_id = $2), ((select count(*)::int from "review" where store_id = $1 and customer_id = $2) + (select count(*)::int from "review_question" where store_id = $1 and customer_id = $2)), (select count(*)::int from "inbox_conversation" where store_id = $1 and customer_id = $2), (select coalesce(sum(balance_paise), 0)::int from store_credit_account where store_id = $1 and customer_id = $2)"#,
        &[&store, &ids[1]],
    )
    .await?
    .ok_or_else(|| Out::Fallback("no count row".into()))?;
    let n = |i: usize| V::I(c.get::<_, i32>(i) as i64);
    let moves = V::obj()
        .set("orders", n(0))
        .set("addresses", n(1))
        .set("storeCreditPaise", n(9))
        .set("giftCards", n(2))
        .set("identities", n(3))
        .set("passkeys", n(4))
        .set("carts", n(5))
        .set("notes", n(6))
        .set("reviews", n(7))
        .set("conversations", n(8))
        .build();
    Ok(V::obj().set("ok", true).set("kept", summary(k)).set("merged", summary(m)).set("moves", moves).build())
}
