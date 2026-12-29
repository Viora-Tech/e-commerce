//! Orders → Returns aftercare (29 Dec, unswept): opening warranty claims and offering another
//! size for an exchange whose wanted size sold out.
//!
//! Sources: api routers/aftercare.ts (`createClaim`, `createClaims`, `offer`),
//! services/aftercare.service.ts (`refuseKindly`, `offerStoreReturn`), core returns/warranty.ts
//! (`requestWarranty` for staff, `warrantyState` through kit_batch15's `aftercare.getClaimOrder`
//! port), returns/service.ts (`nextReturnNumber`, `setReturn`, `receiveReturn`),
//! returns/exchange.ts (`offerInstead`, `swapLines`), returns/exchange-hold.ts
//! (`releaseExchangeHold`, `holdExchangeStock`, `holdUntil`), returns/swap-options.ts
//! (`swapChoices`, `expectedOn`).
//!
//! - `aftercare.createClaim`: the order locked, the switch, each item's cover, the claim numbered
//!   under the store's advisory lock, its one line, and `return.requested` in the outbox (the
//!   worker's notify job sends the email; nothing is rendered here).
//! - `aftercare.createClaims`: the same per item, in order. `back: 'here'` opens each claim as
//!   approved (no `return.approved`) and then received like `returns.receive` with no restock:
//!   serial units noted back, the order's statuses recomputed, `return.received` queued.
//! - `aftercare.offer`: the old hold released (`releaseReserved`), another size held through
//!   kit_writes_money18 `route_and_reserve` (the stock crossings included), the offer saved.
//!
//! Each refusal is TS's `refuseKindly` (a `ReturnNotAllowed` → BAD_REQUEST with its words).
//! Hands back: any input Zod might refuse (TS answers with its own issue; URLs are only taken
//! when plainly `http(s)://host/...`), a wanted size that may sell on pre-order or that no
//! warehouse may ship to the customer's state (`CannotShipToState`), and whatever the reused
//! ports hand back (a store time zone the cover math cannot do, an unparsable saved policy).
//! Every hand-back happens inside the request's transaction, which rolls back.
//! Still on TS: `aftercare.get` (the claim page's whole read: swap choices with stock routing
//! previews, brand claim, risk counts, replacement GST) and `aftercare.sendNewItem` (makes and
//! places a ₹0 draft order, links it as a replacement and moves serial units).
use super::kit_writes_a::{back, now};
use super::kit_writes_c::outbox;
use super::kit_writes_orders1::{bad, lock_return, return_row, ReturnRow};
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, Spec, R};
use crate::rpc::V;
use crate::Ctx;
use regex::Regex;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;
use uuid::Uuid;

const fn spec(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("aftercare.createClaim", spec("orders.write")),
    ("aftercare.createClaims", spec("orders.write")),
    ("aftercare.offer", spec("orders.write")),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "aftercare.createClaim" => create_claim(ctx, i).await,
        "aftercare.createClaims" => create_claims(ctx, i).await,
        "aftercare.offer" => offer(ctx, i).await,
        _ => return None,
    })
}

// ---- input (the routers' Zod schemas) ------------------------------------------------------------

fn zod(why: &str) -> crate::rpc::Out {
    back(format!("input: {why} (TS gives the Zod error)"))
}

const WARRANTY_PROBLEMS: [&str; 4] = ["not_on", "clicks", "wireless", "other"];

fn is_uuid(s: &str) -> bool {
    super::kit_writes_a::is_uuid(s)
}

fn u16len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `z.uuid()` (required).
fn uuid_of(o: &Map<String, Value>, k: &str) -> R<Uuid> {
    match o.get(k) {
        Some(Value::String(s)) if is_uuid(s) => Uuid::parse_str(s).map_err(|_| zod(k)),
        _ => Err(zod(k)),
    }
}

/// `z.uuid().optional()`.
fn opt_uuid_of(o: &Map<String, Value>, k: &str) -> R<Option<Uuid>> {
    match o.get(k) {
        None => Ok(None),
        Some(Value::String(s)) if is_uuid(s) => Uuid::parse_str(s).map(Some).map_err(|_| zod(k)),
        _ => Err(zod(k)),
    }
}

/// `z.string().trim().max(max).nullish()`: the trimmed text, None for null/undefined.
fn text_of(o: &Map<String, Value>, k: &str, max: usize) -> R<Option<String>> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            let t = super::ai_client::js_trim(s);
            if u16len(t) > max {
                return Err(zod(k));
            }
            Ok(Some(t.to_string()))
        }
        _ => Err(zod(k)),
    }
}

/// `z.enum(list)` (required).
fn enum_of(o: &Map<String, Value>, k: &str, list: &[&str]) -> R<String> {
    match o.get(k) {
        Some(Value::String(s)) if list.contains(&s.as_str()) => Ok(s.clone()),
        _ => Err(zod(k)),
    }
}

/// `z.enum(list).nullish()`.
fn opt_enum_of(o: &Map<String, Value>, k: &str, list: &[&str]) -> R<Option<String>> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if list.contains(&s.as_str()) => Ok(Some(s.clone())),
        _ => Err(zod(k)),
    }
}

/// A URL `z.url()` surely takes: `http(s)://` and a plain host. Anything else hands back.
fn plain_url(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^https?://[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*(?::[0-9]{1,5})?(?:[/?#][\x21-\x7e]*)?$").expect("url re"))
        .is_match(s)
}

/// `z.array(z.url()).max(4).optional()`.
fn photos_of(o: &Map<String, Value>) -> R<Vec<String>> {
    match o.get("photos") {
        None => Ok(vec![]),
        Some(Value::Array(a)) if a.len() <= 4 => a.iter().map(|v| v.as_str().filter(|s| plain_url(s)).map(str::to_string).ok_or_else(|| zod("photos"))).collect(),
        _ => Err(zod("photos")),
    }
}

/// `z.url().nullish()`.
fn video_of(o: &Map<String, Value>) -> R<Option<String>> {
    match o.get("videoUrl") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if plain_url(s) => Ok(Some(s.clone())),
        _ => Err(zod("videoUrl")),
    }
}

fn object(i: &In) -> R<&Map<String, Value>> {
    i.raw().as_object().ok_or_else(|| zod("not an object"))
}

/// `z.iso.date()`: a real calendar day written `YYYY-MM-DD`.
fn iso_date(s: &str) -> bool {
    s.len() == 10 && s.bytes().enumerate().all(|(n, b)| if n == 4 || n == 7 { b == b'-' } else { b.is_ascii_digit() }) && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}

// ---- requestWarranty (staff) ------------------------------------------------------------------------

struct ClaimIn {
    order: Uuid,
    line: Uuid,
    problem: String,
    note: Option<String>,
    serial: Option<String>,
    photos: Vec<String>,
    video: Option<String>,
    pickup: Option<String>,
    /// `alreadyBack`: (condition, by).
    here: Option<(String, String)>,
}

/// A field of an object output.
fn field<'a>(v: &'a V, k: &str) -> Option<&'a V> {
    match v {
        V::O(f) => f.iter().find(|(n, _)| n == k).map(|(_, x)| x),
        _ => None,
    }
}

/// `nextReturnNumber`: the store's next return number, under its advisory lock.
async fn next_return_number(ctx: &Ctx<'_>) -> R<i32> {
    let sid = ctx.scope.member.store_id;
    let key = format!("return_number:{sid}");
    query_opt_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))", &[&key]).await?;
    Ok(query_opt_c(ctx, r#"select coalesce(max("number"), 0)::int from "return_request" where "return_request"."store_id" = $1"#, &[&sid]).await?.map(|r| r.get::<_, i32>(0)).unwrap_or(0) + 1)
}

/// `requestWarranty(ctx, { ...input, requestedBy: 'merchant' })`: the new row (Drizzle's
/// `returning()`), or with `here` the claim already received.
async fn request_warranty(ctx: &Ctx<'_>, c: &ClaimIn) -> R<(Uuid, i32, V)> {
    let o = query_opt_c(ctx, r#"select "status" from "order" where "order"."id" = $1 for update"#, &[&c.order]).await?;
    let Some(o) = o else { return Err(bad("Order not found")) };
    let status: String = o.get(0);
    let policy = super::kit_batch_b::return_policy(ctx).await?;
    let enabled = policy.get("warranty").and_then(|w| w.get("enabled")).and_then(Value::as_bool).ok_or_else(|| back("return policy: warranty.enabled"))?;
    if !enabled {
        return Err(bad("Turn on warranty claims in Return rules first."));
    }
    // `warrantyState` (kit_batch15's port of `aftercare.getClaimOrder` reads it the same way).
    let state = super::kit_batch15::aftercare_claim_order(ctx, In::new(json!({ "orderId": c.order.to_string() }))).await?;
    if matches!(state, V::Null) {
        return Err(bad("Order not found"));
    }
    if status == "cancelled" || status == "draft" {
        return Err(bad("This order was cancelled, so there is nothing to claim."));
    }
    let want = c.line.to_string();
    let line = match field(&state, "lines") {
        Some(V::A(lines)) => lines.iter().find(|l| matches!(field(l, "id"), Some(V::S(s)) if *s == want)),
        _ => return Err(back("warranty state lines")),
    };
    let Some(line) = line else { return Err(bad("Choose the faulty item.")) };
    let claimable = match field(line, "claimable") {
        Some(V::I(n)) => *n,
        _ => return Err(back("warranty state claimable")),
    };
    if claimable < 1 {
        return Err(bad("This item is already being returned."));
    }
    let number = next_return_number(ctx).await?;
    let reason = format!("problem:{}", c.problem);
    let note = c.note.as_deref().map(super::ai_client::js_trim).filter(|s| !s.is_empty()).map(str::to_string);
    // `/^https?:\/\//` then at most 4; the URLs passed `plain_url` already.
    let photos: Vec<String> = c.photos.iter().filter(|u| u.starts_with("http://") || u.starts_with("https://")).take(4).cloned().collect();
    let video = c.video.clone().filter(|u| u.starts_with("http://") || u.starts_with("https://"));
    let links: Vec<String> = vec![];
    // `.trim().slice(0, 100) || null`: Zod already kept it to 100 units after trimming.
    let serial = c.serial.as_deref().map(super::ai_client::js_trim).filter(|s| !s.is_empty()).map(str::to_string);
    if serial.as_deref().is_some_and(|s| u16len(s) > 100) {
        return Err(back("serial number over 100 units"));
    }
    let sid = ctx.scope.member.store_id;
    let cols = returning_list(ctx, "return_request").await?;
    let row = query_opt_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment and the column list comes from the table itself
        &format!(
            r#"insert into "return_request" ("id", "store_id", "order_id", "number", "kind", "status", "reason", "customer_note", "photos", "video_url", "links", "serial_number", "wanted_pickup", "address_id", "restock", "requested_by") values ({NEW_ID_SQL}, $1, $2, $3, 'warranty', 'requested', $4, $5, $6, $7, $8, $9, $10, null, false, 'merchant') returning {cols}"#
        ),
        &[&sid, &c.order, &number, &reason, &note, &photos, &video, &links, &serial, &c.pickup],
    )
    .await?
    .ok_or_else(|| back("return insert returned nothing"))?;
    let id: Uuid = row.try_get("id").map_err(|_| back("return id"))?;
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "return_request_line" ("id", "store_id", "return_request_id", "order_line_id", "quantity") values ({NEW_ID_SQL}, $1, $2, $3, 1)"#),
        &[&sid, &id, &c.line],
    )
    .await?;
    let mut payload = json!({ "orderId": c.order.to_string(), "returnId": id.to_string() });
    if c.here.is_some() {
        payload["notifyCustomer"] = Value::Bool(false);
    }
    outbox(ctx, "return.requested", payload).await?;
    let Some((condition, by)) = &c.here else { return Ok((id, number, row_v(&row))) };
    // Approved without `return.approved`: that message asks the customer to send the item.
    let at = now();
    exec_c(ctx, r#"update "return_request" set "status" = 'approved', "approved_at" = $1, "updated_at" = $1 where "return_request"."id" = $2"#, &[&at, &id]).await?;
    receive(ctx, id, condition, by).await?;
    Ok((id, number, return_row(ctx, id).await?))
}

/// `receiveReturn(ctx, id, { condition, restock: false, by })` for a claim just approved.
async fn receive(ctx: &Ctx<'_>, id: Uuid, condition: &str, by: &str) -> R<()> {
    let r: ReturnRow = lock_return(ctx, id).await?;
    if r.status != "approved" && r.status != "in_transit" {
        return Err(back("claim not approved before receiving"));
    }
    let at = now();
    let note: Option<String> = None;
    exec_c(
        ctx,
        r#"update "return_request" set "status" = 'received', "received_at" = $1, "condition" = $2, "condition_note" = $3, "restock" = false, "updated_at" = $1 where "return_request"."id" = $4"#,
        &[&at, &condition, &note, &id],
    )
    .await?;
    super::kit_writes_orders2::note_returned_units(ctx, &r, &[], Some(by)).await?;
    super::order_recompute::recompute(ctx, r.order_id).await?;
    outbox(ctx, "return.received", json!({ "orderId": r.order_id.to_string(), "returnId": r.id.to_string() })).await
}

/// `aftercare.createClaim`: one claim for a customer who asked by phone or chat.
async fn create_claim(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = object(&i)?;
    let c = ClaimIn {
        order: uuid_of(o, "orderId")?,
        line: uuid_of(o, "orderLineId")?,
        problem: enum_of(o, "problem", &WARRANTY_PROBLEMS)?,
        note: text_of(o, "note", 1000)?,
        serial: text_of(o, "serialNumber", 100)?,
        photos: photos_of(o)?,
        video: video_of(o)?,
        pickup: opt_enum_of(o, "wantedPickup", &["courier", "customer"])?,
        here: None,
    };
    let (_, _, out) = request_warranty(ctx, &c).await?;
    record_change(ctx, "aftercare.createClaim", &i, &out).await;
    Ok(out)
}

/// `aftercare.createClaims`: one claim per faulty item, all or none, numbered in order.
async fn create_claims(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = object(&i)?;
    let order = uuid_of(o, "orderId")?;
    let items = match o.get("items") {
        Some(Value::Array(a)) if !a.is_empty() && a.len() <= 20 => a,
        _ => return Err(zod("items")),
    };
    let mut wanted = Vec::new();
    for it in items {
        let it = it.as_object().ok_or_else(|| zod("items[]"))?;
        wanted.push((uuid_of(it, "orderLineId")?, enum_of(it, "problem", &WARRANTY_PROBLEMS)?, text_of(it, "note", 1000)?, text_of(it, "serialNumber", 100)?));
    }
    let photos = photos_of(o)?;
    let video = video_of(o)?;
    let back_how = enum_of(o, "back", &["courier", "customer", "later", "here"])?;
    let condition = match o.get("condition") {
        None => "damaged".to_string(),
        Some(_) => enum_of(o, "condition", &["used", "damaged"])?,
    };
    let by = ctx.session.email.clone();
    let mut made = Vec::new();
    for (line, problem, note, serial) in wanted {
        let c = ClaimIn {
            order,
            line,
            problem,
            note,
            serial,
            photos: photos.clone(),
            video: video.clone(),
            pickup: if back_how == "courier" || back_how == "customer" { Some(back_how.clone()) } else { None },
            here: (back_how == "here").then(|| (condition.clone(), by.clone())),
        };
        let (id, number, _) = request_warranty(ctx, &c).await?;
        made.push(V::obj().set("id", id.to_string()).set("label", format!("R-{number}")).build());
    }
    let out = V::A(made);
    record_change(ctx, "aftercare.createClaims", &i, &out).await;
    Ok(out)
}

// ---- offer (offerStoreReturn → offerInstead) ----------------------------------------------------------

/// `releaseExchangeHold`: units held go back on sale; `heldUntil` stays.
async fn release_hold(ctx: &Ctx<'_>, id: Uuid) -> R<()> {
    let held: Option<Value> = query_opt_c(ctx, r#"select "held_stock" from "return_request" where "return_request"."id" = $1"#, &[&id]).await?.and_then(|r| r.get(0));
    let list = match held {
        None | Some(Value::Null) => return Ok(()),
        Some(Value::Array(a)) => a,
        Some(_) => return Err(back("held stock not a list")),
    };
    if !list.is_empty() {
        super::kit_writes_orders5::release_reserved(ctx, &list).await?;
    }
    exec_c(ctx, r#"update "return_request" set "held_stock" = null where "return_request"."id" = $1"#, &[&id]).await?;
    Ok(())
}

/// `shipToState`: the state the new item ships to (the picked address, else the order's), in India.
async fn ship_to_state(ctx: &Ctx<'_>, id: Uuid) -> R<Option<String>> {
    let row = query_opt_c(
        ctx,
        r#"select "address"."state_code", "address"."country" from "return_request" inner join "order" on "order"."id" = "return_request"."order_id" inner join "address" on "address"."id" = coalesce("return_request"."address_id", "order"."shipping_address_id") where "return_request"."id" = $1"#,
        &[&id],
    )
    .await?;
    Ok(row.and_then(|r| if r.get::<_, String>(1) == "IN" { r.get::<_, Option<String>>(0) } else { None }))
}

/// `swapChoices(..).get(line)?.variants.find(v => v.variantId === wanted && !v.current)`: another
/// variant of the line's product (still on sale), not archived, at the same set price.
async fn offerable(ctx: &Ctx<'_>, order_line: Uuid, wanted: Uuid) -> R<bool> {
    Ok(query_opt_c(
        ctx,
        r#"select 1 from "order_line" inner join "variant" "own" on "own"."id" = "order_line"."variant_id" inner join "product" on "product"."id" = "own"."product_id" inner join "variant" "v" on "v"."product_id" = "own"."product_id" where "order_line"."id" = $1 and "order_line"."gift_card" = false and "product"."status" = 'active' and "v"."id" = $2 and "v"."id" <> "own"."id" and "v"."archived_at" is null and "v"."price_paise" is not null and "v"."price_paise" = "own"."price_paise""#,
        &[&order_line, &wanted],
    )
    .await?
    .is_some())
}

/// `expectedOn`: the soonest day more of the variant is due from purchase orders on their way.
async fn expected_on(ctx: &Ctx<'_>, variant: Uuid) -> R<Option<String>> {
    Ok(query_opt_c(
        ctx,
        r#"select to_char(min("purchase_order"."expected_at"), 'YYYY-MM-DD') from "purchase_order_line" inner join "purchase_order" on "purchase_order"."id" = "purchase_order_line"."purchase_order_id" where ("purchase_order"."store_id" = $1 and "purchase_order_line"."variant_id" = $2 and "purchase_order"."status" in ('ordered', 'partially_received') and "purchase_order"."expected_at" is not null and "purchase_order_line"."quantity" > "purchase_order_line"."received")"#,
        &[&ctx.scope.member.store_id, &variant],
    )
    .await?
    .and_then(|r| r.get(0)))
}

/// `aftercare.offer`.
async fn offer(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = object(&i)?;
    let id = uuid_of(o, "id")?;
    let choice = enum_of(o, "choice", &["variant", "wait", "store_credit", "refund"])?;
    let variant = opt_uuid_of(o, "variantId")?;
    let mut expected: Option<String> = match o.get("expectedOn") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if iso_date(s) => Some(s.clone()),
        _ => return Err(zod("expectedOn")),
    };
    // `offerStoreReturn`: "wait" with no day says when, from the purchase orders on their way.
    if choice == "wait" && expected.is_none() {
        let wanted: Option<Uuid> = query_opt_c(
            ctx,
            r#"select "exchange_variant_id" from "return_request_line" where "return_request_line"."return_request_id" = $1 order by "return_request_line"."id" asc limit 1"#,
            &[&id],
        )
        .await?
        .and_then(|r| r.get(0));
        expected = match wanted {
            Some(v) => expected_on(ctx, v).await?,
            None => None,
        };
    }
    let r = lock_return(ctx, id).await?;
    if r.kind != "exchange" {
        return Err(bad("This is not an exchange."));
    }
    if r.status != "requested" {
        return Err(bad("This exchange is already decided."));
    }
    release_hold(ctx, id).await?;
    if choice == "variant" {
        let line: Option<Uuid> = query_opt_c(ctx, r#"select "order_line_id" from "return_request_line" where "return_request_line"."return_request_id" = $1"#, &[&id]).await?.map(|r| r.get(0));
        let ok = match (line, variant) {
            (Some(l), Some(v)) => offerable(ctx, l, v).await?,
            _ => false,
        };
        let Some(offered) = variant.filter(|_| ok) else { return Err(bad("Choose the size you want to offer.")) };
        let policy = super::kit_batch_b::return_policy(ctx).await?;
        let days = policy.get("exchange").and_then(|e| e.get("holdDays")).and_then(Value::as_f64).ok_or_else(|| back("return policy: exchange.holdDays"))?;
        let until = now() + chrono::Duration::milliseconds((days * 86_400_000.0) as i64);
        // `holdExchangeStock(ctx, { ...r, heldStock: null }, until, { variantId })`: the asked-for
        // lines, each now for the offered size.
        let lines: Vec<super::kit_writes_money18::RouteLine> = query_c(
            ctx,
            r#"select "id", "exchange_variant_id", "quantity" from "return_request_line" where "return_request_line"."return_request_id" = $1"#,
            &[&id],
        )
        .await?
        .iter()
        .filter(|l| l.get::<_, Option<Uuid>>(1).is_some())
        .map(|l| super::kit_writes_money18::RouteLine { key: l.get::<_, Uuid>(0).to_string(), variant: offered, quantity: i64::from(l.get::<_, i32>(2)), gift_card: false })
        .collect();
        let state = ship_to_state(ctx, id).await?;
        let held = match super::kit_writes_money18::route_and_reserve(ctx, &lines, state.as_deref()).await? {
            Ok(h) => h,
            Err("OUT_OF_STOCK") => return Err(bad("That one is sold out now. Choose another.")),
            Err(code) => return Err(back(format!("holding the offered size: {code} (TS answers)"))),
        };
        let held: Vec<Value> = held.iter().map(|(v, l, q)| json!({ "variantId": v.to_string(), "locationId": l.to_string(), "quantity": q })).collect();
        let held = Value::Array(held);
        exec_c(ctx, r#"update "return_request" set "held_stock" = $1, "held_until" = $2, "updated_at" = $3 where "return_request"."id" = $4"#, &[&held, &until, &now(), &id]).await?;
    }
    let sent = crate::rpc::iso(&now());
    let offer = json!({
        "choice": choice,
        "variantId": if choice == "variant" { variant.map(|v| Value::String(v.to_string())).unwrap_or(Value::Null) } else { Value::Null },
        "expectedOn": if choice == "wait" { expected.map(Value::String).unwrap_or(Value::Null) } else { Value::Null },
        "sentAt": sent,
        "answer": Value::Null,
        "answeredAt": Value::Null,
    });
    exec_c(ctx, r#"update "return_request" set "offer" = $1, "updated_at" = $2 where "return_request"."id" = $3"#, &[&offer, &now(), &id]).await?;
    let out = return_row(ctx, id).await?;
    record_change(ctx, "aftercare.offer", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls() {
        assert!(plain_url("https://cdn.example.com/a/b.jpg?x=1"));
        assert!(plain_url("http://localhost:3000/x"));
        assert!(!plain_url("ftp://x.com/a"));
        assert!(!plain_url("https://exa mple.com"));
        assert!(!plain_url("https://"));
    }

    #[test]
    fn dates() {
        assert!(iso_date("2026-02-28"));
        assert!(iso_date("2024-02-29"));
        assert!(!iso_date("2026-02-29"));
        assert!(!iso_date("2026-2-01"));
        assert!(!iso_date("+2026-02-01"));
    }

    #[test]
    fn inputs() {
        let o = json!({ "note": "  hi  ", "bad": 3, "p": "clicks" });
        let o = o.as_object().unwrap();
        assert_eq!(text_of(o, "note", 1000).ok().flatten().as_deref(), Some("hi"));
        assert!(text_of(o, "note", 1).is_err());
        assert!(text_of(o, "bad", 10).is_err());
        assert_eq!(text_of(o, "none", 10).ok().flatten(), None);
        assert_eq!(enum_of(o, "p", &WARRANTY_PROBLEMS).ok().as_deref(), Some("clicks"));
        assert!(enum_of(o, "note", &WARRANTY_PROBLEMS).is_err());
        let p = json!({ "photos": ["https://a.com/1", "https://a.com/2", "https://a.com/3", "https://a.com/4", "https://a.com/5"] });
        assert!(photos_of(p.as_object().unwrap()).is_err());
        let p = json!({ "photos": ["https://a.com/1"], "videoUrl": null });
        assert_eq!(photos_of(p.as_object().unwrap()).ok().map(|v| v.len()), Some(1));
        assert_eq!(video_of(p.as_object().unwrap()).ok().flatten(), None);
    }

    #[test]
    fn routes() {
        for (p, s) in ROUTES {
            assert!(p.starts_with("aftercare."));
            assert_eq!(s.required, Some("orders.write"));
            assert!(s.write);
        }
    }
}
