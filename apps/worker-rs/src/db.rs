//! Postgres access like `@commerce/db`: the `app` role (row-level security on), every store-scoped
//! query inside a transaction that first runs `set_config('app.store_id', $1, true)` (`withStore`).
//! Same pattern as apps/storefront-rs (to be merged into a shared crate later).

use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod, Transaction};
use tokio_postgres::NoTls;

pub fn pool(url: &str, size: usize) -> anyhow::Result<Pool> {
    let cfg: tokio_postgres::Config = url.parse()?;
    let mgr = Manager::from_config(cfg, NoTls, ManagerConfig { recycling_method: RecyclingMethod::Fast });
    Ok(Pool::builder(mgr).max_size(size).build()?)
}

/// Runs `f` in one transaction scoped to `store_id` (`withStore`), committing when it returns Ok.
pub async fn with_store<T, F>(pool: &Pool, store_id: &str, f: F) -> anyhow::Result<T>
where
    F: for<'a> FnOnce(&'a Transaction<'a>) -> futures_util::future::BoxFuture<'a, anyhow::Result<T>>,
{
    let mut client = pool.get().await?;
    let tx = client.transaction().await?;
    tx.execute("select set_config('app.store_id', $1, true)", &[&store_id]).await?;
    let out = f(&tx).await?;
    tx.commit().await?;
    Ok(out)
}

/// Store ids from a SECURITY DEFINER lookup such as `stores_with_retention_due($1)`.
pub async fn store_ids(pool: &Pool, sql: &str, params: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> anyhow::Result<Vec<String>> {
    let client = pool.get().await?;
    let rows = client.query(sql, params).await?;
    Ok(rows.iter().map(|r| r.get::<_, uuid::Uuid>(0).to_string()).collect())
}
