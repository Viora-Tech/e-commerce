//! `shipments.prepare` (api services/create-shipment.service.ts `prepareShipments` and core
//! shipping/saved-order.ts `savedCourierOrdersFor`): Create shipment step 1's pre-fill for each
//! order (its open parcels, what is in each and from where, weight and box from the products,
//! payment mode, stock per line), plus the store's couriers, boxes and pickup places.
//!
//! Sources beside it: order/parcel-view.ts `orderParcelsView`, order/fulfillment-hold.ts
//! `heldParcels`, shipping/shipment-cancel.ts `rebookableParcels`, order-detail.service.ts
//! `withThumbnails`, order/parcel-availability.ts `fillAvailability` (part_shipping.rs's
//! `lines_availability`), shipment-choices.ts `deliveryChoiceOf`, settings.ts `defaultBoxPreset`,
//! and the parcel helpers of courier_book.rs. Nothing is written.
//!
//! Hands back: whatever `shipFromFor` (courier_shipfrom.rs) hands back, and a courier api-rs has
//! no adapter for (the couriers list is built from the made providers).
use super::cc;
use crate::procs::courier_book::{self as cb, Line};
use crate::procs::courier_shipfrom::{ship_from_for, ShipFromArgs};
use crate::procs::part_shipping::{lines_availability, Ask};
use crate::procs::{cell, query_c, In, R};
use crate::rpc::V;
use crate::Ctx;
use serde_json::{json, Value};
use std::collections::HashSet;
use uuid::Uuid;

const BULK_MAX: usize = 200;

fn int(v: V) -> i64 {
    match v {
        V::I(x) => x,
        V::F(x) => x as i64,
        _ => 0,
    }
}
fn opt_s(v: V) -> Option<String> {
    match v {
        V::S(s) => Some(s),
        _ => None,
    }
}
fn s_or_null(v: &Option<String>) -> V {
    v.clone().map_or(V::Null, V::S)
}
fn js(x: f64) -> V {
    if x.fract() == 0.0 && x.abs() < 9.0e15 {
        V::I(x as i64)
    } else {
        V::F(x)
    }
}

/// `lineTitle`.
fn line_title(title: Option<&str>, variant: Option<&str>) -> String {
    let t = title.map(crate::procs::courier_js::js_trim).filter(|t| !t.is_empty()).unwrap_or("—");
    let v = variant.map(crate::procs::courier_js::js_trim).filter(|v| !v.is_empty() && *v != "Default" && *v != "Default Title");
    match v {
        Some(v) => format!("{t} / {v}"),
        None => t.to_string(),
    }
}

/// An order line as the TS query + `withThumbnails` give it.
struct OLine {
    id: String,
    order_id: String,
    title: Option<String>,
    variant_title: Option<String>,
    quantity: i64,
    fulfilled: i64,
    unit_price: i64,
    gift_card: bool,
    weight: Option<i32>,
    box_preset: Option<String>,
    dims: (Option<i32>, Option<i32>, Option<i32>),
    sku: Option<String>,
    image_url: Option<String>,
}

fn weighed(picked: &[(&OLine, i64)]) -> Vec<Line> {
    picked
        .iter()
        .map(|(l, q)| Line { quantity: *q as i32, weight: l.weight, box_preset: l.box_preset.clone(), dims: l.dims, ..Default::default() })
        .collect()
}

/// One parcel line still to fill in: its row index in the output and where it leaves from.
struct Asked {
    order_line: String,
    quantity: i64,
    location: Option<String>,
}

/// `draftParcel`: the parcel's JSON (built as `V`, lines' availability filled in later).
fn draft_parcel(base: Vec<(&str, V)>, picked: &[(&OLine, i64)], value: Option<i64>, location: Option<String>, presets: &[Value], asked: &mut Vec<Asked>) -> Vec<(String, V)> {
    let w = weighed(picked);
    let dims = cb::parcel_package(&w, presets);
    let bx = cb::parcel_box(&w, presets);
    let packing = bx.and_then(|b| b.get("weightGrams")).and_then(Value::as_f64).unwrap_or(0.0);
    let actual = cb::parcel_weight(&w, packing);
    let billed = match dims {
        Some(d) => actual.max((cb::volume(d) / 5.0).ceil()),
        None => actual,
    };
    let lines: Vec<V> = picked
        .iter()
        .map(|(l, q)| {
            asked.push(Asked { order_line: l.id.clone(), quantity: *q, location: location.clone() });
            V::obj()
                .set("id", V::S(l.id.clone()))
                .set("title", V::S(line_title(l.title.as_deref(), l.variant_title.as_deref())))
                .set("quantity", V::I(*q))
                .set("imageUrl", s_or_null(&l.image_url))
                .set("sku", s_or_null(&l.sku))
                .set("unitPricePaise", V::I(l.unit_price))
                .set("weightGrams", l.weight.map_or(V::Null, |x| V::I(x as i64)))
                .set("availability", V::obj().set("inStock", V::I(*q)).set("preorder", V::Null).set("restockOn", V::Null).build())
                .build()
        })
        .collect();
    let mut out: Vec<(String, V)> = base.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
    out.push(("lines".into(), V::A(lines)));
    out.push(("valuePaise".into(), V::I(value.unwrap_or_else(|| picked.iter().map(|(l, q)| l.unit_price * q).sum()))));
    out.push(("weightGrams".into(), js(billed)));
    out.push(("dimensionsCm".into(), dims.map_or(V::Null, |(l, w, h)| V::obj().set("length", js(l)).set("width", js(w)).set("height", js(h)).build())));
    out.push(("boxName".into(), bx.and_then(|b| b.get("name")).and_then(Value::as_str).map_or(V::Null, |n| V::S(n.into()))));
    out
}

/// `deliveryChoiceOf(order.shipping)`.
fn delivery_choice(shipping: Option<&Value>) -> Value {
    let Some(s) = shipping.filter(|s| s.is_object()) else { return Value::Null };
    let d = s.get("delivery").filter(|d| d.is_object());
    let route = d.and_then(|d| d.get("route")).filter(|r| r.is_object());
    let opt_name = d.and_then(|d| d.get("optionName")).and_then(Value::as_str).filter(|n| !n.is_empty());
    let name = opt_name.map(|n| json!(n)).unwrap_or_else(|| s.get("rateName").cloned().unwrap_or(Value::Null));
    let route_s = route.map(|r| {
        let parts: Vec<&str> = ["carrier", "serviceLabel"].iter().filter_map(|k| r.get(*k).and_then(Value::as_str).filter(|x| !x.is_empty())).collect();
        json!(parts.join(" "))
    });
    json!({
        "name": name,
        "pricePaise": s.get("pricePaise").cloned().unwrap_or(Value::Null),
        "route": route_s.unwrap_or(Value::Null),
        "providerId": route.and_then(|r| r.get("providerId")).filter(|v| !v.is_null()).cloned().unwrap_or(Value::Null),
        "insured": d.and_then(|d| d.get("insured")).filter(|v| !v.is_null()).cloned().unwrap_or(Value::Bool(false)),
    })
}

/// A parcel as `orderParcelsView` reads it (the fields prepare uses).
struct View {
    id: String,
    position: i64,
    status: String,
    location_id: String,
    location_name: String,
    total: Option<i64>,
    /// (order line, quantity, fulfilled)
    lines: Vec<(String, i64, i64)>,
}

async fn parcels_view(ctx: &Ctx<'_>, order: Uuid) -> R<Vec<View>> {
    let rows = query_c(
        ctx,
        r#"select "fulfillment_order"."id", "fulfillment_order"."position", "fulfillment_order"."status", "location"."id", "location"."name", "fulfillment_order"."total_paise" from "fulfillment_order" inner join "location" on "location"."id" = "fulfillment_order"."location_id" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" asc"#,
        &[&order],
    )
    .await?;
    if rows.is_empty() {
        return Ok(vec![]);
    }
    let lines = query_c(
        ctx,
        r#"select "fulfillment_order_line"."fulfillment_order_id", "fulfillment_order_line"."order_line_id", "fulfillment_order_line"."quantity", "fulfillment_order_line"."fulfilled_quantity" from "fulfillment_order_line" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where "order_line"."order_id" = $1 order by "order_line"."id" asc"#,
        &[&order],
    )
    .await?;
    let views = rows
        .iter()
        .map(|r| {
            let id = r.get::<_, Uuid>(0).to_string();
            View {
                lines: lines
                    .iter()
                    .filter(|l| l.get::<_, Uuid>(0).to_string() == id)
                    .map(|l| (l.get::<_, Uuid>(1).to_string(), int(cell(l, 2)), int(cell(l, 3))))
                    .collect(),
                position: int(cell(r, 1)),
                status: r.get(2),
                location_id: r.get::<_, Uuid>(3).to_string(),
                location_name: r.get(4),
                total: match cell(r, 5) {
                    V::Null => None,
                    v => Some(int(v)),
                },
                id,
            }
        })
        .filter(|v| v.status != "cancelled" || !v.lines.is_empty())
        .collect();
    Ok(views)
}

/// `heldParcels` ids.
async fn held_parcels(ctx: &Ctx<'_>, order: Uuid) -> R<HashSet<String>> {
    Ok(query_c(ctx, r#"select "id" from "fulfillment_order" where ("fulfillment_order"."order_id" = $1 and "fulfillment_order"."status" in ('open', 'on_hold') and "fulfillment_order"."held_at" is not null)"#, &[&order])
        .await?
        .iter()
        .map(|r| r.get::<_, Uuid>(0).to_string())
        .collect())
}

/// `rebookableParcels`: parcel ids (None: a shipment from before parcels).
async fn rebookable(ctx: &Ctx<'_>, order: Uuid) -> R<HashSet<Option<String>>> {
    let rows = query_c(ctx, r#"select "status", "fulfillment_order_id", "reshipped_at" is not null from "shipment" where "shipment"."order_id" = $1"#, &[&order]).await?;
    let rows: Vec<(String, Option<String>, bool)> = rows.iter().map(|r| (r.get(0), r.get::<_, Option<Uuid>>(1).map(|u| u.to_string()), r.get(2))).collect();
    let dropped = |r: &(String, Option<String>, bool)| r.0 == "cancelled" || (r.0 == "lost" && r.2);
    let live: HashSet<Option<String>> = rows.iter().filter(|r| !dropped(r) && r.0 != "rto").map(|r| r.1.clone()).collect();
    Ok(rows.iter().filter(|r| dropped(r) && !live.contains(&r.1)).map(|r| r.1.clone()).collect())
}

fn uuid_list(v: Option<&Value>) -> Result<Vec<Uuid>, ()> {
    match v {
        Some(Value::Array(a)) if !a.is_empty() && a.len() <= BULK_MAX => a
            .iter()
            .map(|x| x.as_str().filter(|s| super::pin::is_uuid(s)).and_then(|s| Uuid::parse_str(s).ok()).ok_or(()))
            .collect(),
        _ => Err(()),
    }
}

/// `shipments.prepare` `{ orderIds: uuid[1..BULK_MAX] }`.
pub async fn prepare(ctx: &Ctx<'_>, i: In) -> R<V> {
    let raw = i.raw();
    if !raw.is_object() {
        return Err(super::bad("object"));
    }
    let order_ids = uuid_list(raw.get("orderIds")).map_err(|_| super::bad("orderIds"))?;
    let settings = cc::shipping_settings(ctx).await?;
    let providers = cc::providers(ctx, true).await?;
    let store_name: String = query_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.first().map(|r| r.get(0)).unwrap_or_default();
    let presets: Vec<Value> = settings.get("boxPresets").and_then(Value::as_array).cloned().unwrap_or_default();
    let default_box = presets.iter().find(|b| b.get("isDefault").and_then(Value::as_bool) == Some(true)).or(presets.first());

    let places = query_c(
        ctx,
        r#"select "id", "name", "city", "pincode", "line1", "line2", "state_code", "phone" from "location" where "location"."courier_pickup" is not null order by "location"."name""#,
        &[],
    )
    .await?;
    let from = ship_from_for(ctx, ShipFromArgs { tax_origin: None, location_id: None, store_address: true, settings: &settings, store_name: &store_name }).await?;
    let a = &from.address;
    let s_or = |k: &str| a.get(k).and_then(Value::as_str).filter(|x| !x.is_empty()).map_or(V::Null, |x| V::S(x.into()));
    let mut pickup_places = vec![V::obj()
        .set("id", V::Null)
        .set("name", V::S(a.get("name").and_then(Value::as_str).unwrap_or("").into()))
        .set("city", s_or("city"))
        .set("pincode", V::S(a.get("pincode").and_then(Value::as_str).unwrap_or("").into()))
        .set("line1", s_or("line1"))
        .set("line2", s_or("line2"))
        .set("stateCode", s_or("state"))
        .set("phone", s_or("phone"))
        .build()];
    for p in &places {
        let pin: Option<String> = p.get(3);
        if let Some(pin) = pin.filter(|x| !x.is_empty()) {
            pickup_places.push(
                V::obj()
                    .set("id", cell(p, 0))
                    .set("name", cell(p, 1))
                    .set("city", cell(p, 2))
                    .set("pincode", V::S(pin))
                    .set("line1", cell(p, 4))
                    .set("line2", cell(p, 5))
                    .set("stateCode", cell(p, 6))
                    .set("phone", cell(p, 7))
                    .build(),
            );
        }
    }

    let orders = query_c(
        ctx,
        r#"select "order"."id", "order"."number", "order"."status", "order"."payment_method", "order"."pay_online_requested_at", "order"."total_paise", "order"."tax_origin", "order"."shipping_address_id" is not null, coalesce("address"."name", "customer"."name"), "address"."city", "address"."pincode", "address"."line1", "address"."line2", "address"."state_code", "address"."phone", "order"."payment_status", "order"."fulfillment_status", "order"."shipping" from "order" left join "address" on "address"."id" = "order"."shipping_address_id" left join "customer" on "customer"."id" = "order"."customer_id" where "order"."id" = any($1)"#,
        &[&order_ids],
    )
    .await?;
    let found: Vec<Uuid> = orders.iter().map(|r| r.get(0)).collect();
    let line_rows = if found.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "order_line"."id", "order_line"."order_id", "order_line"."variant_id", "order_line"."title", "order_line"."variant_title", "order_line"."quantity", "order_line"."fulfilled_quantity", "order_line"."unit_price_paise", "order_line"."gift_card", "variant"."weight_grams", "variant"."box_preset_id", "variant"."package_length_cm", "variant"."package_width_cm", "variant"."package_height_cm" from "order_line" left join "variant" on "variant"."id" = "order_line"."variant_id" where ("order_line"."order_id" = any($1) and "order_line"."requires_shipping" = true)"#,
            &[&found],
        )
        .await?
    };
    // `withThumbnails`.
    let variant_ids: Vec<Uuid> = line_rows.iter().filter_map(|r| r.get::<_, Option<Uuid>>(2)).collect();
    let thumbs = if variant_ids.is_empty() {
        vec![]
    } else {
        query_c(
            ctx,
            r#"select "variant"."id", "variant"."sku", "media"."url", (select m.url from "product_media" pm join "media" m on m.id = pm.media_id where pm.product_id = "variant"."product_id" order by pm.position limit 1) from "variant" inner join "product" on "product"."id" = "variant"."product_id" left join "media" on "media"."id" = "variant"."media_id" where "variant"."id" = any($1)"#,
            &[&variant_ids],
        )
        .await?
    };
    let i32_of = |v: V| match v {
        V::I(x) => Some(x as i32),
        _ => None,
    };
    let lines: Vec<OLine> = line_rows
        .iter()
        .map(|r| {
            let vid: Option<Uuid> = r.get(2);
            let t = vid.and_then(|v| thumbs.iter().find(|t| t.get::<_, Uuid>(0) == v));
            OLine {
                id: r.get::<_, Uuid>(0).to_string(),
                order_id: r.get::<_, Uuid>(1).to_string(),
                title: r.get(3),
                variant_title: r.get(4),
                quantity: int(cell(r, 5)),
                fulfilled: int(cell(r, 6)),
                unit_price: int(cell(r, 7)),
                gift_card: r.get::<_, Option<bool>>(8).unwrap_or(false),
                weight: i32_of(cell(r, 9)),
                box_preset: opt_s(cell(r, 10)),
                dims: (i32_of(cell(r, 11)), i32_of(cell(r, 12)), i32_of(cell(r, 13))),
                sku: t.and_then(|t| t.get::<_, Option<String>>(1)),
                image_url: t.and_then(|t| t.get::<_, Option<String>>(2).or_else(|| t.get::<_, Option<String>>(3))),
            }
        })
        .collect();

    let mut asked: Vec<Asked> = vec![];
    // Each draft: (order id, its fields with parcels as raw rows, parcels' asked range).
    let mut drafts: Vec<(String, Vec<(String, V)>)> = vec![];
    for o in &orders {
        let oid: Uuid = o.get(0);
        let oid_s = oid.to_string();
        let tax_origin: Option<Value> = o.get(6);
        let total = int(cell(o, 5));
        let own: Vec<&OLine> = lines.iter().filter(|l| l.order_id == oid_s).collect();
        let by_line = |id: &str| own.iter().copied().find(|l| l.id == id);
        let mut parcels: Vec<Vec<(String, V)>> = vec![];
        let all = parcels_view(ctx, oid).await?;
        let held = held_parcels(ctx, oid).await?;
        let rebook = rebookable(ctx, oid).await?;
        let views: Vec<&View> = all
            .iter()
            .filter(|p| (p.status == "open" || p.status == "on_hold" || (p.status != "cancelled" && rebook.contains(&Some(p.id.clone())))) && !held.contains(&p.id))
            .collect();
        let live = all.iter().filter(|p| p.status != "cancelled").count();
        for view in views {
            let unpacked: Vec<(&OLine, i64)> = view.lines.iter().filter_map(|(lid, q, f)| by_line(lid).filter(|_| q - f > 0).map(|l| (l, q - f))).collect();
            let picked: Vec<(&OLine, i64)> = if !unpacked.is_empty() || !rebook.contains(&Some(view.id.clone())) {
                unpacked.clone()
            } else {
                view.lines.iter().filter_map(|(lid, _, f)| by_line(lid).filter(|_| *f > 0).map(|l| (l, *f))).collect()
            };
            if picked.is_empty() {
                continue;
            }
            let loc = Uuid::parse_str(&view.location_id).ok();
            let from = ship_from_for(ctx, ShipFromArgs { tax_origin: tax_origin.as_ref(), location_id: loc, store_address: false, settings: &settings, store_name: &store_name }).await?;
            let value = if !unpacked.is_empty() && view.lines.iter().any(|l| l.2 > 0) {
                None
            } else if live == 1 {
                Some(total)
            } else {
                view.total
            };
            let base = vec![
                ("id", V::S(view.id.clone())),
                ("position", V::I(view.position)),
                ("status", V::S(if view.status == "on_hold" { "on_hold" } else { "open" }.into())),
                ("locationName", V::S(view.location_name.clone())),
                ("pickupLocationId", from.location_id.map_or(V::Null, |u| V::S(u.to_string()))),
            ];
            parcels.push(draft_parcel(base, &picked, value, Some(view.location_id.clone()), &presets, &mut asked));
        }
        if all.is_empty() {
            let unpacked: Vec<(&OLine, i64)> = own.iter().filter(|l| l.quantity - l.fulfilled > 0 && !l.gift_card).map(|l| (*l, l.quantity - l.fulfilled)).collect();
            let picked: Vec<(&OLine, i64)> = if !unpacked.is_empty() || !rebook.contains(&None) {
                unpacked.clone()
            } else {
                own.iter().filter(|l| l.fulfilled > 0 && !l.gift_card).map(|l| (*l, l.fulfilled)).collect()
            };
            if !picked.is_empty() {
                let from = ship_from_for(ctx, ShipFromArgs { tax_origin: tax_origin.as_ref(), location_id: None, store_address: false, settings: &settings, store_name: &store_name }).await?;
                let value = if !unpacked.is_empty() && own.iter().any(|l| l.fulfilled > 0) { None } else { Some(total) };
                let base = vec![
                    ("id", V::Null),
                    ("position", V::I(1)),
                    ("locationName", V::Null),
                    ("pickupLocationId", from.location_id.map_or(V::Null, |u| V::S(u.to_string()))),
                ];
                parcels.push(draft_parcel(base, &picked, value, None, &presets, &mut asked));
            }
        }
        let status: String = o.get(2);
        let method: Option<String> = o.get(3);
        let cod = method.as_deref() == Some("cod");
        let has_address: bool = o.get(7);
        let blocked = if status == "cancelled" || status == "draft" {
            V::S("closed".into())
        } else if !has_address {
            V::S("no_address".into())
        } else if parcels.is_empty() {
            V::S(if !held.is_empty() { "on_hold" } else { "nothing_to_ship" }.into())
        } else {
            V::Null
        };
        let shipping: Option<Value> = o.get(17);
        let fields: Vec<(String, V)> = vec![
            ("orderId".into(), V::S(oid_s.clone())),
            ("orderNumber".into(), cell(o, 1)),
            ("customerName".into(), cell(o, 8)),
            ("city".into(), cell(o, 9)),
            ("pincode".into(), cell(o, 10)),
            ("line1".into(), cell(o, 11)),
            ("line2".into(), cell(o, 12)),
            ("stateCode".into(), cell(o, 13)),
            ("phone".into(), cell(o, 14)),
            ("paymentStatus".into(), cell(o, 15)),
            ("fulfillmentStatus".into(), cell(o, 16)),
            ("paymentMode".into(), V::S(if cod { "cod" } else { "prepaid" }.into())),
            ("payOnlineRequestedAt".into(), if cod { cell(o, 4) } else { V::Null }),
            ("totalPaise".into(), V::I(total)),
            ("blocked".into(), blocked),
            ("parcels".into(), V::A(parcels.into_iter().map(V::O).collect())),
            ("unitsOrdered".into(), V::I(own.iter().map(|l| if l.gift_card { 0 } else { l.quantity }).sum())),
            ("deliveryChoice".into(), V::J(delivery_choice(shipping.as_ref()))),
        ];
        drafts.push((oid_s, fields));
    }
    // In the order the caller asked for.
    let pos = |id: &str| order_ids.iter().position(|u| u.to_string() == id).unwrap_or(usize::MAX);
    drafts.sort_by_key(|d| pos(&d.0));

    // `fillAvailability`: every parcel line, in the order they were made.
    let asks: Vec<Ask> = asked.iter().map(|a| Ask { order_line_id: a.order_line.clone(), quantity: a.quantity, location_id: a.location.clone() }).collect();
    let found = lines_availability(ctx, &asks).await?;
    // Lines were made order by order (query order); fill them in that same order before sorting.
    let mut avail = found.into_iter();
    let mut made_order: Vec<usize> = (0..drafts.len()).collect();
    made_order.sort_by_key(|&k| orders.iter().position(|o| o.get::<_, Uuid>(0).to_string() == drafts[k].0).unwrap_or(usize::MAX));
    for k in made_order {
        let fields = &mut drafts[k].1;
        let Some((_, V::A(parcels))) = fields.iter_mut().find(|(n, _)| n == "parcels") else { continue };
        for p in parcels.iter_mut() {
            let V::O(pf) = p else { continue };
            let Some((_, V::A(rows))) = pf.iter_mut().find(|(n, _)| n == "lines") else { continue };
            for row in rows.iter_mut() {
                let V::O(rf) = row else { continue };
                let Some(a) = avail.next() else { continue };
                if let Some((_, slot)) = rf.iter_mut().find(|(n, _)| n == "availability") {
                    *slot = V::obj()
                        .set("inStock", V::I(a.in_stock))
                        .set("preorder", match &a.preorder {
                            None => V::Null,
                            Some(d) => V::obj().set("arrivesOn", d.clone().map(V::S).unwrap_or(V::Null)).build(),
                        })
                        .set("restockOn", a.restock_on.clone().map(V::S).unwrap_or(V::Null))
                        .build();
                }
            }
        }
    }

    // `savedCourierOrdersFor`, the fingerprint (`details`) left on the server.
    let saved = query_c(
        ctx,
        r#"select "courier_saved_order"."order_id", "courier_saved_order"."fulfillment_order_id", "courier_saved_order"."provider", "courier_saved_order"."number", "courier_saved_order"."payment", exists (select 1 from "fulfillment_order" where ("fulfillment_order"."id" = "courier_saved_order"."fulfillment_order_id" and "fulfillment_order"."status" <> 'cancelled')) from "courier_saved_order" where ("courier_saved_order"."order_id" = any($1) and not exists (select 1 from "shipment" where ("shipment"."order_id" = "courier_saved_order"."order_id" and "shipment"."waybill" = "courier_saved_order"."number"))) order by "courier_saved_order"."created_at""#,
        &[&order_ids],
    )
    .await?;
    let saved_v: Vec<V> = saved
        .iter()
        .map(|r| {
            let live: bool = r.get(5);
            V::obj()
                .set("orderId", cell(r, 0))
                .set("fulfillmentOrderId", if live { cell(r, 1) } else { V::Null })
                .set("provider", cell(r, 2))
                .set("number", cell(r, 3))
                .set("payment", cell(r, 4))
                .build()
        })
        .collect();

    let couriers: Vec<V> = providers
        .iter()
        .map(|p| V::obj().set("id", V::S(p.id().into())).set("label", V::S(p.label().into())).set("hasRates", V::Bool(p.has("quoteRate"))).set("hasPickup", V::Bool(p.has("schedulePickup"))).build())
        .collect();
    let insure = settings.pointer("/policy/insureByDefault").and_then(Value::as_bool).unwrap_or(false);
    Ok(V::obj()
        .set("couriers", V::A(couriers))
        .set("boxes", V::J(Value::Array(presets.clone())))
        .set("defaultBoxId", default_box.and_then(|b| b.get("id")).filter(|v| !v.is_null()).cloned().map_or(V::Null, V::J))
        .set("pickupPlaces", V::A(pickup_places))
        .set("orders", V::A(drafts.into_iter().map(|d| V::O(d.1)).collect()))
        .set("insureByDefault", V::Bool(insure))
        .set("savedOrders", V::A(saved_v))
        .build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_and_choices() {
        assert_eq!(line_title(Some(" Mouse "), Some("Default Title")), "Mouse");
        assert_eq!(line_title(None, Some("Black")), "— / Black");
        assert_eq!(line_title(Some("Pad"), Some("Default")), "Pad");
        assert_eq!(delivery_choice(None), Value::Null);
        let s = json!({ "rateName": "Standard", "pricePaise": 9900, "delivery": { "optionName": "Express", "insured": true, "route": { "carrier": "Delhivery", "serviceLabel": "Express", "providerId": "delhivery" } } });
        assert_eq!(delivery_choice(Some(&s)), json!({ "name": "Express", "pricePaise": 9900, "route": "Delhivery Express", "providerId": "delhivery", "insured": true }));
        let z = json!({ "rateName": "Zone A", "pricePaise": 0 });
        assert_eq!(delivery_choice(Some(&z)), json!({ "name": "Zone A", "pricePaise": 0, "route": null, "providerId": null, "insured": false }));
    }

    #[test]
    fn order_ids_checked() {
        assert!(uuid_list(Some(&json!([]))).is_err());
        assert!(uuid_list(Some(&json!(["nope"]))).is_err());
        assert_eq!(uuid_list(Some(&json!(["7f9c2c1e-8a4b-4c3d-9e2f-1a2b3c4d5e6f"]))).unwrap().len(), 1);
    }
}
