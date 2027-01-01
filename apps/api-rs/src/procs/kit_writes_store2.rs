//! Wave "store settings and platform", round 2 (26 Dec): what the first store wave left because
//! it needed couriers or a missing answer kind, now that every courier has a Rust adapter and a
//! local fake (couriers round 3).
//!
//! - Home: `dashboard.dismissCard` (answers `undefined`, oRPC's `{}` body).
//! - Courier app pages: `shipments.courierOverview`, `courierPickupPlaces`, `weightDisputes`,
//!   `productRecharges` (the bodies were written in kit_batch_b; TS logs every call to them as a
//!   change, so they are routed here with the same activity row).
//! - Shipments: `shipments.listNdrQueue` (the phone app's failed-delivery cards) and
//!   `shipments.listPickupOptions` (Create pickup's groups).
//! - Courier switch: `store.courierStates` (what switching each courier off would leave uncovered;
//!   TS logs it as a change).
//! - Courier checks: `store.verifyShipping` and the courier Connect pages' "Test connection"
//!   (`store.test<Courier>Connection`), with TS's per-store rate limit kept in Redis.
//! - "Report a bug": `bugReports.create` when the server has no GitHub token (the report is kept
//!   and printed; a screenshot goes to the store's own bucket).
//!
//! Outside calls go through the courier adapters and the storage client only (the parity harness
//! points both at local fakes). Anything that could hand back does so before the first outside
//! request; once a courier was asked, a branch api-rs cannot read becomes a plain answer
//! (`courier_core::changing`), never a hand-back.
use super::courier_core::{self as cc, Courier, CourierErr, Kind};
use super::kit_writes_a::{back, now};
use super::writes::{record_change, NEW_ID_SQL};
use super::{bad_input, cell, exec_c, query_c, query_one_c, In, R};
use crate::redis::Reply;
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{Map, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use uuid::Uuid;

fn store_id(ctx: &Ctx<'_>) -> Uuid {
    ctx.scope.member.store_id
}

fn internal() -> Out {
    Out::Err(RpcError::new("INTERNAL_SERVER_ERROR", 500, "Internal server error"))
}

/// `withoutBlanks(process.env)[k]`.
fn envv(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.trim().is_empty())
}

// ---- Rate limits (core `checkRateLimit` on the Redis store) ------------------------------------

static SEQ: AtomicU64 = AtomicU64::new(0);

/// `${now}-<6 base36 chars>`: unique per hit like TS's random suffix.
fn hit_member(now: i64) -> String {
    let mut x = SEQ.fetch_add(1, Ordering::Relaxed) ^ (std::process::id() as u64) << 20 ^ (now as u64).rotate_left(29);
    let mut s = String::new();
    for _ in 0..6 {
        let d = (x % 36) as u8;
        s.push(if d < 10 { (b'0' + d) as char } else { (b'a' + d - 10) as char });
        x /= 36;
    }
    format!("{now}-{s}")
}

fn int_reply(r: &Reply) -> Option<i64> {
    match r {
        Reply::Int(n) => Some(*n),
        Reply::Str(Some(b)) => std::str::from_utf8(b).ok()?.trim().parse().ok(),
        _ => None,
    }
}

/// `checkRateLimit(redisStore, rateLimitKey(name, id), { limit, windowMs })`, recorded like
/// `pay_core::test_connection_limit`. `Ok(None)` when allowed, `Ok(Some(minutes))` when refused
/// (`Math.ceil(retryAfterSeconds / 60)`). No Redis hands back (TS keeps its own count then).
pub(super) async fn rate_limit(ctx: &Ctx<'_>, name: &str, id: &str, limit: i64, window: i64) -> R<Option<i64>> {
    let rd = ctx.redis.ok_or_else(|| back(format!("no REDIS_URL ({name} rate limit)")))?;
    let now = chrono::Utc::now().timestamp_millis();
    let key = format!("ratelimit:{name}:{id}");
    let cmds = vec![
        vec!["ZREMRANGEBYSCORE".into(), key.clone(), "0".into(), (now - window).to_string()],
        vec!["ZADD".into(), key.clone(), now.to_string(), hit_member(now)],
        vec!["ZRANGE".into(), key.clone(), "0".into(), "0".into(), "WITHSCORES".into()],
        vec!["ZCARD".into(), key.clone()],
        vec!["PEXPIRE".into(), key, window.to_string()],
    ];
    let r = rd.pipeline(&cmds).await.map_err(|e| back(format!("redis: {e}")))?;
    if r.len() != 5 || r.iter().any(|x| matches!(x, Reply::Err(_))) {
        return Err(back("redis: bad rate-limit reply"));
    }
    if int_reply(&r[3]).unwrap_or(1) <= limit {
        return Ok(None);
    }
    let oldest = match &r[2] {
        Reply::Arr(Some(a)) if a.len() >= 2 => match &a[1] {
            Reply::Str(Some(b)) => std::str::from_utf8(b).ok().and_then(|s| s.parse::<f64>().ok()).filter(|f| f.is_finite()).map(|f| f as i64).unwrap_or(now),
            _ => now,
        },
        _ => now,
    };
    let retry_ms = (window - (now - oldest)).max(0);
    let secs = ((retry_ms + 999) / 1000).max(1);
    Ok(Some((secs + 59) / 60))
}

fn too_many(msg: String) -> Out {
    Out::Err(RpcError::new("TOO_MANY_REQUESTS", 429, msg))
}

// ---- Home ---------------------------------------------------------------------------------------

/// `dashboard.dismissCard` (`dismissHomeCard`): hide one smart card (or Undo). Answers `undefined`.
pub async fn dashboard_dismiss_card(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let key = i.opt_raw_str("key", 200)?.ok_or_else(|| bad_input("key"))?;
    if key.is_empty() {
        return Err(bad_input("key"));
    }
    let dismissed = i.opt_bool("dismissed")?.unwrap_or(true);
    let at = dismissed.then(now);
    exec_c(ctx, r#"update "home_card" set "dismissed_at" = $1 where "home_card"."key" = $2"#, &[&at, &key]).await?;
    let out = crate::rpc::undefined();
    record_change(ctx, "dashboard.dismissCard", &i, &out).await;
    Ok(out)
}

// ---- Courier app pages (bodies in kit_batch_b; TS logs each call) ------------------------------

pub async fn courier_overview(ctx: &Ctx<'_>, i: In) -> R<V> {
    let out = super::kit_batch_b::courier_overview(ctx, In::new(i.raw().clone())).await?;
    record_change(ctx, "shipments.courierOverview", &i, &out).await;
    Ok(out)
}

pub async fn courier_pickup_places(ctx: &Ctx<'_>, i: In) -> R<V> {
    let out = super::kit_batch_b::courier_pickup_places(ctx, In::new(i.raw().clone())).await?;
    record_change(ctx, "shipments.courierPickupPlaces", &i, &out).await;
    Ok(out)
}

pub async fn weight_disputes(ctx: &Ctx<'_>, i: In) -> R<V> {
    let out = super::kit_batch_b::weight_disputes(ctx, In::new(i.raw().clone())).await?;
    record_change(ctx, "shipments.weightDisputes", &i, &out).await;
    Ok(out)
}

pub async fn product_recharges(ctx: &Ctx<'_>, i: In) -> R<V> {
    let out = super::kit_batch_b::product_recharges(ctx, In::new(i.raw().clone())).await?;
    record_change(ctx, "shipments.productRecharges", &i, &out).await;
    Ok(out)
}

// ---- shipments.listNdrQueue ---------------------------------------------------------------------

/// Couriers whose own failed-delivery call takes "return it" (`NDR_TAKES_RETURN`).
const NDR_TAKES_RETURN: [&str; 3] = ["rapidshyp", "ekart", "shadowfax"];

/// `sendBackWay`.
fn send_back_way(provider: &str, rto_after_pickup: bool, ndr: bool) -> V {
    if rto_after_pickup {
        return V::S("rto".into());
    }
    if ndr && NDR_TAKES_RETURN.contains(&provider) {
        V::S("ndr".into())
    } else {
        V::Null
    }
}

const MAX_SAFE: i64 = 9_007_199_254_740_991;

/// `shipments.listNdrQueue` (`listNdrQueue`): parcels on their way with a failed delivery waiting
/// for the merchant, newest first, with what each courier takes over its API.
pub async fn list_ndr_queue(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let page = i.opt_int("page", 1, MAX_SAFE)?.unwrap_or(1);
    let per = i.opt_int("perPage", 1, 100)?.unwrap_or(25);
    let providers = cc::providers(ctx, false).await?;
    let reg = cc::registry(ctx).await?;
    let sid = store_id(ctx);
    let wh = r#""shipment"."store_id" = $1 and "shipment"."ndr_status" = 'pending' and "shipment"."status" in ('picked_up', 'in_transit', 'out_for_delivery')"#;
    let total: i64 = query_one_c(ctx, &format!(r#"select count(*) from "shipment" where ({wh})"#), &[&sid]).await?.get(0);
    let offset = (page - 1).checked_mul(per).ok_or_else(|| back("page far out"))?;
    let rows = query_c(
        ctx,
        &format!(
            r#"select "shipment"."id" as "id", "shipment"."order_id" as "orderId", "order"."number" as "orderNumber", "shipment"."waybill" as "waybill", "shipment"."provider" as "provider", "shipment"."service_label" as "serviceLabel", "shipment"."ndr_reason" as "reason", "shipment"."ndr_raised_at" as "raisedAt", coalesce("address"."name", "customer"."name") as "customerName", coalesce("address"."phone", "order"."phone") as "phone", "address"."city" as "city" from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" left join "address" on "address"."id" = "order"."shipping_address_id" left join "customer" on "customer"."id" = "order"."customer_id" where ({wh}) order by "shipment"."ndr_raised_at" desc, "shipment"."id" desc limit $2 offset $3"#
        ),
        &[&sid, &per, &offset],
    )
    .await?;
    let mut items = Vec::with_capacity(rows.len());
    for r in &rows {
        let pid: String = r.get("provider");
        let V::O(mut f) = super::kit::obj(r) else { return Err(internal()) };
        let p = providers.iter().find(|p| p.id() == pid);
        let caps = reg.get(&pid).map(|(_, c)| c).unwrap_or(&[]);
        let ndr = p.is_some_and(|p| p.has("ndrAction"));
        let label = match (p, reg.get(&pid)) {
            (Some(p), _) => p.label().to_string(),
            (None, Some((l, _))) => l.to_string(),
            (None, None) => pid.clone(),
        };
        f.push(("providerLabel".into(), V::S(label)));
        f.push(("canReattempt".into(), V::Bool(ndr)));
        f.push(("sendBack".into(), send_back_way(&pid, p.is_some() && caps.contains(&"rto_after_pickup"), ndr)));
        items.push(V::O(f));
    }
    Ok(V::obj().set("total", total).set("items", V::A(items)).build())
}

// ---- shipments.listPickupOptions ----------------------------------------------------------------

fn today() -> String {
    super::kit_batch8::day_key_ist(now().timestamp_millis())
}

/// A JSON string field, `None` when missing; anything else than text hands back.
fn json_text(v: Option<&Value>, what: &str) -> R<Option<String>> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(back(format!("{what} is not text"))),
    }
}

struct PickGroup {
    provider: String,
    place: String,
    has_anchor: bool,
    parcels: Vec<(bool, V)>,
}

/// `shipments.listPickupOptions` (`listPickupOptionsForStore`): for the chosen parcels, each
/// courier and place they leave from, with every other parcel of that courier still free for a
/// pickup and the pickups already scheduled there from today on.
pub async fn list_pickup_options(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let ids: Vec<Uuid> = i
        .opt_arr("shipmentIds", 1, 500, super::input::uuid_item)?
        .ok_or_else(|| bad_input("shipmentIds"))?
        .into_iter()
        .map(|s| s.parse::<Uuid>().map_err(|_| bad_input("shipmentIds")))
        .collect::<R<_>>()?;
    let settings = cc::shipping_settings(ctx).await?;
    let providers = cc::providers(ctx, false).await?;
    let reg = cc::registry(ctx).await?;
    let fallback = settings.pointer("/policy/warehouse/name").and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or("Warehouse").to_string();
    let today = today();
    let sid = store_id(ctx);
    let empty = || V::obj().set("today", today.clone()).set("groups", V::A(vec![])).build();

    let anchors = query_c(ctx, r#"select "id", "provider" from "shipment" where ("shipment"."store_id" = $1 and "shipment"."id" = any($2))"#, &[&sid, &ids]).await?;
    let mut provider_ids: Vec<String> = Vec::new();
    for a in &anchors {
        let p: String = a.get(1);
        if !provider_ids.contains(&p) && providers.iter().any(|x| x.id() == p) {
            provider_ids.push(p);
        }
    }
    if provider_ids.is_empty() {
        return Ok(empty());
    }
    let anchor_ids: Vec<Uuid> = anchors.iter().map(|a| a.get(0)).collect();

    let rows = query_c(
        ctx,
        r#"select "shipment"."id", "shipment"."provider", "shipment"."pickup_location_name", "location"."courier_pickup", "shipment"."waybill", "shipment"."weight_grams", "shipment"."created_at", "order"."id", "order"."number", coalesce("address"."name", "customer"."name"), "address"."city" from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" left join "address" on "address"."id" = "order"."shipping_address_id" left join "customer" on "customer"."id" = "order"."customer_id" left join "fulfillment_order" on "fulfillment_order"."id" = "shipment"."fulfillment_order_id" left join "location" on "location"."id" = "fulfillment_order"."location_id" where ("shipment"."store_id" = $1 and "shipment"."provider" = any($2) and "shipment"."status" = 'created' and "shipment"."pickup_id" is null) order by "shipment"."created_at" desc limit 500"#,
        &[&sid, &provider_ids],
    )
    .await?;
    let mut groups: Vec<PickGroup> = Vec::new();
    for r in &rows {
        let pid: String = r.get(1);
        let Some(p) = providers.iter().find(|p| p.id() == pid) else { continue };
        // `pickupPlaceName`: booked || pickup?.pickupName || provider default || fallback.
        let booked: Option<String> = r.get(2);
        let pickup: Option<Value> = r.get(3);
        let named = match pickup.as_ref() {
            None | Some(Value::Null) => None,
            Some(v) => json_text(v.get("pickupName"), "courier pickup name")?,
        };
        let own = json_text(p.field("defaultPickupLocationName").as_ref(), "defaultPickupLocationName")?;
        let place = [booked, named, own].into_iter().flatten().find(|s| !s.is_empty()).unwrap_or_else(|| fallback.clone());
        let id: Uuid = r.get(0);
        let anchor = anchor_ids.contains(&id);
        let parcel = V::obj()
            .set("shipmentId", cell(r, 0))
            .set("orderId", cell(r, 7))
            .set("orderNumber", cell(r, 8))
            .set("waybill", cell(r, 4))
            .set("customerName", cell(r, 9))
            .set("city", cell(r, 10))
            .set("weightGrams", cell(r, 5))
            .set("createdAt", cell(r, 6))
            .set("anchor", anchor)
            .build();
        match groups.iter_mut().find(|g| g.provider == pid && g.place == place) {
            Some(g) => {
                g.has_anchor |= anchor;
                g.parcels.push((anchor, parcel));
            }
            None => groups.push(PickGroup { provider: pid, place, has_anchor: anchor, parcels: vec![(anchor, parcel)] }),
        }
    }
    let wanted: Vec<PickGroup> = groups.into_iter().filter(|g| g.has_anchor).collect();
    if wanted.is_empty() {
        return Ok(empty());
    }

    // rust-api-ok: the store's locations (a handful), as TS reads them for the place's city and PIN
    let places = query_c(ctx, r#"select "name", "courier_pickup", "city", "pincode" from "location" where "location"."store_id" = $1"#, &[&sid]).await?;
    let open = query_c(
        ctx,
        r#"select "id", "provider", "pickup_location_name", "scheduled_for"::text, "time_from", "time_to", "provider_ref", "expected_package_count" from "shipment_pickup" where ("shipment_pickup"."store_id" = $1 and "shipment_pickup"."provider" = any($2) and "shipment_pickup"."status" = 'scheduled' and "shipment_pickup"."scheduled_for" >= ($3::text)::date) order by "shipment_pickup"."scheduled_for" asc"#,
        &[&sid, &provider_ids, &today],
    )
    .await?;
    let in_pickup: Vec<(Option<Uuid>, i32)> = if open.is_empty() {
        vec![]
    } else {
        let open_ids: Vec<Uuid> = open.iter().map(|p| p.get(0)).collect();
        query_c(
            ctx,
            r#"select "shipment"."pickup_id", "order"."number" from "shipment" inner join "order" on "order"."id" = "shipment"."order_id" where ("shipment"."store_id" = $1 and "shipment"."pickup_id" = any($2))"#,
            &[&sid, &open_ids],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect()
    };

    let mut out = Vec::with_capacity(wanted.len());
    for g in wanted {
        let provider = providers.iter().find(|p| p.id() == g.provider);
        let mut place_row = None;
        for l in &places {
            let name: String = l.get(0);
            let pickup: Option<Value> = l.get(1);
            let pn = match pickup.as_ref() {
                None | Some(Value::Null) => None,
                Some(v) => json_text(v.get("pickupName"), "courier pickup name")?,
            };
            let key = pn.filter(|s| !s.is_empty()).unwrap_or(name);
            if key == g.place {
                place_row = Some(l);
                break;
            }
        }
        let by_courier = reg.has(&g.provider, "pickup_at_booking");
        let default_name = match provider {
            Some(p) => json_text(p.field("defaultPickupLocationName").as_ref(), "defaultPickupLocationName")?,
            None => None,
        };
        let mut pickups = Vec::new();
        for p in &open {
            let pprov: String = p.get(1);
            if pprov != g.provider || by_courier {
                continue;
            }
            let pplace: Option<String> = p.get(2);
            let at = [pplace, default_name.clone()].into_iter().flatten().find(|s| !s.is_empty()).unwrap_or_else(|| fallback.clone());
            if at != g.place {
                continue;
            }
            let pid: Uuid = p.get(0);
            let mut numbers: Vec<i32> = in_pickup.iter().filter(|(x, _)| *x == Some(pid)).map(|(_, n)| *n).collect();
            numbers.sort();
            pickups.push(
                V::obj()
                    .set("id", cell(p, 0))
                    .set("scheduledFor", cell(p, 3))
                    .set("timeFrom", cell(p, 4))
                    .set("timeTo", cell(p, 5))
                    .set("providerRef", cell(p, 6))
                    .set("parcelCount", cell(p, 7))
                    .set("orderNumbers", V::A(numbers.into_iter().map(V::from).collect()))
                    .build(),
            );
        }
        // The anchors first, then the rest newest first (a stable sort).
        let mut parcels = g.parcels;
        parcels.sort_by_key(|(anchor, _)| !*anchor);
        out.push(
            V::obj()
                .set("key", format!("{}|{}", g.provider, g.place))
                .set("providerId", g.provider.clone())
                .set("providerLabel", provider.map(|p| p.label().to_string()).unwrap_or_else(|| g.provider.clone()))
                .set("place", g.place.clone())
                .set("city", place_row.map(|l| cell(l, 2)).unwrap_or(V::Null))
                .set("pincode", place_row.map(|l| cell(l, 3)).unwrap_or(V::Null))
                .set("parcels", V::A(parcels.into_iter().map(|(_, v)| v).collect()))
                .set("pickups", V::A(pickups))
                .build(),
        );
    }
    Ok(V::obj().set("today", today).set("groups", V::A(out)).build())
}

// ---- store.courierStates ------------------------------------------------------------------------

/// The pretend courier for development has its own switch.
const DEMO_COURIER: &str = "fake";

/// `AGGREGATOR_PROVIDERS`.
const AGGREGATORS: [&str; 3] = ["shiprocket", "rapidshyp", "shipway"];

/// `CARRIERS` keys, in order, with an ASCII test standing in for each `match` regex (ids only:
/// lowercase letters, digits and `-`).
fn carrier_key_of(id: &str) -> String {
    let word = |w: &str| {
        // `\bw\b` on an id: `-` and the ends are the only boundaries.
        id.split('-').any(|part| part == w) || id == w
    };
    let has = |s: &str| id.contains(s);
    let table: [(&str, bool); 15] = [
        ("delhivery", has("delhivery")),
        ("bluedart", has("bluedart")),
        ("dtdc", has("dtdc")),
        ("xpressbees", has("xpressbees")),
        ("ekart", has("ekart")),
        ("shadowfax", has("shadowfax")),
        ("ecom-express", has("ecomexpress")),
        ("india-post", has("indiapost") || has("speedpost")),
        ("amazon", has("amazon")),
        ("dhl", word("dhl")),
        ("fedex", has("fedex")),
        ("shipglobal", has("shipglobal")),
        ("gati", word("gati")),
        ("smartr", has("smartr")),
        ("professional", has("professional")),
    ];
    match table.iter().find(|(_, hit)| *hit) {
        Some((k, _)) => k.to_string(),
        None => id.trim_matches('-').to_string(),
    }
}

const CARRIER_KEYS: [&str; 15] = [
    "delhivery", "bluedart", "dtdc", "xpressbees", "ekart", "shadowfax", "ecom-express", "india-post", "amazon", "dhl", "fedex", "shipglobal", "gati", "smartr", "professional",
];

/// `directCarrier(providerId, '').key`; None for an id whose regex reading api-rs does not copy.
fn direct_carrier_key(id: &str) -> Option<String> {
    let mapped = match id {
        "indiapost" | "india-post" => "india-post",
        "dhl-express" => "dhl",
        other => other,
    };
    if CARRIER_KEYS.contains(&mapped) {
        return Some(mapped.to_string());
    }
    // `normaliseCarrier(id)`: plain ids only (no spaces, no weights to strip, no `--` runs).
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') || id.contains("--") {
        return None;
    }
    let k = carrier_key_of(id);
    Some(if k.is_empty() { "courier".into() } else { k })
}

/// `appCouldServe(providerId, sel)`.
fn app_could_serve(id: &str, sel: &Value) -> R<bool> {
    let aggregator = AGGREGATORS.contains(&id);
    let channel = match sel.get("channel") {
        None | Some(Value::Null) => "any".to_string(),
        Some(Value::String(s)) => s.clone(),
        Some(_) => return Err(back("route selector channel is not text")),
    };
    if channel == "direct" && aggregator {
        return Ok(false);
    }
    if channel == "aggregator" && !aggregator {
        return Ok(false);
    }
    if !["any", "direct", "aggregator", id].contains(&channel.as_str()) {
        return Ok(false);
    }
    if aggregator {
        return Ok(true);
    }
    let carrier = sel.get("carrier").and_then(Value::as_str);
    if carrier == Some("any") {
        return Ok(true);
    }
    let key = direct_carrier_key(id).ok_or_else(|| back(format!("directCarrier({id}) (regex reading)")))?;
    Ok(carrier == Some(key.as_str()))
}

struct SwitchCourier {
    id: String,
    active: bool,
    cod: bool,
}

fn served_by(sel: &Value, couriers: &[&SwitchCourier]) -> R<bool> {
    for c in couriers {
        if app_could_serve(&c.id, sel)? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn arr<'a>(v: Option<&'a Value>) -> &'a [Value] {
    v.and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// `ruleNames(rule, id)`.
fn rule_names(rule: &Value, id: &str) -> bool {
    match rule.get("mode").and_then(Value::as_str) {
        Some("preferred") => rule.get("providerId").and_then(Value::as_str) == Some(id),
        Some("per_zone") => arr(rule.get("zones")).iter().any(|z| z.get("providerId").and_then(Value::as_str) == Some(id)),
        _ => false,
    }
}

/// `store.courierStates` (`courierStates`): the connected courier apps in preference order, off
/// ones too, each with what switching it off would leave without a courier. TS logs the call.
pub async fn courier_states(ctx: &Ctx<'_>, i: In) -> R<V> {
    let reg = cc::registry(ctx).await?;
    let settings = cc::shipping_settings(ctx).await?;
    let enabled: Vec<String> = arr(settings.get("enabled")).iter().filter_map(|v| v.as_str().map(str::to_string)).collect();
    let ids: Vec<String> = enabled.into_iter().filter(|id| id != DEMO_COURIER && reg.get(id).is_some()).collect();
    if ids.is_empty() {
        let out = V::A(vec![]);
        record_change(ctx, "store.courierStates", &i, &out).await;
        return Ok(out);
    }
    let working = cc::providers(ctx, false).await?;
    let on = cc::active_ids(&settings);
    let cod_allowed = settings.pointer("/policy/codAllowed").and_then(Value::as_bool).unwrap_or(false);
    let mut couriers: Vec<SwitchCourier> = Vec::new();
    for p in working.iter().filter(|p| ids.iter().any(|x| x == p.id())) {
        let coverage = match p.field("coverage") {
            None | Some(Value::Null) => "domestic".to_string(),
            Some(Value::String(s)) => s,
            Some(_) => return Err(back("coverage is not text")),
        };
        let serves_in = coverage == "both" || coverage == "domestic";
        let cod_switch = match settings.get("providers").and_then(|ps| ps.get(p.id())).and_then(|c| c.get("codEnabled")) {
            None | Some(Value::Null) => true,
            Some(Value::String(s)) => s == "true",
            Some(_) => false,
        };
        couriers.push(SwitchCourier { id: p.id().to_string(), active: on.iter().any(|x| x == p.id()), cod: cod_allowed && serves_in && cod_switch });
    }
    // `namedRoutes`: enabled rules, and options that allow only some couriers.
    let mut routes: Vec<(String, Vec<Value>)> = Vec::new();
    if super::kit::installed(ctx).await?.iter().any(|a| a == "delivery-options") {
        for r in super::kit_writes_store::delivery_rules(ctx).await? {
            if r.get("enabled").and_then(Value::as_bool) != Some(true) {
                continue;
            }
            let mut sel: Vec<Value> = arr(r.get("routes")).to_vec();
            sel.extend(arr(r.get("alternatives")).iter().cloned());
            routes.push((r.get("name").and_then(Value::as_str).unwrap_or("").to_string(), sel));
        }
        for o in super::kit_writes_store::delivery_options(ctx).await? {
            let enabled = o.get("enabled").and_then(Value::as_bool) == Some(true);
            if enabled && o.pointer("/routes/mode").and_then(Value::as_str) == Some("allow") {
                routes.push((o.get("name").and_then(Value::as_str).unwrap_or("").to_string(), arr(o.pointer("/routes/selectors")).to_vec()));
            }
        }
    }
    // rust-api-ok: TS reads every calculated rate with a courier (no order; a store has a few)
    let rates: Vec<(String, String)> = query_c(ctx, r#"select "name", "courier_app_id" from "shipping_rate" where "shipping_rate"."courier_app_id" is not null"#, &[])
        .await?
        .iter()
        .filter_map(|r| {
            let id: Option<String> = r.get(1);
            id.filter(|s| !s.is_empty()).map(|id| (r.get::<_, String>(0), id))
        })
        .collect();
    let rule = settings.get("courierRule").cloned().unwrap_or(Value::Null);
    let mut out = Vec::with_capacity(ids.len());
    for id in &ids {
        let active = on.iter().any(|x| x == id);
        let impact = if active {
            // `courierOffImpact(id, facts)`.
            let now_on: Vec<&SwitchCourier> = couriers.iter().filter(|c| c.active).collect();
            let left: Vec<&SwitchCourier> = now_on.iter().copied().filter(|c| c.id != *id).collect();
            let me = now_on.iter().find(|c| c.id == *id);
            let mut rule_list = Vec::new();
            for (name, sels) in &routes {
                let mut any_now = false;
                for s in sels {
                    if served_by(s, &now_on)? {
                        any_now = true;
                        break;
                    }
                }
                if !any_now {
                    continue;
                }
                let mut any_left = false;
                for s in sels {
                    if served_by(s, &left)? {
                        any_left = true;
                        break;
                    }
                }
                if !any_left {
                    rule_list.push(V::S(name.clone()));
                }
            }
            V::obj()
                .set("last", left.is_empty())
                .set("onlyCod", me.is_some_and(|m| m.cod) && !left.iter().any(|c| c.cod))
                .set("rules", V::A(rule_list))
                .set("rates", V::A(rates.iter().filter(|(_, c)| c == id).map(|(n, _)| V::S(n.clone())).collect()))
                .set("bookingRule", rule_names(&rule, id))
                .build()
        } else {
            V::Null
        };
        out.push(
            V::obj()
                .set("id", id.clone())
                .set("label", reg.get(id).map(|(l, _)| l.to_string()).unwrap_or_else(|| id.clone()))
                .set("active", active)
                .set("impact", impact)
                .build(),
        );
    }
    let out = V::A(out);
    record_change(ctx, "store.courierStates", &i, &out).await;
    Ok(out)
}

// ---- store.verifyShipping and the courier "Test connection" buttons ----------------------------

/// `{ ok, message }` from a `verifyCredentials` answer (TS returns it as the adapter built it).
fn verify_answer(v: Value) -> R<V> {
    match &v {
        Value::Object(m) if m.get("ok").is_some_and(Value::is_boolean) && m.get("message").is_some_and(Value::is_string) => Ok(V::J(v)),
        _ => Err(back("verifyCredentials answer shape")),
    }
}

/// A courier error that escaped a TS handler: a 500; a branch api-rs cannot read hands back only
/// while nothing was sent (`changing` already turned a later one into `Plain`).
fn escaped(err: CourierErr) -> Out {
    match err {
        CourierErr::Port(why) => back(why),
        _ => internal(),
    }
}

/// `store.verifyShipping` (`verifyShippingCredentials`): the primary courier's own check. Not
/// logged (NOT_A_CHANGE).
pub async fn verify_shipping(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let all = cc::providers(ctx, true).await?;
    // `primaryShippingProvider`: the first active courier that serves India, else the first.
    let serves_in = |p: &dyn Courier| match p.field("coverage") {
        None | Some(Value::Null) => true,
        Some(Value::String(c)) => c == "domestic" || c == "both",
        Some(_) => false,
    };
    let Some(p) = all.iter().find(|p| serves_in(p.as_ref())).or_else(|| all.first()) else {
        return Ok(V::obj().set("ok", false).set("message", "No courier is enabled.").build());
    };
    let v = cc::changing(p.verify_credentials()).await.map_err(escaped)?;
    verify_answer(v)
}

/// The couriers whose Connect page test api-rs answers. RapidShyp and Shipway also list their
/// pickup locations (`listPickupLocations`, not on the Rust trait): those stay on TS.
pub const TESTED_COURIERS: [(&str, &str); 8] = [
    ("store.testDelhiveryConnection", "delhivery"),
    ("store.testShiprocketConnection", "shiprocket"),
    ("store.testXpressbeesConnection", "xpressbees"),
    ("store.testEkartConnection", "ekart"),
    ("store.testShadowfaxConnection", "shadowfax"),
    ("store.testDhlExpressConnection", "dhl-express"),
    ("store.testFedexConnection", "fedex"),
    ("store.testShipglobalConnection", "shipglobal"),
];

fn no(msg: impl Into<String>) -> V {
    V::obj().set("ok", false).set("message", msg.into()).build()
}

/// `describeConnectionError(label, error)`.
fn connection_error(label: &str, err: &CourierErr) -> String {
    match err {
        CourierErr::Courier { kind, .. } => match kind {
            Kind::Auth => format!("{label} didn't accept this token. Generate a fresh one from {label} One → Settings → API Setup and paste it in within 5 minutes - it's only shown once."),
            Kind::Timeout => format!("{label} did not answer in time. Check your internet connection and try again."),
            Kind::RateLimited => format!("{label} is rate limiting requests right now. Wait a minute and try again."),
            Kind::Unavailable => format!("Could not reach {label} right now. Try again in a moment."),
            _ => format!("{label} sent back something we didn't expect. Try again in a moment."),
        },
        CourierErr::Plain(m) | CourierErr::Port(m) => m.clone(),
    }
}

/// `store.test<Courier>Connection` (`courierConnectionTest` → `testShippingConnection`): the
/// form's values (a masked secret is the saved one) through one harmless read at the courier.
/// Never logged (a `test` name).
pub async fn test_courier_connection(ctx: &Ctx<'_>, i: In, provider_id: &str) -> R<V> {
    let Some(Value::Object(o)) = Some(i.raw()) else { return Err(bad_input("not an object")) };
    let Some(Value::Object(raw)) = o.get("fields") else { return Err(bad_input("fields")) };
    if !raw.values().all(Value::is_string) {
        return Err(bad_input("fields"));
    }
    courier_test(ctx, raw, provider_id, "shipping-test-connection", None).await
}

/// `testShippingConnection` after the limit's name is chosen: the store's registry, or (for
/// `apps.testConnection`, an app not installed yet) the deployment's (`deployment`).
pub(super) async fn courier_test(ctx: &Ctx<'_>, raw: &Map<String, Value>, provider_id: &str, limit_name: &str, deployment: Option<super::orders_get::Registry>) -> R<V> {
    // Everything that could hand back is read before the rate limit counts the try.
    let reg = match deployment {
        Some(r) => r,
        None => cc::registry(ctx).await?,
    };
    let settings = cc::shipping_settings(ctx).await?;
    cc::decrypt_all(ctx, &settings)?;
    let factory = cc::factory(provider_id).ok_or_else(|| back(format!("courier {provider_id}: adapter not ported")))?;
    let registered = reg.get(provider_id);
    let stored_raw = settings.get("providers").and_then(|p| p.get(provider_id)).cloned();
    let stored = match stored_raw {
        None | Some(Value::Null) => Map::new(),
        Some(v) => match cc::decrypt_config(ctx, &v)? {
            Value::Object(m) => m,
            _ => return Err(back("stored courier settings are not an object")),
        },
    };
    if !stored.values().all(|v| v.is_string()) {
        return Err(back("stored courier settings hold a value that is not text (JS truthiness)"));
    }
    let merged = merge_masked(&stored, raw);

    if let Some(m) = rate_limit(ctx, limit_name, &store_id(ctx).to_string(), 5, 5 * 60_000).await? {
        return Err(too_many(format!("Too many attempts. Try again in about {m} minute(s).")));
    }
    let Some((label, _)) = registered else { return Ok(no("This courier is not available.")) };
    let merged = match merged {
        Ok(m) => m,
        Err(_) => return Ok(no("To change where this connects, type the secret again (it is not reused for a new address).")),
    };
    let provider = match (factory.make)(&Value::Object(merged.clone())) {
        Ok(p) => p,
        Err(errors) => return Ok(no(errors.join(", "))),
    };
    let pincode = merged.get("originPincode").and_then(Value::as_str).map(|s| super::input::js_trim(s).to_string()).unwrap_or_default();
    if pincode.is_empty() || !cc::valid_pincode(Some(&pincode)) {
        return Ok(no("Enter a valid 6-digit origin PIN code first."));
    }
    if provider.field("coverage").as_ref().and_then(Value::as_str) == Some("international") {
        // Outside TS's try: a thrown error is a 500 there.
        let check = cc::changing(provider.verify_credentials()).await.map_err(escaped)?;
        let ok = check.get("ok").and_then(Value::as_bool).ok_or_else(|| back("verifyCredentials answer shape"))?;
        let msg = check.get("message").and_then(Value::as_str).ok_or_else(|| back("verifyCredentials answer shape"))?.to_string();
        return Ok(V::obj().set("ok", ok).set("message", msg).build());
    }
    let q = serde_json::json!({ "originPincode": pincode, "destinationPincode": pincode });
    let answer = cc::changing(async {
        let result = provider.check_serviceability(&q).await?;
        // `!result.serviceable`: the adapters answer a boolean.
        if result.get("serviceable") != Some(&Value::Bool(true)) {
            return Ok(no(format!("{label} accepted the token, but does not currently serve PIN {pincode}. Double check the origin PIN code.")));
        }
        if factory.serviceability_without_credentials {
            let check = provider.verify_credentials().await?;
            if check.get("ok").and_then(Value::as_bool) != Some(true) {
                let msg = check.get("message").and_then(Value::as_str).ok_or_else(|| CourierErr::port("verifyCredentials answer shape"))?;
                return Ok(no(msg));
            }
        }
        // RapidShyp and Shipway also list their pickup places; a failure there never fails the
        // test (`.catch(() => undefined)`), and an empty list is left out.
        let mut answer = V::obj().set("ok", true).set("message", format!("Connected - {label} serves {pincode}."));
        if provider.has("listPickupLocations") {
            if let Ok(list) = provider.list_pickup_locations().await {
                if !list.is_empty() {
                    answer = answer.set("pickupLocations", V::J(Value::Array(list)));
                }
            }
        }
        Ok(answer.build())
    })
    .await;
    match answer {
        Ok(v) => Ok(v),
        // Nothing was sent yet: TS answers it whole.
        Err(CourierErr::Port(why)) => Err(back(why)),
        Err(e) => Ok(no(connection_error(label, &e))),
    }
}

const DESTINATION_KEYS: [&str; 5] = ["baseUrl", "endpoint", "host", "accountId", "bucket"];

fn is_masked(v: Option<&Value>) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| s.starts_with("••••"))
}

/// `mergeMaskedSecrets(stored, raw)` (every value text: checked by the caller).
pub(super) fn merge_masked(stored: &Map<String, Value>, raw: &Map<String, Value>) -> Result<Map<String, Value>, String> {
    let truthy = |k: &str| stored.get(k).and_then(Value::as_str).is_some_and(|s| !s.is_empty());
    if raw.iter().any(|(k, v)| is_masked(Some(v)) && truthy(k)) {
        let mut keys: Vec<&String> = raw.keys().collect();
        for k in stored.keys() {
            if !keys.contains(&k) {
                keys.push(k);
            }
        }
        for key in keys {
            if !DESTINATION_KEYS.contains(&key.as_str()) || is_masked(raw.get(key)) {
                continue;
            }
            let before = super::input::js_trim(stored.get(key).and_then(Value::as_str).unwrap_or("")).to_string();
            let after = match raw.get(key) {
                Some(v) => super::input::js_trim(v.as_str().unwrap_or("")).to_string(),
                None => before.clone(),
            };
            if before != after {
                return Err(key.clone());
            }
        }
    }
    Ok(raw.iter().map(|(k, v)| (k.clone(), if is_masked(Some(v)) && truthy(k) { stored[k].clone() } else { v.clone() })).collect())
}

// ---- bugReports.create ----------------------------------------------------------------------------

const BUG_SUMMARY_MAX: usize = 200;
const BUG_DETAILS_MAX: usize = 4000;
const BUG_ERRORS_MAX: usize = 20;
const BUG_ERROR_LENGTH_MAX: usize = 500;
const SCREENSHOT_MAX_BYTES: usize = 2 * 1024 * 1024;
/// `'data:image/jpeg;base64,'.length + Math.ceil(SCREENSHOT_MAX_BYTES / 3) * 4`.
const SCREENSHOT_DATA_URL_MAX: usize = 23 + SCREENSHOT_MAX_BYTES.div_ceil(3) * 4;

fn u16len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `z.string().max(max)` (required, no trim).
fn req_str(o: &Map<String, Value>, k: &str, max: usize) -> R<String> {
    match o.get(k) {
        Some(Value::String(s)) if u16len(s) <= max => Ok(s.clone()),
        _ => Err(bad_input(k)),
    }
}

/// `z.string().max(max).optional()`.
fn opt_str(o: &Map<String, Value>, k: &str, max: usize) -> R<Option<String>> {
    match o.get(k) {
        None => Ok(None),
        Some(Value::String(s)) if u16len(s) <= max => Ok(Some(s.clone())),
        _ => Err(bad_input(k)),
    }
}

/// `BUG_REPORTS_ENABLED` as the env schema's `flag` reads it; a value it refuses hands back
/// (loadEnv throws in TS).
fn bug_reports_enabled() -> R<bool> {
    let v = envv("BUG_REPORTS_ENABLED").unwrap_or_else(|| "false".into());
    match v.trim().to_lowercase().as_str() {
        "true" | "1" | "yes" => Ok(true),
        "false" | "0" | "no" => Ok(false),
        _ => Err(back("BUG_REPORTS_ENABLED (loadEnv refuses)")),
    }
}

/// A decoded screenshot, or the refusal TS words (`InvalidScreenshot`).
enum Shot {
    Ok { bytes: Vec<u8>, content_type: &'static str, ext: &'static str },
    Refused(&'static str),
}

/// `decodeScreenshot(dataUrl)`.
fn decode_screenshot(data_url: &str) -> R<Shot> {
    use base64::engine::{general_purpose::GeneralPurpose, DecodePaddingMode, GeneralPurposeConfig};
    use base64::Engine;
    const BAD: &str = "The screenshot must be a PNG or JPEG image.";
    let re = regex::Regex::new(r"^data:(image/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$").expect("re");
    let Some(c) = re.captures(data_url) else { return Ok(Shot::Refused(BAD)) };
    let content_type: &'static str = if &c[1] == "image/png" { "image/png" } else { "image/jpeg" };
    let body = c[2].trim_end_matches('=');
    // Buffer.from(s, 'base64') drops a lone last character; api-rs does not copy that.
    if body.len() % 4 == 1 {
        return Err(back("screenshot base64 with a lone last character (Buffer reads it its own way)"));
    }
    let engine = GeneralPurpose::new(&base64::alphabet::STANDARD, GeneralPurposeConfig::new().with_decode_allow_trailing_bits(true).with_decode_padding_mode(DecodePaddingMode::RequireNone));
    let bytes = engine.decode(body).map_err(|_| back("screenshot base64 (Buffer reads it its own way)"))?;
    if bytes.len() > SCREENSHOT_MAX_BYTES {
        return Ok(Shot::Refused("The screenshot is over 2 MB."));
    }
    let png = [0x89u8, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    let jpeg = [0xffu8, 0xd8, 0xff];
    let real = if content_type == "image/png" { bytes.starts_with(&png) } else { bytes.starts_with(&jpeg) };
    if !real {
        return Ok(Shot::Refused(BAD));
    }
    Ok(Shot::Ok { bytes, content_type, ext: if content_type == "image/png" { "png" } else { "jpg" } })
}

/// core `scrubSecrets` on ASCII text (None: text api-rs does not scrub like JS's regexes).
pub(crate) fn scrub_secrets(text: &str) -> Option<String> {
    if !text.is_ascii() {
        return None;
    }
    const RED: &str = "[redacted]";
    let re = |p: &str| regex::Regex::new(p).expect("scrub re");
    let bearer = re(r"(?i)\bBearer\s+[A-Za-z0-9\-._~+/]+=*");
    let github = re(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b");
    let pair = re(r#"(?i)(["']?\b[\w-]*(?:token|secret|passw(?:or)?d|pwd|key|otp|signature|session|cookie|credential|auth)[\w-]*["']?\s*[:=]\s*["']?)([^\s"'&,;)}\]<>\[]+)"#);
    let code_after = re(r"(?i)\b(code|otp|pin)\b([^\d\n]{0,20}?)\b\d{6}\b");
    let six = re(r"\b\d{6}\b");
    let then_word = re(r"(?i)^\d[^\d\n]{0,20}\b(?:code|otp|pin)\b");
    let long_hex = re(r"\b[0-9a-fA-F]{33,}\b");
    let long_b64 = re(r"[A-Za-z0-9+/_-]{33,}={0,2}");

    let s = bearer.replace_all(text, format!("Bearer {RED}").as_str()).into_owned();
    let s = github.replace_all(&s, RED).into_owned();
    let s = pair.replace_all(&s, |c: &regex::Captures| format!("{}{RED}", &c[1])).into_owned();
    let s = code_after.replace_all(&s, |c: &regex::Captures| format!("{}{}{RED}", &c[1], &c[2])).into_owned();
    // `\b\d{6}\b(?=[^\d\n]{0,20}\b(?:code|otp|pin)\b)`: the lookahead checked from the last digit
    // so `\b` sees the same character before it.
    let mut out = String::with_capacity(s.len());
    let mut last = 0;
    for m in six.find_iter(&s) {
        if then_word.is_match(&s[m.end() - 1..]) {
            out.push_str(&s[last..m.start()]);
            out.push_str(RED);
            last = m.end();
        }
    }
    out.push_str(&s[last..]);
    let s = long_hex.replace_all(&out, RED).into_owned();
    let random = |r: &str| r.bytes().any(|b| b.is_ascii_digit()) && r.bytes().any(|b| b.is_ascii_lowercase()) && r.bytes().any(|b| b.is_ascii_uppercase());
    Some(long_b64.replace_all(&s, |c: &regex::Captures| if random(&c[0]) { RED.to_string() } else { c[0].to_string() }).into_owned())
}

/// `randomUUID()`.
fn random_uuid() -> R<Uuid> {
    use ring::rand::SecureRandom;
    let mut b = [0u8; 16];
    ring::rand::SystemRandom::new().fill(&mut b).map_err(|_| back("no random bytes"))?;
    Ok(uuid::Builder::from_random_bytes(b).into_uuid())
}

/// `bugReports.create` ("Report a bug"): with no `GITHUB_ISSUES_TOKEN` the report is kept beside
/// nothing (TS prints the would-be issue to its log) and answers `{ number: null, url: null,
/// logged: true }`. A server with a token files a GitHub issue: that stays on TS (no fake).
pub async fn bug_report_create(ctx: &Ctx<'_>, i: In) -> R<V> {
    if envv("GITHUB_ISSUES_TOKEN").is_some() {
        return Err(back("bug report with a GitHub token (TS files the issue)"));
    }
    let Value::Object(o) = i.raw() else { return Err(bad_input("not an object")) };
    let summary_raw = req_str(o, "summary", usize::MAX)?;
    let summary = super::input::js_trim(&summary_raw).to_string();
    if summary.is_empty() || u16len(&summary) > BUG_SUMMARY_MAX {
        return Err(bad_input("summary"));
    }
    let details = opt_str(o, "details", BUG_DETAILS_MAX)?;
    let path = req_str(o, "path", 1000)?;
    let _viewport = req_str(o, "viewport", 40)?;
    let _ua = req_str(o, "userAgent", 600)?;
    match o.get("recentErrors") {
        Some(Value::Array(a)) if a.len() <= BUG_ERRORS_MAX && a.iter().all(|e| e.as_str().is_some_and(|s| u16len(s) <= BUG_ERROR_LENGTH_MAX)) => {}
        _ => return Err(bad_input("recentErrors")),
    }
    let screenshot = opt_str(o, "screenshot", SCREENSHOT_DATA_URL_MAX)?;
    if !bug_reports_enabled()? {
        return Err(Out::Err(RpcError::forbidden("Bug reports are off on this server.")));
    }
    // Read before the rate limit counts the report: the texts as TS scrubs them, the screenshot
    // and where it would go.
    let title = scrub_secrets(&summary).ok_or_else(|| back("bug report text that is not ASCII (scrubSecrets regexes)"))?;
    let description = scrub_secrets(super::input::js_trim(details.as_deref().unwrap_or(""))).ok_or_else(|| back("bug report text that is not ASCII (scrubSecrets regexes)"))?;
    let page = scrub_secrets(&path).ok_or_else(|| back("bug report text that is not ASCII (scrubSecrets regexes)"))?;
    let shot = match &screenshot {
        Some(s) => Some(decode_screenshot(s)?),
        None => None,
    };
    let storage = match &shot {
        Some(Shot::Ok { .. }) => match super::storage::provider_for(ctx).await? {
            p @ super::storage::Provider::S3(_) => Some(p),
            super::storage::Provider::Local { .. } => return Err(back("bug report screenshot on local storage (TS writes its own folder)")),
        },
        _ => None,
    };

    let user = ctx.session;
    if let Some(m) = rate_limit(ctx, "bug-report", &user.user_id, 10, 60 * 60_000).await? {
        return Err(too_many(format!("You have sent a lot of reports. Try again in about {m} minute(s).")));
    }
    let screenshot_url = match (shot, storage) {
        (Some(Shot::Refused(msg)), _) => return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, msg))),
        (Some(Shot::Ok { bytes, content_type, ext }), Some(p)) => {
            let key = format!("stores/{}/bug-reports/{}.{ext}", store_id(ctx), random_uuid()?);
            // Once the bucket was asked, a failure is TS's thrown error (a 500), never a hand-back.
            p.put(&key, &bytes, content_type).await.map_err(|_| internal())?;
            Some(p.public_url(&key))
        }
        _ => None,
    };
    println!("[bug report] api-rs kept a report without GITHUB_ISSUES_TOKEN: {title}");
    exec_c(
        ctx,
        &format!(
            // rust-api-ok: the id default is writes::NEW_ID_SQL; every value is bound
            r#"insert into "bug_report" ("id", "store_id", "reporter_user_id", "reporter_email", "reporter_name", "title", "description", "page", "screenshot_url", "github_issue_number", "github_issue_url") values ({NEW_ID_SQL}, $1, $2, $3, $4, $5, $6, $7, $8, null, null)"#
        ),
        &[&store_id(ctx), &user.user_id, &user.email, &user.name, &title, &description, &page, &screenshot_url],
    )
    .await?;
    let out = V::obj().set("number", V::Null).set("url", V::Null).set("logged", true).build();
    record_change(ctx, "bugReports.create", &i, &out).await;
    Ok(out)
}
