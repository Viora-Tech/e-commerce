//! The `shipping-tracker` sweep (apps/worker/src/shipping.ts `createShippingTracker`): every
//! store with parcels in flight asks each connected courier for fresh scans and records them
//! (`applyTracking`: status, delivered/lost/RTO/NDR, order statuses, outbox events). A courier
//! this build does not track yet is skipped (couriers.rs `plugin_of`), so run this sweep in
//! Rust only for stores whose couriers are all ported.

mod apply;
pub(crate) mod couriers;
mod dates;
pub(crate) mod recompute;
mod settings;

use super::apps::parse_installed;
use super::Ctx;
use crate::db::{store_ids, with_store, Cached};
use apply::{apply_tracking, flag_untracked, shipment_of, untracked_created, Shipment, SHIPMENT_COLS};
use couriers::{create, plugin_of, Provider, Tracking};
use futures_util::FutureExt;
use serde_json::{json, Map, Value as Json};
use uuid::Uuid;

/// `parseShippingSettings` for the two fields the tracker reads: a value the TS schema would
/// refuse falls back to the defaults (no courier enabled). Only the shapes of `enabled`,
/// `inactive` and `providers` are checked here; the other fields have their own defaults.
pub(crate) fn parse_settings(raw: Option<&Json>) -> (Vec<String>, Map<String, Json>) {
    let none = (vec![], Map::new());
    let Some(raw) = raw else { return none };
    // Any part failing `ShippingSettingsSchema` (a bad policy, box or rule too) means defaults.
    if !settings::valid(raw) {
        return none;
    }
    let Some(o) = raw.as_object() else { return none };
    let enabled: Vec<String> = match o.get("enabled") {
        None => vec![],
        Some(Json::Array(a)) => {
            let ids: Vec<String> = a.iter().filter_map(|v| v.as_str().filter(|s| !s.is_empty()).map(String::from)).collect();
            if ids.len() != a.len() {
                return none;
            }
            ids
        }
        Some(_) => return none,
    };
    if let Some(i) = o.get("inactive") {
        let ok = i.as_array().is_some_and(|a| a.iter().all(|v| v.as_str().is_some_and(|s| !s.is_empty())));
        if !ok {
            return none;
        }
    }
    let providers = match o.get("providers") {
        None => Map::new(),
        Some(Json::Object(p)) => {
            let ok = p.values().all(|c| c.as_object().is_some_and(|c| c.values().all(Json::is_string)));
            if !ok {
                return none;
            }
            p.clone()
        }
        Some(_) => return none,
    };
    (enabled, providers)
}

/// `decryptProviderSettings`: every encrypted value opened; one that will not open fails the run.
pub(crate) fn decrypt_providers(providers: &Map<String, Json>, keyring: &[String]) -> anyhow::Result<Map<String, Json>> {
    let mut out = Map::new();
    for (id, cfg) in providers {
        let mut c = Map::new();
        for (k, v) in cfg.as_object().into_iter().flatten() {
            let s = v.as_str().unwrap_or("");
            let plain = if crate::secrets::is_encrypted(s) { crate::secrets::decrypt(s, keyring)? } else { s.to_string() };
            c.insert(k.clone(), json!(plain));
        }
        out.insert(id.clone(), Json::Object(c));
    }
    Ok(out)
}

struct StoreView {
    enabled: Vec<String>,
    providers: Map<String, Json>,
    open: Vec<Shipment>,
    installed: Vec<String>,
}

async fn record(ctx: &Ctx, store: &str, row: &Shipment, tracking: Tracking) -> anyhow::Result<()> {
    let sid: Uuid = store.parse()?;
    let id = row.id;
    let delivered = with_store(&ctx.pool, store, move |tx| async move { apply_tracking(tx, sid, id, tracking).await }.boxed()).await?;
    if delivered {
        eprintln!("[shipping-tracker] shipment delivered store={store} order={} waybill={}", row.order_id, row.waybill);
    }
    Ok(())
}

async fn no_record(ctx: &Ctx, store: &str, row: &Shipment, label: &str) -> anyhow::Result<()> {
    if !untracked_created(row, dates::js_now()) {
        return Ok(());
    }
    let sid: Uuid = store.parse()?;
    let (r, label) = (row.clone(), label.to_string());
    let wrote = with_store(&ctx.pool, store, move |tx| async move { flag_untracked(tx, sid, &r, &label).await }.boxed()).await?;
    if wrote {
        eprintln!("[shipping-tracker] courier has no record of a booked shipment store={store} shipment={}", row.id);
    }
    Ok(())
}

/// One courier's parcels for one store; returns how many were recorded.
async fn track_provider(ctx: &Ctx, store: &str, provider: &mut Provider, rows: &[Shipment]) -> usize {
    let mut updated = 0;
    if let Some(size) = provider.track_batch() {
        for batch in rows.chunks(size.max(1)) {
            let waybills: Vec<String> = batch.iter().map(|r| r.waybill.clone()).collect();
            let answers = match provider.track_many(&ctx.http, &waybills).await {
                Ok(a) => a,
                Err(e) => {
                    eprintln!("[shipping-tracker] tracking failed store={store} provider={} waybills={}: {e}", provider.id, batch.len());
                    continue;
                }
            };
            for row in batch {
                let tracking = answers.iter().find(|(w, _)| *w == row.waybill).and_then(|(_, t)| t.clone());
                let done = match tracking {
                    Some(t) => record(ctx, store, row, t).await.map(|_| true),
                    None => no_record(ctx, store, row, provider.label).await.map(|_| false),
                };
                match done {
                    Ok(true) => updated += 1,
                    Ok(false) => {}
                    Err(e) => eprintln!("[shipping-tracker] tracking failed store={store} provider={} waybill={}: {e:#}", provider.id, row.waybill),
                }
            }
        }
        return updated;
    }
    for row in rows {
        // `trackSingly`.
        let res = match provider.track(&ctx.http, &row.waybill).await {
            Ok(t) => record(ctx, store, row, t).await.map(|_| true),
            Err(e) if e.no_record => no_record(ctx, store, row, provider.label).await.map(|_| false),
            Err(e) => Err(anyhow::anyhow!("{e}")),
        };
        match res {
            Ok(true) => updated += 1,
            Ok(false) => {}
            Err(e) => eprintln!("[shipping-tracker] tracking failed store={store} provider={} waybill={}: {e:#}", row.provider, row.waybill),
        }
    }
    updated
}

pub async fn run(ctx: &Ctx) -> anyhow::Result<Json> {
    let stores = store_ids(&ctx.pool, "select stores_with_open_shipments() as id", &[]).await?;
    let keyring = crate::secrets::keyring_from_env();
    let mut updated = 0usize;
    // rust-api-ok: one transaction per store, as the TS sweep (each store is its own RLS scope)
    for store in &stores {
        let sid: Uuid = store.parse()?;
        let view = with_store(&ctx.pool, store, move |tx| {
            async move {
                // rust-api-ok: one store transaction per store (its own RLS scope), as the TS sweep
                let s = tx.q_opt("select shipping, apps from store where id = $1", &[&sid]).await?;
                let shipping: Option<Json> = s.as_ref().and_then(|r| r.get(0));
                let apps: Option<Json> = s.as_ref().and_then(|r| r.get(1));
                let (enabled, providers) = parse_settings(shipping.as_ref());
                let open = tx
                    .q(
                        &format!( // rust-api-ok: fixed column list (a const), no values
                            "select {SHIPMENT_COLS} from shipment where status in ('created', 'picked_up', 'in_transit', 'out_for_delivery') \
                             or (status = 'lost' and lost_at >= now() - make_interval(days => 30))"
                        ),
                        &[],
                    )
                    .await?
                    .iter()
                    .map(shipment_of)
                    .collect();
                Ok(StoreView { enabled, providers, open, installed: parse_installed(apps.as_ref()) })
            }
            .boxed()
        })
        .await?;
        let decrypted = decrypt_providers(&view.providers, &keyring)?;
        let empty = Map::new();
        let mut connected: Vec<Provider> = Vec::new();
        for id in &view.enabled {
            // The registry holds core plus the installed apps' couriers.
            let Some((plugin, _, ported)) = plugin_of(id) else { continue };
            if plugin != "core" && !view.installed.iter().any(|p| p == plugin) {
                continue;
            }
            if id == "india-post" {
                continue; // tracks by hand
            }
            let cfg = decrypted.get(id).and_then(Json::as_object).unwrap_or(&empty);
            if !ported {
                if view.open.iter().any(|r| &r.provider == id) {
                    eprintln!("[shipping-tracker] courier {id} is not ported to worker-rs; its parcels are left for the TS worker (store={store})");
                }
                continue;
            }
            if let Some(p) = create(id, cfg) {
                connected.push(p);
            }
        }
        for provider in &mut connected {
            let rows: Vec<Shipment> = view.open.iter().filter(|r| r.provider == provider.id).cloned().collect();
            if rows.is_empty() {
                continue;
            }
            updated += track_provider(ctx, store, provider, &rows).await;
        }
    }
    Ok(json!({ "stores": stores.len(), "updated": updated }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_shapes() {
        let (e, p) = parse_settings(Some(&json!({ "enabled": ["delhivery"], "providers": { "delhivery": { "apiToken": "x" } } })));
        assert_eq!(e, vec!["delhivery"]);
        assert!(p.contains_key("delhivery"));
        let (e, _) = parse_settings(Some(&json!({ "enabled": ["delhivery", ""] })));
        assert!(e.is_empty());
        let (e, _) = parse_settings(Some(&json!({ "enabled": ["a"], "providers": { "a": { "k": 1 } } })));
        assert!(e.is_empty());
    }
}
