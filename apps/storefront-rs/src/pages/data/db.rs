//! One store-scoped, read-only transaction for building a page's data, like `withStore` /
//! `inStore`: `begin`, `set_config('app.store_id')` and `app.catalog_id` (the market's catalog
//! of chosen products, '' for none), the reads, then `rollback` (nothing here writes).
use super::AnyErr;
use tokio_postgres::types::ToSql;
use std::collections::HashMap;
use std::sync::Mutex;
use tokio_postgres::{Client, Row, Statement};
use uuid::Uuid;

pub type Params<'a> = [&'a (dyn ToSql + Sync)];

/// Prepared statements by SQL, kept per connection across transactions (one per pooled
/// connection; deadpool's `prepare_cached` does the same for the server's own queries).
pub type StatementCache = Mutex<HashMap<String, Statement>>;

const SET: &str = "select set_config('app.store_id', $1, true), set_config('app.catalog_id', $2, true)";

pub struct Tx<'a> {
    c: &'a Client,
    /// Statements prepared on this connection: the caller's cache, or one for this transaction.
    shared: Option<&'a StatementCache>,
    local: StatementCache,
    pub store: Uuid,
    pub catalog: Option<Uuid>,
}

impl<'a> Tx<'a> {
    /// Opens the transaction on `c` (a pooled connection derefs to a `Client`).
    pub async fn begin(c: &'a Client, store: Uuid, catalog: Option<Uuid>) -> Result<Tx<'a>, AnyErr> {
        Self::begin_cached(c, None, store, catalog).await
    }

    /// `begin`, reusing `cache`'s prepared statements (it must belong to `c`'s connection).
    pub async fn begin_cached(
        c: &'a Client,
        cache: Option<&'a StatementCache>,
        store: Uuid,
        catalog: Option<Uuid>,
    ) -> Result<Tx<'a>, AnyErr> {
        c.batch_execute("begin read only").await?;
        let tx = Tx { c, shared: cache, local: Mutex::new(HashMap::new()), store, catalog };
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
        let cache = self.shared.unwrap_or(&self.local);
        let known = cache.lock().unwrap().get(sql).cloned();
        let st = match known {
            Some(st) => st,
            None => {
                let st = self.c.prepare(sql).await?;
                cache.lock().unwrap().insert(sql.to_string(), st.clone());
                st
            }
        };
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
