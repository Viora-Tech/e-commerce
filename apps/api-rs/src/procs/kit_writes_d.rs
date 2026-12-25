//! Writes, group D (stock documents, pure database): transfers save / ship / receive and
//! purchase orders save / markOrdered / receive / close / cancel / reopen / duplicate /
//! setLineWeight. No email and no PDF is ever sent by these procedures (`purchaseOrders.email`
//! and `.pdf` stay in TS). Costing is ported for the plain case only: an order on an inbound
//! shipment, or one whose costing group holds a charge, hands back (TS splits the charges);
//! receiving serial numbers hands back; any variant that is a bundle or a bundle's component
//! hands back (TS routes its stock through the components). Uppercase uuids hand back too: TS
//! compares the raw strings with the stored ids. `InventoryError`s answer 400 with `data.code`,
//! as the routers' `friendly` does. Every success writes the activity row.
use super::kit_writes_a::{back, is_uuid, now, parse_in, s_at};
use super::kit_writes_c::{adjust_stock, inventory_error, level_for};
use super::writes::{record_change, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::{undefined, V};
use crate::{zprog, Ctx};
use serde_json::Value;
use uuid::Uuid;

/// A uuid from the parsed input: TS's shape, lowercase (TS compares raw strings with stored ids).
pub(super) fn uid(s: &str) -> R<Uuid> {
    if !is_uuid(s) {
        return Err(back("input: not a uuid"));
    }
    if s.chars().any(|c| c.is_ascii_uppercase()) {
        return Err(back("input: uppercase uuid (TS compares raw strings)"));
    }
    s.parse().map_err(|_| back("input: uuid"))
}

pub(super) fn uid_at(v: &Value, k: &str) -> R<Uuid> {
    uid(s_at(v, k).ok_or_else(|| back(format!("input: {k}")))?)
}

fn int_at(v: &Value, k: &str) -> R<i64> {
    v.get(k).and_then(Value::as_i64).ok_or_else(|| back(format!("input: {k}")))
}

/// JS `x || null` on an optional string.
fn or_null(v: &Value, k: &str) -> Option<String> {
    s_at(v, k).filter(|s| !s.is_empty()).map(String::from)
}

/// Hands back when a variant is a bundle or some bundle is made from it.
pub(super) async fn no_bundles(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<()> {
    if ids.is_empty() {
        return Ok(());
    }
    let hit = query_opt_c(
        ctx,
        r#"select 1 from "variant_component" where "variant_component"."variant_id" = any($1) or "variant_component"."component_variant_id" = any($1) limit 1"#,
        &[&ids],
    )
    .await?;
    if hit.is_some() {
        return Err(back("a bundle or a bundle's component (TS routes its stock)"));
    }
    Ok(())
}

/// `assertLocations`.
async fn assert_locations(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<()> {
    let mut wanted = ids.to_vec();
    wanted.sort();
    wanted.dedup();
    let n = query_one_c(ctx, r#"select count(*)::int from "location" where "location"."id" = any($1)"#, &[&wanted]).await?;
    if n.get::<_, i32>(0) as usize != wanted.len() {
        return Err(inventory_error("LOCATION_NOT_FOUND", "Location not found"));
    }
    Ok(())
}

/// `assertVariants`.
async fn assert_variants(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<()> {
    let mut wanted = ids.to_vec();
    wanted.sort();
    wanted.dedup();
    if wanted.is_empty() {
        return Ok(());
    }
    let n = query_one_c(ctx, r#"select count(*)::int from "variant" where "variant"."id" = any($1)"#, &[&wanted]).await?;
    if n.get::<_, i32>(0) as usize != wanted.len() {
        return Err(inventory_error("VARIANT_NOT_FOUND", "One of the products was not found"));
    }
    Ok(())
}

/// `adjustIncoming` for a variant with its own stock (bundles hand back before this).
pub(super) async fn adjust_incoming(ctx: &Ctx<'_>, variant: &Uuid, location: &Uuid, delta: i64) -> R<()> {
    if delta == 0 {
        return Ok(());
    }
    let level = level_for(ctx, variant, location).await?;
    let d = i32::try_from(delta).map_err(|_| back("incoming outside int"))?;
    exec_c(ctx, r#"update "inventory_level" set "incoming" = greatest(0, "inventory_level"."incoming" + $1) where "inventory_level"."id" = $2"#, &[&d, &level.id]).await?;
    Ok(())
}

/// `nextDocumentNumber` (the advisory lock queues two creates at once).
async fn next_number(ctx: &Ctx<'_>, kind: &str, table: &str) -> R<i32> {
    let key = format!("{kind}_number:{}", ctx.scope.member.store_id);
    query_one_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))::text", &[&key]).await?;
    let sql = match table {
        // rust-api-ok: one aggregate row (max) of the store's documents
        "transfer" => r#"select (coalesce(max("transfer"."number"), 0) + 1)::int from "transfer""#,
        // rust-api-ok: one aggregate row (max) of the store's documents
        _ => r#"select (coalesce(max("purchase_order"."number"), 0) + 1)::int from "purchase_order""#,
    };
    Ok(query_one_c(ctx, sql, &[]).await?.get(0))
}

/// `fillMissingSaleCost`: orders that sold these variants without a cost take the one now known.
pub(super) async fn fill_missing_sale_cost(ctx: &Ctx<'_>, variants: &[Uuid], po: Option<&Uuid>) -> R<()> {
    let using: Vec<Uuid> = query_c(
        ctx,
        r#"select distinct "variant_id" from "variant_component" where "variant_component"."component_variant_id" = any($1)"#,
        &[&variants],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    let mut ids: Vec<Uuid> = Vec::new();
    for v in variants.iter().chain(using.iter()) {
        if !ids.contains(v) {
            ids.push(*v);
        }
    }
    let unit = |col: &str| {
        format!(
            r#"coalesce(
    (select bv.cost_paise from variant bv where bv.id = {col}),
    (select case when count(*) > 0 and count(cv.cost_paise) = count(*)
       then sum(cv.cost_paise::bigint * bc.quantity)::int end
     from variant_component bc
     left join variant cv on cv.id = bc.component_variant_id
     where bc.variant_id = {col}))"#
        )
    };
    let sql = format!(
        // rust-api-ok: unitCostSql is a fixed fragment; values are bound
        r#"update "order_line" set "cost_at_sale_paise" = {}, "cost_estimated" = true, "cost_purchase_order_id" = $1 where ("order_line"."store_id" = $2 and "order_line"."cost_at_sale_paise" is null and "order_line"."gift_card" = false and "order_line"."variant_id" = any($3) and "order_line"."variant_id" in (select "id" from "variant" where ("variant"."store_id" = $2 and {} is not null)))"#,
        unit(r#""order_line"."variant_id""#),
        unit(r#""variant"."id""#)
    );
    for chunk in ids.chunks(500) {
        let chunk = chunk.to_vec();
        // rust-api-ok: unitCostSql is a fixed fragment; values are bound
        exec_c(ctx, &sql, &[&po, &ctx.scope.member.store_id, &chunk]).await?;
    }
    Ok(())
}

// ---- Transfers ------------------------------------------------------------------------------

struct Transfer {
    id: Uuid,
    number: i32,
    from: Uuid,
    to: Uuid,
    status: String,
}

struct TLine {
    variant: Uuid,
    quantity: i64,
}

async fn load_transfer(ctx: &Ctx<'_>, id: &Uuid) -> R<(Transfer, Vec<TLine>)> {
    let t = query_opt_c(
        ctx,
        r#"select "id", "number", "from_location_id", "to_location_id", "status" from "transfer" where "transfer"."id" = $1 for update"#,
        &[id],
    )
    .await?
    .ok_or_else(|| inventory_error("TRANSFER_NOT_FOUND", "Transfer not found"))?;
    let t = Transfer { id: t.get(0), number: t.get(1), from: t.get(2), to: t.get(3), status: t.get(4) };
    let lines = query_c(ctx, r#"select "variant_id", "quantity" from "transfer_line" where "transfer_line"."transfer_id" = $1 order by "transfer_line"."id" asc"#, &[id])
        .await?
        .iter()
        .map(|r| TLine { variant: r.get(0), quantity: i64::from(r.get::<_, i32>(1)) })
        .collect();
    Ok((t, lines))
}

/// Unique raw strings, like `hasUniqueVariants`; a repeat is Zod's 400 in TS.
fn unique_variants(lines: &[Value]) -> R<Vec<(Uuid, i64)>> {
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for l in lines {
        let raw = s_at(l, "variantId").unwrap_or_default().to_string();
        if seen.contains(&raw) {
            return Err(back("input: a repeated product (Zod's refine, TS answers)"));
        }
        seen.push(raw);
        out.push((uid_at(l, "variantId")?, int_at(l, "quantity")?));
    }
    Ok(out)
}

/// `transfers.save`: a draft, created or rewritten; answers its id.
pub async fn transfers_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_transfers_save"), &i)?;
    if s_at(&input, "fromLocationId") == s_at(&input, "toLocationId") {
        return Err(back("input: same locations (Zod's refine, TS answers)"));
    }
    let lines_in = input.get("lines").and_then(Value::as_array).cloned().unwrap_or_default();
    let lines = unique_variants(&lines_in)?;
    let from = uid_at(&input, "fromLocationId")?;
    let to = uid_at(&input, "toLocationId")?;
    let given = match s_at(&input, "id") {
        Some(_) => Some(uid_at(&input, "id")?),
        None => None,
    };
    assert_locations(ctx, &[from, to]).await?;
    assert_variants(ctx, &lines.iter().map(|l| l.0).collect::<Vec<_>>()).await?;
    let note = or_null(&input, "note");
    let store = ctx.scope.member.store_id;
    let id: Uuid = match given {
        None => {
            let number = next_number(ctx, "transfer", "transfer").await?;
            query_one_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "transfer" ("id", "store_id", "number", "from_location_id", "to_location_id", "status", "note") values ({NEW_ID_SQL}, $1, $2, $3, $4, 'draft', $5) returning "id""#),
                &[&store, &number, &from, &to, &note],
            )
            .await?
            .get(0)
        }
        Some(id) => {
            let (t, _) = load_transfer(ctx, &id).await?;
            if t.status != "draft" {
                return Err(inventory_error("TRANSFER_LOCKED", "Only a draft transfer can be edited"));
            }
            exec_c(ctx, r#"update "transfer" set "from_location_id" = $1, "to_location_id" = $2, "note" = $3 where "transfer"."id" = $4"#, &[&from, &to, &note, &id]).await?;
            exec_c(ctx, r#"delete from "transfer_line" where "transfer_line"."transfer_id" = $1"#, &[&id]).await?;
            id
        }
    };
    for (variant, quantity) in &lines {
        let q = *quantity as i32;
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "transfer_line" ("id", "store_id", "transfer_id", "variant_id", "quantity") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
            &[&store, &id, variant, &q],
        )
        .await?;
    }
    let out = V::S(id.to_string());
    record_change(ctx, "transfers.save", &i, &out).await;
    Ok(out)
}

/// `transfers.ship`: stock leaves the origin and is incoming at the destination.
pub async fn transfers_ship(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_po_id"), &i)?;
    let id = uid_at(&input, "id")?;
    let (t, lines) = load_transfer(ctx, &id).await?;
    if t.status != "draft" {
        return Err(inventory_error("TRANSFER_NOT_DRAFT", "This transfer has already shipped"));
    }
    no_bundles(ctx, &lines.iter().map(|l| l.variant).collect::<Vec<_>>()).await?;
    let note = format!("Transfer #{} out", t.number);
    for l in &lines {
        adjust_stock(ctx, &l.variant, &t.from, -l.quantity, "transfer", Some(&note)).await?;
        adjust_incoming(ctx, &l.variant, &t.to, l.quantity).await?;
    }
    exec_c(ctx, r#"update "transfer" set "status" = 'in_transit', "shipped_at" = $1 where "transfer"."id" = $2"#, &[&now(), &t.id]).await?;
    let out = undefined();
    record_change(ctx, "transfers.ship", &i, &out).await;
    Ok(out)
}

/// `transfers.receive`: what was in transit lands at the destination.
pub async fn transfers_receive(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_po_id"), &i)?;
    let id = uid_at(&input, "id")?;
    let (t, lines) = load_transfer(ctx, &id).await?;
    if t.status != "in_transit" {
        return Err(inventory_error("TRANSFER_NOT_IN_TRANSIT", "Only a shipped transfer can be received"));
    }
    no_bundles(ctx, &lines.iter().map(|l| l.variant).collect::<Vec<_>>()).await?;
    let note = format!("Transfer #{} in", t.number);
    for l in &lines {
        adjust_incoming(ctx, &l.variant, &t.to, -l.quantity).await?;
        adjust_stock(ctx, &l.variant, &t.to, l.quantity, "transfer", Some(&note)).await?;
    }
    exec_c(ctx, r#"update "transfer" set "status" = 'received', "received_at" = $1 where "transfer"."id" = $2"#, &[&now(), &t.id]).await?;
    let out = undefined();
    record_change(ctx, "transfers.receive", &i, &out).await;
    Ok(out)
}

// ---- Purchase orders: costing ---------------------------------------------------------------

/// `divRound`: half away from zero.
fn div_round(num: i128, den: i128) -> i128 {
    if num >= 0 {
        (2 * num + den) / (2 * den)
    } else {
        -((-2 * num + den) / (2 * den))
    }
}

/// `parseFxRate`: millionths of a rupee per unit; None when invalid or zero.
fn parse_fx(text: &str) -> Option<i128> {
    let t = super::mo_values::js_trim(text);
    let (whole, frac) = t.split_once('.').map_or((t, ""), |(a, b)| (a, b));
    let digits = |s: &str| s.chars().all(|c| c.is_ascii_digit());
    if whole.is_empty() || whole.len() > 9 || !digits(whole) || !digits(frac) || frac.len() > 6 || (t.contains('.') && frac.is_empty()) {
        return None;
    }
    let micro = whole.parse::<i128>().ok()? * 1_000_000 + format!("{frac:0<6}").parse::<i128>().ok()?;
    (micro > 0).then_some(micro)
}

fn currency_digits(c: &str) -> u32 {
    if c == "JPY" {
        0
    } else {
        2
    }
}

/// `convertToPaise`.
fn to_paise(amount_minor: i64, currency: &str, fx: &str) -> R<i64> {
    if currency == "INR" {
        return Ok(amount_minor);
    }
    let micro = parse_fx(fx).ok_or_else(|| back("exchange rate TS cannot read"))?;
    let den = 10i128.pow(currency_digits(currency)) * 1_000_000;
    Ok(div_round(i128::from(amount_minor) * micro * 100, den) as i64)
}

pub(super) struct Group {
    pub(super) order_ids: Vec<Uuid>,
}

/// `lockCostingGroup` for one order; an order on an inbound shipment hands back.
async fn lock_group(ctx: &Ctx<'_>, po: &Uuid) -> R<Group> {
    let row = query_opt_c(ctx, r#"select "id", "inbound_shipment_id" from "purchase_order" where "purchase_order"."id" = $1"#, &[po])
        .await?
        .ok_or_else(|| inventory_error("PO_NOT_FOUND", "Purchase order not found"))?;
    if row.get::<_, Option<Uuid>>(1).is_some() {
        return Err(back("purchase order on an inbound shipment (TS splits its charges)"));
    }
    let rows = query_c(ctx, r#"select "id", "status" from "purchase_order" where "purchase_order"."id" = $1 order by "purchase_order"."id" asc for update"#, &[po]).await?;
    Ok(Group { order_ids: rows.iter().filter(|r| r.get::<_, String>(1) != "cancelled").map(|r| r.get(0)).collect() })
}

/// `lockCostingGroup` for receiving: an order on an inbound shipment locks the shipment and its
/// orders (a charge on the shipment hands back, TS splits it). Answers the group and the shipment.
async fn lock_group_receive(ctx: &Ctx<'_>, po: &Uuid) -> R<(Group, Option<Uuid>)> {
    let row = query_opt_c(ctx, r#"select "id", "inbound_shipment_id" from "purchase_order" where "purchase_order"."id" = $1"#, &[po])
        .await?
        .ok_or_else(|| inventory_error("PO_NOT_FOUND", "Purchase order not found"))?;
    let Some(shipment) = row.get::<_, Option<Uuid>>(1) else {
        return Ok((lock_group(ctx, po).await?, None));
    };
    if query_opt_c(ctx, r#"select "id" from "inbound_shipment" where "inbound_shipment"."id" = $1 for update"#, &[&shipment]).await?.is_none() {
        return Err(inventory_error("SHIPMENT_NOT_FOUND", "Inbound shipment not found"));
    }
    if query_opt_c(ctx, r#"select 1 from "purchase_charge" where "purchase_charge"."inbound_shipment_id" = $1 limit 1"#, &[&shipment]).await?.is_some() {
        return Err(back("charges on the shipment (TS splits them)"));
    }
    let rows = query_c(ctx, r#"select "id", "status" from "purchase_order" where "purchase_order"."inbound_shipment_id" = $1 order by "purchase_order"."id" asc for update"#, &[&shipment]).await?;
    let group = Group { order_ids: rows.iter().filter(|r| r.get::<_, String>(1) != "cancelled").map(|r| r.get(0)).collect() };
    Ok((group, Some(shipment)))
}

/// `syncShipmentArrival`: delivered (arrived now unless a date is set) once every live order on
/// the shipment is received or closed; a delivered shipment stays as it is.
pub(super) async fn sync_shipment_arrival(ctx: &Ctx<'_>, shipment: &Uuid) -> R<()> {
    let store = ctx.scope.member.store_id;
    let rows = query_c(
        ctx,
        r#"select "status" from "purchase_order" where ("purchase_order"."store_id" = $1 and "purchase_order"."inbound_shipment_id" = $2 and "purchase_order"."status" <> 'cancelled')"#,
        &[&store, shipment],
    )
    .await?;
    if rows.is_empty() || !rows.iter().all(|r| matches!(r.get::<_, String>(0).as_str(), "received" | "closed")) {
        return Ok(());
    }
    exec_c(
        ctx,
        r#"update "inbound_shipment" set "status" = 'delivered', "arrived_at" = coalesce("inbound_shipment"."arrived_at", $1), "updated_at" = $1 where ("inbound_shipment"."id" = $2 and "inbound_shipment"."store_id" = $3 and "inbound_shipment"."status" <> 'delivered')"#,
        &[&now(), shipment, &store],
    )
    .await?;
    Ok(())
}

/// `recost` with no charges in the group (a charge hands back): each line's landed unit cost is
/// its goods cost per unit. Answers line id → landed unit paise.
pub(super) async fn recost(ctx: &Ctx<'_>, g: &Group) -> R<Vec<(Uuid, i64)>> {
    if g.order_ids.is_empty() {
        return Ok(vec![]);
    }
    if query_opt_c(ctx, r#"select 1 from "purchase_charge" where "purchase_charge"."purchase_order_id" = any($1) limit 1"#, &[&g.order_ids]).await?.is_some() {
        return Err(back("charges on the order (TS splits them)"));
    }
    let rows = query_c(
        ctx,
        r#"select "purchase_order_line"."id", "purchase_order_line"."variant_id", "purchase_order_line"."quantity", "purchase_order_line"."unit_price_minor", "purchase_order_line"."unit_cost_paise", "purchase_order_line"."landed_unit_cost_paise", "purchase_order_line"."costed_units", "purchase_order_line"."booked_cost_paise", "purchase_order"."currency", "purchase_order"."fx_rate"::text, "purchase_order"."id"
           from "purchase_order_line" inner join "purchase_order" on "purchase_order"."id" = "purchase_order_line"."purchase_order_id" inner join "variant" on "variant"."id" = "purchase_order_line"."variant_id"
           where "purchase_order_line"."purchase_order_id" = any($1) order by "purchase_order"."number" asc, "purchase_order_line"."id" asc"#,
        &[&g.order_ids],
    )
    .await?;
    let mut out = Vec::new();
    for r in &rows {
        let id: Uuid = r.get(0);
        let variant: Uuid = r.get(1);
        let quantity = i64::from(r.get::<_, i32>(2));
        let goods = to_paise(quantity * i64::from(r.get::<_, i32>(3)), &r.get::<_, String>(8), &r.get::<_, String>(9))?;
        let unit_was = i64::from(r.get::<_, i32>(4));
        let landed_was: Option<i64> = r.get::<_, Option<i32>>(5).map(i64::from);
        let costed = i64::from(r.get::<_, i32>(6));
        let booked_was: i64 = r.get(7);
        let unit_cost = if quantity > 0 { div_round(i128::from(goods), i128::from(quantity)) as i64 } else { return Err(back("a line of quantity 0")) };
        let landed = unit_cost.max(0);
        let booked = costed * landed;
        let delta = booked - booked_was;
        if delta != 0 && costed > 0 {
            revalue(ctx, &variant, delta, costed).await?;
        }
        if unit_cost != unit_was || Some(landed) != landed_was || booked != booked_was {
            let (u, l) = (i32::try_from(unit_cost).map_err(|_| back("cost outside int"))?, i32::try_from(landed).map_err(|_| back("cost outside int"))?);
            exec_c(
                ctx,
                r#"update "purchase_order_line" set "unit_cost_paise" = $1, "landed_unit_cost_paise" = $2, "booked_cost_paise" = $3 where "purchase_order_line"."id" = $4"#,
                &[&u, &l, &booked, &id],
            )
            .await?;
        }
        out.push((id, landed));
    }
    Ok(out)
}

async fn on_hand_everywhere(ctx: &Ctx<'_>, variant: &Uuid) -> R<i64> {
    Ok(query_one_c(ctx, r#"select coalesce(sum("inventory_level"."on_hand"), 0)::bigint from "inventory_level" where "inventory_level"."variant_id" = $1"#, &[variant]).await?.get(0))
}

/// `revalueVariant` (a null cost stays null, so no sale cost is filled from here).
async fn revalue(ctx: &Ctx<'_>, variant: &Uuid, delta: i64, units: i64) -> R<()> {
    let Some(v) = query_opt_c(ctx, r#"select "cost_paise" from "variant" where "variant"."id" = $1 for update"#, &[variant]).await? else {
        return Ok(());
    };
    let cost: Option<i32> = v.get(0);
    let on_hand = on_hand_everywhere(ctx, variant).await?;
    let Some(c) = cost else { return Ok(()) };
    if delta == 0 || units <= 0 || on_hand <= 0 {
        return Ok(());
    }
    let covered = i128::from(on_hand.min(units));
    let applied = div_round(i128::from(delta) * covered, i128::from(units));
    let next = div_round(i128::from(on_hand) * i128::from(c) + applied, i128::from(on_hand)).max(0);
    let next = i32::try_from(next).map_err(|_| back("cost outside int"))?;
    if next != c {
        exec_c(ctx, r#"update "variant" set "cost_paise" = $1 where "variant"."id" = $2"#, &[&next, variant]).await?;
    }
    Ok(())
}

// ---- Purchase orders: writes ----------------------------------------------------------------

struct Po {
    id: Uuid,
    number: i32,
    location: Uuid,
    status: String,
    currency: String,
    ordered: bool,
}

#[derive(Clone)]
struct PLine {
    id: Uuid,
    variant: Uuid,
    quantity: i64,
    received: i64,
    rejected: i64,
    unit_price: i64,
    unit_cost: i64,
    hsn: Option<String>,
    kind: String,
    costed: i64,
    booked: i64,
}

impl PLine {
    fn remaining(&self) -> i64 {
        (self.quantity - self.received - self.rejected).max(0)
    }
}

/// `loadPurchaseOrder`: the order locked, its lines by id.
async fn load_po(ctx: &Ctx<'_>, id: &Uuid) -> R<(Po, Vec<PLine>)> {
    let p = query_opt_c(
        ctx,
        r#"select "id", "number", "location_id", "status", "currency", "ordered_at" is not null from "purchase_order" where "purchase_order"."id" = $1 for update"#,
        &[id],
    )
    .await?
    .ok_or_else(|| inventory_error("PO_NOT_FOUND", "Purchase order not found"))?;
    let po = Po { id: p.get(0), number: p.get(1), location: p.get(2), status: p.get(3), currency: p.get(4), ordered: p.get(5) };
    let lines = query_c(
        ctx,
        r#"select "id", "variant_id", "quantity", "received", "rejected", "unit_price_minor", "unit_cost_paise", "hsn_code", "kind", "costed_units", "booked_cost_paise" from "purchase_order_line" where "purchase_order_line"."purchase_order_id" = $1 order by "purchase_order_line"."id" asc"#,
        &[id],
    )
    .await?
    .iter()
    .map(|r| PLine {
        id: r.get(0),
        variant: r.get(1),
        quantity: i64::from(r.get::<_, i32>(2)),
        received: i64::from(r.get::<_, i32>(3)),
        rejected: i64::from(r.get::<_, i32>(4)),
        unit_price: i64::from(r.get::<_, i32>(5)),
        unit_cost: i64::from(r.get::<_, i32>(6)),
        hsn: r.get(7),
        kind: r.get(8),
        costed: i64::from(r.get::<_, i32>(9)),
        booked: r.get(10),
    })
    .collect();
    Ok((po, lines))
}

/// `purchaseOrderStatus`.
fn po_status(lines: &[PLine], current: &str) -> String {
    if matches!(current, "draft" | "closed" | "cancelled") {
        return current.to_string();
    }
    let arrived: i64 = lines.iter().map(|l| (l.received + l.rejected).min(l.quantity)).sum();
    let ordered: i64 = lines.iter().map(|l| l.quantity).sum();
    if ordered > 0 && arrived >= ordered {
        "received".into()
    } else if arrived > 0 {
        "partially_received".into()
    } else {
        "ordered".into()
    }
}

/// A line as the save gives it, after `settleLines`.
struct LineIn {
    variant: Uuid,
    variant_raw: String,
    quantity: i64,
    unit_price: i64,
    hsn: Option<String>,
    kind: String,
}

fn signature(lines: impl Iterator<Item = (String, i64, i64, String)>) -> String {
    let mut v: Vec<String> = lines.map(|(id, q, p, k)| format!("{id}:{q}:{p}:{k}")).collect();
    v.sort();
    v.join("|")
}

struct PoInput {
    id: Option<Uuid>,
    supplier_id: Option<Uuid>,
    supplier_name: String,
    supplier_email: Option<String>,
    supplier_phone: Option<String>,
    name: Option<String>,
    note: Option<String>,
    location: Uuid,
    currency: String,
    fx: String,
    lines: Vec<(Uuid, String, i64, i64, Option<String>, Option<String>)>,
    mark_ordered: bool,
}

fn settle(lines: &[(Uuid, String, i64, i64, Option<String>, Option<String>)], current: &[PLine]) -> Vec<LineIn> {
    lines
        .iter()
        .map(|(v, raw, q, p, hsn, kind)| {
            let kind = kind
                .clone()
                .or_else(|| current.iter().find(|c| c.variant.to_string() == *raw).map(|c| c.kind.clone()))
                .unwrap_or_else(|| "normal".into());
            let unit_price = if kind == "sample" { 0 } else { *p };
            LineIn { variant: *v, variant_raw: raw.clone(), quantity: *q, unit_price, hsn: hsn.clone().filter(|h| !h.is_empty()), kind }
        })
        .collect()
}

async fn insert_line(ctx: &Ctx<'_>, po: &Uuid, l: &LineIn) -> R<()> {
    let (q, p) = (l.quantity as i32, i32::try_from(l.unit_price).map_err(|_| back("price outside int"))?);
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "purchase_order_line" ("id", "store_id", "purchase_order_id", "variant_id", "quantity", "unit_price_minor", "hsn_code", "kind") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7)"#),
        &[&ctx.scope.member.store_id, po, &l.variant, &q, &p, &l.hsn, &l.kind],
    )
    .await?;
    Ok(())
}

/// The order's own fields (`writeOrder`'s `fields`), as an update.
async fn update_fields(ctx: &Ctx<'_>, po: &Uuid, g: &PoInput, with_draft: bool) -> R<()> {
    let fx = if g.currency == "INR" { "1".to_string() } else { g.fx.clone() };
    let null_ts: Option<chrono::DateTime<chrono::Utc>> = None;
    if with_draft {
        exec_c(
            ctx,
            r#"update "purchase_order" set "supplier_id" = $1, "supplier_name" = $2, "supplier_email" = $3, "supplier_phone" = $4, "expected_at" = $5, "fx_rate" = $6::text::numeric, "name" = $7, "note" = $8, "updated_at" = $9, "currency" = $10, "location_id" = $11 where "purchase_order"."id" = $12"#,
            &[&g.supplier_id, &g.supplier_name, &g.supplier_email, &g.supplier_phone, &null_ts, &fx, &g.name, &g.note, &now(), &g.currency, &g.location, po],
        )
        .await?;
    } else {
        exec_c(
            ctx,
            r#"update "purchase_order" set "supplier_id" = $1, "supplier_name" = $2, "supplier_email" = $3, "supplier_phone" = $4, "expected_at" = $5, "fx_rate" = $6::text::numeric, "name" = $7, "note" = $8, "updated_at" = $9 where "purchase_order"."id" = $10"#,
            &[&g.supplier_id, &g.supplier_name, &g.supplier_email, &g.supplier_phone, &null_ts, &fx, &g.name, &g.note, &now(), po],
        )
        .await?;
    }
    Ok(())
}

/// `replaceDraftLines`: a line keeps its id while its product stays.
async fn replace_draft_lines(ctx: &Ctx<'_>, po: &Uuid, current: &[PLine], next: &[LineIn]) -> R<()> {
    let gone: Vec<Uuid> = current.iter().filter(|c| !next.iter().any(|l| l.variant_raw == c.variant.to_string())).map(|c| c.id).collect();
    if !gone.is_empty() {
        exec_c(ctx, r#"delete from "purchase_order_line" where "purchase_order_line"."id" = any($1)"#, &[&gone]).await?;
    }
    for l in next.iter().filter(|l| !current.iter().any(|c| c.variant.to_string() == l.variant_raw)) {
        insert_line(ctx, po, l).await?;
    }
    for l in next {
        let Some(was) = current.iter().rev().find(|c| c.variant.to_string() == l.variant_raw) else { continue };
        let (q, p) = (l.quantity as i32, l.unit_price as i32);
        exec_c(
            ctx,
            r#"update "purchase_order_line" set "quantity" = $1, "unit_price_minor" = $2, "hsn_code" = $3, "kind" = $4 where "purchase_order_line"."id" = $5"#,
            &[&q, &p, &l.hsn, &l.kind, &was.id],
        )
        .await?;
    }
    Ok(())
}

/// `updateSentLines`: incoming stock follows every edit of a sent order.
async fn update_sent_lines(ctx: &Ctx<'_>, po: &Po, current: &[PLine], next: &[LineIn]) -> R<()> {
    for line in current {
        if next.iter().any(|l| l.variant_raw == line.variant.to_string()) {
            continue;
        }
        if line.received + line.rejected > 0 {
            return Err(inventory_error("PO_LINE_ARRIVED", "A product that has already arrived cannot be removed from the order"));
        }
        adjust_incoming(ctx, &line.variant, &po.location, -line.remaining()).await?;
        exec_c(ctx, r#"delete from "purchase_order_line" where "purchase_order_line"."id" = $1"#, &[&line.id]).await?;
    }
    for l in next {
        let Some(was) = current.iter().rev().find(|c| c.variant.to_string() == l.variant_raw) else {
            insert_line(ctx, &po.id, l).await?;
            adjust_incoming(ctx, &l.variant, &po.location, l.quantity).await?;
            continue;
        };
        let arrived = was.received + was.rejected;
        if l.quantity < arrived {
            return Err(inventory_error("PO_BELOW_RECEIVED", format!("{arrived} already arrived for one product; its quantity cannot go below that")));
        }
        let delta = PLine { quantity: l.quantity, ..was.clone() }.remaining() - was.remaining();
        if delta != 0 {
            adjust_incoming(ctx, &l.variant, &po.location, delta).await?;
        }
        if l.quantity == was.quantity && l.unit_price == was.unit_price && l.hsn == was.hsn && l.kind == was.kind {
            continue;
        }
        let (q, p) = (l.quantity as i32, l.unit_price as i32);
        exec_c(
            ctx,
            r#"update "purchase_order_line" set "quantity" = $1, "unit_price_minor" = $2, "hsn_code" = $3, "kind" = $4 where "purchase_order_line"."id" = $5"#,
            &[&q, &p, &l.hsn, &l.kind, &was.id],
        )
        .await?;
    }
    Ok(())
}

/// `writeOrder`.
async fn write_order(ctx: &Ctx<'_>, g: &PoInput) -> R<Uuid> {
    let Some(id) = g.id else {
        let lines = settle(&g.lines, &[]);
        let number = next_number(ctx, "purchase_order", "purchase_order").await?;
        let fx = if g.currency == "INR" { "1".to_string() } else { g.fx.clone() };
        let null_ts: Option<chrono::DateTime<chrono::Utc>> = None;
        let id: Uuid = query_one_c(
            ctx,
            &format!(
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                r#"insert into "purchase_order" ("id", "store_id", "number", "location_id", "status", "currency", "supplier_id", "supplier_name", "supplier_email", "supplier_phone", "expected_at", "fx_rate", "name", "note", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, 'draft', $4, $5, $6, $7, $8, $9, $10::text::numeric, $11, $12, $13) returning "id""#
            ),
            &[&ctx.scope.member.store_id, &number, &g.location, &g.currency, &g.supplier_id, &g.supplier_name, &g.supplier_email, &g.supplier_phone, &null_ts, &fx, &g.name, &g.note, &now()],
        )
        .await?
        .get(0);
        for l in &lines {
            insert_line(ctx, &id, l).await?;
        }
        return Ok(id);
    };
    let (po, current) = load_po(ctx, &id).await?;
    let next = settle(&g.lines, &current);
    if po.status == "cancelled" {
        return Err(inventory_error("PO_LOCKED", "This purchase order is cancelled"));
    }
    if po.status != "draft" {
        if g.location != po.location || g.currency != po.currency {
            return Err(inventory_error("PO_LINES_LOCKED", "The currency and destination cannot change after the order is sent"));
        }
        if po.status == "received" || po.status == "closed" {
            let qn = signature(next.iter().map(|l| (l.variant_raw.clone(), l.quantity, 0, l.kind.clone())));
            let qc = signature(current.iter().map(|l| (l.variant.to_string(), l.quantity, 0, l.kind.clone())));
            if qn != qc {
                return Err(inventory_error("PO_LINES_LOCKED", "Products and quantities cannot change once the order is received or closed; only prices can be corrected"));
            }
            update_fields(ctx, &po.id, g, false).await?;
            update_sent_lines(ctx, &po, &current, &next).await?;
            return Ok(po.id);
        }
        update_fields(ctx, &po.id, g, false).await?;
        update_sent_lines(ctx, &po, &current, &next).await?;
        let (_, after) = load_po(ctx, &po.id).await?;
        let status = po_status(&after, &po.status);
        exec_c(ctx, r#"update "purchase_order" set "status" = $1 where "purchase_order"."id" = $2"#, &[&status, &po.id]).await?;
        return Ok(po.id);
    }
    update_fields(ctx, &po.id, g, true).await?;
    replace_draft_lines(ctx, &po.id, &current, &next).await?;
    Ok(po.id)
}

/// `markOrdered`.
async fn mark_ordered(ctx: &Ctx<'_>, id: &Uuid) -> R<()> {
    let (po, lines) = load_po(ctx, id).await?;
    if po.status != "draft" {
        return Err(inventory_error("PO_NOT_DRAFT", "Only a draft can be marked as ordered"));
    }
    if lines.is_empty() {
        return Err(inventory_error("PO_EMPTY", "Add at least one product first"));
    }
    no_bundles(ctx, &lines.iter().map(|l| l.variant).collect::<Vec<_>>()).await?;
    for l in &lines {
        adjust_incoming(ctx, &l.variant, &po.location, l.quantity).await?;
    }
    let t = now();
    exec_c(ctx, r#"update "purchase_order" set "status" = 'ordered', "ordered_at" = $1, "updated_at" = $2 where "purchase_order"."id" = $3"#, &[&t, &t, &po.id]).await?;
    Ok(())
}

/// `savePurchaseOrder`.
async fn save_po(ctx: &Ctx<'_>, g: &PoInput) -> R<Uuid> {
    if let Some(id) = &g.id {
        lock_group(ctx, id).await?;
    }
    assert_locations(ctx, &[g.location]).await?;
    let variants: Vec<Uuid> = g.lines.iter().map(|l| l.0).collect();
    assert_variants(ctx, &variants).await?;
    no_bundles(ctx, &variants).await?;
    if let Some(s) = &g.supplier_id {
        if query_opt_c(ctx, r#"select "id" from "supplier" where "supplier"."id" = $1"#, &[s]).await?.is_none() {
            return Err(inventory_error("SUPPLIER_NOT_FOUND", "Supplier not found"));
        }
    }
    let id = write_order(ctx, g).await?;
    if g.mark_ordered {
        mark_ordered(ctx, &id).await?;
    }
    let group = lock_group(ctx, &id).await?;
    recost(ctx, &group).await?;
    Ok(id)
}

/// `purchaseOrders.save`: answers the order's id.
pub async fn po_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_po_save"), &i)?;
    if input.get("expectedAt").is_some_and(|v| !v.is_null()) {
        return Err(back("expectedAt: a date (z.coerce.date)"));
    }
    let fx = s_at(&input, "fxRate").unwrap_or("1").to_string();
    if parse_fx(&fx).is_none() {
        return Err(back("input: exchange rate refused (Zod's refine, TS answers)"));
    }
    let raw_lines = input.get("lines").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut seen: Vec<String> = Vec::new();
    let mut lines = Vec::new();
    for l in &raw_lines {
        let raw = s_at(l, "variantId").unwrap_or_default().to_string();
        if seen.contains(&raw) {
            return Err(back("input: a repeated product (Zod's refine, TS answers)"));
        }
        seen.push(raw.clone());
        lines.push((uid(&raw)?, raw, int_at(l, "quantity")?, int_at(l, "unitPriceMinor")?, s_at(l, "hsnCode").map(String::from), s_at(l, "kind").map(String::from)));
    }
    let g = PoInput {
        id: match s_at(&input, "id") {
            Some(_) => Some(uid_at(&input, "id")?),
            None => None,
        },
        supplier_id: match input.get("supplierId") {
            Some(Value::String(_)) => Some(uid_at(&input, "supplierId")?),
            _ => None,
        },
        supplier_name: s_at(&input, "supplierName").unwrap_or_default().to_string(),
        supplier_email: or_null(&input, "supplierEmail"),
        supplier_phone: or_null(&input, "supplierPhone"),
        name: or_null(&input, "name"),
        note: or_null(&input, "note"),
        location: uid_at(&input, "locationId")?,
        currency: s_at(&input, "currency").unwrap_or("INR").to_string(),
        fx,
        lines,
        mark_ordered: input.get("markOrdered").and_then(Value::as_bool).unwrap_or(false),
    };
    let id = save_po(ctx, &g).await?;
    let out = V::S(id.to_string());
    record_change(ctx, "purchaseOrders.save", &i, &out).await;
    Ok(out)
}

fn id_input(i: &In) -> R<Uuid> {
    let input = parse_in(zprog!("in_po_id"), i)?;
    uid_at(&input, "id")
}

/// `purchaseOrders.markOrdered`.
pub async fn po_mark_ordered(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_input(&i)?;
    mark_ordered(ctx, &id).await?;
    let out = undefined();
    record_change(ctx, "purchaseOrders.markOrdered", &i, &out).await;
    Ok(out)
}

/// `purchaseOrders.close`: whatever is still incoming is dropped.
pub async fn po_close(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_input(&i)?;
    let (po, lines) = load_po(ctx, &id).await?;
    if matches!(po.status.as_str(), "draft" | "closed" | "cancelled") {
        return Err(inventory_error("PO_NOT_OPEN", "Only an ordered purchase order can be closed"));
    }
    no_bundles(ctx, &lines.iter().map(|l| l.variant).collect::<Vec<_>>()).await?;
    for l in &lines {
        adjust_incoming(ctx, &l.variant, &po.location, -l.remaining()).await?;
    }
    exec_c(ctx, r#"update "purchase_order" set "status" = 'closed', "updated_at" = $1 where "purchase_order"."id" = $2"#, &[&now(), &po.id]).await?;
    let out = undefined();
    record_change(ctx, "purchaseOrders.close", &i, &out).await;
    Ok(out)
}

/// `purchaseOrders.cancel`: before anything arrives.
pub async fn po_cancel(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_input(&i)?;
    lock_group(ctx, &id).await?;
    let (po, lines) = load_po(ctx, &id).await?;
    let arrived = lines.iter().any(|l| l.received + l.rejected > 0);
    if (po.status != "draft" && po.status != "ordered") || arrived {
        return Err(inventory_error("PO_NOT_CANCELLABLE", "Only a draft or an order with nothing received can be cancelled; close it instead"));
    }
    if po.status == "ordered" {
        no_bundles(ctx, &lines.iter().map(|l| l.variant).collect::<Vec<_>>()).await?;
        for l in &lines {
            adjust_incoming(ctx, &l.variant, &po.location, -l.remaining()).await?;
        }
    }
    exec_c(ctx, r#"update "purchase_order" set "status" = 'cancelled', "updated_at" = $1 where "purchase_order"."id" = $2"#, &[&now(), &po.id]).await?;
    let group = lock_group(ctx, &id).await?;
    recost(ctx, &group).await?;
    let out = undefined();
    record_change(ctx, "purchaseOrders.cancel", &i, &out).await;
    Ok(out)
}

/// `purchaseOrders.reopen`: undo a close or a cancel.
pub async fn po_reopen(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_input(&i)?;
    lock_group(ctx, &id).await?;
    let (po, lines) = load_po(ctx, &id).await?;
    let status = if po.status == "closed" {
        if lines.iter().all(|l| l.remaining() == 0) {
            return Err(inventory_error("PO_NOTHING_OUTSTANDING", "Everything on this order has arrived"));
        }
        po_status(&lines, "ordered")
    } else if po.status == "cancelled" {
        if po.ordered { "ordered".to_string() } else { "draft".to_string() }
    } else {
        return Err(inventory_error("PO_NOT_REOPENABLE", "Only a closed or cancelled order can be reopened"));
    };
    if status != "draft" {
        no_bundles(ctx, &lines.iter().map(|l| l.variant).collect::<Vec<_>>()).await?;
        for l in &lines {
            adjust_incoming(ctx, &l.variant, &po.location, l.remaining()).await?;
        }
    }
    exec_c(ctx, r#"update "purchase_order" set "status" = $1, "updated_at" = $2 where "purchase_order"."id" = $3"#, &[&status, &now(), &po.id]).await?;
    let group = lock_group(ctx, &id).await?;
    recost(ctx, &group).await?;
    let out = undefined();
    record_change(ctx, "purchaseOrders.reopen", &i, &out).await;
    Ok(out)
}

/// `purchaseOrders.duplicate`: a new draft with the same supplier and products; answers its id.
pub async fn po_duplicate(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_input(&i)?;
    let (_, lines) = load_po(ctx, &id).await?;
    let p = query_one_c(
        ctx,
        r#"select "supplier_id", "supplier_name", "name", "supplier_email", "supplier_phone", "location_id", "currency", "fx_rate"::text, "note" from "purchase_order" where "purchase_order"."id" = $1"#,
        &[&id],
    )
    .await?;
    let ids: Vec<Uuid> = lines.iter().map(|l| l.variant).collect();
    let live: Vec<Uuid> = if ids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "id" from "variant" where "variant"."id" = any($1)"#, &[&ids]).await?.iter().map(|r| r.get(0)).collect()
    };
    let opt = |v: Option<String>| v.filter(|s| !s.is_empty());
    let g = PoInput {
        id: None,
        supplier_id: p.get(0),
        supplier_name: p.get(1),
        name: opt(p.get(2)),
        supplier_email: opt(p.get(3)),
        supplier_phone: opt(p.get(4)),
        location: p.get(5),
        currency: p.get(6),
        fx: p.get(7),
        note: opt(p.get(8)),
        lines: lines
            .iter()
            .filter(|l| live.contains(&l.variant))
            .map(|l| (l.variant, l.variant.to_string(), l.quantity, l.unit_price, l.hsn.clone(), Some(l.kind.clone())))
            .collect(),
        mark_ordered: false,
    };
    if g.currency != "INR" && parse_fx(&g.fx).is_none() {
        return Err(back("stored exchange rate TS cannot read"));
    }
    let new_id = save_po(ctx, &g).await?;
    let out = V::S(new_id.to_string());
    record_change(ctx, "purchaseOrders.duplicate", &i, &out).await;
    Ok(out)
}

/// `purchaseOrders.setLineWeight`: the product's weight, then the order is recosted.
pub async fn po_set_line_weight(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_po_line_weight"), &i)?;
    let id = uid_at(&input, "id")?;
    let variant = uid_at(&input, "variantId")?;
    let weight: Option<i32> = match input.get("weightGrams") {
        Some(Value::Null) | None => None,
        Some(v) => Some(v.as_i64().and_then(|n| i32::try_from(n).ok()).ok_or_else(|| back("input: weightGrams"))?),
    };
    let group = lock_group(ctx, &id).await?;
    let on = query_opt_c(
        ctx,
        r#"select "id" from "purchase_order_line" where ("purchase_order_line"."purchase_order_id" = $1 and "purchase_order_line"."variant_id" = $2) limit 1"#,
        &[&id, &variant],
    )
    .await?;
    if on.is_none() {
        return Err(inventory_error("PO_LINE_NOT_FOUND", "This product is not on the purchase order"));
    }
    exec_c(ctx, r#"update "variant" set "weight_grams" = $1 where ("variant"."id" = $2 and "variant"."store_id" = $3)"#, &[&weight, &variant, &ctx.scope.member.store_id]).await?;
    recost(ctx, &group).await?;
    let out = undefined();
    record_change(ctx, "purchaseOrders.setLineWeight", &i, &out).await;
    Ok(out)
}

/// `freeToSell`: what the location can sell of a tracked variant (None when untracked).
async fn free_to_sell(ctx: &Ctx<'_>, variant: &Uuid, location: &Uuid) -> R<Option<i64>> {
    let row = query_opt_c(
        ctx,
        r#"select "variant"."track_inventory", "inventory_level"."on_hand", "inventory_level"."reserved" from "variant" left join "inventory_level" on ("inventory_level"."variant_id" = "variant"."id" and "inventory_level"."location_id" = $2) where "variant"."id" = $1"#,
        &[variant, location],
    )
    .await?;
    let Some(r) = row else { return Ok(None) };
    if !r.get::<_, bool>(0) {
        return Ok(None);
    }
    let on_hand = i64::from(r.get::<_, Option<i32>>(1).unwrap_or(0));
    let reserved = i64::from(r.get::<_, Option<i32>>(2).unwrap_or(0));
    Ok(Some((on_hand - reserved).max(0)))
}

/// `bookCost`: the weighted average cost after a receipt.
async fn book_cost(ctx: &Ctx<'_>, variant: &Uuid, accepted: i64, landed: i64) -> R<(Option<i64>, Option<i64>)> {
    let before: Option<i64> = query_opt_c(ctx, r#"select "cost_paise" from "variant" where "variant"."id" = $1 for update"#, &[variant])
        .await?
        .and_then(|r| r.get::<_, Option<i32>>(0))
        .map(i64::from);
    let on_hand = on_hand_everywhere(ctx, variant).await?;
    let after = if accepted <= 0 {
        before.unwrap_or(landed)
    } else if on_hand <= 0 || before.is_none() {
        landed
    } else {
        let value = i128::from(on_hand) * i128::from(before.unwrap_or(0)) + i128::from(accepted) * i128::from(landed);
        div_round(value, i128::from(on_hand + accepted)) as i64
    };
    if Some(after) != before {
        let a = i32::try_from(after).map_err(|_| back("cost outside int"))?;
        exec_c(ctx, r#"update "variant" set "cost_paise" = $1 where "variant"."id" = $2"#, &[&a, variant]).await?;
    }
    Ok((before, Some(after)))
}

fn opt_i(v: Option<i64>) -> V {
    v.map_or(V::Null, V::I)
}

/// `purchaseOrders.receive`: goods in, without serial numbers (those hand back).
pub async fn po_receive(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_po_receive"), &i)?;
    let id = uid_at(&input, "id")?;
    let receipts = input.get("receipts").and_then(Value::as_array).cloned().unwrap_or_default();
    if receipts.iter().any(|r| r.get("serials").is_some()) {
        return Err(back("serial numbers on the receipt (TS records them)"));
    }
    let mut wanted = Vec::new();
    for r in &receipts {
        wanted.push((uid_at(r, "lineId")?, int_at(r, "accepted")?, r.get("rejected").and_then(Value::as_i64).unwrap_or(0)));
    }
    let (out, _, _) = receive_core(ctx, &id, &wanted, or_null(&input, "note")).await?;
    record_change(ctx, "purchaseOrders.receive", &i, &out).await;
    Ok(out)
}

/// `receivePurchaseOrder` without serials: (line, accepted, rejected) receipts; answers the result.
pub(super) async fn receive_core(ctx: &Ctx<'_>, id: &Uuid, wanted: &[(Uuid, i64, i64)], note_in: Option<String>) -> R<(V, i64, i64)> {
    let id = *id;
    let (group, shipment) = lock_group_receive(ctx, &id).await?;
    let (po, lines) = load_po(ctx, &id).await?;
    if po.status != "ordered" && po.status != "partially_received" {
        return Err(inventory_error("PO_NOT_RECEIVABLE", "Nothing is outstanding on this order"));
    }
    no_bundles(ctx, &lines.iter().map(|l| l.variant).collect::<Vec<_>>()).await?;
    let landed = recost(ctx, &group).await?;
    let mut by_id = lines.clone();
    let note = format!("Purchase order #{}", po.number);
    let mut done: Vec<V> = Vec::new();
    let mut rows: Vec<(Uuid, i64, i64, i64, Option<i64>, Option<i64>)> = Vec::new();
    let (mut units, mut rejected_total, mut promised) = (0i64, 0i64, 0i64);
    for (line_id, acc_in, rej_in) in wanted {
        let Some(idx) = by_id.iter().position(|l| l.id == *line_id) else { continue };
        let line = by_id[idx].clone();
        let accepted = (*acc_in).min(line.remaining()).max(0);
        let rejected = (*rej_in).min(PLine { received: line.received + accepted, ..line.clone() }.remaining()).max(0);
        if accepted + rejected == 0 {
            continue;
        }
        let unit = landed.iter().find(|(l, _)| *l == line.id).map_or(line.unit_cost, |(_, u)| *u);
        let mut cost = (None, None);
        adjust_incoming(ctx, &line.variant, &po.location, -(accepted + rejected)).await?;
        if accepted > 0 {
            cost = book_cost(ctx, &line.variant, accepted, unit).await?;
            if cost.0.is_none() && cost.1.is_some() {
                fill_missing_sale_cost(ctx, &[line.variant], Some(&po.id)).await?;
            }
            let free_before = free_to_sell(ctx, &line.variant, &po.location).await?;
            adjust_stock(ctx, &line.variant, &po.location, accepted, "received", Some(&note)).await?;
            let free_after = free_to_sell(ctx, &line.variant, &po.location).await?;
            if let (Some(b), Some(a)) = (free_before, free_after) {
                promised += (accepted - (a - b)).max(0);
            }
        }
        let next = PLine {
            received: line.received + accepted,
            rejected: line.rejected + rejected,
            costed: line.costed + accepted,
            booked: line.booked + accepted * unit,
            ..line.clone()
        };
        let (r1, r2, r3) = (next.received as i32, next.rejected as i32, next.costed as i32);
        exec_c(
            ctx,
            r#"update "purchase_order_line" set "received" = $1, "rejected" = $2, "costed_units" = $3, "booked_cost_paise" = $4 where "purchase_order_line"."id" = $5"#,
            &[&r1, &r2, &r3, &next.booked, &line.id],
        )
        .await?;
        by_id[idx] = next;
        units += accepted;
        rejected_total += rejected;
        rows.push((line.id, accepted, rejected, unit, cost.0, cost.1));
        done.push(
            V::obj()
                .set("lineId", line.id.to_string())
                .set("variantId", line.variant.to_string())
                .set("accepted", accepted)
                .set("rejected", rejected)
                .set("landedUnitPaise", unit)
                .set("costBeforePaise", opt_i(cost.0))
                .set("costAfterPaise", opt_i(cost.1))
                .build(),
        );
    }
    let serials = V::obj().set("added", 0i64).set("refused", V::A(vec![])).build();
    if done.is_empty() {
        let out = V::obj()
            .set("units", 0i64)
            .set("rejected", 0i64)
            .set("promised", 0i64)
            .set("receiptId", V::Null)
            .set("lines", V::A(vec![]))
            .set("serials", serials)
            .build();
        return Ok((out, 0, 0));
    }
    let store = ctx.scope.member.store_id;
    let receipt: Uuid = query_one_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "purchase_order_receipt" ("id", "store_id", "purchase_order_id", "location_id", "received_by", "note") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5) returning "id""#),
        &[&store, &po.id, &po.location, &ctx.scope.member.user_id, &note_in],
    )
    .await?
    .get(0);
    for (line, accepted, rejected, unit, before, after) in &rows {
        let (a, r) = (*accepted as i32, *rejected as i32);
        let u = i32::try_from(*unit).map_err(|_| back("cost outside int"))?;
        let (b, af) = (before.map(|x| x as i32), after.map(|x| x as i32));
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "purchase_order_receipt_line" ("id", "store_id", "receipt_id", "purchase_order_line_id", "accepted", "rejected", "landed_unit_cost_paise", "cost_before_paise", "cost_after_paise") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8)"#),
            &[&store, &receipt, line, &a, &r, &u, &b, &af],
        )
        .await?;
    }
    let status = po_status(&by_id, &po.status);
    exec_c(ctx, r#"update "purchase_order" set "status" = $1, "updated_at" = $2 where "purchase_order"."id" = $3"#, &[&status, &now(), &po.id]).await?;
    // The last order on a shipment to come in marks the shipment delivered (#1062).
    if let Some(s) = &shipment {
        sync_shipment_arrival(ctx, s).await?;
    }
    let out = V::obj()
        .set("units", units)
        .set("rejected", rejected_total)
        .set("promised", promised)
        .set("receiptId", receipt.to_string())
        .set("lines", V::A(done))
        .set("serials", serials)
        .build();
    Ok((out, units, promised))
}

// ---- Suppliers and inbound shipments ----------------------------------------------------------

/// `suppliers.save`: create or edit; one record per name. Answers the id.
pub async fn suppliers_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_suppliers_save"), &i)?;
    let id = match s_at(&input, "id") {
        Some(_) => Some(uid_at(&input, "id")?),
        None => None,
    };
    let name = s_at(&input, "name").unwrap_or_default().to_string();
    if !name.is_ascii() {
        return Err(back("non-ASCII supplier name (JS and Postgres case rules)"));
    }
    let key = super::mo_values::js_trim(&name).to_lowercase();
    let clash = match &id {
        Some(id) => query_opt_c(ctx, r#"select "id" from "supplier" where (lower(trim("supplier"."name")) = $1 and "supplier"."id" <> $2) limit 1"#, &[&key, id]).await?,
        None => query_opt_c(ctx, r#"select "id" from "supplier" where lower(trim("supplier"."name")) = $1 limit 1"#, &[&key]).await?,
    };
    if clash.is_some() {
        return Err(inventory_error("SUPPLIER_EXISTS", format!("A supplier named {} already exists; edit that one instead", super::mo_values::js_trim(&name))));
    }
    let contacts: Option<Value> = input.get("contacts").and_then(Value::as_array).map(|a| {
        Value::Array(
            a.iter()
                .map(|c| {
                    let mut o = serde_json::Map::new();
                    o.insert("kind".into(), c.get("kind").cloned().unwrap_or(Value::Null));
                    o.insert("value".into(), c.get("value").cloned().unwrap_or(Value::Null));
                    if let Some(l) = s_at(c, "label").filter(|l| !l.is_empty()) {
                        o.insert("label".into(), Value::String(l.into()));
                    }
                    Value::Object(o)
                })
                .collect(),
        )
    });
    let has_contacts = contacts.is_some();
    let vals: (String, Option<String>, String, String, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>) = (
        name,
        or_null(&input, "gstin"),
        s_at(&input, "country").unwrap_or("IN").to_string(),
        s_at(&input, "currency").unwrap_or("INR").to_string(),
        or_null(&input, "email"),
        or_null(&input, "phone"),
        or_null(&input, "address"),
        or_null(&input, "paymentTerms"),
        or_null(&input, "notes"),
    );
    let t = now();
    let out_id: Uuid = match id {
        None => query_one_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "supplier" ("id", "store_id", "name", "gstin", "country", "currency", "email", "phone", "address", "contacts", "payment_terms", "notes", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, coalesce($9, '[]'::jsonb), $10, $11, $12) returning "id""#),
            &[&ctx.scope.member.store_id, &vals.0, &vals.1, &vals.2, &vals.3, &vals.4, &vals.5, &vals.6, &contacts, &vals.7, &vals.8, &t],
        )
        .await?
        .get(0),
        Some(id) => {
            let row = if has_contacts {
                query_opt_c(
                    ctx,
                    r#"update "supplier" set "name" = $1, "gstin" = $2, "country" = $3, "currency" = $4, "email" = $5, "phone" = $6, "address" = $7, "payment_terms" = $8, "notes" = $9, "updated_at" = $10, "contacts" = $11 where "supplier"."id" = $12 returning "id""#,
                    &[&vals.0, &vals.1, &vals.2, &vals.3, &vals.4, &vals.5, &vals.6, &vals.7, &vals.8, &t, &contacts, &id],
                )
                .await?
            } else {
                query_opt_c(
                    ctx,
                    r#"update "supplier" set "name" = $1, "gstin" = $2, "country" = $3, "currency" = $4, "email" = $5, "phone" = $6, "address" = $7, "payment_terms" = $8, "notes" = $9, "updated_at" = $10 where "supplier"."id" = $11 returning "id""#,
                    &[&vals.0, &vals.1, &vals.2, &vals.3, &vals.4, &vals.5, &vals.6, &vals.7, &vals.8, &t, &id],
                )
                .await?
            };
            row.ok_or_else(|| inventory_error("SUPPLIER_NOT_FOUND", "Supplier not found"))?.get(0)
        }
    };
    let out = V::S(out_id.to_string());
    record_change(ctx, "suppliers.save", &i, &out).await;
    Ok(out)
}

/// `suppliers.bulkUpdate`: currency, country or payment terms on many; answers how many.
pub async fn suppliers_bulk_update(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_suppliers_bulk_update"), &i)?;
    let raw = input.get("ids").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut ids = Vec::new();
    for r in &raw {
        ids.push(uid(r.as_str().unwrap_or_default())?);
    }
    let currency = s_at(&input, "currency").filter(|s| !s.is_empty()).map(String::from);
    let country = s_at(&input, "country").filter(|s| !s.is_empty()).map(String::from);
    let terms_given = input.get("paymentTerms").is_some();
    let terms = or_null(&input, "paymentTerms");
    let n: i64 = if currency.is_none() && country.is_none() && !terms_given {
        0
    } else {
        let rows = query_c(
            ctx,
            r#"update "supplier" set "currency" = coalesce($1, "supplier"."currency"), "country" = coalesce($2, "supplier"."country"), "payment_terms" = case when $3 then $4 else "supplier"."payment_terms" end, "updated_at" = $5 where ("supplier"."store_id" = $6 and "supplier"."id" = any($7)) returning "id""#,
            &[&currency, &country, &terms_given, &terms, &now(), &ctx.scope.member.store_id, &ids],
        )
        .await?;
        rows.len() as i64
    };
    let out = V::I(n);
    record_change(ctx, "suppliers.bulkUpdate", &i, &out).await;
    Ok(out)
}

/// A `YYYY-MM-DD` day Postgres reads the same way (an impossible day hands back).
fn day_at(v: &Value, k: &str) -> R<Option<String>> {
    match s_at(v, k) {
        None => Ok(None),
        Some(s) => chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").map(|_| Some(s.to_string())).map_err(|_| back(format!("{k}: a day Postgres refuses"))),
    }
}

/// `inboundShipments.save` without tracking (a carrier, tracking number or link hands back: TS
/// may call the carrier). Answers the id.
pub async fn inbound_save(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inbound_save"), &i)?;
    if input.get("carrier").is_some_and(|c| !c.is_null()) || or_null(&input, "trackingNumber").is_some() || or_null(&input, "trackingUrl").is_some() {
        return Err(back("tracking on the shipment (TS reads the carrier)"));
    }
    if input.get("arrivedAt").is_some_and(|c| !c.is_null()) {
        return Err(back("arrivedAt: a date (z.coerce.date)"));
    }
    let id = match s_at(&input, "id") {
        Some(_) => Some(uid_at(&input, "id")?),
        None => None,
    };
    let status = s_at(&input, "status").unwrap_or("in_transit").to_string();
    if status == "delivered" {
        let now_status: Option<String> = match &id {
            Some(id) => query_opt_c(ctx, r#"select "status" from "inbound_shipment" where "inbound_shipment"."id" = $1"#, &[id]).await?.map(|r| r.get(0)),
            None => None,
        };
        if now_status.as_deref() != Some("delivered") {
            return Err(inventory_error("SHIPMENT_DELIVER_BY_RECEIVING", "Use \"Mark as delivered\" so the stock on its purchase orders is received"));
        }
    }
    let (expected, boe_date) = (day_at(&input, "expectedAt")?, day_at(&input, "billOfEntryDate")?);
    let (reference, boe, port, note) = (or_null(&input, "reference"), or_null(&input, "billOfEntryNo"), or_null(&input, "port"), or_null(&input, "note"));
    let none_s: Option<String> = None;
    let none_ts: Option<chrono::DateTime<chrono::Utc>> = None;
    let t = now();
    let out_id: Uuid = match id {
        None => {
            let key = format!("inbound_shipment_number:{}", ctx.scope.member.store_id);
            query_one_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))::text", &[&key]).await?;
            // rust-api-ok: one aggregate row (max) of the store's shipments
            let number: i32 = query_one_c(ctx, r#"select (coalesce(max("inbound_shipment"."number"), 0) + 1)::int from "inbound_shipment""#, &[]).await?.get(0);
            query_one_c(
                ctx,
                // rust-api-ok: NEW_ID_SQL is a fixed fragment
                &format!(r#"insert into "inbound_shipment" ("id", "store_id", "number", "carrier", "tracking_number", "tracking_url", "expected_at", "reference", "bill_of_entry_no", "bill_of_entry_date", "port", "arrived_at", "status", "note", "updated_at") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6::text::date, $7, $8, $9::text::date, $10, $11, $12, $13, $14) returning "id""#),
                &[&ctx.scope.member.store_id, &number, &none_s, &none_s, &none_s, &expected, &reference, &boe, &boe_date, &port, &none_ts, &status, &note, &t],
            )
            .await?
            .get(0)
        }
        Some(id) => {
            let before = query_opt_c(ctx, r#"select "carrier", "tracking_number" from "inbound_shipment" where "inbound_shipment"."id" = $1"#, &[&id]).await?;
            let retracked = before.is_some_and(|b| b.get::<_, Option<String>>(0).is_some() || b.get::<_, Option<String>>(1).is_some());
            let sql = if retracked {
                r#"update "inbound_shipment" set "carrier" = $1, "tracking_number" = $2, "tracking_url" = $3, "expected_at" = $4::text::date, "reference" = $5, "bill_of_entry_no" = $6, "bill_of_entry_date" = $7::text::date, "port" = $8, "arrived_at" = $9, "status" = $10, "note" = $11, "updated_at" = $12, "tracked_at" = null where "inbound_shipment"."id" = $13 returning "id""#
            } else {
                r#"update "inbound_shipment" set "carrier" = $1, "tracking_number" = $2, "tracking_url" = $3, "expected_at" = $4::text::date, "reference" = $5, "bill_of_entry_no" = $6, "bill_of_entry_date" = $7::text::date, "port" = $8, "arrived_at" = $9, "status" = $10, "note" = $11, "updated_at" = $12 where "inbound_shipment"."id" = $13 returning "id""#
            };
            query_opt_c(ctx, sql, &[&none_s, &none_s, &none_s, &expected, &reference, &boe, &boe_date, &port, &none_ts, &status, &note, &t, &id])
                .await?
                .ok_or_else(|| inventory_error("SHIPMENT_NOT_FOUND", "Inbound shipment not found"))?
                .get(0)
        }
    };
    let out = V::S(out_id.to_string());
    record_change(ctx, "inboundShipments.save", &i, &out).await;
    Ok(out)
}

/// `inboundShipments.setStatus`: another stage (delivered goes through receiving).
pub async fn inbound_set_status(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_inbound_set_status"), &i)?;
    let id = uid_at(&input, "id")?;
    let status = s_at(&input, "status").unwrap_or_default().to_string();
    let store = ctx.scope.member.store_id;
    let found = query_opt_c(ctx, r#"select "status" from "inbound_shipment" where ("inbound_shipment"."id" = $1 and "inbound_shipment"."store_id" = $2)"#, &[&id, &store])
        .await?
        .ok_or_else(|| inventory_error("SHIPMENT_NOT_FOUND", "Inbound shipment not found"))?;
    if found.get::<_, String>(0) == "delivered" {
        return Err(inventory_error("SHIPMENT_DELIVERED", "This shipment has already arrived"));
    }
    exec_c(ctx, r#"update "inbound_shipment" set "status" = $1, "updated_at" = $2 where ("inbound_shipment"."id" = $3 and "inbound_shipment"."store_id" = $4)"#, &[&status, &now(), &id, &store]).await?;
    let out = undefined();
    record_change(ctx, "inboundShipments.setStatus", &i, &out).await;
    Ok(out)
}

// ---- Deletes (round 8): plain DB deletes, no outside call ------------------------------------

/// `transfers.delete` (`deleteTransfer`): drafts only; the lines go with it.
pub async fn transfers_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_input(&i)?;
    let (t, _) = load_transfer(ctx, &id).await?;
    if t.status != "draft" {
        return Err(inventory_error("TRANSFER_NOT_DRAFT", "Only a draft transfer can be deleted"));
    }
    exec_c(ctx, r#"delete from "transfer" where "transfer"."id" = $1"#, &[&t.id]).await?;
    let out = undefined();
    record_change(ctx, "transfers.delete", &i, &out).await;
    Ok(out)
}

/// `purchaseOrders.delete` (`deletePurchaseOrder`): a draft or a cancelled order. One on an
/// inbound shipment hands back (`lock_group`: TS recosts the shipment's other orders).
pub async fn po_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_input(&i)?;
    lock_group(ctx, &id).await?;
    let (po, _) = load_po(ctx, &id).await?;
    if po.status != "draft" && po.status != "cancelled" {
        return Err(inventory_error("PO_NOT_DRAFT", "Only a draft can be deleted; close it instead"));
    }
    exec_c(ctx, r#"delete from "purchase_order" where "purchase_order"."id" = $1"#, &[&po.id]).await?;
    let out = undefined();
    record_change(ctx, "purchaseOrders.delete", &i, &out).await;
    Ok(out)
}

/// `suppliers.delete` (`deleteSupplier`).
pub async fn suppliers_delete(ctx: &Ctx<'_>, i: In) -> R<V> {
    let id = id_input(&i)?;
    if query_opt_c(ctx, r#"delete from "supplier" where "supplier"."id" = $1 returning "id""#, &[&id]).await?.is_none() {
        return Err(inventory_error("SUPPLIER_NOT_FOUND", "Supplier not found"));
    }
    let out = undefined();
    record_change(ctx, "suppliers.delete", &i, &out).await;
    Ok(out)
}
