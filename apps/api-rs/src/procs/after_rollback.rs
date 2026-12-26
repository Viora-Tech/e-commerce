//! Writes that must outlive a failed call: TS `context.afterRollback` (packages/api
//! procedures/store.ts). A handler that fails on purpose (a courier refused the booking) can leave
//! a note that is written once the call's own transaction has rolled back, in a fresh transaction
//! of its own under the same store (`withStore(db, storeId, write)`: `app.store_id` set, no actor
//! name, so row-level security still applies).
//!
//! Like `bull_writer::after_commit`, the list is task-local: main.rs `run` wraps every store call
//! in [`scope`] and, only when the call answered an error (or its commit failed), hands what was
//! left to [`run`]. A call that answers or falls back to TS drops the list (TS then writes its own
//! note when it runs the call). Each registered piece of work is its own transaction; a failure is
//! logged and the next one still runs, as TS reports and goes on.
//!
//! The work is data (SQL text with bound values), not a closure: nothing from the failed call's
//! transaction can be borrowed after it is gone.
use std::cell::RefCell;
use uuid::Uuid;

/// A bound value for an after-rollback statement.
#[derive(Clone, Debug)]
pub enum Arg {
    Uuid(Uuid),
    Text(String),
}

/// One statement: SQL with `$1..` placeholders and its values.
#[derive(Clone, Debug)]
pub struct Stmt {
    pub sql: String,
    pub args: Vec<Arg>,
}

/// Statements run together in one transaction (one TS `afterRollback(fn)`).
pub type Work = Vec<Stmt>;

tokio::task_local! {
    static AFTER_ROLLBACK: RefCell<Vec<Work>>;
}

/// Holds `work` until the call is over; it runs only if the call fails (see the module notes).
/// Outside a call (no scope) it is dropped: there is no store transaction to outlive.
pub(super) fn after_rollback(work: Work) {
    let mut w = Some(work);
    if AFTER_ROLLBACK.try_with(|a| a.borrow_mut().extend(w.take())).is_err() {
        eprintln!("[after-rollback] registered outside a call; dropped");
    }
}

/// Runs one call with room for after-rollback work; returns its answer and the work it left.
pub async fn scope<F: std::future::Future>(f: F) -> (F::Output, Vec<Work>) {
    AFTER_ROLLBACK
        .scope(RefCell::new(Vec::new()), async {
            let out = f.await;
            (out, AFTER_ROLLBACK.with(|a| a.take()))
        })
        .await
}

/// Runs the work a failed call left, each piece in a fresh pooled transaction under the store.
pub async fn run(pool: &deadpool_postgres::Pool, store_id: &str, work: Vec<Work>) {
    for w in work {
        if let Err(e) = run_one(pool, store_id, &w).await {
            eprintln!("[after-rollback] store {store_id}: {e}");
        }
    }
}

async fn run_one(pool: &deadpool_postgres::Pool, store_id: &str, work: &Work) -> Result<(), String> {
    let mut client = pool.get().await.map_err(|e| format!("pool: {e}"))?;
    let tx = client.transaction().await.map_err(|e| format!("db: {e}"))?;
    tx.query("select set_config('app.store_id', $1, true)", &[&store_id]).await.map_err(|e| format!("db: {e}"))?;
    for s in work {
        let params: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = s
            .args
            .iter()
            .map(|a| match a {
                Arg::Uuid(u) => u as &(dyn tokio_postgres::types::ToSql + Sync),
                Arg::Text(t) => t as &(dyn tokio_postgres::types::ToSql + Sync),
            })
            .collect();
        tx.execute(s.sql.as_str(), &params).await.map_err(|e| format!("db: {e}"))?;
    }
    tx.commit().await.map_err(|e| format!("db: {e}"))
}
