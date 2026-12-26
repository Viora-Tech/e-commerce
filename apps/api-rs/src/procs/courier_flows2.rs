//! Courier flows round 2: Create pickup (`shipments.schedulePickup`), the manifest
//! (`shipments.createManifest`), an inbound shipment's arrival date read from its carrier
//! (`inboundShipments.track`), how a return comes back (`returns.arrangePickup`) and the courier
//! booking's refusals (`orders.createShipment`).
//!
//! Sources: api services/shipments-operations.service.ts (`schedulePickupForStore`,
//! `createManifestForStore`, `pickupPlaceName`), services/courier-pickup.ts, core
//! shipping/pickup.ts (`schedulePickup`, `createManifest`, `freeForPickup`, `attachToPickup`),
//! services/inbound-tracking.service.ts, core inventory/inbound-tracking.ts,
//! services/returns.service.ts (`arrange`, `run`), core returns/service.ts
//! (`arrangeReturnPickup`, `lockReturn`, `expect`, `setReturn`), services/shipping.service.ts
//! (`bookShipment`).
//!
//! Nothing hands back once a courier was asked (`courier_core::changing`).
//! Handed back to TS: a
//! manifest with no parcels (a plain Error), and the booking itself (`createShipmentForOrder`:
//! insurance, customs, labels, invoice number, serials). A return collected by a courier is in
//! courier_flows3 (`return_courier_pickup`).

use super::courier_core::{self as cc, Courier, CourierErr};
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_d::uid_at;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use uuid::Uuid;

fn precondition(msg: impl Into<String>) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

/// `dayKey(new Date())` in India (UTC+5:30).
fn today() -> String {
    super::kit_batch8::day_key_ist(now().timestamp_millis())
}

fn uuids(v: &Value, key: &str) -> R<Vec<Uuid>> {
    v.get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|x| x.as_str().and_then(|s| s.parse().ok()).ok_or_else(|| back(format!("input: {key}"))))
        .collect()
}

/// `shipment_pickup` columns as drizzle reads them (`scheduled_for` is a `date`: a string).
async fn pickup_cols(ctx: &Ctx<'_>) -> R<String> {
    Ok(returning_list(ctx, "shipment_pickup").await?.replace(r#""scheduled_for" as "scheduledFor""#, r#""scheduled_for"::text as "scheduledFor""#))
}

/// `freeForPickup`: a parcel on no pickup, or still waiting on a pickup whose day has passed.
const FREE_FOR_PICKUP: &str = r#"("shipment"."pickup_id" is null or ("shipment"."status" = 'created' and "shipment"."pickup_id" in (select "id" from "shipment_pickup" where ("shipment_pickup"."store_id" = $1 and "shipment_pickup"."scheduled_for" < $2::text::date))))"#;

/// `attachToPickup`: the free parcels put on the pickup; how many moved.
async fn attach(ctx: &Ctx<'_>, pickup: Uuid, ids: &[Uuid]) -> R<i64> {
    let store = ctx.scope.member.store_id;
    let day = today();
    // rust-api-ok: FREE_FOR_PICKUP is a fixed fragment
    let q = format!(r#"update "shipment" set "pickup_id" = $3, "updated_at" = $4 where ("shipment"."id" = any($5) and "shipment"."store_id" = $1 and {FREE_FOR_PICKUP}) returning "id""#);
    Ok(query_c(ctx, &q, &[&store, &day, &pickup, &now(), &ids]).await?.len() as i64)
}

/// The parcels `freeForPickup` lets on a new pickup.
async fn free_parcels(ctx: &Ctx<'_>, ids: &[Uuid]) -> R<Vec<Uuid>> {
    let store = ctx.scope.member.store_id;
    let day = today();
    // rust-api-ok: FREE_FOR_PICKUP is a fixed fragment
    let q = format!(r#"select "id" from "shipment" where ("shipment"."id" = any($3) and "shipment"."store_id" = $1 and {FREE_FOR_PICKUP})"#);
    Ok(query_c(ctx, &q, &[&store, &day, &ids]).await?.iter().map(|r| r.get(0)).collect())
}

// ---- shipments.schedulePickup --------------------------------------------------------------------

struct Group {
    provider: String,
    place: String,
    ids: Vec<Uuid>,
}

/// `shipments.schedulePickup` (`schedulePickupForStore`).
pub async fn shipments_schedule_pickup(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cf2_schedule_pickup"), &i)?;
    let date = s_at(&input, "date").unwrap_or_default().to_string();
    // The zod refine (today or later) answers with its own issue list: TS says it.
    if date < today() {
        return Err(back("schedulePickup: a past day (zod refine)"));
    }
    let ids = uuids(&input, "shipmentIds")?;
    let settings = cc::shipping_settings(ctx).await?;
    let providers = cc::providers(ctx, false).await?;
    let reg = cc::registry(ctx).await?;
    let rows = query_c(
        ctx,
        r#"select "shipment"."id", "shipment"."provider", "location"."courier_pickup", "shipment"."pickup_location_name", "shipment"."pickup_id" from "shipment" left join "fulfillment_order" on "fulfillment_order"."id" = "shipment"."fulfillment_order_id" left join "location" on "location"."id" = "fulfillment_order"."location_id" where "shipment"."id" = any($1)"#,
        &[&ids],
    )
    .await?;
    let fallback = settings.pointer("/policy/warehouse/name").and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or("Warehouse").to_string();
    // `pickupHeldByCourier`: on a pickup the courier booked itself at booking (RapidShyp).
    let held = |provider: &str, pickup: Option<Uuid>| -> Option<String> {
        pickup?;
        reg.get(provider).filter(|(_, caps)| caps.contains(&"pickup_at_booking")).map(|(label, _)| label.to_string())
    };
    let by_courier = rows.iter().find_map(|r| held(r.get::<_, String>(1).as_str(), r.get(4)));
    let mut groups: Vec<Group> = Vec::new();
    for r in &rows {
        let provider: String = r.get(1);
        let Some(p) = providers.iter().find(|p| p.id() == provider) else { continue };
        if held(&provider, r.get(4)).is_some() {
            continue;
        }
        let booked: Option<String> = r.get(3);
        let pickup: Option<Value> = r.get(2);
        let named = pickup.as_ref().and_then(|v| v.get("pickupName")).and_then(Value::as_str).map(str::to_string);
        let own = p.field("defaultPickupLocationName").and_then(|v| v.as_str().map(str::to_string));
        let place = [booked, named, own].into_iter().flatten().find(|s| !s.is_empty()).unwrap_or_else(|| fallback.clone());
        match groups.iter_mut().find(|g| g.provider == provider && g.place == place) {
            Some(g) => g.ids.push(r.get(0)),
            None => groups.push(Group { provider, place, ids: vec![r.get(0)] }),
        }
    }
    if groups.is_empty() {
        return Err(precondition(match by_courier {
            Some(label) => format!("{label} schedules its own pickup when you book, so these parcels need no pickup here."),
            None => "None of these parcels is with a connected courier.".to_string(),
        }));
    }
    // `localeCompare` and byte order part on punctuation other than `-` (ICU puts `-` below digits
    // and letters, as bytes do).
    if groups.len() > 1 && groups.iter().any(|g| !g.provider.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')) {
        return Err(back("schedulePickup: courier ids with punctuation (localeCompare order)"));
    }
    groups.sort_by(|a, b| a.provider.cmp(&b.provider));
    let mut out = Vec::new();
    let mut asked = false;
    for g in &groups {
        let Some(p) = providers.iter().find(|p| p.id() == g.provider) else { continue };
        out.push(schedule_one(ctx, p.as_ref(), &input, &date, g, &mut asked).await?);
    }
    let out = V::A(out);
    record_change(ctx, "shipments.schedulePickup", &i, &out).await;
    Ok(out)
}

/// `schedulePickup` for one courier and place.
async fn schedule_one(ctx: &Ctx<'_>, provider: &dyn Courier, input: &Value, date: &str, g: &Group, asked: &mut bool) -> R<V> {
    let store = ctx.scope.member.store_id;
    let place = g.place.clone();
    let time_from = s_at(input, "timeFrom").unwrap_or_default().to_string();
    let time_to: Option<String> = s_at(input, "timeTo").map(str::to_string);
    let join: Option<Uuid> = input.get("joinPickupId").and_then(Value::as_str).and_then(|s| s.parse().ok());
    super::courier_flows1::lock_courier(ctx, &format!("pickup:{}", provider.id())).await?;
    let cols = pickup_cols(ctx).await?;
    let per_parcel = provider.field("pickupPerParcel").and_then(|v| v.as_bool()).unwrap_or(false);
    let mut ids = g.ids.clone();
    if per_parcel {
        let free = free_parcels(ctx, &ids).await?;
        if free.is_empty() {
            // `pickupOfShipments`: the pickup they are already on (the latest), answered without
            // asking the courier; none found, the parcels as given go on.
            // rust-api-ok: the column list is built from the table's own columns
            let q = format!(r#"select {cols} from "shipment_pickup" where "shipment_pickup"."id" = (select "shipment_pickup"."id" from "shipment" inner join "shipment_pickup" on "shipment_pickup"."id" = "shipment"."pickup_id" where ("shipment"."store_id" = $1 and "shipment"."id" = any($2)) order by "shipment_pickup"."created_at" desc limit 1)"#);
            if let Some(booked) = query_opt_c(ctx, &q, &[&store, &ids]).await? {
                return Ok(row_v(&booked));
            }
        } else {
            ids = free;
        }
    }
    if !per_parcel {
        let open = match join {
            Some(j) => {
                // rust-api-ok: the column list is built from the table's own columns
                let q = format!(r#"select {cols} from "shipment_pickup" where ("shipment_pickup"."store_id" = $1 and "shipment_pickup"."provider" = $2 and "shipment_pickup"."status" = 'scheduled' and "shipment_pickup"."id" = $3) limit 1"#);
                query_opt_c(ctx, &q, &[&store, &provider.id(), &j]).await?
            }
            None => {
                // rust-api-ok: the column list is built from the table's own columns
                let q = format!(r#"select {cols} from "shipment_pickup" where ("shipment_pickup"."store_id" = $1 and "shipment_pickup"."provider" = $2 and "shipment_pickup"."status" = 'scheduled' and "shipment_pickup"."scheduled_for" = $3::text::date and "shipment_pickup"."pickup_location_name" = $4) limit 1"#);
                query_opt_c(ctx, &q, &[&store, &provider.id(), &date, &place]).await?
            }
        };
        if let Some(open) = open {
            let open_id: Uuid = open.get("id");
            let count: i32 = open.get("expectedPackageCount");
            let attached = attach(ctx, open_id, &ids).await?;
            let total = (count as i64 + attached) as i32;
            // rust-api-ok: the column list is built from the table's own columns
            let q = format!(r#"update "shipment_pickup" set "expected_package_count" = $1, "updated_at" = $2 where "shipment_pickup"."id" = $3 returning {cols}"#);
            let joined = query_opt_c(ctx, &q, &[&total, &now(), &open_id]).await?;
            return Ok(row_v(joined.as_ref().unwrap_or(&open)));
        }
    }
    let mut provider_ref: Option<String> = None;
    let mut status = "requested";
    let mut error: Option<String> = None;
    let mut sent_now = false;
    if provider.has("schedulePickup") {
        let mut req = Map::new();
        req.insert("pickupLocationName".into(), json!(place));
        req.insert("date".into(), json!(date));
        req.insert("timeFrom".into(), json!(time_from));
        if let Some(t) = &time_to {
            req.insert("timeTo".into(), json!(t));
        }
        req.insert("expectedPackageCount".into(), json!(ids.len()));
        if per_parcel {
            let parcels: Vec<Value> = query_c(ctx, r#"select "waybill", "provider_ref" from "shipment" where ("shipment"."store_id" = $1 and "shipment"."id" = any($2))"#, &[&store, &ids])
                .await?
                .iter()
                .map(|r| json!({ "waybill": r.get::<_, String>(0), "providerRef": r.get::<_, Option<String>>(1) }))
                .collect();
            req.insert("parcels".into(), Value::Array(parcels));
        }
        let answer = cc::changing(provider.schedule_pickup(&Value::Object(req))).await;
        sent_now = !matches!(answer, Err(CourierErr::Port(_)));
        match answer {
            Ok(r) => {
                // The courier already took the pickup: from here nothing hands back.
                let changes: Vec<(String, String)> = match r.get("awbChanges") {
                    None | Some(Value::Null) => vec![],
                    Some(Value::Array(a)) => a
                        .iter()
                        .map(|c| (c.get("from").and_then(Value::as_str).unwrap_or_default().to_string(), c.get("to").and_then(Value::as_str).unwrap_or_default().to_string()))
                        .collect(),
                    Some(_) => vec![],
                };
                for (from, to) in changes {
                    move_to_courier_awb(ctx, provider, &ids, &from, &to).await?;
                }
                provider_ref = r.get("providerPickupId").and_then(|v| match v {
                    Value::String(s) => Some(s.clone()),
                    Value::Null => None,
                    other => Some(other.to_string()),
                });
                status = "scheduled";
            }
            // Nothing was sent to this courier, but an earlier one already took its pickup: no
            // hand-back now (TS would ask that one again), the pickup is saved as failed.
            Err(CourierErr::Port(why)) if *asked => {
                status = "failed";
                error = Some(format!("This pickup could not be asked here ({why}). Try it again on its own."));
            }
            Err(CourierErr::Port(why)) => return Err(back(why)),
            Err(CourierErr::Courier { message, .. }) => {
                status = "failed";
                error = Some(message);
            }
            Err(CourierErr::Plain(m)) => {
                status = "failed";
                error = Some(m);
            }
        }
    }
    if sent_now {
        *asked = true;
    }
    let count = ids.len() as i32;
    let place_v: Option<&str> = if place.is_empty() { None } else { Some(place.as_str()) };
    let q = format!(
        // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments
        r#"insert into "shipment_pickup" ("id", "store_id", "provider", "scheduled_for", "time_from", "time_to", "expected_package_count", "pickup_location_name", "status", "provider_ref", "error") values ({NEW_ID_SQL}, $1, $2, $3::text::date, $4, $5, $6, $7, $8, $9, $10) returning {cols}"#
    );
    let row = query_opt_c(ctx, &q, &[&store, &provider.id(), &date, &time_from, &time_to, &count, &place_v, &status, &provider_ref, &error])
        .await?
        .ok_or_else(|| cc::refusal("could not record the pickup"))?;
    if status != "failed" {
        attach(ctx, row.get("id"), &ids).await?;
    }
    Ok(row_v(&row))
}

/// `moveShipmentToCourierAwb`: the courier put a parcel on a new AWB while taking the pickup.
async fn move_to_courier_awb(ctx: &Ctx<'_>, provider: &dyn Courier, ids: &[Uuid], from: &str, to: &str) -> R<bool> {
    let js = |s: &str| super::mo_values::js_trim(s).to_string();
    let (from, to) = (js(from), js(to));
    if from.is_empty() || to.is_empty() || from == to {
        return Ok(false);
    }
    let store = ctx.scope.member.store_id;
    let row = query_opt_c(
        ctx,
        r#"select "id", "order_id" from "shipment" where ("shipment"."store_id" = $1 and "shipment"."provider" = $2 and "shipment"."waybill" = $3) limit 1"#,
        &[&store, &provider.id(), &from],
    )
    .await?;
    let Some(row) = row else { return Ok(false) };
    let (sid, order): (Uuid, Uuid) = (row.get(0), row.get(1));
    if !ids.contains(&sid) {
        return Ok(false);
    }
    let taken = query_opt_c(
        ctx,
        r#"select "id" from "shipment" where ("shipment"."provider" = $1 and "shipment"."waybill" = $2 and "shipment"."id" <> $3) limit 1"#,
        &[&provider.id(), &to, &sid],
    )
    .await?;
    let courier = provider.label();
    if taken.is_some() {
        let body = format!("{courier} says AWB {from} is now {to}, but {to} is already on another shipment here. Check both in {courier}'s panel.");
        super::kit_writes_orders3::order_note(ctx, order, &body, Some("system")).await?;
        return Ok(false);
    }
    exec_c(ctx, r#"update "shipment" set "waybill" = $1, "tracking" = null, "tracking_url" = null, "updated_at" = $2 where "shipment"."id" = $3"#, &[&to, &now(), &sid]).await?;
    let body = format!("{courier} changed AWB from {from} to {to}. Tracking now follows {to}.");
    super::kit_writes_orders3::order_note(ctx, order, &body, Some("system")).await?;
    Ok(true)
}

// ---- shipments.createManifest --------------------------------------------------------------------

/// `shipments.createManifest` (`createManifestForStore` → `createManifest`).
pub async fn shipments_create_manifest(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cf2_manifest"), &i)?;
    let store = ctx.scope.member.store_id;
    let pickup: Option<Uuid> = input.get("pickupId").and_then(Value::as_str).and_then(|s| s.parse().ok());
    let given = uuids(&input, "shipmentIds")?;
    let of = match pickup {
        Some(p) => query_opt_c(ctx, r#"select "provider" from "shipment" where "shipment"."pickup_id" = $1 limit 1"#, &[&p]).await?,
        None => query_opt_c(ctx, r#"select "provider" from "shipment" where "shipment"."id" = any($1) limit 1"#, &[&given]).await?,
    };
    let provider = match of {
        Some(of) => {
            let provider_id: String = of.get(0);
            cc::connected(ctx, &provider_id).await?.ok_or_else(|| precondition(format!("Courier {provider_id} is no longer enabled.")))?
        }
        // `requireProvider` → `primaryShippingProvider`: the first active courier that serves India,
        // else the first active one.
        None => {
            let mut active = cc::providers(ctx, true).await?;
            let domestic = active.iter().position(|p| matches!(p.field("coverage"), None | Some(Value::Null)) || p.field("coverage").as_ref().and_then(Value::as_str).is_some_and(|c| c == "both" || c == "domestic"));
            match domestic.or(if active.is_empty() { None } else { Some(0) }) {
                Some(n) => active.swap_remove(n),
                None => return Err(precondition("Connect a courier in Apps, or switch one on, first.")),
            }
        }
    };
    let ids: Vec<Uuid> = match pickup {
        Some(p) => query_c(ctx, r#"select "id" from "shipment" where ("shipment"."pickup_id" = $1 and "shipment"."store_id" = $2)"#, &[&p, &store]).await?.iter().map(|r| r.get(0)).collect(),
        None => given,
    };
    if ids.is_empty() {
        return Err(back("createManifest: no shipments to manifest (a plain Error)"));
    }
    let cols = returning_list(ctx, "shipment_manifest").await?;
    // rust-api-ok: NEW_ID_SQL and the column list are fixed fragments
    let q = format!(r#"insert into "shipment_manifest" ("id", "store_id", "provider", "pickup_id", "shipment_ids") values ({NEW_ID_SQL}, $1, $2, $3, $4) returning {cols}"#);
    let row = query_opt_c(ctx, &q, &[&store, &provider.id(), &pickup, &ids]).await?.ok_or_else(|| back("could not record the manifest"))?;
    let out = row_v(&row);
    record_change(ctx, "shipments.createManifest", &i, &out).await;
    Ok(out)
}

// ---- inboundShipments.track ----------------------------------------------------------------------

/// `inboundTrackingCourier`: the courier app that tracks an inbound carrier.
fn inbound_courier(carrier: Option<&str>) -> Option<&'static str> {
    match carrier? {
        "fedex" => Some("fedex"),
        "dhl" => Some("dhl-express"),
        "bluedart" => Some("bluedart"),
        "delhivery" => Some("delhivery"),
        _ => None,
    }
}

/// `inboundShipments.track` (`refreshInboundTracking`).
pub async fn inbound_shipments_track(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cf2_id"), &i)?;
    let id = uid_at(&input, "id")?;
    let row = query_opt_c(ctx, r#"select "carrier", "tracking_number", "expected_at"::text from "inbound_shipment" where "inbound_shipment"."id" = $1"#, &[&id]).await?;
    let carrier: Option<String> = row.as_ref().and_then(|r| r.get(0));
    let fail = |reason: &str, carrier: &Option<String>| {
        V::obj().set("ok", V::Bool(false)).set("reason", V::S(reason.into())).set("carrier", carrier.clone().map_or(V::Null, V::S)).build()
    };
    let number: Option<String> = row.as_ref().and_then(|r| r.get(1)).filter(|s: &String| !s.is_empty());
    let out = 'out: {
        let (Some(row), Some(number)) = (row.as_ref(), number) else { break 'out fail("no_number", &carrier) };
        let Some(courier) = inbound_courier(carrier.as_deref()) else { break 'out fail("unsupported", &carrier) };
        let Some(provider) = cc::connected(ctx, courier).await? else { break 'out fail("not_connected", &carrier) };
        match provider.track(&number).await {
            Ok(t) => {
                let typed: Option<String> = row.get(2);
                let expected: Option<String> = match t.get("expectedDate") {
                    Some(Value::String(s)) => Some(s.clone()),
                    None | Some(Value::Null) => typed,
                    Some(_) => return Err(back("inbound track: an expected date that is not a string")),
                };
                let at = now();
                exec_c(ctx, r#"update "inbound_shipment" set "expected_at" = $1::text::date, "tracked_at" = $2, "updated_at" = $2 where "inbound_shipment"."id" = $3"#, &[&expected, &at, &id]).await?;
                V::obj()
                    .set("ok", V::Bool(true))
                    .set("expectedAt", expected.map_or(V::Null, V::S))
                    .set("delivered", V::Bool(t.get("status").and_then(Value::as_str) == Some("delivered")))
                    .build()
            }
            Err(CourierErr::Port(why)) => return Err(back(why)),
            Err(_) => fail("failed", &carrier),
        }
    };
    record_change(ctx, "inboundShipments.track", &i, &out).await;
    Ok(out)
}

// ---- returns.arrangePickup -----------------------------------------------------------------------

/// `returns.arrangePickup` (`arrangeStoreReturnPickup` → `arrange`): the shopper sends it back,
/// or "decide later". A courier collecting it hands back after the refusals.
pub async fn returns_arrange_pickup(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cf2_arrange_pickup"), &i)?;
    let id = uid_at(&input, "id")?;
    let method = input.pointer("/pickup/method").and_then(Value::as_str).unwrap_or_default().to_string();
    let out = match method.as_str() {
        "later" => V::Null,
        "customer" => arrange(ctx, id, None).await?,
        _ => {
            let want = input.pointer("/pickup/providerId").and_then(Value::as_str).unwrap_or_default().to_string();
            let provider = cc::providers(ctx, true).await?.into_iter().find(|p| p.id() == want);
            let Some(provider) = provider else { return Err(precondition("That courier is not connected, or it is switched off.")) };
            arrange(ctx, id, Some(provider.as_ref())).await?
        }
    };
    record_change(ctx, "returns.arrangePickup", &i, &out).await;
    Ok(out)
}

/// `arrangeReturnPickup`; refusals are the 400 `run` makes of a `CommerceError`.
async fn arrange(ctx: &Ctx<'_>, id: Uuid, provider: Option<&dyn Courier>) -> R<V> {
    let r = query_opt_c(ctx, r#"select "number", "status" from "return_request" where "return_request"."id" = $1 for update"#, &[&id])
        .await?
        .ok_or_else(|| cc::refusal("Return not found"))?;
    let (number, status): (i32, String) = (r.get(0), r.get(1));
    if status != "approved" {
        return Err(cc::refusal(format!("Return R-{number} is {}, so it can not be sent back yet.", status.replacen('_', " ", 1))));
    }
    let Some(provider) = provider else {
        let cols = returning_list(ctx, "return_request").await?;
        let at = now();
        // rust-api-ok: the column list is built from the table's own columns
        let q = format!(r#"update "return_request" set "status" = 'in_transit', "pickup_method" = 'customer', "pickup_arranged_at" = $1, "updated_at" = $1 where "return_request"."id" = $2 returning {cols}"#);
        let row = query_opt_c(ctx, &q, &[&at, &id]).await?.ok_or_else(|| cc::refusal("Return not found"))?;
        return Ok(row_v(&row));
    };
    if !provider.has("createReturnPickup") {
        return Err(cc::refusal(format!("{} can not collect returns.", provider.label())));
    }
    super::courier_flows3::return_courier_pickup(ctx, id, provider, number).await
}

// ---- orders.createShipment -----------------------------------------------------------------------

/// `orders.createShipment` (`bookShipment`): the order checks and the courier choice's refusals
/// answer here; the booking (`createShipmentForOrder`) hands back.
pub async fn orders_create_shipment(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cf2_create_shipment"), &i)?;
    let order = uid_at(&input, "orderId")?;
    super::kit_writes_orders4::not_imported(ctx, order).await?;
    let settings = cc::shipping_settings(ctx).await?;
    match input.get("providerId").and_then(Value::as_str) {
        Some(pid) => {
            if cc::by_id(ctx, pid, true).await?.is_none() {
                let inactive = settings.get("inactive").and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str() == Some(pid)));
                return Err(precondition(if inactive {
                    let (label, _) = cc::capabilities(ctx, pid).await?;
                    format!("{} is switched off. Pick another courier, or switch it on first.", label.unwrap_or_else(|| pid.to_string()))
                } else {
                    format!("Courier {pid} is no longer connected. Pick another one.")
                }));
            }
        }
        None => {
            if cc::providers(ctx, true).await?.is_empty() {
                return Err(precondition("Enable a courier in Settings › Shipping first."));
            }
        }
    }
    let out = super::courier_booking::book_shipment(ctx, input.get("providerId").and_then(Value::as_str), order, &input).await?;
    record_change(ctx, "orders.createShipment", &i, &out).await;
    Ok(out)
}
