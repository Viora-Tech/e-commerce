//! Kit batch B's guards and dispatch (second helper: orders, products, customers, inventory,
//! shipments, analytics, serials and returns shared-service reads). Chained after kit_routes.
use super::{kit_batch_b as b, In, Spec, R};
use crate::rpc::V;
use crate::Ctx;

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}

pub const ROUTES: &[(&str, Spec)] = &[
    // Stock › Serial numbers
    ("serials.list", read("inventory.read")),
    ("serials.exportRows", read("inventory.read")),
    ("serials.get", read("inventory.read")),
    ("serials.getNumberPlan", read("inventory.read")),
    ("serials.getForReturn", read("orders.read")),
    ("serials.checkClaim", read("orders.read")),
    // Draft editor: a read behind drafts.write (no approval queue: hands back when the role asks)
    ("orders.estimateDraftGst", read("drafts.write")),
    // Wave 2: the rest of the plain reads in these areas
    ("serials.find", read("inventory.read")),
    ("serials.getReceivingNumbers", read("inventory.read")),
    ("serials.getForOrder", read("orders.read")),
    ("serials.checkPackScan", read("orders.read")),
    ("orders.sessions", read("orders.read")),
    ("orders.sameBoxChoices", read("orders.read")),
    ("orders.replacementCandidates", read("orders.read")),
    ("orders.checkoutDropOff", read("orders.read")),
    ("analytics.checkoutDropOff", read("analytics.read")),
    ("shipments.courierOverview", read("orders.read")),
    ("shipments.courierPickupPlaces", read("orders.read")),
    ("shipments.weightDisputes", read("orders.read")),
    ("shipments.productRecharges", read("orders.read")),
    ("shipments.listUnpicked", read("orders.read")),
    ("returns.list", read("orders.read")),
    ("products.generateHandle", read("products.read")),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "serials.list" => b::serials_list(ctx, i).await,
        "serials.exportRows" => b::serials_export(ctx, i).await,
        "serials.get" => b::serials_get(ctx, i).await,
        "serials.getNumberPlan" => b::serials_number_plan(ctx, i).await,
        "serials.getForReturn" => b::serials_for_return(ctx, i).await,
        "serials.checkClaim" => b::serials_check_claim(ctx, i).await,
        "orders.estimateDraftGst" => b::estimate_draft_gst(ctx, i).await,
        "serials.find" => b::serials_find(ctx, i).await,
        "serials.getReceivingNumbers" => b::serials_receiving_numbers(ctx, i).await,
        "serials.getForOrder" => b::serials_for_order(ctx, i).await,
        "serials.checkPackScan" => b::serials_check_pack_scan(ctx, i).await,
        "orders.sessions" => b::order_sessions(ctx, i).await,
        "orders.sameBoxChoices" => b::same_box_choices(ctx, i).await,
        "orders.replacementCandidates" => b::replacement_candidates(ctx, i).await,
        "orders.checkoutDropOff" => b::order_checkout_drop_off(ctx, i).await,
        "analytics.checkoutDropOff" => b::analytics_checkout_drop_off(ctx, i).await,
        "shipments.courierOverview" => b::courier_overview(ctx, i).await,
        "shipments.courierPickupPlaces" => b::courier_pickup_places(ctx, i).await,
        "shipments.weightDisputes" => b::weight_disputes(ctx, i).await,
        "shipments.productRecharges" => b::product_recharges(ctx, i).await,
        "shipments.listUnpicked" => b::list_unpicked(ctx, i).await,
        "returns.list" => b::returns_list(ctx, i).await,
        "products.generateHandle" => b::generate_handle(ctx, i).await,
        _ => return None,
    })
}
