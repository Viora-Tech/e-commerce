//! Guards and dispatch for wave "store settings and platform", round 2 (kit_writes_store2.rs,
//! unswept). Each guard copies the TS procedure's `can(...)`; `write: true` where the action
//! catalogue's `approvalKind` is a write (a role's approval tick holds the call back in TS).
//! Note: of the courier tests only `store.testDelhiveryConnection` is in TS's READ_PATHS, so the
//! other courier tests are writes there (see the plan's bug list).
use super::{kit_writes_store2 as s2, In, Spec, R};
use crate::rpc::V;
use crate::Ctx;

const fn write(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}
const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("dashboard.dismissCard", write("analytics.read")),
    ("shipments.courierOverview", write("orders.read")),
    ("shipments.courierPickupPlaces", write("orders.read")),
    ("shipments.weightDisputes", write("orders.read")),
    ("shipments.productRecharges", write("orders.read")),
    ("shipments.listNdrQueue", read("orders.read")),
    ("shipments.listPickupOptions", read("orders.read")),
    ("store.courierStates", write("settings.read")),
    ("store.verifyShipping", write("settings.read")),
    ("store.testDelhiveryConnection", read("settings.manage")),
    ("store.testShiprocketConnection", write("settings.manage")),
    ("store.testXpressbeesConnection", write("settings.manage")),
    ("store.testEkartConnection", write("settings.manage")),
    ("store.testShadowfaxConnection", write("settings.manage")),
    ("store.testDhlExpressConnection", write("settings.manage")),
    ("store.testFedexConnection", write("settings.manage")),
    ("store.testShipglobalConnection", write("settings.manage")),
    // storeProcedureDetached: any member, never held for approval; the activity row is kept.
    ("bugReports.create", Spec { required: None, any: &[], write: false }),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    if let Some((_, id)) = s2::TESTED_COURIERS.iter().find(|(p, _)| *p == path) {
        return Some(s2::test_courier_connection(ctx, i, id).await);
    }
    Some(match path {
        "dashboard.dismissCard" => s2::dashboard_dismiss_card(ctx, i).await,
        "shipments.courierOverview" => s2::courier_overview(ctx, i).await,
        "shipments.courierPickupPlaces" => s2::courier_pickup_places(ctx, i).await,
        "shipments.weightDisputes" => s2::weight_disputes(ctx, i).await,
        "shipments.productRecharges" => s2::product_recharges(ctx, i).await,
        "shipments.listNdrQueue" => s2::list_ndr_queue(ctx, i).await,
        "shipments.listPickupOptions" => s2::list_pickup_options(ctx, i).await,
        "store.courierStates" => s2::courier_states(ctx, i).await,
        "store.verifyShipping" => s2::verify_shipping(ctx, i).await,
        "bugReports.create" => s2::bug_report_create(ctx, i).await,
        _ => return None,
    })
}
