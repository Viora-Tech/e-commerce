//! Message previews and test sends (unswept, 29 Dec): the parts of these procedures that need no
//! rendered message. The store emails are React Email in packages/notifications; api-rs has only
//! the sample-data preview fill-in (`email_preview.rs`, `notifications.preview`), not a renderer
//! for real order, cart or saved-design data, so every call that would render hands back.
//!
//! Ported:
//! - `devEmails.list` (routers/dev-emails.ts): the template ids and names, "not found" in
//!   production. `devEmails.render`: production and unknown templates answer "not found"; a known
//!   template hands back (`renderEmail` with the sample data).
//! - `notifications.emailSuppressions` (`emailSuppressionList`, kit_writes_content10): routed now
//!   that TS lists it as a read.
//! - `notifications.sendTest`: the input and "Your account has no email address."; the rest (the
//!   test-send rate limit, render, send) hands back before the limit counts a hit.
//! - `orders.previewMessage`: "Order not found" for an order that is not there (`buildTemplateData`
//!   is null); an order that is there hands back (render).
//! - `orders.previewRecovery`: "Checkout not found" for a missing cart or one with no lines
//!   (`buildCartTemplateData` is null); otherwise hands back (render).
//!
//! Not routed (stay on TS): `notifications.previewDesign` (its rate limit counts before a render
//! of a saved design), `marketing.campaigns.testSend` (MJML compile and send),
//! `marketing.emailTemplates.starters` (every starter is compiled with MJML), `orders.sendRecovery`
//! (renders and sends inline through the store's channels).
//!
//! Known difference: `devEmails.*` is a `protectedProcedure` in TS (no store needed); here it is
//! reached through the store scope, so a signed-in user with no store gets "Pick a store first".
use super::{query_opt_c, In, Spec, R};
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::Value;
use std::sync::OnceLock;

const fn read(p: &'static str) -> Spec {
    Spec { required: Some(p), any: &[], write: false }
}

pub const ROUTES: &[(&str, Spec)] = &[
    ("devEmails.list", Spec { required: None, any: &[], write: false }),
    ("devEmails.render", Spec { required: None, any: &[], write: false }),
    ("notifications.emailSuppressions", read("settings.read")),
    ("notifications.sendTest", Spec { required: Some("settings.manage"), any: &[], write: true }),
    ("orders.previewMessage", read("orders.read")),
    ("orders.previewRecovery", read("orders.read")),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "devEmails.list" => dev_list(),
        "devEmails.render" => dev_render(&i),
        // A read in TS's READ_PATHS: `record_change` writes nothing for it.
        "notifications.emailSuppressions" => super::kit_writes_content10::notifications_email_suppressions(ctx, i).await,
        "notifications.sendTest" => send_test(ctx, &i),
        "orders.previewMessage" => preview_message(ctx, &i).await,
        "orders.previewRecovery" => preview_recovery(ctx, &i).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn bad(why: &str) -> Out {
    Out::Fallback(format!("input: {why} (TS gives the Zod error)"))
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

fn dev_render(i: &In) -> R<V> {
    if production() {
        return Err(not_found());
    }
    let template = match i.raw().as_object().map(|o| o.get("template")) {
        Some(Some(Value::String(s))) if s.encode_utf16().count() <= 100 => s.clone(),
        _ => return Err(bad("template")),
    };
    if !templates().any(|t| t.0 == template) {
        return Err(not_found());
    }
    Err(back("renders the React email with sample data (no Rust renderer)"))
}

/// `MESSAGE_CATALOGUE.map((m) => m.id)` (consts/message_catalogue.json).
fn message_ids() -> &'static [String] {
    static IDS: OnceLock<Vec<String>> = OnceLock::new();
    IDS.get_or_init(|| {
        let all: Vec<Value> = serde_json::from_str(include_str!("consts/message_catalogue.json")).unwrap_or_default();
        all.iter().filter_map(|m| m["id"].as_str().map(str::to_string)).collect()
    })
}

fn send_test(ctx: &Ctx<'_>, i: &In) -> R<V> {
    match i.raw().as_object().map(|o| o.get("id")) {
        Some(Some(Value::String(s))) if message_ids().iter().any(|m| m == s) => {}
        _ => return Err(bad("id")),
    }
    if ctx.session.email.is_empty() {
        return Err(Out::Err(RpcError::new("BAD_REQUEST", 400, "Your account has no email address.")));
    }
    Err(back("rate limit, render and send stay on TS"))
}

/// `customMessage`: an optional object of optional trimmed `subject` (200) and `message` (2000).
fn custom_ok(o: &serde_json::Map<String, Value>) -> bool {
    match o.get("custom") {
        None => true,
        Some(Value::Object(c)) => [("subject", 200usize), ("message", 2000)].iter().all(|(k, max)| match c.get(*k) {
            None => true,
            Some(Value::String(s)) => super::input::js_trim(s).encode_utf16().count() <= *max,
            _ => false,
        }),
        _ => false,
    }
}

const ORDER_PREVIEW_TEMPLATES: [&str; 6] = ["draft_invoice", "balance_request", "payment_reminder", "order_link", "cod_pay_online", "order_placed"];

fn uuid_of(o: &serde_json::Map<String, Value>, k: &str) -> R<String> {
    o.get(k).and_then(super::input::uuid_item).ok_or_else(|| bad(k))
}

async fn preview_message(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let o = i.raw().as_object().ok_or_else(|| bad("not an object"))?;
    let order = uuid_of(o, "orderId")?;
    if !o.get("template").and_then(Value::as_str).is_some_and(|t| ORDER_PREVIEW_TEMPLATES.contains(&t)) {
        return Err(bad("template"));
    }
    if !custom_ok(o) {
        return Err(bad("custom"));
    }
    if query_opt_c(ctx, r#"select 1 from "order" where "order"."id" = $1::text::uuid"#, &[&order]).await?.is_none() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Order not found")));
    }
    Err(back("renders the order message (no Rust renderer)"))
}

async fn preview_recovery(ctx: &Ctx<'_>, i: &In) -> R<V> {
    let o = i.raw().as_object().ok_or_else(|| bad("not an object"))?;
    let cart = uuid_of(o, "cartId")?;
    if !custom_ok(o) {
        return Err(bad("custom"));
    }
    let found = query_opt_c(ctx, r#"select 1 from "cart" where "cart"."id" = $1::text::uuid and exists (select 1 from "cart_line" where "cart_line"."cart_id" = "cart"."id")"#, &[&cart]).await?;
    if found.is_none() {
        return Err(Out::Err(RpcError::new("NOT_FOUND", 404, "Checkout not found")));
    }
    Err(back("renders the recovery message (no Rust renderer)"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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

    #[test]
    fn render_input() {
        if production() {
            return;
        }
        assert!(matches!(dev_render(&In::new(json!({ "template": "nope" }))), Err(Out::Err(_))));
        assert!(matches!(dev_render(&In::new(json!({ "template": "order_placed" }))), Err(Out::Fallback(_))));
        assert!(matches!(dev_render(&In::new(json!({}))), Err(Out::Fallback(_))));
    }

    #[test]
    fn custom_message() {
        let o = |v: Value| v.as_object().cloned().unwrap();
        assert!(custom_ok(&o(json!({}))));
        assert!(custom_ok(&o(json!({ "custom": { "subject": "  Hi  " } }))));
        assert!(!custom_ok(&o(json!({ "custom": null }))));
        assert!(!custom_ok(&o(json!({ "custom": { "message": 3 } }))));
        assert!(!custom_ok(&o(json!({ "custom": { "subject": "x".repeat(201) } }))));
        assert!(message_ids().iter().any(|m| m == "order_placed"));
    }
}
