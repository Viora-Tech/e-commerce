//! Orders writes, round 5: drafts deleted, a cancelled order restored, the replacement link
//! (mark, edit, remove), the order's contact edit (without addresses) and the return policy save.
//!
//! Sources: core order/drafts.ts (`deleteDraft`, `deleteDrafts`), order/routing-service.ts
//! (`releaseReserved`), order/restore-order.ts, order/committed-stock.ts (`recommitStock`),
//! order/replacement.ts + replacement-links.ts, serials/replaced.ts, order/contact.ts,
//! returns/service.ts (`saveReturnPolicy`) and api services/returns.service.ts.
//!
//! Handed back to TS: drafts with payment rows (the delete removes payment attempts), contact
//! edits that write an address, billing or move the order to another customer, replacement
//! links whose orders have serial units or store credit spent (carried-over profit), and every
//! input the hand-made programs' refines would refuse.

use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_d::uid_at;
use super::kit_writes_orders3::order_note;
use super::kit_writes_orders4::{bundle_note, bundle_of};
use super::mo_values::js_trim;
use super::writes::{record_change, record_change_noted, returning_list, row_v, Note, NEW_ID_SQL};
use super::{exec_c, query_c, query_one_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::Value;
use uuid::Uuid;

fn bad(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

fn upper(s: &str) -> bool {
    s.chars().any(|c| c.is_ascii_uppercase())
}

/// The variant's stock rows a move lands on: the variant itself, or a bundle's components.
async fn lands(ctx: &Ctx<'_>, variant: Uuid, quantity: i32, note: Option<&str>) -> R<Vec<(Uuid, i32, Option<String>)>> {
    Ok(match bundle_of(ctx, variant).await? {
        None => vec![(variant, quantity, note.map(str::to_string))],
        Some(b) => b.components.iter().map(|(c, per)| (*c, quantity * per, Some(bundle_note(note, &b.title, *per)))).collect(),
    })
}

/// `releaseReserved`: a draft's held units (`draft_reserved`) back on sale, a bundle's on its
/// components.
pub(super) async fn release_reserved(ctx: &Ctx<'_>, held: &[Value]) -> R<()> {
    for h in held {
        let variant = h.get("variantId").and_then(Value::as_str).and_then(|s| Uuid::parse_str(s).ok());
        let location = h.get("locationId").and_then(Value::as_str).and_then(|s| Uuid::parse_str(s).ok());
        let quantity = h.get("quantity").and_then(Value::as_i64).and_then(|q| i32::try_from(q).ok());
        let (Some(variant), Some(location), Some(quantity)) = (variant, location, quantity) else {
            return Err(back("held stock entry"));
        };
        for (v, q, _) in lands(ctx, variant, quantity, None).await? {
            exec_c(
                ctx,
                r#"update "inventory_level" set "reserved" = greatest(0, "inventory_level"."reserved" - $1) where ("inventory_level"."variant_id" = $2 and "inventory_level"."location_id" = $3)"#,
                &[&q, &v, &location],
            )
            .await?;
        }
    }
    Ok(())
}

// ---- Drafts deleted ----------------------------------------------------------------------------

/// `deleteDrafts`: the ids still in `draft` go (held stock released); the count says how many.
async fn delete_drafts(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<i64> {
    if ids.is_empty() {
        return Ok(0);
    }
    let rows = query_c(ctx, r#"select "id", "draft_reserved" from "order" where ("order"."id" = any($1) and "order"."status" = 'draft') for update"#, &[&ids]).await?;
    let draft_ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    if draft_ids.is_empty() {
        return Ok(0);
    }
    // Payments that never took money go with the draft; money that came in refuses the delete.
    let pays = query_c(ctx, r#"select "status" from "payment" where "payment"."order_id" = any($1)"#, &[&draft_ids]).await?;
    if pays.iter().any(|p| !["created", "pending", "failed", "cancelled"].contains(&p.get::<_, String>(0).as_str())) {
        return Err(back("draft delete: a payment came in (refused on TS)"));
    }
    if !pays.is_empty() {
        exec_c(ctx, r#"delete from "payment" where "payment"."order_id" = any($1)"#, &[&draft_ids]).await?;
    }
    for r in &rows {
        let held: Option<Value> = r.get(1);
        if let Some(Value::Array(held)) = held {
            release_reserved(ctx, &held).await?;
        }
    }
    exec_c(ctx, r#"delete from "notification" where "notification"."order_id" = any($1)"#, &[&draft_ids]).await?;
    exec_c(ctx, r#"delete from "order_note" where "order_note"."order_id" = any($1)"#, &[&draft_ids]).await?;
    exec_c(ctx, r#"delete from "order_line" where "order_line"."order_id" = any($1)"#, &[&draft_ids]).await?;
    exec_c(ctx, r#"delete from "order" where "order"."id" = any($1)"#, &[&draft_ids]).await?;
    Ok(draft_ids.len() as i64)
}

/// `orders.deleteDraft`: one draft; a placed order is refused (409).
pub async fn orders_delete_draft(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord5_delete_draft"), &i)?;
    let id = uid_at(&input, "id")?;
    let status = query_opt_c(ctx, r#"select "status" from "order" where "order"."id" = $1"#, &[&id]).await?.map(|r| r.get::<_, String>(0));
    let deleted = match status.as_deref() {
        None => false,
        Some("draft") => delete_drafts(ctx, &[id]).await? == 1,
        Some(_) => return Err(Out::Err(RpcError::new("CONFLICT", 409, "This order has already been placed"))),
    };
    let out = V::obj().set("deleted", V::Bool(deleted)).build();
    record_change(ctx, "orders.deleteDraft", &i, &out).await;
    Ok(out)
}

/// `orders.deleteDrafts`: the list's bulk delete; ids no longer drafts are skipped.
pub async fn orders_delete_drafts(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord5_delete_drafts"), &i)?;
    let mut ids: Vec<Uuid> = Vec::new();
    for v in input.get("ids").and_then(Value::as_array).ok_or_else(|| back("ids"))? {
        let id = v.as_str().and_then(|s| Uuid::parse_str(s).ok()).ok_or_else(|| back("ids"))?;
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let deleted = delete_drafts(ctx, &ids).await?;
    let out = V::obj().set("deleted", V::I(deleted)).build();
    record_change(ctx, "orders.deleteDrafts", &i, &out).await;
    Ok(out)
}

// ---- Cancelled order restored ------------------------------------------------------------------

const NOT_CANCELLED: &str = "This order is not cancelled.";
const REFUNDED: &str = "Money was refunded on this order, so it cannot be restored. Create a new order instead.";
const CREDIT_RETURNED: &str = "Store credit went back to the customer when it was cancelled, so it cannot be restored. Create a new order instead.";

/// `orders.restore` (`restoreCancelledOrder`): open again, unpacked units held again.
pub async fn orders_restore(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord5_restore"), &i)?;
    let order = uid_at(&input, "id")?;
    super::kit_writes_orders4::not_imported(ctx, order).await?;
    let status = query_opt_c(ctx, r#"select "status" from "order" where "order"."id" = $1 for update"#, &[&order]).await?.map(|r| r.get::<_, String>(0));
    if status.as_deref() != Some("cancelled") {
        return Err(bad(NOT_CANCELLED));
    }
    let refunds: i64 = query_one_c(ctx, r#"select count(*) from "refund" where "refund"."order_id" = $1"#, &[&order]).await?.get(0);
    if refunds > 0 {
        return Err(bad(REFUNDED));
    }
    let credit: i64 = query_one_c(
        ctx,
        r#"select count(*) from "payment" where ("payment"."order_id" = $1 and "payment"."provider" = 'store_credit' and "payment"."status" = 'cancelled')"#,
        &[&order],
    )
    .await?
    .get(0);
    if credit > 0 {
        return Err(bad(CREDIT_RETURNED));
    }
    exec_c(ctx, r#"update "order" set "status" = 'open', "archived_at" = null, "cancel_reason" = null, "cancel_note" = null where "order"."id" = $1"#, &[&order]).await?;
    // `reopenFulfillmentOrders`.
    let rows = query_c(
        ctx,
        r#"select "fulfillment_order_line"."fulfillment_order_id", "order_line"."variant_id", "fulfillment_order_line"."quantity", "fulfillment_order_line"."fulfilled_quantity", "fulfillment_order"."location_id" from "fulfillment_order_line" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" = 'cancelled') for update of "fulfillment_order_line""#,
        &[&order],
    )
    .await?;
    let mut reopened: Vec<Uuid> = Vec::new();
    let mut units: i64 = 0;
    for r in &rows {
        let (fo, variant, qty, packed, location): (Uuid, Option<Uuid>, i32, i32, Option<Uuid>) = (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4));
        let unpacked = qty - packed;
        if unpacked <= 0 {
            continue;
        }
        let tracked = match variant {
            None => false,
            Some(v) => query_opt_c(ctx, r#"select "track_inventory" from "variant" where "variant"."id" = $1"#, &[&v]).await?.and_then(|x| x.get::<_, Option<bool>>(0)).unwrap_or(false),
        };
        if let (true, Some(v)) = (tracked, variant) {
            let Some(location) = location else { return Err(back("restore: parcel without a location")) };
            for (c, q, _) in lands(ctx, v, unpacked, None).await? {
                exec_c(
                    ctx,
                    r#"update "inventory_level" set "reserved" = "inventory_level"."reserved" + $1 where ("inventory_level"."variant_id" = $2 and "inventory_level"."location_id" = $3)"#,
                    &[&q, &c, &location],
                )
                .await?;
            }
        }
        if !reopened.contains(&fo) {
            reopened.push(fo);
        }
        units += i64::from(unpacked);
    }
    if !reopened.is_empty() {
        exec_c(ctx, r#"update "fulfillment_order" set "status" = 'open', "updated_at" = $1 where "fulfillment_order"."id" = any($2)"#, &[&now(), &reopened]).await?;
    }
    let held = if units > 0 { format!(", {units} {} held again", if units == 1 { "item" } else { "items" }) } else { String::new() };
    let author = ctx.session.email.clone();
    order_note(ctx, order, &format!("Restored the cancelled order: open again{held}."), Some(author.as_str())).await?;
    super::order_recompute::recompute(ctx, order).await?;
    let out = V::obj().set("restored", V::Bool(true)).set("units", V::I(units)).build();
    record_change(ctx, "orders.restore", &i, &out).await;
    Ok(out)
}

// ---- Replacement link --------------------------------------------------------------------------

pub(super) struct Link {
    saved: bool,
    order_id: Uuid,
    pub(super) replaces: Uuid,
}

const FAMILY_MAX: usize = 20;

/// `exchangeLink`: the exchange made from a return, on the new or the old side.
async fn exchange_link(ctx: &Ctx<'_>, new_side: bool, order: Uuid) -> R<Option<Link>> {
    let side = if new_side { r#""return_request"."exchange_order_id""# } else { r#""return_request"."order_id""# };
    // rust-api-ok: `side` is one of two fixed column names
    let sql = format!(
        // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL, column lists from the table)
        r#"select "order"."id", "return_request"."order_id" from "return_request" inner join "order" on "order"."id" = "return_request"."exchange_order_id" where ({side} = $1 and "return_request"."exchange_order_id" is not null and "order"."status" not in ('draft', 'cancelled') and "return_request"."order_id" <> "return_request"."exchange_order_id") order by "return_request"."created_at" desc limit 1"#
    );
    Ok(query_opt_c(ctx, &sql, &[&order]).await?.map(|r| Link { saved: false, order_id: r.get(0), replaces: r.get(1) }))
}

/// `replacementBefore`: the order this one replaces.
pub(super) async fn link_before(ctx: &Ctx<'_>, order: Uuid) -> R<Option<Link>> {
    let row = query_opt_c(ctx, r#"select "order_id", "replaces_order_id" from "order_replacement" where "order_replacement"."order_id" = $1"#, &[&order]).await?;
    match row {
        Some(r) => Ok(Some(Link { saved: true, order_id: r.get(0), replaces: r.get(1) })),
        None => exchange_link(ctx, true, order).await,
    }
}

/// `replacementAfter`: the order that replaced this one.
async fn link_after(ctx: &Ctx<'_>, order: Uuid) -> R<Option<Link>> {
    let row = query_opt_c(ctx, r#"select "order_id", "replaces_order_id" from "order_replacement" where "order_replacement"."replaces_order_id" = $1"#, &[&order]).await?;
    if let Some(r) = row {
        return Ok(Some(Link { saved: true, order_id: r.get(0), replaces: r.get(1) }));
    }
    let Some(made) = exchange_link(ctx, false, order).await? else { return Ok(None) };
    let other = link_before(ctx, made.order_id).await?;
    Ok(if other.map(|o| o.replaces) == Some(order) { Some(made) } else { None })
}

/// `replacementFamily`: the chain around the order, oldest first.
async fn family(ctx: &Ctx<'_>, order: Uuid) -> R<Vec<Link>> {
    let mut seen = vec![order];
    let mut before: Vec<Link> = Vec::new();
    let mut after: Vec<Link> = Vec::new();
    let mut at = order;
    while before.len() + after.len() < FAMILY_MAX {
        let Some(link) = link_before(ctx, at).await? else { break };
        if seen.contains(&link.replaces) {
            break;
        }
        at = link.replaces;
        seen.push(at);
        before.push(link);
    }
    let mut at = order;
    while before.len() + after.len() < FAMILY_MAX {
        let Some(link) = link_after(ctx, at).await? else { break };
        if seen.contains(&link.order_id) {
            break;
        }
        at = link.order_id;
        seen.push(at);
        after.push(link);
    }
    before.reverse();
    before.extend(after);
    Ok(before)
}

/// `refreshCarriedOver`: `carriedOver` again for every saved link the order is on.
async fn refresh_carried_over(ctx: &Ctx<'_>, order: Uuid) -> R<()> {
    let links = query_c(
        ctx,
        r#"select "order_id", "replaces_order_id" from "order_replacement" where ("order_replacement"."order_id" = $1 or "order_replacement"."replaces_order_id" = $1)"#,
        &[&order],
    )
    .await?;
    for l in &links {
        let made: Uuid = l.get(0);
        let carried = super::kit_writes_money2::carried_over(ctx, made, l.get(1)).await?;
        exec_c(ctx, r#"update "order" set "carried_over_paise" = $2 where ("order"."id" = $1 and "order"."carried_over_paise" is distinct from $2)"#, &[&made, &carried]).await?;
    }
    Ok(())
}

async fn number_of(ctx: &Ctx<'_>, order: Uuid) -> R<i64> {
    Ok(query_opt_c(ctx, r#"select "number" from "order" where "order"."id" = $1"#, &[&order]).await?.map(|r| i64::from(r.get::<_, i32>(0))).unwrap_or(0))
}

/// Serial units on the old order: marking or unlinking would move them (serials/replaced.ts).
async fn has_units(ctx: &Ctx<'_>, order: Uuid) -> R<bool> {
    Ok(query_opt_c(ctx, r#"select 1 from "serial_unit" where "serial_unit"."order_id" = $1 limit 1"#, &[&order]).await?.is_some())
}

struct Pair {
    made: (Uuid, i64, String, bool, Option<chrono::DateTime<chrono::Utc>>),
    old: (Uuid, i64, String, bool, Option<chrono::DateTime<chrono::Utc>>),
}

/// `lockPair`: both orders locked in id order.
async fn lock_pair(ctx: &Ctx<'_>, made: Uuid, old: Uuid) -> R<Result<Pair, String>> {
    let rows = query_c(
        ctx,
        r#"select "id", "number", "status", "is_test", "placed_at" from "order" where ("order"."id" = any($1) and "order"."store_id" = $2) order by "order"."id" for update"#,
        &[&vec![made, old], &ctx.scope.member.store_id],
    )
    .await?;
    let pick = |id: Uuid| rows.iter().find(|r| r.get::<_, Uuid>(0) == id).map(|r| (id, i64::from(r.get::<_, i32>(1)), r.get::<_, String>(2), r.get::<_, bool>(3), r.get::<_, Option<chrono::DateTime<chrono::Utc>>>(4)));
    match (pick(made), pick(old)) {
        (Some(m), Some(o)) => Ok(Ok(Pair { made: m, old: o })),
        _ => Ok(Err("Order not found.".into())),
    }
}

/// `isIsoDay`.
fn iso_day(v: &str) -> bool {
    let b = v.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' || !b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return false;
    }
    chrono::NaiveDate::parse_from_str(v, "%Y-%m-%d").is_ok()
}

struct Details {
    reason: Option<String>,
    credit: Option<i64>,
    state: String,
    received_on: Option<String>,
}

/// The details of the input (`detailColumns`), or a hand-back where the refines would refuse.
fn details(input: &Value) -> R<Details> {
    let state = s_at(input, "itemState").ok_or_else(|| back("itemState"))?.to_string();
    let on = input.get("itemReceivedOn").and_then(Value::as_str);
    if let Some(d) = on {
        if !iso_day(d) {
            return Err(back("itemReceivedOn: not a day (zod refine)"));
        }
    }
    if state == "received" && on.map_or(true, str::is_empty) {
        return Err(back("itemReceivedOn: needed with received (zod refine)"));
    }
    let reason = s_at(input, "reason").filter(|r| !r.is_empty()).map(str::to_string);
    let credit = input.get("supplierCreditPaise").and_then(Value::as_i64);
    let received_on = if state == "received" { on.map(str::to_string) } else { None };
    Ok(Details { reason, credit, state, received_on })
}

fn staff(ctx: &Ctx<'_>) -> String {
    let n = js_trim(&ctx.session.name);
    if n.is_empty() { ctx.session.email.clone() } else { n.to_string() }
}

/// `markReplacement`: Ok((number, replacesNumber)) or the refusal message.
async fn mark(ctx: &Ctx<'_>, made_id: Uuid, old_id: Uuid, d: &Details, by: &str) -> R<Result<(i64, i64), String>> {
    if made_id == old_id {
        return Ok(Err("An order cannot replace itself.".into()));
    }
    let p = match lock_pair(ctx, made_id, old_id).await? {
        Ok(p) => p,
        Err(e) => return Ok(Err(e)),
    };
    for o in [&p.made, &p.old] {
        if o.2 == "draft" {
            return Ok(Err("A draft cannot be linked until it is an order.".into()));
        }
        if o.3 {
            return Ok(Err(format!("#{} is a test order.", o.1)));
        }
    }
    if p.made.2 == "cancelled" {
        return Ok(Err(format!("#{} is cancelled.", p.made.1)));
    }
    let (Some(old_at), Some(made_at)) = (p.old.4, p.made.4) else { return Err(back("replacement: order without placed_at")) };
    if old_at > made_at {
        return Ok(Err(format!("#{} was placed after #{}, so it cannot be the old order.", p.old.1, p.made.1)));
    }
    let before = link_before(ctx, made_id).await?;
    if let Some(b) = &before {
        if b.saved || b.replaces != old_id {
            return Ok(Err(format!("#{} already replaces #{}.", p.made.1, number_of(ctx, b.replaces).await?)));
        }
    }
    if let Some(a) = link_after(ctx, old_id).await? {
        if a.order_id != made_id {
            return Ok(Err(format!("#{} was already replaced by #{}. Remove that link first.", p.old.1, number_of(ctx, a.order_id).await?)));
        }
    }
    let fam = family(ctx, made_id).await?;
    if fam.iter().any(|l| l.saved && (l.order_id == old_id || l.replaces == old_id)) {
        return Ok(Err(format!("#{} is already part of this chain of replacements.", p.old.1)));
    }
    // `markUnitsReplaced` runs only without a link already (an exchange made from a return names
    // its own units), so only then do the old order's units hand back.
    if before.is_none() && has_units(ctx, old_id).await? {
        return Err(back("replacement: serial units on the old order"));
    }
    let credit = d.credit.map(|c| c as i32);
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(
            // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL, column lists from the table)
            r#"insert into "order_replacement" ("id", "store_id", "order_id", "replaces_order_id", "reason", "supplier_credit_paise", "item_state", "item_received_on", "created_by") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7::text::date, $8)"#
        ),
        &[&ctx.scope.member.store_id, &made_id, &old_id, &d.reason, &credit, &d.state, &d.received_on, &by],
    )
    .await?;
    refresh_carried_over(ctx, made_id).await?;
    order_note(ctx, made_id, &format!("Marked as a replacement for order #{}", p.old.1), Some(by)).await?;
    order_note(ctx, old_id, &format!("Replaced by order #{}", p.made.1), Some(by)).await?;
    Ok(Ok((p.made.1, p.old.1)))
}

/// `markReplacement(ctx, details, by)` for callers that are not the router (aftercare's
/// `sendNewItem`): the details already as `MarkReplacementSchema` leaves them.
pub(super) async fn mark_replacement_core(ctx: &Ctx<'_>, made: Uuid, old: Uuid, reason: Option<String>, credit: Option<i64>, state: &str, received_on: Option<String>, by: &str) -> R<Result<(i64, i64), String>> {
    let received_on = if state == "received" { received_on } else { None };
    let d = Details { reason: reason.filter(|r| !r.is_empty()), credit, state: state.to_string(), received_on };
    mark(ctx, made, old, &d, by).await
}

fn pair_out(n: i64, m: i64) -> V {
    V::obj().set("number", V::I(n)).set("replacesNumber", V::I(m)).build()
}

async fn log_pair(ctx: &Ctx<'_>, path: &str, i: &In, input: &Value, out: &V, label: String) {
    let note = Note { before: Value::Null, after: Value::Null, label: Some(label), resource_id: s_at(input, "orderId").map(str::to_string) };
    record_change_noted(ctx, path, i, out, Some(note)).await;
}

/// `orders.markReplacement`.
pub async fn orders_mark_replacement(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord5_mark_replacement"), &i)?;
    if s_at(&input, "orderId").is_some_and(upper) || s_at(&input, "replacesOrderId").is_some_and(upper) {
        return Err(back("replacement: upper-case id (TS compares the strings)"));
    }
    let d = details(&input)?;
    let (made, old) = (uid_at(&input, "orderId")?, uid_at(&input, "replacesOrderId")?);
    let (n, m) = mark(ctx, made, old, &d, &staff(ctx)).await?.map_err(|e| bad(&e))?;
    let out = pair_out(n, m);
    log_pair(ctx, "orders.markReplacement", &i, &input, &out, format!("#{n} replaces #{m}")).await;
    Ok(out)
}

/// `orders.updateReplacement`: the credit, reason or item state; an exchange's first edit saves it.
pub async fn orders_update_replacement(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord5_update_replacement"), &i)?;
    if s_at(&input, "orderId").is_some_and(upper) {
        return Err(back("replacement: upper-case id (TS compares the strings)"));
    }
    let d = details(&input)?;
    let order = uid_at(&input, "orderId")?;
    let Some(link) = link_before(ctx, order).await? else { return Err(bad("This order is not a replacement.")) };
    let (n, m) = if !link.saved {
        mark(ctx, order, link.replaces, &d, &staff(ctx)).await?.map_err(|e| bad(&e))?
    } else {
        let credit = d.credit.map(|c| c as i32);
        exec_c(
            ctx,
            r#"update "order_replacement" set "reason" = $1, "supplier_credit_paise" = $2, "item_state" = $3, "item_received_on" = $4::text::date, "updated_at" = $5 where ("order_replacement"."order_id" = $6 and "order_replacement"."store_id" = $7)"#,
            &[&d.reason, &credit, &d.state, &d.received_on, &now(), &order, &ctx.scope.member.store_id],
        )
        .await?;
        refresh_carried_over(ctx, order).await?;
        (number_of(ctx, order).await?, number_of(ctx, link.replaces).await?)
    };
    let out = pair_out(n, m);
    log_pair(ctx, "orders.updateReplacement", &i, &input, &out, format!("#{n} replaces #{m}")).await;
    Ok(out)
}

/// `orders.removeReplacement`: both orders count on their own again.
pub async fn orders_remove_replacement(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord5_remove_replacement"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let link = link_before(ctx, order).await?;
    let Some(link) = link.filter(|l| l.saved) else { return Err(bad("This order is not a replacement.")) };
    let p = lock_pair(ctx, order, link.replaces).await?.map_err(|e| bad(&e))?;
    if has_units(ctx, p.old.0).await? {
        return Err(back("replacement: serial units on the old order"));
    }
    let by = staff(ctx);
    exec_c(ctx, r#"delete from "order_replacement" where "order_replacement"."order_id" = $1"#, &[&order]).await?;
    exec_c(ctx, r#"update "order" set "carried_over_paise" = null where "order"."id" = $1"#, &[&order]).await?;
    order_note(ctx, p.made.0, &format!("Replacement link to order #{} removed", p.old.1), Some(by.as_str())).await?;
    order_note(ctx, p.old.0, &format!("Replacement link to order #{} removed", p.made.1), Some(by.as_str())).await?;
    let out = pair_out(p.made.1, p.old.1);
    log_pair(ctx, "orders.removeReplacement", &i, &input, &out, format!("#{} and #{}", p.made.1, p.old.1)).await;
    Ok(out)
}

// ---- Contact edit ------------------------------------------------------------------------------

fn same(a: Option<&str>, b: Option<&str>) -> bool {
    js_trim(a.unwrap_or("")) == js_trim(b.unwrap_or(""))
}

/// `orders.updateContact` without an address, billing or a move to another customer.
pub async fn orders_update_contact(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ord5_update_contact"), &i)?;
    if !input.get("address").is_none_or(Value::is_null) || input.get("billing").is_some_and(|b| !b.is_null()) {
        return Err(back("updateContact: address or billing"));
    }
    if input.get("alsoUpdateCustomer").and_then(Value::as_bool) == Some(true) || input.get("moveToEmailOwner").and_then(Value::as_bool) == Some(true) {
        return Err(back("updateContact: customer update or move"));
    }
    let order = uid_at(&input, "orderId")?;
    let o = query_opt_c(ctx, r#"select "status", "email", "phone", "customer_id" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let Some(o) = o else { return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Order not found"))) };
    let (status, o_email, o_phone, customer): (String, Option<String>, Option<String>, Option<Uuid>) = (o.get(0), o.get(1), o.get(2), o.get(3));
    if status == "draft" {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Order not found")));
    }
    let email = s_at(&input, "email").map(|e| js_trim(e).to_lowercase()).filter(|e| !e.is_empty());
    let phone = s_at(&input, "phone").and_then(|p| {
        let t = js_trim(p);
        if t.is_empty() { None } else { Some(super::customers::normalise_mobile(p).unwrap_or_else(|| t.to_string())) }
    });
    let mut changes: Vec<String> = Vec::new();
    if !same(o_email.as_deref(), email.as_deref()) {
        changes.push(format!("Email changed from {} to {}", o_email.as_deref().filter(|s| !s.is_empty()).unwrap_or("none"), email.as_deref().unwrap_or("none")));
    }
    if !same(o_phone.as_deref(), phone.as_deref()) {
        changes.push(format!("Phone changed from {} to {}", o_phone.as_deref().filter(|s| !s.is_empty()).unwrap_or("none"), phone.as_deref().unwrap_or("none")));
    }
    let name = s_at(&input, "name").unwrap_or("");
    if let (Some(c), false) = (customer, js_trim(name).is_empty()) {
        let row = query_opt_c(ctx, r#"select "name" from "customer" where "customer"."id" = $1"#, &[&c]).await?;
        if let Some(row) = row {
            let had: Option<String> = row.get(0);
            if !same(had.as_deref(), Some(name)) {
                let to = js_trim(name).to_string();
                exec_c(ctx, r#"update "customer" set "name" = $1, "updated_at" = $2 where "customer"."id" = $3"#, &[&to, &now(), &c]).await?;
                changes.push(format!("Name changed from {} to {to}", had.as_deref().filter(|s| !s.is_empty()).unwrap_or("none")));
            }
        }
    }
    exec_c(ctx, r#"update "order" set "email" = $1, "phone" = $2 where "order"."id" = $3"#, &[&email, &phone, &order]).await?;
    if !changes.is_empty() {
        order_note(ctx, order, &changes.join("\n"), Some(ctx.session.email.as_str())).await?;
    }
    let cols = returning_list(ctx, "order").await?;
    // rust-api-ok: the column list comes from the table itself
    let after = query_opt_c(ctx, &format!(r#"select {cols} from "order" where "order"."id" = $1"#), &[&order]).await?;
    let out = V::obj()
        .set("order", after.as_ref().map(row_v).unwrap_or(V::Null))
        .set("changed", V::Bool(!changes.is_empty()))
        .set("movedToCustomerId", V::Null)
        .build();
    record_change(ctx, "orders.updateContact", &i, &out).await;
    Ok(out)
}

// ---- Return policy -----------------------------------------------------------------------------

/// `returns.savePolicy` (`updateStoreReturnPolicy`): the fields sent over the saved policy.
pub async fn returns_save_policy(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ret5_save_policy"), &i)?;
    let raw: Option<Value> = query_opt_c(ctx, r#"select "returns" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let raw = match raw {
        None | Some(Value::Null) => Value::Object(Default::default()),
        Some(v) => v,
    };
    let current = super::zparse::safe_parse(zprog!("ret2_policy"), &raw).map_err(|e| back(format!("return policy: {e}")))?.ok_or_else(|| back("return policy: saved one does not parse (default policy)"))?;
    let mut merged = current.as_object().cloned().ok_or_else(|| back("return policy: not an object"))?;
    for (k, v) in input.as_object().ok_or_else(|| back("input"))? {
        merged.insert(k.clone(), v.clone());
    }
    let policy = super::zparse::safe_parse(zprog!("ret2_policy"), &Value::Object(merged))
        .map_err(|e| back(format!("return policy: {e}")))?
        .ok_or_else(|| back("return policy: merged one refused (500 on TS)"))?;
    exec_c(ctx, r#"update "store" set "returns" = $1 where "store"."id" = $2"#, &[&policy, &ctx.scope.member.store_id]).await?;
    let out = V::J(policy);
    record_change(ctx, "returns.savePolicy", &i, &out).await;
    Ok(out)
}
