//! Proof that Create shipment with parcels writes exactly what TS writes, on a scratch database.
//!
//! `tools/courier_parcels_db/gen.ts` ran core `createShipmentForOrder` (with the Delhivery
//! adapter against the local courier fake) for each scenario on a throwaway copy of the local
//! database, inside a transaction it rolled back: the setup SQL, a snapshot of every table the
//! booking may write, the booking, the snapshot again. Here the same setup runs on the same
//! database, the recorded courier answers are replayed to the Rust adapter, `create_for_order`
//! books, and the test compares the requests (byte for byte, the booking clock masked) and every
//! row added, changed or deleted, with only times and the ids each side made masked.
//!
//! Scenarios: a named parcel, a part-packed parcel split before booking
//! (`separateShippedUnits`), several live parcels with none named, packed parcels whose label was
//! cancelled (`rebookableParcels`), a named parcel already booked, held, cancelled or with
//! nothing left, a named parcel on its own saved route (Delivery options on), and scanned serials
//! (recorded in the right parcel, a live booking asked again, and every `SerialError` refusal).
use super::courier_book_fixtures::{clock, s, same_requests, serve, Replay, Sent};
use super::courier_core as cc;
use base64::Engine;
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};

const PARCELS: &str = include_str!("../../tools/courier_parcels_db/parcels.json");

fn uuid_re() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}").unwrap())
}

/// Every uuid written anywhere in a value.
pub(super) fn uuids_in(v: &Value, out: &mut HashSet<String>) {
    match v {
        Value::String(t) => {
            for m in uuid_re().find_iter(t) {
                out.insert(m.as_str().to_string());
            }
        }
        Value::Array(a) => a.iter().for_each(|x| uuids_in(x, out)),
        Value::Object(o) => o.values().for_each(|x| uuids_in(x, out)),
        _ => {}
    }
}

/// Ids not in `known` (made by the booking) become `<new>` (or `label(id)` when given).
pub(super) fn rename(v: &Value, known: &HashSet<String>, label: &mut dyn FnMut(&str) -> String) -> Value {
    match v {
        Value::String(t) => Value::String(uuid_re().replace_all(t, |c: &regex::Captures| if known.contains(&c[0]) { c[0].to_string() } else { label(&c[0]) }).to_string()),
        Value::Array(a) => Value::Array(a.iter().map(|x| rename(x, known, label)).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), rename(x, known, label))).collect()),
        other => other.clone(),
    }
}

/// A time column: whether it is set, not when (each side's clock).
fn is_time(key: &str) -> bool {
    key.ends_with("_at") || key == "scheduled_for"
}

/// Rows in id order: a snapshot query has no ORDER BY, and two runs leave the rows at other
/// places in the table (each rolled-back setup leaves dead rows behind).
pub(super) fn by_id(rows: &Value) -> Vec<Value> {
    let mut r = rows.as_array().cloned().unwrap_or_default();
    r.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    r
}

/// Delhivery's `products_desc` lists the order's lines in table order: TS reads them with no
/// ORDER BY, so two runs of TS itself may list them differently. Compared as a set.
pub(super) fn unordered_lines(body: &str) -> String {
    let Some(data) = body.strip_prefix("format=json&data=") else { return body.to_string() };
    let Ok(text) = percent_encoding::percent_decode_str(data).decode_utf8() else { return body.to_string() };
    let Ok(mut v) = serde_json::from_str::<Value>(&text) else { return body.to_string() };
    for sh in v["shipments"].as_array_mut().into_iter().flatten() {
        if let Some(d) = sh.get("products_desc").and_then(Value::as_str) {
            let mut parts: Vec<&str> = d.split(", ").collect();
            parts.sort_unstable();
            sh["products_desc"] = json!(parts.join(", "));
        }
    }
    format!("format=json&data={v}")
}

pub(super) fn mask_row(row: &Value) -> Value {
    match row {
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), if is_time(k) && !v.is_null() { json!("<time>") } else { v.clone() })).collect()),
        other => other.clone(),
    }
}

/// What the booking did to the snapshot: rows added, changed (only the keys that changed) and
/// deleted, times masked, the ids it made numbered in a fixed order. Also each made id's number.
pub(super) fn changes(tables: &[String], before: &Value, after: &Value) -> (Vec<Value>, std::collections::HashMap<String, String>) {
    let mut known = HashSet::new();
    uuids_in(before, &mut known);
    let mut out: Vec<Value> = Vec::new();
    for t in tables {
        let b = by_id(&before[t]);
        let a = by_id(&after[t]);
        let id = |r: &Value| r["id"].as_str().unwrap_or_default().to_string();
        for row in &a {
            match b.iter().find(|x| id(x) == id(row)) {
                None => out.push(json!({ "table": t, "added": mask_row(row) })),
                Some(old) => {
                    let mut diff = Map::new();
                    for (k, v) in row.as_object().unwrap() {
                        if old.get(k) != Some(v) {
                            let shown = if is_time(k) { json!("<time>") } else { json!([old.get(k).cloned().unwrap_or(Value::Null), v]) };
                            diff.insert(k.clone(), shown);
                        }
                    }
                    if !diff.is_empty() {
                        out.push(json!({ "table": t, "id": id(row), "changed": diff }));
                    }
                }
            }
        }
        for row in &b {
            if !a.iter().any(|x| id(x) == id(row)) {
                out.push(json!({ "table": t, "deleted": mask_row(row) }));
            }
        }
    }
    // Sorted with every made id alike, then numbered by first appearance in that order.
    let mut keyed: Vec<(String, Value)> = out.into_iter().map(|e| (rename(&e, &known, &mut |_| "<new>".into()).to_string(), e)).collect();
    keyed.sort_by(|x, y| x.0.cmp(&y.0));
    let mut names: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut entries = Vec::new();
    for (_, e) in keyed {
        let mut label = |id: &str| {
            let n = names.len();
            names.entry(id.to_string()).or_insert_with(|| format!("<new {n}>")).clone()
        };
        entries.push(rename(&e, &known, &mut label));
    }
    (entries, names)
}

/// Every snapshot table's rows, as JSON.
pub(super) async fn snap(tx: &tokio_postgres::Transaction<'_>, snapshots: &[(String, String)]) -> Value {
    let mut out = Map::new();
    for (t, q) in snapshots {
        let rows = tx.query(q.as_str(), &[]).await.unwrap_or_else(|e| panic!("snapshot {t}: {e:?}"));
        out.insert(t.clone(), Value::Array(rows.iter().map(|r| r.get::<_, Value>(0)).collect()));
    }
    Value::Object(out)
}

fn field(v: &crate::rpc::V, key: &str) -> Option<String> {
    match v {
        crate::rpc::V::O(kv) => kv.iter().find(|(k, _)| k == key).and_then(|(_, x)| match x {
            crate::rpc::V::S(t) => Some(t.clone()),
            _ => None,
        }),
        _ => None,
    }
}

#[test]
fn parcels_fixtures_are_there() {
    let file: Value = serde_json::from_str(PARCELS).unwrap();
    let scenarios = file["scenarios"].as_array().unwrap();
    assert!(scenarios.len() >= 30, "parcels.json lost scenarios");
    assert!(scenarios.iter().filter(|c| c["error"].is_null()).count() >= 12);
}

/// Every scenario of `parcels.json` on the scratch database it was made on (never `commerce`).
///
///   API_RS_BOOK_TEST_DB=postgres://app:app@localhost:5432/commerce_courier_rest \
///     cargo test --bin api-rs parcels_on_a_scratch_database -- --ignored
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore]
async fn parcels_on_a_scratch_database() {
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

    let file: Value = serde_json::from_str(PARCELS).unwrap();
    let order: uuid::Uuid = s(&file["order"]).parse().unwrap();
    let store: uuid::Uuid = s(&file["store"]).parse().unwrap();
    let snapshots: Vec<(String, String)> = file["snapshots"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| (s(&x["table"]), s(&x["sql"]).replace("$ORDER", &order.to_string()).replace("$STORE", &store.to_string())))
        .collect();
    let tables: Vec<String> = snapshots.iter().map(|x| x.0.clone()).collect();
    let factory = cc::factory(&s(&file["courier"])).unwrap();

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
    // Bookings whose rows were compared (not a test that compares nothing).
    let mut wrote = 0;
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
        let provider = (factory.make)(&file["config"]).unwrap_or_else(|e| panic!("{e:?}"));
        let mut input = sc["options"].as_object().cloned().unwrap_or_default();
        input.insert("orderId".into(), json!(order.to_string()));
        let asked = asked_from(&Value::Object(input)).unwrap_or_else(|_| panic!("{name}: options"));
        let got = create_for_order(&ctx, provider.as_ref(), order, &asked).await;
        let after = match &got {
            Ok(_) => Some(snap(&tx, &snapshots).await),
            Err(_) => None,
        };
        tx.rollback().await.unwrap();

        // The courier: the same requests, byte for byte (the booking clock masked).
        let mut sent = state.lock().unwrap().sent.clone();
        for r in &mut sent {
            r.body = unordered_lines(&clock(&r.body));
        }
        let want: Vec<Sent> = pairs
            .iter()
            .map(|p| Sent {
                host: s(&p["host"]),
                method: s(&p["method"]),
                path: s(&p["path"]),
                query: s(&p["query"]),
                headers: p["headers"].as_object().map(|h| h.iter().map(|(k, v)| (k.clone(), s(v))).collect()).unwrap_or_default(),
                body: unordered_lines(&clock(&s(&p["body"]))),
            })
            .collect();
        if sent.len() != want.len() || !same_requests(&sent, &want) {
            failures.push(format!("{name}: requests differ\n  rs {sent:?}\n  ts {want:?}"));
        }
        // The database as it stood before: the same setup on the same copy.
        let masked = |v: &Value| Value::Object(v.as_object().unwrap().iter().map(|(t, rows)| (t.clone(), Value::Array(by_id(rows).iter().map(mask_row).collect()))).collect());
        if masked(&before) != masked(&sc["before"]) {
            let (b, w) = (masked(&before), masked(&sc["before"]));
            let differ: Vec<String> = tables.iter().filter(|t| b[t.as_str()] != w[t.as_str()]).map(|t| format!("{t}\n  rs {}\n  ts {}", b[t.as_str()], w[t.as_str()])).collect();
            failures.push(format!("{name}: the database before the booking is not the one TS booked on: {}", differ.join("\n")));
            continue;
        }
        match (&got, sc["error"].is_null()) {
            (Ok(row), true) => {
                let (rs, rs_names) = changes(&tables, &before, after.as_ref().unwrap());
                let (ts, ts_names) = changes(&tables, &sc["before"], &sc["after"]);
                wrote += usize::from(!ts.is_empty());
                if rs != ts {
                    let rs_t = serde_json::to_string_pretty(&rs).unwrap();
                    let ts_t = serde_json::to_string_pretty(&ts).unwrap();
                    failures.push(format!("{name}: rows written differ\n--- rs\n{rs_t}\n--- ts\n{ts_t}"));
                }
                let id_of = |id: &str, names: &std::collections::HashMap<String, String>| names.get(id).cloned().unwrap_or_else(|| id.to_string());
                let rs_id = field(row, "id").map(|i| id_of(&i, &rs_names));
                let ts_id = sc["result"]["id"].as_str().map(|i| id_of(i, &ts_names));
                if rs_id != ts_id || field(row, "waybill").as_deref() != sc["result"]["waybill"].as_str() {
                    failures.push(format!("{name}: the shipment answered differs: rs {rs_id:?} ts {ts_id:?}"));
                }
            }
            (Err(crate::rpc::Out::Fallback(why)), false) if sc["error"]["name"] == "Error" => {
                // A plain `Error` (a 500 in TS) hands back, so TS answers it itself.
                let said = s(&sc["error"]["message"]);
                if !why.contains(&said) {
                    failures.push(format!("{name}: handed back for another reason: {why} (TS: {said})"));
                }
            }
            (Err(crate::rpc::Out::Err(e)), false) => {
                if e.message != s(&sc["error"]["message"]) {
                    failures.push(format!("{name}: refusal differs: rs {} / ts {}", e.message, sc["error"]["message"]));
                }
                // `serialRefusal`: 400 with `{ code, serial }` (404 only for SERIAL_NOT_FOUND).
                if sc["error"]["name"] == "SerialError" {
                    let want = json!({ "code": sc["error"]["code"], "serial": sc["error"]["serial"] });
                    if e.data.as_ref() != Some(&want) || e.status != 400 {
                        failures.push(format!("{name}: refusal data differs: rs {} {:?} / ts {want}", e.status, e.data));
                    }
                }
            }
            (Err(crate::rpc::Out::Fallback(why)), _) => failures.push(format!("{name}: handed back: {why}")),
            (Err(_), _) => failures.push(format!("{name}: refused, TS: {}", sc["error"])),
            (Ok(_), false) => failures.push(format!("{name}: booked, TS refused: {}", sc["error"])),
        }
    }
    std::env::remove_var("API_RS_COURIER_FAKE");
    assert!(wrote >= 11, "only {wrote} bookings wrote rows");
    assert!(failures.is_empty(), "{} of {} scenarios differ:\n{}", failures.len(), scenarios.len(), failures.join("\n"));
}
