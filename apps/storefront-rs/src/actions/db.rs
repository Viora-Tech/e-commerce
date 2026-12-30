//! A store-scoped WRITE transaction, like `withStore` / `inStore` in @commerce/db: `begin`,
//! `set_config('app.store_id')` (and `app.catalog_id`, '' for none) as the `app` role so
//! row-level security applies, the work, then `commit` (or `rollback` on any error, so a
//! refused add leaves the cart exactly as it was, like a throw inside `inStore`).
use crate::AnyErr;
use deadpool_postgres::ClientWrapper;
use tokio_postgres::types::ToSql;
use tokio_postgres::Row;
use uuid::Uuid;

pub type Params<'a> = [&'a (dyn ToSql + Sync)];

const SET: &str = "select set_config('app.store_id', $1, true), set_config('app.catalog_id', $2, true)";

pub struct WTx<'a> {
    c: &'a ClientWrapper,
    pub store: Uuid,
}

impl<'a> WTx<'a> {
    pub async fn begin(c: &'a ClientWrapper, store: Uuid, catalog: Option<Uuid>) -> Result<WTx<'a>, AnyErr> {
        c.batch_execute("begin").await?;
        let tx = WTx { c, store };
        let cat = catalog.map(|c| c.to_string()).unwrap_or_default();
        if let Err(e) = tx.query(SET, &[&store.to_string(), &cat]).await {
            let _ = c.batch_execute("rollback").await;
            return Err(e);
        }
        Ok(tx)
    }

    /// A READ ONLY, REPEATABLE READ transaction (one snapshot for every read; any write errors),
    /// for the place-order plan (checkout/place_plan.rs). End it with `rollback`.
    pub async fn begin_snapshot(c: &'a ClientWrapper, store: Uuid, catalog: Option<Uuid>) -> Result<WTx<'a>, AnyErr> {
        c.batch_execute("begin isolation level repeatable read read only").await?;
        let tx = WTx { c, store };
        let cat = catalog.map(|c| c.to_string()).unwrap_or_default();
        if let Err(e) = tx.query(SET, &[&store.to_string(), &cat]).await {
            let _ = c.batch_execute("rollback").await;
            return Err(e);
        }
        Ok(tx)
    }

    /// The actions' read helpers over a page's own read-only transaction (`pages::data::db::Tx`,
    /// already begun with the store set): nothing begins or ends here, and any write errors.
    pub fn over(c: &'a ClientWrapper, store: Uuid) -> WTx<'a> {
        WTx { c, store }
    }

    pub async fn query(&self, sql: &str, p: &Params<'_>) -> Result<Vec<Row>, AnyErr> {
        let st = self.c.prepare_cached(sql).await?;
        Ok(self.c.query(&st, p).await?)
    }

    pub async fn execute(&self, sql: &str, p: &Params<'_>) -> Result<u64, AnyErr> {
        let st = self.c.prepare_cached(sql).await?;
        Ok(self.c.execute(&st, p).await?)
    }

    pub async fn commit(self) -> Result<(), AnyErr> {
        self.c.batch_execute("commit").await?;
        Ok(())
    }

    pub async fn rollback(self) {
        let _ = self.c.batch_execute("rollback").await;
    }
}

/// Runs `work` in one write transaction: commit when it answers Ok, rollback on Err (a refused
/// add throws, so nothing it wrote stays, like `inStore`).
macro_rules! write_tx {
    ($c:expr, $store:expr, $catalog:expr, |$tx:ident| $body:expr) => {{
        let $tx = $crate::actions::db::WTx::begin($c, $store, $catalog).await?;
        let out = { let $tx = &$tx; $body.await };
        match out {
            Ok(v) => {
                $tx.commit().await?;
                Ok(v)
            }
            Err(e) => {
                $tx.rollback().await;
                Err(e)
            }
        }
    }};
}

pub(crate) use write_tx;
