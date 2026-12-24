//! api-rs: the Koomerce admin API (the oRPC procedures behind the admin screens and the merchant
//! phone app) in Rust, Rust plan step 4. axum + tokio-postgres (deadpool), like storefront-rs.
//!
//! It answers `POST /api/rpc/<path>` in the oRPC RPC format, for the procedures it has ported,
//! with the same JSON as `packages/api` (checked by `tools/parity.ts`). Everything else, and any
//! call it cannot answer exactly like TS, gets `501 x-api-rs: fallback`, and the caller sends it
//! to the TS route instead. Off: nothing calls it unless `API_RS_URL` is set on the admin.
//!
//! Every store procedure runs in one transaction that first does
//! `set_config('app.store_id', $1, true), set_config('app.actor_name', $2, true)` as the `app`
//! role, exactly like `withStore` with the actor, so row-level security applies.
mod auth;
mod procs;
mod rpc;
mod scope;

use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Router,
};
use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use rpc::Out;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;
use tokio_postgres::NoTls;

pub struct AppState {
    pub pool: Pool,
    /// The admin's `AUTH_SECRET` (Better Auth cookie signatures).
    pub secret: String,
}

/// What a ported procedure sees: the store transaction, the guard's scope, the session and the
/// request headers (activity rows record the IP and browser).
pub struct Ctx<'a> {
    pub tx: &'a tokio_postgres::Transaction<'a>,
    pub scope: &'a scope::Scope,
    pub session: &'a auth::Session,
    pub headers: &'a HeaderMap,
}

async fn rpc_post(
    State(st): State<Arc<AppState>>,
    Path(rest): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match rpc::input_of(&body) {
        Ok(v) => v,
        Err(r) => return rpc::fallback(&r),
    };
    handle(st, rest, headers, input).await
}

/// oRPC sends GET for procedures marked `method: 'GET'`; the input is `?data=<json body>`.
async fn rpc_get(
    State(st): State<Arc<AppState>>,
    Path(rest): Path<String>,
    Query(q): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    let data = q.get("data").map(|s| s.as_bytes().to_vec()).unwrap_or_default();
    let input = match rpc::input_of(&data) {
        Ok(v) => v,
        Err(r) => return rpc::fallback(&r),
    };
    handle(st, rest, headers, input).await
}

async fn handle(
    st: Arc<AppState>,
    rest: String,
    headers: HeaderMap,
    input: serde_json::Value,
) -> Response {
    let started = Instant::now();
    let path = rest.trim_matches('/').replace('/', ".");
    let out = run(&st, &path, &headers, input).await;
    let tag = match &out {
        Out::Ok(_) => "ok".to_string(),
        Out::Err(e) => e.code.to_string(),
        Out::Fallback(r) => format!("fallback ({r})"),
    };
    println!("rpc {path} {tag} {:.1}ms", started.elapsed().as_secs_f64() * 1000.0);
    rpc::into_response(out)
}

async fn run(st: &AppState, path: &str, headers: &HeaderMap, input: serde_json::Value) -> Out {
    let Some(spec) = procs::spec(path) else {
        return Out::Fallback("not ported".into());
    };
    let mut client = match st.pool.get().await {
        Ok(c) => c,
        Err(e) => return Out::Fallback(format!("pool: {e}")),
    };
    let now = chrono::Utc::now();
    let session = match auth::session(&client, headers, &st.secret, now).await {
        Ok(s) => s,
        Err(o) => return o,
    };
    let member = match scope::membership(&client, &session).await {
        Ok(m) => m,
        Err(o) => return o,
    };
    let actor = {
        let n = session.name.trim();
        if n.is_empty() { session.email.clone() } else { n.to_string() }
    };
    let tx = match client.transaction().await {
        Ok(t) => t,
        Err(e) => return Out::Fallback(format!("db: {e}")),
    };
    let sid = member.store_id.to_string();
    if let Err(e) = tx
        .query(
            "select set_config('app.store_id', $1, true), set_config('app.actor_name', $2, true)",
            &[&sid, &actor],
        )
        .await
    {
        return Out::Fallback(format!("db: {e}"));
    }
    let scope = match scope::scope_for(&tx, member, spec.required).await {
        Ok(s) => s,
        Err(o) => return o,
    };
    // `waitsForApproval`: a change whose permission the role ticks is queued by TS.
    if spec.write {
        if let Some(p) = spec.required {
            if scope.must_ask(p) {
                return Out::Fallback("needs approval (TS queues it)".into());
            }
        }
    }
    let ctx = Ctx { tx: &tx, scope: &scope, session: &session, headers };
    let out = procs::call(&ctx, path, input).await;
    match out {
        Out::Ok(v) => match tx.commit().await {
            Ok(()) => Out::Ok(v),
            Err(e) => Out::Err(rpc::RpcError::new("INTERNAL_SERVER_ERROR", 500, format!("{e}"))),
        },
        other => other, // dropped transaction rolls back
    }
}

async fn healthz(State(st): State<Arc<AppState>>) -> impl IntoResponse {
    match st.pool.get().await {
        Ok(c) if c.query_one("select 1", &[]).await.is_ok() => (StatusCode::OK, "ok"),
        _ => (StatusCode::SERVICE_UNAVAILABLE, "db down"),
    }
}

/// The procedures api-rs answers, for the admin's proxy (`GET /api/rpc-ported`).
async fn ported() -> impl IntoResponse {
    let list: Vec<&str> = procs::PORTED.iter().map(|(p, _)| *p).collect();
    axum::Json(list)
}

#[tokio::main]
async fn main() {
    let url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://app:app@localhost:5432/commerce".into());
    let secret = std::env::var("AUTH_SECRET").unwrap_or_default();
    if secret.is_empty() {
        eprintln!("api-rs: AUTH_SECRET is not set; every cookie call answers UNAUTHORIZED");
    }
    let cfg: tokio_postgres::Config = url.parse().expect("DATABASE_URL");
    let mgr = Manager::from_config(cfg, NoTls, ManagerConfig { recycling_method: RecyclingMethod::Fast });
    let size = std::env::var("POOL").ok().and_then(|s| s.parse().ok()).unwrap_or(10);
    let pool = Pool::builder(mgr).max_size(size).build().expect("pool");
    let state = Arc::new(AppState { pool, secret });
    let app = Router::new()
        .route("/healthz", get(healthz))
        .route("/api/rpc-ported", get(ported))
        .route("/api/rpc/{*rest}", post(rpc_post).get(rpc_get))
        .with_state(state);
    let port: u16 = std::env::var("PORT").ok().and_then(|s| s.parse().ok()).unwrap_or(4640);
    let bind = std::env::var("BIND").unwrap_or_else(|_| "127.0.0.1".into());
    let listener = tokio::net::TcpListener::bind(format!("{bind}:{port}")).await.expect("bind");
    println!("api-rs listening on {bind}:{port}");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("serve");
}
