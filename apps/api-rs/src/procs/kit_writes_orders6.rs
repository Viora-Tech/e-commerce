//! Orders writes, round 5 part 6: a status set by hand on an India Post parcel, and a return the
//! merchant opens for the shopper.
//!
//! Sources: api services/india-post.service.ts (`recordShipmentStatus`), core
//! shipping/manual-tracking.ts, shipping/apply-tracking.ts, shipping/ndr.ts
//! (`syncNdrFromTracking`), shipping/settings.ts (`connectedProviderById`), the India Post
//! adapter's `validateConfig`; returns/service.ts (`requestReturn`, `orderReturnState`),
//! returns/order-facts.ts, returns/policy.ts (`returnEligibility`) and returns/preferences.ts.
//!
//! Handed back to TS: a scan that turns the parcel RTO (the RTO task), one that raises a failed
//! delivery (NDR), event times not in `toISOString` form (TS sorts the raw strings), an India
//! Post setup with a tariff card or an unusual COD fee, and a saved return policy that does not
//! parse (TS falls back to its default policy).

use super::kit_writes_a::{back, now, parse_in, s_at};
use super::kit_writes_c::outbox;
use super::kit_writes_d::uid_at;
use super::writes::{record_change, returning_list, row_v, NEW_ID_SQL};
use super::{exec_c, query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};
use uuid::Uuid;

fn bad(msg: &str) -> Out {
    Out::Err(RpcError::new("BAD_REQUEST", 400, msg))
}

// ---- shipments.recordStatus ------------------------------------------------------------------

/// `toISOString()` form: the only one whose string order is its time order.
fn iso_ms(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 24
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            10 => *c == b'T',
            13 | 16 => *c == b':',
            19 => *c == b'.',
            23 => *c == b'Z',
            _ => c.is_ascii_digit(),
        })
        && DateTime::parse_from_rfc3339(s).is_ok()
}

fn iso_now() -> String {
    Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// `parsePincode(..).ok`.
fn pincode_ok(raw: &str) -> bool {
    let cleaned: String = raw.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
    cleaned.len() == 6 && cleaned.bytes().all(|c| c.is_ascii_digit()) && !cleaned.starts_with('0')
}

/// Whether India Post is a connected courier here (`connectedProviderById` + `validateConfig`).
async fn india_post_connected(ctx: &Ctx<'_>) -> R<bool> {
    let reg = super::orders_get::Registry(super::kit::installed(ctx).await?);
    if reg.get("india-post").is_none() {
        return Ok(false);
    }
    let raw: Option<Value> = query_opt_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let raw = raw.unwrap_or(Value::Null);
    let settings = super::zparse::safe_parse(zprog!("shipping_settings"), &raw)
        .map_err(|e| back(format!("shipping settings: {e}")))?
        .ok_or_else(|| back("shipping settings: saved ones do not parse (TS default)"))?;
    let enabled = settings.get("enabled").and_then(Value::as_array).is_some_and(|a| a.iter().any(|x| x.as_str() == Some("india-post")));
    if !enabled {
        return Ok(false);
    }
    let cfg = settings.get("providers").and_then(|p| p.get("india-post")).cloned().unwrap_or(Value::Null);
    let field = |k: &str| cfg.get(k).and_then(Value::as_str).map(|s| super::mo_values::js_trim(s).to_string());
    if field("tariffOverride").is_some_and(|t| !t.is_empty()) {
        return Err(back("india post: tariff card set"));
    }
    if let Some(fee) = field("codFeeRupees").filter(|f| !f.is_empty()) {
        let plain = fee.bytes().all(|c| c.is_ascii_digit() || c == b'.') && fee.matches('.').count() <= 1 && !fee.starts_with('.') && !fee.ends_with('.');
        if !plain {
            return Err(back("india post: COD fee not a plain number"));
        }
    }
    Ok(field("originPincode").is_some_and(|p| pincode_ok(&p)))
}

const NDR_PHRASES: &[&str] = &[
    "ndr", "non-delivery", "non delivery", "undelivered", "not delivered", "delivery attempt failed", "failed delivery attempt",
    "consignee not available", "consignee unavailable", "consignee refused", "customer refused", "refused to accept", "refused delivery",
    "address incorrect", "incomplete address", "address not found", "incorrect address", "not reachable", "unreachable",
    "no response from consignee", "cod not ready", "cod amount not ready", "door locked", "shop closed",
];

/// `shipments.recordStatus`: a status set by hand for a courier with no tracking feed.
pub async fn shipments_record_status(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_shp6_record_status"), &i)?;
    let id = uid_at(&input, "shipmentId")?;
    let cols = returning_list(ctx, "shipment").await?;
    let row = query_opt_c(
        ctx,
        r#"select "provider", "status", "tracking", "waybill", "tracking_url", "delivered_at" is not null, "ndr_status", "ndr_reason", "order_id", "fulfillment_order_id" from "shipment" where "shipment"."id" = $1"#,
        &[&id],
    )
    .await?;
    let Some(row) = row else { return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Not Found"))) };
    let provider: String = row.get(0);
    if provider != "india-post" || !india_post_connected(ctx).await? {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "This courier sends its own tracking; refresh it instead.")));
    }
    let before_status: String = row.get(1);
    if before_status == "cancelled" {
        return Err(bad("This shipment was cancelled."));
    }
    let before_tracking: Option<Value> = row.get(2);
    let waybill: String = row.get(3);
    let tracking_url: Option<String> = row.get(4);
    let had_delivered_at: bool = row.get(5);
    let (ndr_status, ndr_reason): (Option<String>, Option<String>) = (row.get(6), row.get(7));
    let (order_id, fo_id): (Uuid, Option<Uuid>) = (row.get(8), row.get(9));

    let at = match s_at(&input, "at") {
        Some(a) if iso_ms(a) => a.to_string(),
        Some(_) => return Err(back("recordStatus: time not in toISOString form (TS sorts raw strings)")),
        None => iso_now(),
    };
    let status = s_at(&input, "status").ok_or_else(|| back("status"))?.to_string();
    let description = super::mo_values::js_trim(s_at(&input, "description").unwrap_or("")).to_string();
    let mut event = Map::new();
    event.insert("at".into(), json!(at));
    event.insert("status".into(), json!(status));
    event.insert("description".into(), json!(description));
    if let Some(l) = s_at(&input, "location").map(super::mo_values::js_trim).filter(|l| !l.is_empty()) {
        event.insert("location".into(), json!(l));
    }
    let mut events: Vec<Value> = match before_tracking.as_ref().and_then(|t| t.get("events")) {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(a)) => a.clone(),
        Some(_) => return Err(back("recordStatus: stored events not a list")),
    };
    for e in &events {
        if !e.get("at").and_then(Value::as_str).is_some_and(iso_ms) {
            return Err(back("recordStatus: a stored event time not in toISOString form"));
        }
    }
    events.push(Value::Object(event));
    events.sort_by(|a, b| a["at"].as_str().unwrap_or("").cmp(b["at"].as_str().unwrap_or("")));
    let last = events.last().cloned().unwrap_or(Value::Null);
    let new_status = last.get("status").and_then(Value::as_str).unwrap_or("").to_string();
    let mut tracking = Map::new();
    tracking.insert("waybill".into(), json!(waybill));
    tracking.insert("status".into(), json!(new_status));
    tracking.insert("events".into(), Value::Array(events.clone()));
    if let Some(u) = tracking_url.as_deref().filter(|u| !u.is_empty()) {
        tracking.insert("trackingUrl".into(), json!(u));
    }
    let tracking = Value::Object(tracking);

    // `applyTracking`.
    let found = new_status == "delivered" || new_status == "rto";
    let status_now = if before_status == "lost" && !found { "lost".to_string() } else { new_status.clone() };
    if before_status != "rto" && status_now == "rto" {
        return Err(back("recordStatus: parcel turns RTO (RTO task)"));
    }
    let resolving = found && matches!(ndr_status.as_deref(), Some("pending") | Some("action_taken"));
    if !found && new_status != "cancelled" {
        let text = last.get("description").and_then(Value::as_str).map(super::mo_values::js_trim).unwrap_or("");
        let lower = text.to_lowercase();
        if !lower.is_empty() && NDR_PHRASES.iter().any(|p| lower.contains(p)) {
            let open_same = matches!(ndr_status.as_deref(), Some("pending") | Some("action_taken")) && ndr_reason.as_deref() == Some(text);
            if !open_same {
                return Err(back("recordStatus: raises a failed delivery (NDR)"));
            }
        }
    }
    let delivered_at: Option<DateTime<Utc>> = if new_status == "delivered" && !had_delivered_at {
        let at = events
            .iter()
            .rev()
            .find(|e| e.get("status").and_then(Value::as_str) == Some("delivered"))
            .and_then(|e| e["at"].as_str())
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|d| d.with_timezone(&Utc));
        Some(at.unwrap_or_else(now))
    } else {
        None
    };
    // rust-api-ok: the column list comes from the table itself
    let sql = format!(
        // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL, column lists from the table)
        r#"update "shipment" set "status" = $1, "tracking" = $2, "delivered_at" = coalesce($3, "shipment"."delivered_at"), "updated_at" = $4 where "shipment"."id" = $5 returning {cols}"#
    );
    let mut fin = query_opt_c(ctx, &sql, &[&status_now, &tracking, &delivered_at, &now(), &id]).await?.ok_or_else(|| back("shipment gone"))?;
    let became_delivered = before_status != "delivered" && new_status == "delivered";
    let became_ofd = before_status != "out_for_delivery" && status_now == "out_for_delivery";
    if before_status != status_now {
        let mut carried: Vec<(Uuid, Option<Uuid>)> = vec![(order_id, fo_id)];
        for s in query_c(ctx, r#"select "order_id", "fulfillment_order_id" from "shipment_shared_order" where "shipment_shared_order"."shipment_id" = $1"#, &[&id]).await? {
            carried.push((s.get(0), s.get(1)));
        }
        for (o, _) in carried {
            super::order_recompute::recompute(ctx, o).await?;
            if became_ofd {
                outbox(ctx, "shipment.out_for_delivery", json!({ "orderId": o.to_string() })).await?;
            }
            if became_delivered {
                outbox(ctx, "order.delivered", json!({ "orderId": o.to_string() })).await?;
            }
        }
    }
    if resolving {
        // rust-api-ok: the column list comes from the table itself
        let sql = format!(
            // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL, column lists from the table)
            r#"update "shipment" set "ndr_status" = 'resolved', "updated_at" = $1 where ("shipment"."id" = $2 and "shipment"."store_id" = $3 and "shipment"."ndr_status" in ('pending', 'action_taken')) returning {cols}"#
        );
        if let Some(r) = query_opt_c(ctx, &sql, &[&now(), &id, &ctx.scope.member.store_id]).await? {
            outbox(ctx, "shipment.ndr_resolved", json!({ "orderId": order_id.to_string() })).await?;
            fin = r;
        }
    }
    let out = V::obj().set("shipment", row_v(&fin)).set("becameDelivered", V::Bool(became_delivered)).build();
    record_change(ctx, "shipments.recordStatus", &i, &out).await;
    Ok(out)
}

// ---- returns.create --------------------------------------------------------------------------

const DAY_MS: i64 = 86_400_000;
const CANCELLED: &str = "This order was cancelled, so there is nothing to return.";
const NOTHING_LEFT: &str = "Every item on this order is already being returned.";

/// `deliveredAtFor`.
async fn delivered_at_for(ctx: &Ctx<'_>, order: Uuid, own: Option<DateTime<Utc>>) -> R<Option<DateTime<Utc>>> {
    if own.is_some() {
        return Ok(own);
    }
    let row = query_opt_c(
        ctx,
        r#"select "tracking", "updated_at" from "shipment" where ("shipment"."order_id" = $1 and "shipment"."status" = 'delivered') order by "shipment"."updated_at" desc limit 1"#,
        &[&order],
    )
    .await?;
    let Some(row) = row else { return Ok(None) };
    let (tracking, updated): (Option<Value>, DateTime<Utc>) = (row.get(0), row.get(1));
    let scan = tracking
        .as_ref()
        .and_then(|t| t.get("events"))
        .and_then(Value::as_array)
        .and_then(|e| e.iter().rev().find(|e| e.get("status").and_then(Value::as_str) == Some("delivered")).cloned());
    let Some(scan) = scan else { return Ok(Some(updated)) };
    match scan.get("at") {
        Some(Value::String(s)) => match DateTime::parse_from_rfc3339(s) {
            Ok(d) if d.timestamp_millis() > 0 => Ok(Some(d.with_timezone(&Utc))),
            Ok(_) => Ok(Some(updated)),
            Err(_) => Err(back("returns.create: delivered scan time not RFC 3339 (JS Date parsing)")),
        },
        _ => Err(back("returns.create: delivered scan without a string time")),
    }
}

/// `returns.create` (`requestReturn` by the merchant): not held to the window or reasons.
pub async fn returns_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = parse_in(zprog!("in_ret6_create"), &i)?;
    let order = uid_at(&input, "orderId")?;
    let o = query_opt_c(ctx, r#"select "imported_from", "status", "delivered_at" from "order" where "order"."id" = $1 for update"#, &[&order]).await?;
    let Some(o) = o else { return Err(bad("Order not found")) };
    let (imported, status, own_delivered): (Option<String>, String, Option<DateTime<Utc>>) = (o.get(0), o.get(1), o.get(2));
    if imported.is_some() {
        return Err(bad("Imported orders are read-only."));
    }
    // `loadReturnPolicy`.
    let raw: Option<Value> = query_opt_c(ctx, r#"select "returns" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.and_then(|r| r.get(0));
    let raw = match raw {
        None | Some(Value::Null) => json!({}),
        Some(v) => v,
    };
    let policy = super::zparse::safe_parse(zprog!("ret2_policy"), &raw)
        .map_err(|e| back(format!("return policy: {e}")))?
        .ok_or_else(|| back("return policy: saved one does not parse (TS default)"))?;
    let enabled = policy.get("enabled").and_then(Value::as_bool).ok_or_else(|| back("policy.enabled"))?;
    let window = policy.get("windowDays").and_then(Value::as_i64).ok_or_else(|| back("policy.windowDays"))?;
    let restock = policy.get("restockAutomatically").and_then(Value::as_bool).ok_or_else(|| back("policy.restockAutomatically"))?;
    let delivered = delivered_at_for(ctx, order, own_delivered).await?;
    // `alreadyReturning`.
    let mut returning: Vec<(String, i64)> = Vec::new();
    for r in query_c(
        ctx,
        r#"select "return_request_line"."order_line_id"::text, "return_request_line"."quantity" from "return_request_line" inner join "return_request" on "return_request"."id" = "return_request_line"."return_request_id" where ("return_request"."order_id" = $1 and "return_request"."kind" in ('return', 'exchange', 'warranty') and "return_request"."status" in ('requested', 'approved', 'in_transit', 'received', 'resolved') and ("return_request"."kind" not in ('warranty') or "return_request"."status" not in ('resolved') or "return_request"."resolution" in ('refund', 'store_credit', 'exchange')))"#,
        &[&order],
    )
    .await?
    {
        let (id, q): (String, i32) = (r.get(0), r.get(1));
        match returning.iter_mut().find(|x| x.0 == id) {
            Some(x) => x.1 += i64::from(q),
            None => returning.push((id, i64::from(q))),
        }
    }
    // `returnEligibility`: the returnable units per line and why it is closed.
    let mut returnable: Vec<(String, i64)> = Vec::new();
    for l in query_c(ctx, r#"select "id"::text, "gift_card", "quantity", "fulfilled_quantity" from "order_line" where "order_line"."order_id" = $1"#, &[&order]).await? {
        let (id, gift, qty, packed): (String, bool, i32, i32) = (l.get(0), l.get(1), l.get(2), l.get(3));
        let shipped = i64::from(packed.min(qty).max(0));
        let left = if gift || shipped == 0 { 0 } else { (shipped - returning.iter().find(|x| x.0 == id).map_or(0, |x| x.1)).max(0) };
        returnable.push((id, left));
    }
    let why = if !enabled {
        "disabled"
    } else if status == "cancelled" || status == "draft" {
        "cancelled"
    } else if let Some(d) = delivered {
        let closes = d.timestamp_millis() + window * DAY_MS;
        if Utc::now().timestamp_millis() > closes {
            "window_closed"
        } else if !returnable.iter().any(|x| x.1 > 0) {
            "nothing_left"
        } else {
            "ok"
        }
    } else {
        "not_delivered"
    };
    if why == "cancelled" {
        return Err(bad(CANCELLED));
    }
    if why == "nothing_left" {
        return Err(bad(NOTHING_LEFT));
    }
    let reason = s_at(&input, "reason").ok_or_else(|| back("reason"))?.to_string();
    let mut wanted: Vec<(String, i64)> = Vec::new();
    for l in input.get("lines").and_then(Value::as_array).ok_or_else(|| back("lines"))? {
        let id = s_at(l, "orderLineId").ok_or_else(|| back("orderLineId"))?.to_string();
        let q = l.get("quantity").and_then(Value::as_i64).ok_or_else(|| back("quantity"))?;
        if q <= 0 {
            continue;
        }
        match wanted.iter_mut().find(|x| x.0 == id) {
            Some(x) => x.1 += q,
            None => wanted.push((id, q)),
        }
    }
    if wanted.is_empty() {
        return Err(bad("Choose at least one item."));
    }
    for (id, q) in &wanted {
        if *q > returnable.iter().find(|x| &x.0 == id).map_or(0, |x| x.1) {
            return Err(bad("You can not return more than was delivered."));
        }
    }
    // `nextReturnNumber`.
    let key = format!("return_number:{}", ctx.scope.member.store_id);
    query_opt_c(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))", &[&key]).await?;
    let number: i32 = query_opt_c(ctx, r#"select coalesce(max("number"), 0)::int from "return_request" where "return_request"."store_id" = $1"#, &[&ctx.scope.member.store_id])
        .await?
        .map(|r| r.get::<_, i32>(0))
        .unwrap_or(0)
        + 1;
    let note = s_at(&input, "note").map(super::mo_values::js_trim).filter(|n| !n.is_empty()).map(str::to_string);
    let photos: Vec<String> = Vec::new();
    let video: Option<String> = None;
    let cols = returning_list(ctx, "return_request").await?;
    let row = query_opt_c(
        ctx,
        // rust-api-ok: NEW_ID_SQL is a fixed fragment and the column list comes from the table itself
        &format!(
            // rust-api-ok: placeholders only; fixed fragments (NEW_ID_SQL, column lists from the table)
            r#"insert into "return_request" ("id", "store_id", "order_id", "number", "kind", "status", "reason", "customer_note", "photos", "video_url", "restock", "requested_by") values ({NEW_ID_SQL}, $1, $2, $3, 'return', 'requested', $4, $5, $6, $7, $8, 'merchant') returning {cols}"#
        ),
        &[&ctx.scope.member.store_id, &order, &number, &reason, &note, &photos, &video, &restock],
    )
    .await?
    .ok_or_else(|| back("return insert returned nothing"))?;
    let return_id: Uuid = row.try_get("id").map_err(|_| back("return id"))?;
    for (line, q) in &wanted {
        let line = Uuid::parse_str(line).map_err(|_| back("orderLineId"))?;
        let q = *q as i32;
        exec_c(
            ctx,
            // rust-api-ok: NEW_ID_SQL is a fixed fragment
            &format!(r#"insert into "return_request_line" ("id", "store_id", "return_request_id", "order_line_id", "quantity") values ({NEW_ID_SQL}, $1, $2, $3, $4)"#),
            &[&ctx.scope.member.store_id, &return_id, &line, &q],
        )
        .await?;
    }
    // `applyReturnWishes` by the merchant: no preference, never auto-approved.
    outbox(ctx, "return.requested", json!({ "orderId": order.to_string(), "returnId": return_id.to_string() })).await?;
    let out = row_v(&row);
    record_change(ctx, "returns.create", &i, &out).await;
    Ok(out)
}
