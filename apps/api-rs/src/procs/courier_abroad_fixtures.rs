//! Proof that a parcel going abroad is declared at exactly what TS declares, on a scratch
//! database (courier_abroad.rs).
//!
//! `tools/courier_abroad_db/gen_customs.ts` ran core `issuedInvoice` + `customsValues` for each
//! scenario on a throwaway copy of the local database, inside a transaction it rolled back: the
//! setup SQL (order #59's money, lines, parcels, payments and issued invoices changed), then the
//! two calls. Here the same setup runs on the same database and the Rust copies must give the
//! same invoice number and the same paise for every booked line (none for the same lines).
use super::courier_book_fixtures::s;
use serde_json::{json, Value};
use std::collections::HashMap;

const CUSTOMS: &str = include_str!("../../tools/courier_abroad_db/customs.json");

#[test]
fn customs_fixtures_are_there() {
    let file: Value = serde_json::from_str(CUSTOMS).unwrap();
    let scenarios = file["scenarios"].as_array().unwrap();
    assert!(scenarios.len() >= 50, "customs.json lost scenarios");
    // Not a file of empty answers: most scenarios declare something, a few declare nothing.
    let declared = scenarios.iter().filter(|c| c["values"].as_array().is_some_and(|v| !v.is_empty())).count();
    assert!(declared >= 40 && declared < scenarios.len());
}

/// The scratch pool, store and member every scratch test here uses (never `commerce`).
pub(super) struct Scratch {
    pub client: deadpool_postgres::Object,
    pub scope: crate::scope::Scope,
    pub session: crate::auth::Session,
    pub headers: axum::http::HeaderMap,
    pub keys: crate::crypto::Keyring,
}

pub(super) async fn scratch(store: uuid::Uuid) -> Option<Scratch> {
    let url = std::env::var("API_RS_BOOK_TEST_DB").ok()?;
    let cfg: tokio_postgres::Config = url.parse().unwrap();
    assert!(cfg.get_dbname().is_some_and(|d| d != "commerce"), "a scratch copy only, never the commerce database");
    let mgr = deadpool_postgres::Manager::from_config(cfg, tokio_postgres::NoTls, deadpool_postgres::ManagerConfig { recycling_method: deadpool_postgres::RecyclingMethod::Fast });
    let pool = deadpool_postgres::Pool::builder(mgr).max_size(2).build().unwrap();
    let client = pool.get().await.unwrap();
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
    Some(Scratch { client, scope, session, headers: axum::http::HeaderMap::new(), keys: crate::crypto::Keyring::default() })
}

/// Every scenario of `customs.json` on the scratch database it was made on.
///
///   API_RS_BOOK_TEST_DB=postgres://app:app@localhost:5432/commerce_abroad \
///     cargo test --bin api-rs customs_on_a_scratch_database -- --ignored
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore]
async fn customs_on_a_scratch_database() {
    use super::courier_abroad::{customs_values, issued_invoice};
    let file: Value = serde_json::from_str(CUSTOMS).unwrap();
    let store: uuid::Uuid = s(&file["store"]).parse().unwrap();
    let order: uuid::Uuid = s(&file["order"]).parse().unwrap();
    let Some(mut sc) = scratch(store).await else { return };
    let mut failures: Vec<String> = Vec::new();
    let scenarios = file["scenarios"].as_array().unwrap();
    for c in scenarios {
        let name = s(&c["name"]);
        let tx = sc.client.transaction().await.unwrap();
        tx.query("select set_config('app.store_id', $1, true)", &[&store.to_string()]).await.unwrap();
        for st in c["setup"].as_array().unwrap() {
            tx.batch_execute(st.as_str().unwrap()).await.unwrap_or_else(|e| panic!("{name}: setup {st}: {e:?}"));
        }
        let ctx = crate::Ctx { tx: &tx, scope: &sc.scope, session: &sc.session, headers: &sc.headers, keys: &sc.keys, redis: None };
        let parcel: Option<uuid::Uuid> = c["parcel"].as_str().map(|p| p.parse().unwrap());
        let booked: Vec<(uuid::Uuid, i32)> = c["booked"].as_array().unwrap().iter().map(|b| (s(&b["id"]).parse().unwrap(), b["quantity"].as_i64().unwrap() as i32)).collect();
        let got = async {
            let inv = issued_invoice(&ctx, order, parcel).await?;
            let values = customs_values(&ctx, order, parcel, inv.as_ref(), &booked).await?;
            Ok::<_, crate::rpc::Out>((inv.map(|i| i.number), values))
        }
        .await;
        drop(ctx);
        tx.rollback().await.unwrap();
        if !c["error"].is_null() {
            failures.push(format!("{name}: TS threw {}", c["error"]));
            continue;
        }
        let want: HashMap<uuid::Uuid, f64> = c["values"].as_array().unwrap().iter().map(|e| (s(&e[0]).parse().unwrap(), e[1].as_f64().unwrap())).collect();
        match got {
            Ok((number, values)) => {
                if number.as_deref() != c["invoice"].as_str() {
                    failures.push(format!("{name}: invoice rs {number:?} ts {}", c["invoice"]));
                }
                if values != want {
                    failures.push(format!("{name}: values\n  rs {}\n  ts {}", json!(values.iter().map(|(k, v)| (k.to_string(), *v)).collect::<HashMap<_, _>>()), c["values"]));
                }
            }
            Err(crate::rpc::Out::Fallback(why)) => failures.push(format!("{name}: handed back: {why}")),
            Err(_) => failures.push(format!("{name}: refused")),
        }
    }
    assert!(failures.is_empty(), "{} of {} scenarios differ:\n{}", failures.len(), scenarios.len(), failures.join("\n"));
}
