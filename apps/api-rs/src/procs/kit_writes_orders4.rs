//! Writes, orders area (round 4): stock made from other items. `adjustStock` (inventory/levels.ts)
//! for every variant: a bundle's change lands on each component (delta × its per-unit quantity,
//! the note naming the bundle, `routeStockMove`), the low / out of stock events over the whole
//! stock family (`watchStockCrossings` with `stockFamilyIds`), `inventory.restocked` for bundles
//! made from the components that came back (`watchBundleRestock`), and the bundle's own count read
//! back from its mirrored row (`mirrorOnHand`; the `inventory_level_stock_link_follow` trigger
//! keeps it). Also `unshipCommittedStock` through the recipe (`landing` / `moveLanded` in
//! order/committed-stock.ts), for a cancelled label's units.
//! Plus the order undo writes (routers/order-undo.ts): `orders.markNotShipped` (`undoPacked`),
//! `orders.markLineNotShipped` (`undoPackedLine`) and `orders.markNotDelivered` (`undoDelivered`).
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::{change_stock, outbox};
use super::kit_writes_d::uid_at;
use super::kit_writes_orders3::{order_note, release_shared, unpack};
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::json;
use uuid::Uuid;

/// `ResolvedBundle`: the name in stock history and the components (a deleted one is left out, as
/// `routeStockMove` only walks the components it has).
pub(super) struct Bundle {
    pub(super) title: String,
    pub(super) components: Vec<(Uuid, i32)>,
}

fn default_title(t: &str) -> bool {
    let t = super::mo_values::js_trim(t).to_ascii_lowercase();
    t.is_empty() || t == "default" || t == "default title"
}

/// `bundleOf`: the recipe of one variant, or None when it keeps its own stock.
pub(super) async fn bundle_of(ctx: &Ctx<'_>, variant: Uuid) -> R<Option<Bundle>> {
    let rows = query_c(
        ctx,
        r#"select "variant"."title", "product"."title", "variant_component"."component_variant_id", "variant_component"."quantity" from "variant_component" inner join "variant" on "variant"."id" = "variant_component"."variant_id" inner join "product" on "product"."id" = "variant"."product_id" where "variant_component"."variant_id" = $1 order by "variant_component"."variant_id", "variant_component"."component_variant_id""#,
        &[&variant],
    )
    .await?;
    let Some(first) = rows.first() else { return Ok(None) };
    let vt: String = first.get(0);
    let title = if default_title(&vt) { first.get::<_, String>(1) } else { vt };
    let components = rows.iter().filter_map(|r| r.get::<_, Option<Uuid>>(2).map(|c| (c, r.get::<_, i32>(3)))).collect();
    Ok(Some(Bundle { title, components }))
}

/// `bundleNote`.
pub(super) fn bundle_note(note: Option<&str>, title: &str, per_unit: i32) -> String {
    let via = format!("{title}, {per_unit} per unit");
    match note {
        Some(n) if !n.is_empty() => format!("{n} (via {via})"),
        _ => format!("Via {via}"),
    }
}

fn push_new(out: &mut Vec<Uuid>, id: Uuid) {
    if !out.contains(&id) {
        out.push(id);
    }
}

/// `bundlesUsing`: bundles made from any of these variants.
async fn bundles_using(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<Vec<Uuid>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    Ok(query_c(ctx, r#"select distinct "variant_id" from "variant_component" where "variant_component"."component_variant_id" = any($1)"#, &[&ids])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect())
}

/// `stockFamilyIds`: these variants, a bundle's components, and every bundle made from those.
pub(super) async fn family(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<Vec<Uuid>> {
    let mut roots: Vec<Uuid> = vec![];
    for id in ids {
        push_new(&mut roots, *id);
    }
    for id in ids {
        if let Some(b) = bundle_of(ctx, *id).await? {
            for (c, _) in b.components {
                push_new(&mut roots, c);
            }
        }
    }
    let mut out = roots.clone();
    for b in bundles_using(ctx, &roots).await? {
        push_new(&mut out, b);
    }
    Ok(out)
}

/// `sellableAvailable`: tracked variants' available stock at selling locations, in row order.
pub(super) async fn sellable(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<Vec<(Uuid, String, i64)>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    Ok(query_c(
        ctx,
        r#"select "variant"."id", "variant"."product_id"::text, coalesce(sum("inventory_level"."on_hand" - "inventory_level"."reserved") filter (where "inventory_level"."fulfils_online" = true), 0)::int from "variant" left join "inventory_level" on "inventory_level"."variant_id" = "variant"."id" where ("variant"."id" = any($1) and "variant"."track_inventory" = true) group by "variant"."id", "variant"."product_id""#,
        &[&ids],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), r.get(1), i64::from(r.get::<_, i32>(2))))
    .collect())
}

/// `stockCrossings` + the outbox rows: one `inventory.out` / `inventory.low` per product and type.
pub(super) async fn write_crossings(ctx: &Ctx<'_>, before: &[(Uuid, String, i64)], after: &[(Uuid, String, i64)]) -> R<()> {
    let threshold = query_opt_c(ctx, r#"select "low_stock_threshold" from "store" where "store"."id" = $1 limit 1"#, &[&ctx.scope.member.store_id])
        .await?
        .and_then(|r| r.get::<_, Option<i32>>(0))
        .map(i64::from)
        .unwrap_or(5);
    let mut seen: Vec<String> = vec![];
    for (variant, product, now) in after {
        let was = before.iter().find(|b| b.0 == *variant).map(|b| b.2).unwrap_or(0);
        let kind = if was > 0 && *now <= 0 {
            "inventory.out"
        } else if was > threshold && *now <= threshold && *now > 0 {
            "inventory.low"
        } else {
            continue;
        };
        let key = format!("{kind}:{product}");
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        outbox(ctx, kind, json!({ "productId": product, "variantId": variant.to_string() })).await?;
    }
    Ok(())
}

/// The free count (on hand less reserved) of these bundles at one location, in row order.
async fn bundles_free(ctx: &Ctx<'_>, bundles: &[Uuid], location: &Uuid) -> R<Vec<(Uuid, i64)>> {
    Ok(query_c(
        ctx,
        r#"select "variant_id", ("on_hand" - "reserved")::int from "inventory_level" where ("inventory_level"."variant_id" = any($1) and "inventory_level"."location_id" = $2)"#,
        &[&bundles, location],
    )
    .await?
    .iter()
    .map(|r| (r.get(0), i64::from(r.get::<_, i32>(1))))
    .collect())
}

/// `adjustStock` for any variant (with `watchStockCrossings` and `watchBundleRestock`): answers
/// the variant's on-hand count at the location afterwards (a bundle's mirrored count).
pub(super) async fn adjust_stock_routed(ctx: &Ctx<'_>, variant: &Uuid, location: &Uuid, delta: i64, reason: &str, note: Option<&str>) -> R<i64> {
    let bundle = bundle_of(ctx, *variant).await?;
    if delta == 0 {
        return match bundle {
            None => change_stock(ctx, variant, location, 0, reason, note).await,
            Some(_) => mirror_on_hand(ctx, variant, location).await,
        };
    }
    let moves: Vec<(Uuid, i64, Option<String>)> = match &bundle {
        None => vec![(*variant, delta, note.map(String::from))],
        Some(b) => b.components.iter().map(|(c, per)| (*c, delta * i64::from(*per), Some(bundle_note(note, &b.title, *per)))).collect(),
    };
    let ids: Vec<Uuid> = moves.iter().map(|m| m.0).collect();
    // watchStockCrossings (outer) around watchBundleRestock (inner).
    let watched = family(ctx, &ids).await?;
    let before = sellable(ctx, &watched).await?;
    let using = bundles_using(ctx, &ids).await?;
    let free_before = if using.is_empty() { vec![] } else { bundles_free(ctx, &using, location).await? };
    let mut last = 0;
    for (v, d, n) in &moves {
        last = change_stock(ctx, v, location, *d, reason, n.as_deref()).await?;
    }
    if !using.is_empty() {
        for (b, now) in bundles_free(ctx, &using, location).await? {
            let was = free_before.iter().find(|x| x.0 == b).map(|x| x.1).unwrap_or(0);
            if was <= 0 && now > 0 {
                outbox(ctx, "inventory.restocked", json!({ "variantId": b.to_string(), "locationId": location.to_string() })).await?;
            }
        }
    }
    if !before.is_empty() {
        let keys: Vec<Uuid> = before.iter().map(|b| b.0).collect();
        let after = sellable(ctx, &keys).await?;
        write_crossings(ctx, &before, &after).await?;
    }
    match bundle {
        None => Ok(last),
        Some(_) => mirror_on_hand(ctx, variant, location).await,
    }
}

/// `mirrorOnHand`.
async fn mirror_on_hand(ctx: &Ctx<'_>, variant: &Uuid, location: &Uuid) -> R<i64> {
    Ok(query_opt_c(ctx, r#"select "on_hand" from "inventory_level" where ("inventory_level"."variant_id" = $1 and "inventory_level"."location_id" = $2)"#, &[variant, location])
        .await?
        .and_then(|r| r.get::<_, Option<i32>>(0))
        .map(i64::from)
        .unwrap_or(0))
}

/// `unshipCommittedStock`: packed units back on the shelf, on hand and committed up together,
/// through a bundle's recipe; logged as `other`.
pub(super) async fn unship_stock(ctx: &Ctx<'_>, variant: Uuid, quantity: i32, location: Uuid) -> R<()> {
    if quantity <= 0 {
        return Ok(());
    }
    let tracked = query_opt_c(ctx, r#"select "track_inventory" from "variant" where "variant"."id" = $1"#, &[&variant])
        .await?
        .and_then(|x| x.get::<_, Option<bool>>(0))
        .unwrap_or(false);
    if !tracked {
        return Ok(());
    }
    const NOTE: &str = "Label cancelled: unpacked";
    let lands: Vec<(Uuid, i32, String)> = match bundle_of(ctx, variant).await? {
        None => vec![(variant, quantity, NOTE.to_string())],
        Some(b) => b.components.iter().map(|(c, per)| (*c, quantity * per, bundle_note(Some(NOTE), &b.title, *per))).collect(),
    };
    for (v, q, note) in lands {
        let level = query_opt_c(
            ctx,
            r#"update "inventory_level" set "on_hand" = "inventory_level"."on_hand" + $1, "reserved" = "inventory_level"."reserved" + $1 where ("inventory_level"."variant_id" = $2 and "inventory_level"."location_id" = $3) returning "location_id""#,
            &[&q, &v, &location],
        )
        .await?;
        let Some(l) = level else { continue };
        let loc: Uuid = l.get(0);
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "inventory_adjustment" ("id", "store_id", "variant_id", "location_id", "delta", "reason", "note") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'other', $5)"#),
            &[&ctx.scope.member.store_id, &v, &loc, &q, &note],
        )
        .await?;
    }
    Ok(())
}

// ---- Order undo writes ----------------------------------------------------------------------

fn bad(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

/// `assertNotImported`.
pub(super) async fn not_imported(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    let from = query_opt_c(ctx, r#"select "imported_from" from "order" where "order"."id" = $1"#, &[&order]).await?.and_then(|r| r.get::<_, Option<String>>(0));
    if from.is_some() {
        return Err(bad("This order was imported and is read-only. Notes and tags can still be changed."));
    }
    Ok(())
}

const NOT_PACKED: &str = "Nothing on this order is packed.";
const LIVE_SHIPMENT: &str = "A courier booking is still live. Cancel the shipment first.";
const DELIVERED: &str = "This order is marked delivered. Mark it as not delivered first.";

/// The order locked: Err(refusal) when it is a draft, cancelled, missing or delivered.
async fn lock_undoable(ctx: &Ctx<'_>, order: Uuid) -> R<Result<(), &'static str>> {
    let o = query_opt_c(ctx, r#"select "delivered_at" is not null, "status" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let Some(o) = o else { return Ok(Err(NOT_PACKED)) };
    let status: String = o.get(1);
    if status == "draft" || status == "cancelled" {
        return Ok(Err(NOT_PACKED));
    }
    if o.get::<_, bool>(0) {
        return Ok(Err(DELIVERED));
    }
    Ok(Ok(()))
}

fn ended(status: &str) -> bool {
    status == "cancelled" || status == "rto"
}

/// `orders.markNotShipped` (`undoPacked`): packed items back to To ship when no label is live.
pub async fn orders_mark_not_shipped(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord4_mark_not_shipped"), &i)?;
    let order = uid_at(&input, "id")?;
    not_imported(ctx, order).await?;
    if let Err(why) = lock_undoable(ctx, order).await? {
        return Err(bad(why));
    }
    let shipments = query_c(ctx, r#"select "id", "status", "label_url" is not null from "shipment" where "shipment"."order_id" = $1"#, &[&order]).await?;
    let live: Vec<(Uuid, bool)> = shipments.iter().filter(|r| !ended(&r.get::<_, String>(1))).map(|r| (r.get(0), r.get(2))).collect();
    if live.iter().any(|l| l.1) {
        return Err(bad(LIVE_SHIPMENT));
    }
    let mut units = unpack(ctx, order, None, None).await?;
    // `alignLinesToParcels`.
    let drifted = query_c(
        ctx,
        r#"select "id", "fulfilled_quantity", coalesce((select sum(l.fulfilled_quantity) from "fulfillment_order_line" l where l.order_line_id = "order_line"."id"), 0)::int from "order_line" where ("order_line"."order_id" = $1 and "order_line"."gift_card" = false) for update"#,
        &[&order],
    )
    .await?;
    for d in &drifted {
        let (id, have, in_parcels): (Uuid, i32, i32) = (d.get(0), d.get(1), d.get(2));
        if have <= in_parcels {
            continue;
        }
        exec_c(ctx, r#"update "order_line" set "fulfilled_quantity" = $1 where "order_line"."id" = $2"#, &[&in_parcels, &id]).await?;
        units += i64::from(have - in_parcels);
    }
    if units == 0 {
        return Err(bad(NOT_PACKED));
    }
    let author = ctx.session.email.clone();
    if !live.is_empty() {
        let ids: Vec<Uuid> = live.iter().map(|l| l.0).collect();
        exec_c(ctx, r#"update "shipment" set "status" = 'cancelled', "updated_at" = $1 where "shipment"."id" = any($2)"#, &[&now(), &ids]).await?;
        release_shared(ctx, &ids, &author).await?;
    }
    // `leaveSharedBoxes`.
    exec_c(ctx, r#"delete from "shipment_shared_order" where "shipment_shared_order"."order_id" = $1"#, &[&order]).await?;
    let body = format!("Marked as unfulfilled: {units} {} back to To ship.", if units == 1 { "item is" } else { "items are" });
    order_note(ctx, order, &body, Some(author.as_str())).await?;
    super::order_recompute::recompute(ctx, order).await?;
    let out = V::obj().set("undone", V::Bool(true)).set("units", V::I(units)).build();
    record_change(ctx, "orders.markNotShipped", &i, &out).await;
    Ok(out)
}

/// `orders.markLineNotShipped` (`undoPackedLine`): one line's packed units back to To ship.
pub async fn orders_mark_line_not_shipped(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord4_mark_line_not_shipped"), &i)?;
    let order = uid_at(&input, "id")?;
    let raw_line = s_at(&input, "lineId").unwrap_or_default();
    let line = Uuid::parse_str(raw_line).map_err(|_| back("input: lineId"))?;
    if raw_line.len() != 36 {
        return Err(back("input: lineId"));
    }
    if raw_line.chars().any(|c| c.is_ascii_uppercase()) {
        return Err(back("upper-case line id (TS compares the string when unpacking)"));
    }
    not_imported(ctx, order).await?;
    if let Err(why) = lock_undoable(ctx, order).await? {
        return Err(bad(why));
    }
    let mut parcels: Vec<Uuid> = vec![];
    for r in query_c(
        ctx,
        r#"select "fulfillment_order_id" from "fulfillment_order_line" where ("fulfillment_order_line"."order_line_id" = $1 and "fulfillment_order_line"."fulfilled_quantity" > 0)"#,
        &[&line],
    )
    .await?
    {
        let p: Uuid = r.get(0);
        if !parcels.contains(&p) {
            parcels.push(p);
        }
    }
    if parcels.is_empty() {
        return Err(bad(NOT_PACKED));
    }
    let live: Vec<(Uuid, bool, Option<Uuid>)> = query_c(
        ctx,
        r#"select "id", "status", "label_url" is not null, "fulfillment_order_id" from "shipment" where ("shipment"."order_id" = $1 and ("shipment"."fulfillment_order_id" is null or "shipment"."fulfillment_order_id" = any($2)))"#,
        &[&order, &parcels],
    )
    .await?
    .iter()
    .filter(|r| !ended(&r.get::<_, String>(1)))
    .map(|r| (r.get(0), r.get(2), r.get(3)))
    .collect();
    if live.iter().any(|l| l.1) {
        return Err(bad(LIVE_SHIPMENT));
    }
    let mut units = 0i64;
    for p in &parcels {
        units += unpack(ctx, order, Some(*p), Some(line)).await?;
    }
    if units == 0 {
        return Err(bad(NOT_PACKED));
    }
    let still: Vec<Uuid> = query_c(
        ctx,
        r#"select "fulfillment_order_id" from "fulfillment_order_line" where ("fulfillment_order_line"."fulfillment_order_id" = any($1) and "fulfillment_order_line"."fulfilled_quantity" > 0)"#,
        &[&parcels],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    let closing: Vec<Uuid> = live.iter().filter(|l| l.2.is_some_and(|p| !still.contains(&p))).map(|l| l.0).collect();
    if !closing.is_empty() {
        exec_c(ctx, r#"update "shipment" set "status" = 'cancelled', "updated_at" = $1 where "shipment"."id" = any($2)"#, &[&now(), &closing]).await?;
    }
    let body = format!("Marked as unfulfilled: {units} {} of one item back to To ship.", if units == 1 { "unit" } else { "units" });
    order_note(ctx, order, &body, Some(ctx.session.email.as_str())).await?;
    super::order_recompute::recompute(ctx, order).await?;
    let out = V::obj().set("undone", V::Bool(true)).set("units", V::I(units)).build();
    record_change(ctx, "orders.markLineNotShipped", &i, &out).await;
    Ok(out)
}

/// `orders.markNotDelivered` (`undoDelivered`): a delivery recorded by mistake; answers `{ undone }`.
pub async fn orders_mark_not_delivered(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord4_mark_not_delivered"), &i)?;
    let order = uid_at(&input, "id")?;
    not_imported(ctx, order).await?;
    let o = query_opt_c(ctx, r#"select "delivered_at" is not null, "status" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let undone = match o {
        Some(o) => {
            let status: String = o.get(1);
            o.get::<_, bool>(0) && status != "draft" && status != "cancelled"
        }
        None => false,
    };
    if undone {
        exec_c(ctx, r#"update "order" set "delivered_at" = null where "order"."id" = $1"#, &[&order]).await?;
        exec_c(
            ctx,
            r#"update "shipment" set "status" = coalesce(nullif("shipment"."tracking"->>'status', ''), 'created'), "delivered_at" = null, "updated_at" = $1 where ("shipment"."order_id" = $2 and "shipment"."status" = 'delivered' and coalesce("shipment"."tracking"->>'status', '') <> 'delivered')"#,
            &[&now(), &order],
        )
        .await?;
        order_note(ctx, order, "Marked as not delivered: the delivery was recorded by mistake.", Some(ctx.session.email.as_str())).await?;
        super::order_recompute::recompute(ctx, order).await?;
    }
    let out = V::obj().set("undone", V::Bool(undone)).build();
    record_change(ctx, "orders.markNotDelivered", &i, &out).await;
    Ok(out)
}
