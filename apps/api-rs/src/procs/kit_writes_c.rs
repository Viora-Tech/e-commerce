//! Writes, group C (catalogue, pure database): collections create / update / reorder /
//! setForProduct, locations create / update, the stock edit and bulk stock edit, and the
//! products bulk actions status / add tag / remove tag. Inputs go through each procedure's Zod
//! program; whatever TS would answer with a database error (a missing product, media or
//! location id, a duplicate member) hands back before a row is written. Stock edits are ported
//! for any variant: a bundle, or a variant some bundle is made from, goes through the routed
//! `adjustStock` (kit_writes_orders4). Every success writes the activity row.
use super::kit_writes_a::{back, bad_request, ok_true, parse_in, s_at, slugify, uuid_at, uuids_at};
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, Out, R};
use crate::rpc::{RpcError, V};
use crate::{konst, zprog, Ctx};
use serde_json::{json, Value};
use tokio_postgres::types::ToSql;

type Param = Box<dyn ToSql + Sync + Send>;

pub(super) fn params(v: &[Param]) -> Vec<&(dyn ToSql + Sync)> {
    v.iter().map(|b| b.as_ref() as &(dyn ToSql + Sync)).collect()
}

/// JS `x || null` on an optional string.
fn or_null(v: &Value, k: &str) -> Option<String> {
    s_at(v, k).filter(|s| !s.is_empty()).map(String::from)
}

/// A catalogue event in `outbox_event`, as `insertOutboxEvent` writes it.
pub(super) async fn outbox(ctx: &Ctx<'_>, kind: &str, payload: Value) -> R<()> {
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "outbox_event" ("id", "store_id", "type", "payload") values ({NEW_ID_SQL}, $1, $2, $3)"#),
        &[&ctx.scope.member.store_id, &kind, &payload],
    )
    .await
    .map(|_| ())
}

pub(super) fn uniq(ids: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in ids {
        if !out.contains(id) {
            out.push(id.clone());
        }
    }
    out
}

// ---- Collections ----------------------------------------------------------------------------

/// `InvalidCollection` through `invalidToBadRequest`: 400 with the message, no data.
const NEEDS_CONDITION: &str = "An automatic collection needs at least one condition";

/// `uniqueCollectionHandle`.
async fn unique_collection_handle(ctx: &Ctx<'_>, base: &str, except_id: Option<&str>) -> R<String> {
    let slug = slugify(base).ok_or_else(|| back("handle: non-ASCII text (slugify)"))?;
    let slug = if slug.is_empty() { "collection".to_string() } else { slug };
    let like = format!("{slug}-%");
    let rows = query_c(ctx, r#"select "id"::text, "handle" from "collection" where "collection"."handle" = $1 OR "collection"."handle" LIKE $2"#, &[&slug, &like]).await?;
    let taken: Vec<String> = rows.iter().filter(|r| Some(r.get::<_, String>(0).as_str()) != except_id).map(|r| r.get(1)).collect();
    if !taken.contains(&slug) {
        return Ok(slug);
    }
    let mut n = 2;
    loop {
        let c = format!("{slug}-{n}");
        if !taken.contains(&c) {
            return Ok(c);
        }
        n += 1;
    }
}

/// Ids TS would insert as foreign keys: every one must exist (and members be unique) or the
/// insert fails in TS; that hands back here.
async fn foreign_ok(ctx: &Ctx<'_>, write: &Value, members: bool) -> R<Option<Vec<uuid::Uuid>>> {
    if let Some(m) = write.get("imageMediaId").filter(|v| !v.is_null()) {
        let id: uuid::Uuid = m.as_str().and_then(|s| s.parse().ok()).ok_or_else(|| back("input: imageMediaId"))?;
        if query_opt_c(ctx, r#"select 1 from "media" where "media"."id" = $1"#, &[&id]).await?.is_none() {
            return Err(back("image media missing: TS answers the foreign-key error"));
        }
    }
    if !members || write.get("productIds").is_none_or(Value::is_null) {
        return Ok(None);
    }
    let ids = uuids_at(write, "productIds")?;
    let mut distinct = ids.clone();
    distinct.sort();
    distinct.dedup();
    if distinct.len() != ids.len() {
        return Err(back("a product twice: TS answers the unique-index error"));
    }
    if !ids.is_empty() {
        let n = query_one_c(ctx, r#"select count(*)::int from "product" where "product"."id" = any($1)"#, &[&ids]).await?;
        if n.get::<_, i32>(0) as usize != ids.len() {
            return Err(back("a product missing: TS answers the foreign-key error"));
        }
    }
    Ok(Some(ids))
}

/// `writeMembers`: the collection's members replaced by these, in order.
async fn write_members(ctx: &Ctx<'_>, collection: &uuid::Uuid, ids: &[uuid::Uuid]) -> R<()> {
    exec_c(ctx, r#"delete from "collection_product" where "collection_product"."collection_id" = $1"#, &[collection]).await?;
    if ids.is_empty() {
        return Ok(());
    }
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "collection_product" ("id", "store_id", "collection_id", "product_id", "position") select {NEW_ID_SQL}, $1, $2, m.pid, (m.n - 1)::int from unnest($3::uuid[]) with ordinality as m(pid, n) order by m.n"#
        ),
        &[&ctx.scope.member.store_id, collection, &ids],
    )
    .await?;
    Ok(())
}

/// `syncAutomaticCollection` for one collection (rules read and checked like the full sync).
pub(super) async fn sync_one(ctx: &Ctx<'_>, id: &uuid::Uuid) -> R<()> {
    let rules = super::collection_sync::load_rules(ctx).await?;
    let mine: Vec<_> = rules.into_iter().filter(|r| r.id() == *id).collect();
    super::collection_sync::sync(ctx, &mine).await
}

/// `rules?.conditions.length ?? 0` is zero (a stored shape TS would crash on hands back).
pub(super) fn no_conditions(rules: Option<&Value>) -> R<bool> {
    match rules {
        None | Some(Value::Null) => Ok(true),
        Some(r) => match r.get("conditions") {
            Some(Value::Array(a)) => Ok(a.is_empty()),
            _ => Err(back("stored rules without a conditions list (TS crashes)")),
        },
    }
}

/// The columns `collectionRow` / `collectionPatch` set; `patch` = only the keys sent.
fn collection_cols(w: &Value, patch: bool) -> Vec<(&'static str, Param)> {
    let has = |k: &str| w.get(k).is_some();
    let json_or_null = |k: &str| -> Option<Value> { w.get(k).filter(|v| !v.is_null()).cloned() };
    let text = |k: &str| -> Option<String> { s_at(w, k).map(String::from) };
    let mut cols: Vec<(&'static str, Param)> = Vec::new();
    if !patch || has("title") {
        cols.push(("title", Box::new(text("title"))));
    }
    if !patch || has("kind") {
        cols.push(("kind", Box::new(text("kind"))));
    }
    if !patch || has("description") {
        cols.push(("description", Box::new(json_or_null("description"))));
    }
    if !patch || has("imageMediaId") {
        let id: Option<uuid::Uuid> = s_at(w, "imageMediaId").and_then(|s| s.parse().ok());
        cols.push(("image_media_id", Box::new(id)));
    }
    if patch {
        if has("rules") {
            cols.push(("rules", Box::new(json_or_null("rules"))));
        }
        if has("sortOrder") {
            cols.push(("sort_order", Box::new(text("sortOrder"))));
        }
    } else {
        let rules = json_or_null("rules").unwrap_or_else(|| json!({ "match": "all", "conditions": [] }));
        cols.push(("rules", Box::new(rules)));
        cols.push(("sort_order", Box::new(text("sortOrder").unwrap_or_else(|| "manual".into()))));
    }
    if !patch || has("seoTitle") {
        cols.push(("seo_title", Box::new(or_null(w, "seoTitle"))));
    }
    if !patch || has("seoDescription") {
        cols.push(("seo_description", Box::new(or_null(w, "seoDescription"))));
    }
    if has("templateSuffix") {
        cols.push(("template_suffix", Box::new(or_null(w, "templateSuffix"))));
    }
    if patch {
        if has("status") {
            cols.push(("status", Box::new(text("status"))));
        }
    } else {
        cols.push(("status", Box::new(text("status").unwrap_or_else(|| "active".into()))));
    }
    cols
}

/// `collections.create`.
pub async fn collections_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_collections_create"), &i)?;
    let automatic = s_at(&w, "kind") == Some("automatic");
    if automatic && no_conditions(w.get("rules"))? {
        return Err(bad_request(NEEDS_CONDITION));
    }
    let members = foreign_ok(ctx, &w, !automatic).await?;
    let base = s_at(&w, "handle").or_else(|| s_at(&w, "title")).unwrap_or_default().to_string();
    let handle = unique_collection_handle(ctx, &base, None).await?;
    let mut cols = collection_cols(&w, false);
    cols.insert(0, ("handle", Box::new(handle)));
    let names: Vec<String> = cols.iter().map(|(c, _)| format!(r#""{c}""#)).collect();
    let marks: Vec<String> = (2..cols.len() + 2).map(|n| format!("${n}")).collect();
    let mut p: Vec<Param> = vec![Box::new(ctx.scope.member.store_id)];
    p.extend(cols.into_iter().map(|(_, v)| v));
    let row = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: column names from the fixed list in collection_cols; values are bound
            r#"insert into "collection" ("id", "store_id", {}) values ({NEW_ID_SQL}, $1, {}) returning "id""#,
            names.join(", "),
            marks.join(", ")
        ),
        &params(&p),
    )
    .await?;
    let id: uuid::Uuid = row.get(0);
    if automatic {
        sync_one(ctx, &id).await?;
    } else if let Some(ids) = members {
        write_members(ctx, &id, &ids).await?;
    }
    let out = V::obj().set("id", id.to_string()).build();
    record_change(ctx, "collections.create", &i, &out).await;
    Ok(out)
}

/// `collections.update`.
pub async fn collections_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_collections_update"), &i)?;
    let id_raw = s_at(&input, "id").unwrap_or_default().to_string();
    let id = uuid_at(&input, "id")?;
    let w = input.get("write").cloned().unwrap_or(Value::Null);
    let before = query_opt_c(ctx, r#"select "handle", "kind", "rules" from "collection" where "collection"."id" = $1"#, &[&id]).await?;
    if let Some(b) = before {
        let (old_handle, old_kind, old_rules): (String, String, Option<Value>) = (b.get(0), b.get(1), b.get(2));
        let kind = s_at(&w, "kind").map(String::from).unwrap_or(old_kind);
        let rules = w.get("rules").filter(|v| !v.is_null()).cloned().or(old_rules);
        if kind == "automatic" && no_conditions(rules.as_ref())? {
            return Err(bad_request(NEEDS_CONDITION));
        }
        let members = foreign_ok(ctx, &w, kind != "automatic").await?;
        let handle = match s_at(&w, "handle").filter(|h| !h.is_empty()) {
            Some(h) => unique_collection_handle(ctx, h, Some(&id_raw)).await?,
            None => old_handle.clone(),
        };
        let plan = super::handle_change::plan_kind(ctx, "collection", "/collections/", &old_handle, &handle).await?;
        let mut cols = collection_cols(&w, true);
        cols.push(("handle", Box::new(handle)));
        cols.push(("updated_at", Box::new(super::kit_writes_a::now())));
        let sets: Vec<String> = cols.iter().enumerate().map(|(n, (c, _))| format!(r#""{c}" = ${}"#, n + 1)).collect();
        let n = cols.len() + 1;
        let mut p: Vec<Param> = cols.into_iter().map(|(_, v)| v).collect();
        p.push(Box::new(id));
        exec_c(
            ctx,
            // rust-api-ok: column names from the fixed list in collection_cols; values are bound
            &format!(r#"update "collection" set {} where "collection"."id" = ${n}"#, sets.join(", ")),
            &params(&p),
        )
        .await?;
        if let Some(plan) = &plan {
            super::handle_change::apply(ctx, plan).await?;
        }
        if kind == "automatic" {
            sync_one(ctx, &id).await?;
        } else if let Some(ids) = members {
            write_members(ctx, &id, &ids).await?;
        }
    }
    let out = ok_true();
    record_change(ctx, "collections.update", &i, &out).await;
    Ok(out)
}

/// `collections.reorder`: each product's position is its index (a repeated id keeps its last).
pub async fn collections_reorder(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_collections_reorder"), &i)?;
    let id = uuid_at(&input, "id")?;
    let ids = uuids_at(&input, "productIds")?;
    let (mut pids, mut pos): (Vec<uuid::Uuid>, Vec<i32>) = (Vec::new(), Vec::new());
    for (n, p) in ids.iter().enumerate() {
        if let Some(at) = pids.iter().position(|x| x == p) {
            pos[at] = n as i32;
        } else {
            pids.push(*p);
            pos.push(n as i32);
        }
    }
    if !pids.is_empty() {
        exec_c(
            ctx,
            r#"update "collection_product" set "position" = m.pos from unnest($2::uuid[], $3::int[]) as m(pid, pos) where "collection_product"."collection_id" = $1 and "collection_product"."product_id" = m.pid"#,
            &[&id, &pids, &pos],
        )
        .await?;
    }
    let out = ok_true();
    record_change(ctx, "collections.reorder", &i, &out).await;
    Ok(out)
}

/// `collections.setForProduct` (`setProductCollections` + `appendToCollections`).
pub async fn collections_set_for_product(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_collections_set_for_product"), &i)?;
    let product = uuid_at(&input, "productId")?;
    let wanted = uuids_at(&input, "collectionIds")?;
    let manual: Vec<uuid::Uuid> = query_c(ctx, r#"select "id" from "collection" where "collection"."kind" = 'manual'"#, &[]).await?.iter().map(|r| r.get(0)).collect();
    let dropped: Vec<uuid::Uuid> = manual.iter().filter(|m| !wanted.contains(m)).copied().collect();
    let kept: Vec<uuid::Uuid> = manual.iter().filter(|m| wanted.contains(m)).copied().collect();
    if !kept.is_empty() && query_opt_c(ctx, r#"select 1 from "product" where "product"."id" = $1"#, &[&product]).await?.is_none() {
        return Err(back("product missing: TS answers the foreign-key error"));
    }
    if !dropped.is_empty() {
        exec_c(
            ctx,
            r#"delete from "collection_product" where ("collection_product"."product_id" = $1 and "collection_product"."collection_id" = any($2))"#,
            &[&product, &dropped],
        )
        .await?;
    }
    if !kept.is_empty() {
        let last = query_c(
            ctx,
            r#"select "collection_id", max("position") from "collection_product" where "collection_product"."collection_id" = any($1) group by "collection_product"."collection_id""#,
            &[&kept],
        )
        .await?;
        let pos: Vec<i32> = kept
            .iter()
            .map(|c| last.iter().find(|r| r.get::<_, uuid::Uuid>(0) == *c).and_then(|r| r.get::<_, Option<i32>>(1)).map(|p| p + 1).unwrap_or(0))
            .collect();
        exec_c(
            ctx,
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                r#"insert into "collection_product" ("id", "store_id", "collection_id", "product_id", "position") select {NEW_ID_SQL}, $1, m.cid, $2, m.pos from unnest($3::uuid[], $4::int[]) with ordinality as m(cid, pos, n) order by m.n on conflict do nothing"#
            ),
            &[&ctx.scope.member.store_id, &product, &kept, &pos],
        )
        .await?;
    }
    let out = ok_true();
    record_change(ctx, "collections.setForProduct", &i, &out).await;
    Ok(out)
}

// ---- Locations ------------------------------------------------------------------------------

/// `InventoryError` through `friendly`: 400 with the message and its code.
pub(super) fn inventory_error(code: &str, msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg).with_data(json!({ "code": code })))
}

/// `inventory.createLocation`.
pub async fn inventory_create_location(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_inventory_create_location"), &i)?;
    let sid = ctx.scope.member.store_id;
    ctx.tx.query_one("select ensure_default_location($1) as id", &[&sid]).await.map_err(super::db_err)?;
    let cols = returning_list(ctx, "location").await?;
    let row = query_one_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments
            r#"insert into "location" ("id", "store_id", "name", "line1", "line2", "city", "state_code", "pincode", "phone", "is_default", "fulfils_online_orders") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, false, false) returning {cols}"#
        ),
        &[
            &ctx.scope.member.store_id,
            &s_at(&w, "name").unwrap_or_default(),
            &or_null(&w, "line1"),
            &or_null(&w, "line2"),
            &or_null(&w, "city"),
            &or_null(&w, "stateCode"),
            &or_null(&w, "pincode"),
            &or_null(&w, "phone"),
        ],
    )
    .await?;
    let out = row_v(&row);
    record_change(ctx, "inventory.createLocation", &i, &out).await;
    Ok(out)
}

/// `inventory.updateLocation` (`updateLocation`: "Bills under" follows a new state).
pub async fn inventory_update_location(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_inventory_update_location"), &i)?;
    let id = uuid_at(&w, "id")?;
    let raw_state = s_at(&w, "stateCode").unwrap_or_default();
    if !raw_state.is_ascii() {
        return Err(back("stateCode: non-ASCII (toUpperCase)"));
    }
    let state = Some(raw_state.trim_matches(|c: char| c.is_ascii_whitespace()).to_ascii_uppercase()).filter(|s| !s.is_empty());
    if let Some(s) = &state {
        if konst!("indian_state_names").get(s).is_none() {
            return Err(inventory_error("BAD_STATE", "Pick a state from the list"));
        }
    }
    let sid = ctx.scope.member.store_id;
    let loc = query_opt_c(ctx, r#"select "id", "gst_registration_id" from "location" where ("location"."id" = $1 and "location"."store_id" = $2)"#, &[&id, &sid]).await?;
    let Some(loc) = loc else { return Err(inventory_error("LOCATION_NOT_FOUND", "Location not found")) };
    let current: Option<uuid::Uuid> = loc.get(1);
    let billing = match &state {
        None => current,
        Some(st) => {
            let regs = query_c(ctx, r#"select "id", "gstin" from "gst_registration" where "gst_registration"."cancelled_at" is null"#, &[]).await?;
            let by_code = konst!("gst_state_by_code");
            let in_state: Vec<uuid::Uuid> = regs
                .iter()
                .filter(|r| {
                    let g: String = r.get(1);
                    let code: String = g.encode_utf16().take(2).map(|u| char::from_u32(u32::from(u)).unwrap_or('\u{fffd}')).collect();
                    by_code.get(&code).and_then(Value::as_str) == Some(st.as_str())
                })
                .map(|r| r.get(0))
                .collect();
            if current.is_some_and(|c| in_state.contains(&c)) {
                current
            } else if in_state.len() == 1 {
                Some(in_state[0])
            } else {
                None
            }
        }
    };
    let mut sets: Vec<(&str, Param)> = vec![("name", Box::new(s_at(&w, "name").unwrap_or_default().to_string())), ("line1", Box::new(or_null(&w, "line1")))];
    if w.get("line2").is_some() {
        sets.push(("line2", Box::new(or_null(&w, "line2"))));
    }
    sets.push(("city", Box::new(or_null(&w, "city"))));
    sets.push(("state_code", Box::new(state)));
    sets.push(("pincode", Box::new(or_null(&w, "pincode"))));
    sets.push(("phone", Box::new(or_null(&w, "phone"))));
    sets.push(("gst_registration_id", Box::new(billing)));
    let set_sql: Vec<String> = sets.iter().enumerate().map(|(n, (c, _))| format!(r#""{c}" = ${}"#, n + 1)).collect();
    let n = sets.len();
    let mut p: Vec<Param> = sets.into_iter().map(|(_, v)| v).collect();
    p.push(Box::new(loc.get::<_, uuid::Uuid>(0)));
    p.push(Box::new(sid));
    let cols = returning_list(ctx, "location").await?;
    let row = query_opt_c(
        ctx,
        // rust-api-ok: fixed column names and list; values are bound
        &format!(r#"update "location" set {} where ("location"."id" = ${} and "location"."store_id" = ${}) returning {cols}"#, set_sql.join(", "), n + 1, n + 2),
        &params(&p),
    )
    .await?;
    let Some(row) = row else { return Err(inventory_error("LOCATION_NOT_FOUND", "Location not found")) };
    let out = row_v(&row);
    record_change(ctx, "inventory.updateLocation", &i, &out).await;
    Ok(out)
}

// ---- Stock edits ----------------------------------------------------------------------------

/// Existing variants at an existing location (bundles and their parts route through
/// `adjust_stock_routed`).
async fn plain_variants(ctx: &Ctx<'_>, ids: &[uuid::Uuid], location: &uuid::Uuid) -> R<()> {
    let mut distinct = ids.to_vec();
    distinct.sort();
    distinct.dedup();
    let n = query_one_c(ctx, r#"select count(*)::int from "variant" where "variant"."id" = any($1)"#, &[&distinct]).await?;
    if n.get::<_, i32>(0) as usize != distinct.len() {
        return Err(back("a variant missing (TS answers)"));
    }
    if query_opt_c(ctx, r#"select 1 from "location" where "location"."id" = $1"#, &[location]).await?.is_none() {
        return Err(back("location missing: TS answers the foreign-key error"));
    }
    Ok(())
}

pub(super) struct Level {
    pub(super) id: uuid::Uuid,
    pub(super) on_hand: i32,
    pub(super) reserved: i32,
}

/// `levelFor`: the row locked, made at 0 when missing.
pub(super) async fn level_for(ctx: &Ctx<'_>, variant: &uuid::Uuid, location: &uuid::Uuid) -> R<Level> {
    let sel = r#"select "id", "on_hand", "reserved" from "inventory_level" where ("inventory_level"."variant_id" = $1 and "inventory_level"."location_id" = $2) for update"#;
    let of = |r: &tokio_postgres::Row| Level { id: r.get(0), on_hand: r.get(1), reserved: r.get(2) };
    if let Some(r) = query_opt_c(ctx, sel, &[variant, location]).await? {
        return Ok(of(&r));
    }
    let made = query_opt_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "inventory_level" ("id", "store_id", "variant_id", "location_id", "on_hand") values ({NEW_ID_SQL}, $1, $2, $3, 0) on conflict do nothing returning "id", "on_hand", "reserved""#
        ),
        &[&ctx.scope.member.store_id, variant, location],
    )
    .await?;
    if let Some(r) = made {
        return Ok(of(&r));
    }
    let again = query_opt_c(ctx, sel, &[variant, location]).await?.ok_or_else(|| back("inventory row vanished"))?;
    Ok(of(&again))
}

/// `changeStock` for a variant with its own stock.
pub(super) async fn change_stock(ctx: &Ctx<'_>, variant: &uuid::Uuid, location: &uuid::Uuid, delta: i64, reason: &str, note: Option<&str>) -> R<i64> {
    let level = level_for(ctx, variant, location).await?;
    if delta == 0 {
        return Ok(i64::from(level.on_hand));
    }
    let track = query_opt_c(ctx, r#"select "track_inventory" from "variant" where "variant"."id" = $1"#, &[variant]).await?.map(|r| r.get::<_, bool>(0));
    let allow_negative = track.is_some_and(|t| !t);
    let next = i64::from(level.on_hand) + delta;
    if next < 0 && delta < 0 && !allow_negative {
        return Err(inventory_error("NEGATIVE_STOCK", "Stock cannot go below zero"));
    }
    let next32 = i32::try_from(next).map_err(|_| back("on hand outside int (TS answers the database error)"))?;
    exec_c(ctx, r#"update "inventory_level" set "on_hand" = $1 where "inventory_level"."id" = $2"#, &[&next32, &level.id]).await?;
    let d32 = delta as i32;
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            r#"insert into "inventory_adjustment" ("id", "store_id", "variant_id", "location_id", "delta", "reason", "note") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6)"#
        ),
        &[&ctx.scope.member.store_id, variant, location, &d32, &reason, &note],
    )
    .await?;
    let was = i64::from(level.on_hand) - i64::from(level.reserved);
    let is = next - i64::from(level.reserved);
    if was <= 0 && is > 0 {
        outbox(ctx, "inventory.restocked", json!({ "variantId": variant.to_string(), "locationId": location.to_string() })).await?;
    }
    Ok(next)
}

/// `sellableAvailable` for one tracked variant: (product id, available).
pub(super) async fn sellable(ctx: &Ctx<'_>, variant: &uuid::Uuid) -> R<Option<(String, i64)>> {
    let row = query_opt_c(
        ctx,
        r#"select "variant"."product_id"::text, coalesce(sum("inventory_level"."on_hand" - "inventory_level"."reserved") filter (where "inventory_level"."fulfils_online" = true), 0)::int from "variant" left join "inventory_level" on "inventory_level"."variant_id" = "variant"."id" where ("variant"."id" = $1 and "variant"."track_inventory" = true) group by "variant"."id", "variant"."product_id""#,
        &[variant],
    )
    .await?;
    Ok(row.map(|r| (r.get(0), i64::from(r.get::<_, i32>(1)))))
}

/// `adjustStock` for a variant with its own stock, with the low / out of stock events.
pub(super) async fn adjust_stock(ctx: &Ctx<'_>, variant: &uuid::Uuid, location: &uuid::Uuid, delta: i64, reason: &str, note: Option<&str>) -> R<i64> {
    // A bundle or a bundle's part: the routed `adjustStock` (recipe moves, bundle restocks).
    let bundled = query_opt_c(
        ctx,
        r#"select 1 from "variant_component" where "variant_component"."variant_id" = $1 or "variant_component"."component_variant_id" = $1 limit 1"#,
        &[variant],
    )
    .await?;
    if bundled.is_some() {
        return super::kit_writes_orders4::adjust_stock_routed(ctx, variant, location, delta, reason, note).await;
    }
    if delta == 0 {
        return change_stock(ctx, variant, location, delta, reason, note).await;
    }
    let before = sellable(ctx, variant).await?;
    let next = change_stock(ctx, variant, location, delta, reason, note).await?;
    if let Some((_, was)) = before {
        if let Some((product, now)) = sellable(ctx, variant).await? {
            let threshold = query_opt_c(ctx, r#"select "low_stock_threshold" from "store" where "store"."id" = $1 limit 1"#, &[&ctx.scope.member.store_id])
                .await?
                .and_then(|r| r.get::<_, Option<i32>>(0))
                .map(i64::from)
                .unwrap_or(5);
            let kind = if was > 0 && now <= 0 {
                Some("inventory.out")
            } else if was > threshold && now <= threshold && now > 0 {
                Some("inventory.low")
            } else {
                None
            };
            if let Some(k) = kind {
                outbox(ctx, k, json!({ "productId": product, "variantId": variant.to_string() })).await?;
            }
        }
    }
    Ok(next)
}

/// `setStock` for a variant with its own stock.
pub(super) async fn set_stock(ctx: &Ctx<'_>, variant: &uuid::Uuid, location: &uuid::Uuid, on_hand: i64, reason: &str, note: Option<&str>) -> R<i64> {
    // A bundle has no count of its own to set: "Set to" answers its mirrored count.
    if super::kit_writes_orders4::bundle_of(ctx, *variant).await?.is_some() {
        return Ok(query_opt_c(ctx, r#"select "on_hand" from "inventory_level" where ("inventory_level"."variant_id" = $1 and "inventory_level"."location_id" = $2)"#, &[variant, location])
            .await?
            .map_or(0, |r| i64::from(r.get::<_, i32>(0))));
    }
    let level = level_for(ctx, variant, location).await?;
    adjust_stock(ctx, variant, location, on_hand - i64::from(level.on_hand), reason, note).await
}

/// Automatic collections with a stock condition, read before anything is written.
pub(super) async fn stock_rules(ctx: &Ctx<'_>) -> R<Vec<super::collection_sync::Rules>> {
    Ok(super::collection_sync::load_rules(ctx).await?.into_iter().filter(|r| r.reads_stock()).collect())
}

fn edit_parts(w: &Value) -> R<(uuid::Uuid, String, i64, String, Option<String>)> {
    let location = uuid_at(w, "locationId")?;
    let mode = s_at(w, "mode").unwrap_or_default().to_string();
    let value = w.get("value").and_then(Value::as_i64).ok_or_else(|| back("input: value"))?;
    let reason = s_at(w, "reason").unwrap_or_default().to_string();
    Ok((location, mode, value, reason, s_at(w, "note").map(String::from)))
}

/// `inventory.edit`: one inline edit; answers the new on-hand count.
pub async fn inventory_edit(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_inventory_edit"), &i)?;
    let variant = uuid_at(&w, "variantId")?;
    let (location, mode, value, reason, note) = edit_parts(&w)?;
    plain_variants(ctx, &[variant], &location).await?;
    let rules = stock_rules(ctx).await?;
    let next = if mode == "set" {
        set_stock(ctx, &variant, &location, value, &reason, note.as_deref()).await?
    } else {
        adjust_stock(ctx, &variant, &location, value, &reason, note.as_deref()).await?
    };
    super::collection_sync::sync(ctx, &rules).await?;
    let out = V::I(next);
    record_change(ctx, "inventory.edit", &i, &out).await;
    Ok(out)
}

/// `nameList`.
fn name_list(labels: &[String]) -> String {
    let shown = labels.iter().take(5).cloned().collect::<Vec<_>>().join(", ");
    if labels.len() > 5 {
        format!("{shown} and {} more", labels.len() - 5)
    } else {
        shown
    }
}

/// `inventory.bulkEdit`: the same edit across rows, all or nothing.
pub async fn inventory_bulk_edit(ctx: &Ctx<'_>, i: In) -> R<V> {
    let w = parse_in(zprog!("in_inventory_bulk_edit"), &i)?;
    let ids = uuids_at(&w, "variantIds")?;
    let (location, mode, value, reason, note) = edit_parts(&w)?;
    super::heavy::heavy(ctx, "bulk").await?;
    plain_variants(ctx, &ids, &location).await?;
    let rules = stock_rules(ctx).await?;
    let updated = if mode == "adjust" {
        let mut distinct: Vec<uuid::Uuid> = Vec::new();
        for v in &ids {
            if !distinct.contains(v) {
                distinct.push(*v);
            }
        }
        if value < 0 {
            let rows = query_c(
                ctx,
                r#"select "variant"."sku", "variant"."title", "product"."title", "variant"."track_inventory", "inventory_level"."on_hand" from "variant" inner join "product" on "product"."id" = "variant"."product_id" left join "inventory_level" on ("inventory_level"."variant_id" = "variant"."id" and "inventory_level"."location_id" = $1) where "variant"."id" = any($2) order by "product"."title" asc, "variant"."title" asc"#,
                &[&location, &distinct],
            )
            .await?;
            let short: Vec<String> = rows
                .iter()
                .filter(|r| r.get::<_, bool>(3) && i64::from(r.get::<_, Option<i32>>(4).unwrap_or(0)) + value < 0)
                .map(|r| {
                    let sku: Option<String> = r.get(0);
                    sku.filter(|s| !s.is_empty()).unwrap_or_else(|| format!("{} / {}", r.get::<_, String>(2), r.get::<_, String>(1)))
                })
                .collect();
            if !short.is_empty() {
                return Err(inventory_error("NEGATIVE_STOCK", format!("Stock would go below zero for {}", name_list(&short))));
            }
        }
        for v in &distinct {
            adjust_stock(ctx, v, &location, value, &reason, note.as_deref()).await?;
        }
        distinct.len()
    } else {
        for v in &ids {
            set_stock(ctx, v, &location, value, &reason, note.as_deref()).await?;
        }
        ids.len()
    };
    super::collection_sync::sync(ctx, &rules).await?;
    let out = V::obj().set("updated", updated as i64).build();
    record_change(ctx, "inventory.bulkEdit", &i, &out).await;
    Ok(out)
}

// ---- Products bulk --------------------------------------------------------------------------

/// `noteProductsChanged` + `noteProductEvent('product.updated')`.
pub(super) async fn note_products(ctx: &Ctx<'_>, ids: &[String]) -> R<()> {
    let ids = uniq(ids);
    for chunk in ids.chunks(500) {
        outbox(ctx, "catalog.products_changed", json!({ "productIds": chunk })).await?;
    }
    for id in &ids {
        outbox(ctx, "product.updated", json!({ "productId": id })).await?;
    }
    Ok(())
}

/// `products.bulk`: status, add tag, remove tag (delete and shipping hand back).
pub async fn products_bulk(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_products_bulk"), &i)?;
    let ids = uuids_at(&input, "ids")?;
    let action = input.get("action").cloned().unwrap_or(Value::Null);
    let kind = s_at(&action, "kind").unwrap_or_default().to_string();
    if !matches!(kind.as_str(), "status" | "addTag" | "removeTag") {
        return Err(back(format!("products.bulk {kind}: not ported (deletes / box presets)")));
    }
    super::heavy::heavy(ctx, "bulk").await?;
    let now = super::kit_writes_a::now();
    let mut changed: i64 = 0;
    if kind == "status" {
        let status = s_at(&action, "status").unwrap_or_default().to_string();
        let drafts: Vec<String> = if status == "active" {
            query_c(ctx, r#"select "id"::text from "product" where ("product"."id" = any($1) and "product"."status" = 'draft')"#, &[&ids]).await?.iter().map(|r| r.get(0)).collect()
        } else {
            vec![]
        };
        let rows: Vec<String> = query_c(ctx, r#"update "product" set "status" = $1, "updated_at" = $2 where "product"."id" = any($3) returning "id"::text"#, &[&status, &now, &ids])
            .await?
            .iter()
            .map(|r| r.get(0))
            .collect();
        changed = rows.len() as i64;
        let distinct = uniq(&rows);
        for chunk in distinct.chunks(500) {
            outbox(ctx, "catalog.products_changed", json!({ "productIds": chunk })).await?;
        }
        for id in &distinct {
            outbox(ctx, "product.updated", json!({ "productId": id })).await?;
        }
        let drafts = uniq(&drafts);
        if !drafts.is_empty() && drafts.len() <= 20 {
            for id in &drafts {
                outbox(ctx, "product.published", json!({ "productId": id })).await?;
            }
        }
    } else {
        let tag = s_at(&action, "tag").unwrap_or_default().to_string();
        if !tag.is_empty() {
            let rows = query_c(ctx, r#"select "id", "tags" from "product" where "product"."id" = any($1)"#, &[&ids]).await?;
            let low = tag.to_lowercase();
            let mut changed_ids: Vec<String> = Vec::new();
            for r in &rows {
                let id: uuid::Uuid = r.get(0);
                let tags: Vec<String> = r.get::<_, Option<Vec<String>>>(1).ok_or_else(|| back("product tags null (TS crashes)"))?;
                let has = tags.iter().any(|t| t.to_lowercase() == low);
                if (kind == "addTag" && has) || (kind == "removeTag" && !has) {
                    continue;
                }
                let next: Vec<String> = if kind == "addTag" {
                    tags.iter().cloned().chain([tag.clone()]).collect()
                } else {
                    tags.into_iter().filter(|t| t.to_lowercase() != low).collect()
                };
                exec_c(ctx, r#"update "product" set "tags" = $1, "updated_at" = $2 where "product"."id" = $3"#, &[&next, &now, &id]).await?;
                changed += 1;
                changed_ids.push(id.to_string());
            }
            note_products(ctx, &changed_ids).await?;
        }
    }
    let out = V::obj().set("changed", changed).set("deleted", 0i64).set("archived", 0i64).build();
    record_change(ctx, "products.bulk", &i, &out).await;
    Ok(out)
}
