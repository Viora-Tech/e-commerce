//! Guards and dispatch for wave "store settings and platform" (kit_writes_store.rs, unswept).
//! Each guard copies the TS procedure's `can(...)`; `write: true` for every path the action
//! catalogue calls a write or sensitive (approval ticks apply; the handler writes the activity
//! row unless TS keeps the path out of the log).
use super::{kit_writes_store as st, In, Spec, R};
use crate::rpc::V;
use crate::Ctx;

const fn write(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}
const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}
/// `storeProcedure` (any member), a change by name.
const ANY_MEMBER_WRITE: Spec = Spec { required: None, any: &[], write: true };
const ANY_MEMBER_READ: Spec = Spec { required: None, any: &[], write: false };

pub const ROUTES: &[(&str, Spec)] = &[
    ("dashboard.setTiles", ANY_MEMBER_WRITE),
    ("dashboard.setTodos", write("analytics.read")),
    ("bugReports.unreadCount", ANY_MEMBER_WRITE),
    ("bugReports.markSeen", ANY_MEMBER_WRITE),
    ("deliveryOptions.option", write("settings.read")),
    ("deliveryOptions.deleteOption", write("settings.manage")),
    ("deliveryOptions.deleteRule", write("settings.manage")),
    ("deliveryOptions.deleteRouteSetting", write("settings.manage")),
    ("deliveryOptions.addPreset", write("settings.manage")),
    ("deliveryOptions.collectionTwins", read("settings.read")),
    ("store.setCourierActive", write("settings.manage")),
    ("store.getTheme", read("online_store.read")),
    ("honoPreview.token", read("online_store.write")),
    ("store.serverConfig", ANY_MEMBER_READ),
    ("store.storageMigrationStatus", read("settings.read")),
    ("store.getStorage", read("settings.read")),
    ("store.updateStorage", write("settings.manage")),
    ("store.migrateStorage", write("settings.manage")),
    ("shipping.profiles.productEntries", read("settings.read")),
    ("shipping.profiles.collectionProducts", read("settings.read")),
    ("shipping.zones.couriers", read("settings.read")),
    ("billing.stopApp", write("billing.manage")),
    ("billing.keepPlan", write("billing.manage")),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "dashboard.setTiles" => st::dashboard_set_tiles(ctx, i).await,
        "dashboard.setTodos" => st::dashboard_set_todos(ctx, i).await,
        "bugReports.unreadCount" => st::bug_reports_unread(ctx, i).await,
        "bugReports.markSeen" => st::bug_reports_mark_seen(ctx, i).await,
        "deliveryOptions.option" => st::dopt_option(ctx, i).await,
        "deliveryOptions.deleteOption" => st::dopt_delete_option(ctx, i).await,
        "deliveryOptions.deleteRule" => st::dopt_delete_rule(ctx, i).await,
        "deliveryOptions.deleteRouteSetting" => st::dopt_delete_route_setting(ctx, i).await,
        "deliveryOptions.addPreset" => st::dopt_add_preset(ctx, i).await,
        "deliveryOptions.collectionTwins" => st::dopt_collection_twins(ctx, i).await,
        "store.setCourierActive" => st::set_courier_active(ctx, i).await,
        "store.getTheme" => st::get_theme(ctx, i).await,
        "honoPreview.token" => st::hono_preview_token(ctx, i).await,
        "store.serverConfig" => st::server_config(ctx, i).await,
        "store.storageMigrationStatus" => st::storage_migration_status(ctx, i).await,
        "store.getStorage" => st::get_storage(ctx, i).await,
        "store.updateStorage" => st::update_storage(ctx, i).await,
        "store.migrateStorage" => st::migrate_storage(ctx, i).await,
        "shipping.profiles.productEntries" => st::profile_product_entries(ctx, i).await,
        "shipping.profiles.collectionProducts" => st::profile_collection_products(ctx, i).await,
        "shipping.zones.couriers" => st::zone_couriers(ctx, i).await,
        "billing.stopApp" => st::billing_stop_app(ctx, i).await,
        "billing.keepPlan" => st::billing_keep_plan(ctx, i).await,
        _ => return None,
    })
}
