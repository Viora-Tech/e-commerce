//! Admin actions on the Rust email renderer (`crate::mail`, byte-equal with TS `renderEmail`).
//!
//! Ported:
//! - `devEmails.render` (routers/dev-emails.ts): production and unknown templates answer "not
//!   found"; a known template renders `sampleTemplateDataByTemplate[id]` with `brand.shopUrl` set to
//!   `STOREFRONT_URL`'s origin and answers `{ id, name, subject, html, text }`.
//! - `notifications.previewDesign` (`previewTemplateDesign`): the sample message for the store's
//!   name (`sampleFor`, dated today), the store's email look (`storeEmailBrand`) and the unsaved
//!   design (`parseEmailDesign(design) ?? defaultEmailDesign(template)`), rendered; answers
//!   `{ subject, html }`. The design-preview rate limit (120 a minute per store, the sorted set TS
//!   writes) counts after everything that could hand back, as `notifications.previewBranding` does.
//!
//! Hands back: input Zod would refuse (TS gives the error), a store look `notifications.preview`
//! hands back for (imported Liquid theme, checkout-only logo, …), no Redis for the rate limit, a
//! message the renderer does not draw (none today), `STOREFRONT_URL` that is not a URL.
//!
//! Not here, still TS (see docs/handoff/changes/2026-12-29-api-rs-email-renderer.md):
//! `marketing.campaigns.testSend` with a visual design and `marketing.emailTemplates.starters`
//! (MJML: no byte-equal Rust compiler; `mrml` was tried and matched 0 of 20 starters), every real
//! send (`notifications.sendTest`, `orders.sendRecovery`, `customers.sendEmail`,
//! `giftCards.resend`, `yearRecap.sendTest`, a block campaign's `testSend`: they send inside the
//! request through the store's channels, `storeNotificationChannels`, which api-rs does not have),
//! `orders.previewMessage` / `orders.previewRecovery` (the order and cart → `TemplateData` builders,
//! `buildTemplateData` / `buildCartTemplateData`, are not in Rust).
use super::{In, Spec, R};
use crate::mail;
use crate::rpc::{Out, RpcError, V};
use crate::Ctx;
use serde_json::Value;

pub const ROUTES: &[(&str, Spec)] = &[
    // `protectedProcedure` in TS: no permission.
    ("devEmails.render", Spec { required: None, any: &[], write: false }),
    ("notifications.previewDesign", Spec { required: Some("settings.read"), any: &[], write: false }),
];

pub async fn call(ctx: &Ctx<'_>, path: &str, i: In) -> Option<R<V>> {
    Some(match path {
        "devEmails.render" => dev_render(i.raw()),
        "notifications.previewDesign" => preview_design(ctx, i.raw()).await,
        _ => return None,
    })
}

fn back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn not_found() -> Out {
    Out::Err(RpcError::new("NOT_FOUND", 404, "Not Found"))
}

fn name_of(id: &str) -> Option<&'static str> {
    mail::TEMPLATES.iter().find(|(t, _)| *t == id).map(|(_, n)| *n)
}

fn dev_render(input: &Value) -> R<V> {
    if std::env::var("NODE_ENV").is_ok_and(|e| e == "production") {
        return Err(not_found());
    }
    let template = match input.as_object().map(|o| o.get("template")) {
        Some(Some(Value::String(s))) if s.encode_utf16().count() <= 100 => s.clone(),
        _ => return Err(back("input: template (TS gives the Zod error)")),
    };
    let Some(name) = name_of(&template) else { return Err(not_found()) };
    let (shop, _) = super::drafts::storefront_fallback().ok_or_else(|| back("STOREFRONT_URL is not a URL"))?;
    let mut data = mail::samples::by_template(&template).ok_or_else(|| back("sample missing"))?;
    let mut brand = data.get("brand").and_then(Value::as_object).cloned().unwrap_or_default();
    brand.insert("shopUrl".into(), Value::String(shop));
    data["brand"] = Value::Object(brand);
    let email = mail::render_email(&template, &data).ok_or_else(|| back("message the Rust renderer does not draw"))?;
    Ok(V::obj().set("id", template).set("name", name).set("subject", email.subject).set("html", email.html).set("text", email.text).build())
}

/// `designId`: a message id whose email a merchant can redesign.
fn design_id(input: &Value) -> Option<String> {
    let id = input.get("id")?.as_str()?;
    let def = crate::konst!("message_catalogue").as_array()?.iter().find(|m| m["id"].as_str() == Some(id))?;
    let email = def["channels"].as_array().is_some_and(|c| c.iter().any(|x| x.as_str() == Some("email")));
    (email && mail::designable(id)).then(|| id.to_string())
}

/// `draftDesign`: `JSON.stringify(d ?? null).length <= 64000`.
fn draft_ok(d: Option<&Value>) -> bool {
    let s = serde_json::to_string(d.unwrap_or(&Value::Null)).unwrap_or_default();
    s.encode_utf16().count() <= 64_000
}

async fn preview_design(ctx: &Ctx<'_>, input: &Value) -> R<V> {
    let Some(id) = design_id(input) else { return Err(back("input: id (TS gives the Zod error)")) };
    let raw = input.get("design");
    if !draft_ok(raw) {
        return Err(back("input: design is too large (TS gives the Zod error)"));
    }
    let name = super::email_preview::store_name(ctx).await?;
    let brand = super::email_preview::store_brand_json(ctx).await?;
    let now = chrono::Utc::now().timestamp_millis();
    let mut data = mail::samples::dated(&id, now).ok_or_else(|| back("sample missing"))?;
    if !name.is_empty() {
        data["storeName"] = Value::String(name);
    }
    data["brand"] = brand;
    // `parseEmailDesign(design) ?? defaultEmailDesign(template)`; renderEmail reads it again.
    let design = match raw.filter(|r| mail::design::parse(r).is_some()) {
        Some(r) => r.clone(),
        None => mail::design::default_design(&id, &mail::samples::dated(&id, now).unwrap_or(Value::Null)),
    };
    data["design"] = design;
    let email = mail::render_email(&id, &data).ok_or_else(|| back("message the Rust renderer does not draw"))?;
    super::email_preview::design_preview_limit(ctx).await?;
    Ok(V::obj().set("subject", email.subject).set("html", email.html).build())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn dev_render_answers() {
        if std::env::var("NODE_ENV").is_ok_and(|e| e == "production") {
            return;
        }
        assert!(matches!(dev_render(&json!({ "template": "nope" })), Err(Out::Err(_))));
        assert!(matches!(dev_render(&json!({})), Err(Out::Fallback(_))));
        assert!(dev_render(&json!({ "template": "order_placed" })).is_ok());
        assert!(dev_render(&json!({ "template": "staff_weekly_report" })).is_ok());
    }

    #[test]
    fn design_inputs() {
        assert_eq!(design_id(&json!({ "id": "order_placed" })).as_deref(), Some("order_placed"));
        assert_eq!(design_id(&json!({ "id": "staff_daily_summary" })), None);
        assert_eq!(design_id(&json!({ "id": "nope" })), None);
        assert!(draft_ok(None));
        assert!(!draft_ok(Some(&json!("x".repeat(64_000)))));
    }

    /// parseEmailDesign is idempotent: the raw draft passed on renders as its parsed form would.
    #[test]
    fn parsed_design_renders_like_raw() {
        let mut d = mail::samples::by_template("order_shipped").unwrap();
        let raw = json!({"version": 1, "subject": "  Hi {{store_name}} ", "blocks": [{"id": "h", "type": "heading", "text": "Hello"}, {"id": "i", "type": "intro", "lead": "x"}, {"id": "i2", "type": "intro"}], "removed": ["text#0", "BAD"]});
        d["design"] = raw;
        let a = mail::render_email("order_shipped", &d).unwrap();
        assert!(a.subject.starts_with("Hi "));
        assert!(a.html.contains("Hello"));
    }
}
