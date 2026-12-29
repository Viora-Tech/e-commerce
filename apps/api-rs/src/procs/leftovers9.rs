//! Leftovers round 9 (29 Dec):
//! - `cartUpsell.estimateSuggestions` (`cartSuggestionsEstimate`) and `cartUpsell.pickSuggestions`
//!   (`startSuggestionRun`: the app installed, `checkAiAvailable`, the bulk writer switch, the
//!   estimate's cost for the scope, `createSuggestionRun`, the `run` job on `{ai}-bulk-write`):
//!   leftovers9_cart.rs, on the shared `commerce-rules` crate like worker-rs.
//! - `customerPrivacy.export` (`requestAnsweredFor`, `exportCustomerData`): the JSON or CSV file
//!   exactly as TS builds it, and the `export.downloaded` audit row.
//! - `seo.agentReadiness` (`agentReadinessCheck` + `agentReadiness`): leftovers9_agent.rs.
//! - `store.updatePayments` (`keepReplacedKeySets`, `prepareProviderSettings`: masked secrets kept,
//!   a destination field moving with a kept secret refused, every enabled method checked by its
//!   factory's `validateConfig`, secret fields encrypted under the current key, then
//!   `presentProviderSettings`). The shared pieces are kit_batch15 `prepare_providers` /
//!   pay_core `payment_errors` (also used by updateShipping/updateNotifications/updateStorage).
//! - `themes.checkNeeds` (`themeNeeds`): leftovers9_needs.rs.
//! - `purchaseDocuments.read` (`heavy('documentRead')`, `checkAiAvailable`,
//!   `queuePurchaseDocumentRead`, the `read` job on `{ai}-purchase-documents`, the document).
//!
//! Hands back (before any write): no Redis for the queues (TS then runs the job in the request),
//! no SETTINGS_SECRET, a payment provider whose `validateConfig` is not ported (an app gateway
//! beyond the ones pay_core knows), input Zod would refuse (TS gives its error), a theme with
//! connected settings or loops (see leftovers9_needs.rs).
//!
//! Like ai.bulkWrite, the detached procedures run in the request's transaction and queue their
//! job after it commits; a queue add that fails is logged, where TS cancels the run (pick) or
//! answers 500 (read).
use super::writes::record_change;
use super::{cell, exec_c, query_c, query_opt_c, In, Spec, R};
use crate::procs::bull_writer::{after_commit, OwnedJob, P};
use crate::rpc::{iso, Out, RpcError, V};
use crate::Ctx;
use chrono::{DateTime, Utc};
use serde_json::{json, Map, Value};
use uuid::Uuid;

#[path = "leftovers9_agent.rs"]
mod agent;
#[path = "leftovers9_cart.rs"]
mod cart;
#[path = "leftovers9_needs.rs"]
mod needs;
// A copy of the worker's prompt code: the estimate reads only part of `Candidate`.
#[allow(dead_code)]
#[path = "leftovers9_cart_text.rs"]
mod text;

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}
const fn write(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}
/// `canDetached(p)`: needs `p`, never held for approval.
const fn detached(p: &'static [&'static str]) -> Spec {
    Spec { required: None, any: p, write: true }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("cartUpsell.estimateSuggestions", read("discounts.read")),
    ("cartUpsell.pickSuggestions", detached(&["discounts.write"])),
    ("customerPrivacy.export", read("customers.read")),
    ("seo.agentReadiness", read("settings.read")),
    ("store.updatePayments", write("payments.manage")),
    ("themes.checkNeeds", read("online_store.read")),
    ("purchaseDocuments.read", detached(&["inventory.write"])),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "cartUpsell.estimateSuggestions" => estimate_suggestions(ctx).await,
        "cartUpsell.pickSuggestions" => pick_suggestions(ctx, i).await,
        "customerPrivacy.export" => privacy_export(ctx, i).await,
        "seo.agentReadiness" => agent::agent_readiness(ctx).await,
        "store.updatePayments" => update_payments(ctx, i).await,
        "themes.checkNeeds" => check_needs(ctx, i).await,
        "purchaseDocuments.read" => document_read(ctx, i).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
}

fn obj(i: &In) -> R<&Map<String, Value>> {
    i.raw().as_object().ok_or_else(|| bad("not an object"))
}

/// zod v4 `z.uuid()`.
fn is_uuid(s: &str) -> bool {
    static R: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    R.get_or_init(|| {
        regex::Regex::new(r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$").expect("re")
    })
    .is_match(s)
}

/// A required `z.uuid()` field.
fn uuid_field(o: &Map<String, Value>, k: &str) -> R<String> {
    match o.get(k) {
        Some(Value::String(s)) if is_uuid(s) => Ok(s.clone()),
        _ => Err(bad(k)),
    }
}

fn precondition(msg: &str, reason: &str) -> Out {
    Out::Err(RpcError::new("PRECONDITION_FAILED", 412, msg).with_data(json!({ "reason": reason })))
}

// ---- Cart drawer › Suggestions ------------------------------------------------------------------

/// `cartUpsell.estimateSuggestions`.
async fn estimate_suggestions(ctx: &Ctx<'_>) -> R<V> {
    if !super::kit_batch4::app_entry(ctx, "cart-upsell").await?.0 {
        return Err(Out::Err(RpcError::new("PRECONDITION_FAILED", 412, "Install the Cart drawer app first")));
    }
    Ok(cart::estimate(ctx).await?.v())
}

/// `cartUpsell.pickSuggestions` input: `{ scope, includeApproved = false, productId? }`.
fn pick_input(i: &In) -> R<(cart::Scope, bool, Option<Uuid>)> {
    let o = obj(i)?;
    let scope = o.get("scope").and_then(Value::as_str).and_then(cart::Scope::parse).ok_or_else(|| bad("scope"))?;
    let include = match o.get("includeApproved") {
        None => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => return Err(bad("includeApproved")),
    };
    let product = match o.get("productId") {
        None => None,
        Some(Value::String(s)) if is_uuid(s) => Some(s.parse::<Uuid>().map_err(|_| bad("productId"))?),
        Some(_) => return Err(bad("productId")),
    };
    Ok((scope, include, product))
}

async fn pick_suggestions(ctx: &Ctx<'_>, i: In) -> R<V> {
    let (scope, include, product) = pick_input(&i)?;
    let out = cart::start(ctx, scope, include, product).await?;
    record_change(ctx, "cartUpsell.pickSuggestions", &i, &out).await;
    Ok(out)
}

// ---- customerPrivacy.export ---------------------------------------------------------------------

/// `csvCell`: quoted when it holds a comma, quote or line break; a leading `=`, `+`, `-`, `@`,
/// tab or CR gets an apostrophe.
fn csv_cell(v: &Value) -> String {
    let mut s = match v {
        Value::Null => return String::new(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        other => other.to_string(),
    };
    if s.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        s = format!("'{s}");
    }
    if s.contains(['"', ',', '\r', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

fn csv_row(cells: &[Value]) -> String {
    cells.iter().map(csv_cell).collect::<Vec<_>>().join(",")
}

/// `customerExportToCsv(data)`.
fn export_csv(d: &Value) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut section = |title: &str, header: &[&str], rows: Vec<Vec<Value>>| {
        if !out.is_empty() {
            out.push(String::new());
        }
        out.push(csv_row(&[json!(title)]));
        out.push(csv_row(&header.iter().map(|h| json!(h)).collect::<Vec<_>>()));
        for r in rows {
            out.push(csv_row(&r));
        }
    };
    let p = &d["profile"];
    let tags = p["tags"].as_array().map(|t| t.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("; ")).unwrap_or_default();
    section(
        "Profile",
        &["Field", "Value"],
        vec![
            vec![json!("Name"), p["name"].clone()],
            vec![json!("Email"), p["email"].clone()],
            vec![json!("Phone"), p["phone"].clone()],
            vec![json!("GSTIN"), p["gstin"].clone()],
            vec![json!("Business name"), p["businessName"].clone()],
            vec![json!("Tags"), json!(tags)],
            vec![json!("Note"), p["note"].clone()],
            vec![json!("Customer since"), p["createdAt"].clone()],
            vec![json!("Store"), d["store"].clone()],
            vec![json!("Exported at"), d["exportedAt"].clone()],
        ],
    );
    let m = &d["marketingConsent"];
    let mut consent = vec![
        vec![json!("email"), m["email"].clone(), json!(""), json!("")],
        vec![json!("whatsapp"), m["whatsapp"].clone(), json!(""), json!("")],
        vec![json!("sms"), m["sms"].clone(), json!(""), json!("")],
    ];
    for h in m["history"].as_array().into_iter().flatten() {
        consent.push(vec![h["channel"].clone(), h["granted"].clone(), h["source"].clone(), h["at"].clone()]);
    }
    section("Marketing consent", &["Channel", "Allowed", "Source", "When"], consent);
    let list = |k: &str| d[k].as_array().cloned().unwrap_or_default();
    section(
        "Cookie choices",
        &["Analytics", "Marketing", "Banner version", "When"],
        list("cookieChoices").iter().map(|c| vec![c["analytics"].clone(), c["marketing"].clone(), c["bannerVersion"].clone(), c["at"].clone()]).collect(),
    );
    section(
        "Addresses",
        &["Name", "Line 1", "Line 2", "City", "State code", "PIN code", "Country", "Phone", "Default"],
        list("addresses")
            .iter()
            .map(|a| ["name", "line1", "line2", "city", "stateCode", "pincode", "country", "phone", "isDefault"].iter().map(|k| a[*k].clone()).collect())
            .collect(),
    );
    let mut orders: Vec<Vec<Value>> = Vec::new();
    for o in list("orders") {
        let ship = &o["shippingAddress"];
        let ship_to = if ship.is_object() {
            ["name", "line1", "city", "pincode"].iter().filter_map(|k| ship[*k].as_str()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ")
        } else {
            String::new()
        };
        let head = vec![
            json!(format!("#{}", o["number"])),
            o["placedAt"].clone(),
            o["status"].clone(),
            o["paymentStatus"].clone(),
            o["fulfillmentStatus"].clone(),
            o["total"].clone(),
            o["email"].clone(),
            o["phone"].clone(),
            o["gstin"].clone(),
            json!(ship_to),
        ];
        let lines = o["lines"].as_array().cloned().unwrap_or_default();
        if lines.is_empty() {
            let mut r = head.clone();
            r.extend([json!(""), json!(""), json!(""), json!("")]);
            orders.push(r);
        }
        for l in lines {
            let mut r = head.clone();
            r.extend([l["title"].clone(), l["variant"].clone(), l["quantity"].clone(), l["unitPrice"].clone()]);
            orders.push(r);
        }
    }
    section(
        "Orders",
        &["Order", "Placed at", "Status", "Payment", "Delivery", "Total", "Email", "Phone", "GSTIN", "Ship to", "Item", "Variant", "Quantity", "Unit price"],
        orders,
    );
    section(
        "Data requests",
        &["Request", "Kind", "Status", "Made at"],
        list("dataRequests").iter().map(|r| vec![json!(format!("#{}", r["number"])), r["kind"].clone(), r["status"].clone(), r["createdAt"].clone()]).collect(),
    );
    format!("{}\r\n", out.join("\r\n"))
}

fn iso_opt(d: Option<DateTime<Utc>>) -> Value {
    d.map(|d| Value::String(iso(&d))).unwrap_or(Value::Null)
}

fn ts(d: DateTime<Utc>) -> Value {
    Value::String(iso(&d))
}

/// `buildCustomerExport`: None for a customer this store does not have.
async fn build_export(ctx: &Ctx<'_>, customer: &Uuid, now: DateTime<Utc>) -> R<Option<Value>> {
    let Some(cu) = query_opt_c(
        ctx,
        r#"select "id", "name", "email", "phone", "gstin", "business_name", "tags", "note", "created_at", "anonymised_at", "accepts_marketing", "accepts_whatsapp", "accepts_sms", "unsubscribed_at" from "customer" where "customer"."id" = $1"#,
        &[customer],
    )
    .await?
    else {
        return Ok(None);
    };
    let store: String = query_opt_c(ctx, r#"select "name" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?.map(|r| r.get(0)).unwrap_or_default();
    let money = |p: i32| super::askai_actions_a::rupees(p as i64);
    let history = query_c(ctx, r#"select "channel", "granted", "source", "created_at" from "marketing_consent_event" where "marketing_consent_event"."customer_id" = $1 order by "marketing_consent_event"."created_at" asc"#, &[customer]).await?;
    let cookies = query_c(ctx, r#"select "analytics", "marketing", "banner_version", "created_at" from "cookie_consent" where "cookie_consent"."customer_id" = $1 order by "cookie_consent"."created_at" asc"#, &[customer]).await?;
    let book = query_c(
        ctx,
        r#"select "name", "line1", "line2", "city", "state_code", "pincode", "country", "phone", "is_default" from "customer_address" where "customer_address"."customer_id" = $1 order by "customer_address"."is_default" desc, "customer_address"."created_at" asc"#,
        &[customer],
    )
    .await?;
    let orders = query_c(
        ctx,
        r#"select "order"."id", "order"."number", "order"."placed_at", "order"."status", "order"."payment_status", "order"."fulfillment_status", "order"."total_paise", "order"."email", "order"."phone", "order"."payment_method", "order"."buyer_gstin", "order"."buyer_business_name", "order"."customer_note", "address"."id", "address"."name", "address"."line1", "address"."line2", "address"."city", "address"."state_code", "address"."pincode", "address"."country", "address"."phone" from "order" left join "address" on "address"."id" = "order"."shipping_address_id" where "order"."customer_id" = $1 order by "order"."placed_at" asc"#,
        &[customer],
    )
    .await?;
    let order_ids: Vec<Uuid> = orders.iter().map(|r| r.get(0)).collect();
    let lines = if order_ids.is_empty() {
        vec![]
    } else {
        query_c(ctx, r#"select "order_id", "title", "variant_title", "quantity", "unit_price_paise" from "order_line" where "order_line"."order_id" = any($1) order by "order_line"."id" asc"#, &[&order_ids]).await?
    };
    let requests = query_c(ctx, r#"select "number", "kind", "status", "created_at" from "data_request" where "data_request"."customer_id" = $1 order by "data_request"."created_at" asc"#, &[customer]).await?;
    // `decryptCustomerPhone(cu.phone, settingsSecret())`: the current key only, like TS.
    let only_current = crate::crypto::Keyring { current: ctx.keys.current.clone(), previous: vec![] };
    let raw_phone: Option<String> = cu.get(3);
    if only_current.current.is_none() {
        return Err(back("no SETTINGS_SECRET (TS settingsSecret() refuses)"));
    }
    // A phone the key cannot open reads null, like the TS catch.
    let phone = crate::crypto::decrypt_phone(raw_phone, &only_current).unwrap_or(None);
    let s = |r: &tokio_postgres::Row, i: usize| -> Value { r.get::<_, Option<String>>(i).map(Value::String).unwrap_or(Value::Null) };
    let addr = |r: &tokio_postgres::Row, at: usize| -> Value {
        let mut m = Map::new();
        for (j, k) in ["name", "line1", "line2", "city", "stateCode", "pincode", "country", "phone"].iter().enumerate() {
            m.insert(k.to_string(), s(r, at + j));
        }
        Value::Object(m)
    };
    let data = json!({
        "exportedAt": iso(&now),
        "store": store,
        "profile": {
            "id": cu.get::<_, Uuid>(0).to_string(),
            "name": s(&cu, 1),
            "email": s(&cu, 2),
            "phone": phone,
            "gstin": s(&cu, 4),
            "businessName": s(&cu, 5),
            "tags": cu.get::<_, Vec<String>>(6),
            "note": s(&cu, 7),
            "createdAt": ts(cu.get(8)),
            "anonymisedAt": iso_opt(cu.get(9)),
        },
        "marketingConsent": {
            "email": cu.get::<_, bool>(10),
            "whatsapp": cu.get::<_, bool>(11),
            "sms": cu.get::<_, bool>(12),
            "unsubscribedAt": iso_opt(cu.get(13)),
            "history": history.iter().map(|h| json!({ "channel": h.get::<_, String>(0), "granted": h.get::<_, bool>(1), "source": h.get::<_, String>(2), "at": ts(h.get(3)) })).collect::<Vec<_>>(),
        },
        "cookieChoices": cookies.iter().map(|c| json!({ "analytics": c.get::<_, bool>(0), "marketing": c.get::<_, bool>(1), "bannerVersion": c.get::<_, i32>(2), "at": ts(c.get(3)) })).collect::<Vec<_>>(),
        "addresses": book.iter().map(|a| {
            let mut v = addr(a, 0);
            v["isDefault"] = json!(a.get::<_, bool>(8));
            v
        }).collect::<Vec<_>>(),
        "orders": orders.iter().map(|o| {
            let id: Uuid = o.get(0);
            let ship_id: Option<Uuid> = o.get(13);
            json!({
                "number": o.get::<_, i32>(1),
                "placedAt": ts(o.get(2)),
                "status": o.get::<_, String>(3),
                "paymentStatus": o.get::<_, String>(4),
                "fulfillmentStatus": o.get::<_, String>(5),
                "total": money(o.get(6)),
                "email": s(o, 7),
                "phone": s(o, 8),
                "paymentMethod": s(o, 9),
                "gstin": s(o, 10),
                "businessName": s(o, 11),
                "note": s(o, 12),
                "shippingAddress": if ship_id.is_some() { addr(o, 14) } else { Value::Null },
                "lines": lines.iter().filter(|l| l.get::<_, Uuid>(0) == id).map(|l| json!({
                    "title": l.get::<_, Option<String>>(1).unwrap_or_default(),
                    "variant": s(l, 2),
                    "quantity": l.get::<_, i32>(3),
                    "unitPrice": money(l.get(4)),
                })).collect::<Vec<_>>(),
            })
        }).collect::<Vec<_>>(),
        "dataRequests": requests.iter().map(|r| json!({ "number": r.get::<_, i32>(0), "kind": r.get::<_, String>(1), "status": r.get::<_, String>(2), "createdAt": ts(r.get(3)) })).collect::<Vec<_>>(),
    });
    Ok(Some(data))
}

/// `exportCustomerData`'s file: (filename, contentType, body).
fn export_file(data: &Value, format: &str, now: DateTime<Utc>) -> (String, &'static str, String) {
    let stamp = iso(&now)[..10].to_string();
    if format == "json" {
        (format!("customer-data-{stamp}.json"), "application/json", format!("{}\n", serde_json::to_string_pretty(data).unwrap_or_default()))
    } else {
        (format!("customer-data-{stamp}.csv"), "text/csv", export_csv(data))
    }
}

/// `customerPrivacy.export`.
async fn privacy_export(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = obj(&i)?;
    let customer_raw = uuid_field(o, "customerId")?;
    let format = match o.get("format").and_then(Value::as_str) {
        Some(f @ ("json" | "csv")) => f.to_string(),
        _ => return Err(bad("format")),
    };
    let request_raw = match o.get("dataRequestId") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if is_uuid(s) => Some(s.clone()),
        Some(_) => return Err(bad("dataRequestId")),
    };
    let customer: Uuid = customer_raw.parse().map_err(|_| bad("customerId"))?;
    let request: Option<Uuid> = match &request_raw {
        Some(r) => Some(r.parse().map_err(|_| bad("dataRequestId"))?),
        None => None,
    };
    // `requestAnsweredFor`.
    if let Some(rid) = request {
        let Some(row) = query_opt_c(ctx, r#"select "customer_id" from "data_request" where "data_request"."id" = $1"#, &[&rid]).await? else {
            return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Request not found")));
        };
        let owner: Option<Uuid> = row.get(0);
        // TS compares the stored id's text with the id as sent.
        if owner.is_some_and(|c| c.to_string() != customer_raw) {
            return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "This request is for another customer")));
        }
    }
    let now = cart::js_now();
    let Some(data) = build_export(ctx, &customer, now).await? else {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Customer not found")));
    };
    let orders = data["orders"].as_array().map(Vec::len).unwrap_or(0) as i64;
    let addresses = data["addresses"].as_array().map(Vec::len).unwrap_or(0) as i64;
    super::kit_writes_f::privacy_event(ctx, request, Some(customer), "export.downloaded", json!({ "format": format, "orders": orders, "addresses": addresses }), now).await?;
    let (filename, content_type, body) = export_file(&data, &format, now);
    Ok(V::obj().set("filename", filename).set("contentType", content_type).set("body", body).build())
}

// ---- store.updatePayments -----------------------------------------------------------------------

/// A key set has a non-empty value (`hasValues`).
fn has_values(cfg: Option<&Value>) -> bool {
    cfg.and_then(Value::as_object).is_some_and(|o| o.values().any(|v| v.as_str().is_some_and(|s| !s.is_empty())))
}

/// `keySetMode(cfg)`.
fn key_set_mode(cfg: Option<&Value>) -> Option<&'static str> {
    if !has_values(cfg) {
        return None;
    }
    let c = cfg?;
    let get = |k: &str| c.get(k).and_then(Value::as_str);
    let key_id = get("keyId").unwrap_or("");
    if key_id.starts_with("rzp_test_") {
        return Some("test");
    }
    if key_id.starts_with("rzp_live_") {
        return Some("live");
    }
    if let Some(m) = get("mode").filter(|m| !m.is_empty()) {
        return Some(if m == "live" { "live" } else { "test" });
    }
    match get("oauthMode") {
        Some("test") => return Some("test"),
        Some("live") => return Some("live"),
        _ => {}
    }
    if get("appId").is_some_and(|s| !s.is_empty()) || get("clientId").is_some_and(|s| !s.is_empty()) {
        return Some("test");
    }
    None
}

/// `MODE_GATEWAY_IDS`.
const MODE_GATEWAY_IDS: [&str; 5] = ["razorpay", "cashfree", "decentro", "snapmint", "velocity"];

/// `keepReplacedKeySets(before, after)`: a gateway's set in use replaced by keys of the other
/// mode waits under `<id>~<mode>` instead of being dropped.
fn keep_replaced(before: &Map<String, Value>, after: &Map<String, Value>) -> Map<String, Value> {
    let mut next = after.clone();
    for id in MODE_GATEWAY_IDS {
        let was = before.get(id);
        let was_mode = if has_values(was) { key_set_mode(was) } else { None };
        let now_mode = if has_values(after.get(id)) { key_set_mode(after.get(id)) } else { None };
        let (Some(was), Some(wm), Some(nm)) = (was, was_mode, now_mode) else { continue };
        if wm == nm {
            continue;
        }
        let parked = format!("{id}~{wm}");
        if !has_values(next.get(&parked)) {
            next.insert(parked, was.clone());
        }
        next.shift_remove(&format!("{id}~{nm}"));
    }
    next
}

/// `store.updatePayments`.
async fn update_payments(ctx: &Ctx<'_>, i: In) -> R<V> {
    let Some(parsed) = super::payment_settings::parse_input(i.raw()) else { return Err(bad("PaymentSettingsSchema")) };
    let mut input = parsed.to_value();
    let row = query_opt_c(ctx, r#"select "apps", "payments" from "store" where "store"."id" = $1 for update"#, &[&ctx.scope.member.store_id]).await?;
    let apps: Option<Value> = row.as_ref().and_then(|r| r.get(0));
    let raw: Option<Value> = row.as_ref().and_then(|r| r.get(1));
    let current = super::payment_settings::parse_payment_settings(raw.as_ref()).to_value();
    let reg = super::settings_reads::registry("payments", &super::dashboard::apps_installed(apps.as_ref()));
    let empty = Map::new();
    let before = current.get("providers").and_then(Value::as_object).unwrap_or(&empty);
    let after = input.get("providers").and_then(Value::as_object).cloned().unwrap_or_default();
    input["providers"] = Value::Object(keep_replaced(before, &after));
    let next = super::kit_batch15::prepare_providers(ctx, input, &current, &reg, "payment provider")?;
    let saved = query_opt_c(ctx, r#"update "store" set "payments" = $1 where "store"."id" = $2 returning "payments""#, &[&next, &ctx.scope.member.store_id]).await?;
    let out = match saved {
        Some(r) => {
            let blob: Option<Value> = r.get(0);
            V::J(super::settings_reads::present(ctx, super::payment_settings::parse_payment_settings(blob.as_ref()), &reg)?.to_value())
        }
        None => V::Null,
    };
    record_change(ctx, "store.updatePayments", &i, &out).await;
    Ok(out)
}

// ---- themes.checkNeeds --------------------------------------------------------------------------

async fn check_needs(ctx: &Ctx<'_>, i: In) -> R<V> {
    let o = obj(&i)?;
    let id = uuid_field(o, "id")?;
    needs::theme_needs(ctx, &id).await
}

// ---- purchaseDocuments.read ---------------------------------------------------------------------

const PURCHASE_DOCUMENT_QUEUE: &str = "{ai}-purchase-documents";

/// `purchaseDocuments.read`.
async fn document_read(ctx: &Ctx<'_>, i: In) -> R<V> {
    // The input first: a hand-back for it must not spend the budget TS spends again.
    let o = obj(&i)?;
    let id_raw = uuid_field(o, "id")?;
    let id: Uuid = id_raw.parse().map_err(|_| bad("id"))?;
    if !super::bull_writer::configured() {
        return Err(back("no Redis for the purchase documents queue (TS reads in the request)"));
    }
    super::heavy::heavy(ctx, "documentRead").await?;
    // checkAiAvailable
    if super::ai_client::provider()?.is_none() {
        return Err(precondition("AI features are not switched on for this platform yet.", "ai_off"));
    }
    super::ai_client::burst(ctx).await?;
    // queuePurchaseDocumentRead
    let Some(row) = query_opt_c(ctx, r#"select "status" from "purchase_document" where "purchase_document"."id" = $1 for update"#, &[&id]).await? else {
        return Err(super::kit_writes_c::inventory_error("DOC_NOT_FOUND", "Document not found"));
    };
    let status: String = row.get(0);
    if status == "applied" {
        return Err(super::kit_writes_c::inventory_error("DOC_APPLIED", "This document was already applied"));
    }
    if status != "reading" {
        exec_c(ctx, r#"update "purchase_document" set "status" = 'pending', "error" = null, "updated_at" = $1 where "purchase_document"."id" = $2"#, &[&cart::js_now(), &id]).await?;
    }
    // BullMQ refuses a custom id with one ':' in it; the time keeps a re-read from being deduplicated.
    let job_id = format!("purchase-document-{id_raw}-{}", Utc::now().timestamp_millis());
    after_commit(OwnedJob {
        queue: PURCHASE_DOCUMENT_QUEUE,
        name: "read",
        data_json: json!({ "storeId": ctx.scope.member.store_id.to_string(), "documentId": id_raw }).to_string(),
        job_id: job_id.clone(),
        delay: 0,
        opts: vec![("attempts", P::n(1)), ("jobId", P::s(job_id)), ("removeOnComplete", P::Bool(true))],
    });
    // `purchaseDocumentReview(..).document`.
    let doc = query_opt_c(
        ctx,
        r#"select "id", "kind", "status", "file_name", "mime_type", "size_bytes", "error", "applied_at", "created_at", "purchase_order_id", "inbound_shipment_id" from "purchase_document" where "purchase_document"."id" = $1"#,
        &[&id],
    )
    .await?
    .ok_or_else(|| super::kit_writes_c::inventory_error("DOC_NOT_FOUND", "Document not found"))?;
    let keys = ["id", "kind", "status", "fileName", "mimeType", "sizeBytes", "error", "appliedAt", "createdAt", "purchaseOrderId", "inboundShipmentId"];
    let mut out = V::obj();
    for (n, k) in keys.iter().enumerate() {
        out = out.set(k, cell(&doc, n));
    }
    let out = out.build();
    record_change(ctx, "purchaseDocuments.read", &i, &out).await;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn csv_cells_like_ts() {
        assert_eq!(csv_cell(&json!(null)), "");
        assert_eq!(csv_cell(&json!(true)), "true");
        assert_eq!(csv_cell(&json!(12)), "12");
        assert_eq!(csv_cell(&json!("=SUM(A1)")), "'=SUM(A1)");
        assert_eq!(csv_cell(&json!("-5,6")), "\"'-5,6\"");
        assert_eq!(csv_cell(&json!("say \"hi\"")), "\"say \"\"hi\"\"\"");
        assert_eq!(csv_cell(&json!("a\nb")), "\"a\nb\"");
    }

    fn sample() -> Value {
        json!({
            "exportedAt": "2026-12-29T10:00:00.000Z",
            "store": "Shop",
            "profile": { "id": "x", "name": "Asha", "email": null, "phone": "+91 98", "gstin": null, "businessName": null, "tags": ["vip", "b2b"], "note": null, "createdAt": "2026-01-01T00:00:00.000Z", "anonymisedAt": null },
            "marketingConsent": { "email": true, "whatsapp": false, "sms": false, "unsubscribedAt": null, "history": [{ "channel": "email", "granted": true, "source": "checkout", "at": "2026-02-01T00:00:00.000Z" }] },
            "cookieChoices": [],
            "addresses": [{ "name": "Asha", "line1": "1 Road", "line2": null, "city": "Delhi", "stateCode": "DL", "pincode": "110001", "country": "IN", "phone": "98", "isDefault": true }],
            "orders": [
                { "number": 7, "placedAt": "p", "status": "open", "paymentStatus": "paid", "fulfillmentStatus": "unfulfilled", "total": "₹1,999", "email": "a@b.c", "phone": null, "paymentMethod": "cod", "gstin": null, "businessName": null, "note": null,
                  "shippingAddress": { "name": "Asha", "line1": "1 Road", "line2": null, "city": "Delhi", "stateCode": "DL", "pincode": "110001", "country": "IN", "phone": "98" },
                  "lines": [{ "title": "Mouse", "variant": null, "quantity": 1, "unitPrice": "₹1,999" }] },
                { "number": 8, "placedAt": "q", "status": "open", "paymentStatus": "pending", "fulfillmentStatus": "unfulfilled", "total": "₹0", "email": null, "phone": null, "paymentMethod": null, "gstin": null, "businessName": null, "note": null, "shippingAddress": null, "lines": [] }
            ],
            "dataRequests": [{ "number": 3, "kind": "export", "status": "open", "createdAt": "c" }]
        })
    }

    #[test]
    fn csv_file_like_ts() {
        let csv = export_csv(&sample());
        let want = "Profile\r\nField,Value\r\nName,Asha\r\nEmail,\r\nPhone,'+91 98\r\nGSTIN,\r\nBusiness name,\r\nTags,vip; b2b\r\nNote,\r\nCustomer since,2026-01-01T00:00:00.000Z\r\nStore,Shop\r\nExported at,2026-12-29T10:00:00.000Z\r\n\r\n\
Marketing consent\r\nChannel,Allowed,Source,When\r\nemail,true,,\r\nwhatsapp,false,,\r\nsms,false,,\r\nemail,true,checkout,2026-02-01T00:00:00.000Z\r\n\r\n\
Cookie choices\r\nAnalytics,Marketing,Banner version,When\r\n\r\n\
Addresses\r\nName,Line 1,Line 2,City,State code,PIN code,Country,Phone,Default\r\nAsha,1 Road,,Delhi,DL,110001,IN,98,true\r\n\r\n\
Orders\r\nOrder,Placed at,Status,Payment,Delivery,Total,Email,Phone,GSTIN,Ship to,Item,Variant,Quantity,Unit price\r\n#7,p,open,paid,unfulfilled,\"₹1,999\",a@b.c,,,\"Asha, 1 Road, Delhi, 110001\",Mouse,,1,\"₹1,999\"\r\n#8,q,open,pending,unfulfilled,₹0,,,,,,,,\r\n\r\n\
Data requests\r\nRequest,Kind,Status,Made at\r\n#3,export,open,c\r\n";
        assert_eq!(csv, want);
    }

    #[test]
    fn file_names_and_json() {
        let now = Utc.with_ymd_and_hms(2026, 12, 29, 23, 59, 0).unwrap();
        let (name, ty, body) = export_file(&json!({ "a": [], "b": { "c": 1 } }), "json", now);
        assert_eq!((name.as_str(), ty), ("customer-data-2026-12-29.json", "application/json"));
        assert_eq!(body, "{\n  \"a\": [],\n  \"b\": {\n    \"c\": 1\n  }\n}\n");
        assert_eq!(export_file(&sample(), "csv", now).0, "customer-data-2026-12-29.csv");
    }

    #[test]
    fn key_sets_kept_like_ts() {
        let before = json!({ "razorpay": { "keyId": "rzp_test_1", "keySecret": "v2.x" }, "cashfree": { "appId": "a", "mode": "live" } });
        let after = json!({ "razorpay": { "keyId": "rzp_live_2", "keySecret": "s" }, "razorpay~live": { "keyId": "old" }, "cashfree": { "appId": "a", "mode": "live" } });
        let next = keep_replaced(before.as_object().unwrap(), after.as_object().unwrap());
        assert_eq!(next["razorpay~test"], before["razorpay"]);
        assert!(next.get("razorpay~live").is_none());
        assert!(next.get("cashfree~live").is_none() && next.get("cashfree~test").is_none());
        // A waiting set already there is kept.
        let after2 = json!({ "razorpay": { "keyId": "rzp_live_2" }, "razorpay~test": { "keyId": "rzp_test_9" } });
        let n2 = keep_replaced(before.as_object().unwrap(), after2.as_object().unwrap());
        assert_eq!(n2["razorpay~test"]["keyId"], "rzp_test_9");
        assert_eq!(key_set_mode(Some(&json!({ "clientId": "c" }))), Some("test"));
        assert_eq!(key_set_mode(Some(&json!({ "oauthMode": "live", "x": "1" }))), Some("live"));
        assert_eq!(key_set_mode(Some(&json!({ "keyId": "" }))), None);
    }

    #[test]
    fn pick_input_checks() {
        let ok = pick_input(&In::new(json!({ "scope": "one", "productId": "0190f0b2-1c2d-7e3f-8a4b-5c6d7e8f9a0b" }))).ok().unwrap();
        assert_eq!((ok.0, ok.1), (cart::Scope::One, false));
        assert!(pick_input(&In::new(json!({ "scope": "new" }))).is_err());
        assert!(pick_input(&In::new(json!({ "scope": "all", "includeApproved": "yes" }))).is_err());
        assert!(pick_input(&In::new(json!({ "scope": "all", "productId": "nope" }))).is_err());
    }

    #[test]
    fn routes_named() {
        assert_eq!(ROUTES.len(), 7);
        assert!(ROUTES.iter().any(|(p, s)| *p == "store.updatePayments" && s.write && s.required == Some("payments.manage")));
    }
}
