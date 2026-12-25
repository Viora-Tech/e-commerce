//! `orderPartShipping` (core order/parcel-progress.ts) for orders.get: an order in two or more
//! live parcels, each with its label, its waiting lines' stock (`linesAvailability`) and the
//! parcels "Ship together" can join now (`joinableParcelIds`, order/parcel-join.ts).
use super::orders_get::Registry;
use super::{cell, query_c, query_opt_c, R};
use crate::rpc::V;
use crate::Ctx;
use chrono::{DateTime, Duration, Utc};
use serde_json::Value;
use std::collections::HashMap;

/// A parcel as `orderParcelsView` gave it.
pub(super) struct ParcelIn {
    pub(super) id: String,
    pub(super) status: String,
    pub(super) location_id: Option<String>,
    pub(super) latest: Option<String>,
    /// (order line id, quantity, fulfilled)
    pub(super) lines: Vec<(String, i64, i64)>,
}

pub(super) struct Ask {
    pub(super) order_line_id: String,
    pub(super) quantity: i64,
    pub(super) location_id: Option<String>,
}

pub(super) struct Avail {
    pub(super) in_stock: i64,
    pub(super) preorder: Option<Option<String>>,
    pub(super) restock_on: Option<String>,
}

fn day_key(at: DateTime<Utc>) -> String {
    super::dashboard::iso_day(at)
}

fn int(v: V) -> i64 {
    match v {
        V::I(x) => x,
        _ => 0,
    }
}

/// `linesAvailability`.
pub(super) async fn lines_availability(ctx: &Ctx<'_>, asks: &[Ask]) -> R<Vec<Avail>> {
    if asks.is_empty() {
        return Ok(vec![]);
    }
    let mut ids: Vec<uuid::Uuid> = vec![];
    for a in asks {
        let u: uuid::Uuid = a.order_line_id.parse().map_err(|_| super::Out::Fallback("odd order line id".into()))?;
        if !ids.contains(&u) {
            ids.push(u);
        }
    }
    struct L {
        variant: Option<String>,
        preorder: bool,
        line_ship: Option<DateTime<Utc>>,
        placed: Option<DateTime<Utc>>,
        campaign_status: Option<String>,
        campaign_ship: Option<DateTime<Utc>>,
        ships_in_days: Option<i32>,
    }
    let mut by_line: HashMap<String, L> = HashMap::new();
    for r in query_c(
        ctx,
        r#"select "order_line"."id", "order_line"."variant_id", "order_line"."preorder", "order_line"."preorder_ship_date", "order"."placed_at", "preorder_campaign"."status", "preorder_campaign"."ship_date", "preorder_campaign"."ships_in_days" from "order_line" inner join "order" on "order"."id" = "order_line"."order_id" left join "preorder_campaign" on "preorder_campaign"."id" = "order_line"."preorder_campaign_id" where "order_line"."id" = any($1)"#,
        &[&ids],
    )
    .await?
    .iter()
    {
        by_line.insert(
            r.get::<_, uuid::Uuid>(0).to_string(),
            L {
                variant: r.get::<_, Option<uuid::Uuid>>(1).map(|u| u.to_string()),
                preorder: r.get(2),
                line_ship: r.get(3),
                placed: r.get(4),
                campaign_status: r.get(5),
                campaign_ship: r.get(6),
                ships_in_days: r.get(7),
            },
        );
    }
    let mut variants: Vec<uuid::Uuid> = vec![];
    for l in by_line.values() {
        if let Some(v) = &l.variant {
            let u: uuid::Uuid = v.parse().expect("uuid");
            if !variants.contains(&u) {
                variants.push(u);
            }
        }
    }
    // (variant, location, on hand, fulfils online)
    let mut levels: Vec<(String, Option<String>, i64, bool)> = vec![];
    // (variant, location, expected)
    let mut restocks: Vec<(String, Option<String>, Option<DateTime<Utc>>)> = vec![];
    if !variants.is_empty() {
        for r in query_c(ctx, r#"select "variant_id", "location_id", "on_hand", "fulfils_online" from "inventory_level" where "inventory_level"."variant_id" = any($1)"#, &[&variants]).await?.iter() {
            levels.push((r.get::<_, uuid::Uuid>(0).to_string(), r.get::<_, Option<uuid::Uuid>>(1).map(|u| u.to_string()), int(cell(r, 2)), r.get(3)));
        }
        for r in query_c(
            ctx,
            r#"select "purchase_order_line"."variant_id", "purchase_order"."location_id", "purchase_order"."expected_at" from "purchase_order_line" inner join "purchase_order" on "purchase_order"."id" = "purchase_order_line"."purchase_order_id" where ("purchase_order_line"."variant_id" = any($1) and "purchase_order"."status" in ('ordered', 'partially_received') and "purchase_order"."expected_at" is not null and "purchase_order_line"."quantity" > "purchase_order_line"."received" + "purchase_order_line"."rejected")"#,
            &[&variants],
        )
        .await?
        .iter()
        {
            restocks.push((r.get::<_, Option<uuid::Uuid>>(0).map(|u| u.to_string()).unwrap_or_default(), r.get::<_, Option<uuid::Uuid>>(1).map(|u| u.to_string()), r.get(2)));
        }
    }
    let mut out = vec![];
    for ask in asks {
        let Some(line) = by_line.get(&ask.order_line_id).filter(|l| l.variant.is_some()) else {
            out.push(Avail { in_stock: ask.quantity, preorder: None, restock_on: None });
            continue;
        };
        let variant = line.variant.as_deref().unwrap_or("");
        let here = |v: &str, loc: &Option<String>| v == variant && (ask.location_id.is_none() || *loc == ask.location_id);
        let on_hand: i64 = levels.iter().filter(|l| here(&l.0, &l.1) && (ask.location_id.is_some() || l.3)).map(|l| l.2).sum();
        let mut due: Vec<String> = restocks.iter().filter(|r| here(&r.0, &r.1)).filter_map(|r| r.2.map(day_key)).collect();
        due.sort();
        let arrives_on = if line.preorder {
            let campaign = if line.campaign_status.as_deref() == Some("active") {
                match (line.campaign_ship, line.ships_in_days) {
                    (Some(d), _) => Some(Some(day_key(d))),
                    (None, Some(n)) => match line.placed {
                        Some(p) => Some(Some(day_key(p + Duration::milliseconds(n as i64 * 86_400_000)))),
                        None => return Err(super::Out::Fallback("pre-order line without placed_at".into())),
                    },
                    _ => None,
                }
            } else {
                None
            };
            campaign.unwrap_or_else(|| line.line_ship.map(day_key))
        } else {
            None
        };
        let in_stock = ask.quantity.min(on_hand).max(0);
        let short = in_stock < ask.quantity;
        out.push(Avail {
            in_stock,
            preorder: (line.preorder && short).then_some(arrives_on),
            restock_on: if short && !line.preorder { due.into_iter().next() } else { None },
        });
    }
    Ok(out)
}

fn avail_v(a: &Avail) -> V {
    V::obj()
        .set("inStock", V::I(a.in_stock))
        .set("preorder", match &a.preorder {
            None => V::Null,
            Some(d) => V::obj().set("arrivesOn", d.clone().map(V::S).unwrap_or(V::Null)).build(),
        })
        .set("restockOn", a.restock_on.clone().map(V::S).unwrap_or(V::Null))
        .build()
}

/// `parcelRouteOf(delivery, parcel)?.route?.key`.
fn saved_route_key(delivery: Option<&Value>, id: &str, location: &str, status: &str) -> R<Option<String>> {
    let routes: &[Value] = match delivery.and_then(|d| d.get("parcels")) {
        None | Some(Value::Null) => &[],
        Some(Value::Array(a)) => a,
        Some(_) => return Err(super::Out::Fallback("odd saved delivery parcels".into())),
    };
    let field = |r: &Value, k: &str| r.get(k).cloned().unwrap_or(Value::Null);
    let by_id = routes.iter().find(|r| field(r, "fulfillmentOrderId") == Value::String(id.into()));
    let here: Vec<&Value> = routes.iter().filter(|r| field(r, "locationId") == Value::String(location.into())).collect();
    let on_hold = status == "on_hold";
    let pick = by_id.or_else(|| here.iter().copied().find(|r| field(r, "onHold") == Value::Bool(on_hold))).or_else(|| here.first().copied());
    Ok(match pick.and_then(|r| r.get("route")).and_then(|r| r.get("key")) {
        None | Some(Value::Null) => None,
        Some(Value::String(k)) => Some(k.clone()),
        Some(_) => return Err(super::Out::Fallback("odd saved route key".into())),
    })
}

/// `joinableParcelIds`.
async fn joinable_parcel_ids(ctx: &Ctx<'_>, id: uuid::Uuid) -> R<V> {
    struct P {
        id: String,
        position: i64,
        status: String,
        location: String,
        gst: Option<String>,
        needs_transfer: bool,
        held: bool,
        shipped: bool,
        invoiced: bool,
        route: Option<String>,
        lines: Vec<(Option<String>, String, i64, i64)>, // variant, order line, qty, fulfilled
    }
    let rows = query_c(
        ctx,
        r#"select "id", "position", "status", "location_id", "gst_registration_id", "needs_transfer", "held_at" from "fulfillment_order" where "fulfillment_order"."order_id" = $1 order by "fulfillment_order"."position" asc"#,
        &[&id],
    )
    .await?;
    if rows.iter().filter(|r| matches!(r.get::<_, String>(2).as_str(), "open" | "on_hold")).count() < 2 {
        return Ok(V::Null);
    }
    let lines = query_c(
        ctx,
        r#"select "fulfillment_order_line"."fulfillment_order_id", "fulfillment_order_line"."order_line_id", "order_line"."variant_id", "fulfillment_order_line"."quantity", "fulfillment_order_line"."fulfilled_quantity" from "fulfillment_order_line" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" where "order_line"."order_id" = $1 order by "fulfillment_order_line"."id" asc"#,
        &[&id],
    )
    .await?;
    let labels: Vec<Option<uuid::Uuid>> = query_c(ctx, r#"select "fulfillment_order_id" from "shipment" where ("shipment"."order_id" = $1 and "shipment"."status" <> 'cancelled')"#, &[&id])
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    let invoiced: Vec<uuid::Uuid> = query_c(
        ctx,
        r#"select fulfillment_order_id as parcel_id from invoice where order_id = $1 and kind = 'tax_invoice' and status = 'issued' and fulfillment_order_id is not null"#,
        &[&id],
    )
    .await?
    .iter()
    .map(|r| r.get(0))
    .collect();
    let shipping: Option<Value> = query_opt_c(ctx, r#"select "shipping" from "order" where "order"."id" = $1"#, &[&id]).await?.and_then(|r| r.get(0));
    let delivery = shipping.as_ref().and_then(|s| s.get("delivery")).filter(|d| !d.is_null());
    let mut facts: Vec<P> = vec![];
    for r in &rows {
        let pid: uuid::Uuid = r.get(0);
        let status: String = r.get(2);
        let location = r.get::<_, uuid::Uuid>(3).to_string();
        facts.push(P {
            id: pid.to_string(),
            position: int(cell(r, 1)),
            route: saved_route_key(delivery, &pid.to_string(), &location, &status)?,
            status,
            location,
            gst: r.get::<_, Option<uuid::Uuid>>(4).map(|u| u.to_string()),
            needs_transfer: r.get(5),
            held: r.get::<_, Option<DateTime<Utc>>>(6).is_some(),
            shipped: labels.iter().any(|l| l.is_none() || *l == Some(pid)),
            invoiced: invoiced.contains(&pid),
            lines: lines
                .iter()
                .filter(|l| l.get::<_, uuid::Uuid>(0) == pid)
                .map(|l| (l.get::<_, Option<uuid::Uuid>>(2).map(|u| u.to_string()), l.get::<_, uuid::Uuid>(1).to_string(), int(cell(l, 3)), int(cell(l, 4))))
                .collect(),
        });
    }
    // The shelf: one ask per variant and place, in first-seen order.
    let mut keys: Vec<String> = vec![];
    let mut asks: Vec<Ask> = vec![];
    for p in facts.iter().filter(|f| f.status == "open" || f.status == "on_hold") {
        for l in &p.lines {
            let key = format!("{}:{}", l.0.as_deref().unwrap_or("null"), p.location);
            let unsent = l.2 - l.3;
            match keys.iter().position(|k| *k == key) {
                Some(i) => {
                    asks[i].quantity += unsent;
                    asks[i].order_line_id = l.1.clone();
                }
                None => {
                    keys.push(key);
                    asks.push(Ask { order_line_id: l.1.clone(), quantity: unsent, location_id: Some(p.location.clone()) });
                }
            }
        }
    }
    let found = lines_availability(ctx, &asks).await?;
    let shelf: HashMap<&str, i64> = keys.iter().enumerate().map(|(i, k)| (k.as_str(), found.get(i).map(|a| a.in_stock).unwrap_or(0))).collect();
    let free_of = |p: &P| {
        !(p.status == "cancelled" || p.lines.is_empty() || p.status == "fulfilled" || p.shipped || p.lines.iter().any(|l| l.3 > 0) || p.held || p.needs_transfer || p.invoiced)
    };
    let arrived = |ps: &[&P]| {
        let mut wanted: Vec<(String, i64)> = vec![];
        for l in ps.iter().flat_map(|p| p.lines.iter()) {
            let v = l.0.clone().unwrap_or_else(|| "null".into());
            match wanted.iter_mut().find(|w| w.0 == v) {
                Some(w) => w.1 += l.2,
                None => wanted.push((v, l.2)),
            }
        }
        let at = ps.first().map(|p| p.location.as_str()).unwrap_or("");
        wanted.iter().all(|(v, q)| shelf.get(format!("{v}:{at}").as_str()).copied().unwrap_or(0) >= *q)
    };
    let mut free: Vec<&P> = facts.iter().filter(|p| free_of(p)).collect();
    free.sort_by_key(|p| p.position);
    for first in &free {
        let mut picked: Vec<&P> = vec![];
        for p in free.iter().filter(|x| x.location == first.location && x.gst == first.gst && x.route == first.route) {
            let mut trial = picked.clone();
            trial.push(p);
            if arrived(&trial) {
                picked.push(p);
            }
        }
        if picked.len() > 1 {
            return Ok(V::A(picked.iter().map(|p| V::S(p.id.clone())).collect()));
        }
    }
    Ok(V::Null)
}

fn expected_date_of(tracking: &Option<Value>) -> Option<String> {
    let d = tracking.as_ref()?.get("expectedDate")?.as_str()?;
    let b = d.as_bytes();
    (b.len() == 10 && b.iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() })).then(|| d.to_string())
}

/// `orderPartShipping`; None for an order in fewer than two live parcels.
pub(super) async fn part_shipping(ctx: &Ctx<'_>, id: uuid::Uuid, parcels: &[ParcelIn], reg: &Registry) -> R<V> {
    let live: Vec<&ParcelIn> = parcels.iter().filter(|p| p.status != "cancelled").collect();
    if live.len() < 2 {
        return Ok(V::Null);
    }
    let ids: Vec<uuid::Uuid> = live.iter().filter_map(|p| p.id.parse().ok()).collect();
    let labels = query_c(
        ctx,
        r#"select "id", "fulfillment_order_id", "provider", "service_label", "waybill", "status", "tracking_url", "tracking", "created_at" from "shipment" where ("shipment"."order_id" = $1 and "shipment"."fulfillment_order_id" = any($2)) order by "shipment"."created_at" desc"#,
        &[&id, &ids],
    )
    .await?;
    let told: Option<DateTime<Utc>> = query_c(ctx, r#"select "customer_told_at" from "fulfillment_order" where "fulfillment_order"."order_id" = $1"#, &[&id])
        .await?
        .iter()
        .filter_map(|r| r.get::<_, Option<DateTime<Utc>>>(0))
        .max_by_key(|t| t.timestamp_millis());
    let mut waiting: Vec<(String, Ask)> = vec![];
    for p in &live {
        for l in p.lines.iter().filter(|l| l.1 > l.2) {
            waiting.push((p.id.clone(), Ask { order_line_id: l.0.clone(), quantity: l.1 - l.2, location_id: p.location_id.clone() }));
        }
    }
    let asks: Vec<Ask> = waiting.iter().map(|(_, a)| Ask { order_line_id: a.order_line_id.clone(), quantity: a.quantity, location_id: a.location_id.clone() }).collect();
    let availability = lines_availability(ctx, &asks).await?;
    let ship_together = joinable_parcel_ids(ctx, id).await?;
    let mut out = vec![];
    for p in &live {
        let label = labels.iter().find(|l| {
            let st: String = l.get(5);
            l.get::<_, Option<uuid::Uuid>>(1).map(|u| u.to_string()).as_deref() == Some(p.id.as_str()) && st != "cancelled" && st != "rto"
        });
        let packed = label.is_none() && (p.status == "fulfilled" || (!p.lines.is_empty() && p.lines.iter().all(|l| l.2 >= l.1)));
        let shipment = match label {
            None => V::Null,
            Some(l) => {
                let provider: String = l.get(2);
                let tracking: Option<Value> = l.get(7);
                V::obj()
                    .set("id", cell(l, 0))
                    .set("provider", provider.clone())
                    .set("providerLabel", reg.get(&provider).map(|(x, _)| x.to_string()).unwrap_or(provider))
                    .set("serviceLabel", cell(l, 3))
                    .set("waybill", cell(l, 4))
                    .set("status", cell(l, 5))
                    .set("trackingUrl", cell(l, 6))
                    .set("bookedAt", cell(l, 8))
                    .set("deliveryBy", expected_date_of(&tracking).or_else(|| p.latest.clone()).map(V::S).unwrap_or(V::Null))
                    .build()
            }
        };
        let lines: Vec<V> = waiting
            .iter()
            .enumerate()
            .filter(|(_, (pid, _))| *pid == p.id)
            .map(|(i, (_, a))| V::obj().set("orderLineId", a.order_line_id.clone()).set("availability", availability.get(i).map(avail_v).unwrap_or(V::Null)).build())
            .collect();
        out.push(V::obj().set("id", p.id.clone()).set("shipment", shipment).set("packed", packed).set("lines", V::A(lines)).build());
    }
    Ok(V::obj().set("customerToldAt", told.map(V::Date).unwrap_or(V::Null)).set("shipTogether", ship_together).set("parcels", V::A(out)).build())
}
