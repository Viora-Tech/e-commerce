//! Proof that `shipments.bulkBook` with per-order picks answers and writes exactly what TS does,
//! on a scratch database.
//!
//! `tools/courier_bulk_db/gen.ts` ran api `bulkBookShipments` (the store's Delhivery, Xpressbees
//! and RapidShyp, against the local courier fake) for each scenario on a throwaway copy of the
//! local database, inside a transaction it rolled back: the setup SQL, a snapshot of every table
//! the bookings may write for the orders involved, the bulk booking, the snapshot again. Here the
//! same setup runs on the same database, the recorded courier answers are replayed, courier_bulk
//! `run` books, and the test compares the requests (byte for byte, the booking clock masked), the
//! results (the ids each side made numbered alike) and every row added, changed or deleted.
//!
//! Scenarios marked `rsHandsBack` must hand back before any courier is asked (no request sent).
use super::courier_book_fixtures::{clock, s, same_requests, serve, Replay, Sent};
use super::courier_parcels_fixtures::{by_id, changes, mask_row, snap, unordered_lines};
use base64::Engine;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

const BULK: &str = include_str!("../../tools/courier_bulk_db/bulk.json");

/// The ids a side made, as `changes` numbered them, in any text of the results.
fn named(v: &Value, names: &HashMap<String, String>) -> Value {
    match v {
        Value::String(t) => Value::String(names.iter().fold(t.clone(), |acc, (id, n)| acc.replace(id.as_str(), n))),
        Value::Array(a) => Value::Array(a.iter().map(|x| named(x, names)).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), named(x, names))).collect()),
        other => other.clone(),
    }
}

/// The order's lines as a courier is told them: TS reads them with no ORDER BY, so two runs of TS
/// itself may list them differently. Delhivery's `products_desc` and the JSON item lists
/// (Xpressbees `order_items`, RapidShyp `orderItems`) are compared as sets.
fn unordered(body: &str) -> String {
    let body = unordered_lines(body);
    let Ok(mut v) = serde_json::from_str::<Value>(&body) else { return body };
    // Only a body serde writes back byte for byte (keys kept in order): nothing else is hidden.
    if v.to_string() != body {
        return body;
    }
    fn sort(v: &mut Value) {
        match v {
            Value::Object(o) => {
                for (k, x) in o.iter_mut() {
                    if let (true, Value::Array(a)) = (matches!(k.as_str(), "order_items" | "orderItems"), &mut *x) {
                        a.sort_by_key(|i| i.to_string());
                    }
                    sort(x);
                }
            }
            Value::Array(a) => a.iter_mut().for_each(sort),
            _ => {}
        }
    }
    sort(&mut v);
    v.to_string()
}

/// The results with their keys in order, as JSON text (TS's object key order is the answer's).
fn keyed(v: &Value) -> String {
    serde_json::to_string(v).unwrap_or_default()
}

#[test]
fn bulk_fixtures_are_there() {
    let file: Value = serde_json::from_str(BULK).unwrap();
    let scenarios = file["scenarios"].as_array().unwrap();
    assert!(scenarios.len() >= 23, "bulk.json lost scenarios");
    assert!(scenarios.iter().filter(|c| c["rsHandsBack"].is_null() && c["error"].is_null()).count() >= 12);
}

/// Every scenario of `bulk.json` on the scratch database it was made on (never `commerce`).
///
///   API_RS_BOOK_TEST_DB=postgres://app:app@localhost:5432/commerce_bulk_book \
///     cargo test --bin api-rs bulk_on_a_scratch_database -- --ignored --test-threads=1
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore]
async fn bulk_on_a_scratch_database() {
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

    let file: Value = serde_json::from_str(BULK).unwrap();
    let store: uuid::Uuid = s(&file["store"]).parse().unwrap();
    let snapshots: Vec<(String, String)> = file["snapshots"].as_array().unwrap().iter().map(|x| (s(&x["table"]), s(&x["sql"]))).collect();
    let tables: Vec<String> = snapshots.iter().map(|x| x.0.clone()).collect();

    let mut client = pool.get().await.unwrap();
    client.query("select set_config('app.store_id', $1, false)", &[&store.to_string()]).await.unwrap();
    let who = client.query_one(r#"select m.user_id, s.organization_id from store s join member m on m.organization_id = s.organization_id where s.id = $1 limit 1"#, &[&store]).await.unwrap();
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

    let mut failures: Vec<String> = Vec::new();
    let (mut booked, mut handed) = (0, 0);
    let scenarios = file["scenarios"].as_array().unwrap();
    for sc in scenarios {
        let name = s(&sc["name"]);
        let pairs = sc["pairs"].as_array().cloned().unwrap_or_default();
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
        let tx = client.transaction().await.unwrap();
        tx.query("select set_config('app.store_id', $1, true), set_config('app.actor_name', 'fixture', true)", &[&store.to_string()]).await.unwrap();
        for st in sc["setup"].as_array().unwrap() {
            tx.batch_execute(st.as_str().unwrap()).await.unwrap_or_else(|e| panic!("{name}: setup {st}: {e:?}"));
        }
        let before = snap(&tx, &snapshots).await;
        let ctx = crate::Ctx { tx: &tx, scope: &scope, session: &session, headers: &headers, keys: &keys, redis: None };
        let got = match super::courier_bulk::parse(&sc["input"]) {
            Ok(input) => super::courier_bulk::run(&ctx, &input, false).await,
            Err(o) => Err(o),
        };
        let after = match &got {
            Ok(_) => Some(snap(&tx, &snapshots).await),
            Err(_) => None,
        };
        tx.rollback().await.unwrap();

        let mut sent = state.lock().unwrap().sent.clone();
        // Handed back: TS answers, and no courier may have been asked here.
        if let Some(why) = sc["rsHandsBack"].as_str() {
            match &got {
                Err(crate::rpc::Out::Fallback(w)) if w.contains(why) && sent.is_empty() => handed += 1,
                Err(crate::rpc::Out::Fallback(w)) if w.contains(why) => failures.push(format!("{name}: handed back after asking a courier: {sent:?}")),
                Err(crate::rpc::Out::Fallback(w)) => failures.push(format!("{name}: handed back for another reason: {w} (want: {why})")),
                _ => failures.push(format!("{name}: answered, should hand back ({why})")),
            }
            continue;
        }
        // The courier: the same requests, byte for byte (the booking clock masked).
        for r in &mut sent {
            r.body = unordered(&clock(&r.body));
        }
        let want: Vec<Sent> = pairs
            .iter()
            .map(|p| Sent {
                host: s(&p["host"]),
                method: s(&p["method"]),
                path: s(&p["path"]),
                query: s(&p["query"]),
                headers: p["headers"].as_object().map(|h| h.iter().map(|(k, v)| (k.clone(), s(v))).collect()).unwrap_or_default(),
                body: unordered(&clock(&s(&p["body"]))),
            })
            .collect();
        if sent.len() != want.len() || !same_requests(&sent, &want) {
            failures.push(format!("{name}: requests differ\n  rs {sent:?}\n  ts {want:?}"));
        }
        let masked = |v: &Value| Value::Object(v.as_object().unwrap().iter().map(|(t, rows)| (t.clone(), Value::Array(by_id(rows).iter().map(mask_row).collect()))).collect());
        if masked(&before) != masked(&sc["before"]) {
            let (b, w) = (masked(&before), masked(&sc["before"]));
            let differ: Vec<String> = tables.iter().filter(|t| b[t.as_str()] != w[t.as_str()]).map(|t| format!("{t}\n  rs {}\n  ts {}", b[t.as_str()], w[t.as_str()])).collect();
            failures.push(format!("{name}: the database before is not the one TS booked on: {}", differ.join("\n")));
            continue;
        }
        match (&got, sc["error"].is_null()) {
            (Ok(v), true) => {
                let (rs, rs_names) = changes(&tables, &before, after.as_ref().unwrap());
                let (ts, ts_names) = changes(&tables, &sc["before"], &sc["after"]);
                booked += 1;
                if rs != ts {
                    let rs_t = serde_json::to_string_pretty(&rs).unwrap();
                    let ts_t = serde_json::to_string_pretty(&ts).unwrap();
                    failures.push(format!("{name}: rows written differ\n--- rs\n{rs_t}\n--- ts\n{ts_t}"));
                }
                let rs_out = named(&super::kit_writes_a::to_json(v), &rs_names);
                let ts_out = named(&sc["result"], &ts_names);
                if keyed(&rs_out) != keyed(&ts_out) {
                    failures.push(format!("{name}: results differ\n  rs {}\n  ts {}", keyed(&rs_out), keyed(&ts_out)));
                }
            }
            (Err(crate::rpc::Out::Err(e)), false) => {
                if e.message != s(&sc["error"]["message"]) || e.code != s(&sc["error"]["code"]) {
                    failures.push(format!("{name}: error differs: rs {} {} / ts {}", e.code, e.message, sc["error"]));
                }
            }
            (Err(crate::rpc::Out::Fallback(why)), _) => failures.push(format!("{name}: handed back: {why}")),
            (Err(_), _) => failures.push(format!("{name}: failed, TS: {}", sc["error"])),
            (Ok(_), false) => failures.push(format!("{name}: answered, TS threw: {}", sc["error"])),
        }
    }
    std::env::remove_var("API_RS_COURIER_FAKE");
    assert!(failures.is_empty(), "{} differences over {} scenarios:\n{}", failures.len(), scenarios.len(), failures.join("\n"));
    assert!(booked >= 15 && handed >= 7, "only {booked} bulk bookings compared, {handed} hand-backs");
}
