//! The account's order page (`/account/orders/<n>`) on a Blocks theme: React's
//! `AccountOrderPage` (`app/-s/[storeId]/account/(signed-in)/orders/[number]/page.tsx`: `OrderDetail`
//! with `OrderHelpPanel`, `RequestsCard` and `ReturnsCard`) inside its layout's `MainAccount`, byte-equal with its
//! server render on `testdata/account_order_cases.json` (`tools/page_parity/gen_account_order.tsx`).
//!
//! The page is drawn from one JSON input in the shape of a parity case (the inputs the page reads:
//! `getCustomerOrder`, the checkout methods, `orderReturnState`, `orderAftercare` (the exchange
//! window as `exchangeState`, warranty cover, the exchanges and claims as `shopperRequests`),
//! `shopperOrderActions`, the query, the shopper, the time zone); `load` reads it from the
//! database for the `wc_customer` session's shopper, exactly as `getCustomerOrder` filters
//! (number, this customer, not a draft). Another customer's order, an unknown number or a draft
//! hand back (`account-order:not-found`), and Next answers its own 404.
//!
//! Written differently from React on purpose: Buy again posts the order number to
//! `/theme-actions/reorder` (React's is a server action), as the Orders page's cards do; a
//! deposit pre-order's "Pay balance" (`BalanceDue`) posts it to `/theme-actions/balance-pay`,
//! which runs the same `payBalanceAction` for the signed-in owner.
//!
//! Hands back (`x-plain-skip-reason`) whatever would need React or a write:
//! - `account-order:signed-out` (Next redirects to sign in), `:not-found`, `:liquid`, `:staff`,
//!   `:template` (as the Orders page);
//! - Cancel and Change address are drawn: their forms are `order_cancel.js` (posting to
//!   `/theme-actions/order-cancel`) and `order_address.js` (the account's address form, posting to
//!   `/theme-actions/order-address`);
//! - "Leave a review" (the Reviews app) is drawn in English or Hindi (`review_words`, React's
//!   `accountReviewWords`); `order_review.js` draws the sheet and posts to
//!   `/theme-actions/review-leave`;
//! - `:order-links`: Affiliates' "Share and earn" invite is on, or the GST invoices app says
//!   `storefrontLink: false` (its signed downloads are drawn here otherwise);
//! - `:methods`: the checkout methods could not be read without a write or a call;
//! - `:returns-policy`, `:date`, `:time-zone`, `:gst`, `:estimate`, `:branding`,
//!   `:theme-colour`: a stored value Rust is unsure it reads as TS does.

use super::super::main_product::html::{esc, store_money};
use super::warranty::{self, Policy};
use super::{account_date, frame, icon, nav_for, ACCOUNT_LINK, CK_BUTTON_PRIMARY, CK_CARD, CK_LIFT, HEADING, REORDER_ACTION};
use crate::pages::data::customer::CustomerData;
use crate::pages::data::db::Tx;
use crate::AnyErr;
use chrono::{DateTime, Datelike, NaiveDate, Timelike, Utc};
use chrono_tz::Tz;
use serde_json::{json, Value as Json};
use uuid::Uuid;

const ACCOUNT_TITLE_CLASS: &str = "text-[1.75rem]! leading-[1.15]! font-bold!";
const CARD_TITLE_CLASS: &str = "text-[1.0625rem]! leading-snug! font-semibold!";
const CK_BUTTON_SECONDARY: &str = "inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-ck-button! border! border-ck-line! bg-ck-field! px-4 text-[0.9375rem]! font-medium! text-ck-ink! no-underline outline-none transition-colors duration-150 hover:bg-ck-soft! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none";
const ROW: &str = "flex justify-between gap-4 text-[0.9375rem] tabular-nums";
const BADGE: &str = "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold leading-5";

fn card() -> String {
    format!("{CK_CARD} {CK_LIFT} flex flex-col gap-4 p-5 sm:p-6")
}

fn title() -> String {
    format!("{HEADING} {CARD_TITLE_CLASS}")
}

// ---- Reading the input ----

fn s<'a>(v: &'a Json, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Json::as_str)
}

fn n(v: &Json, k: &str) -> i64 {
    v.get(k).and_then(Json::as_i64).unwrap_or(0)
}

fn arr<'a>(v: &'a Json, k: &str) -> &'a [Json] {
    v.get(k).and_then(Json::as_array).map_or(&[], Vec::as_slice)
}

fn instant(v: &Json) -> Option<DateTime<Utc>> {
    v.as_str().and_then(|s| DateTime::parse_from_rfc3339(s).ok()).map(|d| d.with_timezone(&Utc))
}

fn money(paise: i64) -> String {
    esc(&store_money(paise, None))
}

// ---- Words (`data/account.ts`, `data/aftercare.ts`, `data/returns.ts`) ----

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];

/// `formatAccountDateTime`: en-IN "24 Dec, 2:42 pm" in the store's time zone.
pub fn account_date_time(at: DateTime<Utc>, tz: Tz) -> String {
    let d = at.with_timezone(&tz);
    let (pm, h) = d.hour12();
    format!("{} {}, {}:{:02} {}", d.day(), MONTHS[d.month0() as usize], h, d.minute(), if pm { "pm" } else { "am" })
}

/// `formatAccountDate` of a civil day (`new Date("YYYY-MM-DD")`, UTC midnight).
fn civil_date(day: &str, tz: Tz) -> Option<String> {
    let d = NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    Some(account_date(d.and_hms_opt(0, 0, 0)?.and_utc(), tz))
}

fn shipment_label(s: &str) -> &'static str {
    match s {
        "unfulfilled" => "Processing",
        "created" => "Ready to ship",
        "picked_up" => "Picked up",
        "in_transit" => "In transit",
        "out_for_delivery" => "Out for delivery",
        "delivered" => "Delivered",
        "rto" => "Returning to seller",
        _ => "Shipment cancelled",
    }
}

fn payment_label(p: &str) -> &'static str {
    match p {
        "paid" => "Paid",
        "pending" => "Payment pending",
        "cod" => "Cash on delivery",
        "partly_refunded" => "Partly refunded",
        "refunded" => "Refunded",
        _ => "Payment failed",
    }
}

/// `StatusPill`.
fn pill(label: &str, tone: &str) -> String {
    let t = match tone {
        "good" => "text-ck-success border-ck-success/30 bg-ck-success-soft",
        "bad" => "text-ck-danger border-ck-danger/30 bg-ck-danger-soft",
        _ => "text-ck-ink border-ck-line-strong bg-ck-soft",
    };
    format!("<span class=\"inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[0.75rem] font-medium leading-5 {t}\">{}</span>", esc(label))
}

// ---- Help blocks (`lib/order-help.ts`) ----

struct Block {
    id: &'static str,
    title: &'static str,
    available: bool,
    reason: String,
    href: String,
    button: &'static str,
    /// Cancel and Change address open their form in place (`SelfServiceAction`), not a link.
    action: bool,
}

fn window_reason(kind: &str, why: &str, closes: Option<DateTime<Utc>>, tz: Tz) -> String {
    let date = closes.map(|d| account_date(d, tz)).unwrap_or_default();
    match why {
        "ok" if kind == "Return" => format!("Request a return until {date}."),
        "ok" => format!("Swap for another size or colour until {date}."),
        "window_closed" => format!("{kind} window ended on {date}."),
        "cancelled" => "This order was cancelled.".into(),
        "nothing_left" => "Every item is already in a request.".into(),
        "nothing_to_swap" => "No other size or colour to swap to right now.".into(),
        "disabled" => "Exchanges are not available for this order.".into(),
        _ => "Not delivered yet.".into(),
    }
}

/// `warrantyReason`.
fn warranty_reason(open: bool, cancelled: bool, lines: &[Json], tz: Tz) -> String {
    let latest = |it: &mut dyn Iterator<Item = &Json>| it.filter_map(|l| instant(&l["endsAt"])).max();
    let claimable: Vec<&Json> = lines.iter().filter(|l| l["covered"] == true && n(l, "claimable") > 0).collect();
    if open {
        // `latest(...) ?? new Date()`: an open cover always has an end.
        let end = latest(&mut claimable.iter().copied()).unwrap_or_else(Utc::now);
        return format!("Covered until {}. Claim if it stops working.", account_date(end, tz));
    }
    if cancelled {
        return "This order was cancelled.".into();
    }
    let Some(ends) = latest(&mut lines.iter()) else { return "These items have no warranty.".into() };
    if !claimable.is_empty() {
        return "Not delivered yet.".into();
    }
    if lines.iter().any(|l| l["covered"] == true) {
        return "Every item is already in a request.".into();
    }
    format!("Warranty ended on {}.", account_date(ends, tz))
}

/// `orderHelpBlocks`: Cancel first while it can be used or has been asked for, then Change address
/// while it can be used (`selfServiceBlocks`), then Return, Exchange (exchanges on) and Warranty.
fn blocks(input: &Json, tz: Tz) -> Vec<Block> {
    let o = &input["order"];
    let number = n(o, "number");
    let base = format!("/account/orders/{number}");
    let mut out = vec![];
    let cancel = s(&input["selfService"]["cancel"], "why").unwrap_or("");
    if cancel == "ok" || cancel == "requested" {
        out.push(Block {
            id: "cancel",
            title: "Cancel order",
            available: cancel == "ok",
            reason: if cancel == "ok" { "You can cancel until your order is packed.".into() } else { "You asked to cancel. We will cancel and refund within 1 to 2 days.".into() },
            href: base.clone(),
            button: "Cancel order",
            action: cancel == "ok",
        });
    }
    if s(&input["selfService"]["address"], "why") == Some("ok") {
        out.push(Block {
            id: "address",
            title: "Change address",
            available: true,
            reason: "You can change where it goes until it is packed.".into(),
            href: base.clone(),
            button: "Change address",
            action: true,
        });
    }
    let returns = &input["returns"];
    if returns["policy"]["enabled"] == true {
        let e = &returns["eligibility"];
        let why = s(e, "why").unwrap_or("");
        if why != "disabled" {
            out.push(Block {
                id: "return",
                title: "Return",
                available: why == "ok",
                reason: window_reason("Return", why, instant(&e["closesAt"]), tz),
                href: format!("{base}/return"),
                button: "Start return",
                action: false,
            });
        }
    }
    let exchange = &input["aftercare"]["exchange"];
    if exchange.is_object() {
        let why = s(exchange, "why").unwrap_or("");
        out.push(Block {
            id: "exchange",
            title: "Exchange",
            available: why == "ok",
            reason: window_reason("Exchange", why, instant(&exchange["closesAt"]), tz),
            href: format!("{base}/exchange"),
            button: "Start exchange",
            action: false,
        });
    }
    let cover = &input["aftercare"]["cover"];
    if cover.is_object() {
        let open = cover["open"] == true;
        out.push(Block {
            id: "warranty",
            title: "Warranty claim",
            available: open,
            reason: warranty_reason(open, s(o, "status") == Some("cancelled"), arr(cover, "lines"), tz),
            href: format!("{base}/warranty"),
            button: "Start claim",
            action: false,
        });
    }
    out
}

/// `OrderHelpPanel`. Cancel's and Change address's buttons open their forms through
/// `cancel_script` and `address_script`.
fn help_html(blocks: &[Block]) -> String {
    let other = "<p class=\"text-[0.8125rem] text-ck-muted\">Something else?<!-- --> <a class=\"font-medium text-ck-ink! underline underline-offset-4 outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]\" href=\"/help?tab=contact\">Contact us</a></p>";
    let head = format!("<section class=\"{}\" aria-labelledby=\"order-help\"><h2 id=\"order-help\" class=\"{}\">Need help with this order?</h2>", card(), title());
    let icon_of = |id: &str| match id {
        "return" => "back",
        "exchange" => "refresh",
        "cancel" => "trash",
        "address" => "pin",
        _ => "shield",
    };
    if blocks.iter().all(|b| !b.available && !b.action) {
        let rows: String = blocks
            .iter()
            .map(|b| format!("<li class=\"flex items-center gap-3 text-[0.875rem] text-ck-muted\">{}<span><span class=\"font-medium text-ck-ink\">{}</span> · <!-- -->{}</span></li>", icon(icon_of(b.id), "size-4 shrink-0"), b.title, esc(&b.reason)))
            .collect();
        return format!("{head}<ul class=\"flex flex-col gap-2\">{rows}</ul>{other}</section>");
    }
    let rows: String = blocks
        .iter()
        .map(|b| {
            let button = if b.action {
                format!("<button type=\"button\" class=\"{CK_BUTTON_PRIMARY} h-11! w-full\">{}</button>", b.button)
            } else if b.available {
                format!("<a class=\"{CK_BUTTON_PRIMARY} h-11! no-underline\" href=\"{}\">{}</a>", esc(&b.href), b.button)
            } else {
                format!("<button type=\"button\" disabled=\"\" class=\"{CK_BUTTON_SECONDARY} w-full\">{}</button>", b.button)
            };
            format!(
                "<li class=\"flex flex-col gap-3 rounded-ck border border-ck-line bg-ck-soft/40 p-4\"><div class=\"flex items-start gap-3\"><span class=\"flex size-9 shrink-0 items-center justify-center rounded-ck border border-ck-line bg-ck-field text-ck-ink\">{}</span><div class=\"flex min-w-0 flex-1 flex-col gap-1\"><div class=\"flex flex-wrap items-center justify-between gap-x-2 gap-y-1\"><h3 class=\"font-ck! text-[0.9375rem]! leading-snug! font-semibold! text-ck-ink! normal-case! tracking-normal! opacity-100! translate-none!\">{}</h3><span class=\"{BADGE} {}\">{}</span></div><p class=\"text-[0.8125rem] leading-snug text-ck-muted\">{}</p></div></div>{button}</li>",
                icon(icon_of(b.id), "size-4"),
                b.title,
                if b.available { "bg-ck-success-soft text-ck-success" } else { "bg-ck-line text-ck-muted" },
                if b.available { "Available" } else { "Unavailable" },
                esc(&b.reason)
            )
        })
        .collect();
    format!("{head}<ul class=\"flex flex-col gap-3\">{rows}</ul>{other}</section>")
}

/// `ReturnsCard`: the window, a start button, and every return so far.
fn returns_card(input: &Json, just_sent: bool, list_only: bool, tz: Tz) -> String {
    let e = &input["returns"]["eligibility"];
    let mut out = format!("<section class=\"{}\" aria-labelledby=\"order-returns\"><h2 id=\"order-returns\" class=\"{}\">Returns</h2>", card(), title());
    if just_sent {
        out.push_str("<p class=\"text-[0.9375rem] text-ck-success\" role=\"status\">We got your return request. We will email you once the shop has looked at it.</p>");
    }
    if !list_only {
        let closes = instant(&e["closesAt"]).map(|d| account_date(d, tz)).unwrap_or_default();
        let line = match s(e, "why").unwrap_or("") {
            "ok" if n(e, "daysLeft") == 0 => format!("You can ask for a return until today ({closes})."),
            "ok" => format!("You can ask for a return until {closes}."),
            "window_closed" => format!("The time to ask for a return ended on {closes}."),
            "disabled" => "This shop does not take returns online. Please contact the shop.".into(),
            "cancelled" => "This order was cancelled, so there is nothing to return.".into(),
            "nothing_left" => "Every item on this order is already being returned.".into(),
            _ => "You can ask for a return once your order has been delivered.".into(),
        };
        out.push_str(&format!("<p class=\"text-[0.9375rem] text-ck-muted\">{}</p>", esc(&line)));
        if e["open"] == true {
            out.push_str(&format!(
                "<a class=\"{CK_BUTTON_PRIMARY} h-12! sm:w-auto! sm:self-start\" href=\"/account/orders/{}/return\">Return or exchange</a>",
                n(&input["order"], "number")
            ));
        }
    }
    // RTO tasks are the shop's business; shoppers only see their own requests.
    let rows: Vec<&Json> = arr(&input["returns"], "returns").iter().filter(|r| s(r, "kind") == Some("return")).collect();
    if !rows.is_empty() {
        out.push_str("<ul class=\"flex flex-col divide-y divide-ck-line\">");
        for r in rows {
            out.push_str(&return_row(r, tz));
        }
        out.push_str("</ul>");
    }
    out.push_str("</section>");
    out
}

/// `RequestsCard`: the order's exchanges and warranty claims, each opening its own page.
fn requests_card(input: &Json, tz: Tz) -> String {
    let number = n(&input["order"], "number");
    let rows: String = arr(&input["aftercare"], "requests")
        .iter()
        .map(|r| {
            let status = s(r, "status").unwrap_or("");
            // `r.offer`: waiting for the shopper's yes or no.
            let offer = r["offer"].is_object();
            let kind = if s(r, "kind") == Some("warranty") { "Warranty claim" } else { "Exchange" };
            let sub = if offer {
                "Your answer is needed".to_string()
            } else {
                instant(&r["requestedAt"]).map(|d| account_date(d, tz)).unwrap_or_default()
            };
            let label = if offer {
                "Waiting for you"
            } else {
                match status {
                    "requested" => "Waiting for the shop",
                    "approved" => "Approved",
                    "rejected" => "Not accepted",
                    "in_transit" => "On its way back",
                    "received" => "Received by the shop",
                    "resolved" => "Done",
                    "cancelled" => "Cancelled",
                    _ => "",
                }
            };
            let tone = match status {
                "rejected" | "cancelled" => "bad",
                "resolved" => "good",
                _ => "neutral",
            };
            format!(
                "<li><a class=\"flex min-h-14 items-center justify-between gap-3 rounded-sm py-3 text-ck-ink! no-underline outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]\" href=\"/account/orders/{number}/requests/{}\"><span class=\"flex min-w-0 flex-col gap-0.5\"><span class=\"text-[0.9375rem] font-medium\">{kind}<!-- --> <!-- -->{}</span><span class=\"text-[0.8125rem] text-ck-muted\">{}</span></span><span class=\"flex shrink-0 items-center gap-2\">{}{}</span></a></li>",
                n(r, "number"),
                esc(s(r, "label").unwrap_or("")),
                esc(&sub),
                pill(label, tone),
                icon("chevron", "size-4 -rotate-90 text-ck-muted")
            )
        })
        .collect();
    format!("<section class=\"{}\" aria-labelledby=\"order-requests\"><h2 id=\"order-requests\" class=\"{}\">Your requests</h2><ul class=\"flex flex-col divide-y divide-ck-line\">{rows}</ul></section>", card(), title())
}

/// One return in `ReturnsCard`'s list: label, count, status, items, outcome and `ReturnTimeline`.
fn return_row(r: &Json, tz: Tz) -> String {
    let status = s(r, "status").unwrap_or("");
    let lines = arr(r, "lines");
    let count: i64 = lines.iter().map(|l| n(l, "returnQuantity")).sum();
    let items = format!("{count} {}", if count == 1 { "item" } else { "items" });
    let label = match status {
        "requested" => "Waiting for the shop",
        "approved" => "Approved",
        "rejected" => "Not accepted",
        "in_transit" => "On its way back",
        "received" => "Received by the shop",
        "resolved" => "Done",
        "cancelled" => "Cancelled",
        _ => "",
    };
    let tone = match status {
        "rejected" | "cancelled" => "bad",
        "resolved" => "good",
        _ => "neutral",
    };
    let list: String = lines
        .iter()
        .map(|l| {
            // React's text pieces: title, variant (when shown), " ", "× ", quantity.
            let variant = match s(l, "variantTitle") {
                Some(v) if v != "Default" && !v.is_empty() => format!("<!-- --> / {}", esc(v)),
                _ => String::new(),
            };
            format!("<li>{}{variant}<!-- --> <!-- -->× <!-- -->{}</li>", esc(s(l, "title").unwrap_or("")), n(l, "returnQuantity"))
        })
        .collect();
    let amount = || money(n(r, "refundAmountPaise"));
    let note: Option<String> = match status {
        "rejected" => s(r, "decisionNote").filter(|x| !x.is_empty()).map(|x| esc(&format!("Reason: {x}"))),
        "resolved" => match s(r, "resolution") {
            Some("refund") => Some(format!("Refund of {} sent to the way you paid.", amount())),
            Some("store_credit") => Some(format!("Store credit of {} sent to your email.", amount())),
            Some("exchange") => Some("A replacement is being prepared.".into()),
            _ => None,
        },
        "in_transit" | "approved" => match (s(r, "pickupMethod"), s(r, "pickupWaybill").filter(|w| !w.is_empty())) {
            (Some("courier"), Some(w)) => Some(esc(&format!("A courier will collect it. Tracking number {w}."))),
            (Some("customer"), _) => Some("Please pack the items and send them back to the shop.".into()),
            _ => None,
        },
        _ => None,
    };
    let note = note.map(|x| format!("<p class=\"text-[0.8125rem]\">{x}</p>")).unwrap_or_default();
    format!(
        "<li class=\"flex flex-col gap-3 py-4 first:pt-0 last:pb-0\"><div class=\"flex flex-wrap items-center justify-between gap-2\"><span class=\"text-[0.9375rem] font-medium\">{}<!-- --> · <!-- -->{items}</span>{}</div><ul class=\"flex flex-col gap-1 text-[0.8125rem] text-ck-muted\">{list}</ul>{note}{}</li>",
        esc(s(r, "label").unwrap_or("")),
        pill(label, tone),
        timeline_html(r, tz)
    )
}

/// `ReturnTimeline` over `returnTimeline` (a shopper's own return, never an RTO).
fn timeline_html(r: &Json, tz: Tz) -> String {
    let status = s(r, "status").unwrap_or("");
    let at = |k: &str| instant(&r[k]);
    let requested = ("requested", at("requestedAt"), true);
    let steps: Vec<(&str, Option<DateTime<Utc>>, bool)> = match status {
        "rejected" => vec![requested, ("rejected", at("rejectedAt"), true)],
        "cancelled" => vec![requested, ("cancelled", at("resolvedAt"), true)],
        _ => vec![
            requested,
            ("approved", at("approvedAt"), at("approvedAt").is_some()),
            ("in_transit", at("pickupArrangedAt"), at("pickupArrangedAt").is_some()),
            ("received", at("receivedAt"), at("receivedAt").is_some()),
            ("resolved", at("resolvedAt"), status == "resolved"),
        ],
    };
    let mut out = String::from("<ol class=\"flex flex-col gap-2\">");
    for (key, when, done) in steps {
        let dot = if !done {
            "border-line bg-surface"
        } else if key == "rejected" || key == "cancelled" {
            "border-danger bg-danger"
        } else {
            "border-success bg-success"
        };
        let words = match key {
            "requested" => "You asked for a return",
            "approved" => "The shop approved it",
            "rejected" => "The shop did not accept it",
            "in_transit" => "On its way back",
            "received" => "The shop received it",
            "resolved" => "Refund or exchange done",
            _ => "Cancelled",
        };
        let date = match (done, when) {
            (true, Some(d)) => format!("<span class=\"text-small text-muted\">{}</span>", account_date(d, tz)),
            _ => String::new(),
        };
        out.push_str(&format!(
            "<li class=\"flex items-start gap-3\"><span aria-hidden=\"true\" class=\"mt-1.5 size-2.5 shrink-0 rounded-full border {dot}\"></span><span class=\"flex flex-col\"><span class=\"text-small {}\">{words}</span>{date}</span></li>",
            if done { "text-ink" } else { "text-muted" }
        ));
    }
    out.push_str("</ol>");
    out
}

// ---- The order (`OrderDetail`) ----

/// `OrderStepBar`.
fn steps_html(o: &Json) -> String {
    let status = s(o, "status").unwrap_or("");
    let ship = s(o, "shipment").unwrap_or("");
    let reached: i64 = match ship {
        _ if status == "cancelled" => -10,
        "unfulfilled" => -1,
        "created" => 0,
        "picked_up" | "in_transit" => 1,
        "out_for_delivery" => 2,
        "delivered" => 3,
        "rto" => -20,
        _ => -10,
    };
    if reached == -10 {
        return format!("<p class=\"flex items-center gap-2 text-[0.9375rem] font-medium text-ck-danger\">{}Order cancelled</p>", icon("alert", "size-4"));
    }
    if reached == -20 {
        return format!("<p class=\"flex items-center gap-2 text-[0.9375rem] font-medium text-ck-warn\">{}Coming back to us</p>", icon("refresh", "size-4"));
    }
    const STEPS: [(&str, &str); 4] = [("package", "Packed"), ("truck", "Shipped"), ("pin", "Out for delivery"), ("packageCheck", "Delivered")];
    let mut out = String::from("<ol aria-label=\"Delivery progress\" class=\"flex items-start\">");
    for (i, (ic, label)) in STEPS.iter().enumerate() {
        let i = i as i64;
        let done = i <= reached;
        let current = i == reached;
        let left = if i == 0 { "opacity-0" } else if done { "bg-ck-accent" } else { "bg-ck-line" };
        let right = if i == 3 { "opacity-0" } else if i < reached { "bg-ck-accent" } else { "bg-ck-line" };
        let dot = if done { "bg-ck-accent text-ck-accent-ink" } else { "border border-ck-line bg-ck-bg text-ck-muted" };
        let ring = if current { "[box-shadow:0_0_0_4px_color-mix(in_oklab,var(--ck-accent)_35%,transparent)]" } else { "" };
        let text = if current { "font-semibold text-ck-ink" } else if done { "font-medium text-ck-ink" } else { "text-ck-muted" };
        out.push_str(&format!(
            "<li{} class=\"flex min-w-0 flex-1 flex-col items-center gap-2\"><span class=\"flex w-full items-center\"><span class=\"h-0.5 flex-1 {left}\"></span><span class=\"grid size-10 shrink-0 place-items-center rounded-full sm:size-11 {dot} {ring}\">{}</span><span class=\"h-0.5 flex-1 {right}\"></span></span><span class=\"px-1 text-center text-[0.8125rem] leading-tight {text}\">{label}{}</span></li>",
            if current { " aria-current=\"step\"" } else { "" },
            icon(ic, "size-5"),
            if current { "<span class=\"sr-only\"> (<!-- -->current step<!-- -->)</span>" } else { "" }
        ));
    }
    out.push_str("</ol>");
    out
}

/// `TrackingTimeline` (with at most five scans: more hand back).
fn tracking_html(o: &Json, tz: Tz) -> Result<String, &'static str> {
    let t = &o["tracking"];
    if !t.is_object() {
        let f = s(o, "fulfillmentStatus").unwrap_or("");
        let text = if ["delivered", "partially_delivered", "returned"].contains(&f) {
            "Your order was delivered."
        } else if !f.is_empty() && f != "unfulfilled" {
            "Your order is on its way. The shop did not add courier tracking."
        } else {
            "We will share tracking details as soon as your order ships."
        };
        return Ok(format!("<p class=\"text-[0.9375rem] text-ck-muted\">{text}</p>"));
    }
    let expected = match s(t, "expectedDate") {
        Some(d) => format!("<span class=\"text-[1rem] font-semibold\">Expected by {}</span>", civil_date(d, tz).ok_or("account-order:date")?),
        None => String::new(),
    };
    let link = match s(t, "trackingUrl").filter(|u| !u.is_empty()) {
        Some(u) => format!("<a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"{CK_BUTTON_SECONDARY} text-[0.875rem]!\">Track with courier{}</a>", esc(u), icon("arrow", "size-3.5 -rotate-45")),
        None => String::new(),
    };
    let events = arr(t, "events");
    let body = if events.is_empty() {
        "<p class=\"text-[0.9375rem] text-ck-muted\">The courier has not reported any scans yet.</p>".to_string()
    } else {
        // `TrackingEvents`: the latest five, then "Show all updates (N)" (the page script opens it).
        let rows = event_rows(&events[..events.len().min(SHOWN_EVENTS)], tz)?;
        let more = if events.len() > SHOWN_EVENTS {
            format!(
                "<button type=\"button\" aria-expanded=\"false\" aria-controls=\"tracking-events\" class=\"{ACCOUNT_LINK} -mb-2 self-start underline!\">Show all updates ({})</button>",
                events.len()
            )
        } else {
            String::new()
        };
        format!("<div class=\"flex flex-col gap-2\"><ol class=\"flex flex-col\" id=\"tracking-events\">{rows}</ol>{more}</div>")
    };
    Ok(format!(
        "<div class=\"flex flex-col gap-4\"><div class=\"flex flex-wrap items-start justify-between gap-3\"><div class=\"flex min-w-0 flex-col gap-1\"><span class=\"text-[0.8125rem] break-all text-ck-muted slashed-zero\">Tracking number {}</span>{expected}</div>{link}</div>{body}</div>",
        esc(s(t, "waybill").unwrap_or(""))
    ))
}

/// How many scans `TrackingEvents` shows before "Show all updates".
const SHOWN_EVENTS: usize = 5;

/// `TrackingEvents`' rows for the scans shown (the rail stops at the last one shown).
fn event_rows(events: &[Json], tz: Tz) -> Result<String, &'static str> {
        let mut rows = String::new();
        for (i, e) in events.iter().enumerate() {
            let at = match e.get("at") {
                Some(Json::String(a)) => warranty::js_instant(a).map_err(|u| u.0)?.ok_or("account-order:date")?,
                _ => return Err("account-order:date"),
            };
            let place = s(e, "location").filter(|l| !l.is_empty()).map(|l| format!(" · {l}")).unwrap_or_default();
            let description = match e.get("description") {
                Some(Json::String(d)) => esc(d),
                None | Some(Json::Null) => String::new(),
                _ => return Err("account-order:date"),
            };
            rows.push_str(&format!(
                "<li class=\"relative flex gap-3.5 pb-5 last:pb-0\"><span class=\"relative flex w-3 shrink-0 justify-center\"><span class=\"mt-1.5 size-2.5 rounded-full {}\"></span>{}</span><div class=\"flex min-w-0 flex-col gap-0.5\"><span class=\"text-[0.9375rem] {}\">{description}</span><span class=\"text-[0.8125rem] text-ck-muted\">{}</span></div></li>",
                if i == 0 { "bg-ck-accent-lift [box-shadow:0_0_0_4px_var(--ck-ring)]" } else { "bg-ck-line-strong" },
                if i < events.len() - 1 { "<span class=\"absolute top-4 bottom-[-0.25rem] w-px bg-ck-line-strong\"></span>" } else { "" },
                if i == 0 { "font-semibold text-ck-ink" } else { "text-ck-ink" },
                esc(&format!("{}{place}", account_date_time(at, tz)))
            ));
        }
        Ok(rows)
}

/// `TrackingEvents`' "Show all updates" / "Show less" (React state; no React on this page):
/// swaps the list between the latest five and every scan. None when five or fewer.
pub fn script(input: &Json) -> Option<String> {
    let parts: Vec<String> = [tracking_script(input), review_script(input), cancel_script(input), address_script(input)].into_iter().flatten().collect();
    (!parts.is_empty()).then(|| parts.join(";"))
}

/// The review sheet's script (`order_review.js`) when some item still offers "Leave a review":
/// the items in button order, the order number, the name to prefill, the icons and classes.
fn review_script(input: &Json) -> Option<String> {
    let reviews = &input["reviews"];
    let offered = arr(reviews, "items");
    let items: Vec<Json> = arr(&input["order"], "lines")
        .iter()
        .filter_map(|l| {
            let i = offered.iter().find(|i| i["lineId"] == l["id"] && i["reviewed"].is_null())?;
            let variant = s(l, "variantTitle").filter(|v| !v.is_empty() && *v != "Default");
            Some(json!({ "productId": i["productId"], "title": s(l, "title").unwrap_or(""), "variant": variant, "image": s(l, "imageUrl").filter(|u| !u.is_empty()) }))
        })
        .collect();
    if items.is_empty() {
        return None;
    }
    let icons: serde_json::Map<String, Json> = ["star", "plus", "check", "spinner", "camera", "alert"].iter().map(|k| (k.to_string(), Json::from(super::icon_inner(k)))).collect();
    let data = json!({
        "items": items,
        "order": n(&input["order"], "number"),
        "name": s(reviews, "knownName").unwrap_or(""),
        "max": reviews["maxPhotos"].as_i64().unwrap_or(5),
        "t": review_words(hindi(input)),
        "icons": icons,
        "cls": {
            "popup": format!("fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-xl ring-1 outline-none {REVIEW_SURFACE}"),
            "title": format!("{HEADING} leading-snug! font-semibold! text-[1.125rem]! sm:text-[1.25rem]!"),
            "sec": CK_BUTTON_SECONDARY,
            "pri": CK_BUTTON_PRIMARY,
            "input": super::addresses::CK_INPUT,
            "label": super::addresses::CK_LABEL,
            "err": "flex items-start gap-2 text-[0.8125rem] leading-snug text-ck-danger",
        },
    });
    Some(include_str!("order_review.js").replacen("__DATA__", &super::addresses::js(&data), 1))
}

/// Cancel's form (`order_cancel.js`) while Cancel can be used: `SelfServiceAction`'s open form,
/// drawn here and put in place of the button by the script.
fn cancel_script(input: &Json) -> Option<String> {
    let cancel = &input["selfService"]["cancel"];
    if s(cancel, "why") != Some("ok") {
        return None;
    }
    let number = n(&input["order"], "number");
    let id = format!("cancel-reason-{number}");
    const LABEL: &str = "Why are you cancelling?";
    let options: Vec<(&str, &str)> = vec![
        ("", "Choose a reason"),
        ("changed_mind", "I changed my mind"),
        ("ordered_by_mistake", "I ordered by mistake"),
        ("found_cheaper", "I found it cheaper elsewhere"),
        ("delivery_too_slow", "Delivery is too slow"),
        ("wrong_address", "Wrong address or details"),
        ("other", "Something else"),
    ];
    let opts: String = options.iter().map(|(v, t)| format!("<option value=\"{v}\">{t}</option>")).collect();
    let select = format!(
        "<div class=\"relative flex min-w-0 flex-col gap-2\"><span id=\"{id}-label\" class=\"{}\">{LABEL}{}</span><select aria-hidden=\"true\" tabindex=\"-1\" name=\"{id}\" class=\"sr-only\">{opts}</select><button id=\"{id}\" type=\"button\" aria-haspopup=\"listbox\" aria-expanded=\"false\" aria-labelledby=\"{id}-label {id}\" class=\"{} h-13 flex cursor-pointer items-center gap-2 text-left\"><span class=\"min-w-0 flex-1 truncate\">Choose a reason</span>{}</button></div>",
        super::addresses::CK_LABEL,
        super::addresses::REQUIRED,
        super::addresses::CK_INPUT,
        icon("chevron", "size-4 shrink-0 text-ck-muted")
    );
    let note = super::addresses::field(&format!("cancel-note-{number}"), "Anything else? (optional)", "", false, "type=\"text\"", "off", Some(500));
    let words = if s(cancel, "mode") == Some("now") { "Your order will be cancelled straight away." } else { "We will cancel and refund within 1 to 2 days." };
    let form = format!(
        "<form class=\"flex flex-col gap-4\">{select}{note}<p class=\"text-[0.8125rem] leading-snug text-ck-muted\">{words}</p><div class=\"contents\" data-err=\"\"></div><div class=\"flex flex-col-reverse gap-3 sm:flex-row sm:items-center\"><button type=\"button\" data-keep=\"\" class=\"{CK_BUTTON_SECONDARY} h-13! w-full sm:w-auto\">Keep my order</button><div class=\"sm:ms-auto sm:min-w-[12rem]\"><button type=\"submit\" class=\"{CK_BUTTON_PRIMARY}\">Yes, cancel my order{}</button></div></div></form>",
        icon("arrow", "size-4")
    );
    let data = json!({
        "number": number,
        "id": id,
        "label": LABEL,
        "options": options.iter().map(|(v, t)| json!([v, t])).collect::<Vec<_>>(),
        "form": form,
        "check": icon("check", "size-4 shrink-0 text-ck-accent-lift"),
        "spinner": icon("spinner", "size-4 animate-spin motion-reduce:animate-none"),
        "arrow": icon("arrow", "size-4"),
        "err": "flex items-start gap-2 text-[0.8125rem] leading-snug text-ck-danger",
        "generic": "That did not work. Please try again or contact the store.",
    });
    Some(include_str!("order_cancel.js").replacen("__DATA__", &super::addresses::js(&data), 1))
}

/// Change address's form (`order_address.js`) while it can be used: `SelfServiceAction`'s
/// `AddressForm` started from where the parcel goes now (`startFrom(current)`: id `order`, so the
/// ids are `address-order-*`; no default switch, no plain post), put in place of the button.
fn address_script(input: &Json) -> Option<String> {
    use super::addresses::{address_form, SaveElsewhere, ADDRESS_FORM_JS, STATES};
    if s(&input["selfService"]["address"], "why") != Some("ok") {
        return None;
    }
    let o = &input["order"];
    let current = &o["address"];
    let start = current.is_object().then(|| {
        let v = |k: &str| current[k].clone();
        json!({ "id": "order", "name": v("name"), "phone": v("phone"), "line1": v("line1"), "line2": v("line2"), "city": v("city"), "stateCode": v("stateCode"), "pincode": v("pincode"), "isDefault": false })
    });
    let labels = SaveElsewhere { title: "New delivery address", save: "Save address", cancel: "Keep this address" };
    let states: Vec<Json> = std::iter::once(json!(["", "State"])).chain(STATES.iter().map(|(c, n)| json!([c, n]))).collect();
    let data = json!({
        "number": n(o, "number"),
        "form": address_form(start.as_ref(), false, Some(&labels)),
        "states": states,
        "check": icon("check", "size-4 shrink-0 text-ck-accent-lift"),
        "search": icon("search", "size-4 shrink-0 text-ck-muted"),
        "alert": icon("alert", "mt-px! size-3.5"),
        "pending": format!("{}Saving", icon("spinner", "size-4 animate-spin motion-reduce:animate-none")),
        "generic": "That did not work. Please try again or contact the store.",
    });
    Some(include_str!("order_address.js").replacen("__FORM__", ADDRESS_FORM_JS, 1).replacen("__DATA__", &super::addresses::js(&data), 1))
}

/// `ReviewSheet`'s surface: a sheet from the bottom on a phone, a centred dialog from `sm`.
const REVIEW_SURFACE: &str = "gap-4.5 bg-ck-bg! shadow-[0_1.5rem_3rem_rgb(0_0_0/0.5)] font-ck text-[0.9375rem] text-ck-ink! ring-ck-line! max-h-[92dvh] overflow-y-auto overscroll-contain p-5 pt-2.5 pb-7 max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-t-[1.25rem] max-sm:rounded-b-none sm:max-w-[30rem] sm:rounded-[0.75rem] sm:p-7";

/// "Show all updates" for a courier journey longer than five scans.
fn tracking_script(input: &Json) -> Option<String> {
    let events = arr(&input["order"]["tracking"], "events");
    if events.len() <= SHOWN_EVENTS {
        return None;
    }
    let tz: Tz = s(input, "timeZone").unwrap_or("Asia/Kolkata").parse().ok()?;
    let few = event_rows(&events[..SHOWN_EVENTS], tz).ok()?;
    let all = event_rows(&events, tz).ok()?;
    Some(format!(
        "(function(){{var d=document,o=d.getElementById('tracking-events'),b=d.querySelector('[aria-controls=\"tracking-events\"]');if(!o||!b)return;var F={},A={},N={};\
b.addEventListener('click',function(){{var open=b.getAttribute('aria-expanded')!=='true';o.innerHTML=open?A:F;b.setAttribute('aria-expanded',open?'true':'false');b.textContent=open?'Show less':N}})}})()",
        super::addresses::js(&Json::from(few)),
        super::addresses::js(&Json::from(all)),
        super::addresses::js(&Json::from(format!("Show all updates ({})", events.len())))
    ))
}

/// `OrderParcels` (two or more parcels not cancelled).
fn parcels_html(o: &Json) -> Result<String, &'static str> {
    let parcels = super::super::thank_you::parcels(&json!({ "parcels": o["parcels"] })).map_err(|_| "account-order:estimate")?;
    if parcels.len() < 2 {
        return Ok(String::new());
    }
    let mut rows = String::new();
    for (i, p) in parcels.iter().enumerate() {
        let items: String = p.items.iter().map(|(q, t)| format!("<li>{q} × {}</li>", esc(t))).collect();
        let note = if p.on_hold {
            "<p class=\"text-[0.8125rem] text-ck-muted\">Pre-order: ships when it arrives</p>".to_string()
        } else if let Some(r) = &p.date_range {
            format!("<p class=\"text-[0.8125rem] text-ck-muted\">Arrives {}</p>", esc(r))
        } else {
            String::new()
        };
        rows.push_str(&format!(
            "<li class=\"flex flex-col gap-1 py-3 first:pt-0 last:pb-0\"><p class=\"text-[0.9375rem]\"><span class=\"font-semibold\">Parcel {}</span> <span class=\"text-ck-muted\">from {}</span></p><ul class=\"flex flex-col gap-0.5 text-[0.9375rem]\">{items}</ul>{note}</li>",
            i + 1,
            esc(&p.from)
        ));
    }
    Ok(format!(
        "<section class=\"{}\" aria-labelledby=\"order-parcels\"><header class=\"flex flex-col gap-1\"><h2 id=\"order-parcels\" class=\"{}\">Ships in {} parcels</h2><p class=\"text-[0.8125rem] text-ck-muted\">Your order comes from more than one warehouse, so it arrives in separate parcels, each with its own invoice.</p></header><ol class=\"flex flex-col divide-y divide-ck-line\">{rows}</ol></section>",
        card(),
        title(),
        parcels.len()
    ))
}

/// `OrderSummaryCard`.
fn summary_html(o: &Json) -> Result<String, &'static str> {
    let mut rows = format!("<div class=\"{ROW}\"><span>Subtotal</span><span>{}</span></div>", money(n(o, "subtotalPaise")));
    if n(o, "discountPaise") > 0 {
        rows.push_str(&format!("<div class=\"{ROW} text-ck-success\"><span>{}</span><span>−<!-- -->{}</span></div>", esc(s(o, "discountLabel").unwrap_or("Discount")), money(n(o, "discountPaise"))));
    }
    let shipping = n(o, "shippingPaise");
    rows.push_str(&format!("<div class=\"{ROW}\"><span>Shipping</span><span>{}</span></div>", if shipping > 0 { money(shipping) } else { "Free".into() }));
    let adj = n(o, "paymentAdjustmentPaise");
    if adj != 0 {
        let label = s(o, "paymentAdjustmentLabel").map(str::to_string).unwrap_or_else(|| if adj < 0 { "Payment discount".into() } else { "Payment fee".into() });
        rows.push_str(&format!("<div class=\"{ROW}\"><span>{}</span><span>{}{}</span></div>", esc(&label), if adj < 0 { "−" } else { "+" }, money(adj.abs())));
    }
    rows.push_str(&format!("<div class=\"{ROW} mt-1 border-t border-ck-line pt-3 text-[1.0625rem]! font-semibold\"><span>Total</span><span>{}</span></div>", money(n(o, "totalPaise"))));
    let g = &o["gst"];
    if g.is_object() {
        let num = |k: &str| g.get(k).and_then(Json::as_f64).ok_or("account-order:gst");
        let (tax, rate) = (num("taxPaise")?, num("ratePercent")?);
        let (c, sg, i) = (num("cgstPaise")?, num("sgstPaise")?, num("igstPaise")?);
        let inter = g.get("interState").and_then(Json::as_bool).ok_or("account-order:gst")?;
        if [tax, c, sg, i].iter().any(|v| v.fract() != 0.0) || rate.fract() != 0.0 && (rate * 2.0).fract() != 0.0 {
            return Err("account-order:gst");
        }
        if tax > 0.0 {
            let pct = |r: f64| if r.fract() == 0.0 { format!("{}", r as i64) } else { format!("{r}") };
            let half = |r: f64| if r != 0.0 { format!(" ({}%)", pct(r / 2.0)) } else { String::new() };
            let mut block = format!("<div class=\"flex flex-col gap-1 pt-1 text-[0.8125rem] text-ck-muted\"><span>Includes GST of {}</span>", money(tax as i64));
            if c > 0.0 || sg > 0.0 || (!inter && i == 0.0) {
                block.push_str(&format!(
                    "<div class=\"flex justify-between\"><span>CGST{}</span><span>{}</span></div><div class=\"flex justify-between\"><span>SGST{}</span><span>{}</span></div>",
                    half(rate),
                    money(c as i64),
                    half(rate),
                    money(sg as i64)
                ));
            }
            if i > 0.0 || (inter && c == 0.0) {
                block.push_str(&format!("<div class=\"flex justify-between\"><span>IGST{}</span><span>{}</span></div>", if rate != 0.0 { format!(" ({}%)", pct(rate)) } else { String::new() }, money(i as i64)));
            }
            block.push_str("</div>");
            rows.push_str(&block);
        }
    }
    Ok(format!("<section class=\"{}\" aria-labelledby=\"order-summary\"><h2 id=\"order-summary\" class=\"{}\">Summary</h2><div class=\"flex flex-col gap-2\">{rows}</div></section>", card(), title()))
}

/// `OrderLineReview` under a delivered item: the stars already given ("You reviewed this"), or
/// the "Leave a review" button (its sheet is `review_script`'s; React's stays closed on the server).
fn review_extra(item: &Json, hi: bool) -> String {
    match item["reviewed"].as_i64() {
        Some(r) => {
            let stars: String = (1..=5).map(|k| icon("star", if k <= r { "size-3.5 text-ck-star fill-current" } else { "size-3.5 text-ck-star opacity-60" })).collect();
            let (label, said) = if hi { (format!("आपने 5 में से {r} स्टार दिए"), "आपने रिव्यू दिया") } else { (format!("You gave it {r} of 5 stars"), "You reviewed this") };
            format!("<p class=\"flex items-center gap-2 pt-1 text-[0.8125rem] text-ck-muted\"><span role=\"img\" aria-label=\"{label}\" class=\"inline-flex items-center gap-0.5\">{stars}</span>{said}</p>")
        }
        None => format!(
            "<div class=\"pt-1.5\"><button type=\"button\" class=\"{CK_BUTTON_SECONDARY} h-10! self-start whitespace-nowrap\">{}{}</button></div>",
            icon("star", "size-4"),
            if hi { "रिव्यू लिखें" } else { "Leave a review" }
        ),
    }
}

/// The market's language is Hindi (`x-market-locale: hi`, the input's `locale`).
fn hindi(input: &Json) -> bool {
    s(input, "locale") == Some("hi")
}

/// `accountReviewWords(locale)` (`data/account-reviews.ts`, Hindi over it from
/// `data/hi/account-reviews.ts`) as the sheet's script reads them: `{n}` is a number and `{name}`
/// the rating's name; `order` is `meta`'s words before the number.
fn review_words(hi: bool) -> Json {
    if hi {
        json!({
            "title": "रिव्यू लिखें", "close": "बंद करें", "delivered": "डिलीवर हो गया", "order": "ऑर्डर #",
            "question": "कैसा लगा?", "questionHint": "स्टार चुनें। कुछ शब्द दूसरे खरीदारों को चुनने में मदद करते हैं।",
            "rating": "आपकी रेटिंग", "star1": "{n} स्टार", "starN": "{n} स्टार",
            "ratingNames": ["", "खराब", "ठीक-ठाक", "ठीक", "अच्छा", "बहुत बढ़िया"],
            "ratingValue": "5 में से {n} · {name}", "ratingNone": "अभी कोई स्टार नहीं चुना",
            "reviewTitle": "शीर्षक (ज़रूरी नहीं)", "reviewTitlePlaceholder": "कुछ शब्दों में बताएं",
            "body": "आपका रिव्यू", "bodyPlaceholder": "क्या अच्छा लगा, क्या नहीं?",
            "name": "रिव्यू के साथ दिखने वाला नाम", "nameHint": "पहला नाम और उपनाम का पहला अक्षर दिखेगा।",
            "photos": "फ़ोटो जोड़ें (ज़रूरी नहीं)", "photosLeft": "फ़ोटो जोड़ें ({n} और)", "uploading": "फ़ोटो जुड़ रही है…",
            "removePhoto": "फ़ोटो हटाएं", "cancel": "रद्द करें", "submit": "रिव्यू भेजें", "sending": "भेज रहे हैं…",
            "thanksLive": "धन्यवाद! आपका रिव्यू दिख रहा है", "thanksHeld": "धन्यवाद! दुकान की मंज़ूरी के बाद आपका रिव्यू दिखेगा", "done": "हो गया",
            "errors": {
                "rating": "1 से 5 स्टार चुनें।",
                "body": "इसके बारे में कुछ शब्द लिखें।",
                "name": "रिव्यू के साथ दिखने वाला नाम लिखें।",
                "title": "शीर्षक छोटा करें।",
                "photo": "यह फ़ोटो नहीं जुड़ी। JPG, PNG या WebP फ़ोटो आज़माएं।",
                "already": "आप इस सामान का रिव्यू पहले ही दे चुके हैं।",
                "not_bought": "आप सिर्फ़ डिलीवर हुए ऑर्डर के सामान का रिव्यू दे सकते हैं।",
                "off": "इस दुकान में अभी रिव्यू बंद हैं।",
                "limit": "आज आपने कई रिव्यू भेजे हैं। कल फिर कोशिश करें।",
                "busy": "बहुत ज़्यादा कोशिशें। कुछ मिनट रुककर फिर कोशिश करें।",
                "signin": "रिव्यू भेजने के लिए फिर से साइन इन करें।",
                "generic": "आपका रिव्यू नहीं भेजा जा सका। कृपया फिर कोशिश करें।",
            },
        })
    } else {
        json!({
            "title": "Leave a review", "close": "Close", "delivered": "Delivered", "order": "Order #",
            "question": "How was it?", "questionHint": "Tap a star. A few words help other shoppers choose.",
            "rating": "Your rating", "star1": "{n} star", "starN": "{n} stars",
            "ratingNames": ["", "Poor", "Fair", "Okay", "Good", "Excellent"],
            "ratingValue": "{n} of 5 · {name}", "ratingNone": "No stars picked yet",
            "reviewTitle": "Title (optional)", "reviewTitlePlaceholder": "Sum it up in a few words",
            "body": "Your review", "bodyPlaceholder": "What did you like or not like?",
            "name": "Name shown with your review", "nameHint": "Shown as first name and last initial.",
            "photos": "Add photos (optional)", "photosLeft": "Add photos (up to {n} more)", "uploading": "Adding photo…",
            "removePhoto": "Remove photo", "cancel": "Cancel", "submit": "Submit review", "sending": "Sending…",
            "thanksLive": "Thanks! Your review is live", "thanksHeld": "Thanks! Your review shows once the shop approves it", "done": "Done",
            "errors": {
                "rating": "Pick 1 to 5 stars.",
                "body": "Write a few words about it.",
                "name": "Add the name to show with your review.",
                "title": "Shorten the title.",
                "photo": "That photo could not be added. Try a JPG, PNG or WebP picture.",
                "already": "You have already reviewed this item.",
                "not_bought": "You can review items from your delivered orders only.",
                "off": "Reviews are not open in this shop right now.",
                "limit": "You have sent a lot of reviews today. Try again tomorrow.",
                "busy": "Too many tries. Wait a few minutes and try again.",
                "signin": "Sign in again to send your review.",
                "generic": "Your review could not be sent. Please try again.",
            },
        })
    }
}

/// The items card, with the Reviews app's line under each item it offers (`reviews.items`).
fn items_html(o: &Json, reviews: &Json, hi: bool) -> String {
    let offered = arr(reviews, "items");
    let mut rows = String::new();
    for l in arr(o, "lines") {
        let extra = match offered.iter().find(|i| i["lineId"] == l["id"]) {
            Some(i) => review_extra(i, hi),
            None => String::new(),
        };
        let pic = match s(l, "imageUrl").filter(|u| !u.is_empty()) {
            Some(u) => format!("<div class=\"size-14 shrink-0 overflow-hidden rounded-ck bg-ck-soft sm:size-16\"><img src=\"{}\" alt=\"\" class=\"size-full! object-cover\"/></div>", esc(u)),
            None => String::new(),
        };
        let t = esc(s(l, "title").unwrap_or(""));
        let name = match s(l, "productHandle").filter(|h| !h.is_empty()) {
            Some(h) => format!("<a class=\"text-[0.9375rem] font-medium text-ck-ink! no-underline hover:underline\" href=\"/products/{}\">{t}</a>", esc(h)),
            None => format!("<span class=\"text-[0.9375rem] font-medium\">{t}</span>"),
        };
        let variant = match s(l, "variantTitle") {
            Some(v) if !v.is_empty() && v != "Default" => format!("<span class=\"text-[0.8125rem] text-ck-muted\">{}</span>", esc(v)),
            _ => String::new(),
        };
        rows.push_str(&format!(
            "<li class=\"flex gap-4 py-4 first:pt-0 last:pb-0\">{pic}<div class=\"flex min-w-0 flex-1 flex-col gap-1\">{name}{variant}<span class=\"text-[0.8125rem] text-ck-muted\">Qty {}<!-- --> × <!-- -->{}</span>{extra}</div><span class=\"text-[0.9375rem] font-medium tabular-nums\">{}</span></li>",
            n(l, "quantity"),
            money(n(l, "unitPricePaise")),
            money(n(l, "linePaise"))
        ));
    }
    format!("<section class=\"{}\" aria-labelledby=\"order-items\"><h2 id=\"order-items\" class=\"{}\">Items</h2><ul class=\"flex flex-col divide-y divide-ck-line\">{rows}</ul></section>", card(), title())
}

/// The address and payment card.
fn address_html(input: &Json) -> String {
    let o = &input["order"];
    let a = &o["address"];
    let payment = s(o, "payment").unwrap_or("");
    let label = s(o, "paymentMethod").and_then(|m| arr(input, "methods").iter().find(|x| s(x, "id") == Some(m))).and_then(|x| s(x, "label"));
    let mut out = format!("<section class=\"{}\" aria-labelledby=\"{}\">", card(), if a.is_object() { "order-address" } else { "order-payment" });
    if a.is_object() {
        let code = s(a, "stateCode").unwrap_or("");
        let state = super::super::thank_you::state_name_of(code).unwrap_or(code);
        let line2 = s(a, "line2").filter(|l| !l.is_empty()).map(|l| format!("<br/>{}", esc(l))).unwrap_or_default();
        out.push_str(&format!(
            "<div class=\"flex flex-col gap-2\"><h2 id=\"order-address\" class=\"{}\">Shipping address</h2><address class=\"text-[0.9375rem] leading-relaxed text-ck-muted not-italic\"><span class=\"text-ck-ink\">{}</span><br/>{}{line2}<br/>{}<!-- -->, <!-- -->{}<!-- --> <!-- -->{}<br/>{}</address></div>",
            title(),
            esc(s(a, "name").unwrap_or("")),
            esc(s(a, "line1").unwrap_or("")),
            esc(s(a, "city").unwrap_or("")),
            esc(state),
            esc(s(a, "pincode").unwrap_or("")),
            esc(s(a, "phone").unwrap_or(""))
        ));
    }
    let shown = label.unwrap_or(payment_label(payment));
    let extra = match label {
        Some(l) if l != payment_label(payment) => format!("<span class=\"text-ck-muted\"> · <!-- -->{}</span>", payment_label(payment)),
        _ => String::new(),
    };
    let email = s(o, "email").filter(|e| !e.is_empty()).map(|e| format!("<p class=\"text-[0.8125rem] break-all text-ck-muted\">{}</p>", esc(e))).unwrap_or_default();
    out.push_str(&format!(
        "<div class=\"flex flex-col gap-1.5 {}\"><h2 id=\"order-payment\" class=\"{}\">Payment</h2><p class=\"text-[0.9375rem]\">{}{extra}</p>{email}</div></section>",
        if a.is_object() { "border-t border-ck-line pt-4" } else { "" },
        if a.is_object() { format!("{} text-[0.9375rem]!", title()) } else { title() },
        esc(shown)
    ));
    out
}

fn query_value<'a>(input: &'a Json, k: &str) -> Option<&'a str> {
    input["query"].get(k).and_then(Json::as_str)
}

/// Where the account page's "Pay balance" posts: `payBalanceAction` for the signed-in owner
/// (React's form is that server action with the order number and view token sealed in).
pub const BALANCE_ACTION: &str = "/theme-actions/balance-pay";

/// `balanceView` (`lib/preorder.ts`) over the order row the page reads when `balanceDuePaise > 0`
/// (`balanceOrder`) and the store's pre-order rules (`preorder`, `storePreorderPolicy`):
/// owed, paid up front, the pay-by day and the non-refundable days. None when nothing is owed.
fn balance_view(input: &Json) -> Result<Option<(i64, i64, Option<DateTime<Utc>>, Option<i64>)>, &'static str> {
    let raw = &input["balanceOrder"];
    if n(&input["order"], "balanceDuePaise") <= 0 || !raw.is_object() {
        return Ok(None);
    }
    // `o.checkoutPaidAt ? balanceOwed(o) : 0`
    let status = s(raw, "status").unwrap_or("");
    let owed = if raw["checkoutPaidAt"].is_null() || status == "cancelled" || status == "draft" || !raw["balancePaidAt"].is_null() {
        0
    } else {
        n(raw, "balanceDuePaise").max(0)
    };
    if owed <= 0 {
        return Ok(None);
    }
    // An order edit's balance (no deposit) follows none of the pre-order deadlines or deposit rules.
    let deposit = !raw["depositPaise"].is_null();
    let (unpaid, days) = super::super::main_product::load::preorder_balance_rules(Some(&input["preorder"]));
    // `balancePayBy`: the request plus `payWithinDays`, unless the store does nothing about it.
    let pay_by = match &raw["balanceRequestedAt"] {
        Json::Null => None,
        v => {
            let at = instant(v).ok_or("account-order:date")?;
            (deposit && unpaid != "none").then(|| at + chrono::Duration::days(days))
        }
    };
    let non_refundable = (deposit && unpaid == "cancel_keep").then_some(days);
    Ok(Some((owed, n(raw, "totalPaise") - owed, pay_by, non_refundable)))
}

/// `BalanceDue` (`components/checkout/balance-due.tsx`) with no open transfer (the account page
/// passes no session): paid, owed, the pay-by day, the deposit rule and "Pay balance".
fn balance_html(input: &Json, tz: Tz) -> Result<String, &'static str> {
    let Some((owed, paid, pay_by, non_refundable)) = balance_view(input)? else { return Ok(String::new()) };
    let owed = money(owed);
    let pay_by = pay_by.map(|d| format!("<p class=\"text-small\">Please pay by {}.</p>", account_date(d, tz))).unwrap_or_default();
    let non_refundable = non_refundable
        .filter(|d| *d != 0)
        .map(|d| format!("<p class=\"text-small\">The deposit is non-refundable if the balance is not paid within {d} days of our request.</p>"))
        .unwrap_or_default();
    Ok(format!(
        "<section class=\"cart-summary balance-due\" aria-labelledby=\"balance-due-heading\"><h2 id=\"balance-due-heading\" class=\"cart-summary__heading h4\">Balance due</h2><div class=\"cart-summary__row\"><span>Paid up front: {}</span></div><div class=\"cart-summary__row cart-summary__row--total\"><span>Balance due: {owed}</span></div>{pay_by}{non_refundable}<form action=\"{BALANCE_ACTION}\" method=\"post\"><input type=\"hidden\" name=\"number\" value=\"{}\"/><button type=\"submit\" class=\"btn btn--primary\">Pay balance {owed}</button></form></section>",
        money(paid),
        n(&input["order"], "number")
    ))
}

/// Why Next must draw this input once it is loaded (the parts only React or a write can do).
/// Nothing left on this page needs React; loader-time hand-backs (unsure values, links) come
/// back from `load`.
pub fn hand_back(_input: &Json) -> Option<&'static str> {
    None
}

/// The page inside the layout's `<main>`.
/// The "Documents" card: links installed apps add (the GST invoices app's signed downloads).
fn documents_html(input: &Json) -> String {
    let links = input.get("links").and_then(Json::as_array).map(Vec::as_slice).unwrap_or(&[]);
    if links.is_empty() {
        return String::new();
    }
    let rows: String = links
        .iter()
        .map(|l| {
            format!(
                "<li><a href=\"{}\" class=\"{CK_BUTTON_SECONDARY} w-full\">{}{}</a></li>",
                esc(l.get("url").and_then(Json::as_str).unwrap_or("")),
                icon("download", "size-4"),
                esc(l.get("label").and_then(Json::as_str).unwrap_or(""))
            )
        })
        .collect();
    format!("<section class=\"{}\" aria-labelledby=\"order-documents\"><h2 id=\"order-documents\" class=\"{}\">Documents</h2><ul class=\"flex flex-col gap-2\">{rows}</ul></section>", card(), title())
}

pub fn main_html(input: &Json, style: &str) -> Result<String, &'static str> {
    if let Some(why) = hand_back(input) {
        return Err(why);
    }
    // An exchanged or claimed item reached the shopper first: its way back is not a failed
    // delivery (`shown`: `OrderDetail` reads the order as delivered).
    let asked = !arr(&input["aftercare"], "requests").is_empty();
    let shown;
    let o = if asked && s(&input["order"], "shipment") == Some("rto") {
        let mut copy = input["order"].clone();
        copy["shipment"] = json!("delivered");
        shown = copy;
        &shown
    } else {
        &input["order"]
    };
    let tz: Tz = s(input, "timeZone").unwrap_or("Asia/Kolkata").parse().map_err(|_| "account-order:time-zone")?;
    let number = n(o, "number");
    let status = s(o, "status").unwrap_or("");
    let shipment = s(o, "shipment").unwrap_or("");
    let payment = s(o, "payment").unwrap_or("");
    let placed = instant(&o["placedAt"]).ok_or("account-order:date")?;
    let state_pill = if status == "cancelled" {
        pill("Cancelled", "bad")
    } else {
        pill(shipment_label(shipment), match shipment {
            "delivered" => "good",
            "rto" | "cancelled" => "bad",
            _ => "neutral",
        })
    };
    let pay_pill = if !(status == "cancelled" && (payment == "pending" || payment == "cod")) {
        pill(payment_label(payment), if payment == "paid" { "good" } else if payment == "failed" { "bad" } else { "neutral" })
    } else {
        String::new()
    };
    let buy_again = if arr(o, "lines").iter().any(|l| l["purchasable"] == true) {
        format!(
            "<form action=\"{REORDER_ACTION}\" method=\"post\"><input type=\"hidden\" name=\"number\" value=\"{number}\"/><button type=\"submit\" class=\"{CK_BUTTON_SECONDARY} w-full sm:w-auto\">{}Buy again</button></form>",
            icon("refresh", "size-4")
        )
    } else {
        String::new()
    };
    let reorder_none = if query_value(input, "reorder") == Some("none") {
        "<p class=\"text-[0.9375rem] text-ck-danger\" role=\"status\">None of these items can be bought right now.</p>"
    } else {
        ""
    };
    let notice = if status == "cancelled" {
        "<div class=\"rounded-ck border border-ck-line bg-ck-soft px-4 py-3\" role=\"note\"><p class=\"text-[0.9375rem] font-medium text-ck-ink\">This order was cancelled</p><p class=\"text-[0.8125rem] text-ck-muted\">If you paid online, the refund goes back the way you paid within 5–7 working days.</p></div>".to_string()
    } else if shipment == "rto" {
        format!("<div class=\"flex gap-3 rounded-ck border border-ck-danger/40 bg-ck-danger-soft px-4 py-3 text-ck-danger\" role=\"alert\">{}<div class=\"flex flex-col gap-0.5\"><p class=\"text-[0.9375rem] font-medium\">Delivery failed</p><p class=\"text-[0.8125rem]\">The courier could not deliver it, so the parcel is on its way back to us. Message us to send it again.</p></div></div>", icon("alert", "mt-0.5! size-4"))
    } else {
        String::new()
    };
    let help = blocks(input, tz);
    let panel = !help.is_empty();
    let just_sent = query_value(input, "return") == Some("sent");
    // With no actions column and no requests the returns card keeps its window line; a return so
    // far always shows the list.
    let has_return = arr(&input["returns"], "returns").iter().any(|r| s(r, "kind") == Some("return"));
    let plain = (!panel && !asked) || just_sent || has_return;
    let requests = if asked { requests_card(input, tz) } else { String::new() };
    let returns = if plain { returns_card(input, just_sent, panel || asked, tz) } else { String::new() };
    let returns = format!("{requests}{returns}");
    let left = format!(
        "<section class=\"{}\" aria-labelledby=\"order-tracking\"><h2 id=\"order-tracking\" class=\"{}\">Tracking</h2>{}{}</section>{}{}{}{}{}{returns}",
        card(),
        title(),
        steps_html(o),
        tracking_html(o, tz)?,
        parcels_html(o)?,
        items_html(o, &input["reviews"], hindi(input)),
        balance_html(input, tz)?,
        summary_html(o)?,
        if panel { help_html(&help) } else { String::new() }
    );
    let page = format!(
        "<div class=\"flex flex-col gap-4 sm:gap-6\"><div class=\"flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between {CK_LIFT}\"><div class=\"flex flex-col gap-1.5\"><a class=\"{ACCOUNT_LINK} -my-2 self-start text-ck-muted!\" href=\"/account\">{}All orders</a><div class=\"flex flex-wrap items-center gap-x-3 gap-y-1.5\"><h1 class=\"{HEADING} {ACCOUNT_TITLE_CLASS}\">Order #{number}</h1>{state_pill}{pay_pill}</div><p class=\"text-[0.875rem] text-ck-muted\">Placed on {}</p></div>{buy_again}</div>{reorder_none}{notice}<div class=\"grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]\"><div class=\"flex flex-col gap-4 sm:gap-6\">{left}</div><div class=\"flex flex-col gap-4 sm:gap-6\">{}</div></div></div>",
        icon("back", "size-3.5"),
        account_date(placed, tz),
        format!("{}{}", address_html(input), documents_html(input))
    );
    let me = &input["me"];
    let email = s(me, "email").or(s(me, "phone")).unwrap_or("");
    let nav = nav_for(email, s(me, "name"), input["loyalty"]["account"] == true, &format!("/account/orders/{number}"));
    Ok(super::frame_html(style, &nav, &page))
}

/// The line pictures React hoists into the head, once each, in page order.
pub fn preloads(input: &Json) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for l in arr(&input["order"], "lines") {
        if let Some(u) = s(l, "imageUrl").filter(|u| !u.is_empty()) {
            if !out.iter().any(|x| x == u) {
                out.push(u.to_string());
            }
        }
    }
    out
}

// ---- Data ----

/// What the store row gives the page.
pub struct StoreBits<'a> {
    pub preferences: &'a Json,
    pub installed: &'a [String],
    /// The market's language (`x-market-locale`).
    pub locale: Option<&'a str>,
}

/// `UNFULFILLED_STATUSES`: units still to pack.
const UNFULFILLED: [&str; 2] = ["unfulfilled", "partially_fulfilled"];

/// `shopperOrderActions` (`order/shopper-self-service.ts`): `selfServiceFacts` read as the
/// core reads them, then `selfServiceState` with the store's switches.
async fn self_service_state(tx: &Tx<'_>, id: Uuid, policy: &Policy) -> Result<Json, AnyErr> {
    let rows = tx
        .query(
            "select o.status::text, o.fulfillment_status::text, o.payment_status::text, o.imported_from is not null, \
             coalesce(o.balance_due_paise, 0) > 0 or coalesce(o.deposit_paise, 0) > 0, a.id is not null and a.country is distinct from 'IN', \
             exists (select 1 from shipment s where s.order_id = o.id and s.status <> 'cancelled'), \
             exists (select 1 from order_line l where l.order_id = o.id and l.preorder), \
             exists (select 1 from fulfillment_order f where f.order_id = o.id and f.held_at is not null and f.hold_code = 'customer_request' and starts_with(f.hold_reason, 'Customer asked to cancel')) \
             from \"order\" o left join address a on a.id = o.shipping_address_id where o.id = $1",
            &[&id],
        )
        .await?;
    let Some(r) = rows.first() else { return Ok(Json::Null) };
    let (status, fulfillment, payment): (String, String, String) = (r.get(0), r.get(1), r.get(2));
    let (imported, deposit, abroad, booked, preorder_line, requested): (bool, bool, bool, bool, bool, bool) = (r.get(3), r.get(4), r.get(5), r.get(6), r.get(7), r.get(8));
    let common = if status != "open" || imported {
        "closed"
    } else if fulfillment != "unfulfilled" || booked {
        "shipped"
    } else if preorder_line || deposit {
        "preorder"
    } else {
        "ok"
    };
    // `cancelsWithoutRefund`: worked here, open and nothing packed, no money held.
    let unshipped = status == "open" && UNFULFILLED.contains(&fulfillment.as_str());
    let mode = if !imported && unshipped && (payment == "unpaid" || payment == "refunded") { "now" } else { "request" };
    let cancel = if !policy.self_cancel {
        "off"
    } else if common != "ok" {
        common
    } else if requested {
        "requested"
    } else {
        "ok"
    };
    let address = if !policy.self_address {
        "off"
    } else if common != "ok" {
        common
    } else if requested {
        "requested"
    } else if abroad {
        "abroad"
    } else {
        "ok"
    };
    Ok(json!({ "cancel": { "why": cancel, "mode": mode }, "address": { "why": address } }))
}

/// `orderReviews`: each item of a delivered order the shopper can review, with the stars of the
/// review they already wrote for its product (by their account or their email, as
/// `buyerReviews` matches), plus what the sheet needs (`maxPhotos`, the name to prefill).
async fn order_reviews(tx: &Tx<'_>, me: Uuid, email: Option<&str>, lines: &[Json], known_name: &str) -> Result<Json, AnyErr> {
    let variants: Vec<Uuid> = lines.iter().filter_map(|l| l["variantId"].as_str().and_then(|v| v.parse().ok())).collect();
    let products: Vec<(Uuid, Uuid)> = if variants.is_empty() {
        vec![]
    } else {
        tx.query("select id, product_id from variant where id = any($1)", &[&variants]).await?.iter().map(|r| (r.get(0), r.get(1))).collect()
    };
    let ids: Vec<Uuid> = products.iter().map(|(_, p)| *p).collect();
    let email = email.map(|e| e.trim().to_lowercase()).filter(|e| !e.is_empty());
    let mut done: Vec<(Uuid, i32)> = vec![];
    if !ids.is_empty() {
        for r in tx
            .query(
                "select product_id, rating from review where product_id = any($1) and (customer_id = $2 or ($3::text is not null and lower(reviewer_email) = $3))",
                &[&ids, &me, &email],
            )
            .await?
        {
            let p: Option<Uuid> = r.get(0);
            if let Some(p) = p.filter(|p| !done.iter().any(|(d, _)| d == p)) {
                done.push((p, r.get(1)));
            }
        }
    }
    let mut items = vec![];
    for l in lines {
        let Some(product) = l["variantId"].as_str().and_then(|v| v.parse::<Uuid>().ok()).and_then(|v| products.iter().find(|(x, _)| *x == v).map(|(_, p)| *p)) else { continue };
        let rating = done.iter().find(|(p, _)| *p == product).map(|(_, r)| *r);
        // An archived product has no page to show a review on: no button.
        if l["productHandle"].as_str().is_none_or(str::is_empty) && rating.is_none() {
            continue;
        }
        items.push(json!({ "lineId": l["id"], "productId": product.to_string(), "reviewed": rating }));
    }
    Ok(json!({ "items": items, "maxPhotos": 5, "knownName": known_name }))
}

fn iso(d: DateTime<Utc>) -> String {
    d.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// The order page's input for the signed-in shopper, or why Next draws it.
pub async fn load(tx: &Tx<'_>, secret: &str, shopper: Option<&CustomerData>, number: i64, query: &str, store: &StoreBits<'_>, theme: &Json) -> Result<Result<(Json, String), &'static str>, AnyErr> {
    let Some(me) = shopper else { return Ok(Err("account-order:signed-out")) };
    // `getCustomerOrder`: this number, this customer, not a draft.
    let rows = tx
        .query(
            "select id, number::int8, placed_at, status::text, payment_status::text, fulfillment_status::text, total_paise::int8, payment_method, \
             checkout_paid_at is not null, subtotal_paise::int8, shipping_paise::int8, discount_paise::int8, coalesce(discount_code, discount_label), \
             payment_adjustment_paise::int8, payment_adjustment_label, tax_breakdown, coalesce(balance_due_paise, 0)::int8, balance_paid_at is not null, \
             email, phone, shipping_address_id \
             from \"order\" where store_id = $1 and number = $2 and customer_id = $3 and status <> 'draft'",
            &[&tx.store, &(number as i32), &me.id],
        )
        .await?;
    let Some(r) = rows.first() else { return Ok(Err("account-order:not-found")) };
    let id: Uuid = r.get(0);
    let status: String = r.get(3);
    let fulfillment: String = r.get(5);
    let method: Option<String> = r.get(7);
    let checkout_paid: bool = r.get(8);
    // `balanceOwed` once the deposit is in.
    let owed = if checkout_paid && status != "cancelled" && !r.get::<_, bool>(17) { r.get::<_, i64>(16).max(0) } else { 0 };
    let latest = tx
        .query(
            "select provider, status::text from payment where order_id = $1 and provider not in ('gift_card', 'store_credit') order by attempt desc limit 1",
            &[&id],
        )
        .await?;
    let latest = latest.first().map(|p| (p.get::<_, String>(0), p.get::<_, String>(1)));
    let payment = super::shopper_payment(&r.get::<_, String>(4), checkout_paid, method.as_deref(), latest.as_ref().map(|(a, b)| (a.as_str(), b.as_str())));
    let own_ship = tx.query("select status::text from shipment where order_id = $1 order by created_at desc limit 1", &[&id]).await?;
    let shipment = super::shipment_state(&fulfillment, own_ship.first().map(|s| s.get::<_, String>(0)).as_deref());
    // The lines, each with the variant's picture else its product's first.
    let line_rows = tx
        .query(
            "select l.id, l.variant_id, l.title, l.variant_title, l.quantity::int8, l.unit_price_paise::int8, v.product_id, p.handle, p.status::text, \
             v.archived_at is not null, m.url from order_line l join variant v on v.id = l.variant_id join product p on p.id = v.product_id \
             left join media m on m.id = v.media_id where l.order_id = $1 order by l.id asc",
            &[&id],
        )
        .await?;
    let mut products: Vec<Uuid> = line_rows.iter().map(|l| l.get::<_, Uuid>(6)).collect();
    products.dedup();
    let images: Vec<(Uuid, String)> = if products.is_empty() {
        vec![]
    } else {
        tx.query(
            "select pm.product_id, m.url from product_media pm join media m on m.id = pm.media_id where pm.product_id = any($1) order by pm.position asc",
            &[&products],
        )
        .await?
        .iter()
        .map(|x| (x.get(0), x.get(1)))
        .collect()
    };
    let lines: Vec<Json> = line_rows
        .iter()
        .map(|l| {
            let product: Uuid = l.get(6);
            let active = l.get::<_, String>(8) == "active";
            let (q, unit): (i64, i64) = (l.get(4), l.get(5));
            json!({
                "id": l.get::<_, Uuid>(0).to_string(),
                "variantId": l.get::<_, Uuid>(1).to_string(),
                "productHandle": if active { Json::String(l.get(7)) } else { Json::Null },
                "title": l.get::<_, Option<String>>(2).unwrap_or_default(),
                "variantTitle": l.get::<_, Option<String>>(3),
                "quantity": q,
                "unitPricePaise": unit,
                "linePaise": q * unit,
                "imageUrl": l.get::<_, Option<String>>(10).or_else(|| images.iter().find(|(p, _)| *p == product).map(|(_, u)| u.clone())),
                "purchasable": active && !l.get::<_, bool>(9),
            })
        })
        .collect();
    let address_id: Option<Uuid> = r.get(20);
    let address = match address_id {
        Some(a) => tx
            .query("select name, line1, line2, city, state_code, pincode, phone from address where id = $1", &[&a])
            .await?
            .first()
            .map(|a| json!({ "name": a.get::<_, String>(0), "line1": a.get::<_, String>(1), "line2": a.get::<_, Option<String>>(2), "city": a.get::<_, String>(3), "stateCode": a.get::<_, String>(4), "pincode": a.get::<_, String>(5), "phone": a.get::<_, String>(6) }))
            .unwrap_or(Json::Null),
        None => Json::Null,
    };
    // Its own parcel, or the box it went in with another of the shopper's orders (`carriesOrder`).
    let ship = tx
        .query(
            "select s.waybill, s.provider, s.tracking_url, s.tracking from shipment s where (s.order_id = $1 or exists (select 1 from shipment_shared_order sso where sso.shipment_id = s.id and sso.order_id = $1)) order by s.created_at desc limit 1",
            &[&id],
        )
        .await?;
    let tracking = match ship.first() {
        Some(t) => {
            let raw: Option<Json> = t.get(3);
            let raw = raw.unwrap_or(Json::Null);
            let url: Option<String> = t.get::<_, Option<String>>(2).or_else(|| raw.get("trackingUrl").and_then(Json::as_str).map(str::to_string));
            let expected = match raw.get("expectedDate") {
                None | Some(Json::Null) => None,
                Some(Json::String(d)) => match calendar_day(d) {
                    Ok(v) => v,
                    Err(why) => return Ok(Err(why)),
                },
                Some(_) => None,
            };
            let mut events: Vec<Json> = raw.get("events").and_then(Json::as_array).cloned().unwrap_or_default();
            events.reverse();
            json!({ "waybill": t.get::<_, String>(0), "provider": t.get::<_, String>(1), "trackingUrl": url, "expectedDate": expected, "events": events })
        }
        None => Json::Null,
    };
    let breakdown: Option<Json> = r.get(15);
    let gst = match breakdown {
        Some(g) if g.is_object() && g.get("taxPaise").is_some_and(Json::is_number) => g,
        _ => Json::Null,
    };
    let order = json!({
        "id": id.to_string(),
        "number": r.get::<_, i64>(1),
        "placedAt": iso(r.get(2)),
        "status": status,
        "fulfillmentStatus": fulfillment,
        "payment": payment,
        "shipment": shipment,
        "totalPaise": r.get::<_, i64>(6),
        "subtotalPaise": r.get::<_, i64>(9),
        "shippingPaise": r.get::<_, i64>(10),
        "discountPaise": r.get::<_, i64>(11),
        "discountLabel": r.get::<_, Option<String>>(12),
        "paymentAdjustmentPaise": r.get::<_, i64>(13),
        "paymentAdjustmentLabel": r.get::<_, Option<String>>(14),
        "gst": gst,
        "paymentMethod": method,
        "balanceDuePaise": owed,
        "parcels": super::super::thank_you::load::parcel_views(tx, id).await?,
        "email": r.get::<_, Option<String>>(18),
        "phone": r.get::<_, Option<String>>(19),
        "address": address,
        "lines": lines,
        "tracking": tracking,
    });
    // A deposit pre-order with its balance still owed: the page reads the order row and the
    // store's pre-order rules for `balanceView` (`BalanceDue`).
    let (balance_order, preorder) = if owed > 0 {
        let b = tx
            .query(
                "select o.total_paise::int8, o.checkout_paid_at, o.status::text, o.balance_due_paise::int8, o.balance_paid_at, o.deposit_paise::int8, o.balance_requested_at, \
                 (select preorder from store where id = o.store_id) from \"order\" o where o.id = $1",
                &[&id],
            )
            .await?;
        match b.first() {
            Some(b) => {
                let at = |i: usize| b.get::<_, Option<DateTime<Utc>>>(i).map(iso);
                (
                    json!({
                        "totalPaise": b.get::<_, i64>(0),
                        "checkoutPaidAt": at(1),
                        "status": b.get::<_, String>(2),
                        "balanceDuePaise": b.get::<_, Option<i64>>(3),
                        "balancePaidAt": at(4),
                        "depositPaise": b.get::<_, Option<i64>>(5),
                        "balanceRequestedAt": at(6),
                    }),
                    b.get::<_, Option<Json>>(7).unwrap_or(Json::Null),
                )
            }
            None => (Json::Null, Json::Null),
        }
    } else {
        (Json::Null, Json::Null)
    };
    // The Reviews app's "Leave a review" (`orderReviews`: a delivered order not cancelled).
    let reviews = if store.installed.iter().any(|a| a == "reviews") && status != "cancelled" && shipment == "delivered" {
        let email = me.email.clone().or_else(|| order["email"].as_str().map(str::to_string));
        let known = me.name.clone().or_else(|| order["address"]["name"].as_str().map(str::to_string)).unwrap_or_default();
        order_reviews(tx, me.id, email.as_deref(), order["lines"].as_array().map(Vec::as_slice).unwrap_or(&[]), &known).await?
    } else {
        Json::Null
    };
    // Links installed apps add (`getRegistries().orderLinks`), as the thank-you page checks them.
    if store.installed.iter().any(|a| a == "affiliates") && super::super::thank_you::load::affiliate_invites_on(tx).await? {
        return Ok(Err("account-order:order-links"));
    }
    let mut links: Vec<Json> = vec![];
    if store.installed.iter().any(|a| a == "gst-invoices") {
        match super::super::thank_you::load::gst_links(tx, secret, id).await? {
            Some(l) => links = l,
            None => return Ok(Err("account-order:order-links")),
        }
    }
    let returns_raw: Option<Json> = tx.query("select returns from store where id = $1", &[&tx.store]).await?.first().and_then(|r| r.get(0));
    let policy: Policy = match warranty::parse_policy(returns_raw.as_ref()) {
        Ok(p) => p,
        Err(u) => return Ok(Err(u.0)),
    };
    // Cancel / Change address (`shopperOrderActions`).
    let self_service = self_service_state(tx, id, &policy).await?;
    let kinds: Vec<String> = tx.query("select distinct kind from return_request where order_id = $1", &[&id]).await?.iter().map(|k| k.get(0)).collect();
    // `orderAftercare`'s `has`: an exchange or a claim on this order.
    let has_requests = kinds.iter().any(|k| k == "exchange" || k == "warranty");
    let requests = if has_requests { shopper_requests(tx, id).await? } else { vec![] };
    let returns = if kinds.iter().any(|k| k == "return") { return_views(tx, id, order["lines"].as_array().map(Vec::as_slice).unwrap_or(&[])).await? } else { vec![] };
    let now = Utc::now();
    let after = match warranty::load(tx, &policy, id, now).await? {
        Ok(a) => a,
        Err(u) => return Ok(Err(u.0)),
    };
    // The store's checkout methods, for the payment's label (`storeCheckoutMethods`, as a shopper).
    let wtx = crate::actions::db::WTx::over(tx.client(), tx.store);
    let inputs = crate::actions::checkout::methods::read_inputs(&wtx, tx.store, false).await?;
    let methods = match crate::actions::checkout::methods::checkout_methods(&inputs, None, secret) {
        crate::actions::checkout::methods::Methods::Answer(j) => serde_json::from_str::<Json>(&j.stringify()).unwrap_or(Json::Null),
        crate::actions::checkout::methods::Methods::Fallback(_) => return Ok(Err("account-order:methods")),
    };
    let methods: Vec<Json> = methods.as_array().map(|a| a.iter().map(|m| json!({ "id": m["id"], "label": m["label"] })).collect()).unwrap_or_default();
    let branding = match frame::look_branding(store.preferences, theme) {
        Ok(b) => b,
        Err(why) => return Ok(Err(if why == "account:branding" { "account-order:branding" } else { "account-order:theme-colour" })),
    };
    let tz_rows = tx.query("select timezone from store where id = $1", &[&tx.store]).await?;
    let tz_name: String = tz_rows.first().map(|r| r.get(0)).unwrap_or_else(|| "Asia/Kolkata".to_string());
    if tz_name.parse::<Tz>().is_err() {
        return Ok(Err("account-order:time-zone"));
    }
    let points_nav = if store.installed.iter().any(|a| a == "loyalty") {
        let raw = tx.query("select apps -> 'settings' -> 'loyalty' from store where id = $1", &[&tx.store]).await?;
        let raw: Option<Json> = raw.first().and_then(|r| r.get(0));
        super::loyalty::settings(raw.as_ref()).account
    } else {
        false
    };
    let e = &after.eligibility;
    let mut q = serde_json::Map::new();
    // `searchParams`: a key given twice is an array, which `=== 'none'` / `=== 'sent'` never match.
    for (k, v) in form_urlencoded::parse(query.trim_start_matches('?').as_bytes()) {
        if k == "reorder" || k == "return" {
            let twice = q.contains_key(k.as_ref());
            q.insert(k.into_owned(), if twice { Json::Array(vec![]) } else { Json::String(v.into_owned()) });
        }
    }
    let input = json!({
        "links": links,
        "query": q,
        "me": { "id": me.id.to_string(), "email": me.email, "name": me.name, "phone": me.phone },
        "timeZone": tz_name,
        "order": order,
        "methods": methods,
        "returns": {
            "policy": { "enabled": policy.enabled, "exchanges": policy.exchanges, "warranty": { "enabled": policy.warranty.enabled } },
            "eligibility": { "open": e.open, "why": e.why, "closesAt": e.closes_at.map(iso), "daysLeft": e.days_left },
            "returns": returns,
        },
        // `orderAftercare`: null when the shop takes neither exchanges nor claims and the order has none.
        "aftercare": if policy.exchanges || policy.warranty.enabled || has_requests {
            json!({
                "exchange": after.exchange.as_ref().map(|x| json!({ "why": x.why, "closesAt": x.closes_at.map(iso) })),
                "cover": after.cover.as_ref().map(|c| json!({ "open": c.open, "lines": c.lines.iter().map(|l| json!({ "endsAt": l.ends_at.map(iso), "covered": l.covered, "claimable": l.claimable })).collect::<Vec<_>>() })),
                "requests": requests,
            })
        } else {
            Json::Null
        },
        "selfService": self_service,
        "balanceOrder": balance_order,
        "preorder": preorder,
        "loyalty": { "account": points_nav },
        "reviews": reviews,
        // The market's language (`x-market-locale`): only "Leave a review" reads it.
        "locale": store.locale,
    });
    if let Some(why) = hand_back(&input) {
        return Ok(Err(why));
    }
    Ok(Ok((input, frame::branding_style(&branding))))
}

/// `calendarDayOf(raw)` for the stored expected day: `YYYY-MM-DD` as is, a day JS would read
/// another way hands back, anything else is no day.
fn calendar_day(raw: &str) -> Result<Option<String>, &'static str> {
    let t = raw.trim();
    let b = t.as_bytes();
    let plain = b.len() == 10 && b[4] == b'-' && b[7] == b'-' && t.bytes().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    if plain {
        return Ok(NaiveDate::parse_from_str(t, "%Y-%m-%d").ok().map(|d| d.format("%Y-%m-%d").to_string()));
    }
    // A day first ("30-11-2026"), a time after the day, a zone: `calendarDayOf`'s other readings.
    if t.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        return Err("account-order:date");
    }
    Ok(None)
}

/// `shopperRequests` (`returns/shopper-aftercare.ts`): the order's exchanges and warranty claims,
/// newest first, with the fields `RequestsCard` reads. `offer` is set only while it waits for the
/// shopper (`offer && status === 'requested' && !offer.answer`).
async fn shopper_requests(tx: &Tx<'_>, order: Uuid) -> Result<Vec<Json>, AnyErr> {
    let rows = tx
        .query(
            "select id, number::int8, kind, status, requested_at, offer from return_request \
             where store_id = $1 and order_id = $2 and kind in ('exchange', 'warranty') order by requested_at desc",
            &[&tx.store, &order],
        )
        .await?;
    Ok(rows
        .iter()
        .map(|r| {
            let number: i64 = r.get(1);
            let kind: String = r.get(2);
            let status: String = r.get(3);
            let offer: Option<Json> = r.get(5);
            // JavaScript truthiness, for `offer && ... && !offer.answer`.
            let truthy = |v: Option<&Json>| match v {
                None | Some(Json::Null) | Some(Json::Bool(false)) => false,
                Some(Json::String(a)) => !a.is_empty(),
                Some(Json::Number(x)) => x.as_f64().is_some_and(|f| f != 0.0),
                Some(_) => true,
            };
            let waiting = offer
                .as_ref()
                .filter(|o| truthy(Some(o)) && status == "requested" && !truthy(o.get("answer")))
                .map(|o| json!({ "choice": o.get("choice").cloned().unwrap_or(Json::Null) }));
            json!({
                "id": r.get::<_, Uuid>(0).to_string(),
                "number": number,
                "label": format!("R-{number}"),
                "kind": if kind == "warranty" { "warranty" } else { "exchange" },
                "status": status,
                "requestedAt": iso(r.get(4)),
                "offer": waiting,
            })
        })
        .collect())
}

/// `returnsWithLines` for one order: its returns newest first, each with the order lines it sends back.
async fn return_views(tx: &Tx<'_>, order: Uuid, lines: &[Json]) -> Result<Vec<Json>, AnyErr> {
    let rows = tx
        .query(
            "select id, number::int8, kind, status, resolution, refund_amount_paise::int8, decision_note, pickup_method, pickup_waybill, \
             requested_at, approved_at, rejected_at, pickup_arranged_at, received_at, resolved_at \
             from return_request where order_id = $1 order by requested_at desc",
            &[&order],
        )
        .await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let line_rows = tx
        .query("select id, return_request_id, order_line_id, quantity::int8 from return_request_line where return_request_id = any($1)", &[&ids])
        .await?;
    let ts = |r: &tokio_postgres::Row, i: usize| r.get::<_, Option<DateTime<Utc>>>(i).map(iso);
    Ok(rows
        .iter()
        .map(|r| {
            let rid: Uuid = r.get(0);
            let mine: Vec<Json> = line_rows
                .iter()
                .filter(|l| l.get::<_, Uuid>(1) == rid)
                .filter_map(|l| {
                    let ol = l.get::<_, Uuid>(2).to_string();
                    lines.iter().find(|x| s(x, "id") == Some(ol.as_str())).map(|x| {
                        json!({ "returnLineId": l.get::<_, Uuid>(0).to_string(), "title": x["title"], "variantTitle": x["variantTitle"], "returnQuantity": l.get::<_, i64>(3) })
                    })
                })
                .collect();
            json!({
                "id": rid.to_string(),
                "label": format!("R-{}", r.get::<_, i64>(1)),
                "kind": r.get::<_, String>(2),
                "status": r.get::<_, String>(3),
                "resolution": r.get::<_, Option<String>>(4),
                "refundAmountPaise": r.get::<_, Option<i64>>(5),
                "decisionNote": r.get::<_, Option<String>>(6),
                "pickupMethod": r.get::<_, Option<String>>(7),
                "pickupWaybill": r.get::<_, Option<String>>(8),
                "requestedAt": ts(r, 9),
                "approvedAt": ts(r, 10),
                "rejectedAt": ts(r, 11),
                "pickupArrangedAt": ts(r, 12),
                "receivedAt": ts(r, 13),
                "resolvedAt": ts(r, 14),
                "lines": mine,
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("testdata/account_order_cases.json");
    const REACT_ACTION: &str = "action=\"javascript:throw new Error(&#x27;React form unexpectedly submitted.&#x27;)\"";

    /// React's page with its hoisted preloads and form-replay script taken off, and its
    /// server-action forms (Pay balance, Buy again, Sign out) written as Rust writes them.
    fn react(html: &str, number: i64) -> (String, Vec<String>) {
        let mut rest = html;
        let mut preloads = Vec::new();
        while let Some(tail) = rest.strip_prefix("<link rel=\"preload\" as=\"image\" href=\"") {
            let end = tail.find("\"/>").unwrap();
            preloads.push(tail[..end].replace("&amp;", "&"));
            rest = &tail[end + 3..];
        }
        let rest = match rest.find("<script>addEventListener(\"submit\"") {
            Some(at) => &rest[..at],
            None => rest,
        };
        let page = rest.replace(
            &format!("<form {REACT_ACTION}><button type=\"submit\" class=\"btn btn--primary\">Pay balance "),
            &format!("<form action=\"{BALANCE_ACTION}\" method=\"post\"><input type=\"hidden\" name=\"number\" value=\"{number}\"/><button type=\"submit\" class=\"btn btn--primary\">Pay balance "),
        );
        let page = page.replace(
            &format!("<form {REACT_ACTION}>"),
            &format!("<form action=\"{REORDER_ACTION}\" method=\"post\"><input type=\"hidden\" name=\"number\" value=\"{number}\"/>"),
        );
        (page.replace(REACT_ACTION, &format!("action=\"{}\" method=\"post\"", super::super::SIGN_OUT_ACTION)), preloads)
    }

    #[test]
    fn show_all_updates_script() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        for c in &cases {
            let js = tracking_script(c);
            if c["name"] == "tracking-seven-scans" {
                let js = js.expect("seven scans get the toggle");
                assert!(js.contains("Show all updates (7)") && js.contains("Left New Delhi") && js.contains("Picked up"));
                // The folded list is the page's own first five rows.
                let few = event_rows(&arr(&c["order"]["tracking"], "events")[..SHOWN_EVENTS], "Asia/Kolkata".parse().unwrap()).unwrap();
                assert!(c["html"].as_str().unwrap().contains(&few));
            } else {
                assert!(js.is_none(), "{}", c["name"]);
            }
        }
    }

    #[test]
    fn order_page_matches_react() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        assert!(cases.len() >= 10);
        for c in &cases {
            let name = c["name"].as_str().unwrap();
            let style = frame::branding_style(&frame::branding_of(Some(&c["branding"])).unwrap());
            let (want, want_preloads) = react(c["html"].as_str().unwrap(), c["order"]["number"].as_i64().unwrap());
            let got = main_html(c, &style).unwrap();
            if got != want {
                let at = got.bytes().zip(want.bytes()).take_while(|(x, y)| x == y).count();
                let from = at.saturating_sub(150);
                panic!("{name} differs at {at}:\n rust: {}\nreact: {}", &got[from..(at + 150).min(got.len())], &want[from..(at + 150).min(want.len())]);
            }
            assert_eq!(preloads(c), want_preloads, "{name}");
        }
    }

    #[test]
    fn balance_card() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        let find = |n: &str| cases.iter().find(|c| c["name"] == n).unwrap();
        let style = frame::branding_style(&frame::branding_of(Some(&find("balance-due-plain")["branding"])).unwrap());
        let html = main_html(find("balance-due-keeps-deposit"), &style).unwrap();
        assert!(html.contains(&format!("<form action=\"{BALANCE_ACTION}\" method=\"post\"><input type=\"hidden\" name=\"number\" value=\"2441\"/>")));
        assert!(html.contains("Please pay by 5 Jan 2027."));
        assert!(!main_html(find("balance-due-paid-meanwhile"), &style).unwrap().contains("balance-due"));
        // A stored request day Rust cannot read hands back.
        let mut odd = find("balance-due-keeps-deposit").clone();
        odd["balanceOrder"]["balanceRequestedAt"] = json!("soon");
        assert_eq!(main_html(&odd, &style), Err("account-order:date"));
    }

    #[test]
    fn cancel_form_script() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        let find = |n: &str| cases.iter().find(|c| c["name"] == n).unwrap();
        let js = script(find("cancel-open")).expect("Cancel can be used");
        assert!(js.contains("/theme-actions/order-cancel") && js.contains("straight away") && js.contains("cancel-reason-") && !js.contains("__DATA__"));
        assert!(script(find("cancel-open-returns-off")).unwrap().contains("within 1 to 2 days"));
        assert_eq!(script(find("cancel-requested")), None);
    }

    #[test]
    fn address_form_script() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        let find = |n: &str| cases.iter().find(|c| c["name"] == n).unwrap();
        let js = script(find("address-open")).expect("Change address can be used");
        assert!(js.contains("/theme-actions/order-address") && js.contains("function addressForm") && !js.contains("__DATA__") && !js.contains("__FORM__"));
        // React's open form: started from the parcel's address, its words, no default switch.
        assert!(js.contains("address-order-name") && js.contains("New delivery address") && js.contains("Keep this address"));
        assert!(js.contains("value=\\\"Asha Rao\\\"") && !js.contains("isDefault") && !js.contains("address-save"), "{js}");
        assert!(js.contains("\\u003coption value=\\\"KA\\\" selected=\\\"\\\"\\u003eKarnataka"));
        let both = script(find("address-and-cancel-open")).unwrap();
        assert!(both.contains("/theme-actions/order-cancel") && both.contains("/theme-actions/order-address"));
        assert!(!script(find("cancel-open")).unwrap().contains("order-address"));
    }

    #[test]
    fn review_sheet_script() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        let find = |n: &str| cases.iter().find(|c| c["name"] == n).unwrap();
        let js = script(find("reviews-mixed")).expect("a review to leave");
        // Only the item still to review, with what the sheet shows; nothing for the reviewed one.
        assert!(js.contains("\"productId\":\"p1\"") && !js.contains("\"p2\""), "{js}");
        assert!(js.contains("\"name\":\"Asha Rao\"") && js.contains("/theme-actions/review-leave"));
        assert!(!js.contains("__DATA__"));
        assert!(js.contains("\"title\":\"Leave a review\"") && js.contains("\"order\":\"Order #\""));
        assert_eq!(script(find("reviews-all-done")), None);
        // A Hindi market: the sheet's words are `accountReviewWords('hi')`.
        let hi = script(find("reviews-mixed-hindi")).expect("a review to leave");
        assert!(hi.contains("\"title\":\"रिव्यू लिखें\"") && hi.contains("\"order\":\"ऑर्डर #\"") && hi.contains("\"submit\":\"रिव्यू भेजें\""), "{hi}");
        assert!(!hi.contains("Submit review") && !hi.contains("How was it?"));
    }

    #[test]
    fn hands_back_what_needs_react() {
        let cases: Vec<Json> = serde_json::from_str(CASES).unwrap();
        let base = cases[0].clone();
        let with = |f: &dyn Fn(&mut Json)| {
            let mut c = base.clone();
            f(&mut c);
            hand_back(&c)
        };
        assert_eq!(hand_back(&base), None);
        assert_eq!(with(&|c| c["order"]["balanceDuePaise"] = json!(5000)), None);
        assert_eq!(with(&|c| c["selfService"] = json!({"cancel": {"why": "ok", "mode": "now"}, "address": {"why": "off"}})), None);
        assert_eq!(with(&|c| c["selfService"] = json!({"cancel": {"why": "requested", "mode": "now"}, "address": {"why": "off"}})), None);
        assert_eq!(with(&|c| c["selfService"] = json!({"cancel": {"why": "off", "mode": "now"}, "address": {"why": "ok"}})), None);
        assert_eq!(with(&|c| c["aftercare"]["exchange"] = json!({"why": "ok", "closesAt": null})), None);
        assert_eq!(with(&|c| c["aftercare"]["requests"] = json!([{}])), None);
        assert_eq!(with(&|c| c["returns"]["returns"] = json!([{"kind": "return"}])), None);
        assert_eq!(with(&|c| c["returns"]["returns"] = json!([{"kind": "rto"}])), None);
        let six: Vec<Json> = (0..6).map(|i| json!({"at": format!("2026-12-2{i}T00:00:00Z"), "status": "in_transit", "description": "x"})).collect();
        assert_eq!(with(&|c| c["order"]["tracking"] = json!({"waybill": "W", "events": six.clone()})), None);
        // A scan time JavaScript may read another way.
        let mut c = base.clone();
        c["order"]["tracking"] = json!({"waybill": "W", "events": [{"at": "24-12-2026 10:00", "description": "x"}]});
        assert_eq!(main_html(&c, ""), Err("account-order:date"));
    }

    #[test]
    fn dates_and_days() {
        let ist: Tz = "Asia/Kolkata".parse().unwrap();
        let at = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc);
        assert_eq!(account_date_time(at("2026-12-20T18:45:00Z"), ist), "21 Dec, 12:15 am");
        assert_eq!(account_date_time(at("2026-09-04T06:05:00Z"), ist), "4 Sept, 11:35 am");
        assert_eq!(account_date_time(at("2026-06-01T12:00:00Z"), "America/New_York".parse().unwrap()), "1 Jun, 8:00 am");
        assert_eq!(calendar_day("2026-12-24"), Ok(Some("2026-12-24".into())));
        assert_eq!(calendar_day("2026-02-30"), Ok(None));
        assert_eq!(calendar_day("30-11-2026"), Err("account-order:date"));
        assert_eq!(calendar_day("soon"), Ok(None));
    }
    /// The real-data check: `ACCT_DB_CHECK=<dir>` with `<dir>/orders.json` (`[{storeId, number,
    /// customerId}]`) and `DATABASE_URL` on a throwaway local copy; writes `<dir>/rust.json` with
    /// each order's input (or hand-back reason) and page. Skipped without the variable.
    #[test]
    fn db_check() {
        let Ok(dir) = std::env::var("ACCT_DB_CHECK") else { return };
        let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
        assert!(url.contains("@localhost:") || url.contains("@127.0.0.1:"), "local database only");
        let secret = std::env::var("SETTINGS_SECRET").unwrap_or_default();
        let orders: Vec<Json> = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/orders.json")).unwrap()).unwrap();
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let mgr = deadpool_postgres::Manager::from_config(
                url.parse::<tokio_postgres::Config>().unwrap(),
                tokio_postgres::NoTls,
                deadpool_postgres::ManagerConfig { recycling_method: deadpool_postgres::RecyclingMethod::Fast },
            );
            let pool = deadpool_postgres::Pool::builder(mgr).max_size(1).build().unwrap();
            let client = pool.get().await.unwrap();
            let mut out = vec![];
            for o in &orders {
                let store = Uuid::parse_str(o["storeId"].as_str().unwrap()).unwrap();
                let tx = Tx::begin(&client, store, None).await.unwrap();
                let row = tx.query("select preferences, apps from store where id = $1", &[&store]).await.unwrap();
                let prefs: Json = row[0].get::<_, Option<Json>>(0).unwrap_or(Json::Null);
                let apps: Option<Json> = row[0].get(1);
                let installed = crate::pages::render::islands::Apps::parse(apps.as_ref()).installed.clone();
                let theme: Json = tx.query("select settings from theme where role = 'main' limit 1", &[]).await.unwrap().first().and_then(|r| r.get::<_, Option<Json>>(0)).unwrap_or(Json::Null);
                let me = CustomerData {
                    id: Uuid::parse_str(o["customerId"].as_str().unwrap()).unwrap(),
                    email: o["email"].as_str().map(str::to_string),
                    name: o["name"].as_str().map(str::to_string),
                    phone: o["phone"].as_str().map(str::to_string),
                    accepts_marketing: false,
                    tags: vec![],
                    orders_count: 0,
                    total_spent: 0,
                    default_address: None,
                    addresses_count: 0,
                    orders: vec![],
                };
                let bits = StoreBits { preferences: &prefs, installed: &installed, locale: None };
                let number = o["number"].as_i64().unwrap();
                let query = o["query"].as_str().unwrap_or("");
                let got = load(&tx, &secret, Some(&me), number, query, &bits, &theme).await.unwrap();
                tx.end().await;
                out.push(match got {
                    Ok((input, style)) => {
                        let html = main_html(&input, &style);
                        json!({ "number": number, "input": input, "style": style, "html": html.as_ref().ok(), "reason": html.err() })
                    }
                    Err(why) => json!({ "number": number, "reason": why }),
                });
            }
            std::fs::write(format!("{dir}/rust.json"), serde_json::to_string_pretty(&out).unwrap()).unwrap();
        });
    }

}
