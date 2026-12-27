//! Postgres access like `@commerce/db`: the `app` role (row-level security on), every store-scoped
//! query inside a transaction that first runs `set_config('app.store_id', $1, true)` (`withStore`).
//! Same pattern as apps/storefront-rs (to be merged into a shared crate later).

use deadpool_postgres::{ClientWrapper, Manager, ManagerConfig, Pool, RecyclingMethod, Transaction};
use tokio_postgres::types::ToSql;
use tokio_postgres::{NoTls, Row};

type Params<'p> = &'p [&'p (dyn ToSql + Sync)];

/// Queries through the connection's statement cache (`prepare_cached`): SQL text is parsed once
/// per connection, not on every call (docs/rust-api-rules.md section 3). Same results as
/// `query` / `query_one` / `query_opt` / `execute` with the text.
#[allow(async_fn_in_trait)]
pub trait Cached {
    async fn q(&self, sql: &str, params: Params<'_>) -> Result<Vec<Row>, tokio_postgres::Error>;
    async fn q_one(&self, sql: &str, params: Params<'_>) -> Result<Row, tokio_postgres::Error>;
    async fn q_opt(&self, sql: &str, params: Params<'_>) -> Result<Option<Row>, tokio_postgres::Error>;
    async fn exec(&self, sql: &str, params: Params<'_>) -> Result<u64, tokio_postgres::Error>;
}

macro_rules! cached_impl {
    ($t:ty) => {
        impl Cached for $t {
            async fn q(&self, sql: &str, params: Params<'_>) -> Result<Vec<Row>, tokio_postgres::Error> {
                let st = self.prepare_cached(sql).await?;
                self.query(&st, params).await
            }
            async fn q_one(&self, sql: &str, params: Params<'_>) -> Result<Row, tokio_postgres::Error> {
                let st = self.prepare_cached(sql).await?;
                self.query_one(&st, params).await
            }
            async fn q_opt(&self, sql: &str, params: Params<'_>) -> Result<Option<Row>, tokio_postgres::Error> {
                let st = self.prepare_cached(sql).await?;
                self.query_opt(&st, params).await
            }
            async fn exec(&self, sql: &str, params: Params<'_>) -> Result<u64, tokio_postgres::Error> {
                let st = self.prepare_cached(sql).await?;
                self.execute(&st, params).await
            }
        }
    };
}
cached_impl!(Transaction<'_>);
cached_impl!(ClientWrapper);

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
    tx.exec("select set_config('app.store_id', $1, true)", &[&store_id]).await?;
    let out = f(&tx).await?;
    tx.commit().await?;
    Ok(out)
}

/// Store ids from a SECURITY DEFINER lookup such as `stores_with_retention_due($1)`.
// rust-api-ok: SECURITY DEFINER lookup across stores, runs before any store is chosen
pub async fn store_ids(pool: &Pool, sql: &str, params: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> anyhow::Result<Vec<String>> {
    let client = pool.get().await?;
    let rows = client.q(sql, params).await?;
    Ok(rows.iter().map(|r| r.get::<_, uuid::Uuid>(0).to_string()).collect())
}
