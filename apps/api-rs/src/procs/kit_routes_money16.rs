//! Guards and dispatch for money round 16 (kit_writes_money16): refund options, Cancel order,
//! and settling a received return with a refund or store credit. Each guard copies the TS
//! procedure's `can(...)`; `orders.cancel`'s extra grants (`cancelNeeds`) are checked inside.
use super::{kit_writes_money16 as m16, In, Spec, R};
use crate::rpc::V;
use crate::Ctx;

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}
const fn write(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("orders.refundOptions", read("orders.read")),
    ("orders.cancel", write("orders.cancel")),
    ("returns.refund", write("orders.refund")),
    ("returns.storeCredit", write("orders.refund")),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "orders.refundOptions" => m16::orders_refund_options(ctx, i).await,
        "orders.cancel" => m16::orders_cancel(ctx, i).await,
        "returns.refund" => m16::returns_refund(ctx, i).await,
        "returns.storeCredit" => m16::returns_store_credit(ctx, i).await,
        _ => return None,
    })
}
