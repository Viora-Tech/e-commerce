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
struct Sent {
    host: String,
    method: String,
    path: String,
    query: String,
    headers: BTreeMap<String, String>,
    body: String,
}

#[derive(Default)]
struct Replay {
    /// The recorded answers for the case running now: (method, host, path, query) -> answer.
    answers: Vec<(String, String, String, String, u16, String, Vec<u8>)>,
    /// Which recorded answers were handed out already.
    used: Vec<bool>,
    sent: Vec<Sent>,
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

async fn serve(listener: tokio::net::TcpListener, state: Arc<Mutex<Replay>>) {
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
fn clock(body: &str) -> String {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    // The digits go; the shape stays, so a different format (or zone suffix) still fails.
    let re = RE.get_or_init(|| regex::Regex::new(r#"(order_?[dD]ate"\s*:\s*")([^"]*)"#).unwrap());
    re.replace_all(body, |c: &regex::Captures| format!("{}{}", &c[1], c[2].replace(|ch: char| ch.is_ascii_digit(), "#"))).to_string()
}

fn s(v: &Value) -> String {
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
fn same_requests(rs: &[Sent], ts: &[Sent]) -> bool {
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
    assert!(cases.len() >= 34, "bookings.json lost cases");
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
    assert!(cases.len() >= 30);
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
    assert!(cases.len() >= 14);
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
    assert!(cases.len() >= 10);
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
