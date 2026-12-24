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

const SET: &str = "select set_config('app.store_id', $1, true), set_config('app.catalog_id', $2, true)";

pub struct Tx<'a> {
    c: &'a Client,
    /// Statements prepared in this transaction, by SQL. (deadpool's `prepare_cached` keeps them
    /// per connection; wiring into the server can swap this for that.)
    prepared: Mutex<HashMap<String, Statement>>,
    pub store: Uuid,
    pub catalog: Option<Uuid>,
}

impl<'a> Tx<'a> {
    /// Opens the transaction on `c` (a pooled connection derefs to a `Client`).
    pub async fn begin(c: &'a Client, store: Uuid, catalog: Option<Uuid>) -> Result<Tx<'a>, AnyErr> {
        c.batch_execute("begin read only").await?;
        let set = c.prepare(SET).await?;
        let cat = catalog.map(|c| c.to_string()).unwrap_or_default();
        if let Err(e) = c.query(&set, &[&store.to_string(), &cat]).await {
            let _ = c.batch_execute("rollback").await;
            return Err(e.into());
        }
        Ok(Tx { c, prepared: Mutex::new(HashMap::new()), store, catalog })
    }

    pub async fn query(&self, sql: &str, p: &Params<'_>) -> Result<Vec<Row>, AnyErr> {
        let known = self.prepared.lock().unwrap().get(sql).cloned();
        let st = match known {
            Some(st) => st,
            None => {
                let st = self.c.prepare(sql).await?;
                self.prepared.lock().unwrap().insert(sql.to_string(), st.clone());
                st
            }
        };
        Ok(self.c.query(&st, p).await?)
    }

    /// A query built at run time (filters vary): not kept as a prepared statement.
    pub async fn query_once(&self, sql: &str, p: &Params<'_>) -> Result<Vec<Row>, AnyErr> {
        let st = self.c.prepare(sql).await?;
        Ok(self.c.query(&st, p).await?)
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
