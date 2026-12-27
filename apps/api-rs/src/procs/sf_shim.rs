//! What the copied storefront-rs engines (sf_discounts.rs) need from storefront-rs: its
//! transaction handle (`WTx`, here over api-rs's own store transaction) and the quantity-break
//! A/B arm (`deal_arm_b` with `fnv1a32` / `mix32`, copied from storefront-rs actions/deals.rs).
use crate::Ctx;
use serde_json::Value;
use tokio_postgres::types::ToSql;
use tokio_postgres::Row;

pub type AnyErr = Box<dyn std::error::Error + Send + Sync>;

/// storefront-rs `WTx` over the request's transaction (already store-scoped by api-rs).
pub struct WTx<'a> {
    t: &'a deadpool_postgres::Transaction<'a>,
}

impl<'a> WTx<'a> {
    pub fn of(ctx: &Ctx<'a>) -> WTx<'a> {
        WTx { t: ctx.tx }
    }

    pub async fn query(&self, sql: &str, p: &[&(dyn ToSql + Sync)]) -> Result<Vec<Row>, AnyErr> {
        let st = self.t.prepare_cached(sql).await?;
        Ok(self.t.query(&st, p).await?)
    }
}

/// FNV-1a, 32 bit, over UTF-16 code units (`fnv1a32`).
fn fnv1a32(text: &str) -> u32 {
    let mut h: u32 = 0x811c9dc5;
    for c in text.encode_utf16() {
        h ^= c as u32;
        h = h.wrapping_mul(0x01000193);
    }
    h
}

/// MurmurHash3's finaliser (`mix32`).
fn mix32(mut x: u32) -> u32 {
    x ^= x >> 16;
    x = x.wrapping_mul(0x85ebca6b);
    x ^= x >> 13;
    x = x.wrapping_mul(0xc2b2ae35);
    x ^= x >> 16;
    x
}

/// `abBucket`: a visitor's place in [0, 1) for one test.
fn ab_bucket(rollout: &str, visitor: &str, salt: &str) -> f64 {
    mix32(fnv1a32(&format!("{salt}|{rollout}|{visitor}"))) as f64 / 4294967296.0
}

/// `dealArm`: true for version B. 100% traffic, 50/50.
pub fn deal_arm_b(test: Option<&Value>, visitor: Option<&str>) -> bool {
    let Some(test) = test else { return false };
    if test.get("status").and_then(Value::as_str) != Some("running") {
        return false;
    }
    let Some(visitor) = visitor.filter(|v| !v.is_empty()) else { return false };
    let id = test.get("id").and_then(Value::as_str).unwrap_or("");
    if ab_bucket(id, visitor, "traffic") >= 1.0 {
        return false;
    }
    ab_bucket(id, visitor, "arm") < 0.5
}
