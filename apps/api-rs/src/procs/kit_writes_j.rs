//! Writes, group J (round 8): collection delete and product / variant images from files already
//! uploaded. Plain database work; nothing is sent to anyone and no file is stored. What hands
//! back: a handle `encodeURIComponent` would change, upper-case ids (TS compares the strings).
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::uid_at;
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Value};
use uuid::Uuid;

/// `CommerceError` as `imageErrors` answers it: NOT_FOUND stays 404, anything else is 400.
fn commerce_error(code: &str, msg: impl Into<String>) -> Out {
    if code == "NOT_FOUND" {
        Out::Err(RpcError::new("NOT_FOUND", 404, msg))
    } else {
        Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
    }
}

/// Raw id strings of an array field; an upper-case id hands back (TS dedupes the strings).
fn id_strings(input: &Value, k: &str) -> R<Vec<String>> {
    let ids: Vec<String> = input.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
    if ids.iter().any(|s| s.chars().any(|c| c.is_ascii_uppercase())) {
        return Err(back("upper-case ids (TS compares the strings)"));
    }
    Ok(ids)
}

/// `[...new Set(ids)]`.
fn unique(ids: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in ids {
        if !out.contains(id) {
            out.push(id.clone());
        }
    }
    out
}

fn uuids(ids: &[String]) -> R<Vec<Uuid>> {
    ids.iter().map(|s| Uuid::parse_str(s).map_err(|_| back("id"))).collect()
}

/// `noteProductsChanged(tx, [id])`.
async fn note_product(ctx: &Ctx<'_>, id: &str) -> R<()> {
    outbox(ctx, "catalog.products_changed", json!({ "productIds": [id] })).await
}

// ---- Collections ------------------------------------------------------------------------------

/// `encodeURIComponent` for a handle that needs no escaping; anything else hands back.
fn plain_uri(handle: &str) -> R<String> {
    if handle.chars().all(|c| c.is_ascii_alphanumeric() || "-_.!~*'()".contains(c)) {
        Ok(handle.to_string())
    } else {
        Err(back("collection handle encodeURIComponent would change (TS answers)"))
    }
}

/// `collections.delete` (`deleteCollection`): its product links, the row, and for a live one the
/// `seo.paths_removed` outbox event (`noteIndexNowRemoved`). An unknown id still answers ok.
pub async fn collections_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_po_id"), &i)?;
    let id = uid_at(&input, "id")?;
    exec_c(ctx, r#"delete from "collection_product" where "collection_product"."collection_id" = $1"#, &[&id]).await?;
    let gone = query_opt_c(ctx, r#"delete from "collection" where "collection"."id" = $1 returning "handle", "status""#, &[&id]).await?;
    if let Some(g) = gone {
        if g.get::<_, String>(1) == "active" {
            let path = format!("/collections/{}", plain_uri(&g.get::<_, String>(0))?);
            outbox(ctx, "seo.paths_removed", json!({ "paths": [path] })).await?;
        }
    }
    let out = V::obj().set("ok", true).build();
    record_change(ctx, "collections.delete", &i, &out).await;
    Ok(out)
}

// ---- Product and variant images ---------------------------------------------------------------

const PRODUCT_MEDIA_MAX: usize = 50;
const VARIANT_MEDIA_MAX: usize = 50;

/// The product's gallery: (media id, position).
async fn gallery(ctx: &Ctx<'_>, product: &Uuid) -> R<Vec<(String, i32)>> {
    Ok(query_c(ctx, r#"select "media_id"::text, "position" from "product_media" where "product_media"."product_id" = $1"#, &[product])
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect())
}

/// Appends files to the gallery's end, positions after the highest one.
async fn append_gallery(ctx: &Ctx<'_>, product: &Uuid, held: &[(String, i32)], added: &[String]) -> R<()> {
    let next = held.iter().map(|g| g.1 + 1).max().unwrap_or(0).max(0);
    let ids = uuids(added)?;
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "product_media" ("id", "store_id", "product_id", "media_id", "position") select {NEW_ID_SQL}, $1, $2, m.id, $3 + (m.n - 1)::int from unnest($4::uuid[]) with ordinality as m(id, n) order by m.n"#
        ),
        &[&ctx.scope.member.store_id, product, &next, &ids],
    )
    .await?;
    Ok(())
}

/// `products.addImages` (`addProductMedia`): files to the gallery's end, all or none; one
/// already there is skipped.
pub async fn products_add_images(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_products_add_images"), &i)?;
    let pid_raw = s_at(&input, "id").unwrap_or_default().to_string();
    if pid_raw.chars().any(|c| c.is_ascii_uppercase()) {
        return Err(back("upper-case product id (TS prints it)"));
    }
    let product = uid_at(&input, "id")?;
    let media = id_strings(&input, "mediaIds")?;
    if query_opt_c(ctx, r#"select "id" from "product" where ("product"."id" = $1 and "product"."store_id" = $2) for update"#, &[&product, &ctx.scope.member.store_id]).await?.is_none() {
        return Err(commerce_error("NOT_FOUND", "This product no longer exists"));
    }
    let held = gallery(ctx, &product).await?;
    let added: Vec<String> = unique(&media).into_iter().filter(|id| !held.iter().any(|g| &g.0 == id)).collect();
    if !added.is_empty() {
        if held.len() + added.len() > PRODUCT_MEDIA_MAX {
            return Err(commerce_error("BAD_REQUEST", format!("A product holds at most {PRODUCT_MEDIA_MAX} photos and videos")));
        }
        let usable = query_c(
            ctx,
            r#"select "id" from "media" where ("media"."id" = any($1) and "media"."store_id" = $2 and "media"."status" in ('processing', 'ready'))"#,
            &[&uuids(&added)?, &ctx.scope.member.store_id],
        )
        .await?;
        if usable.len() != added.len() {
            return Err(commerce_error("NOT_FOUND", "This photo is no longer in your files"));
        }
        append_gallery(ctx, &product, &held, &added).await?;
        exec_c(ctx, r#"update "product" set "updated_at" = $1 where "product"."id" = $2"#, &[&now(), &product]).await?;
        note_product(ctx, &pid_raw).await?;
    }
    let out = V::obj().set("productId", pid_raw).set("added", V::J(json!(added))).build();
    record_change(ctx, "products.addImages", &i, &out).await;
    Ok(out)
}

/// `products.setVariantImages` (`setVariantMedia`): the variant's ordered list, first = its main
/// image; a file not yet in the gallery joins its end. An empty list clears them.
pub async fn products_set_variant_images(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_products_set_variant_images"), &i)?;
    let vid_raw = s_at(&input, "variantId").unwrap_or_default().to_string();
    if vid_raw.chars().any(|c| c.is_ascii_uppercase()) {
        return Err(back("upper-case variant id (TS prints it)"));
    }
    let variant = uid_at(&input, "variantId")?;
    let list = unique(&id_strings(&input, "mediaIds")?);
    if list.len() > VARIANT_MEDIA_MAX {
        return Err(commerce_error("BAD_REQUEST", format!("A variant holds at most {VARIANT_MEDIA_MAX} images")));
    }
    let Some(row) = query_opt_c(ctx, r#"select "id", "product_id", "media_id"::text from "variant" where "variant"."id" = $1"#, &[&variant]).await? else {
        return Err(commerce_error("NOT_FOUND", format!("Variant {vid_raw} not found")));
    };
    let product: Uuid = row.get(1);
    let single: Option<String> = row.get(2);
    if !list.is_empty() {
        let known: Vec<String> = query_c(ctx, r#"select "id"::text from "media" where ("media"."id" = any($1) and "media"."status" in ('processing', 'ready'))"#, &[&uuids(&list)?])
            .await?
            .iter()
            .map(|r| r.get(0))
            .collect();
        let missing: Vec<&str> = list.iter().filter(|id| !known.contains(id)).map(|s| s.as_str()).collect();
        if !missing.is_empty() {
            return Err(commerce_error("NOT_FOUND", format!("Media {} not found", missing.join(", "))));
        }
    }
    let held = gallery(ctx, &product).await?;
    let added: Vec<String> = list.iter().filter(|id| !held.iter().any(|g| &g.0 == *id)).cloned().collect();
    if !added.is_empty() {
        append_gallery(ctx, &product, &held, &added).await?;
    }
    // writeVariantMedia: the list rows, or the single `media_id` when there are none.
    let rows: Vec<String> = query_c(ctx, r#"select "media_id"::text from "variant_media" where "variant_media"."variant_id" = $1 order by "variant_media"."position" asc"#, &[&variant])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    let before: Vec<String> = if rows.is_empty() { single.into_iter().collect() } else { rows };
    if before != list {
        exec_c(ctx, r#"delete from "variant_media" where "variant_media"."variant_id" = $1"#, &[&variant]).await?;
        if !list.is_empty() {
            exec_c(
                ctx,
                &format!(
                    // rust-api-ok: NEW_ID_SQL is a fixed fragment
                    r#"insert into "variant_media" ("id", "store_id", "variant_id", "media_id", "position") select {NEW_ID_SQL}, $1, $2, m.id, (m.n - 1)::int from unnest($3::uuid[]) with ordinality as m(id, n) order by m.n"#
                ),
                &[&ctx.scope.member.store_id, &variant, &uuids(&list)?],
            )
            .await?;
        }
    }
    let first: Option<Uuid> = match list.first() {
        Some(s) => Some(Uuid::parse_str(s).map_err(|_| back("id"))?),
        None => None,
    };
    exec_c(ctx, r#"update "variant" set "media_id" = $1 where "variant"."id" = $2"#, &[&first, &variant]).await?;
    exec_c(ctx, r#"update "product" set "updated_at" = $1 where "product"."id" = $2"#, &[&now(), &product]).await?;
    let pid = product.to_string();
    note_product(ctx, &pid).await?;
    let out = V::obj().set("variantId", vid_raw).set("productId", pid).set("mediaIds", V::J(json!(list))).build();
    record_change(ctx, "products.setVariantImages", &i, &out).await;
    Ok(out)
}
