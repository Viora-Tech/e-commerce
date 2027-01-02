//! Guards and dispatch for money rounds 16 and 17: refund options, Cancel order, settling a
//! received return with a refund or store credit (kit_writes_money16); the draft market, taking
//! over a checkout draft, holding a draft's items, packing by hand, exchange and re-ship
//! refusals (kit_writes_money17); the draft code check and convertDraft's refusals
//! (kit_writes_money18). Each guard copies the TS
//! procedure's `can(...)`; `orders.cancel`'s extra grants (`cancelNeeds`) are checked inside.
use super::{kit_writes_money16 as m16, kit_writes_money17 as m17, kit_writes_money18 as m18, kit_writes_money19 as m19, In, Spec, R};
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
    // Not in TS's read list: each call writes an activity row, so it is answered as a write.
    ("orders.draftMarket", write("drafts.read")),
    ("orders.takeOverCheckoutDraft", write("drafts.write")),
    ("orders.reserveDraft", write("drafts.write")),
    ("orders.fulfil", write("orders.fulfil")),
    ("returns.exchange", write("orders.write")),
    ("returns.reship", write("orders.fulfil")),
    // Round 18.
    ("orders.checkDraftDiscount", read("drafts.write")),
    ("orders.convertDraft", write("drafts.write")),
    // Round 19. TS logs orders.replacement as a change (not in the read list).
    ("orders.replacement", write("orders.read")),
    ("orders.editPreview", Spec { required: Some("orders.write"), any: &[], write: true }),
    ("orders.edit", write("orders.write")),
    ("orders.quoteDraftShipping", read("drafts.write")),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "orders.refundOptions" => m16::orders_refund_options(ctx, i).await,
        "orders.cancel" => m16::orders_cancel(ctx, i).await,
        "returns.refund" => m16::returns_refund(ctx, i).await,
        "returns.storeCredit" => m16::returns_store_credit(ctx, i).await,
        "orders.draftMarket" => m17::orders_draft_market(ctx, i).await,
        "orders.takeOverCheckoutDraft" => m17::orders_take_over_checkout_draft(ctx, i).await,
        "orders.reserveDraft" => m17::orders_reserve_draft(ctx, i).await,
        "orders.fulfil" => m17::orders_fulfil(ctx, i).await,
        "returns.exchange" => m17::returns_exchange(ctx, i).await,
        "returns.reship" => m17::returns_reship(ctx, i).await,
        "orders.checkDraftDiscount" => m18::orders_check_draft_discount(ctx, i).await,
        "orders.convertDraft" => m18::orders_convert_draft(ctx, i).await,
        "orders.replacement" => m19::orders_replacement(ctx, i).await,
        "orders.editPreview" => m19::orders_edit_preview(ctx, i).await,
        "orders.edit" => m19::orders_edit(ctx, i).await,
        "orders.quoteDraftShipping" => m19::orders_quote_draft_shipping(ctx, i).await,
        _ => return None,
    })
}
