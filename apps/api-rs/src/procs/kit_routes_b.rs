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
        _ => return None,
    })
}
