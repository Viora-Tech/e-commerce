//! The `billing-sweep` sweep (apps/worker/src/billing.ts `createBillingSweep`, hourly): plan
//! renewals, due and paused plans (`runBillingSweep`), bought apps (`runAppRenewals`), last
//! month's per-order fees (`runUsageBilling`), fee reminders (`runUsageReminders`) and the fair
//! use notice (`runFairUseCheck`). Off (`{ skipped: 'no sales store' }`) without
//! `PLATFORM_SALES_STORE_ID`.
//!
//! Every part bills (orders on the platform sales store, pay links, emails), so each runs as a
//! **TS step** (`money:billing`, render/money.ts) in the same order as TS; Rust only decides
//! whether the sweep runs and builds the result. A part that throws fails the run, as in TS.

use serde_json::{json, Map, Value as Json};

pub async fn run(_ctx: &super::Ctx) -> anyhow::Result<Json> {
    if std::env::var("PLATFORM_SALES_STORE_ID").map_or(true, |v| v.is_empty()) {
        return Ok(json!({ "skipped": "no sales store" }));
    }
    let render = crate::render::Renderer::default();
    let mut out = Map::new();
    for part in ["plans", "apps", "fees", "reminders", "fairUse"] {
        let r = render.money(json!({ "op": "money:billing", "part": part })).await?;
        let r = r.get("result").cloned().unwrap_or(Json::Null);
        if r.as_object().is_some_and(|o| o.values().any(|v| v.as_i64().is_some_and(|n| n != 0))) {
            eprintln!("[billing] {part} swept {r}");
        }
        if part == "plans" {
            // `{ ...r, apps, fees, reminders, fairUse }`.
            out.extend(r.as_object().cloned().unwrap_or_default());
        } else {
            out.insert(part.into(), r);
        }
    }
    Ok(Json::Object(out))
}
