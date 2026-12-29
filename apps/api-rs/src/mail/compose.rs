//! The composers (packages/notifications/src/templates/compose/*.ts): for each message, its
//! kicker and its blocks in order, as block JSON for `view::block`.
use super::copy::{chat_earlier, chat_line_label, chat_more, copy, seo_move, seo_suggestion, CHAT_REPLY_NOTE, CHAT_TRANSCRIPT_NOTE, CLAIM_REPLY_NOTE};
use super::js::{j, num, obj, present, spread, tstr, J};
use super::view::{email_asset, whatsapp_link};
use serde_json::{json, Value};

pub struct Composed {
    pub eyebrow: String,
    pub heading: Option<String>,
    pub lead: Option<String>,
    pub owns_note: bool,
    pub blocks: Vec<Value>,
}

pub struct Action {
    pub label: String,
    pub url: String,
}

fn composed(eyebrow: String, blocks: Vec<Value>) -> Composed {
    Composed { eyebrow, heading: None, lead: None, owns_note: false, blocks: present(blocks) }
}

impl Composed {
    fn heading(mut self, h: impl Into<String>) -> Self {
        self.heading = Some(h.into());
        self
    }
    fn lead(mut self, l: Option<String>) -> Self {
        self.lead = l;
        self
    }
    fn owns(mut self) -> Self {
        self.owns_note = true;
        self
    }
}

const NIL: Value = Value::Null;

// ---- order.ts ----

fn items_word(n: f64) -> String {
    if n == 1.0 {
        "1 item".into()
    } else {
        format!("{} items", num(n))
    }
}

fn item_count(d: J) -> String {
    items_word(d.k("lines").arr().iter().map(|l| j(l).k("quantity").n().unwrap_or(f64::NAN)).sum())
}

struct TicketOpts {
    meta: Vec<Value>,
    foot: Value,
    progress: &'static str,
    vehicle: Option<&'static str>,
    via: Option<String>,
}

fn route_ticket(d: J, o: TicketOpts) -> Value {
    let r = d.k("route");
    if r.nullish() {
        return NIL;
    }
    let via = match o.via {
        Some(v) => Value::String(v),
        None => r.k("via").val(),
    };
    let src = if o.progress == "waiting" { None } else { email_asset(d.k("brand").k("shopUrl").s(), o.vehicle.unwrap_or("truck")) };
    obj()
        .set("kind", "ticket")
        .set("labels", json!({"from": "From", "to": "To"}))
        .set("from", r.k("from").val())
        .set("fromNote", r.k("fromNote").val())
        .set("to", r.k("to").val())
        .set("toNote", r.k("toNote").val())
        .set("via", via)
        .set("meta", Value::Array(o.meta))
        .set("foot", o.foot)
        .set("progress", o.progress)
        .raw("vehicleSrc", src.map(Value::String).unwrap_or(NIL))
        .b()
}

#[derive(Default)]
struct ItemsOpts {
    title: Option<String>,
    totals: bool,
    total_heading: Option<String>,
    after_total: Option<Value>,
}

fn order_items(d: J, o: ItemsOpts) -> Value {
    if d.k("lines").len() == 0 {
        return NIL;
    }
    let sub = d.k("subtotalLabel");
    let subtotal = if sub.truthy() && sub.t() != d.k("totalLabel").t() { json!({"label": "Subtotal", "amount": sub.val()}) } else { NIL };
    let shipping = if d.k("shipping").some() {
        d.k("shipping").val()
    } else if d.k("route").some() {
        json!({"label": "Shipping", "amount": "Free"})
    } else {
        NIL
    };
    obj()
        .set("kind", "items")
        .set("title", o.title.unwrap_or_else(|| "Order summary".into()))
        .set("lines", d.k("lines").val())
        .set("totalHeading", o.total_heading.unwrap_or_else(|| "Total".into()))
        .set("totalLabel", if o.totals { d.k("totalLabel").val() } else { NIL })
        .set("subtotal", subtotal)
        .set("discount", d.k("discount").val())
        .set("shipping", shipping)
        .set("taxBreakdown", d.k("taxBreakdown").val())
        .set("afterTotal", o.after_total.unwrap_or(NIL))
        .b()
}

fn items(title: &str) -> ItemsOpts {
    ItemsOpts { title: Some(title.into()), totals: false, ..Default::default() }
}

fn items_plain() -> ItemsOpts {
    ItemsOpts { totals: false, ..Default::default() }
}

fn button(action: Option<&Action>, label: Option<&str>) -> Value {
    match action {
        Some(a) => json!({"kind": "button", "label": label.unwrap_or(&a.label), "url": a.url}),
        None => NIL,
    }
}

fn btn(label: &str, url: &str) -> Value {
    json!({"kind": "button", "label": label, "url": url})
}

fn shop_button(d: J, label: &str, fallback: Option<&Action>) -> Value {
    match d.k("brand").k("shopUrl").st() {
        Some(s) => btn(label, s),
        None => button(fallback, None),
    }
}

fn muted(text: &str) -> Value {
    if text.is_empty() {
        NIL
    } else {
        json!({"kind": "text", "text": text, "muted": true})
    }
}

fn instruction_rows(lines: &[Value]) -> Value {
    Value::Array(
        lines
            .iter()
            .map(|l| {
                let line = tstr(l);
                match line.find(": ") {
                    Some(at) if at > 0 => json!({"label": &line[..at], "value": &line[at + 2..]}),
                    _ => json!({"label": "", "value": line}),
                }
            })
            .collect(),
    )
}

fn payment_line(d: J) -> String {
    let m = d.k("paymentMethodLabel").t();
    match d.k("paymentState").s() {
        Some("cod") => m,
        Some("unpaid") => format!("{m} · unpaid"),
        Some("paid") => format!("{m} · paid"),
        _ => m,
    }
}

fn order_columns(d: J) -> Value {
    let mut items = vec![];
    if d.k("shipTo").len() > 0 {
        items.push(json!({"label": "Shipping to", "lines": d.k("shipTo").val()}));
    }
    items.push(json!({"label": "Payment", "lines": [payment_line(d)]}));
    if d.k("placedLabel").truthy() {
        items.push(json!({"label": "Ordered on", "lines": [d.k("placedLabel").val()]}));
    }
    json!({"kind": "columns", "items": items})
}

/// `text.split(/\n\s*\n/)[0]`.
fn first_paragraph(text: &str) -> String {
    let b: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < b.len() {
        if b[i] == '\n' {
            let mut k = i + 1;
            while k < b.len() && super::js::is_js_space(b[k]) && b[k] != '\n' {
                k += 1;
            }
            // `\s*` may include newlines: find any later '\n' reachable through white space.
            let mut m = i + 1;
            while m < b.len() && super::js::is_js_space(b[m]) {
                if b[m] == '\n' {
                    return b[..i].iter().collect();
                }
                m += 1;
            }
            let _ = k;
        }
        i += 1;
    }
    text.to_string()
}

fn badged(d: &Value, badge: Option<&str>) -> Value {
    let Some(badge) = badge.filter(|b| !b.is_empty()) else { return d.clone() };
    let lines: Vec<Value> = j(d)
        .k("lines")
        .arr()
        .iter()
        .map(|l| {
            let note = if j(l).k("note").truthy() { format!("{badge} · {}", j(l).k("note").t()) } else { badge.to_string() };
            spread(l, &json!({ "note": note }))
        })
        .collect();
    spread(d, &json!({ "lines": lines }))
}

fn popular(d: J, title: &str) -> Vec<Value> {
    let items: Vec<Value> = d.k("products").arr().iter().take(3).cloned().collect();
    if items.is_empty() {
        vec![]
    } else {
        vec![json!({"kind": "divider", "label": title}), json!({"kind": "products", "items": items})]
    }
}

fn parcels_list(d: J, split: bool) -> Value {
    let parcels = d.k("parcels").arr();
    if parcels.len() < 2 {
        return NIL;
    }
    let list: Vec<Value> = parcels
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let p = j(p);
            let when = if p.k("onHold").truthy() {
                json!("Pre-order: ships when it arrives")
            } else if p.k("dateRange").truthy() {
                json!(format!("Arrives {}", p.k("dateRange").t()))
            } else {
                NIL
            };
            obj()
                .set("heading", format!("Parcel {} from {}", i + 1, p.k("from").t()))
                .raw("when", when)
                .set("items", Value::Array(p.k("items").arr().iter().map(|it| json!(format!("{} × {}", j(it).k("quantity").t(), j(it).k("title").t()))).collect()))
                .b()
        })
        .collect();
    json!({
        "kind": "parcels",
        "title": format!("Ships in {} parcels", parcels.len()),
        "note": if split { "The items that are ready go first; each parcel has its own tracking." } else { "Your order comes from more than one warehouse, so it arrives in separate parcels, each with its own invoice." },
        "parcels": list,
    })
}

fn shopper_name(d: J) -> String {
    let n = d.k("customerName").t_or("");
    if d.k("customerName").truthy() && n != "there" {
        n
    } else {
        String::new()
    }
}

// ---- contact.ts ----

fn whatsapp_button(d: J, note: bool) -> Value {
    let Some(url) = whatsapp_link(d.k("brand").k("supportPhone").s()) else { return NIL };
    obj()
        .set("kind", "whatsapp")
        .set("label", "WhatsApp us")
        .set("url", url)
        .raw("logoSrc", email_asset(d.k("brand").k("shopUrl").s(), "whatsapp-green").map(Value::String).unwrap_or(NIL))
        .set("note", if note { json!("Questions about your order? Message us on WhatsApp.") } else { NIL })
        .b()
}

fn invoice_link(d: J) -> Option<J> {
    d.k("links").arr().iter().map(j).find(|l| l.k("kind").is("invoice"))
}

fn invoice_file(d: J) -> Value {
    let Some(link) = invoice_link(d) else { return NIL };
    json!({
        "kind": "attachment",
        "badge": "PDF",
        "name": if d.k("orderNumber").truthy() { format!("Invoice for order #{}", d.k("orderNumber").t()) } else { "Your invoice".into() },
        "meta": "PDF, opens without signing in",
        "link": {"label": "Download invoice", "url": link.k("url").val()},
    })
}

fn notice(tone: &str, title: &str, body: Option<String>) -> Value {
    obj().set("kind", "notice").set("tone", tone).set("title", title).opt("body", body).b()
}

fn status(tone: &str, title: &str, body: Option<String>) -> Value {
    obj().set("kind", "status").set("tone", tone).set("title", title).opt("body", body).b()
}

fn lv(label: &str, value: impl Into<Value>) -> Value {
    json!({"label": label, "value": value.into()})
}

fn stat(label: &str, value: impl Into<Value>, tone: Option<&str>) -> Value {
    obj().set("label", label).set("value", value.into()).opt("tone", tone).b()
}

fn facts(rows: Vec<Value>) -> Value {
    json!({"kind": "facts", "rows": rows})
}

fn quote(label: &str, text: impl Into<Value>, tone: Option<&str>) -> Value {
    obj().set("kind", "quote").set("label", label).set("text", text.into()).opt("tone", tone).b()
}

// ---- composers ----

fn order_placed(d: J, action: Option<&Action>) -> Composed {
    let unpaid = d.k("paymentState").is("unpaid");
    let cod = d.k("paymentState").is("cod");
    let total = d.k("totalLabel").t();
    let on = d.k("orderNumber").t();
    let expected = if unpaid { "2–3 days after payment".into() } else { d.k("route").k("etaLabel").t_or("We will email the date") };
    let foot = if unpaid {
        json!({"line": d.k("paymentInstructions").i(0).t_or("Waiting for payment"), "note": "We ship as soon as your payment arrives."})
    } else {
        json!({
            "line": format!("{}  ·  {}", item_count(d), if cod { format!("{total} to pay on delivery") } else { format!("{total} paid by {}", d.k("paymentMethodLabel").t()) }),
            "note": if cod { "Keep cash or UPI ready for the courier." } else { "We will send the tracking number as soon as it ships." },
        })
    };
    let ticket = route_ticket(
        d,
        TicketOpts {
            progress: if unpaid { "waiting" } else { "moving" },
            meta: vec![lv("Order", format!("#{on}")), lv("Status", if unpaid { "Waiting for payment" } else { "Packing now" }), lv("Expected", expected)],
            foot,
            vehicle: None,
            via: None,
        },
    );
    let instructions = unpaid && d.k("paymentInstructions").len() > 1;
    composed(
        format!("Order #{on} · {}", if unpaid { "Waiting for payment" } else { "Confirmed" }),
        vec![
            ticket,
            parcels_list(d, false),
            action.map(|a| btn(&a.label, &a.url)).unwrap_or(NIL),
            invoice_file(d),
            order_items(d, ItemsOpts { totals: true, ..Default::default() }),
            order_columns(d),
            if instructions { facts_rows(instruction_rows(d.k("paymentInstructions").arr())) } else { NIL },
            whatsapp_button(d, true),
        ],
    )
}

fn facts_rows(rows: Value) -> Value {
    json!({"kind": "facts", "rows": rows})
}

fn code_block(d: J) -> Value {
    if d.k("code").truthy() {
        json!({"kind": "code", "code": d.k("code").val(), "expires": "It works for 10 minutes"})
    } else {
        NIL
    }
}

// delivery.ts
fn tracking_meta(d: J, awb_label: Option<&str>, arrives: Option<&str>) -> Vec<Value> {
    let courier = if d.k("courierLabel").some() { d.k("courierLabel") } else { d.k("route").k("via") };
    let arrives = match arrives {
        Some(a) => Some(a.to_string()),
        None => d.k("route").k("etaLabel").s().map(str::to_string),
    };
    let mut m = vec![];
    if courier.truthy() {
        m.push(lv("Courier", courier.val()));
    }
    if d.k("waybill").truthy() {
        m.push(lv(awb_label.unwrap_or("AWB"), d.k("waybill").val()));
    }
    if let Some(a) = arrives.filter(|a| !a.is_empty()) {
        m.push(lv("Arrives", a));
    }
    m
}

fn delivered_meta(d: J) -> Vec<Value> {
    let courier = if d.k("courierLabel").some() { d.k("courierLabel") } else { d.k("route").k("via") };
    let mut m = vec![];
    if d.k("deliveredLabel").truthy() {
        m.push(lv("Delivered", d.k("deliveredLabel").val()));
    }
    if courier.truthy() {
        m.push(lv("Courier", courier.val()));
    }
    if d.k("waybill").truthy() {
        m.push(lv("AWB", d.k("waybill").val()));
    }
    m
}

fn vehicle(d: J) -> &'static str {
    let v = d.k("route").k("via").t_or("").to_lowercase();
    if v.contains("air") || v.contains("express") {
        "plane"
    } else {
        "truck"
    }
}

fn ticket_or_facts(d: J, meta: Vec<Value>, progress: &'static str, via: Option<String>, foot: Value) -> Value {
    let t = route_ticket(d, TicketOpts { meta: meta.clone(), foot, progress, vehicle: Some(vehicle(d)), via });
    if !t.is_null() {
        return t;
    }
    if meta.is_empty() {
        NIL
    } else {
        facts(meta)
    }
}

fn track_label(d: J, label: &'static str) -> Option<&'static str> {
    d.k("trackingUrl").truthy().then_some(label)
}

fn shipped(d: J, a: Option<&Action>) -> Composed {
    composed(
        format!("Order #{} · Shipped", d.k("orderNumber").t()),
        vec![
            ticket_or_facts(d, tracking_meta(d, None, None), "moving", None, json!({"line": item_count(d), "note": "Tap “Track your parcel” to see where it is."})),
            parcels_list(d, false),
            button(a, track_label(d, "Track your parcel")),
            invoice_file(d),
            order_items(d, items("In this parcel")),
            whatsapp_button(d, false),
        ],
    )
    .heading("Your order is on its way.")
    .lead(Some("It has left our warehouse.".into()))
}

fn out_for_delivery(d: J, a: Option<&Action>) -> Composed {
    let courier = d.k("courierLabel");
    composed(
        format!("Order #{} · Out for delivery", d.k("orderNumber").t()),
        vec![
            ticket_or_facts(d, tracking_meta(d, None, Some("Today")), "moving", Some("Out for delivery".into()), json!({"line": format!("Out for delivery · {}", item_count(d)), "note": "The courier will call before arriving."})),
            if d.k("paymentState").is("cod") {
                notice("accent", &format!("Keep {} ready", d.k("totalLabel").t()), Some("This is a cash on delivery order. You can pay the courier by cash or UPI.".into()))
            } else {
                NIL
            },
            button(a, track_label(d, "Track your parcel")),
            order_items(d, items("In this parcel")),
        ],
    )
    .heading("Arriving today.")
    .lead(Some(if courier.truthy() { format!("Your {} courier is on the way.", courier.t()) } else { "Your courier is on the way.".into() }))
}

fn delivered(d: J, a: Option<&Action>) -> Composed {
    let name = shopper_name(d);
    let main = button(a, None);
    let returns = if d.k("returnsUrl").truthy() {
        let link = json!({"label": "Return or claim", "url": d.k("returnsUrl").val()});
        if j(&main).k("kind").is("button") {
            spread(&main, &json!({ "secondary": link }))
        } else {
            json!({"kind": "links", "items": [link]})
        }
    } else {
        main
    };
    composed(
        format!("Order #{} · Delivered", d.k("orderNumber").t()),
        vec![
            ticket_or_facts(d, delivered_meta(d), "done", Some("Delivered".into()), json!({"line": format!("{} delivered", item_count(d)), "note": "Something not right? Reply to this email."})),
            returns,
            order_items(d, items("What you got")),
        ],
    )
    .heading(if name.is_empty() { "Delivered. Enjoy it.".to_string() } else { format!("Delivered. Enjoy it, {name}.") })
    .lead(d.k("deliveredLabel").st().map(|w| format!("Delivered on {w}")))
}

fn failed(d: J, a: Option<&Action>) -> Composed {
    let reason = d.k("deliveryIssue").k("reasonLabel");
    let title = match reason.st() {
        Some(r) => {
            let mut ch = r.chars();
            let first = ch.next().map(|c| c.to_lowercase().collect::<String>()).unwrap_or_default();
            format!("Reason: {first}{}", ch.as_str())
        }
        None => "The courier could not deliver it".into(),
    };
    composed(
        format!("Order #{} · Delivery attempt", d.k("orderNumber").t()),
        vec![
            notice("bad", &title, Some("The courier will try again. If your address or phone number needs a fix, reply to this email.".into())),
            button(a, track_label(d, "Track your parcel")),
            order_items(d, items("In this parcel")),
        ],
    )
    .heading("We could not deliver your parcel.")
    .lead(Some("The courier tried but could not hand it over.".into()))
}

fn shipping_update(d: J, a: Option<&Action>) -> Composed {
    let courier = d.k("courierLabel");
    let moved = |c: J| format!("Your parcel moved to {}.", c.t());
    let foot = if d.k("previousWaybill").truthy() {
        obj().set("line", format!("The old AWB {} no longer works", d.k("previousWaybill").t())).opt("note", courier.truthy().then(|| moved(courier))).b()
    } else if courier.truthy() {
        json!({"line": moved(courier)})
    } else {
        NIL
    };
    composed(
        format!("Order #{} · Tracking changed", d.k("orderNumber").t()),
        vec![ticket_or_facts(d, tracking_meta(d, Some("New AWB"), None), "moving", None, foot), button(a, track_label(d, "Track your parcel")), order_items(d, items("In this parcel"))],
    )
    .lead(Some("Please use these details from now on.".into()))
}

fn split(d: J, a: Option<&Action>) -> Composed {
    let parts = d.k("parcels").n_len_or(2).max(2);
    let pl = parcels_list(d, true);
    composed(
        format!("Order #{} · {}", d.k("orderNumber").t(), if parts == 2 { "Two parcels".to_string() } else { format!("{parts} parcels") }),
        vec![if pl.is_null() { order_items(d, items_plain()) } else { pl }, button(a, track_label(d, "Track your order"))],
    )
}

trait LenOr {
    fn n_len_or(self, n: usize) -> usize;
}
impl LenOr for J<'_> {
    /// `x?.length ?? n`.
    fn n_len_or(self, n: usize) -> usize {
        if self.v().and_then(Value::as_array).is_some() {
            self.len()
        } else {
            n
        }
    }
}

// updates.ts
fn cancelled(d: J, a: Option<&Action>) -> Composed {
    let r = d.k("refund");
    composed(
        format!("Order #{} · Cancelled", d.k("orderNumber").t()),
        vec![
            if r.some() {
                status(
                    "good",
                    &format!("{} is on its way back", r.k("amountLabel").t()),
                    Some(format!("We have refunded it to {}.{}", r.k("methodLabel").t(), if r.k("etaLabel").truthy() { format!(" It usually shows up in {}.", r.k("etaLabel").t()) } else { String::new() })),
                )
            } else {
                NIL
            },
            shop_button(d, "Shop again", a),
            order_items(d, items("Cancelled items")),
        ],
    )
}

fn edited(d: J, a: Option<&Action>) -> Composed {
    let due = if d.k("balance").k("kind").is("edit") { Some(d.k("balance")) } else { None };
    composed(
        format!("Order #{} · Updated", d.k("orderNumber").t()),
        vec![
            notice("accent", "What changed", Some(format!("Your new total is {}.", d.k("totalLabel").t()))),
            order_items(d, ItemsOpts { title: Some("Your order now".into()), totals: true, total_heading: Some("New total".into()), after_total: None }),
            match due {
                Some(b) => json!({"kind": "text", "text": format!("You paid {} · {} left to pay", b.k("depositLabel").t(), b.k("dueLabel").t()), "muted": true}),
                None => NIL,
            },
            match due {
                Some(b) if d.k("actionUrl").truthy() => btn(&format!("Pay {}", b.k("dueLabel").t()), &d.k("actionUrl").t()),
                _ => button(a, None),
            },
        ],
    )
}

fn order_link(d: J, a: Option<&Action>) -> Composed {
    composed(
        format!("Order #{}", d.k("orderNumber").t()),
        vec![
            facts(vec![lv("Order", format!("#{}", d.k("orderNumber").t())), obj().set("label", "Total").set("value", d.k("totalLabel").val()).set("strong", true).b(), lv("Payment", payment_line(d))]),
            button(a, Some("Open your order")),
            order_items(d, items_plain()),
        ],
    )
}

fn document_copy(d: J) -> Composed {
    let file = d.k("links").i(0);
    let doc = d.k("document");
    let name = if doc.k("fileName").some() {
        doc.k("fileName").val()
    } else {
        let l = d.k("documentLabel");
        json!(if l.truthy() {
            let s = l.t();
            let mut ch = s.chars();
            match ch.next() {
                Some(f) => format!("{}{}", f.to_uppercase(), ch.as_str()),
                None => s,
            }
        } else {
            "Invoice".to_string()
        })
    };
    let mut rows = vec![];
    if doc.k("number").truthy() {
        rows.push(lv("Invoice no.", doc.k("number").val()));
    }
    if doc.k("gstin").truthy() {
        rows.push(lv("Our GSTIN", doc.k("gstin").val()));
    }
    if d.k("totalLabel").truthy() {
        rows.push(obj().set("label", "Total incl. GST").set("value", d.k("totalLabel").val()).set("strong", true).b());
    }
    composed(
        format!("Order #{} · Invoice", d.k("orderNumber").t()),
        vec![
            obj()
                .set("kind", "attachment")
                .set("badge", "PDF")
                .set("name", name)
                .set("meta", format!("For order #{}", d.k("orderNumber").t()))
                .set("link", if file.truthy() { json!({"label": "Download", "url": file.k("url").val()}) } else { NIL })
                .b(),
            facts(rows),
            if d.k("orderUrl").truthy() { btn("View your order", &d.k("orderUrl").t()) } else { NIL },
        ],
    )
}

fn gift_card(d: J, a: Option<&Action>) -> Composed {
    let gc = d.k("giftCard");
    let mut blocks = vec![
        if gc.some() {
            json!({
                "kind": "coupon",
                "label": "Your code",
                "code": gc.k("code").val(),
                "note": format!("Use it at checkout. Any balance stays on the card.{}", if gc.k("expiresLabel").truthy() { format!(" Valid until {}.", gc.k("expiresLabel").t()) } else { String::new() }),
                "value": gc.k("balanceLabel").val(),
                "valueNote": "Gift card",
            })
        } else {
            NIL
        },
        if gc.k("message").truthy() { quote("A note for you", gc.k("message").val(), Some("accent")) } else { NIL },
        shop_button(d, "Start shopping", a),
    ];
    blocks.extend(popular(d, "Popular right now"));
    composed("Gift card".into(), blocks)
}

// payments.ts
fn pref(d: J) -> String {
    if d.k("draftNumber").truthy() {
        format!("D{}", d.k("draftNumber").t())
    } else {
        d.k("orderNumber").t()
    }
}

fn how_to_pay(d: J) -> Value {
    let lines = d.k("paymentInstructions").arr();
    if lines.is_empty() {
        NIL
    } else {
        json!({"kind": "facts", "look": "soft", "rows": instruction_rows(lines)})
    }
}

fn received(d: J, a: Option<&Action>) -> Composed {
    let m = d.k("paymentMethodLabel");
    let body = if m.truthy() {
        Some(if d.k("paymentRef").truthy() { format!("{} · ref {}", m.t(), d.k("paymentRef").t()) } else { format!("Paid by {}", m.t()) })
    } else {
        None
    };
    composed(
        format!("Order #{} · Paid", d.k("orderNumber").t()),
        vec![status("good", "Paid in full", body), button(a, None), invoice_file(d), order_items(d, ItemsOpts { title: Some("Your order".into()), totals: true, ..Default::default() }), whatsapp_button(d, true)],
    )
}

fn pending(d: J, a: Option<&Action>) -> Composed {
    composed(
        format!("Order #{} · Payment not finished", d.k("orderNumber").t()),
        vec![notice("accent", "Did the page close?", Some("If the payment failed or the page closed, you can try again.".into())), button(a, None), order_items(d, items("Waiting in your order"))],
    )
    .lead(Some("We are holding your items for now.".into()))
}

fn reminder(d: J, a: Option<&Action>) -> Composed {
    composed(
        format!("Order #{} · On hold", d.k("orderNumber").t()),
        vec![
            how_to_pay(d),
            if d.k("paymentInstructions").len() > 0 { status("accent", &format!("Put #{} in the payment note", pref(d)), Some("So we can match your money to this order.".into())) } else { NIL },
            button(a, None),
            order_items(d, items("Your order")),
        ],
    )
}

fn transfer_requested(d: J, a: Option<&Action>) -> Composed {
    let mut st = vec![stat("Amount to pay", d.k("totalLabel").val(), Some("accent"))];
    if d.k("deadlineLabel").truthy() {
        st.push(stat("Pay by", d.k("deadlineLabel").val(), None));
    }
    composed(format!("Order #{} · Received", d.k("orderNumber").t()), vec![json!({"kind": "stats", "items": st}), how_to_pay(d), button(a, None), order_items(d, items("Your order"))])
}

fn cod_confirm(d: J, a: Option<&Action>) -> Composed {
    let ship = d.k("shipTo").arr();
    let city = ship.last().map(j).filter(|c| c.truthy());
    let mut st = vec![stat("Pay on delivery", d.k("totalLabel").val(), Some("accent"))];
    if let Some(c) = city {
        st.push(stat("Delivery to", c.val(), None));
    }
    composed(
        format!("Order #{} · Cash on delivery", d.k("orderNumber").t()),
        vec![
            json!({"kind": "stats", "items": st}),
            match a {
                Some(a) => json!({"kind": "button", "label": "Yes, confirm my order", "url": a.url, "secondary": {"label": "Cancel it", "url": a.url}}),
                None => NIL,
            },
            order_items(d, items("Your order")),
        ],
    )
}

fn pay_online(d: J, a: Option<&Action>) -> Composed {
    let total = d.k("totalLabel").t();
    composed(
        format!("Order #{} · Pay online", d.k("orderNumber").t()),
        vec![notice("accent", &format!("Pay {total} online"), Some("UPI, card or netbanking. Nothing else in your order changes.".into())), button(a, Some(&format!("Pay {total} online"))), order_items(d, items("Your order"))],
    )
    .lead(Some("Cash on delivery is not available at your address.".into()))
}

fn balance_due(d: J, a: Option<&Action>) -> Composed {
    let b = d.k("balance");
    let edit = b.k("kind").is("edit");
    let on = d.k("orderNumber").t();
    composed(
        if edit { format!("Order #{on} · Balance due") } else { format!("Pre-order #{on} · Balance due") },
        vec![
            if b.some() { json!({"kind": "stats", "items": [stat("Paid so far", b.k("depositLabel").val(), None), stat("Balance due", b.k("dueLabel").val(), Some("accent"))]}) } else { NIL },
            button(a, None),
            order_items(d, items(if edit { "Your order" } else { "Your pre-order" })),
        ],
    )
}

fn balance_reminder(d: J, a: Option<&Action>) -> Composed {
    let b = d.k("balance");
    let on = d.k("orderNumber").t();
    let rows = if b.some() {
        let mut r = vec![
            lv("Order total", d.k("totalLabel").val()),
            lv("Paid so far", b.k("depositLabel").val()),
            obj().set("label", "Balance due").set("value", b.k("dueLabel").val()).set("strong", true).b(),
        ];
        if b.k("payByLabel").truthy() {
            r.push(lv("Pay by", b.k("payByLabel").val()));
        }
        facts(r)
    } else {
        NIL
    };
    composed(if b.k("kind").is("edit") { format!("Order #{on} · Reminder") } else { format!("Pre-order #{on} · Reminder") }, vec![rows, button(a, None), order_items(d, items_plain())])
}

fn balance_received(d: J, a: Option<&Action>) -> Composed {
    let on = d.k("orderNumber").t();
    let mut meta = vec![lv("Order", format!("#{on}")), lv("Status", "Paid · awaiting stock")];
    if d.k("route").k("etaLabel").truthy() {
        meta.push(lv("Expected", d.k("route").k("etaLabel").val()));
    }
    composed(
        format!("Pre-order #{on} · Paid in full"),
        vec![
            status("good", &format!("Paid in full · {}", d.k("totalLabel").t()), Some("We ship as soon as it reaches our warehouse.".into())),
            route_ticket(d, TicketOpts { progress: "waiting", meta, foot: NIL, vehicle: None, via: None }),
            button(a, None),
            order_items(d, items("Your pre-order")),
        ],
    )
}

fn refund_issued(d: J, a: Option<&Action>) -> Composed {
    let r = d.k("refund");
    composed(
        format!("Order #{} · Refund", d.k("orderNumber").t()),
        vec![
            if r.some() { json!({"kind": "stats", "items": [stat("Refunded", r.k("amountLabel").val(), Some("good")), stat("Reaches you in", r.k("etaLabel").t_or("Right away"), None)]}) } else { NIL },
            if r.some() { facts(vec![lv("Refunded to", r.k("methodLabel").val())]) } else { NIL },
            button(a, None),
        ],
    )
}

fn draft_invoice(d: J, a: Option<&Action>) -> Composed {
    let sc = d.k("storeCredit");
    let credit = if sc.k("appliedLabel").truthy() && sc.k("toPayLabel").truthy() {
        Some(json!([{"label": "Store credit", "amount": sc.k("appliedLabel").val()}, {"label": "To pay", "amount": sc.k("toPayLabel").val()}]))
    } else {
        None
    };
    let file = d.k("links").i(0);
    let r = pref(d);
    let pay = if sc.k("toPayLabel").some() { sc.k("toPayLabel").t() } else { d.k("totalLabel").t() };
    composed(
        format!("Order #{r} · Invoice"),
        vec![
            if file.truthy() { json!({"kind": "attachment", "badge": "PDF", "name": format!("Invoice {r}"), "link": {"label": "Download", "url": file.k("url").val()}}) } else { NIL },
            order_items(d, ItemsOpts { title: Some("Your order".into()), totals: true, total_heading: None, after_total: credit }),
            button(a, Some(&format!("Pay {pay}"))),
            order_columns(d),
        ],
    )
}

fn unpaid_cancelled(d: J, a: Option<&Action>) -> Composed {
    composed(
        format!("Order #{} · Cancelled", d.k("orderNumber").t()),
        vec![
            notice("bad", "Payment not received", Some("The items have been released. If you did pay, reply to this email and we will check.".into())),
            shop_button(d, "Order again", a),
            order_items(d, items("Cancelled items")),
        ],
    )
}

// returns.ts
fn ret_kicker(d: J, state: &str) -> String {
    let r = d.k("returnInfo");
    if r.some() {
        if r.k("kind").is("warranty") {
            format!("Warranty claim {} · {state}", r.k("label").t())
        } else {
            format!("Return {} · {state}", r.k("label").t())
        }
    } else {
        format!("Order #{} · {state}", d.k("orderNumber").t())
    }
}

fn return_ticket(d: J, progress: &'static str, via: Option<&str>, meta: Vec<Value>, foot: Value) -> Value {
    let r = d.k("route");
    if r.nullish() {
        return NIL;
    }
    let src = if progress == "waiting" { None } else { email_asset(d.k("brand").k("shopUrl").s(), "truck") };
    obj()
        .set("kind", "ticket")
        .set("labels", json!({"from": "Pickup from", "to": "Back to"}))
        .set("from", r.k("to").val())
        .set("fromNote", r.k("toNote").val())
        .set("to", r.k("from").val())
        .set("toNote", r.k("fromNote").val())
        .opt("via", via)
        .set("meta", Value::Array(meta))
        .set("foot", foot)
        .set("progress", progress)
        .raw("vehicleSrc", src.map(Value::String).unwrap_or(NIL))
        .b()
}

fn returning(d: &Value, badge: Option<&str>) -> Value {
    let b = badged(d, badge);
    order_items(j(&b), items("You are returning"))
}

fn requested(d: J, dv: &Value, a: Option<&Action>) -> Composed {
    let info = d.k("returnInfo");
    let mut meta = vec![lv("Status", "Waiting for approval")];
    if info.k("reasonLabel").truthy() {
        meta.push(lv("Reason", info.k("reasonLabel").val()));
    }
    if info.some() {
        meta.push(lv("Return", info.k("label").val()));
    }
    composed(
        ret_kicker(d, "Requested"),
        vec![
            return_ticket(d, "waiting", Some("Not picked up yet"), meta, json!({"line": "Keep it in its box for now", "note": "Do not send it until we approve the return."})),
            returning(dv, info.k("reasonLabel").s()),
            button(a, None),
        ],
    )
}

fn approved(d: J, dv: &Value, a: Option<&Action>) -> Composed {
    let info = d.k("returnInfo");
    let courier = info.k("pickup").is("courier");
    let ticket = if courier {
        let meta = if info.k("pickupWaybill").truthy() { vec![lv("Pickup AWB", info.k("pickupWaybill").val())] } else { vec![lv("Status", "A courier picks it up")] };
        return_ticket(d, "moving", None, meta, json!({"line": "Pack it in its box, tags on", "note": "The courier brings the label."}))
    } else {
        NIL
    };
    let first = if !ticket.is_null() {
        ticket
    } else if courier {
        notice("accent", "Pack it in its box, tags on", Some("The courier brings the label.".into()))
    } else {
        notice("accent", "Send it back to us", Some("Pack it in its box, tags on, and send it to our warehouse. Keep the receipt.".into()))
    };
    composed(ret_kicker(d, "Approved"), vec![first, returning(dv, None), button(a, None)])
}

fn rejected(d: J, dv: &Value, a: Option<&Action>) -> Composed {
    let name = shopper_name(d);
    let note = d.k("returnInfo").k("decisionNote");
    let b = badged(dv, Some("Not accepted"));
    composed(
        ret_kicker(d, "Not accepted"),
        vec![
            if note.truthy() { notice("bad", "Why", Some(note.t())) } else { NIL },
            muted("Think we got it wrong? Reply with a photo and we will look again."),
            order_items(j(&b), items_plain()),
            button(a, None),
        ],
    )
    .lead(Some(if name.is_empty() { "We are sorry.".into() } else { format!("We are sorry, {name}.") }))
}

fn ret_received(d: J, dv: &Value, a: Option<&Action>) -> Composed {
    let info = d.k("returnInfo");
    let b = badged(dv, Some("Received"));
    composed(
        ret_kicker(d, "Received"),
        vec![
            return_ticket(d, "done", Some("Arrived"), if info.some() { vec![lv("Return", info.k("label").val())] } else { vec![] }, NIL),
            status("good", "Checked and accepted", Some("We will email you as soon as your refund goes out.".into())),
            order_items(j(&b), items_plain()),
            button(a, None),
        ],
    )
}

fn ret_refunded(d: J, dv: &Value, a: Option<&Action>) -> Composed {
    let info = d.k("returnInfo");
    let b = badged(dv, Some("Refunded"));
    composed(
        ret_kicker(d, "Refunded"),
        vec![
            if info.k("refundLabel").truthy() {
                json!({"kind": "stats", "items": [stat("Refunded", info.k("refundLabel").val(), Some("good")), stat("Refunded to", if info.k("refundMethod").is("store_credit") { "Store credit" } else { "Your original payment" }, None)]})
            } else {
                NIL
            },
            order_items(j(&b), items_plain()),
            button(a, None),
        ],
    )
}

fn exchanged(d: J, dv: &Value, a: Option<&Action>) -> Composed {
    let claim = d.k("returnInfo").k("kind").is("warranty");
    let mut meta = vec![lv("New order", format!("#{}", d.k("orderNumber").t()))];
    if d.k("route").k("via").truthy() {
        meta.push(lv("Courier", d.k("route").k("via").val()));
    }
    if d.k("route").k("etaLabel").truthy() {
        meta.push(lv("Arrives", d.k("route").k("etaLabel").val()));
    }
    let oon = d.k("returnInfo").k("originalOrderNumber");
    let b = badged(dv, Some("Replacement"));
    composed(
        ret_kicker(d, if claim { "Replacement" } else { "Exchange" }),
        vec![
            route_ticket(d, TicketOpts { progress: "moving", meta, foot: json!({"line": if oon.truthy() { format!("Replacement for order #{}", oon.t()) } else { "Your replacement".into() }}), vehicle: None, via: None }),
            order_items(j(&b), items("We are sending you")),
            button(a, if d.k("trackingUrl").truthy() { Some(if claim { "Track your replacement" } else { "Track your exchange" }) } else { None }),
        ],
    )
}

// marketing.ts
fn stock_product(d: J, badge: Option<&str>) -> Value {
    let b = d.k("backInStock");
    if b.nullish() {
        return NIL;
    }
    obj().set("kind", "product").set("title", b.k("productTitle").val()).set("note", b.k("variantTitle").val()).set("url", b.k("productUrl").val()).opt("badge", badge).b()
}

fn review_rows(d: J, max: usize) -> Vec<Value> {
    d.k("review").k("items").arr().iter().take(max).map(|i| obj().set("kind", "product").set("title", j(i).k("title").val()).set("note", "Tap to rate →").set("imageUrl", j(i).k("imageUrl").val()).set("url", j(i).k("url").val()).b()).collect()
}

fn order_or_review(d: J, what: &str) -> String {
    if d.k("orderNumber").truthy() {
        format!("Order #{} · {what}", d.k("orderNumber").t())
    } else {
        "Your review".into()
    }
}

fn question_lead(title: J) -> Option<String> {
    title.truthy().then(|| format!("About the {}", title.t()))
}

fn affiliate_block(d: J) -> Value {
    let a = d.k("affiliate");
    if a.nullish() {
        return NIL;
    }
    match a.k("kind").t().as_str() {
        "approved" => {
            let mut rows = vec![];
            if a.k("link").truthy() {
                rows.push(lv("Your link", a.k("link").val()));
            }
            if a.k("couponCode").truthy() {
                rows.push(lv("Your code", a.k("couponCode").val()));
            }
            if rows.is_empty() {
                NIL
            } else {
                facts(rows)
            }
        }
        "sale" => {
            if a.k("amountLabel").truthy() {
                json!({"kind": "stats", "items": [stat("You earn", a.k("amountLabel").val(), Some("accent"))]})
            } else {
                NIL
            }
        }
        "payout" => {
            let mut rows = vec![];
            if a.k("amountLabel").truthy() {
                rows.push(obj().set("label", "Paid").set("value", a.k("amountLabel").val()).set("strong", true).b());
            }
            if a.k("tdsLabel").truthy() {
                rows.push(lv("TDS deducted", a.k("tdsLabel").val()));
            }
            if a.k("reference").truthy() {
                rows.push(lv("Reference", a.k("reference").val()));
            }
            facts(rows)
        }
        "rejected" if a.k("reason").truthy() => notice("neutral", "Their note", Some(a.k("reason").t())),
        _ => NIL,
    }
}

fn pts(n: J) -> String {
    format!("{} {}", n.t(), if n.n() == Some(1.0) { "point" } else { "points" })
}

fn marketing(id: &str, d: J, a: Option<&Action>) -> Option<Composed> {
    let store = d.k("storeName").t();
    let r = d.k("review");
    Some(match id {
        "welcome_coupon" => {
            let w = d.k("welcome");
            let mut blocks = vec![
                if w.some() { obj().set("kind", "coupon").set("label", "Your code").set("code", w.k("code").val()).set("note", w.k("terms").val()).set("value", w.k("valueLabel").val()).set("valueNote", "Off").b() } else { NIL },
                shop_button(d, "Start shopping", a),
            ];
            blocks.extend(popular(d, "Popular right now"));
            composed(format!("Welcome to {store}"), blocks)
        }
        "checkout_recovery" => composed("Your basket".into(), vec![order_items(d, items("Your basket")), button(a, None)])
            .lead((d.k("lines").len() > 0).then(|| format!("You left {} worth {}.", item_count(d), d.k("totalLabel").t()))),
        "back_in_stock_confirm" => composed("Back-in-stock alert".into(), vec![stock_product(d, None), button(a, Some("Yes, alert me")), muted("Did not ask for this? Ignore it and nothing happens.")]).lead(Some("One tap and we will email you when it is back.".into())),
        "back_in_stock_alert" => composed("Back in stock".into(), vec![stock_product(d, Some("In stock")), button(a, None), muted("Popular items sell out fast, and we cannot hold stock.")])
            .lead(d.k("backInStock").some().then(|| format!("{} is available again.", d.k("backInStock").k("productTitle").t()))),
        "review_request" => {
            let mut b = review_rows(d, 6);
            b.push(button(a, None));
            composed(order_or_review(d, "Review"), b).lead(Some("Tap a product to rate it. It takes 30 seconds.".into()))
        }
        "review_reminder" => {
            let mut b = review_rows(d, 1);
            b.push(button(a, None));
            composed(order_or_review(d, "Reminder"), b)
        }
        "review_reply" => {
            let rating = r.k("rating");
            let stars = if rating.truthy() {
                let n = rating.n().unwrap_or(0.0);
                let n = ((n + 0.5).floor()).clamp(0.0, 5.0) as usize;
                Some(format!("Your rating: {}{}", "★".repeat(n), "☆".repeat(5 - n)))
            } else {
                None
            };
            composed(
                "Your review".into(),
                vec![
                    stars.map(|s| json!({"kind": "text", "text": s, "muted": true})).unwrap_or(NIL),
                    if r.k("text").truthy() { quote("You wrote", r.k("text").val(), None) } else { NIL },
                    if r.k("reply").truthy() { quote(&format!("{store} replied"), r.k("reply").val(), Some("accent")) } else { NIL },
                    button(a, None),
                ],
            )
            .lead(Some(if r.k("productTitle").truthy() { format!("Thanks for reviewing the {}.", r.k("productTitle").t()) } else { "Thanks for your review.".into() }))
        }
        "review_reward" => composed(
            "Your review".into(),
            vec![
                if r.k("rewardCode").truthy() {
                    obj()
                        .set("kind", "coupon")
                        .set("label", "Your code")
                        .set("code", r.k("rewardCode").val())
                        .set("note", if r.k("rewardUntil").truthy() { format!("Your next order · valid till {}", r.k("rewardUntil").t()) } else { "Your next order".into() })
                        .set("value", r.k("rewardLabel").val())
                        .b()
                } else {
                    NIL
                },
                button(a, None),
            ],
        )
        .lead(Some("Your review is live, photos and all.".into())),
        "points_expiring" => {
            let p = d.k("points");
            composed(
                "Your points".into(),
                vec![
                    if p.some() {
                        json!({"kind": "stats", "items": [stat("Run out soon", pts(p.k("expiringPoints")), Some("bad")), stat("Last day", p.k("lastDay").val(), None), stat("You have", pts(p.k("balancePoints")), Some("good"))]})
                    } else {
                        NIL
                    },
                    button(a, None),
                ],
            )
            .lead(Some("Each point is ₹1 off at checkout when you tick Store credit.".into()))
        }
        "question_answered" => composed(
            "Your question".into(),
            vec![
                if r.k("question").truthy() { quote("You asked", r.k("question").val(), None) } else { NIL },
                if r.k("answer").truthy() { quote(&format!("{store} answered"), r.k("answer").val(), Some("accent")) } else { NIL },
                button(a, None),
            ],
        )
        .lead(question_lead(r.k("productTitle"))),
        "customer_message" => {
            let note = super::js::trim(&d.k("custom").k("message").t_or("")).to_string();
            composed(
                format!("A message from {store}"),
                vec![if note.is_empty() { NIL } else { quote(&format!("{store} team"), note, None) }, if d.k("orderUrl").truthy() { btn("View your order", &d.k("orderUrl").t()) } else { NIL }],
            )
            .owns()
        }
        "affiliate_update" => {
            let intro = copy("affiliate_update", d).map(|c| c.intro).unwrap_or_default();
            composed("Affiliate program".into(), vec![affiliate_block(d), button(a, None)]).lead(Some(first_paragraph(&intro)))
        }
        "year_recap" => {
            let year = if d.k("recap").k("year").some() { d.k("recap").k("year").t() } else { chrono::Datelike::year(&chrono::Utc::now()).to_string() };
            composed(
                format!("Your {year} recap"),
                vec![
                    json!({"kind": "divider", "label": "Inside your recap"}),
                    json!({"kind": "stats", "items": (["Orders", "Top brand", "Your rank"].iter().map(|l| stat(l, "?", Some("accent"))).collect::<Vec<_>>())}),
                    if d.k("recap").k("hasGift").truthy() { notice("accent", "A thank-you gift is waiting on the last slide. Open your recap to get your code.", None) } else { NIL },
                    button(a, None),
                ],
            )
        }
        _ => return None,
    })
}

// team.ts
fn soft_rows(list: Vec<(&str, J)>) -> Value {
    let kept: Vec<Value> = list.into_iter().filter(|(_, v)| v.truthy()).map(|(l, v)| lv(l, v.val())).collect();
    if kept.is_empty() {
        NIL
    } else {
        json!({"kind": "facts", "look": "soft", "rows": kept})
    }
}

fn team(id: &str, d: J, a: Option<&Action>) -> Option<Composed> {
    Some(match id {
        "staff_new_order" => {
            let who = if d.k("shipTo").i(0).some() { d.k("shipTo").i(0).t() } else { d.k("customerName").t() };
            let total = d.k("totalLabel").t();
            let pl = payment_line(d);
            let lead = [who, total.clone(), pl.clone()].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" · ");
            let mut meta = vec![lv("Order", format!("#{}", d.k("orderNumber").t()))];
            if d.k("route").k("via").truthy() {
                meta.push(lv("Delivery", d.k("route").k("via").val()));
            }
            let ship = d.k("shipTo").arr();
            let foot = if !ship.is_empty() { json!({"line": format!("Ship to: {}", ship.iter().map(tstr).collect::<Vec<_>>().join(", ")), "note": "Book the courier from the order page."}) } else { NIL };
            composed(
                "New order".into(),
                vec![
                    json!({"kind": "stats", "items": [stat("Order total", d.k("totalLabel").val(), Some("accent")), stat("Payment", pl, None)]}),
                    order_items(d, items_plain()),
                    route_ticket(d, TicketOpts { progress: "moving", meta, foot, vehicle: None, via: None }),
                    button(a, None),
                ],
            )
            .lead(Some(lead))
        }
        "contact_message" => {
            let m = d.k("contactMessage");
            composed(
                "Contact form".into(),
                vec![soft_rows(vec![("Name", m.k("name")), ("Email", m.k("email")), ("Phone", m.k("phone"))]), if m.k("text").truthy() { quote("They wrote", m.k("text").val(), None) } else { NIL }],
            )
            .lead(m.k("path").truthy().then(|| format!("From {}", m.k("path").t())))
        }
        "question_asked" => {
            let r = d.k("review");
            composed(
                "Product question".into(),
                vec![
                    if r.k("question").truthy() { quote(&format!("{} asked", r.k("askerName").t_or_falsy("A shopper")), r.k("question").val(), Some("accent")) } else { NIL },
                    if r.k("askerEmail").truthy() { soft_rows(vec![("Email", r.k("askerEmail"))]) } else { NIL },
                    button(a, None),
                ],
            )
            .lead(question_lead(r.k("productTitle")))
        }
        "affiliate_application" => {
            let af = d.k("affiliate");
            composed(
                "Affiliates".into(),
                vec![
                    soft_rows(vec![("Name", af.k("name")), ("Email", af.k("email")), ("Posts on", af.k("social")), ("Why they want to join", af.k("message"))]),
                    if af.k("adminUrl").truthy() { btn("Approve or decline", &af.k("adminUrl").t()) } else { NIL },
                ],
            )
            .lead(Some("Waiting for your approval.".into()))
        }
        "unpaid_cancel_notice" => composed(
            "Unpaid order".into(),
            vec![
                notice(
                    "bad",
                    &if d.k("deadlineLabel").truthy() { format!("Cancels on {}", d.k("deadlineLabel").t()) } else { "It will be cancelled soon".into() },
                    Some("If the money has arrived, mark the order as paid before then. The customer has not been told.".into()),
                ),
                button(a, None),
                order_items(d, items_plain()),
            ],
        ),
        "purchase_order" => {
            let po = d.k("purchaseOrder");
            let mut rows = vec![];
            if po.some() {
                rows.push(lv("PO number", po.k("numberLabel").val()));
            }
            rows.push(obj().set("label", "Total").set("value", d.k("totalLabel").val()).set("strong", true).b());
            if po.k("expectedLabel").truthy() {
                rows.push(lv("Expected by", po.k("expectedLabel").val()));
            }
            composed(
                if po.k("numberLabel").truthy() { format!("Purchase order {}", po.k("numberLabel").t()) } else { "Purchase order".into() },
                vec![
                    if po.some() { json!({"kind": "attachment", "badge": "PDF", "name": format!("{}.pdf", po.k("numberLabel").t())}) } else { NIL },
                    facts(rows),
                    order_items(d, items_plain()),
                    if po.k("message").truthy() { json!({"kind": "text", "text": po.k("message").val()}) } else { NIL },
                ],
            )
        }
        "staff_invite" => {
            let inv = d.k("staffInvite");
            composed(
                "Team invitation".into(),
                vec![button(a, None), soft_rows(vec![("Store", d.k("storeName")), ("Your role", inv.k("roleLabel")), ("Invited by", inv.k("inviterEmail"))]), muted("Sign in with this email address to get started.")],
            )
        }
        "plan_bill" => {
            let b = d.k("planBill");
            composed(
                "Your bill".into(),
                vec![
                    if b.some() { facts(vec![obj().set("label", "Amount").set("value", b.k("amountLabel").val()).set("strong", true).b(), lv("Due", b.k("dueLabel").val()), lv("For", b.k("what").val())]) } else { NIL },
                    button(a, None),
                ],
            )
        }
        "bug_report_update" => {
            let r = d.k("bugReport");
            composed(
                "Your bug report".into(),
                vec![if r.some() { status("good", if r.k("status").is("live") { "Fixed and live" } else { "Fixed" }, Some(format!("“{}”", r.k("title").t()))) } else { NIL }, button(a, None)],
            )
        }
        "staff_daily_summary" => {
            let s = d.k("dailySummary");
            composed(
                "Daily summary".into(),
                vec![
                    if s.some() { json!({"kind": "stats", "items": [stat("Orders", s.k("orders").t(), None), stat("Sales", s.k("salesLabel").val(), Some("accent")), stat("To ship", s.k("toShip").t(), None)]}) } else { NIL },
                    button(a, None),
                ],
            )
        }
        _ => return None,
    })
}

fn chat_quote(m: &Value) -> Value {
    let m = j(m);
    quote(&chat_line_label(m), m.k("text").val(), if m.k("from").is("store") { Some("accent") } else { None })
}

fn chat_blocks(d: J, note: &str) -> Vec<Value> {
    let c = d.k("chat");
    let mut b = vec![if c.k("earlier").truthy() { muted(&chat_earlier(c.k("earlier").n().unwrap_or(0.0))) } else { NIL }];
    b.extend(c.k("messages").arr().iter().map(chat_quote));
    b.push(if d.k("actionUrl").truthy() { btn("Continue the chat", &d.k("actionUrl").t()) } else { NIL });
    b.push(muted(note));
    b
}

fn seo(d: J, a: Option<&Action>) -> Composed {
    let s = d.k("seoWeekly");
    if s.nullish() {
        return composed("Weekly SEO".into(), vec![button(a, None)]);
    }
    let movers = |title: &str, list: &[Value]| -> Vec<Value> {
        if list.is_empty() {
            return vec![];
        }
        vec![json!({"kind": "divider", "label": title}), facts(list.iter().map(|m| lv(&j(m).k("title").t(), seo_move(j(m).k("from"), j(m).k("to")))).collect())]
    };
    let quiet = s.k("up").len() + s.k("down").len() == 0;
    let mut b = vec![
        json!({"kind": "stats", "items": [stat("Clicks from Google (last 28 days)", s.k("clicksLabel").val(), Some("accent")), stat("Times Google showed you (last 28 days)", s.k("impressionsLabel").val(), None)]}),
        if quiet { json!({"kind": "text", "text": "No big moves this week. Your search listings held steady."}) } else { NIL },
    ];
    b.extend(movers("Moved up", s.k("up").arr()));
    b.extend(movers("Moved down", s.k("down").arr()));
    let sugg = s.k("suggestions").arr();
    if !sugg.is_empty() {
        b.push(json!({"kind": "divider", "label": "Try these next"}));
        b.push(json!({"kind": "facts", "look": "soft", "rows": sugg.iter().map(|x| lv(&j(x).k("title").t(), seo_suggestion(j(x)))).collect::<Vec<_>>()}));
    }
    b.push(button(a, None));
    b.push(json!({"kind": "text", "muted": true, "text": if s.k("sinceLastWeek").truthy() { "Moves are against last week." } else { "First weekly email: moves are against the 28 days before." }}));
    composed("Weekly SEO".into(), b)
}

/// `composeEmail(template, d, action)`; None for a message not on the blocks (the two reports).
pub fn compose(id: &str, dv: &Value, a: Option<&Action>) -> Option<Composed> {
    let d = j(dv);
    let store = d.k("storeName").t();
    if let Some(c) = marketing(id, d, a) {
        return Some(c);
    }
    if let Some(c) = team(id, d, a) {
        return Some(c);
    }
    Some(match id {
        "order_placed" => order_placed(d, a),
        "login_code" => composed(format!("Sign in to {store}"), vec![code_block(d), if d.k("actionUrl").truthy() { json!({"kind": "divider", "label": "or skip the code"}) } else { NIL }, if d.k("actionUrl").truthy() { btn("Sign in with one tap", &d.k("actionUrl").t()) } else { NIL }, muted("Did not ask for this? You can ignore this email. Nobody can sign in without the code, and we will never ask you for it on a call.")])
            .lead(Some("Enter it on the sign-in page. It works for 10 minutes.".into())),
        "account_deletion_code" => composed("Delete your account".into(), vec![code_block(d), notice("bad", "This cannot be undone", Some("We erase your profile, addresses and wishlist. We keep only the invoices the law makes us keep.".into())), muted("Changed your mind? Ignore this email and nothing happens.")])
            .heading("Confirm you want to delete your account.")
            .lead(Some("Enter this code on the account page.".into())),
        "email_change_code" => composed("Sign-in & security".into(), vec![code_block(d), muted(&format!("This makes this address the one you sign in to {store} with."))])
            .heading("Confirm your new email.")
            .lead(Some("Enter this code on the Sign-in & security page.".into())),
        "login_link" => composed(format!("Sign in to {store}"), vec![button(a, None), a.map(|a| muted(&format!("Or paste this link in your browser: {}", a.url))).unwrap_or(NIL), muted("Not you? Ignore this email. Nobody can sign in without the link.")]),
        "newsletter_confirm" => composed(format!("{store} newsletter"), vec![button(a, Some("Yes, sign me up")), muted("Did not sign up? Ignore this email and we will not write again.")]),
        "email_changed" => {
            let outro = copy("email_changed", d).map(|c| c.outro).unwrap_or_default();
            let mut c = composed("Sign-in & security".into(), vec![status("accent", "Sign-in codes no longer come to this address.", None), notice("bad", "Was this not you?", Some(outro))]);
            c.lead = d.k("emailChange").some().then(|| format!("You now sign in with {}.", d.k("emailChange").k("newEmail").t()));
            c
        }
        "order_shipped" => shipped(d, a),
        "out_for_delivery" => out_for_delivery(d, a),
        "delivered" => delivered(d, a),
        "delivery_failed" => failed(d, a),
        "shipping_update" => shipping_update(d, a),
        "order_split" => split(d, a),
        "order_cancelled" => cancelled(d, a),
        "order_edited" => edited(d, a),
        "order_link" => order_link(d, a),
        "document_copy" => document_copy(d),
        "gift_card_issued" => gift_card(d, a),
        "payment_received" => received(d, a),
        "payment_pending" => pending(d, a),
        "payment_reminder" => reminder(d, a),
        "transfer_requested" => transfer_requested(d, a),
        "cod_confirm" => cod_confirm(d, a),
        "cod_pay_online" => pay_online(d, a),
        "balance_request" => balance_due(d, a),
        "balance_reminder" => balance_reminder(d, a),
        "balance_received" => balance_received(d, a),
        "refund_issued" => refund_issued(d, a),
        "draft_invoice" => draft_invoice(d, a),
        "unpaid_cancelled" => unpaid_cancelled(d, a),
        "return_requested" => requested(d, dv, a),
        "return_approved" => approved(d, dv, a),
        "return_rejected" => rejected(d, dv, a),
        "return_received" => ret_received(d, dv, a),
        "return_refunded" => ret_refunded(d, dv, a),
        "return_exchanged" => exchanged(d, dv, a),
        "staff_seo_weekly" => seo(d, a),
        "chat_reply" => composed("New reply".into(), chat_blocks(d, CHAT_REPLY_NOTE)),
        "chat_transcript" => composed("Your chat".into(), chat_blocks(d, CHAT_TRANSCRIPT_NOTE)),
        "staff_chat_waiting" => {
            let list = d.k("chatWaiting");
            let mut b = vec![];
            for tt in list.k("threads").arr() {
                let tt = j(tt);
                b.push(json!({"kind": "divider", "label": format!("{} · {}", tt.k("name").t(), tt.k("waitingLabel").t())}));
                b.extend(tt.k("messages").arr().iter().map(chat_quote));
                b.push(btn("Reply", &tt.k("url").t()));
            }
            b.push(if list.k("more").truthy() { muted(&chat_more(list.k("more").n().unwrap_or(0.0))) } else { NIL });
            b.push(if d.k("actionUrl").truthy() && list.k("threads").len() > 1 { btn("Open the Inbox", &d.k("actionUrl").t()) } else { NIL });
            composed("Inbox".into(), b)
        }
        "claim_message" => {
            let text = super::js::trim(&d.k("custom").k("message").t_or("")).to_string();
            let label = d.k("returnInfo").k("label");
            composed(
                if label.truthy() { format!("Claim {} · New message", label.t()) } else { "New message".into() },
                vec![if text.is_empty() { NIL } else { quote(&format!("{store} wrote"), text, Some("accent")) }, button(a, None), muted(CLAIM_REPLY_NOTE)],
            )
            .owns()
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_paragraph_like_split() {
        assert_eq!(first_paragraph("a\n\nb"), "a");
        assert_eq!(first_paragraph("a\n \t\nb"), "a");
        assert_eq!(first_paragraph("a\nb"), "a\nb");
    }
}
