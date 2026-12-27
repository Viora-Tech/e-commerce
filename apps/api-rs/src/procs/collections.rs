//! Collections reads: `collections.list`, `collections.stats`, `collections.get`,
//! `collections.products`, `collections.searchProducts` (services/collection.service.ts).
use super::{bad_input, cell, query_c, query_opt_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use std::collections::HashMap;

const SEARCH_MAX: usize = 200;
const PAGE_SIZE_MAX: i64 = 100;

const AVAILABLE: &str = r#"(
  select coalesce(sum(greatest(0, il.on_hand - il.reserved)), 0)
  from variant v left join inventory_level il on il.variant_id = v.id and il.fulfils_online
  where v.product_id = "product"."id" and v.archived_at is null
)"#;
const ON_SALE: &str = r#"exists (
  select 1 from variant v
  where v.product_id = "product"."id" and v.archived_at is null
    and v.mrp_paise is not null and v.mrp_paise > v.price_paise
)"#;
const FIRST_IMAGE: &str = r#"left join "product_media" on ("product_media"."product_id" = "product"."id" and "product_media"."position" = 0) left join "media" on "media"."id" = "product_media"."media_id""#;

/// `Number(sum)`: the stock sum (cast to bigint in SQL) as a JS number.
fn number(r: &tokio_postgres::Row, i: usize) -> V {
    V::I(r.get::<_, Option<i64>>(i).unwrap_or(0))
}

async fn list_rows(ctx: &Ctx<'_>) -> R<Vec<(Vec<(String, V)>, String, i64)>> {
    let rows = query_c(
        ctx,
        r#"select "collection"."id", "collection"."handle", "collection"."title", "collection"."kind", "collection"."status", "collection"."updated_at", "collection"."rules", "media"."url" from "collection" left join "media" on "media"."id" = "collection"."image_media_id" order by "collection"."title" asc limit 5001"#,
        &[],
    )
    .await?;
    if rows.len() > 5000 {
        return Err(super::Out::Fallback("more than 5000 collections".into()));
    }
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let counts: HashMap<uuid::Uuid, i64> = if ids.is_empty() {
        HashMap::new()
    } else {
        query_c(
            ctx,
            r#"select "collection_id", count(*) from "collection_product" where "collection_product"."collection_id" = any($1) group by "collection_product"."collection_id""#,
            &[&ids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect()
    };
    const K: [&str; 8] = ["id", "handle", "title", "kind", "status", "updatedAt", "rules", "imageUrl"];
    Ok(rows
        .iter()
        .map(|r| {
            let id: uuid::Uuid = r.get(0);
            let n = counts.get(&id).copied().unwrap_or(0);
            let mut f: Vec<(String, V)> = K.iter().enumerate().map(|(i, k)| (k.to_string(), cell(r, i))).collect();
            f.push(("productCount".into(), V::I(n)));
            (f, r.get::<_, String>(3), n)
        })
        .collect())
}

/// `collections.list`.
pub async fn list(ctx: &Ctx<'_>) -> R<V> {
    Ok(V::A(list_rows(ctx).await?.into_iter().map(|(f, _, _)| V::O(f)).collect()))
}

/// `collections.stats`.
pub async fn stats(ctx: &Ctx<'_>) -> R<V> {
    let rows = list_rows(ctx).await?;
    let kind = |k: &str| rows.iter().filter(|(_, x, _)| x == k).count() as i64;
    Ok(V::obj()
        .set("total", V::I(rows.len() as i64))
        .set("automatic", V::I(kind("automatic")))
        .set("manual", V::I(kind("manual")))
        .set("empty", V::I(rows.iter().filter(|(_, _, n)| *n == 0).count() as i64))
        .build())
}

/// `collections.get`.
pub async fn get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id = uuid::Uuid::parse_str(&i.uuid("id")?).map_err(|_| bad_input("id"))?;
    let Some(row) = query_opt_c(
        ctx,
        r#"select "id", "store_id", "handle", "title", "description", "template_suffix", "image_media_id", "kind", "rules", "sort_order", "seo_title", "seo_description", "status", "created_at", "updated_at" from "collection" where "collection"."id" = $1"#,
        &[&id],
    )
    .await?
    else {
        return Ok(V::Null);
    };
    const K: [&str; 15] = [
        "id", "storeId", "handle", "title", "description", "templateSuffix", "imageMediaId", "kind", "rules", "sortOrder", "seoTitle", "seoDescription", "status",
        "createdAt", "updatedAt",
    ];
    let mut out: Vec<(String, V)> = K.iter().enumerate().map(|(n, k)| (k.to_string(), cell(&row, n))).collect();
    let members = query_c(
        ctx,
        &format!(
            r#"select "product"."id", "product"."title", "product"."handle", "product"."status", "collection_product"."position", "media"."url", {AVAILABLE}::bigint, (select min("variant"."price_paise") from "variant" where "variant"."product_id" = "product"."id" and "variant"."archived_at" is null), (select max("variant"."price_paise") from "variant" where "variant"."product_id" = "product"."id" and "variant"."archived_at" is null) from "collection_product" inner join "product" on "product"."id" = "collection_product"."product_id" {FIRST_IMAGE} where "collection_product"."collection_id" = $1 order by "collection_product"."position" asc, "product"."title" asc, "product"."id" asc limit 5001"# // rust-api-ok: const fragments only, one text, cached
        ),
        &[&id],
    )
    .await?;
    if members.len() > 5000 {
        return Err(super::Out::Fallback("more than 5000 products in the collection".into()));
    }
    let image_id: Option<uuid::Uuid> = row.get(6);
    let image = match image_id {
        Some(m) => query_opt_c(ctx, r#"select "url" from "media" where "media"."id" = $1"#, &[&m]).await?.map(|r| cell(&r, 0)).unwrap_or(V::Null),
        None => V::Null,
    };
    super::put(&mut out, "imageUrl", image);
    const M: [&str; 6] = ["id", "title", "handle", "status", "position", "imageUrl"];
    let products: Vec<V> = members
        .iter()
        .map(|r| {
            let mut f: Vec<(String, V)> = M.iter().enumerate().map(|(n, k)| (k.to_string(), cell(r, n))).collect();
            f.push(("available".into(), number(r, 6)));
            f.push(("pricePaiseMin".into(), cell(r, 7)));
            f.push(("pricePaiseMax".into(), cell(r, 8)));
            V::O(f)
        })
        .collect();
    super::put(&mut out, "products", V::A(products));
    Ok(V::O(out))
}

/// `collections.products`: the table under the category cards.
pub async fn products(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let collection = match i.opt_uuid("collectionId")? {
        Some(s) => Some(uuid::Uuid::parse_str(&s).map_err(|_| bad_input("collectionId"))?),
        None => None,
    };
    let search = i.opt_str("search", 0, SEARCH_MAX)?.filter(|s| !s.is_empty());
    let tab = i.opt_enum("tab", &["all", "featured", "onSale", "outOfStock"])?;
    let page = i.opt_int("page", 1, 9_007_199_254_740_991)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, PAGE_SIZE_MAX)?.unwrap_or(10);
    let offset = (page - 1).checked_mul(per).ok_or_else(|| bad_input("page"))?;
    let mut s = super::order_where::Sql { params: vec![] };
    let mut parts = vec![r#""product"."is_system_test" = false"#.to_string()];
    if let Some(c) = collection {
        let p = s.p(c);
        parts.push(format!(r#"exists (select 1 from collection_product cp where cp.product_id = "product"."id" and cp.collection_id = {p})"#)); // rust-api-ok: placeholder only
    }
    if let Some(q) = &search {
        let p = s.p(format!("%{q}%"));
        parts.push(format!(r#""product"."title" ilike {p}"#));
    }
    match tab.as_deref() {
        Some("featured") => parts.push(r#"'featured' = ANY("product"."tags")"#.into()),
        Some("onSale") => parts.push(ON_SALE.into()),
        Some("outOfStock") => parts.push(format!("{AVAILABLE} = 0")),
        _ => {}
    }
    let wh = parts.join(" and ");
    let total: i64 = ctx
        .tx // rust-api-ok: filters change the SQL shape per call
        .query_one(&format!(r#"select count(*) from "product" where ({wh})"#), &s.refs()) // rust-api-ok: filters change the SQL shape per call (values are $n), so not cached
        .await
        .map_err(super::db_err)?
        .get(0);
    let lim = s.p(per);
    let off = s.p(offset);
    let rows = ctx
        .tx // rust-api-ok: filters change the SQL shape per call
        .query( // rust-api-ok: filters change the SQL shape per call; the TS API pages with `page` (parity)
            &format!(r#"select "product"."id", "product"."title", "product"."handle", "product"."status", "product"."tags", "product"."created_at", {AVAILABLE}::bigint, "media"."url" from "product" {FIRST_IMAGE} where ({wh}) order by "product"."created_at" desc limit {lim} offset {off}"#), // rust-api-ok: filters change the SQL shape per call; the TS API pages with `page` (parity)
            &s.refs(),
        )
        .await
        .map_err(super::db_err)?;
    let items: Vec<V> = rows
        .iter()
        .map(|r| {
            let tags: Vec<String> = r.get(4);
            V::obj()
                .set("id", cell(r, 0))
                .set("title", cell(r, 1))
                .set("handle", cell(r, 2))
                .set("imageUrl", cell(r, 7))
                .set("createdAt", cell(r, 5))
                .set("available", number(r, 6))
                .set("status", cell(r, 3))
                .set("featured", V::Bool(tags.iter().any(|t| t == "featured")))
                .build()
        })
        .collect();
    Ok(V::obj().set("total", V::I(total)).set("items", V::A(items)).build())
}

/// `collections.searchProducts`: the manual collection's product picker.
pub async fn search_products(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let search = i.opt_str("search", 0, SEARCH_MAX)?.unwrap_or_default();
    let limit = i.opt_int("limit", 1, 50)?.unwrap_or(20);
    const Q: &str = r#"select "product"."id", "product"."title", "product"."status", "media"."url", (select min("variant"."price_paise") from "variant" where "variant"."product_id" = "product"."id" and "variant"."archived_at" is null) from "product" left join "product_media" on ("product_media"."product_id" = "product"."id" and "product_media"."position" = 0) left join "media" on "media"."id" = "product_media"."media_id" where ("product"."is_system_test" = false and ($1::text = '' or "product"."title" ilike '%' || $1 || '%')) order by "product"."title" asc limit $2"#;
    let rows = query_c(ctx, Q, &[&search, &limit]).await?;
    const K: [&str; 5] = ["id", "title", "status", "imageUrl", "pricePaise"];
    Ok(V::A(rows.iter().map(|r| V::O(K.iter().enumerate().map(|(n, k)| (k.to_string(), cell(r, n))).collect())).collect()))
}
