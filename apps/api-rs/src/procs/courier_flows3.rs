//! Courier flows round 3: sending an order to a courier's panel again (`orders.retryCourierPush`),
//! a courier collecting a return (`returns.arrangePickup`, the courier branch) and the label
//! route's refusal (`shipments.label`).
//!
//! Sources: api services/courier-push.service.ts (`retryCourierPushForOrder`), core
//! shipping/order-push.ts (`retryCourierOrder`, `pushOrderTo`, `pushInputFor`), shipping
//! coverage.ts (`servesDestination`, `isDomesticCountry`), core returns/service.ts
//! (`arrangeReturnPickup`, `returnPickupLocation`, `setReturn`), core returns/notify.ts
//! (`announceLatePickup`), core shipping/parcel.ts (`resolveParcelWeightGrams`), core
//! shipping/settings.ts (`defaultBoxPreset`), api services/shipping.service.ts
//! (`shipmentLabelFile`).
//!
//! Every branch that hands back is decided before the courier is asked (`courier_core::changing`).

use super::courier_core::{self as cc, Courier, CourierErr};
use super::courier_js::{js_num_str, js_num_value, js_trim};
use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_d::uid_at;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use serde_json::{json, Map, Value};
use uuid::Uuid;

/// `ASSUMED_WEIGHT_GRAMS` (@commerce/shipping).
const ASSUMED_WEIGHT_GRAMS: i64 = 500;

/// A string at a JSON path, "" when absent (parsed shipping settings always carry these).
fn s_of<'a>(v: &'a Value, path: &[&str]) -> &'a str {
    let mut cur = v;
    for k in path {
        match cur.get(k) {
            Some(x) => cur = x,
            None => return "",
        }
    }
    cur.as_str().unwrap_or("")
}

/// `isDomesticCountry`.
fn is_domestic(country: &str) -> bool {
    let c = js_trim(country).to_uppercase();
    c.is_empty() || c == "IN" || c == "IND" || c == "INDIA"
}

/// `servesDestination(provider, country)`.
fn serves_destination(provider: &dyn Courier, country: &str) -> R<bool> {
    let coverage = match provider.field("coverage") {
        None | Some(Value::Null) => "domestic".to_string(),
        Some(Value::String(s)) => s,
        Some(_) => return Err(back("servesDestination: coverage is not text")),
    };
    if coverage == "both" {
        return Ok(true);
    }
    Ok(if is_domestic(country) { coverage == "domestic" } else { coverage == "international" })
}

/// `[title, variantTitle !== 'Default' ? variantTitle : null].filter(Boolean).join(' / ')`.
fn line_title(title: &str, variant: Option<&str>) -> String {
    let mut parts: Vec<&str> = Vec::new();
    if !title.is_empty() {
        parts.push(title);
    }
    if let Some(v) = variant.filter(|v| *v != "Default" && !v.is_empty()) {
        parts.push(v);
    }
    parts.join(" / ")
}

/// `message.slice(0, 500)` in UTF-16 units; a cut surrogate becomes U+FFFD as Node writes it.
fn slice500(s: &str) -> String {
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() <= 500 {
        return s.to_string();
    }
    String::from_utf16_lossy(&units[..500])
}

/// A courier answer's value as node-postgres sends it into a text column: `None` = undefined
/// (drizzle leaves the column out of the update), `Some(None)` = null.
fn pg_text(v: Option<&Value>) -> Option<Option<String>> {
    Some(match v? {
        Value::Null => None,
        Value::String(s) => Some(s.clone()),
        Value::Bool(b) => Some(b.to_string()),
        Value::Number(n) => Some(js_num_str(n.as_f64().unwrap_or(f64::NAN)).unwrap_or_else(|_| n.to_string())),
        other => Some(other.to_string()),
    })
}

// ---- orders.retryCourierPush ---------------------------------------------------------------------

/// `orders.retryCourierPush` (`retryCourierPushForOrder`): the failed row goes and the order is
/// sent to the courier's panel again (`pushOrderTo`).
pub async fn orders_retry_courier_push(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cf3_retry_push"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let pid = s_at(&input, "provider").unwrap_or_default().to_string();
    let store = ctx.scope.member.store_id;
    let name: Option<String> = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&store]).await?.and_then(|r| r.get(0));
    let store_name = name.unwrap_or_default();
    let settings = cc::shipping_settings(ctx).await?;
    let inactive = settings.get("inactive").and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str() == Some(pid.as_str())));
    if inactive {
        return Err(cc::refusal("That courier is switched off. Switch it on first."));
    }
    let Some(provider) = cc::by_id(ctx, &pid, true).await? else { return Err(cc::refusal("That courier is not connected")) };
    if !provider.has("pushOrder") {
        return Err(cc::refusal("This courier no longer gets orders in advance. Book the order from Ship instead."));
    }
    // `retryCourierOrder`.
    exec_c(
        ctx,
        r#"delete from "courier_order" where ("courier_order"."order_id" = $1 and "courier_order"."provider" = $2 and "courier_order"."status" = 'failed')"#,
        &[&order, &pid],
    )
    .await?;
    let sent = push_order_to(ctx, provider.as_ref(), order, &settings, &store_name).await?;
    let out = V::obj().set("sent", V::Bool(sent == Some(true))).build();
    record_change(ctx, "orders.retryCourierPush", &i, &out).await;
    Ok(out)
}

/// `pushInputFor`: the order as a `CreateShipmentInput`, or None when there is nothing to send.
async fn push_input_for(ctx: &Ctx<'_>, order: Uuid, settings: &Value, store_name: &str) -> R<Option<Value>> {
    let o = query_opt_c(
        ctx,
        r#"select "order"."id", "order"."number", "order"."total_paise", "order"."payment_method", "order"."phone", "address"."name", "address"."line1", "address"."line2", "address"."city", "address"."state_code", "address"."pincode", "address"."country", "address"."phone" from "order" inner join "address" on "address"."id" = "order"."shipping_address_id" where "order"."id" = $1"#,
        &[&order],
    )
    .await?;
    let Some(o) = o else { return Ok(None) };
    let lines = query_c(
        ctx,
        r#"select "order_line"."title", "order_line"."variant_title", "order_line"."quantity", "order_line"."unit_price_paise", "variant"."weight_grams", "variant"."sku" from "order_line" left join "variant" on "variant"."id" = "order_line"."variant_id" where ("order_line"."order_id" = $1 and "order_line"."gift_card" = $2 and "order_line"."requires_shipping" = $3)"#,
        &[&order, &false, &true],
    )
    .await?;
    if lines.is_empty() {
        return Ok(None);
    }
    let mut weighed: i64 = 0;
    let mut out_lines = Vec::new();
    for l in &lines {
        let title: String = l.get(0);
        let variant: Option<String> = l.get(1);
        let quantity: i32 = l.get(2);
        let unit: i32 = l.get(3);
        let weight: Option<i32> = l.get(4);
        let sku: Option<String> = l.get(5);
        weighed += i64::from(weight.unwrap_or(0)) * i64::from(quantity);
        let mut m = Map::new();
        m.insert("title".into(), json!(line_title(&title, variant.as_deref())));
        m.insert("quantity".into(), json!(quantity));
        m.insert("unitPricePaise".into(), json!(unit));
        if let Some(s) = sku {
            m.insert("sku".into(), json!(s));
        }
        out_lines.push(Value::Object(m));
    }
    let id: Uuid = o.get(0);
    let number: i32 = o.get(1);
    let total: i32 = o.get(2);
    let method: Option<String> = o.get(3);
    let order_phone: Option<String> = o.get(4);
    let line2: Option<String> = o.get(7);
    let country: String = o.get(11);
    let addr_phone: String = o.get(12);
    let mut to = Map::new();
    to.insert("name".into(), json!(o.get::<_, String>(5)));
    to.insert("line1".into(), json!(o.get::<_, String>(6)));
    if let Some(l2) = line2 {
        to.insert("line2".into(), json!(l2));
    }
    to.insert("city".into(), json!(o.get::<_, String>(8)));
    to.insert("state".into(), json!(o.get::<_, String>(9)));
    to.insert("pincode".into(), json!(o.get::<_, String>(10)));
    to.insert("country".into(), json!(if is_domestic(&country) { "India".to_string() } else { country }));
    let phone = if !addr_phone.is_empty() { addr_phone } else { order_phone.filter(|p| !p.is_empty()).unwrap_or_default() };
    to.insert("phone".into(), json!(phone));
    let w = |k: &str| s_of(settings, &["policy", "warehouse", k]).to_string();
    let mut from = Map::new();
    let wname = w("name");
    from.insert("name".into(), json!(if wname.is_empty() { store_name.to_string() } else { wname }));
    from.insert("line1".into(), json!(w("line1")));
    let wl2 = w("line2");
    if !wl2.is_empty() {
        from.insert("line2".into(), json!(wl2));
    }
    from.insert("city".into(), json!(w("city")));
    from.insert("state".into(), json!(w("state")));
    from.insert("pincode".into(), json!(s_of(settings, &["policy", "originPincode"])));
    from.insert("country".into(), json!("India"));
    from.insert("phone".into(), json!(w("phone")));
    let cod = method.as_deref() == Some("cod");
    let mut m = Map::new();
    m.insert("orderId".into(), json!(id.to_string()));
    m.insert("orderNumber".into(), json!(number));
    m.insert("to".into(), Value::Object(to));
    m.insert("from".into(), Value::Object(from));
    m.insert("lines".into(), Value::Array(out_lines));
    m.insert("paymentMode".into(), json!(if cod { "cod" } else { "prepaid" }));
    m.insert("codAmountPaise".into(), json!(if cod { total } else { 0 }));
    m.insert("valuePaise".into(), json!(total));
    m.insert("weightGrams".into(), json!(if weighed > 0 { weighed } else { ASSUMED_WEIGHT_GRAMS }));
    Ok(Some(Value::Object(m)))
}

/// `pushOrderTo`: true when sent, false when the courier refused, None when nothing to send.
async fn push_order_to(ctx: &Ctx<'_>, provider: &dyn Courier, order: Uuid, settings: &Value, store_name: &str) -> R<Option<bool>> {
    if !provider.has("pushOrder") {
        return Ok(None);
    }
    let Some(input) = push_input_for(ctx, order, settings, store_name).await? else { return Ok(None) };
    let country = input.pointer("/to/country").and_then(Value::as_str).unwrap_or_default().to_string();
    if !serves_destination(provider, &country)? {
        return Ok(None);
    }
    let (result, error): (Option<Value>, Option<String>) = match cc::changing(provider.push_order(&input)).await {
        Ok(r) => (Some(r), None),
        // Nothing was sent: TS has this branch, api-rs does not.
        Err(CourierErr::Port(why)) => return Err(back(why)),
        Err(CourierErr::Courier { message, .. }) => (None, Some(slice500(&message))),
        Err(CourierErr::Plain(m)) => (None, Some(slice500(&m))),
    };
    // The courier was asked: from here nothing hands back.
    let text = |k: &str| -> Option<String> { result.as_ref().and_then(|r| pg_text(r.get(k))).flatten() };
    let (ext_order, ext_ship) = (text("externalOrderId"), text("externalShipmentId"));
    let status = if result.is_some() { "pushed" } else { "failed" };
    exec_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment
        &format!(r#"insert into "courier_order" ("id", "store_id", "order_id", "provider", "external_order_id", "external_shipment_id", "status", "error") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7) on conflict do nothing"#),
        &[&ctx.scope.member.store_id, &order, &provider.id(), &ext_order, &ext_ship, &status, &error],
    )
    .await?;
    Ok(Some(result.is_some()))
}

// ---- returns.arrangePickup: a courier collects it -------------------------------------------------

/// `returnPickupLocation`: where most of the return's value left from.
async fn return_pickup_location(ctx: &Ctx<'_>, id: Uuid) -> R<Option<Uuid>> {
    let lines = query_c(
        ctx,
        r#"select "return_request_line"."order_line_id", "return_request_line"."quantity", "order_line"."unit_price_paise" from "return_request_line" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = $1"#,
        &[&id],
    )
    .await?;
    let mut value: Vec<(Uuid, i64)> = Vec::new();
    for l in &lines {
        let (line, q, unit): (Uuid, i32, i32) = (l.get(0), l.get(1), l.get(2));
        let Some(at) = super::kit_writes_orders2::line_location(ctx, line).await? else { continue };
        let add = i64::from(q) * i64::from(unit);
        match value.iter_mut().find(|(k, _)| *k == at) {
            Some(slot) => slot.1 += add,
            None => value.push((at, add)),
        }
    }
    // `b[1] - a[1] || a[0].localeCompare(b[0])`: lowercase uuids sort the same by bytes.
    value.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.to_string().cmp(&b.0.to_string())));
    Ok(value.first().map(|v| v.0))
}

/// `resolveParcelWeightGrams(lines, packingGrams)`.
fn parcel_weight(lines: &[(i32, Option<i32>)], packing: i64) -> i64 {
    let packing = packing.max(0);
    if !lines.is_empty() && lines.iter().all(|(q, w)| w.is_some() && *q > 0) {
        let grams: i64 = lines.iter().map(|(q, w)| i64::from(*q) * i64::from(w.unwrap_or(0))).sum();
        if grams >= 1 {
            return grams + packing;
        }
    }
    ASSUMED_WEIGHT_GRAMS + packing
}

/// `defaultBoxPreset(settings)`.
fn default_box(settings: &Value) -> Option<&Value> {
    let presets = settings.get("boxPresets").and_then(Value::as_array)?;
    presets.iter().find(|b| b.get("isDefault").and_then(Value::as_bool) == Some(true)).or_else(|| presets.first())
}

/// The courier branch of `arrangeReturnPickup` (after the lock, the status check and the
/// `createReturnPickup` check): the pickup booked, the return on its way, `announceLatePickup`.
/// Refusals are the 400 `run` makes of a `CommerceError` or a `CourierError`.
pub(super) async fn return_courier_pickup(ctx: &Ctx<'_>, id: Uuid, provider: &dyn Courier, number: i32) -> R<V> {
    let store = ctx.scope.member.store_id;
    let r = query_opt_c(ctx, r#"select "order_id", "address_id" from "return_request" where "return_request"."id" = $1"#, &[&id])
        .await?
        .ok_or_else(|| cc::refusal("Return not found"))?;
    let (order_id, address_id): (Uuid, Option<Uuid>) = (r.get(0), r.get(1));
    let no_address = || cc::refusal("This order has no address to collect from.");
    let o = query_opt_c(ctx, r#"select "number", "shipping_address_id", "tax_origin" from "order" where "order"."id" = $1"#, &[&order_id]).await?;
    let Some(o) = o else { return Err(no_address()) };
    let order_number: i32 = o.get(0);
    let ship_addr: Option<Uuid> = o.get(1);
    let tax_origin: Option<Value> = o.get(2);
    let Some(from_id) = address_id.or(ship_addr) else { return Err(no_address()) };
    let from = query_opt_c(ctx, r#"select "name", "line1", "line2", "city", "state_code", "pincode", "country", "phone" from "address" where "address"."id" = $1"#, &[&from_id]).await?;
    let Some(from) = from else { return Err(no_address()) };
    let store_name: Option<String> = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&store]).await?.and_then(|r| r.get(0));
    let store_name = store_name.unwrap_or_default();
    let settings = cc::shipping_settings(ctx).await?;
    let location_id = return_pickup_location(ctx, id).await?;
    let tax_origin = tax_origin.filter(|v| !v.is_null());
    let back_to = super::courier_shipfrom::ship_from_for(
        ctx,
        super::courier_shipfrom::ShipFromArgs { tax_origin: tax_origin.as_ref(), location_id, store_address: false, settings: &settings, store_name: &store_name },
    )
    .await?;
    let lines = query_c(
        ctx,
        r#"select "order_line"."title", "order_line"."variant_title", "order_line"."unit_price_paise", "return_request_line"."quantity", "variant"."weight_grams" from "return_request_line" inner join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" left join "variant" on "variant"."id" = "order_line"."variant_id" where "return_request_line"."return_request_id" = $1"#,
        &[&id],
    )
    .await?;
    let main_box = default_box(&settings).cloned();
    let packing = match main_box.as_ref().and_then(|b| b.get("weightGrams")) {
        None | Some(Value::Null) => 0,
        Some(v) => v.as_i64().ok_or_else(|| back("return pickup: box weight is not a whole number"))?,
    };
    let mut out_lines = Vec::new();
    let mut weighable = Vec::new();
    let mut value: i64 = 0;
    for l in &lines {
        let title: String = l.get(0);
        let variant: Option<String> = l.get(1);
        let unit: i32 = l.get(2);
        let q: i32 = l.get(3);
        let w: Option<i32> = l.get(4);
        out_lines.push(json!({ "title": line_title(&title, variant.as_deref()), "quantity": q, "unitPricePaise": unit }));
        weighable.push((q, w));
        value += i64::from(q) * i64::from(unit);
    }
    let mut fm = Map::new();
    fm.insert("name".into(), json!(from.get::<_, String>(0)));
    fm.insert("line1".into(), json!(from.get::<_, String>(1)));
    if let Some(l2) = from.get::<_, Option<String>>(2) {
        fm.insert("line2".into(), json!(l2));
    }
    fm.insert("city".into(), json!(from.get::<_, String>(3)));
    fm.insert("state".into(), json!(from.get::<_, String>(4)));
    fm.insert("pincode".into(), json!(from.get::<_, String>(5)));
    fm.insert("country".into(), json!(from.get::<_, String>(6)));
    fm.insert("phone".into(), json!(from.get::<_, String>(7)));
    let mut m = Map::new();
    m.insert("returnId".into(), json!(id.to_string()));
    m.insert("reference".into(), json!(format!("R-{number}-{order_number}")));
    m.insert("orderNumber".into(), json!(order_number));
    m.insert("from".into(), Value::Object(fm));
    m.insert("to".into(), back_to.address.clone());
    m.insert("lines".into(), Value::Array(out_lines));
    m.insert("valuePaise".into(), json!(value));
    m.insert("weightGrams".into(), json!(parcel_weight(&weighable, packing)));
    if let Some(b) = &main_box {
        let dim = |k: &str| -> R<Value> {
            let n = b.get(k).and_then(Value::as_f64).ok_or_else(|| back(format!("return pickup: box {k} is not a number")))?;
            js_num_value(n).map_err(|_| back(format!("return pickup: box {k}")))
        };
        m.insert("dimensionsCm".into(), json!({ "length": dim("lengthCm")?, "width": dim("widthCm")?, "height": dim("heightCm")? }));
    }
    let input = Value::Object(m);
    let result = match cc::changing(provider.create_return_pickup(&input)).await {
        Ok(r) => r,
        // Nothing was sent: TS has this branch, api-rs does not.
        Err(CourierErr::Port(why)) => return Err(back(why)),
        Err(e @ CourierErr::Courier { .. }) => return Err(cc::refusal(cc::describe_for_staff(&e))),
        Err(CourierErr::Plain(msg)) => return Err(cc::refusal(msg)),
    };
    // The courier booked the pickup: from here nothing hands back.
    let waybill = pg_text(result.get("waybill"));
    let label = pg_text(result.get("labelUrl")).flatten();
    let set_waybill = waybill.is_some();
    let waybill = waybill.flatten();
    let cols = returning_list(ctx, "return_request").await?;
    let at = now();
    let q = format!(
        // rust-api-ok: the column list is built from the table's own columns
        r#"update "return_request" set "status" = 'in_transit', "pickup_method" = 'courier', "pickup_provider" = $1, "pickup_waybill" = case when $2 then $3 else "return_request"."pickup_waybill" end, "pickup_label_url" = $4, "pickup_arranged_at" = $5, "updated_at" = $5 where "return_request"."id" = $6 returning {cols}"#
    );
    let row = query_opt_c(ctx, &q, &[&provider.id(), &set_waybill, &waybill, &label, &at, &id]).await?.ok_or_else(|| cc::refusal("Return not found"))?;
    announce_late_pickup(ctx, id, order_id).await?;
    Ok(row_v(&row))
}

/// `announceLatePickup`: the approval message again, unless one is still waiting to go out.
async fn announce_late_pickup(ctx: &Ctx<'_>, id: Uuid, order: Uuid) -> R<()> {
    let store = ctx.scope.member.store_id;
    let rid = id.to_string();
    let pending = query_opt_c(
        ctx,
        r#"select "id" from "outbox_event" where ("outbox_event"."store_id" = $1 and "outbox_event"."type" = 'return.approved' and "outbox_event"."dispatched_at" is null and "outbox_event"."payload"->>'returnId' = $2) limit 1"#,
        &[&store, &rid],
    )
    .await?;
    if pending.is_some() {
        return Ok(());
    }
    super::kit_writes_c::outbox(ctx, "return.approved", json!({ "orderId": order.to_string(), "returnId": rid })).await
}

// ---- shipments.label -----------------------------------------------------------------------------

/// `shipments.label` (`shipmentLabelFile`): no shipment answers 404 here; the label file itself
/// (the stored copy, the courier's `getLabel`, the public link) hands back.
pub async fn shipments_label(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_cf2_id"), &i)?;
    let id = uid_at(&input, "id")?;
    let row = query_opt_c(ctx, r#"select 1 from "shipment" where "shipment"."id" = $1"#, &[&id]).await?;
    if row.is_none() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "No label on file for this shipment.")));
    }
    let raw = i.raw().get("id").and_then(Value::as_str).unwrap_or_default().to_string();
    super::files4::shipment_label_file(ctx, &raw).await
}
