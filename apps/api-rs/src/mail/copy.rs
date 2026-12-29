//! Every word of the store emails' subject, heading, intro, outro and WhatsApp text
//! (packages/notifications/src/templates/content*.ts, `templateContent`), template by template.
use super::js::{j, num, squash_ws, tstr, J};
use serde_json::Value;

pub const BRAND: &str = "Koomerce";
pub const SUPPORT_EMAIL: &str = "support@koomerce.app";

pub struct Copy {
    pub subject: String,
    pub heading: String,
    pub intro: String,
    pub outro: String,
    pub whatsapp: String,
}

fn if_s(c: bool, s: impl Into<String>) -> String {
    if c {
        s.into()
    } else {
        String::new()
    }
}

fn join_truthy(parts: &[String], sep: &str) -> String {
    parts.iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(sep)
}

/// `arr.join('. ')` of strings.
fn join_strs(a: &[Value], sep: &str) -> String {
    a.iter().map(|v| if v.is_null() { String::new() } else { tstr(v) }).collect::<Vec<_>>().join(sep)
}

fn ordinal_count(n: f64, one: &str, many: &str) -> String {
    if n == 1.0 {
        one.to_string()
    } else {
        format!("{} {many}", num(n))
    }
}

/// `reportSubject(d, what)`.
pub fn report_subject(d: J, what: &str) -> Option<String> {
    let r = d.k("report");
    if r.nullish() {
        return None;
    }
    let ch = r.k("change");
    Some(format!("{} {what}: {}{}", d.k("storeName").t(), r.k("netLabel").t(), if_s(ch.truthy(), format!(" {}", ch.k("label").t()))))
}

/// `toLocaleString('en-IN')` for a whole or decimal number (grouping 12,34,567; up to 3 decimals).
pub fn en_in(n: f64) -> String {
    let neg = n < 0.0;
    let r = (n.abs() * 1000.0).round() / 1000.0;
    let int = r.trunc() as u128;
    let frac = r - r.trunc();
    let digits = int.to_string();
    let grouped = if digits.len() <= 3 {
        digits
    } else {
        let (head, last3) = digits.split_at(digits.len() - 3);
        let mut parts: Vec<String> = Vec::new();
        let hb: Vec<char> = head.chars().collect();
        let mut i = hb.len();
        while i > 0 {
            let s = i.saturating_sub(2);
            parts.insert(0, hb[s..i].iter().collect());
            i = s;
        }
        format!("{},{last3}", parts.join(","))
    };
    let mut out = if neg { format!("-{grouped}") } else { grouped };
    if frac > 0.0 {
        let f = format!("{:.3}", frac);
        let f = f.trim_start_matches('0').trim_end_matches('0');
        out.push_str(f);
    }
    out
}

/// `(Math.round(n * 10) / 10).toFixed(1)`.
pub fn pos1(n: f64) -> String {
    let r = (n * 10.0 + 0.5).floor() / 10.0;
    format!("{r:.1}")
}

pub fn seo_suggestion(s: J) -> String {
    let seen = format!("Seen {} times at position {}", en_in(s.k("impressions").n().unwrap_or(f64::NAN)), pos1(s.k("position").n().unwrap_or(f64::NAN)));
    let query = if s.k("topQuery").truthy() { format!(" for “{}”", s.k("topQuery").t()) } else { String::new() };
    let ask = match s.k("kind").t().as_str() {
        "title" => "Rewrite its search title.",
        "description" => "Rewrite its search description.",
        _ => "Add a short intro or FAQ that answers the search.",
    };
    format!("{seen}{query}. {ask}")
}

pub fn seo_move(from: J, to: J) -> String {
    format!("Position {} → {}", pos1(from.n().unwrap_or(f64::NAN)), pos1(to.n().unwrap_or(f64::NAN)))
}

pub fn chat_line_label(m: J) -> String {
    if m.k("timeLabel").truthy() {
        format!("{} · {}", m.k("name").t(), m.k("timeLabel").t())
    } else {
        m.k("name").t()
    }
}

pub fn chat_text(messages: &[Value]) -> String {
    messages
        .iter()
        .map(|m| {
            let m = j(m);
            format!("{}{}: {}", m.k("name").t(), if_s(m.k("timeLabel").truthy(), format!(" ({})", m.k("timeLabel").t())), m.k("text").t())
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn chat_earlier(n: f64) -> String {
    format!("{} earlier {} not shown.", num(n), if n == 1.0 { "message" } else { "messages" })
}

pub fn chat_more(n: f64) -> String {
    format!("And {} more {} in the Inbox.", num(n), if n == 1.0 { "chat" } else { "chats" })
}

pub const CHAT_REPLY_NOTE: &str = "You can answer in the chat on the shop, or just reply to this email.";
pub const CHAT_TRANSCRIPT_NOTE: &str = "Need anything else? Open the chat again on the shop any time.";

fn link_line(label: &str, url: J) -> String {
    if url.truthy() {
        format!("\n\n{label}: {}", url.t())
    } else {
        String::new()
    }
}

fn chat_outro(d: J, note: &str) -> String {
    let c = d.k("chat");
    let earlier = if c.k("earlier").truthy() { format!("{}\n", chat_earlier(c.k("earlier").n().unwrap_or(0.0))) } else { String::new() };
    format!("{earlier}{}\n\n{note}{}", chat_text(c.k("messages").arr()), link_line("Continue the chat", d.k("actionUrl")))
}

fn report_summary(d: J) -> String {
    let r = d.k("report");
    if r.nullish() {
        return String::new();
    }
    let change = if r.k("change").truthy() { format!(" ({} {})", r.k("change").k("label").t(), r.k("changeNote").t()) } else { String::new() };
    format!("{}: net sales {}{change}.", r.k("periodLabel").t(), r.k("netLabel").t())
}

pub fn report_plain(d: J) -> String {
    let r = d.k("report");
    if r.nullish() {
        return String::new();
    }
    let mut lines: Vec<String> = r
        .k("stats")
        .arr()
        .iter()
        .map(|s| {
            let s = j(s);
            format!("{}: {}{}", s.k("label").t(), s.k("value").t(), if_s(s.k("change").truthy(), format!(" ({})", s.k("change").k("label").t())))
        })
        .collect();
    lines.push(String::new());
    let sellers = r.k("sellers").arr();
    if !sellers.is_empty() {
        lines.push(format!("{}:", r.k("sellersTitle").t()));
        for (i, s) in sellers.iter().enumerate() {
            let s = j(s);
            lines.push(format!("{}. {}, {}, {}", i + 1, s.k("title").t(), s.k("soldLabel").t(), s.k("amountLabel").t()));
        }
    }
    let sources = r.k("sources").arr();
    if !sources.is_empty() {
        lines.push(String::new());
        lines.push("Where your buyers came from:".into());
        for s in sources {
            lines.push(format!("{} {}%", j(s).k("label").t(), j(s).k("percent").t()));
        }
    }
    let todos = r.k("todos").arr();
    if !todos.is_empty() {
        lines.push(String::new());
        lines.push(format!("{}:", r.k("todoTitle").t()));
        for x in todos {
            let x = j(x);
            lines.push(format!("- {} {}: {}", x.k("text").t(), x.k("linkLabel").t(), x.k("url").t()));
        }
    }
    lines.push(String::new());
    lines.push(format!("{}:", r.k("moneyTitle").t()));
    for m in r.k("money").arr() {
        lines.push(format!("{}: {}", j(m).k("label").t(), j(m).k("amount").t()));
    }
    lines.push(format!("Net sales: {}", r.k("netLabel").t()));
    lines.join("\n")
}

/// `reportPlainText(d)`.
pub fn report_plain_text(d: J) -> String {
    let r = d.k("report");
    [
        r.k("title").t_or(""),
        String::new(),
        report_summary(d),
        String::new(),
        report_plain(d),
        String::new(),
        if r.some() { format!("{}: {}", r.k("button").k("label").t(), r.k("button").k("url").t()) } else { String::new() },
        String::new(),
        r.k("footer").t_or(""),
        "Figures count paid orders only. Turn it off in Account → Notifications.".into(),
        r.k("settingsUrl").t_or(""),
    ]
    .join("\n")
}

fn seo_lead(d: J) -> String {
    let w = d.k("seoWeekly");
    if w.nullish() {
        return String::new();
    }
    let up = w.k("up").len();
    let down = w.k("down").len();
    format!(
        "{}: {} clicks from Google and {} views over the last 28 days. {}{}.",
        w.k("periodLabel").t(),
        w.k("clicksLabel").t(),
        w.k("impressionsLabel").t(),
        if up > 0 { format!("{up} page(s) moved up") } else { "No page moved up".into() },
        if_s(down > 0, format!(", {down} moved down"))
    )
}

fn seo_plain(d: J) -> String {
    let w = d.k("seoWeekly");
    if w.nullish() {
        return String::new();
    }
    let mut out = vec![if w.k("sinceLastWeek").truthy() { "Moves are against last week.".to_string() } else { "First weekly email: moves are against the 28 days before.".to_string() }];
    let list = |out: &mut Vec<String>, title: &str, lines: Vec<String>| {
        if !lines.is_empty() {
            out.push(String::new());
            out.push(format!("{title}:"));
            out.extend(lines);
        }
    };
    let mv = |arr: &[Value]| arr.iter().map(|m| format!("- {}: {}", j(m).k("title").t(), seo_move(j(m).k("from"), j(m).k("to")))).collect::<Vec<_>>();
    list(&mut out, "Moved up", mv(w.k("up").arr()));
    list(&mut out, "Moved down", mv(w.k("down").arr()));
    list(&mut out, "Try these next", w.k("suggestions").arr().iter().map(|s| format!("- {}: {} {}", j(s).k("title").t(), seo_suggestion(j(s)), j(s).k("url").t())).collect());
    out.join("\n")
}

fn thread_count(d: J) -> f64 {
    d.k("chatWaiting").k("threads").len() as f64 + d.k("chatWaiting").k("more").n().unwrap_or(0.0)
}

pub const CLAIM_REPLY_NOTE: &str = "Answer on the claim page. We email you again when we reply.";

/// `templateContent[template](d)`, all five parts.
pub fn copy(id: &str, d: J) -> Option<Copy> {
    let store = d.k("storeName").t();
    let on = d.k("orderNumber").t();
    let cust = d.k("customerName").t();
    let total = d.k("totalLabel").t();
    let action = d.k("actionUrl");
    let order_url = d.k("orderUrl");
    let tracking = d.k("trackingUrl");
    let waybill = d.k("waybill");
    let bal = d.k("balance");
    let edited = bal.k("kind").is("edit");
    let order_ref = format!("{} #{on}", if edited { "order" } else { "pre-order" });
    let pay_by = if_s(bal.k("payByLabel").truthy(), format!(" Please pay by {}.", bal.k("payByLabel").t()));
    let keep_note = if_s(bal.k("depositNonRefundable").truthy(), " If it is not paid in time the order is cancelled and the deposit is not refunded.");
    let due = bal.k("dueLabel").t_or("");
    let deposit = bal.k("depositLabel").t_or("");
    let ref_of = if d.k("draftNumber").truthy() { format!("D{}", d.k("draftNumber").t()) } else { on.clone() };
    let pi = d.k("paymentInstructions");
    let pi_join = join_strs(pi.arr(), ". ");
    let name_or_blank = if d.k("customerName").truthy() && cust != "there" { cust.clone() } else { String::new() };
    let rinfo = d.k("returnInfo");
    let ret = rinfo.k("label").t_or("");
    let warranty = rinfo.k("kind").is("warranty");
    let new_item = if warranty { "replacement" } else { "exchange" };
    let for_request = format!("{} {ret}", if warranty { "warranty claim" } else { "return" });
    let from_order = if_s(rinfo.k("originalOrderNumber").truthy(), format!(" (order #{})", rinfo.k("originalOrderNumber").t()));
    let rv = d.k("review");
    let bis = d.k("backInStock");
    let bis_names = join_truthy(&[bis.k("productTitle").t_or(""), bis.k("variantTitle").t_or("")], " / ");
    let refund = d.k("refund");
    let gc = d.k("giftCard");
    let si = d.k("staffInvite");
    let platform_name = si.k("platformName").t_or_falsy(BRAND);
    let as_role = if_s(si.k("roleLabel").truthy(), format!(" as {}", si.k("roleLabel").t()));
    let invited_by = si.k("inviterEmail").t_or_falsy("The store owner");
    let pb = d.k("planBill");
    let pb_kind = pb.k("kind").t();
    let po = d.k("purchaseOrder");
    let po_label = po.k("numberLabel").t_or("");
    let po_expected = if_s(po.k("expectedLabel").truthy(), format!(" We expect it to arrive by {}.", po.k("expectedLabel").t()));
    let code = d.k("code").t();
    let points = d.k("points");
    let aff = d.k("affiliate");
    let cm = d.k("contactMessage");
    let recap = d.k("recap");
    let welcome = d.k("welcome");
    let ds = d.k("dailySummary");
    let buyer = if d.k("customerName").truthy() && cust != "there" { cust.clone() } else { "A customer".into() };
    let with_courier = if_s(d.k("courierLabel").truthy(), format!(" with {}", d.k("courierLabel").t()));
    let parts = (d.k("parcels").len() as f64).max(2.0);
    let draft_ref = if d.k("draftNumber").truthy() { format!("D{}", d.k("draftNumber").t()) } else { on.clone() };
    let doc_label = d.k("documentLabel").t_or("invoice");
    let greet_claim = if d.k("customerName").truthy() { format!("Hi {cust}") } else { "Hi".into() };
    let claim = if rinfo.k("label").some() { rinfo.k("label").t() } else { format!("for order #{on}") };
    let chat_greet = {
        let n = super::js::trim(&d.k("chat").k("contactName").t_or("")).to_string();
        if n.is_empty() { "Hi".to_string() } else { format!("Hi {n}") }
    };

    let c = |subject: String, heading: String, intro: String, outro: String, whatsapp: String| Some(Copy { subject, heading, intro, outro, whatsapp });

    match id {
        "balance_request" => c(
            if edited { format!("{store}: order #{on} was updated, {due} due") } else { format!("{store}: order #{on} is almost ready, balance due") },
            if edited { format!("Hi {cust}, your order was updated") } else { format!("Hi {cust}, your pre-order is nearly here") },
            if edited {
                format!("We changed order #{on} as agreed. You have paid {deposit} so far, and {due} more is now due.")
            } else {
                format!("You paid {deposit} up front for order #{on}. The balance of {due} is now due.{pay_by}{keep_note}")
            },
            if action.truthy() { format!("Pay the balance here: {}", action.t()) } else { "Reply to this email to pay.".into() },
            format!("{store}: balance of {due} is due for {order_ref}.{pay_by}{}", if_s(action.truthy(), format!(" Pay: {}", action.t()))),
        ),
        "balance_reminder" => c(
            format!("{store}: reminder, balance due for order #{on}"),
            format!("Hi {cust}, a balance is due"),
            format!("The balance of {due} for {order_ref} is still due.{pay_by}{keep_note}"),
            if action.truthy() { format!("Pay the balance here: {}", action.t()) } else { "Reply to this email to pay.".into() },
            format!("Reminder from {store}: {due} is still due for {order_ref}.{pay_by}{}", if_s(action.truthy(), format!(" Pay: {}", action.t()))),
        ),
        "balance_received" => c(
            format!("{store}: balance for order #{on} received"),
            "Balance received".into(),
            format!("Order #{on} is now paid in full ({total})."),
            "We will message you again as soon as it ships.".into(),
            format!("{store}: balance received, {order_ref} is paid in full. We will update you when it ships."),
        ),
        "transfer_requested" => c(
            format!("{store}: order #{ref_of} received, complete your payment"),
            format!("Thank you, {cust}! Your order #{ref_of} is received"),
            format!("Complete your {total} UPI or bank transfer to confirm it.{} Put #{ref_of} in the payment note. We hold your items until then.", if_s(pi.len() > 0, format!(" To pay: {pi_join}."))),
            if order_url.truthy() { format!("The QR code and payment details are here, with an \"I've paid\" button: {}", order_url.t()) } else { "Reply to this email once you have paid.".into() },
            format!("{store}: order #{ref_of} received. Pay {total} by UPI or bank transfer to confirm it.{}{}", if_s(pi.len() > 0, format!(" {pi_join}.")), if_s(order_url.truthy(), format!(" Details: {}", order_url.t()))),
        ),
        "payment_reminder" => c(
            format!("{store}: order #{on} is waiting for payment"),
            format!("Hi {cust}, your order is on hold"),
            format!("We have not received the {total} UPI or bank transfer for order #{on} yet. We are holding your items until then."),
            if order_url.truthy() { format!("The QR code and payment details are here: {}", order_url.t()) } else { "Reply to this email if you have already paid.".into() },
            format!("{store}: order #{on} is waiting for your {total} payment.{}", if_s(order_url.truthy(), format!(" Pay: {}", order_url.t()))),
        ),
        "unpaid_cancel_notice" => {
            let dl = d.k("deadlineLabel");
            c(
                format!("{store}: order #{on} will be cancelled for non-payment"),
                "An unpaid transfer order is about to be cancelled".into(),
                format!("Order #{on} ({total}, UPI or bank transfer) is still unpaid and will be cancelled automatically{}, releasing its stock.", if_s(dl.truthy(), format!(" on {}", dl.t()))),
                "If the money has arrived, mark the order as paid in your admin before then. The customer has not been told.".into(),
                format!("{store}: unpaid order #{on} ({total}) will be cancelled{}. Mark it paid if the transfer arrived.", if_s(dl.truthy(), format!(" on {}", dl.t()))),
            )
        }
        "unpaid_cancelled" => c(
            format!("{store}: order #{on} was cancelled"),
            format!("Hi {cust}, we cancelled your order"),
            format!("We did not receive the {total} payment for order #{on}, so it has been cancelled and the items released."),
            "If you have paid, reply to this email and we will check.".into(),
            format!("{store}: order #{on} was cancelled because the {total} payment did not arrive. If you paid, reply to this message."),
        ),
        "staff_new_order" => c(
            format!("{store}: new order #{on} ({total})"),
            format!("New order #{on}"),
            format!("{buyer} placed an order for {total}{}.", if_s(d.k("paymentMethodLabel").truthy(), format!(", paid by {}", d.k("paymentMethodLabel").t()))),
            "You get this because new-order alerts are on in your admin, under Account → Notifications.".into(),
            format!("{store}: new order #{on}, {total}.{}", if_s(action.truthy(), format!(" Open: {}", action.t()))),
        ),
        "staff_daily_summary" => {
            let orders = ds.k("orders").n().unwrap_or(0.0);
            c(
                report_subject(d, "yesterday").unwrap_or_else(|| format!("{store}: {}, {}", ordinal_count(orders, "1 order", "orders"), ds.k("salesLabel").t_or(""))),
                format!("Your day at {store}"),
                if ds.nullish() {
                    String::new()
                } else {
                    let ts = ds.k("toShip").n().unwrap_or(f64::NAN);
                    format!(
                        "{}: {} worth {}. {} waiting to be shipped.",
                        ds.k("periodLabel").t(),
                        ordinal_count(ds.k("orders").n().unwrap_or(f64::NAN), "1 order", "orders"),
                        ds.k("salesLabel").t(),
                        if ts == 1.0 { "1 order is".to_string() } else { format!("{} orders are", ds.k("toShip").t()) }
                    )
                },
                "You get this every day at the time you chose in your admin, under Account → Notifications.".into(),
                format!("{store} {}: {}, {}, {} to ship.", ds.k("periodLabel").t_or(""), ordinal_count(orders, "1 order", "orders"), ds.k("salesLabel").t_or(""), ds.k("toShip").t_or("0")),
            )
        }
        "back_in_stock_confirm" => c(
            format!("Confirm: notify me when {} is back", bis.k("productTitle").t_or("this item")),
            "Confirm your alert".into(),
            format!("Almost done — confirm you want an email when {bis_names} is back in stock."),
            if bis.k("confirmUrl").truthy() { format!("Confirm here: {}", bis.k("confirmUrl").t()) } else { "Confirm from your inbox.".into() },
            format!("Confirm your back-in-stock alert for {}.{}", bis.k("productTitle").t_or("this item"), if_s(bis.k("confirmUrl").truthy(), format!(" Confirm: {}", bis.k("confirmUrl").t()))),
        ),
        "back_in_stock_alert" => c(
            format!("{} is back in stock", bis.k("productTitle").t_or("Good news")),
            "It's back!".into(),
            format!("{bis_names} is available again at {store}."),
            if bis.k("productUrl").truthy() { format!("Buy it here: {}", bis.k("productUrl").t()) } else { "You can order it on the store now.".into() },
            format!("{} is back in stock at {store}.{}", bis.k("productTitle").t_or("Good news"), if_s(bis.k("productUrl").truthy(), format!(" Shop: {}", bis.k("productUrl").t()))),
        ),
        "return_requested" => c(
            format!("{store}: we got your return request for order #{on}"),
            format!("Thanks, {cust}. We got your request"),
            format!("Your return {ret} for order #{on} is with us{}. We usually reply within 2 working days.", if_s(rinfo.k("reasonLabel").truthy(), format!(" ({})", rinfo.k("reasonLabel").t().to_lowercase()))),
            "You can see where it stands on your order page at any time.".into(),
            format!("{store}: we got your return request {ret} for order #{on}. We will reply within 2 working days."),
        ),
        "return_approved" => {
            let how = if rinfo.k("pickup").is("courier") {
                format!("A courier will come to collect it{}. Please pack the items safely and keep them ready.", if_s(rinfo.k("pickupWaybill").truthy(), format!(" (tracking number {})", rinfo.k("pickupWaybill").t())))
            } else {
                "Please pack the items safely and send them back to us. Reply to this email if you need our address.".into()
            };
            c(
                format!("{store}: your return {ret} is approved"),
                "Your return is approved".into(),
                format!("We accepted return {ret} for order #{on}."),
                how.clone(),
                format!("{store}: return {ret} for order #{on} is approved. {how}"),
            )
        }
        "return_rejected" => {
            let note = if_s(rinfo.k("decisionNote").truthy(), format!(" Reason: {}", rinfo.k("decisionNote").t()));
            c(
                format!("{store}: about your return request for order #{on}"),
                format!("Hi {cust}, we could not accept this return"),
                format!("We are sorry, return {ret} for order #{on} was not accepted.{note}"),
                "If you think this is a mistake, reply to this email and we will look again.".into(),
                format!("{store}: return {ret} for order #{on} was not accepted.{note} Reply if you have questions."),
            )
        }
        "return_received" => c(
            format!("{store}: we received your return {ret}"),
            "We received your return".into(),
            format!("The items from return {ret} (order #{on}) reached us."),
            if warranty { "We are testing it now and will message you about the next step.".into() } else { "We are checking them now and will message you once your refund or exchange is on its way.".into() },
            format!("{store}: we received return {ret} for order #{on}. We will update you once it is processed."),
        ),
        "return_refunded" => {
            let amount = if rinfo.k("refundLabel").some() { rinfo.k("refundLabel").t() } else { total.clone() };
            let sc = rinfo.k("refundMethod").is("store_credit");
            let wher = if sc { "as store credit, added to your account with us" } else { "to the way you paid. Banks usually show it in 5 to 7 working days" };
            c(
                format!("{store}: refund for return {ret} is on its way"),
                "Your refund is on its way".into(),
                format!("We sent {amount} for return {ret} (order #{on}) {wher}."),
                "Reply to this email if anything is not right.".into(),
                format!("{store}: refund of {amount} for return {ret} is on its way {}.", if sc { "as store credit" } else { "to the way you paid" }),
            )
        }
        "return_exchanged" => c(
            format!("{store}: your {new_item} for {for_request} is on its way"),
            format!("Hi {cust}, your {new_item} is on its way"),
            format!("We are sending the replacement for {for_request}{from_order} as order #{on}, at no charge."),
            if order_url.truthy() { format!("We will message you again when it ships. Follow it here: {}", order_url.t()) } else { "We will message you again when it ships.".into() },
            format!("{store}: your {new_item} for {for_request} is on its way as order #{on}.{}", if_s(order_url.truthy(), format!(" Follow it: {}", order_url.t()))),
        ),
        "out_for_delivery" => c(
            format!("{store}: order #{on} is out for delivery"),
            "It's out for delivery".into(),
            format!("Order #{on} is with the courier for delivery today.{}", if_s(waybill.truthy(), format!(" Tracking number: {}.", waybill.t()))),
            if tracking.truthy() { format!("Track it here: {}", tracking.t()) } else { "It should arrive today.".into() },
            format!("{store} order #{on} is out for delivery today.{}", if_s(tracking.truthy(), format!(" Track: {}", tracking.t()))),
        ),
        "delivered" => c(
            format!("{store}: order #{on} was delivered"),
            "Delivered".into(),
            format!("Order #{on} has been delivered."),
            "If something is wrong with it, reply to this email.".into(),
            format!("{store} order #{on} was delivered. Enjoy!"),
        ),
        "delivery_failed" => {
            let reason = d.k("deliveryIssue").k("reasonLabel");
            c(
                format!("{store}: a delivery attempt for order #{on} failed"),
                "We could not deliver your order".into(),
                format!("The courier tried to deliver order #{on} but could not.{}", if_s(reason.truthy(), format!(" Reason given: {}.", reason.t()))),
                if tracking.truthy() {
                    format!("Check the tracking page and reply to this email with the best time and address to try again: {}", tracking.t())
                } else {
                    "Reply to this email with the best time and address to try again, and we will arrange another attempt.".into()
                },
                format!("{store}: delivery of order #{on} failed.{} Reply here to arrange another attempt.", if_s(reason.truthy(), format!(" Reason: {}.", reason.t()))),
            )
        }
        "order_cancelled" => c(
            format!("{store}: order #{on} was cancelled"),
            format!("Hi {cust}, your order was cancelled"),
            format!("Order #{on} ({total}) has been cancelled."),
            "Anything already paid will be refunded separately if it has not been already.".into(),
            format!("{store}: your order #{on} ({total}) was cancelled."),
        ),
        "refund_issued" => {
            let eta = refund.k("etaLabel");
            c(
                format!("{store}: a refund for order #{on} was issued"),
                "Refund issued".into(),
                format!("We have refunded {} for order #{on} to {}.{}", refund.k("amountLabel").t_or(""), refund.k("methodLabel").t_or("your payment method"), if_s(eta.truthy(), format!(" It should reach you in {}.", eta.t()))),
                "Reply to this email if you have any questions about this refund.".into(),
                format!("{store}: {} refunded for order #{on} to {}.{}", refund.k("amountLabel").t_or(""), refund.k("methodLabel").t_or("your payment method"), if_s(eta.truthy(), format!(" Expect it in {}.", eta.t()))),
            )
        }
        "order_edited" => c(
            format!("{store}: order #{on} was updated"),
            format!("Hi {cust}, we updated your order"),
            format!("We made changes to order #{on}. Here is the order as it stands now, with a new total of {total}."),
            "If you paid already, any difference is settled separately: we send a link for anything more and refund anything less. Reply to this email if something looks wrong.".into(),
            format!("{store}: order #{on} was updated. New total {total}.{}", if_s(order_url.truthy(), format!(" See it: {}", order_url.t()))),
        ),
        "payment_pending" => c(
            format!("{store}: your order #{on} is waiting for payment"),
            format!("Hi {cust}, your payment is not finished"),
            format!("We could not confirm the {total} payment for order #{on}. If the payment failed or the page closed, you can try again. We are holding your items for now."),
            format!("{}If money left your account, it is not lost: it either confirms the order or goes back to you by itself.", if_s(order_url.truthy(), format!("Retry your payment here: {}. ", order_url.t()))),
            format!("{store}: your order #{on} is waiting for payment of {total}.{}", if_s(order_url.truthy(), format!(" Retry: {}", order_url.t()))),
        ),
        "shipping_update" => c(
            format!("{store}: new tracking details for order #{on}"),
            "Your tracking details changed".into(),
            format!("Order #{on} now ships{with_courier}.{} Please use these details from now on.", if_s(waybill.truthy(), format!(" The new tracking number is {}.", waybill.t()))),
            if tracking.truthy() { format!("Track it here: {}", tracking.t()) } else { "Tracking updates follow shortly.".into() },
            format!("{store} order #{on} has new tracking details{with_courier}.{}{}", if_s(waybill.truthy(), format!(" AWB {}.", waybill.t())), if_s(tracking.truthy(), format!(" Track: {}", tracking.t()))),
        ),
        "order_link" => c(
            format!("{store}: your order #{on}"),
            format!("Hi {cust}"),
            format!("Here is the link to order #{on} ({total}). It shows what you ordered, the payment and where your parcel is."),
            if order_url.truthy() { format!("See your order: {}", order_url.t()) } else { "Reply to this email with any questions.".into() },
            format!("{store}: here is your order #{on}.{}", if_s(order_url.truthy(), format!(" See it: {}", order_url.t()))),
        ),
        "staff_invite" => c(
            format!("You're invited to manage {store} on {platform_name}"),
            format!("Join {store} on {platform_name}"),
            format!("{invited_by} invited you to help run {store}{as_role}. Accept the invitation and sign in with this email address to get started."),
            format!("{}The invitation expires in 2 days. If you were not expecting it, ignore this email.", if_s(action.truthy(), format!("Accept here: {}. ", action.t()))),
            format!("{invited_by} invited you to help run {store} on {platform_name}.{}", if_s(action.truthy(), format!(" Accept: {}", action.t()))),
        ),
        "email_change_code" => c(
            format!("{code} is your code to confirm your new {store} email"),
            "Confirm your new email".into(),
            format!("Enter {code} on the Sign-in & security page to make this the email you sign in to {store} with."),
            "The code works once and expires in 10 minutes. If you did not ask for this, ignore this email and nothing changes.".into(),
            format!("{code} confirms your new {store} email. It expires in 10 minutes."),
        ),
        "email_changed" => c(
            format!("Your {store} sign-in email was changed"),
            "Your sign-in email was changed".into(),
            format!("You now sign in to {store} with {}. Sign-in codes no longer come to this address.", d.k("emailChange").k("newEmail").t_or("a new email address")),
            format!("If you did not make this change, tell your store owner straight away or write to {SUPPORT_EMAIL}."),
            format!("Your {store} sign-in email was changed to {}.", d.k("emailChange").k("newEmail").t_or("a new address")),
        ),
        "plan_bill" => {
            let pn = pb.k("platformName");
            let what = pb.k("what").t();
            let amount = pb.k("amountLabel").t();
            let due_l = pb.k("dueLabel").t();
            c(
                match pb_kind.as_str() {
                    "fair_use" => format!("{store} is past its plan's fair-use visits"),
                    "autopay_failed" => format!("UPI AutoPay could not pay for {store}"),
                    "overdue" => format!("Your {} bill for {store} is overdue", pn.t()),
                    _ => format!("Your {} bill for {store}: {}", pn.t_or(BRAND), pb.k("amountLabel").t_or("")),
                },
                match pb_kind.as_str() {
                    "fair_use" => "Your store is busier than its plan",
                    "autopay_failed" => "UPI AutoPay stopped",
                    "overdue" => "Your bill is overdue",
                    _ => "Your bill is ready",
                }
                .into(),
                if pb.nullish() {
                    String::new()
                } else {
                    match pb_kind.as_str() {
                        "autopay_failed" => format!("UPI AutoPay could not take the payment for {what}, and Razorpay has stopped trying. Nothing is paused yet. Pay the renewal by link from Plan & billing, or turn AutoPay on again there."),
                        "overdue" => format!("{amount} for {what} is still unpaid. Your paid time ended on {due_l}; pay now to keep everything working."),
                        "renewal" => format!("{what} renews on {due_l}. Pay {amount} (including GST) by then to keep it running."),
                        "fair_use" => format!("Your store had more visits than the {what} allows, two months running. Nothing is blocked or charged. Someone from {} will get in touch to find the right plan with you.", pn.t()),
                        "usage" => format!("{what}: {amount} (including GST), for the orders past your plan's included ones. Please pay by {due_l}. Nothing is paused while it waits; if it is still unpaid at your next renewal, it is added to that bill."),
                        _ => format!("{amount} (including GST) for {what}. It starts as soon as the payment goes through."),
                    }
                },
                if pb_kind == "fair_use" || pb_kind == "autopay_failed" {
                    format!("{}Questions? Write to {SUPPORT_EMAIL}.", if_s(action.truthy(), format!("Plan & billing: {}. ", action.t())))
                } else {
                    format!("{}Pay with UPI, card or netbanking. Your GST invoice comes by email once it is paid. Questions? Write to {SUPPORT_EMAIL}.", if_s(action.truthy(), format!("Pay here: {}. ", action.t())))
                },
                if pb_kind == "autopay_failed" {
                    format!("{store}: UPI AutoPay could not pay for {what}.{}", if_s(action.truthy(), format!(" Plan & billing: {}", action.t())))
                } else {
                    format!("{store}: {} due for {}.{}", pb.k("amountLabel").t_or(""), pb.k("what").t_or("your plan"), if_s(action.truthy(), format!(" Pay: {}", action.t())))
                },
            )
        }
        "bug_report_update" => {
            let br = d.k("bugReport");
            let live = br.k("status").is("live");
            c(
                if live { format!("Fixed and live: {}", br.k("title").t()) } else { format!("Fixed in the next update: {}", br.k("title").t_or("your bug report")) },
                if live { "Your bug report is fixed".into() } else { "We fixed your bug report".into() },
                if live {
                    format!("The fix for \"{}\" is now live in {store}. Thanks for telling us.", br.k("title").t())
                } else {
                    format!("We fixed \"{}\". It reaches {store} with the next update.", br.k("title").t_or("your report"))
                },
                format!("{}You get these because \"Your bug reports\" is on in Account → Notifications.", if_s(action.truthy(), format!("See all your reports: {}. ", action.t()))),
                format!("{store}: your bug report \"{}\" is {}.", br.k("title").t_or(""), if live { "fixed and live" } else { "fixed, live with the next update" }),
            )
        }
        "purchase_order" => c(
            format!("{store}: purchase order {po_label}"),
            format!("Hello {}", po.k("supplierName").t_or_falsy("there")),
            format!("Please find purchase order {po_label} from {store} attached ({total}).{po_expected}"),
            format!("{}Please confirm the order and the dispatch date by replying to this email.", if_s(po.k("message").truthy(), format!("{} ", po.k("message").t()))),
            format!("{store}: purchase order {po_label} ({total})."),
        ),
        "order_split" => {
            let p = num(parts);
            c(
                format!("{store}: order #{on} ships in {p} parts"),
                format!("Hi {cust}, your order ships in {p} parts"),
                format!("Some items in order #{on} are ready now, so we are sending them first. The rest follow in their own parcel as soon as they are ready. You pay nothing extra."),
                "We email you again when each parcel is on its way.".into(),
                format!("{store}: order #{on} ships in {p} parts. The ready items go first; the rest follow when they are ready, at no extra cost."),
            )
        }
        "cod_pay_online" => c(
            format!("{store}: please pay online for order #{on}"),
            format!("Hi {cust}, can you pay online for this order?"),
            format!("Cash on delivery isn't available for order #{on} at your address. Pay {total} online with UPI, card or netbanking and we ship it right away. Nothing else about your order changes."),
            if order_url.truthy() { format!("Pay securely from your order page: {}", order_url.t()) } else { "Reply to this email and we will send you a payment link.".into() },
            format!("{store}: cash on delivery isn't available for order #{on} at your address. Pay {total} online and we ship it right away.{}", if_s(order_url.truthy(), format!(" Pay here: {}", order_url.t()))),
        ),
        "staff_weekly_report" | "staff_monthly_report" => {
            let (what, per) = if id == "staff_weekly_report" { ("weekly report", "week") } else { ("monthly report", "month") };
            let sum = report_summary(d);
            c(
                report_subject(d, what).unwrap_or_else(|| format!("{store} {what}")),
                d.k("report").k("title").t_or(&format!("Your {per} at {store}.")),
                sum.clone(),
                report_plain(d),
                format!("{store} {what}. {sum}"),
            )
        }
        "staff_seo_weekly" => c(format!("{store}: your week on Google"), format!("Your week on Google, {store}"), seo_lead(d), seo_plain(d), format!("{store} weekly SEO. {}", seo_lead(d))),
        "chat_reply" => c(
            format!("{store} replied to your chat"),
            format!("{chat_greet}, you have a reply."),
            format!("{store} answered your message while you were away. Here is the chat so far."),
            chat_outro(d, CHAT_REPLY_NOTE),
            format!("{store} replied to your chat. Continue the chat here: {}", action.t_or("")),
        ),
        "chat_transcript" => c(
            format!("Your chat with {store}"),
            format!("{chat_greet}, here is a copy of your chat."),
            format!("Your chat with {store} is closed. Keep this email for your records."),
            chat_outro(d, CHAT_TRANSCRIPT_NOTE),
            format!("Your chat with {store} is closed. Open the chat again here: {}", action.t_or("")),
        ),
        "staff_chat_waiting" => {
            let n = thread_count(d);
            let w = d.k("chatWaiting");
            let first = w.k("threads").i(0).k("name");
            let mut blocks: Vec<String> = w
                .k("threads")
                .arr()
                .iter()
                .map(|tt| {
                    let tt = j(tt);
                    format!("{} ({})\n{}\nReply: {}", tt.k("name").t(), tt.k("waitingLabel").t(), chat_text(tt.k("messages").arr()), tt.k("url").t())
                })
                .collect();
            if w.k("more").truthy() {
                blocks.push(chat_more(w.k("more").n().unwrap_or(0.0)));
            }
            c(
                if n == 1.0 && first.truthy() { format!("{} is waiting for a reply in your chat", first.t()) } else { format!("{} chats are waiting for a reply", num(n)) },
                if n == 1.0 { "A shopper is waiting for a reply.".into() } else { "Shoppers are waiting for a reply.".into() },
                format!("Nobody on the {store} team has answered {} yet. A quick reply keeps the sale.", if n == 1.0 { "this chat" } else { "these chats" }),
                format!("{}{}", blocks.join("\n\n"), link_line("Open the Inbox", action)),
                format!("{store}: {} chat(s) are waiting for a reply. Open the Inbox: {}", num(n), action.t_or("")),
            )
        }
        "claim_message" => c(
            format!("Update on your claim {claim}"),
            format!("{greet_claim}, there is an update on your claim."),
            format!("{store} wrote about your warranty claim {claim} (order #{on})."),
            format!("{CLAIM_REPLY_NOTE}{}", if_s(action.truthy(), format!("\n\nOpen your claim: {}", action.t()))),
            super::js::trim(&format!("{store}: there is an update on your claim {claim}. {}", action.t_or(""))).to_string(),
        ),
        "cod_confirm" => c(
            format!("{store}: please confirm your cash on delivery order #{on}"),
            format!("Hi {cust}, is this order yours?"),
            format!("You chose cash on delivery for order #{on} of {total}. Please confirm it so we can pack and ship it. If you did not mean to order, you can cancel it with the same link."),
            if action.truthy() { format!("Confirm or cancel here: {}", action.t()) } else { "Reply to this email to confirm.".into() },
            format!("{store}: please confirm your cash on delivery order #{on} of {total}.{}", if_s(action.truthy(), format!(" Confirm or cancel: {}", action.t()))),
        ),
        "order_placed" => {
            let unpaid = d.k("paymentState").is("unpaid");
            c(
                format!("{store}: order #{on} received"),
                if unpaid {
                    if name_or_blank.is_empty() { "One step left.".into() } else { format!("Thank you, {name_or_blank}. One step left.") }
                } else if name_or_blank.is_empty() {
                    "Thank you for your order.".into()
                } else {
                    format!("Thank you for your order, {name_or_blank}.")
                },
                if unpaid { format!("Pay {total} by UPI or bank transfer and we start packing.") } else { "We are packing it now and will email you when it ships.".into() },
                if pi.len() > 0 { format!("To pay {total}: {pi_join}. We ship once your payment arrives.") } else { String::new() },
                format!("Hi {cust}, {store} has received order #{on} for {total}.{} We will update you when it ships.", if_s(pi.len() > 0, format!(" To pay: {pi_join}."))),
            )
        }
        "payment_received" => c(
            format!("{store}: payment for order #{on} received"),
            "Payment received".into(),
            format!("Your payment of {total} for order #{on} has been confirmed."),
            "Your order is now being packed.".into(),
            format!("Payment of {total} for {store} order #{on} received. We are packing it now."),
        ),
        "order_shipped" => c(
            format!("{store}: order #{on} is on its way"),
            "Your order has shipped".into(),
            format!("Order #{on} has left our warehouse.{}", if_s(waybill.truthy(), format!(" Tracking number: {}.", waybill.t()))),
            if tracking.truthy() { format!("Track it here: {}", tracking.t()) } else { "Tracking details follow shortly.".into() },
            format!("{store} order #{on} has shipped.{}{}", if_s(waybill.truthy(), format!(" AWB {}.", waybill.t())), if_s(tracking.truthy(), format!(" Track: {}", tracking.t()))),
        ),
        "draft_invoice" => {
            let reminder = d.k("reminder").truthy();
            let tp = d.k("storeCredit").k("toPayLabel");
            c(
                if reminder { format!("{store}: reminder, order #{draft_ref} is waiting for payment") } else { format!("{store}: your order #{draft_ref} is ready to pay") },
                format!("Hi {cust}"),
                format!(
                    "{}{}",
                    if reminder { format!("Order #{draft_ref} for {total} is still waiting for your payment.") } else { format!("We have prepared order #{draft_ref} for {total}.") },
                    if_s(tp.truthy(), format!(" Your store credit covers part of it, so {} is left to pay.", tp.t()))
                ),
                if action.truthy() { format!("Pay securely here: {}", action.t()) } else { "Reply to confirm.".into() },
                format!("{store}: order #{draft_ref} for {total} is ready.{}{}", if_s(tp.truthy(), format!(" After your store credit, {} to pay.", tp.t())), if_s(action.truthy(), format!(" Pay: {}", action.t()))),
            )
        }
        "checkout_recovery" => c(
            format!("{store}: your basket is saved"),
            format!("Hi {cust}, your basket is saved"),
            format!("You left items worth {total} in your basket."),
            if action.truthy() { format!("Finish your order here: {}", action.t()) } else { "Your basket is still saved.".into() },
            format!("Your {store} basket ({total}) is still saved.{}", if_s(action.truthy(), format!(" Finish here: {}", action.t()))),
        ),
        "document_copy" => {
            let l0 = d.k("links").i(0);
            c(
                format!("{store}: your {doc_label} for order #{on}"),
                format!("Hi {cust}"),
                format!("Your {doc_label} for order #{on} ({total}) is attached."),
                "Keep it for your records.".into(),
                format!("{store}: your {doc_label} for order #{on}.{}", if_s(l0.truthy(), format!(" Download: {}", l0.k("url").t()))),
            )
        }
        "customer_message" => c(
            format!("A message from {store}"),
            if d.k("customerName").truthy() { format!("Hi {cust}") } else { "Hi".into() },
            String::new(),
            String::new(),
            format!("{store}: {}", d.k("custom").k("message").t_or("")),
        ),
        "login_code" => c(
            format!("{code} is your {store} sign-in code"),
            "Your sign-in code".into(),
            format!("Enter {code} to sign in to your {store} account."),
            "The code works once and expires in 10 minutes. If you did not ask for it, ignore this email.".into(),
            format!("{code} is your {store} sign-in code. It expires in 10 minutes."),
        ),
        "account_deletion_code" => c(
            format!("{code} is your code to delete your {store} account"),
            "Confirm you want to delete your account".into(),
            format!("Enter {code} to confirm you want to delete your {store} account. We will erase your personal data, except what the law makes us keep for invoices."),
            "The code works once and expires in 10 minutes. If you did not ask for this, ignore this email and your account stays as it is.".into(),
            format!("{code} is your {store} code. It expires in 10 minutes."),
        ),
        "login_link" => c(
            format!("Your {store} sign-in link"),
            "Sign in with one tap".into(),
            format!("Tap the button to sign in to your {store} account."),
            "The link works once and expires in 15 minutes. If you did not ask for it, ignore this email.".into(),
            format!("Sign in to {store}: {} (works once, expires in 15 minutes).", action.t_or("")),
        ),
        "review_request" | "review_reminder" => {
            let names: Vec<String> = rv.k("items").arr().iter().map(|i| j(i).k("title").t()).collect();
            let req = id == "review_request";
            let what = if names.len() == 1 { names[0].clone() } else if req { "what you bought".into() } else { "your order".into() };
            let unsub = if rv.k("unsubscribeUrl").truthy() { "To stop review emails, use the \"Stop review emails\" link below.".to_string() } else { String::new() };
            let first_url = rv.k("items").i(0).k("url").t_or("");
            if req {
                c(
                    rv.k("subject").st().map(str::to_string).unwrap_or_else(|| format!("How was your order from {store}?")),
                    format!("Hi {cust}, how was your order?"),
                    format!("Your order{} arrived a few days ago. Would you tell other shoppers what you think of {what}? It takes a minute, and photos are welcome.", if_s(d.k("orderNumber").truthy(), format!(" #{on}"))),
                    unsub,
                    format!("{store}: how was your order? Leave a review: {first_url}"),
                )
            } else {
                c(
                    rv.k("subject").st().map(str::to_string).unwrap_or_else(|| format!("A quick review for {store}?")),
                    format!("Hi {cust}, a review reminder"),
                    format!("We would love to hear how {what} is working out for you. Your review helps other shoppers choose, and it only takes a minute. This is the last time we ask."),
                    unsub,
                    format!("{store}: a quick review? {first_url}"),
                )
            }
        }
        "review_reply" => c(
            format!("{store} replied to your review"),
            format!("Hi {cust}, {store} replied"),
            format!("Thanks for reviewing {}. Here is the reply:\n\n{}", rv.k("productTitle").t_or("your purchase"), rv.k("reply").t_or("")),
            "The reply shows under your review on the product page.".into(),
            format!("{store} replied to your review of {}.", rv.k("productTitle").t_or("your purchase")),
        ),
        "review_reward" => c(
            format!("A thank-you from {store} for your photo review"),
            format!("Thanks for the photos, {cust}"),
            format!("Your review of {} is live, photos and all. Here is {} on your next order with this code:\n\n{}", rv.k("productTitle").t_or("your purchase"), rv.k("rewardLabel").t_or("a discount"), rv.k("rewardCode").t_or("")),
            if rv.k("rewardUntil").truthy() { format!("The code works once, until {}.", rv.k("rewardUntil").t()) } else { "The code works once.".into() },
            format!("{store}: thanks for your photo review! {} with code {}", rv.k("rewardLabel").t_or("A discount"), rv.k("rewardCode").t_or("")),
        ),
        "points_expiring" => {
            let exp = points.k("expiringPoints").t_or("Some");
            let last = points.k("lastDay").t_or("soon");
            c(
                format!("{exp} of your {store} points run out on {last}"),
                format!("Hi {cust}, your points are running out"),
                format!("{exp} points run out after {last}. Each point is ₹1 off your next order at {store}: tick Store credit at checkout."),
                if points.some() { format!("You have {} points in all.", points.k("balancePoints").t()) } else { "See your points in your account.".into() },
                format!("{store}: {exp} points run out on {last}."),
            )
        }
        "question_answered" => c(
            format!("{store} answered your question"),
            if d.k("customerName").truthy() { format!("Hi {cust}, here is your answer") } else { "Here is your answer".into() },
            format!("You asked about {}:\n\n\"{}\"\n\n{store} answered:\n\n{}", rv.k("productTitle").t_or("a product"), rv.k("question").t_or(""), rv.k("answer").t_or("")),
            "The question and answer now show on the product page for other shoppers too.".into(),
            format!("{store} answered your question about {}.{}", rv.k("productTitle").t_or("a product"), if_s(rv.k("productUrl").truthy(), format!(" See it: {}", rv.k("productUrl").t()))),
        ),
        "question_asked" => c(
            format!("{store}: new question about {}", rv.k("productTitle").t_or("a product")),
            "A shopper asked a question".into(),
            format!(
                "{}{} asked about {}:\n\n\"{}\"",
                rv.k("askerName").t_or_falsy("A shopper"),
                if_s(rv.k("askerEmail").truthy(), format!(" ({})", rv.k("askerEmail").t())),
                rv.k("productTitle").t_or("a product"),
                rv.k("question").t_or("")
            ),
            "Answer it in Apps, Reviews, Questions. Once you publish the answer, it shows on the product page and the shopper gets it by email.".into(),
            format!("{store}: new question about {}.{}", rv.k("productTitle").t_or("a product"), if_s(action.truthy(), format!(" Answer: {}", action.t()))),
        ),
        "affiliate_update" => {
            let kind = aff.k("kind").t();
            c(
                match kind.as_str() {
                    "approved" => format!("You are in: the {store} affiliate program"),
                    "payout" => format!("{store} sent your payout"),
                    "rejected" => format!("Your {store} affiliate application"),
                    _ => format!("New sale through your {store} link"),
                },
                format!("Hi {}", aff.k("name").t_or_falsy("there")),
                match kind.as_str() {
                    "approved" => join_truthy(
                        &[
                            format!("Welcome to the {store} affiliate program. Share your link and earn on every sale it brings."),
                            if_s(aff.k("link").truthy(), format!("Your link: {}", aff.k("link").t())),
                            if_s(aff.k("couponCode").truthy(), format!("Your code for followers: {}", aff.k("couponCode").t())),
                        ],
                        "\n\n",
                    ),
                    "rejected" => join_truthy(
                        &[
                            format!("Thank you for applying to the {store} affiliate program. This time the store did not approve your application."),
                            if_s(aff.k("reason").truthy(), format!("Their note: {}", aff.k("reason").t())),
                        ],
                        "\n\n",
                    ),
                    "payout" => join_truthy(
                        &[
                            format!("{store} has paid you {}.", aff.k("amountLabel").t_or("")),
                            if_s(aff.k("tdsLabel").truthy(), format!("TDS deducted: {}.", aff.k("tdsLabel").t())),
                            if_s(aff.k("reference").truthy(), format!("Reference: {}", aff.k("reference").t())),
                        ],
                        "\n\n",
                    ),
                    _ => format!("Someone just ordered through your link or code. You earn {} once the order is delivered and the return window has passed.", aff.k("amountLabel").t_or("a commission")),
                },
                "Your dashboard shows your clicks, sales and earnings.".into(),
                format!("{store} affiliate program: {}", aff.k("portalUrl").t_or("")),
            )
        }
        "affiliate_application" => c(
            format!("New affiliate application: {}", aff.k("name").t_or_falsy("someone")),
            "New affiliate application".into(),
            join_truthy(
                &[
                    format!("{} applied to your affiliate program and is waiting for your approval.", aff.k("name").t_or_falsy("Someone")),
                    if_s(aff.k("email").truthy(), format!("Email: {}", aff.k("email").t())),
                    if_s(aff.k("social").truthy(), format!("Posts on: {}", aff.k("social").t())),
                    if_s(aff.k("message").truthy(), format!("They wrote: {}", aff.k("message").t())),
                    if_s(aff.k("adminUrl").truthy(), format!("Approve or decline: {}", aff.k("adminUrl").t())),
                ],
                "\n\n",
            ),
            "You get this email because the Affiliates app is installed.".into(),
            format!("New affiliate application: {}", aff.k("name").t_or("")),
        ),
        "contact_message" => {
            let who = join_truthy(&[cm.k("name").t_or(""), cm.k("email").t_or(""), cm.k("phone").t_or("")], " | ");
            c(
                format!("{store}: new message from {}", if cm.k("name").truthy() { cm.k("name").t() } else { cm.k("email").t_or_falsy("a shopper") }),
                "You have a new message".into(),
                format!("{who} wrote{}:\n\n{}", if_s(cm.k("path").truthy(), format!(" on {}", cm.k("path").t())), cm.k("text").t_or("")),
                if cm.k("email").truthy() { format!("Reply to {} to answer. All messages are kept in Apps, Forms.", cm.k("email").t()) } else { "All messages are kept in Apps, Forms.".into() },
                format!("{store}: new message from {}.", cm.k("name").t_or_falsy("a shopper")),
            )
        }
        "newsletter_confirm" => c(
            format!("Confirm your {store} newsletter signup"),
            "Please confirm your email".into(),
            format!("Someone asked to get emails from {store} at this address. If it was you, tap the button to confirm."),
            "The link works for 7 days. If you did not sign up, ignore this email and you will not hear from us.".into(),
            format!("Confirm your {store} newsletter signup: {}", action.t_or("")),
        ),
        "welcome_coupon" => c(
            format!("Welcome to {store}: here is {} off", welcome.k("valueLabel").t_or("a gift")),
            format!("Here is {} off your first order.", welcome.k("valueLabel").t_or("a little")),
            format!("Thanks for joining{}. Use the code below at checkout.", if_s(!name_or_blank.is_empty(), format!(", {name_or_blank}"))),
            welcome.k("terms").t_or(""),
            format!("Welcome to {store}! {} off your first order with code {}.", welcome.k("valueLabel").t_or(""), welcome.k("code").t_or("")),
        ),
        "year_recap" => {
            let your = if !name_or_blank.is_empty() { format!("{name_or_blank}, your") } else { "Your".into() };
            c(
                squash_ws(&format!("{your} {} with {store} is here", recap.k("year").t_or(""))),
                format!("{your} year with {store} is ready"),
                "Your orders, your top gear and the brand you kept coming back to, all in one short story made just for you.".into(),
                if recap.some() { format!("Takes 30 seconds. Works best on your phone. The link works till {}.", recap.k("endsLabel").t()) } else { String::new() },
                squash_ws(&format!(
                    "Your {} with {store} is ready: your orders, your top gear and a small thank-you gift inside. Open your recap: {} (link works till {})",
                    recap.k("year").t_or(""),
                    recap.k("url").t_or(""),
                    recap.k("endsLabel").t_or("")
                )),
            )
        }
        "gift_card_issued" => c(
            format!("{store}: your {} gift card", gc.k("balanceLabel").t_or("")),
            format!("Hi {cust}, here is your gift card"),
            format!("Use this code at checkout on {store}. Any balance left stays on the card for next time."),
            if gc.k("expiresLabel").truthy() { format!("Valid until {}.", gc.k("expiresLabel").t()) } else { "This gift card does not expire.".into() },
            format!("{store} gift card for {}: {}. Use it at checkout.", gc.k("balanceLabel").t_or(""), gc.k("code").t_or("")),
        ),
        _ => None,
    }
}

/// `footerReason(template, d)`.
pub fn footer_reason(id: &str, d: J) -> String {
    let s = d.k("storeName").t();
    let used = format!("You get this email because someone used this email address at {s}.");
    let returned = format!("You get this email because you asked to return an item from your {s} order.");
    let shopper = format!("You get this email because you shop at {s}.");
    let team = format!("You get this because you are on the {s} team.");
    let chat = format!("You get this email because you chatted with {s} and left this address.");
    match id {
        "login_code" | "login_link" => format!("You get this email because someone asked to sign in to {s} with this address."),
        "account_deletion_code" | "email_change_code" | "email_changed" => used,
        "newsletter_confirm" => format!("You get this email because this address was entered on the {s} newsletter form."),
        "welcome_coupon" => format!("You get this email because you joined the {s} newsletter. Unsubscribe any time."),
        "year_recap" => format!("You get this email because you shopped at {s} this year and said yes to offers. Unsubscribe any time."),
        "gift_card_issued" => format!("You get this email because someone sent you a {s} gift card."),
        "checkout_recovery" => format!("You get this email because you started a checkout at {s}. Stop these reminders any time."),
        "back_in_stock_confirm" => format!("You get this email because this address asked for a stock alert at {s}."),
        "back_in_stock_alert" => "You get this email because you asked us to tell you when this was back.".into(),
        "review_request" | "review_reminder" | "review_reply" | "review_reward" | "question_answered" | "customer_message" => shopper,
        "points_expiring" => format!("You get this email because you collect loyalty points at {s}."),
        "affiliate_update" => format!("You get this email because you joined the {s} affiliate program."),
        "return_requested" | "return_approved" | "return_rejected" | "return_received" | "return_refunded" | "return_exchanged" => returned,
        "claim_message" => format!("You get this email because you made a warranty claim at {s}."),
        "staff_new_order" | "staff_daily_summary" | "contact_message" | "staff_chat_waiting" | "question_asked" | "affiliate_application" | "unpaid_cancel_notice" => team,
        "staff_seo_weekly" => format!("You get this because you own {s} and Google Search Console is connected. Turn it off in Settings → Notifications."),
        "chat_reply" | "chat_transcript" => chat,
        "purchase_order" => format!("Sent by {s} to its supplier."),
        "staff_invite" => "You get this email because someone invited this address to a store team.".into(),
        "plan_bill" => format!("You get this email because you own the {s} store{}.", if_s(d.k("planBill").k("platformName").truthy(), format!(" on {}", d.k("planBill").k("platformName").t()))),
        "bug_report_update" => "You get this email because you reported a bug in your admin.".into(),
        _ => format!("You get this email because you placed an order at {s}."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indian_grouping() {
        assert_eq!(en_in(1234567.0), "12,34,567");
        assert_eq!(en_in(999.0), "999");
        assert_eq!(en_in(1000.0), "1,000");
        assert_eq!(pos1(4.25), "4.3");
    }
}
