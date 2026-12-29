//! The store email renderer in Rust: the same subject, plain text and HTML bytes as TS
//! `renderEmail(template, data)` (packages/notifications/src/templates/index.ts, React Email
//! rendered by `@react-email/render` 2.1.0 on React 19).
//!
//! - `html.rs`: the element tree, React's HTML writer and the `@react-email/components` parts;
//! - `view.rs`: the look (shell, header, help box, footer, items, every block);
//! - `copy.rs`: every word (`templateContent`, footer reasons); `compose.rs`: the composers;
//! - `design.rs`: a merchant's saved design (Settings → Notifications → Edit design);
//! - `report.rs`: the team reports' own layout (`PerformanceReportEmail`).
//!
//! `TemplateData` comes in as JSON. Proof: `tools/gen_mail_cases.ts` renders every template over
//! fixture data with the TS code into `src/mail/cases/*.json`; the `mail` tests compare byte for
//! byte. `render_email` answers None for what it cannot draw the same (callers hand back to TS).
#![allow(dead_code)]

pub mod channels;
pub mod compose;
pub mod copy;
pub mod design;
pub mod html;
pub mod js;
pub mod marketing;
pub mod report;
pub mod samples;
pub mod view;
pub mod whatsapp;

use compose::{compose, Action};
use copy::copy;
use js::{j, split_lines_nonempty, squash_ws, trim, J};
use serde_json::{json, Value};

pub struct EmailBody {
    pub subject: String,
    pub text: String,
    pub html: String,
}

/// `TEMPLATE_IDS` with `TEMPLATE_NAMES`.
pub const TEMPLATES: &[(&str, &str)] = &[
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

pub const PLATFORM_TEMPLATE_IDS: &[&str] = &["staff_invite", "email_change_code", "email_changed", "plan_bill", "bug_report_update"];

/// `INTERNAL`: team alerts and platform mail.
pub fn internal(id: &str) -> bool {
    matches!(
        id,
        "staff_new_order" | "staff_daily_summary" | "staff_weekly_report" | "staff_monthly_report" | "staff_seo_weekly" | "staff_chat_waiting" | "contact_message" | "question_asked" | "affiliate_application" | "unpaid_cancel_notice" | "purchase_order"
    ) || PLATFORM_TEMPLATE_IDS.contains(&id)
}

/// `REPORTS`.
pub fn is_report(id: &str) -> bool {
    matches!(id, "staff_daily_summary" | "staff_weekly_report" | "staff_monthly_report")
}

/// `designableTemplate`.
pub fn designable(id: &str) -> bool {
    !is_report(id) && !PLATFORM_TEMPLATE_IDS.contains(&id)
}

pub fn known(id: &str) -> bool {
    TEMPLATES.iter().any(|(t, _)| *t == id)
}

fn act(label: impl Into<String>, url: J) -> Option<Action> {
    Some(Action { label: label.into(), url: url.t() })
}

/// `primaryActionFor(template, d)`.
pub fn primary_action(id: &str, d: J) -> Option<Action> {
    let order = d.k("orderUrl");
    let action = d.k("actionUrl");
    let track = d.k("trackingUrl");
    let view = || if order.truthy() { act("View your order", order) } else { None };
    let track_or_view = || if track.truthy() { act("Track your order", track) } else { view() };
    let on_action = |l: &str| if action.truthy() { act(l, action) } else { None };
    match id {
        "order_placed" | "payment_received" | "delivered" | "order_cancelled" | "refund_issued" => view(),
        "order_shipped" | "out_for_delivery" | "delivery_failed" | "shipping_update" => track_or_view(),
        "payment_pending" => order.truthy().then(|| Action { label: "Retry payment".into(), url: order.t() }),
        "cod_pay_online" => order.truthy().then(|| Action { label: "Pay online".into(), url: order.t() }),
        "draft_invoice" => on_action("Pay securely"),
        "checkout_recovery" => on_action("Finish checkout"),
        "cod_confirm" => on_action("Confirm or cancel my order"),
        "login_link" => on_action(&format!("Sign in to {}", d.k("storeName").t())),
        "welcome_coupon" => on_action("Start shopping"),
        "year_recap" => d.k("recap").some().then(|| Action { label: format!("See my {} recap", d.k("recap").k("year").t()), url: d.k("recap").k("url").t() }),
        "newsletter_confirm" => on_action("Confirm my email"),
        "staff_invite" => on_action("Accept invitation"),
        "plan_bill" => on_action("Pay now"),
        "bug_report_update" => on_action("See my reports"),
        "staff_new_order" => on_action("Open the order"),
        "staff_daily_summary" => on_action("Open your admin"),
        "staff_seo_weekly" => on_action("See search opportunities"),
        "document_copy" => {
            let l = d.k("links").i(0);
            l.truthy().then(|| Action { label: l.k("label").t(), url: l.k("url").t() })
        }
        "balance_request" | "balance_reminder" => on_action("Pay the balance"),
        "payment_reminder" | "transfer_requested" => order.truthy().then(|| Action { label: "View payment details".into(), url: order.t() }),
        "back_in_stock_confirm" => {
            let u = d.k("backInStock").k("confirmUrl");
            u.truthy().then(|| Action { label: "Confirm alert".into(), url: u.t() })
        }
        "review_request" | "review_reminder" => {
            let f = d.k("review").k("items").i(0);
            f.truthy().then(|| Action { label: "Write a review".into(), url: f.k("url").t() })
        }
        "affiliate_update" => {
            let u = d.k("affiliate").k("portalUrl");
            u.truthy().then(|| Action { label: "Open your dashboard".into(), url: u.t() })
        }
        "claim_message" => on_action("Open your claim"),
        "review_reply" => {
            let u = d.k("review").k("productUrl");
            u.truthy().then(|| Action { label: "See the reply".into(), url: u.t() })
        }
        "review_reward" => on_action("Shop with your code"),
        "points_expiring" => on_action("Use your points"),
        "question_answered" => {
            let u = d.k("review").k("productUrl");
            u.truthy().then(|| Action { label: "See it on the product page".into(), url: u.t() })
        }
        "question_asked" => on_action("Answer the question"),
        "back_in_stock_alert" => {
            let u = d.k("backInStock").k("productUrl");
            u.truthy().then(|| Action { label: "Shop now".into(), url: u.t() })
        }
        _ => view(),
    }
}

/// `eyebrowFor` (used when a message has no composer).
fn eyebrow_for(id: &str, d: J) -> String {
    if d.k("draftNumber").truthy() {
        return format!("Order #D{}", d.k("draftNumber").t());
    }
    if d.k("orderNumber").truthy() {
        format!("Order #{}", d.k("orderNumber").t())
    } else {
        let _ = id;
        d.k("storeName").t()
    }
}

/// Drops runs of blank lines (`squash`).
pub fn squash(lines: &[String]) -> String {
    let mut out: Vec<&str> = Vec::with_capacity(lines.len());
    for (i, l) in lines.iter().enumerate() {
        if l.is_empty() && i > 0 && lines[i - 1].is_empty() {
            continue;
        }
        out.push(l);
    }
    out.join("\n")
}

fn line_text(l: J) -> String {
    let note = l.k("note");
    format!("{} x{}, {}{}", l.k("title").t(), l.k("quantity").t(), l.k("priceLabel").t(), if note.truthy() { format!(" ({})", squash_ws(&note.t())) } else { String::new() })
}

fn parcels_text(d: J) -> Vec<String> {
    let parcels = d.k("parcels").arr();
    if parcels.len() < 2 {
        return vec![];
    }
    let mut out = vec![String::new(), format!("Ships in {} parcels:", parcels.len())];
    for (i, p) in parcels.iter().enumerate() {
        let p = j(p);
        let when = if p.k("onHold").truthy() {
            " (Pre-order: ships when it arrives)".to_string()
        } else if p.k("dateRange").truthy() {
            format!(" (Arrives {})", p.k("dateRange").t())
        } else {
            String::new()
        };
        out.push(format!("Parcel {} from {}{when}", i + 1, p.k("from").t()));
        for it in p.k("items").arr() {
            out.push(format!("- {} × {}", j(it).k("quantity").t(), j(it).k("title").t()));
        }
    }
    out
}

/// `renderEmail(template, d)`. None: a layout Rust does not draw the same yet (the caller hands
/// back to TS before any write).
pub fn render_email(id: &str, dv: &Value) -> Option<EmailBody> {
    let d = j(dv);
    if !known(id) {
        return None;
    }
    if d.k("report").some() && is_report(id) {
        return report::render(id, dv);
    }
    let c = copy(id, d)?;
    let sc = d.k("storeCredit");
    let change = sc.k("change");
    let credit_line = if change.truthy() {
        Some(if change.k("kind").is("used") {
            format!("Store credit used {} · balance {}", change.k("amountLabel").t(), change.k("balanceLabel").t())
        } else {
            format!("{} added to your store credit · balance {}", change.k("amountLabel").t(), change.k("balanceLabel").t())
        })
    } else {
        None
    };
    let credit_rows: Vec<(String, String)> = if sc.k("appliedLabel").truthy() && sc.k("toPayLabel").truthy() {
        vec![("Store credit".into(), sc.k("appliedLabel").t()), ("To pay".into(), sc.k("toPayLabel").t())]
    } else {
        vec![]
    };
    let has_items = d.k("lines").len() > 0;
    let gc = d.k("giftCard");
    let note = {
        let n = trim(&d.k("custom").k("message").t_or("")).to_string();
        (!n.is_empty()).then_some(n)
    };

    let design = design::design_for(id, dv);
    let ov = design.as_ref().map(|ds| design::intro_override(&ds.blocks, d)).unwrap_or_default();

    let mut lines: Vec<String> = vec![ov.0.clone().unwrap_or_else(|| c.heading.clone()), String::new(), ov.1.clone().unwrap_or_else(|| c.intro.clone())];
    if let Some(cl) = &credit_line {
        lines.push(String::new());
        lines.push(cl.clone());
    }
    if let Some(n) = &note {
        lines.push(String::new());
        lines.push(n.clone());
    }
    if let Some(ds) = &design {
        lines.extend(design::design_text_lines(&ds.blocks, d));
    }
    lines.push(String::new());
    if gc.some() {
        lines.push(format!("Gift card code: {}", gc.k("code").t()));
        lines.push(format!("Balance: {}", gc.k("balanceLabel").t()));
        lines.push(if gc.k("message").truthy() { format!("Message: {}", gc.k("message").t()) } else { String::new() });
    } else if has_items {
        lines.push("Items:".into());
        for l in d.k("lines").arr() {
            lines.push(format!("- {}", line_text(j(l))));
        }
        if d.k("shipping").truthy() {
            lines.push(format!("{}: {}", d.k("shipping").k("label").t(), d.k("shipping").k("amount").t()));
        }
        lines.push(format!("Total: {}", d.k("totalLabel").t()));
        for (l, a) in &credit_rows {
            lines.push(format!("{l}: {a}"));
        }
    }
    lines.extend(parcels_text(d));
    lines.push(String::new());
    lines.push(c.outro.clone());
    lines.push(if d.k("orderUrl").truthy() { format!("View your order: {}", d.k("orderUrl").t()) } else { String::new() });
    if id == "delivered" && d.k("returnsUrl").truthy() {
        lines.push(format!("Return or claim: {}", d.k("returnsUrl").t()));
    }
    for l in d.k("links").arr() {
        lines.push(format!("{}: {}", j(l).k("label").t(), j(l).k("url").t()));
    }
    lines.push(String::new());
    lines.push(format!("Sent by {}. Reply to this email if anything looks wrong.", d.k("storeName").t()));
    let text = squash(&lines);

    let custom_subject = trim(&d.k("custom").k("subject").t_or("")).to_string();
    let design_subject = design.as_ref().and_then(|ds| ds.subject.as_ref()).map(|s| trim(&design::fill_variables(s, d)).to_string()).unwrap_or_default();
    let subject = if !custom_subject.is_empty() {
        custom_subject
    } else if !design_subject.is_empty() {
        design_subject
    } else {
        c.subject.clone()
    };

    let action = primary_action(id, d);
    let composed = compose(id, dv, action.as_ref());
    let Some(composed) = composed else {
        // The weekly and monthly reports without report data: the older layout, not drawn here.
        return None;
    };
    let shown: Vec<String> = composed.blocks.iter().filter(|b| j(b).k("kind").is("attachment") && j(b).k("link").truthy()).map(|b| j(b).k("link").k("url").t()).collect();
    let extra_links: Vec<Value> = d
        .k("links")
        .arr()
        .iter()
        .filter(|l| {
            let u = j(l).k("url").t();
            Some(&u) != action.as_ref().map(|a| &a.url) && !shown.contains(&u)
        })
        .cloned()
        .collect();
    let footer_note = copy::footer_reason(id, d);
    let accent = view::accent_colour(d.k("brand"));
    let eyebrow = composed.eyebrow.clone();
    let heading = composed.heading.clone().unwrap_or_else(|| c.heading.clone());
    let lead = composed.lead.clone().unwrap_or_else(|| c.intro.clone());
    let note_shown = if composed.owns_note { None } else { note.clone() };
    let mut paragraphs: Vec<String> = credit_line.iter().cloned().collect();
    if let Some(n) = &note_shown {
        paragraphs.extend(split_lines_nonempty(n));
    }
    let store = d.k("storeName").t();
    let addr = d.k("storeAddress").s();
    let shell = view::Shell { preview: &subject, store_name: &store, store_address: addr, brand: d.k("brand"), unsubscribe: None, footer_note: &footer_note, internal: internal(id), bare: false };

    if let Some(ds) = &design {
        if let Some(html) = design::designed_email(&ds.blocks, d, &shell, &accent, &eyebrow, &heading, &lead, &paragraphs) {
            return Some(EmailBody { subject: subject.clone(), text, html });
        }
    }

    let mut blocks = composed.blocks.clone();
    if !extra_links.is_empty() {
        blocks.push(json!({"kind": "links", "items": extra_links}));
    }
    let intro_kids = paragraphs.iter().map(|p| view::body_text(vec![html::t(p.clone())], "center")).collect();
    let body = vec![view::intro(&eyebrow, &heading, Some(&lead), &accent, intro_kids), view::block_list(&blocks, &accent)];
    let html = view::layout(&shell, body);
    let _ = eyebrow_for;
    Some(EmailBody { subject, text, html })
}

/// `renderWhatsapp(template, d)`.
pub fn render_whatsapp(id: &str, d: &Value) -> Option<String> {
    let c = copy(id, j(d))?;
    let note = trim(&j(d).k("custom").k("message").t_or("")).to_string();
    Some(if note.is_empty() { c.whatsapp } else { format!("{note}\n\n{}", c.whatsapp) })
}

#[cfg(test)]
mod cases;
