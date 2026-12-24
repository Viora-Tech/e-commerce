//! Products reads: `products.stats` (services/product-stats.service.ts).
use super::{db_err, R};
use crate::rpc::V;
use crate::Ctx;

/// core `LOW_STOCK_THRESHOLD`.
const LOW_STOCK_THRESHOLD: i32 = 5;

/// `productStats`: counts, stock tiles and the stock value at cost.
pub async fn stats(ctx: &Ctx<'_>) -> R<V> {
    let low: i32 = ctx
        .tx
        .query_opt(r#"select "low_stock_threshold" from "store" limit 1"#, &[])
        .await
        .map_err(db_err)?
        .and_then(|r| r.get::<_, Option<i32>>(0))
        .unwrap_or(LOW_STOCK_THRESHOLD);
    let c = ctx
        .tx
        .query_one(
            r#"select count(*), count(*) filter (where "product"."status" = 'active'),
                      count(*) filter (where "product"."status" = 'draft')
               from "product" where "product"."is_system_test" = false"#,
            &[],
        )
        .await
        .map_err(db_err)?;
    // sum(int * int) is numeric; TS reads it with Number(), so a float is exact enough here.
    let value: f64 = ctx
        .tx
        .query_one(
            r#"select (coalesce(sum(greatest(0, "inventory_level"."on_hand") * coalesce("variant"."cost_paise", "variant"."price_paise")), 0))::float8
               from "variant" inner join "product" on "product"."id" = "variant"."product_id"
               left join "inventory_level" on ("inventory_level"."variant_id" = "variant"."id" and "inventory_level"."fulfils_online" = true)
               where ("variant"."archived_at" is null and "product"."is_system_test" = false)"#,
            &[],
        )
        .await
        .map_err(db_err)?
        .get(0);
    let t = ctx
        .tx
        .query_one(
            r#"select count(*) filter (where "units" = 0), count(*) filter (where "units" between 1 and $1::int)
               from (select coalesce(sum(greatest(0, "inventory_level"."on_hand" - "inventory_level"."reserved")), 0) as "units"
                     from "product"
                     left join "variant" on ("variant"."product_id" = "product"."id" and "variant"."archived_at" is null)
                     left join "inventory_level" on ("inventory_level"."variant_id" = "variant"."id" and "inventory_level"."fulfils_online" = true)
                     where "product"."is_system_test" = false group by "product"."id") "per_product""#,
            &[&low],
        )
        .await
        .map_err(db_err)?;
    Ok(V::obj()
        .set("total", c.get::<_, i64>(0))
        .set("active", c.get::<_, i64>(1))
        .set("draft", c.get::<_, i64>(2))
        .set("lowStock", t.get::<_, i64>(1))
        .set("lowStockThreshold", low)
        .set("outOfStock", t.get::<_, i64>(0))
        .set("stockValuePaise", V::F(value))
        .build())
}
