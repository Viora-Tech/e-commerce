//! Shipping and store settings leftovers (29 Dec, wave A2): what the courier and payment rounds
//! left on TS that api-rs can now answer the same way.
//!
//! Ported:
//! - `store.testRapidshypConnection`, `store.testShipwayConnection` (`courierConnectionTest` →
//!   `testShippingConnection`): kit_writes_store2's courier test, now with the courier's
//!   `listPickupLocations` (courier_rapidshyp / courier_shipway) added to a passing test, as TS
//!   does (a failed list never fails the test; an empty one is left out).
//! - `store.testDecentroConnection` (`testPaymentConnection(.., 'decentro', fields)` →
//!   `DecentroProvider.testConnection`): the saved key set the form's masked values stand for,
//!   `validateConfig`, then one `GET /v3/payments/transaction/status` for a made-up reference at
//!   the collections host (`DECENTRO_BASE_URL` in tests: a local fake), every answer in TS's
//!   words. The `payments-test-connection` limit is counted after every check that could hand
//!   back, as `payments.testConnection` does.
//! - `shipments.reship` (`reshipLostShipment`): the lost parcel's checks, its packed units leave
//!   stock again (`adjustStock`, reason `other`, the lost AWB in the note), `reshipped_at`, the
//!   timeline note and `recomputeOrderStatuses`. Too little stock is TS's PRECONDITION_FAILED.
//! - `deliveryOptions.ruleSuggestions` (`loadSuggestionProfiles` + `ruleSuggestions`): pure over
//!   the shipping profiles (kit_batch7) and the saved route rules (kit_writes_store).
//!
//! Hands back to TS (not routed here, so api-rs answers 501 and TS runs them whole):
//! - `deliveryOptions.overview`, `status`, `routeCatalogue`, `tryPin`: they need
//!   `activeShippingProviders` with `connectedApps`, the checkout health store
//!   (`context.deliveryHealth`: breaker state, per-hour counters) and the whole resolve engine with
//!   its trace; the engine in storefront-rs prices checkout but has no admin trace or route
//!   catalogue yet.
//! - `shipments.prepare`, `shipments.quote` (`prepareShipments` / `quoteShipments`: box presets,
//!   saved courier orders, every courier's quote with Cheapest / Fastest / Recommended).
//! - `shipments.importCourierBill` (reads .xlsx wallet exports; api-rs has no workbook reader).
//! - `store.estimateDelivery` (`estimateForStore`), `store.verifyStorage` and
//!   `store.testStorageConnection` (the AWS SDK's error names and the browser CORS check), and
//!   `store.updatePayments` (`prepareProviderSettings` re-encrypting every gateway's key sets:
//!   sensitive, and its exact checks are not all in Rust yet).
//!
//! Inside a ported procedure, anything that could hand back does so before the first write and
//! before any outside call; once a partner was asked, the answer is always given here.
use super::kit_writes_a::{back, now};
use super::pay_core as pc;
use super::pay_net::{header_ok, js_string, send, Got, NetErr};
use super::writes::record_change;
use super::{exec_c, query_c, query_opt_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::{json, Map, Value};
use std::time::Duration;
use uuid::Uuid;

const fn spec(p: &'static str, write: bool) -> Spec {
    Spec { required: Some(p), any: &[], write }
}

pub const ROUTES: &[(&str, Spec)] = &[
    // Of the courier tests only Delhivery's is in TS's READ_PATHS: these two are writes there.
    ("store.testRapidshypConnection", spec("settings.manage", true)),
    ("store.testShipwayConnection", spec("settings.manage", true)),
    // READ_PATHS ("Test connection" buttons).
    ("store.testDecentroConnection", spec("settings.manage", false)),
    ("shipments.reship", spec("orders.fulfil", true)),
    // `ruleSuggestions` is no read verb: a write in the catalogue (logged, can wait in Approvals).
    ("deliveryOptions.ruleSuggestions", spec("settings.read", true)),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "store.testRapidshypConnection" => super::kit_writes_store2::test_courier_connection(ctx, i, "rapidshyp").await,
        "store.testShipwayConnection" => super::kit_writes_store2::test_courier_connection(ctx, i, "shipway").await,
        "store.testDecentroConnection" => test_decentro(ctx, i).await,
        "shipments.reship" => reship(ctx, i).await,
        "deliveryOptions.ruleSuggestions" => rule_suggestions(ctx, i).await,
        _ => return None,
    })
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

fn precondition(msg: &str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg))
}

// ---- store.testDecentroConnection ---------------------------------------------------------------

/// `DECENTRO_HOSTS.collections`.
fn decentro_host(mode: &str) -> &'static str {
    if mode == "live" {
        "https://api.decentro.tech"
    } else {
        "https://staging.api.decentro.tech"
    }
}

/// `DECENTRO_TIMEOUT_MS`.
const DECENTRO_TIMEOUT: Duration = Duration::from_secs(15);

/// What `testPaymentConnection` gives before any request.
enum DecentroPlan {
    Answer(Value),
    Send { url: String, headers: Vec<(&'static str, String)> },
}

fn result(ok: bool, message: impl Into<String>) -> Value {
    json!({ "ok": ok, "message": message.into() })
}

/// `z.object({ fields: z.record(z.string(), z.string()) })`.
fn fields_in(i: &In) -> R<Map<String, Value>> {
    let Value::Object(o) = i.raw() else { return Err(bad("not an object")) };
    let Some(Value::Object(f)) = o.get("fields") else { return Err(bad("fields")) };
    if !f.values().all(Value::is_string) {
        return Err(bad("fields"));
    }
    Ok(f.clone())
}

fn rand_hex(n: usize) -> R<String> {
    use ring::rand::SecureRandom;
    let mut b = vec![0u8; n];
    ring::rand::SystemRandom::new().fill(&mut b).map_err(|_| back("no randomness"))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// `testPaymentConnection(tx, storeId, payments, env, 'decentro', fields)` up to the request.
async fn plan_decentro(ctx: &Ctx<'_>, fields: &Map<String, Value>) -> R<DecentroPlan> {
    let reg = pc::registry(ctx).await?;
    if !pc::in_registry(&reg, "decentro") {
        return Ok(DecentroPlan::Answer(result(false, "Install this app from Apps first.")));
    }
    let s = pc::load_settings(ctx).await?;
    let sets = pc::key_sets(&pc::decrypted_providers(ctx, &s)?, "decentro");
    // No mode on this procedure: the active key set, else live.
    let stored = sets.get(sets.active.unwrap_or("live")).and_then(Value::as_object).cloned().unwrap_or_default();
    let mut merged = stored.clone();
    for (k, v) in fields {
        let masked = v.as_str().is_some_and(|t| t.starts_with("••••"));
        merged.insert(k.clone(), if masked { stored.get(k).cloned().unwrap_or(json!("")) } else { v.clone() });
    }
    // `merged.webhookSecret ||= 'not-needed-for-a-test'`.
    let secret_set = merged.get("webhookSecret").is_some_and(super::pay_net::js_truthy);
    if !secret_set {
        merged.insert("webhookSecret".into(), json!("not-needed-for-a-test"));
    }
    if merged.values().any(|v| !v.is_string()) {
        return Err(back("a saved Decentro value is not text (validateConfig would call .trim on it)"));
    }
    let errors = pc::payment_errors("decentro", &merged)?;
    if !errors.is_empty() {
        return Ok(DecentroPlan::Answer(result(false, format!("Fill in: {}", errors.join(", ")))));
    }
    let t = |k: &str| super::input::js_trim(merged.get(k).and_then(Value::as_str).unwrap_or("")).to_string();
    let mode = if merged.get("mode").and_then(Value::as_str) == Some("live") { "live" } else { "test" };
    let root = super::kit_writes_money2::test_base("DECENTRO_BASE_URL").unwrap_or_else(|| decentro_host(mode).to_string());
    let url = format!("{root}/v3/payments/transaction/status?reference_id=conntest{}", rand_hex(6)?);
    if url::Url::parse(&url).is_err() {
        return Err(back("Decentro URL does not parse (fetch throws)"));
    }
    let headers = vec![
        ("client_id", t("clientId")),
        ("client_secret", t("clientSecret")),
        ("content-type", "application/json".to_string()),
        ("accept", "application/json".to_string()),
    ];
    if headers.iter().any(|(_, v)| !header_ok(v)) {
        return Err(back("a key fetch would refuse as a header value"));
    }
    Ok(DecentroPlan::Send { url, headers })
}

/// `new RegExp(re).test(String(x))` for the auth key pattern.
fn auth_key(key: &str) -> bool {
    ["client_id", "client_secret", "credential", "authenticat", "unauthori", "api_access"].iter().any(|w| key.contains(w))
}

/// `DecentroProvider.testConnection` from the answer `decentroRequest` got.
fn decentro_answer(got: Result<Got, NetErr>) -> Value {
    let ok = || result(true, "Connected. Decentro accepted these keys.");
    let f = match got {
        Ok(f) => f,
        Err(NetErr::Timeout) => return result(false, "Could not reach Decentro: Decentro did not answer in 15s"),
        Err(NetErr::Failed(words)) => return result(false, format!("Could not reach Decentro: {words}")),
    };
    // `text ? JSON.parse(text) : {}`, a parse failure is `{}`.
    let json: Value = if f.text.is_empty() { json!({}) } else { serde_json::from_str(&f.text).unwrap_or_else(|_| json!({})) };
    if json.is_null() {
        // `json.api_status` on null: a TypeError, not a DecentroApiError (Bun/JSC's words).
        return result(false, "Could not reach Decentro: null is not an object (evaluating 'json.api_status')");
    }
    let field = |k: &str| match &json {
        Value::Object(o) => o.get(k).filter(|v| !v.is_null()),
        _ => None,
    };
    let call_status = match field("api_status").or_else(|| field("status")) {
        None => String::new(),
        Some(Value::String(s)) => s.to_uppercase(),
        Some(_) => return result(false, "Could not reach Decentro: (json.api_status ?? json.status ?? '').toUpperCase is not a function"),
    };
    let ok_http = (200..300).contains(&f.status);
    if ok_http && call_status != "FAILURE" {
        return ok();
    }
    let message = match field("message") {
        Some(m) => js_string(m),
        None => format!("Decentro request failed ({})", f.status),
    };
    let key = field("response_key").map(js_string);
    let key_s = key.clone().unwrap_or_default();
    if f.status == 401 || f.status == 403 || auth_key(&key_s) {
        return result(false, "Decentro didn't accept these keys. Check the Client ID and Client secret, and that Test or Live matches the keys.");
    }
    let no_such = key.as_deref() == Some("error_no_transaction_found") || f.status == 404 || key_s.to_lowercase().contains("reference") || message.to_lowercase().contains("invalid reference id");
    if no_such {
        return ok();
    }
    result(false, format!("Could not reach Decentro: {message}"))
}

/// `store.testDecentroConnection`. A read: never logged.
pub async fn test_decentro(ctx: &Ctx<'_>, i: In) -> R<V> {
    let fields = fields_in(&i)?;
    let plan = plan_decentro(ctx, &fields).await?;
    pc::test_connection_limit(ctx).await?;
    Ok(V::J(match plan {
        DecentroPlan::Answer(v) => v,
        DecentroPlan::Send { url, headers } => {
            let h: Vec<(&str, String)> = headers.iter().map(|(k, v)| (*k, v.clone())).collect();
            decentro_answer(send("GET", &url, &h, None, DECENTRO_TIMEOUT).await)
        }
    }))
}

// ---- shipments.reship -------------------------------------------------------------------------

/// `InventoryError` (any of its codes, as kit_writes_c raises them) → TS's plain refusal.
fn stock_refusal(e: Out) -> Out {
    match e {
        Out::Err(err) if err.code == "BAD_REQUEST" && err.data.as_ref().and_then(|d| d.get("code")).is_some_and(Value::is_string) => {
            precondition("Not enough stock to send this parcel again. Add the stock first, then reship.")
        }
        other => other,
    }
}

/// `shipments.reship` (`reshipLostShipment`).
pub async fn reship(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let id: Uuid = i.uuid("shipmentId")?.parse().map_err(|_| bad("shipmentId"))?;
    let Some(row) = query_opt_c(
        ctx,
        r#"select "order_id", "fulfillment_order_id", "waybill", "status", "reshipped_at" is not null from "shipment" where "shipment"."id" = $1"#,
        &[&id],
    )
    .await?
    else {
        // `new Error('shipment not found')` → `ORPCError('NOT_FOUND')`.
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Not Found")));
    };
    let order: Uuid = row.get(0);
    let fo: Option<Uuid> = row.get(1);
    let waybill: String = row.get(2);
    let status: String = row.get(3);
    if status != "lost" {
        return Err(precondition("Only a lost parcel can be reshipped."));
    }
    if row.get::<_, bool>(4) {
        return Err(precondition("This parcel was already reshipped."));
    }
    let shared = query_opt_c(ctx, r#"select 1 from "shipment_shared_order" where "shipment_shared_order"."shipment_id" = $1 limit 1"#, &[&id]).await?;
    if shared.is_some() {
        return Err(precondition("This box carried other orders too. Duplicate each order to send it again."));
    }
    // `unitsInBox`: the parcel's packed units, else the order's shipped ones.
    let units: Vec<(Uuid, i32, Option<Uuid>)> = match fo {
        Some(fo) => query_c(
            ctx,
            r#"select "order_line"."variant_id", "fulfillment_order_line"."fulfilled_quantity", "fulfillment_order"."location_id" from "fulfillment_order_line" inner join "order_line" on "order_line"."id" = "fulfillment_order_line"."order_line_id" inner join "fulfillment_order" on "fulfillment_order"."id" = "fulfillment_order_line"."fulfillment_order_id" where ("fulfillment_order_line"."fulfillment_order_id" = $1 and "fulfillment_order_line"."fulfilled_quantity" > 0 and "order_line"."gift_card" = false and "order_line"."requires_shipping" = true)"#,
            &[&fo],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect(),
        None => query_c(
            ctx,
            r#"select "variant_id", "fulfilled_quantity" from "order_line" where ("order_line"."order_id" = $1 and "order_line"."fulfilled_quantity" > 0 and "order_line"."gift_card" = false and "order_line"."requires_shipping" = true)"#,
            &[&order],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1), None))
        .collect(),
    };
    let reason = format!("Reshipped: AWB {waybill} was lost");
    for (variant, qty, location) in &units {
        let location = match location {
            Some(l) => *l,
            None => super::kit_writes_orders2::default_location(ctx).await?,
        };
        super::kit_writes_c::adjust_stock(ctx, variant, &location, -i64::from(*qty), "other", Some(&reason)).await.map_err(stock_refusal)?;
    }
    let at = now();
    exec_c(ctx, r#"update "shipment" set "reshipped_at" = $1, "updated_at" = $1 where "shipment"."id" = $2"#, &[&at, &id]).await?;
    let out = super::kit_writes_orders1::shipment_row(ctx, id).await?;
    let body = format!("Reshipping lost AWB {waybill}. The order is back in To ship; its items left stock again.");
    super::kit_writes_orders3::order_note(ctx, order, &body, Some(&ctx.session.email)).await?;
    super::order_recompute::recompute(ctx, order).await?;
    record_change(ctx, "shipments.reship", &i, &out).await;
    Ok(out)
}

// ---- deliveryOptions.ruleSuggestions ----------------------------------------------------------

/// One shipping profile as `loadSuggestionProfiles` reads it.
struct SugProfile {
    id: String,
    name: String,
    is_default: bool,
    products: Vec<(String, String)>,
    zones: Vec<Value>,
}

/// `zoneCoversIndia`: no countries means India.
fn covers_india(zone: &Value) -> bool {
    match zone.get("countryCodes") {
        Some(Value::Array(a)) if !a.is_empty() => a.iter().any(|c| c.as_str() == Some("IN")),
        _ => true,
    }
}

fn paise(v: Option<&Value>) -> Option<i64> {
    v.and_then(Value::as_f64).map(|f| f as i64)
}

/// `freeShippingThreshold(zones)` over the India zones.
fn free_threshold(zones: &[&Value]) -> Option<i64> {
    if zones.is_empty() {
        return None;
    }
    let mut threshold = 0;
    for z in zones {
        let free: Vec<i64> = rates_of(z).iter().filter(|r| r.get("condition").and_then(Value::as_str) != Some("weight")).filter_map(|r| paise(r.get("freeAbovePaise"))).collect();
        let lowest = free.iter().min()?;
        threshold = threshold.max(*lowest);
    }
    Some(threshold)
}

fn rates_of(zone: &Value) -> Vec<Value> {
    zone.get("rates").and_then(Value::as_array).cloned().unwrap_or_default()
}

/// `ruleSuggestions(profiles, rules)`: pure.
fn suggestions(profiles: &[SugProfile], rules: &[Value]) -> Vec<Value> {
    let name_of = |r: &Value| super::input::js_trim(r.get("name").and_then(Value::as_str).unwrap_or("")).to_lowercase();
    let names: Vec<String> = rules.iter().map(name_of).collect();
    let kind = |r: &Value| r.get("target").and_then(|t| t.get("kind")).and_then(Value::as_str).map(str::to_string);
    let values = |r: &Value| -> Vec<String> { r.get("target").and_then(|t| t.get("values")).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default() };
    let mut out: Vec<(bool, Value)> = Vec::new();
    for p in profiles {
        let zones: Vec<&Value> = p.zones.iter().filter(|z| covers_india(z)).collect();
        let prices: Vec<i64> = zones.iter().flat_map(|z| rates_of(z)).filter_map(|r| paise(r.get("pricePaise"))).collect();
        let (Some(lowest), Some(highest)) = (prices.iter().min().copied(), prices.iter().max().copied()) else { continue };
        let free_above = free_threshold(&zones);
        if p.is_default {
            if rules.iter().any(|r| kind(r).as_deref() == Some("all")) {
                continue;
            }
            let price = if lowest == 0 { json!({ "mode": "free" }) } else { json!({ "mode": "option", "freeAbovePaise": free_above }) };
            out.push((true, json!({
                "profileId": p.id, "name": p.name, "target": { "kind": "all", "values": [] }, "titles": [],
                "price": price, "lowestPaise": lowest, "highestPaise": highest,
            })));
            continue;
        }
        let ids: Vec<String> = p.products.iter().map(|x| x.0.clone()).collect();
        if ids.is_empty() || names.contains(&super::input::js_trim(&p.name).to_lowercase()) {
            continue;
        }
        let same = |vals: &[String]| vals.len() == ids.len() && vals.iter().all(|v| ids.contains(v));
        if rules.iter().any(|r| kind(r).as_deref() == Some("products") && same(&values(r))) {
            continue;
        }
        let price = if lowest == 0 { json!({ "mode": "free" }) } else { json!({ "mode": "fixed", "fixedPaise": lowest, "freeAbovePaise": free_above }) };
        out.push((false, json!({
            "profileId": p.id, "name": p.name, "target": { "kind": "products", "values": ids },
            "titles": p.products.iter().map(|x| x.1.clone()).collect::<Vec<_>>(),
            "price": price, "lowestPaise": lowest, "highestPaise": highest,
        })));
    }
    // A stable sort: custom profiles first, General last.
    out.sort_by_key(|(all, _)| *all);
    out.into_iter().map(|(_, v)| v).collect()
}

/// `loadSuggestionProfiles`: each profile with its products (`getShippingProfile(...).entries`).
async fn suggestion_profiles(ctx: &Ctx<'_>) -> R<Vec<SugProfile>> {
    let list = super::kit_batch7::shipping_profiles(ctx).await?;
    let mut out = Vec::new();
    for p in &list {
        let p = crate::rpc::encode(p, &mut vec![], &mut vec![]);
        let id = p.get("id").and_then(Value::as_str).ok_or_else(|| back("profile without an id"))?.to_string();
        let is_default = p.get("isDefault").and_then(Value::as_bool) == Some(true);
        let products = if is_default {
            vec![]
        } else {
            let pid: Uuid = id.parse().map_err(|_| back("profile id"))?;
            let mut ids: Vec<Uuid> = query_c(ctx, r#"select "product_id" from "shipping_profile_product" where "shipping_profile_product"."profile_id" = $1"#, &[&pid]).await?.iter().map(|r| r.get(0)).collect();
            ids.extend(
                query_c(
                    ctx,
                    r#"select "variant"."product_id" from "shipping_profile_variant" inner join "variant" on "variant"."id" = "shipping_profile_variant"."variant_id" where "shipping_profile_variant"."profile_id" = $1"#,
                    &[&pid],
                )
                .await?
                .iter()
                .map(|r| r.get::<_, Uuid>(0)),
            );
            let entries = super::kit_writes_i::profile_entries(ctx, Some(pid), &ids).await?;
            entries
                .as_array()
                .map(|a| a.iter().map(|e| (e["productId"].as_str().unwrap_or("").to_string(), e["title"].as_str().unwrap_or("").to_string())).collect())
                .unwrap_or_default()
        };
        out.push(SugProfile {
            id,
            name: p.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
            is_default,
            products,
            zones: p.get("zones").and_then(Value::as_array).cloned().unwrap_or_default(),
        });
    }
    Ok(out)
}

/// `deliveryOptions.ruleSuggestions`: nothing is saved; TS logs the call as a change.
pub async fn rule_suggestions(ctx: &Ctx<'_>, i: In) -> R<V> {
    super::kit_writes_i::delivery_installed(ctx).await?;
    let profiles = suggestion_profiles(ctx).await?;
    let rules = super::kit_writes_store::delivery_rules(ctx).await?;
    let out = V::J(Value::Array(suggestions(&profiles, &rules)));
    record_change(ctx, "deliveryOptions.ruleSuggestions", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn got(status: u16, text: &str) -> Result<Got, NetErr> {
        Ok(Got { status, text: text.to_string() })
    }

    #[test]
    fn decentro_answers() {
        let ok = json!({ "ok": true, "message": "Connected. Decentro accepted these keys." });
        assert_eq!(decentro_answer(got(200, r#"{"api_status":"SUCCESS"}"#)), ok);
        assert_eq!(decentro_answer(got(404, "")), ok);
        assert_eq!(decentro_answer(got(400, r#"{"api_status":"FAILURE","response_key":"error_no_transaction_found","message":"x"}"#)), ok);
        assert_eq!(decentro_answer(got(400, r#"{"api_status":"FAILURE","message":"Invalid Reference ID"}"#)), ok);
        let keys = decentro_answer(got(401, "{}"));
        assert_eq!(keys["ok"], json!(false));
        assert!(keys["message"].as_str().unwrap().starts_with("Decentro didn't accept"));
        let auth = decentro_answer(got(400, r#"{"api_status":"FAILURE","response_key":"error_invalid_client_secret"}"#));
        assert!(auth["message"].as_str().unwrap().starts_with("Decentro didn't accept"));
        assert_eq!(decentro_answer(got(500, "")), json!({ "ok": false, "message": "Could not reach Decentro: Decentro request failed (500)" }));
        assert_eq!(decentro_answer(got(200, r#"{"status":"failure","message":"Nope"}"#)), json!({ "ok": false, "message": "Could not reach Decentro: Nope" }));
        assert_eq!(decentro_answer(Err(NetErr::Timeout)), json!({ "ok": false, "message": "Could not reach Decentro: Decentro did not answer in 15s" }));
    }

    fn profile(id: &str, name: &str, default: bool, products: &[(&str, &str)], zones: Value) -> SugProfile {
        SugProfile {
            id: id.into(),
            name: name.into(),
            is_default: default,
            products: products.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect(),
            zones: zones.as_array().cloned().unwrap(),
        }
    }

    #[test]
    fn suggests_rules_from_profiles() {
        let india = json!([{ "countryCodes": [], "rates": [
            { "pricePaise": 9900, "condition": "none", "freeAbovePaise": 99900 },
            { "pricePaise": 13900, "condition": "value", "freeAbovePaise": null },
        ]}]);
        let general = json!([{ "countryCodes": ["IN"], "rates": [{ "pricePaise": 0, "condition": "none", "freeAbovePaise": null }] }]);
        let abroad = json!([{ "countryCodes": ["US"], "rates": [{ "pricePaise": 500, "condition": "none", "freeAbovePaise": null }] }]);
        let profiles = vec![
            profile("g", "General", true, &[], general),
            profile("s", "Skates", false, &[("p1", "A"), ("p2", "B")], india),
            profile("x", "Abroad", false, &[("p3", "C")], abroad),
            profile("e", "Empty", false, &[], json!([{ "rates": [{ "pricePaise": 1 }] }])),
        ];
        let out = suggestions(&profiles, &[]);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0]["name"], json!("Skates"));
        assert_eq!(out[0]["price"], json!({ "mode": "fixed", "fixedPaise": 9900, "freeAbovePaise": 99900 }));
        assert_eq!(out[0]["titles"], json!(["A", "B"]));
        assert_eq!(out[0]["highestPaise"], json!(13900));
        assert_eq!(out[1]["target"], json!({ "kind": "all", "values": [] }));
        assert_eq!(out[1]["price"], json!({ "mode": "free" }));
        // A rule with the same name, or an "All products" rule, covers them.
        let rules = vec![json!({ "name": " skates ", "target": { "kind": "products", "values": [] } }), json!({ "name": "All", "target": { "kind": "all", "values": [] } })];
        assert!(suggestions(&profiles, &rules).is_empty());
        let same_products = vec![json!({ "name": "Other", "target": { "kind": "products", "values": ["p2", "p1"] } })];
        assert_eq!(suggestions(&profiles, &same_products).len(), 1);
    }

    #[test]
    fn free_threshold_needs_every_india_zone() {
        let a = json!({ "rates": [{ "condition": "none", "freeAbovePaise": 50000 }, { "condition": "none", "freeAbovePaise": 40000 }] });
        let b = json!({ "rates": [{ "condition": "none", "freeAbovePaise": 60000 }] });
        let c = json!({ "rates": [{ "condition": "weight", "freeAbovePaise": 10 }] });
        assert_eq!(free_threshold(&[&a, &b]), Some(60000));
        assert_eq!(free_threshold(&[&a, &c]), None);
        assert_eq!(free_threshold(&[]), None);
    }

    #[test]
    fn stock_errors_become_the_reship_refusal() {
        let e = Out::Err(RpcError::new("BAD_REQUEST", 400, "Stock cannot go below zero").with_data(json!({ "code": "NEGATIVE_STOCK" })));
        match stock_refusal(e) {
            Out::Err(r) => assert_eq!((r.code, r.status), ("PRECONDITION_FAILED", 412)),
            _ => panic!("expected an error"),
        }
        match stock_refusal(Out::Err(RpcError::new("BAD_REQUEST", 400, "other"))) {
            Out::Err(r) => assert_eq!(r.code, "BAD_REQUEST"),
            _ => panic!("expected an error"),
        }
    }
}
