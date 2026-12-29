//! Message lists (unswept, 29 Dec). The previews and test sends that render a message
//! (`notifications.sendTest`, `orders.previewMessage`, `orders.previewRecovery`) moved to
//! `mail_sends.rs`, on the Rust renderer (`crate::mail`).
//!
//! Ported:
//! - `devEmails.list` (routers/dev-emails.ts): the template ids and names, "not found" in
//!   production. (`devEmails.render` is in `mail_actions.rs`, on the Rust renderer.)
//! - `notifications.emailSuppressions` (`emailSuppressionList`, kit_writes_content10): routed now
//!   that TS lists it as a read.
//!
//! Not routed (stays on TS): `marketing.emailTemplates.starters` (every starter is compiled with
//! MJML).
//!
//! Known difference: `devEmails.*` is a `protectedProcedure` in TS (no store needed); here it is
//! reached through the store scope, so a signed-in user with no store gets "Pick a store first".
use super::{In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("devEmails.list", Spec { required: None, any: &[], write: false }),
    ("notifications.emailSuppressions", read("settings.read")),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "devEmails.list" => dev_list(),
        // A read in TS's READ_PATHS: `record_change` writes nothing for it.
        "notifications.emailSuppressions" => super::kit_writes_content10::notifications_email_suppressions(ctx, i).await,
        _ => return None,
    })
}

/// `TEMPLATE_IDS` with `TEMPLATE_NAMES` (packages/notifications/src/templates/index.ts).
const TEMPLATES: &[(&str, &str)] = &[
    ("order_placed", "Order placed"),
    ("payment_received", "Payment received"),
    ("order_shipped", "Order shipped"),
    ("out_for_delivery", "Out for delivery"),
    ("delivered", "Delivered"),
    ("delivery_failed", "Delivery attempt failed"),
    ("order_cancelled", "Order cancelled"),
    ("refund_issued", "Refund issued"),
    ("order_edited", "Order edited"),
    ("payment_pending", "Payment not finished"),
    ("shipping_update", "Shipping update"),
    ("order_link", "Order link"),
    ("order_split", "Order ships in parts"),
    ("cod_pay_online", "Pay online instead of cash on delivery"),
    ("draft_invoice", "Draft invoice"),
    ("checkout_recovery", "Checkout recovery"),
    ("document_copy", "Document copy"),
    ("customer_message", "Email from the customer page"),
    ("login_code", "Sign-in code"),
    ("account_deletion_code", "Account deletion code"),
    ("login_link", "Sign-in link"),
    ("newsletter_confirm", "Newsletter: confirm signup"),
    ("gift_card_issued", "Gift card issued"),
    ("welcome_coupon", "Welcome coupon"),
    ("year_recap", "Year recap"),
    ("balance_request", "Balance due"),
    ("balance_reminder", "Balance reminder"),
    ("balance_received", "Balance received"),
    ("payment_reminder", "Payment reminder"),
    ("transfer_requested", "Order received, complete your transfer"),
    ("unpaid_cancel_notice", "Unpaid order will be cancelled (merchant)"),
    ("staff_new_order", "New order (team member alert)"),
    ("staff_daily_summary", "Daily summary (team member alert)"),
    ("staff_weekly_report", "Weekly report (team member alert)"),
    ("staff_monthly_report", "Monthly report (team member alert)"),
    ("staff_seo_weekly", "Weekly SEO email (store owner)"),
    ("staff_chat_waiting", "Chats waiting for a reply (team member alert)"),
    ("chat_reply", "Chat reply while away"),
    ("chat_transcript", "Chat transcript"),
    ("contact_message", "New form message (merchant)"),
    ("review_request", "Review request"),
    ("review_reminder", "Review reminder"),
    ("review_reply", "Reply to a review"),
    ("review_reward", "Photo review thanks"),
    ("points_expiring", "Points expiring soon"),
    ("question_answered", "Product question answered"),
    ("question_asked", "New product question (merchant)"),
    ("affiliate_update", "Affiliate update (to the affiliate)"),
    ("affiliate_application", "New affiliate application (merchant)"),
    ("unpaid_cancelled", "Unpaid order cancelled"),
    ("back_in_stock_confirm", "Back in stock: confirm alert"),
    ("back_in_stock_alert", "Back in stock: alert"),
    ("return_requested", "Return requested"),
    ("return_approved", "Return approved"),
    ("return_rejected", "Return declined"),
    ("return_received", "Return received"),
    ("return_refunded", "Return refunded"),
    ("return_exchanged", "Exchange or replacement on its way"),
    ("claim_message", "Message on a warranty claim"),
    ("cod_confirm", "Confirm your cash on delivery order"),
    ("staff_invite", "Staff invitation (platform)"),
    ("email_change_code", "Change email: code (platform)"),
    ("email_changed", "Change email: notice to old address (platform)"),
    ("plan_bill", "Plan or app bill (platform)"),
    ("bug_report_update", "Bug report fixed or live (platform)"),
    ("purchase_order", "Purchase order (to supplier)"),
];

fn templates() -> impl Iterator<Item = &'static (&'static str, &'static str)> {
    TEMPLATES.iter()
}

fn not_found() -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, "Not Found"))
}

fn production() -> bool {
    std::env::var("NODE_ENV").is_ok_and(|e| e == "production")
}

fn dev_list() -> R<V> {
    if production() {
        return Err(not_found());
    }
    Ok(V::A(templates().map(|(id, name)| V::obj().set("id", *id).set("name", *name).build()).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn template_list() {
        assert_eq!(templates().count(), 66);
        let ids: Vec<&str> = templates().map(|t| t.0).collect();
        let mut uniq = ids.clone();
        uniq.sort();
        uniq.dedup();
        assert_eq!(ids.len(), uniq.len());
        assert_eq!(ids[0], "order_placed");
        assert_eq!(ids[65], "purchase_order");
    }
}
