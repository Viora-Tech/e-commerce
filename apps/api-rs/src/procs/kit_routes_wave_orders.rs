//! Guards and dispatch for the orders/customers wave (26 Dec): kit_writes_wave_o1, _o2 and _o3.
//! Each guard copies the TS procedure's `can(...)`. Reads TS's activity log records as changes
//! (`orders.sessions`, `customerPrivacy.request` and the like) are answered as writes, as
//! `purchaseOrders.soldLines` is.
use super::{kit_writes_wave_o1 as o1, kit_writes_wave_o2 as o2, kit_writes_wave_o3 as o3, In, Spec, R};
use crate::rpc::V;
use crate::Ctx;

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}
const fn write(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: true }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("orders.sendOrderLink", write("orders.write")),
    ("orders.resendConfirmation", write("orders.write")),
    ("orders.resendConfirmationMany", write("orders.write")),
    ("orders.requestBalance", write("orders.write")),
    ("orders.sendPaymentReminder", write("orders.write")),
    ("orders.requestOnlinePayment", write("orders.write")),
    ("orders.notePaymentReminderChat", write("orders.write")),
    ("orders.whatsappChat", read("orders.read")),
    ("customers.whatsappChat", read("customers.read")),
    ("orders.sendInvoice", write("drafts.write")),
    ("orders.sendInvoices", write("drafts.write")),
    ("orders.sendPaymentLink", write("drafts.write")),
    ("orders.sessions", write("orders.read")),
    ("orders.sameBoxChoices", write("orders.read")),
    ("orders.replacementCandidates", write("orders.read")),
    ("orders.checkoutDropOff", write("orders.read")),
    ("analytics.checkoutDropOff", write("analytics.read")),
    ("customerPrivacy.request", write("customers.read")),
    ("orders.deleteOrder", write("orders.delete")),
    ("orders.deleteTestOrders", write("orders.cancel")),
    ("customers.signInAs", write("customers.sign_in_as")),
    ("claimMessages.send", write("orders.write")),
    ("claimMessages.markRead", write("orders.read")),
    ("preorders.campaigns.delete", write("products.write")),
    ("preorders.campaigns.variants", read("products.read")),
    ("returns.approve", write("orders.write")),
    ("customerPrivacy.emailSuppression", read("customers.read")),
    ("customerAccounts.removeApp", write("settings.manage")),
    ("orders.takeOver", write("orders.write")),
    ("customerAccounts.saveApp", write("settings.manage")),
    ("preorders.campaigns.create", write("products.write")),
    ("preorders.campaigns.update", write("products.write")),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "orders.sendOrderLink" => o1::orders_send_order_link(ctx, i).await,
        "orders.resendConfirmation" => o1::orders_resend_confirmation(ctx, i).await,
        "orders.resendConfirmationMany" => o1::orders_resend_confirmation_many(ctx, i).await,
        "orders.requestBalance" => o1::orders_request_balance(ctx, i).await,
        "orders.sendPaymentReminder" => o1::orders_send_payment_reminder(ctx, i).await,
        "orders.requestOnlinePayment" => o1::orders_request_online_payment(ctx, i).await,
        "orders.notePaymentReminderChat" => o1::orders_note_payment_reminder_chat(ctx, i).await,
        "orders.whatsappChat" => o1::orders_whatsapp_chat(ctx, i).await,
        "customers.whatsappChat" => o1::customers_whatsapp_chat(ctx, i).await,
        "orders.sendInvoice" => o1::orders_send_invoice(ctx, i).await,
        "orders.sendInvoices" => o1::orders_send_invoices(ctx, i).await,
        "orders.sendPaymentLink" => o1::orders_send_payment_link(ctx, i).await,
        "orders.sessions" => o1::orders_sessions(ctx, i).await,
        "orders.sameBoxChoices" => o1::orders_same_box_choices(ctx, i).await,
        "orders.replacementCandidates" => o1::orders_replacement_candidates(ctx, i).await,
        "orders.checkoutDropOff" => o1::orders_checkout_drop_off(ctx, i).await,
        "analytics.checkoutDropOff" => o1::analytics_checkout_drop_off(ctx, i).await,
        "customerPrivacy.request" => o1::customer_privacy_request(ctx, i).await,
        "orders.deleteOrder" => o2::orders_delete_order(ctx, i).await,
        "orders.deleteTestOrders" => o2::orders_delete_test_orders(ctx, i).await,
        "customers.signInAs" => o2::customers_sign_in_as(ctx, i).await,
        "claimMessages.send" => o2::claim_messages_send(ctx, i).await,
        "claimMessages.markRead" => o2::claim_messages_mark_read(ctx, i).await,
        "preorders.campaigns.delete" => o2::preorder_campaign_delete(ctx, i).await,
        "preorders.campaigns.variants" => o2::preorder_campaign_variants(ctx, i).await,
        "returns.approve" => o2::returns_approve(ctx, i).await,
        "customerPrivacy.emailSuppression" => o2::customer_privacy_email_suppression(ctx, i).await,
        "customerAccounts.removeApp" => o2::customer_accounts_remove_app(ctx, i).await,
        "orders.takeOver" => o3::orders_take_over(ctx, i).await,
        "customerAccounts.saveApp" => o3::customer_accounts_save_app(ctx, i).await,
        "preorders.campaigns.create" => o3::preorder_campaign_create(ctx, i).await,
        "preorders.campaigns.update" => o3::preorder_campaign_update(ctx, i).await,
        _ => return None,
    })
}
