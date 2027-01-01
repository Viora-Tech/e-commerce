//! Proof that the Rust couriers book exactly as the TS adapters do, with no real courier.
//!
//! `tools/courier_book_fixtures/gen.ts` ran each TS adapter's `createShipment` against the local
//! courier fake and wrote `bookings.json`: every request it sent, the fake's answer to each, and
//! what the adapter returned (or threw). Here a tiny local HTTP server replays those answers to
//! the Rust adapter (through `API_RS_COURIER_FAKE`), records what Rust sent, and the test checks
//! the requests (method, host, path, query, headers, body: byte for byte) and the result.
//!
//! `rules.json` holds the TS answers of Create shipment's booking rules (`plainRowService`,
//! booking's `rowInsurance`, the AWB-change note), checked against `courier_book.rs`.
use super::courier_core::{self as cc, CourierErr};
use base64::Engine;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const BOOKINGS: &str = include_str!("../../tools/courier_book_fixtures/bookings.json");
const RULES: &str = include_str!("../../tools/courier_book_fixtures/rules.json");

/// `courier_fake.ts` NOISE: headers that differ by client and say nothing about the ask.
const NOISE: &[&str] = &["x-courier-side", "user-agent", "accept-encoding", "connection", "host", "content-length", "x-courier-host", "accept"];

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Sent {
    pub(super) host: String,
    pub(super) method: String,
    pub(super) path: String,
    pub(super) query: String,
    pub(super) headers: BTreeMap<String, String>,
    pub(super) body: String,
}

#[derive(Default)]
pub(super) struct Replay {
    /// The recorded answers for the case running now: (method, host, path, query) -> answer.
    pub(super) answers: Vec<(String, String, String, String, u16, String, Vec<u8>)>,
    /// Which recorded answers were handed out already.
    pub(super) used: Vec<bool>,
    pub(super) sent: Vec<Sent>,
}

fn find_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

/// One HTTP/1.1 request off the socket (Content-Length or chunked body).
async fn read_request(sock: &mut tokio::net::TcpStream) -> Option<(String, String, Vec<(String, String)>, Vec<u8>)> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    let head_end = loop {
        if let Some(e) = find_end(&buf) {
            break e;
        }
        let n = sock.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.split("\r\n");
    let first = lines.next()?;
    let mut parts = first.split(' ');
    let method = parts.next()?.to_string();
    let target = parts.next()?.to_string();
    let headers: Vec<(String, String)> = lines.filter_map(|l| l.split_once(':').map(|(k, v)| (k.trim().to_lowercase(), v.trim().to_string()))).collect();
    let mut body = buf[head_end + 4..].to_vec();
    let get = |k: &str| headers.iter().find(|h| h.0 == k).map(|h| h.1.clone());
    if let Some(len) = get("content-length").and_then(|l| l.parse::<usize>().ok()) {
        while body.len() < len {
            let n = sock.read(&mut chunk).await.ok()?;
            if n == 0 {
                break;
            }
            body.extend_from_slice(&chunk[..n]);
        }
        body.truncate(len);
    } else if get("transfer-encoding").is_some_and(|t| t.contains("chunked")) {
        loop {
            if body.windows(5).any(|w| w == b"0\r\n\r\n") {
                break;
            }
            let n = sock.read(&mut chunk).await.ok()?;
            if n == 0 {
                break;
            }
            body.extend_from_slice(&chunk[..n]);
        }
        let mut out = Vec::new();
        let mut rest = &body[..];
        while let Some(i) = rest.windows(2).position(|w| w == b"\r\n") {
            let size = usize::from_str_radix(String::from_utf8_lossy(&rest[..i]).trim(), 16).unwrap_or(0);
            if size == 0 {
                break;
            }
            out.extend_from_slice(&rest[i + 2..i + 2 + size]);
            rest = &rest[i + 2 + size + 2..];
        }
        body = out;
    }
    Some((method, target, headers, body))
}

pub(super) async fn serve(listener: tokio::net::TcpListener, state: Arc<Mutex<Replay>>) {
    loop {
        let Ok((mut sock, _)) = listener.accept().await else { return };
        let state = state.clone();
        tokio::spawn(async move {
            let Some((method, target, headers, body)) = read_request(&mut sock).await else { return };
            let (path, query) = match target.find('?') {
                Some(i) => (target[..i].to_string(), target[i..].to_string()),
                None => (target.clone(), String::new()),
            };
            let host = headers.iter().find(|h| h.0 == "x-courier-host").map(|h| h.1.clone()).unwrap_or_default();
            let kept: BTreeMap<String, String> = headers.iter().filter(|h| !NOISE.contains(&h.0.as_str())).cloned().collect();
            let answer = {
                let mut s = state.lock().unwrap();
                s.sent.push(Sent { host: host.clone(), method: method.clone(), path: path.clone(), query: query.clone(), headers: kept, body: String::from_utf8_lossy(&body).to_string() });
                // The first recorded answer to this very request not handed out yet: requests
                // both sides send at once (India Post's two PIN lookups) may arrive either way.
                let k = (0..s.answers.len()).find(|&k| {
                    let a = &s.answers[k];
                    !s.used[k] && a.0 == method && a.1 == host && a.2 == path && a.3 == query
                });
                k.map(|k| {
                    s.used[k] = true;
                    let a = &s.answers[k];
                    (a.4, a.5.clone(), a.6.clone())
                })
            };
            let (status, ctype, bytes) = answer.unwrap_or((599, "text/plain".into(), b"not the request TS sent here".to_vec()));
            let head = format!("HTTP/1.1 {status} X\r\ncontent-type: {ctype}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", bytes.len());
            let _ = sock.write_all(head.as_bytes()).await;
            let _ = sock.write_all(&bytes).await;
            let _ = sock.shutdown().await;
        });
    }
}

/// The booking clock (`order_date` / `orderDate`, the moment each side ran), as the parity
/// harness's `clock` does: both sides stamp now. Its digits differ by run, its format must not.
///
/// Blue Dart stamps it twice: `PickupDate` (`/Date(ms)/`, the pickup slot from now) and the
/// `CreditReferenceNo` suffix (`<order>-<now in base 36>`); its digits and letters go, the order
/// number and the shape stay.
pub(super) fn clock(body: &str) -> String {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    static CREDIT: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    // The digits go; the shape stays, so a different format (or zone suffix) still fails.
    // Ekart's `invoice_date` is today too (the fixtures were caught on another day).
    let re = RE.get_or_init(|| regex::Regex::new(r#"((?:order_?[dD]ate|"PickupDate|invoice_date)"\s*:\s*")([^"]*)"#).unwrap());
    let body = re.replace_all(body, |c: &regex::Captures| format!("{}{}", &c[1], c[2].replace(|ch: char| ch.is_ascii_digit(), "#"))).to_string();
    let credit = CREDIT.get_or_init(|| regex::Regex::new(r#"("CreditReferenceNo"\s*:\s*"\d+-)([0-9a-z]*)"#).unwrap());
    credit.replace_all(&body, |c: &regex::Captures| format!("{}{}", &c[1], "#".repeat(c[2].len()))).to_string()
}

pub(super) fn s(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

/// The TS error as the fields `CourierErr::Courier` carries.
fn rust_error(e: &CourierErr) -> Value {
    match e {
        CourierErr::Courier { kind, message, status, detail, reason, .. } => json!({
            "name": "CourierError",
            "message": message,
            "kind": kind.as_str(),
            "status": status,
            "reason": reason,
            "detail": detail,
        }),
        CourierErr::Plain(m) => json!({ "name": "Error", "message": m }),
        CourierErr::Port(m) => json!({ "name": "Port", "message": m }),
    }
}

/// The same requests in the same order, except that requests to the same endpoint (method,
/// host, path) may swap places: both sides send those at once (`Promise.all` / `tokio::join!`),
/// so which reaches the server first is chance. Every request must still match one TS sent.
pub(super) fn same_requests(rs: &[Sent], ts: &[Sent]) -> bool {
    if rs == ts {
        return true;
    }
    let endpoint = |r: &Sent| (r.method.clone(), r.host.clone(), r.path.clone());
    if rs.len() != ts.len() || rs.iter().map(endpoint).ne(ts.iter().map(endpoint)) {
        return false;
    }
    let key = |r: &Sent| format!("{}\n{}\n{}\n{}\n{:?}\n{}", r.method, r.host, r.path, r.query, r.headers, r.body);
    let mut a: Vec<String> = rs.iter().map(key).collect();
    let mut b: Vec<String> = ts.iter().map(key).collect();
    a.sort();
    b.sort();
    a == b
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn bookings_match_the_ts_adapters() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let state = Arc::new(Mutex::new(Replay::default()));
    tokio::spawn(serve(listener, state.clone()));
    // Every courier request in this process goes to the replay server, never a real courier.
    std::env::set_var("API_RS_COURIER_FAKE", format!("http://127.0.0.1:{port}"));

    let cases: Vec<Value> = serde_json::from_str(BOOKINGS).unwrap();
    assert!(cases.len() >= 49, "bookings.json lost cases");
    let mut failures = Vec::new();
    for case in &cases {
        let name = s(&case["name"]);
        let courier = s(&case["courier"]);
        let pairs = case["pairs"].as_array().cloned().unwrap_or_default();
        {
            let mut st = state.lock().unwrap();
            st.sent.clear();
            st.answers = pairs
                .iter()
                .map(|p| {
                    let bytes = base64::engine::general_purpose::STANDARD.decode(s(&p["answer"])).unwrap();
                    (s(&p["method"]), s(&p["host"]), s(&p["path"]), s(&p["query"]), p["status"].as_u64().unwrap() as u16, s(&p["contentType"]), bytes)
                })
                .collect();
            st.used = vec![false; st.answers.len()];
        }
        let f = cc::factory(&courier).unwrap_or_else(|| panic!("{name}: no Rust factory for {courier}"));
        let provider = match (f.make)(&case["config"]) {
            Ok(p) => p,
            Err(e) => panic!("{name}: config refused {e:?}"),
        };
        let got = provider.create_shipment(&case["input"]).await;
        let mut sent = state.lock().unwrap().sent.clone();
        for r in &mut sent {
            r.body = clock(&r.body);
        }
        let want: Vec<Sent> = pairs
            .iter()
            .map(|p| Sent {
                host: s(&p["host"]),
                method: s(&p["method"]),
                path: s(&p["path"]),
                query: s(&p["query"]),
                headers: p["headers"].as_object().map(|h| h.iter().map(|(k, v)| (k.clone(), s(v))).collect()).unwrap_or_default(),
                body: clock(&s(&p["body"])),
            })
            .collect();
        if sent.len() != want.len() {
            failures.push(format!("{name}: Rust sent {} requests, TS {}: {:?}", sent.len(), want.len(), sent.iter().map(|r| format!("{} {}", r.method, r.path)).collect::<Vec<_>>()));
            continue;
        }
        if !same_requests(&sent, &want) {
            for (k, (a, b)) in sent.iter().zip(want.iter()).enumerate() {
                if a != b {
                    failures.push(format!("{name}: request {k} differs\n  rs {a:?}\n  ts {b:?}"));
                }
            }
        }
        let got_v = match &got {
            Ok(v) => json!({ "result": v }),
            Err(e) => json!({ "error": rust_error(e) }),
        };
        let want_v = if case["error"].is_null() { json!({ "result": case["result"] }) } else { json!({ "error": case["error"] }) };
        if got_v != want_v {
            failures.push(format!("{name}: answer differs\n  rs {got_v}\n  ts {want_v}"));
        }
    }
    std::env::remove_var("API_RS_COURIER_FAKE");
    assert!(failures.is_empty(), "{} of {} bookings differ:\n{}", failures.len(), cases.len(), failures.join("\n"));
}

#[test]
fn plain_row_service_matches_ts() {
    let rules: Value = serde_json::from_str(RULES).unwrap();
    let cases = rules["plain"].as_array().unwrap();
    assert!(cases.len() >= 40);
    for c in cases {
        let p = &c["provider"];
        let services: Vec<(String, String)> = p["services"].as_array().map(|a| a.iter().map(|x| (s(&x["serviceId"]), s(&x["serviceLabel"]))).collect()).unwrap_or_default();
        let courier = super::courier_book::PlainCourier {
            id: s(&p["id"]),
            label: s(&p["label"]),
            default_service_id: p["defaultServiceId"].as_str().map(str::to_string),
            services,
        };
        let route = c["route"].as_object().cloned();
        let rule = (!c["ruleDefault"].is_null()).then(|| serde_json::from_value(c["ruleDefault"].clone()).unwrap());
        let got = super::courier_book::plain_row_service(&courier, route.as_ref(), rule.as_ref());
        let got_v = match got {
            None => Value::Null,
            Some(g) => json!({ "serviceId": g.service_id, "serviceLabel": g.service_label, "carrier": g.carrier }),
        };
        assert_eq!(got_v, c["answer"], "plainRowService for {c}");
    }
}

#[test]
fn booking_insurance_matches_ts() {
    let rules: Value = serde_json::from_str(RULES).unwrap();
    let cases = rules["insurance"].as_array().unwrap();
    assert!(cases.len() >= 17);
    for c in cases {
        let protect = super::ship_quotes::sf_delivery::protect::ProtectQuote { category: s(&c["protect"]["category"]), bps: c["protect"]["bps"].as_f64().unwrap() };
        let facts = super::ship_quotes::rate::Facts::for_test(protect);
        let got = super::ship_quotes::rate::booking_insurance_price(
            &facts,
            &s(&c["providerId"]),
            &s(&c["providerName"]),
            c["serviceId"].as_str(),
            c["serviceLabel"].as_str(),
            c["carrier"].as_str(),
            c["value"].as_f64().unwrap(),
        );
        assert_eq!(got, c["pricePaise"].as_f64(), "booking insurance for {c}");
    }
}

#[test]
fn awb_changed_note_matches_ts() {
    let rules: Value = serde_json::from_str(RULES).unwrap();
    for c in rules["awb"].as_array().unwrap() {
        assert_eq!(super::courier_book::awb_changed_note(&s(&c["courier"]), &s(&c["from"]), &s(&c["to"])), s(&c["body"]));
    }
}

#[test]
fn off_route_note_matches_ts() {
    let rules: Value = serde_json::from_str(RULES).unwrap();
    let cases = rules["offRoute"].as_array().unwrap();
    assert!(cases.len() >= 6);
    for c in cases {
        let route = c["route"].as_object().unwrap();
        let got = super::courier_book::off_route_note(route, &s(&c["bookedWith"]), c["bookedService"].as_str());
        assert_eq!(got.as_deref(), c["body"].as_str(), "noteOffRoute for {c}");
    }
}

/// What Create shipment reads off a provider before booking, from the Rust factory with the same
/// config: `plainRowService`'s `PlainCourier` (id, label, default service, services), the pickup
/// name and whether the courier keeps saved orders (`cancelSavedOrder`, which hands back).
#[test]
fn provider_facts_match_ts() {
    let rules: Value = serde_json::from_str(RULES).unwrap();
    let cases = rules["facts"].as_array().unwrap();
    assert!(cases.len() >= 14);
    for c in cases {
        let courier = s(&c["courier"]);
        let f = cc::factory(&courier).unwrap_or_else(|| panic!("no Rust factory for {courier}"));
        let p = match (f.make)(&c["config"]) {
            Ok(p) => p,
            Err(e) => panic!("{courier}: config refused {e:?}"),
        };
        let plain = super::courier_book::plain_courier(p.as_ref());
        let services = c["services"].as_array().map(|a| a.iter().map(|x| (s(&x["serviceId"]), s(&x["serviceLabel"]))).collect::<Vec<_>>()).unwrap_or_default();
        assert_eq!(plain.id, s(&c["id"]), "id for {c}");
        assert_eq!(plain.label, s(&c["label"]), "label for {c}");
        assert_eq!(plain.default_service_id.as_deref(), c["defaultServiceId"].as_str(), "defaultServiceId for {c}");
        assert_eq!(plain.services, services, "services for {c}");
        assert_eq!(p.field("defaultPickupLocationName").unwrap_or(Value::Null), c["defaultPickupLocationName"], "pickup name for {c}");
        assert_eq!(p.has("cancelSavedOrder"), c["cancelSavedOrder"].as_bool().unwrap(), "cancelSavedOrder for {c}");
    }
}

/// Create shipment end to end against a throwaway copy of the local database (never `commerce`):
/// `prepare`'s reads and `book`'s writes on the real schema, inside one transaction that is
/// rolled back. Courier answers come from the Xpressbees fixtures through the replay server.
///
///   API_RS_BOOK_TEST_DB=postgres://app:app@localhost:5432/commerce_courier_rest \
///   API_RS_BOOK_TEST_STORES=<store ids to look in, comma separated> \
///     cargo test --bin api-rs scratch_database -- --ignored
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore]
async fn create_shipment_on_a_scratch_database() {
    use super::courier_book::{asked_from, create_for_order};
    let Ok(url) = std::env::var("API_RS_BOOK_TEST_DB") else { return };
    let cfg: tokio_postgres::Config = url.parse().unwrap();
    assert!(cfg.get_dbname().is_some_and(|d| d != "commerce"), "a scratch copy only, never the commerce database");
    let mgr = deadpool_postgres::Manager::from_config(cfg, tokio_postgres::NoTls, deadpool_postgres::ManagerConfig { recycling_method: deadpool_postgres::RecyclingMethod::Fast });
    let pool = deadpool_postgres::Pool::builder(mgr).max_size(2).build().unwrap();

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let state = Arc::new(Mutex::new(Replay::default()));
    tokio::spawn(serve(listener, state.clone()));
    std::env::set_var("API_RS_COURIER_FAKE", format!("http://127.0.0.1:{port}"));
    let cases: Vec<Value> = serde_json::from_str(BOOKINGS).unwrap();
    let case = |name: &str| cases.iter().find(|c| c["name"] == name).unwrap().clone();
    let arm = |c: &Value| {
        let mut st = state.lock().unwrap();
        st.sent.clear();
        st.answers = c["pairs"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| {
                let bytes = base64::engine::general_purpose::STANDARD.decode(s(&p["answer"])).unwrap();
                (s(&p["method"]), s(&p["host"]), s(&p["path"]), s(&p["query"]), p["status"].as_u64().unwrap() as u16, s(&p["contentType"]), bytes)
            })
            .collect();
        st.used = vec![false; st.answers.len()];
    };

    let mut client = pool.get().await.unwrap();
    // An open order with one live parcel, nothing packed and nothing booked, shipping in India,
    // looked for store by store (row security reads `app.store_id`).
    let stores: Vec<uuid::Uuid> = std::env::var("API_RS_BOOK_TEST_STORES").expect("API_RS_BOOK_TEST_STORES: store ids, comma separated").split(',').map(|s| s.trim().parse().unwrap()).collect();
    let mut found = None;
    for st in stores {
        client.query("select set_config('app.store_id', $1, false)", &[&st.to_string()]).await.unwrap();
        found = client
        .query_opt(
            r#"select o.id, o.store_id, o.number from "order" o join address a on a.id = o.shipping_address_id
               where o.status not in ('draft', 'cancelled') and a.country = 'IN'
                 and (select count(*) from fulfillment_order f where f.order_id = o.id and f.status <> 'cancelled') = 1
                 and not exists (select 1 from shipment s where s.order_id = o.id)
                 and not exists (select 1 from fulfillment_order_line l join fulfillment_order f on f.id = l.fulfillment_order_id where f.order_id = o.id and l.fulfilled_quantity > 0)
                 and not exists (select 1 from courier_order c where c.order_id = o.id)
                 and exists (select 1 from order_line l where l.order_id = o.id and l.requires_shipping and l.variant_id is not null)
               order by o.number desc limit 1"#,
            &[],
        )
        .await
        .unwrap_or_else(|e| panic!("{e:?}"));
        if found.is_some() {
            break;
        }
    }
    let found = found.expect("the scratch database has no order to book");
    let (order, store, number): (uuid::Uuid, uuid::Uuid, i32) = (found.get(0), found.get(1), found.get(2));
    let who = client.query_one(r#"select m.user_id, s.organization_id from store s join member m on m.organization_id = s.organization_id where s.id = $1 limit 1"#, &[&store]).await.unwrap();
    let tx = client.transaction().await.unwrap();
    tx.query("select set_config('app.store_id', $1, true), set_config('app.actor_name', 'fixture', true)", &[&store.to_string()]).await.unwrap();
    let scope = crate::scope::Scope {
        member: crate::scope::Member { organization_id: who.get(1), store_id: store, role: "owner".into(), user_id: who.get(0) },
        role_slug: "owner".into(),
        is_owner: true,
        permissions: vec![],
        needs_approval: vec![],
        token: None,
        via: None,
    };
    let session = crate::auth::Session { user_id: who.get(0), email: "fixture@example.test".into(), name: "Fixture".into(), active_organization_id: None, session_id: "fixture".into() };
    let headers = axum::http::HeaderMap::new();
    let keys = crate::crypto::Keyring::default();
    let ctx = crate::Ctx { tx: &tx, scope: &scope, session: &session, headers: &headers, keys: &keys, redis: None };
    let make = |courier: &str, config: &Value| (cc::factory(courier).unwrap().make)(config).unwrap_or_else(|e| panic!("{e:?}"));
    let xb = case("xpressbees, routed, cod, insured");
    let xpressbees = make("xpressbees", &xb["config"]);
    let plain = asked_from(&json!({ "orderId": order.to_string() })).unwrap_or_else(|_| panic!("asked"));
    let why = |r: Result<crate::rpc::V, crate::rpc::Out>| match r {
        Err(crate::rpc::Out::Fallback(w)) => w,
        Err(_) => "an error answer".into(),
        Ok(_) => "booked".into(),
    };

    // Blue Dart's label PDF would go to local storage here: handed back before Blue Dart is asked.
    let bd = case("bluedart, plain");
    arm(&bd);
    let got = why(create_for_order(&ctx, make("bluedart", &bd["config"]).as_ref(), order, &plain).await);
    assert!(got.contains("local storage"), "Blue Dart with local storage: {got}");
    assert!(state.lock().unwrap().sent.is_empty(), "Blue Dart was asked");

    // Abroad: handed back before the courier.
    tx.execute(r#"update address set country = 'US' where id = (select shipping_address_id from "order" where id = $1)"#, &[&order]).await.unwrap();
    arm(&xb);
    let got = why(create_for_order(&ctx, xpressbees.as_ref(), order, &plain).await);
    assert!(got.contains("abroad"), "abroad: {got}");
    assert!(state.lock().unwrap().sent.is_empty(), "the courier was asked for a parcel abroad");
    tx.execute(r#"update address set country = 'IN' where id = (select shipping_address_id from "order" where id = $1)"#, &[&order]).await.unwrap();

    // The Delivery options app on, the order's saved route on Xpressbees Air, insured: booked in Rust.
    tx.execute(r#"update store set apps = jsonb_set(coalesce(apps, '{}'::jsonb), '{installed}', coalesce(apps->'installed', '[]'::jsonb) || '["delivery-options"]'::jsonb) where id = $1"#, &[&store]).await.unwrap();
    let delivery = json!({ "route": { "key": "xpressbees:6", "providerId": "xpressbees", "serviceId": "6", "serviceLabel": "Air Xpressbees 0.5 K.G", "carrier": "Xpressbees" }, "insured": true });
    tx.execute(r#"update "order" set shipping = jsonb_set(coalesce(shipping, '{}'::jsonb), '{delivery}', $2) where id = $1"#, &[&order, &delivery]).await.unwrap();
    arm(&xb);
    let booked = create_for_order(&ctx, xpressbees.as_ref(), order, &plain).await;
    let sent = state.lock().unwrap().sent.clone();
    match booked {
        Ok(_) => {}
        Err(crate::rpc::Out::Fallback(w)) => panic!("handed back: {w}"),
        Err(_) => panic!("refused"),
    }
    let row = tx.query_one(r#"select provider, waybill, insured, carrier, service_label, label_url, cod_amount_paise, payment_mode from shipment where order_id = $1"#, &[&order]).await.unwrap();
    let booked = json!({
        "provider": row.get::<_, String>(0),
        "waybill": row.get::<_, String>(1),
        "insured": row.get::<_, bool>(2),
        "carrier": row.get::<_, Option<String>>(3),
        "serviceLabel": row.get::<_, Option<String>>(4),
        "labelUrl": row.get::<_, Option<String>>(5),
    });
    assert_eq!(sent.iter().map(|r| r.path.as_str()).collect::<Vec<_>>(), ["/api/users/login", "/api/shipments2"]);
    let body: Value = serde_json::from_str(&sent[1].body).unwrap();
    assert_eq!(body["courier_id"], "6", "the saved route's service: {body}");
    assert_eq!(body["order_number"].as_str().map(|n| n.starts_with(&number.to_string())), Some(true), "{body}");
    assert_eq!(booked["provider"], "xpressbees");
    assert_eq!(booked["waybill"], "XB2590", "the fixture's answer");
    assert_eq!(booked["insured"], true);
    assert_eq!(booked["carrier"], "Xpressbees");
    assert_eq!(booked["serviceLabel"], "Air Xpressbees 0.5 K.G");
    assert_eq!(booked["labelUrl"], "https://shipment.xpressbees.com/labels/XB2590.pdf");
    let left: i64 = tx.query_one(r#"select count(*) from order_line where order_id = $1 and requires_shipping and fulfilled_quantity < quantity"#, &[&order]).await.unwrap().get(0);
    assert_eq!(left, 0, "every line packed");
    let parcel: String = tx.query_one(r#"select status from fulfillment_order where order_id = $1 and status <> 'cancelled'"#, &[&order]).await.unwrap().get(0);
    assert_eq!(parcel, "fulfilled");
    // Booking again finds the live shipment, asks no courier.
    arm(&xb);
    let again = create_for_order(&ctx, xpressbees.as_ref(), order, &plain).await;
    assert!(again.is_ok() && state.lock().unwrap().sent.is_empty(), "a second booking asked the courier");

    // Blue Dart with the store's documents on S3 (a local stand-in, never a bucket): the label PDF
    // from the booking answer is put at `stores/<store>/private/shipping-labels/<shipment>.pdf`
    // and the shipment links the admin's own download route. Each try is undone afterwards.
    let s3 = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let s3_port = s3.local_addr().unwrap().port();
    let puts: Arc<Mutex<(u16, Vec<(String, String, String, Vec<u8>)>)>> = Arc::new(Mutex::new((200, Vec::new())));
    let seen = puts.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut sock, _)) = s3.accept().await else { return };
            let seen = seen.clone();
            tokio::spawn(async move {
                let Some((method, target, headers, body)) = read_request(&mut sock).await else { return };
                let ctype = headers.iter().find(|h| h.0 == "content-type").map(|h| h.1.clone()).unwrap_or_default();
                let status = {
                    let mut g = seen.lock().unwrap();
                    g.1.push((method, target, ctype, body));
                    g.0
                };
                let head = format!("HTTP/1.1 {status} X\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
                let _ = sock.write_all(head.as_bytes()).await;
                let _ = sock.shutdown().await;
            });
        }
    });
    for (k, v) in [("S3_ACCESS_KEY_ID", "AKIAFIXTURE0000001"), ("S3_SECRET_ACCESS_KEY", "fixture-secret-not-real"), ("S3_REGION", "ap-south-1"), ("S3_BUCKET", "fixture-bucket")] {
        std::env::set_var(k, v);
    }
    std::env::set_var("S3_ENDPOINT_OVERRIDE", format!("http://127.0.0.1:{s3_port}"));
    let bluedart = make("bluedart", &bd["config"]);
    let label = base64::engine::general_purpose::STANDARD.decode(s(&bd["result"]["labelDocument"]["bodyBase64"])).unwrap();
    assert!(!label.is_empty());
    for (status, kept) in [(200u16, true), (500, false)] {
        tx.batch_execute("savepoint blue_dart").await.unwrap();
        tx.execute(r#"delete from shipment where order_id = $1"#, &[&order]).await.unwrap();
        tx.execute(r#"update order_line set fulfilled_quantity = 0 where order_id = $1"#, &[&order]).await.unwrap();
        tx.execute(r#"update fulfillment_order_line set fulfilled_quantity = 0 where fulfillment_order_id in (select id from fulfillment_order where order_id = $1)"#, &[&order]).await.unwrap();
        tx.execute(r#"update fulfillment_order set status = 'open' where order_id = $1 and status = 'fulfilled'"#, &[&order]).await.unwrap();
        *puts.lock().unwrap() = (status, Vec::new());
        arm(&bd);
        let got = create_for_order(&ctx, bluedart.as_ref(), order, &plain).await;
        assert!(got.is_ok(), "Blue Dart booking (storage answers {status}): {}", why(got));
        let row = tx.query_one(r#"select id, provider, waybill, label_url from shipment where order_id = $1"#, &[&order]).await.unwrap();
        let id: uuid::Uuid = row.get(0);
        assert_eq!(row.get::<_, String>(1), "bluedart");
        assert_eq!(row.get::<_, String>(2), s(&bd["result"]["waybill"]));
        let put = puts.lock().unwrap().1.clone();
        assert_eq!(put.len(), 1, "one PUT: {:?}", put.iter().map(|p| (&p.0, &p.1)).collect::<Vec<_>>());
        assert_eq!(put[0].0, "PUT");
        assert_eq!(put[0].1, format!("/fixture-bucket/stores/{store}/private/shipping-labels/{id}.pdf"));
        assert_eq!(put[0].2, "application/pdf");
        assert_eq!(put[0].3, label, "the label's bytes");
        let link = row.get::<_, Option<String>>(3);
        if kept {
            assert_eq!(link.as_deref(), Some(format!("/api/shipments/{id}/label").as_str()));
        } else {
            assert_eq!(link, None, "a storage failure leaves no link; the booking stands");
        }
        tx.batch_execute("rollback to savepoint blue_dart").await.unwrap();
    }
    for k in ["S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "S3_REGION", "S3_BUCKET", "S3_ENDPOINT_OVERRIDE"] {
        std::env::remove_var(k);
    }
    std::env::remove_var("API_RS_COURIER_FAKE");
    tx.rollback().await.unwrap();
}
