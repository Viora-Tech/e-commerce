//! The `order-push` sweep (apps/worker/src/order-push.ts `createOrderPusher`, every 5 minutes):
//! every store with Shiprocket or RapidShyp takes back courier orders for cancelled orders
//! (`cancelPushedOrders`) and books its new paid orders with its switched-on couriers
//! (`pushPendingOrders`); then stores with saved courier orders to take back
//! (`cancelSavedOrders`).
//!
//! Booking and cancelling are courier calls that write shipments and order state, so each
//! store's work runs as a **TS step** (`money:orderPush`, `money:savedOrders`, render/money.ts)
//! inside one store transaction like TS. Rust walks the stores and adds the counts. One store
//! failing is logged and skipped.

use super::Ctx;
use crate::db::store_ids;
use serde_json::{json, Value as Json};

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let render = crate::render::Renderer::default();
    let stores = store_ids(&ctx.pool, "select stores_with_order_push_couriers() as id", &[]).await?;
    let (mut pushed, mut failed) = (0i64, 0i64);
    for store in &stores {
        match render.money(json!({ "op": "money:orderPush", "storeId": store })).await {
            Ok(r) => {
                pushed += r.get("pushed").and_then(Json::as_i64).unwrap_or(0);
                failed += r.get("failed").and_then(Json::as_i64).unwrap_or(0);
            }
            Err(e) => eprintln!("[order-push] order push failed store={store}: {e:#}"),
        }
    }
    for store in store_ids(&ctx.pool, "select stores_with_saved_orders_to_cancel() as id", &[]).await? {
        if let Err(e) = render.money(json!({ "op": "money:savedOrders", "storeId": store })).await {
            eprintln!("[order-push] taking back saved courier orders failed store={store}: {e:#}");
        }
    }
    Ok(json!({ "stores": stores.len(), "pushed": pushed, "failed": failed }))
}
