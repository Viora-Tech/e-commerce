//! One store-scoped, read-only transaction for building a page's data, like `withStore` /
//! `inStore`: `begin`, `set_config('app.store_id')` and `app.catalog_id` (the market's catalog
//! of chosen products, '' for none), the reads, then `rollback` (nothing here writes).
use super::AnyErr;
use deadpool_postgres::ClientWrapper;
use tokio_postgres::types::ToSql;
use tokio_postgres::Row;
use uuid::Uuid;

pub type Params<'a> = [&'a (dyn ToSql + Sync)];

const SET: &str = "select set_config('app.store_id', $1, true), set_config('app.catalog_id', $2, true)";

pub struct Tx<'a> {
    /// A pooled connection (`&*pool.get().await?`): its `prepare_cached` keeps each fixed
    /// query's prepared statement for the connection's life, across transactions.
    c: &'a ClientWrapper,
    pub store: Uuid,
    pub catalog: Option<Uuid>,
}

impl<'a> Tx<'a> {
    /// The connection the transaction runs on (for `actions::db::WTx::over`).
    pub fn client(&self) -> &'a ClientWrapper {
        self.c
    }

    /// Opens the transaction on `c`.
    pub async fn begin(c: &'a ClientWrapper, store: Uuid, catalog: Option<Uuid>) -> Result<Tx<'a>, AnyErr> {
        c.batch_execute("begin read only").await?;
        let tx = Tx { c, store, catalog };
        let cat = catalog.map(|c| c.to_string()).unwrap_or_default();
        if let Err(e) = tx.query(SET, &[&store.to_string(), &cat]).await {
            let _ = c.batch_execute("rollback").await;
            return Err(e);
        }
        Ok(tx)
    }

    /// Points the transaction at a market's catalog once it is known (`app.catalog_id`).
    pub async fn set_catalog(&mut self, catalog: Option<Uuid>) -> Result<(), AnyErr> {
        let cat = catalog.map(|c| c.to_string()).unwrap_or_default();
        self.c.query("select set_config('app.catalog_id', $1, true)", &[&cat]).await?;
        self.catalog = catalog;
        Ok(())
    }

    pub async fn query(&self, sql: &str, p: &Params<'_>) -> Result<Vec<Row>, AnyErr> {
        let st = self.c.prepare_cached(sql).await?;
        let t = trace().then(std::time::Instant::now);
        let rows = self.c.query(&st, p).await?;
        if let Some(t) = t {
            eprintln!("[sql {:>6.1} ms] {}", t.elapsed().as_secs_f64() * 1000.0, sql.chars().take(90).collect::<String>());
        }
        Ok(rows)
    }

    /// A query built at run time (filters vary): not kept as a prepared statement.
    pub async fn query_once(&self, sql: &str, p: &Params<'_>) -> Result<Vec<Row>, AnyErr> {
        let t = trace().then(std::time::Instant::now);
        let st = self.c.prepare(sql).await?;
        let rows = self.c.query(&st, p).await?;
        if let Some(t) = t {
            eprintln!("[sql {:>6.1} ms] {}", t.elapsed().as_secs_f64() * 1000.0, sql.chars().take(90).collect::<String>());
        }
        Ok(rows)
    }

    pub async fn end(self) {
        let _ = self.c.batch_execute("rollback").await;
    }
}

/// `soldInRequestCatalog(<col>)`: true without a catalog, else the catalog names the product or
/// one of its collections holds it.
pub fn sold_in_catalog(col: &str) -> String {
    format!(
        "(nullif(current_setting('app.catalog_id', true), '') is null or {col} in ( \
         select cp.product_id from catalog_product cp where cp.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid \
         union select col.product_id from catalog_collection cc join collection_product col on col.collection_id = cc.collection_id \
         where cc.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid))"
    )
}

/// `PAGE_DATA_TRACE=1` prints each query's time (for finding slow reads).
fn trace() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| std::env::var_os("PAGE_DATA_TRACE").is_some())
}
