//! Kit batch 13 (bulk round, 25 Dec): Search & discovery's Filters page (`filterSources`, the
//! facets of `browseProducts` with no filters), a policy filled from its template
//! (`policyFromTemplate`, core policies/templates.ts), the team (`staff.me`, `staff.roles`,
//! `staff.members`) and the Returns list. Anything TS's order does not fix, a value JS would
//! print or parse differently, or an error TS would throw hands back.
use super::kit;
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, V};
use crate::{konst, zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

fn trim(s: &str) -> &str {
    super::input::js_trim(s)
}

// ---- Search & discovery › Filters (core catalog/filter-settings.ts) ----------------------------

/// The active catalogue `browseProducts` lists (no search, no collection): `baseQuery`'s rows.
const BASE: &str = r#"select p.id, p.product_type, p.vendor, p.tags, p.is_gift_card from product p
    where p.status = 'active' and not p.is_system_test and (nullif(current_setting('app.catalog_id', true), '') is null or p.id in (
    select cp.product_id from catalog_product cp where cp.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid
    union
    select col.product_id from catalog_collection cc
      join collection_product col on col.collection_id = cc.collection_id
     where cc.catalog_id = nullif(current_setting('app.catalog_id', true), '')::uuid))"#;

/// `tagValueLabel`: `ultralight` → "Ultralight", `xl` → "XL" (ASCII only; callers check).
fn tag_value_label(rest: &str) -> String {
    let small = |w: &str| ["and", "or", "of", "for", "the", "to"].contains(&w.to_ascii_lowercase().as_str());
    rest.split(|c: char| c == '-' || c == '_' || c.is_whitespace())
        .filter(|w| !w.is_empty())
        .enumerate()
        .map(|(i, w)| {
            if i > 0 && small(w) {
                w.to_ascii_lowercase()
            } else if w.len() <= 3 && w.bytes().any(|b| b.is_ascii_alphabetic()) && !small(w) {
                w.to_ascii_uppercase()
            } else {
                let mut c = w.chars();
                match c.next() {
                    Some(f) => format!("{}{}", f.to_ascii_uppercase(), c.as_str()),
                    None => String::new(),
                }
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// `tagPrefixLabel`: "pad-size" → "Pad size".
fn tag_prefix_label(prefix: &str) -> String {
    let text = prefix.split(['-', '_']).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    let mut c = text.chars();
    match c.next() {
        Some(f) => format!("{}{}", f.to_ascii_uppercase(), c.as_str()),
        None => String::new(),
    }
}

/// `tagPrefixes(tags)`: tags shaped `prefix-value` grouped, the biggest groups first.
fn tag_groups(tags: &[(String, i64)]) -> Vec<V> {
    let shape = regex::Regex::new(r"^([a-z0-9_]+)-.").expect("re");
    let prefix_ok = regex::Regex::new(r"^[a-z0-9][a-z0-9_]{0,39}(?:-[a-z0-9_]{1,40}){0,2}$").expect("re");
    let mut prefixes: Vec<String> = Vec::new();
    for (t, _) in tags {
        let lower = t.to_ascii_lowercase();
        if let Some(m) = shape.captures(&lower).and_then(|c| c.get(1)) {
            let p = m.as_str().to_string();
            if prefix_ok.is_match(&p) && !prefixes.contains(&p) {
                prefixes.push(p);
            }
        }
    }
    let mut groups: Vec<(String, Vec<(String, i64)>, i64)> = prefixes
        .into_iter()
        .map(|prefix| {
            let head = format!("{prefix}-");
            let mut values: Vec<(String, i64)> = Vec::new();
            for (t, n) in tags {
                let lower = t.to_ascii_lowercase();
                if !lower.starts_with(&head) || lower.len() == head.len() {
                    continue;
                }
                let rest = lower[head.len()..].to_string();
                match values.iter_mut().find(|v| v.0 == rest) {
                    Some(v) => v.1 += n,
                    None => values.push((rest, *n)),
                }
            }
            values.sort_by(|a, b| crate::collate::natural_cmp(&a.0, &b.0, false));
            let total = values.iter().map(|v| v.1).sum();
            (prefix, values, total)
        })
        .filter(|(_, v, _)| v.len() >= 2 || v.first().map(|x| x.1).unwrap_or(0) >= 2)
        .collect();
    groups.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| crate::collate::locale_cmp(&a.0, &b.0)));
    groups
        .into_iter()
        .map(|(prefix, values, _)| {
            V::obj()
                .set("prefix", prefix.clone())
                .set("name", tag_prefix_label(&prefix))
                .set("values", V::A(values.into_iter().map(|(v, n)| V::obj().set("value", v.clone()).set("count", n).set("label", tag_value_label(&v)).build()).collect()))
                .build()
        })
        .collect()
}

/// `search.filters.get`.
pub async fn search_filters(ctx: &Ctx<'_>, _i: In) -> R<V> {
    kit::require_app(ctx, "search", "Install the Search & discovery app first").await?;
    let sid = ctx.scope.member.store_id;
    let row = query_opt_c(ctx, r#"select "store"."preferences" -> 'storefrontFilters' from "store" where "store"."id" = $1"#, &[&sid]).await?;
    let raw: Option<Value> = row.and_then(|r| r.get::<_, Option<Value>>(0));
    let config = match raw {
        None | Some(Value::Null) => V::Null,
        Some(raw) => match super::zparse::safe_parse(zprog!("storefront_filter_config"), &raw).map_err(hand_back)? {
            None => V::Null,
            Some(c) => V::J(dedupe_groups(&c)?),
        },
    };
    // rust-api-ok: grouped facets of the active catalogue
    let facets = query_c(
        ctx,
        &format!( // rust-api-ok: the fixed catalogue CTE, no input
            "with b as ({BASE})
    select 'type' as kind, product_type as value, count(*)::int8 as n from b
      where coalesce(product_type, '') <> '' group by product_type
    union all
    select 'vendor', vendor, count(*)::int8 from b where coalesce(vendor, '') <> '' group by vendor
    union all
    select 'tag', t, count(*)::int8 from b, unnest(b.tags) t where t <> '' group by t"
        ),
        &[],
    )
    .await?;
    let count = |k: &str| facets.iter().filter(|r| r.get::<_, String>(0) == k).count() as i64;
    let tags: Vec<(String, i64)> = facets.iter().filter(|r| r.get::<_, String>(0) == "tag").map(|r| (r.get(1), r.get(2))).collect();
    if tags.iter().any(|t| !t.0.is_ascii()) {
        return Err(hand_back("a non-ASCII tag (JS case mapping)"));
    }
    let mut tags = tags;
    tags.sort_by(|a, b| crate::collate::locale_cmp(&a.0, &b.0));
    // rust-api-ok: the fixed catalogue CTE, no input
    let gift: i64 = query_opt_c(ctx, &format!("with b as ({BASE}) select count(*) filter (where is_gift_card)::int8 from b"), &[]).await?.map(|r| r.get(0)).unwrap_or(0);
    // rust-api-ok: grouped option values of the active catalogue
    let opts = query_c(
        ctx,
        &format!( // rust-api-ok: the fixed catalogue CTE, no input
            "with b as ({BASE})
    select lower(po.name) as key, min(po.name) as name, pov.value, count(distinct b.id) as n,
      min(po.position) as opos, min(pov.position) as vpos
    from b
    join variant v on v.product_id = b.id and v.archived_at is null and v.hidden_on_store = false
    join variant_option_value vov on vov.variant_id = v.id
    join product_option_value pov on pov.id = vov.option_value_id
    join product_option po on po.id = pov.option_id
    where lower(po.name) <> 'title'
    group by lower(po.name), pov.value
    order by opos, key, vpos, pov.value"
        ),
        &[],
    )
    .await?;
    let mut options: Vec<(String, String, i64)> = Vec::new();
    for r in &opts {
        let key: String = r.get(0);
        match options.iter_mut().find(|o| o.0 == key) {
            Some(o) => o.2 += 1,
            None => options.push((key, r.get(1), 1)),
        }
    }
    let fields = query_c(
        ctx,
        r#"select d.namespace || '.' || d.key as key, d.name, d.type, d.filterable,
      (select count(distinct m.owner_id) from metafield m
        join product p on p.id = m.owner_id and p.status = 'active'
        where m.definition_id = d.id and m.owner_type = 'product')::int8 as products
    from metafield_definition d
    where d.owner_type = 'product' and d.storefront_access and d.type in ('single_line_text', 'choice', 'number_integer', 'number_decimal', 'boolean')
    order by d.position, d.namespace, d.key"#,
        &[],
    )
    .await?;
    let sources = V::obj()
        .set("options", V::A(options.into_iter().map(|(k, n, c)| V::obj().set("key", k).set("name", n).set("values", c).build()).collect()))
        .set(
            "metafields",
            V::A(
                fields
                    .iter()
                    .map(|r| {
                        V::obj()
                            .set("key", r.get::<_, Option<String>>(0).unwrap_or_else(|| "null".into()))
                            .set("name", r.get::<_, String>(1))
                            .set("type", r.get::<_, String>(2))
                            .set("products", r.get::<_, i64>(4))
                            .set("marked", r.get::<_, Option<bool>>(3) == Some(true))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set("tagGroups", V::A(tag_groups(&tags)))
        .set("productTypes", count("type"))
        .set("vendors", count("vendor"))
        .set("giftCards", gift > 0)
        .build();
    Ok(V::obj().set("config", config).set("sources", sources).build())
}

/// `dedupeGroups`: repeats dropped (the first wins), keys only on keyed sources, no empty labels.
fn dedupe_groups(c: &Value) -> R<Value> {
    let keyed = ["option", "metafield", "tagGroup"];
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for g in c["groups"].as_array().ok_or_else(|| hand_back("groups"))? {
        let source = g["source"].as_str().ok_or_else(|| hand_back("source"))?;
        let is_keyed = keyed.contains(&source);
        let key = g.get("key").and_then(Value::as_str);
        let gid = if is_keyed { format!("{source}:{}", key.unwrap_or("")) } else { source.to_string() };
        if seen.contains(&gid) {
            continue;
        }
        seen.push(gid);
        let mut o = serde_json::Map::new();
        o.insert("source".into(), json!(source));
        if is_keyed {
            match g.get("key") {
                Some(k) => o.insert("key".into(), k.clone()),
                None => return Err(hand_back("keyed group without key")),
            };
        }
        if let Some(l) = g.get("label").and_then(Value::as_str).filter(|l| !l.is_empty()) {
            o.insert("label".into(), json!(l));
        }
        out.push(Value::Object(o));
    }
    Ok(json!({ "groups": out }))
}

// ---- Policies › Create from template (core policies/service.ts, templates.ts) ---------------

struct Facts {
    store: String,
    legal: String,
    address: String,
    email: String,
    phone: String,
    gstin: String,
    website: String,
    officer: String,
    designation: String,
    officer_email: String,
    officer_phone: String,
}

enum Block {
    H(String),
    P(String),
    Ul(Vec<String>),
}
use Block::{Ul, H, P};

fn h(s: &str) -> Block {
    H(s.to_string())
}
fn p(s: impl Into<String>) -> Block {
    P(s.into())
}

fn text_node(t: &str) -> V {
    V::obj().set("type", "text").set("text", t.to_string()).set("format", 0i64).set("detail", 0i64).set("mode", "normal").set("style", "").set("version", 1i64).build()
}

fn element(ty: &str, children: Vec<V>, extra: Vec<(&str, V)>) -> V {
    let mut o = V::obj().set("type", ty).set("format", "").set("indent", 0i64).set("version", 1i64).set("direction", V::Null).set("children", V::A(children));
    for (k, v) in extra {
        o = o.set(k, v);
    }
    o.build()
}

fn to_rich_text(blocks: Vec<Block>) -> V {
    let children = blocks
        .into_iter()
        .map(|b| match b {
            H(t) => element("heading", vec![text_node(&t)], vec![("tag", V::S("h2".into()))]),
            P(t) => element("paragraph", vec![text_node(&t)], vec![("textFormat", V::I(0)), ("textStyle", V::S(String::new()))]),
            Ul(items) => element(
                "list",
                items.iter().enumerate().map(|(i, t)| element("listitem", vec![text_node(t)], vec![("value", V::I(i as i64 + 1))])).collect(),
                vec![("listType", V::S("bullet".into())), ("start", V::I(1)), ("tag", V::S("ul".into()))],
            ),
        })
        .collect();
    V::obj().set("root", element("root", children, vec![])).build()
}

fn blank(f: &str) -> String {
    format!("[{f}]")
}

fn or_blank(s: &str, f: &str) -> String {
    let t = trim(s);
    if t.is_empty() {
        blank(f)
    } else {
        t.to_string()
    }
}

/// `oneLineAddress`.
fn one_line_address(a: &Value) -> String {
    let get = |k: &str| a.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let st = trim(&get("state")).to_string();
    let state = konst!("indian_state_names").get(st.to_uppercase()).and_then(Value::as_str).map(String::from).unwrap_or(st);
    let city_line = [get("city"), state].iter().map(|s| trim(s).to_string()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ");
    let pin = get("pincode");
    let last = if !city_line.is_empty() && !pin.is_empty() { format!("{city_line} {pin}") } else { city_line };
    [get("line1"), get("line2"), last].iter().map(|s| trim(s).to_string()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ")
}

fn seller_details(f: &Facts) -> Vec<String> {
    let mut v = vec![format!("Business name: {}", f.legal), format!("Address: {}", f.address), format!("Email: {}", f.email), format!("Phone: {}", f.phone)];
    if !f.gstin.is_empty() {
        v.push(format!("GSTIN: {}", f.gstin));
    }
    if !f.website.is_empty() {
        v.push(format!("Website: {}", f.website));
    }
    v
}

fn grievance_blocks(f: &Facts) -> Vec<Block> {
    let mut ul = vec![format!("Name: {}", f.officer)];
    if !f.designation.is_empty() {
        ul.push(format!("Designation: {}", f.designation));
    }
    ul.push(format!("Email: {}", f.officer_email));
    ul.push(format!("Phone: {}", f.officer_phone));
    ul.push(format!("Address: {}", f.address));
    vec![
        h("Grievance officer"),
        p("If you have a complaint, write to our grievance officer. We acknowledge every complaint within 48 hours and resolve it within 30 days of receiving it."),
        Ul(ul),
    ]
}

fn days(n: i64) -> String {
    if n == 1 {
        "1 day".into()
    } else {
        format!("{n} days")
    }
}

struct Tpl {
    returns_enabled: bool,
    window_days: i64,
    store_credit: bool,
    min_days: i64,
    max_days: i64,
    cod: bool,
    free_above: Option<i64>,
}

fn delivery_window(t: &Tpl) -> String {
    if t.min_days == t.max_days {
        days(t.max_days)
    } else {
        format!("{} to {} days", t.min_days, t.max_days)
    }
}

/// `formatMoney(paise)` in rupees, en-IN: ₹1,499 or ₹1,499.50.
fn format_inr(paise: i64) -> String {
    let neg = if paise < 0 { "-" } else { "" };
    let a = paise.abs();
    let whole = super::shell::en_in(a / 100);
    if a % 100 == 0 {
        format!("{neg}₹{whole}")
    } else {
        format!("{neg}₹{whole}.{:02}", a % 100)
    }
}

fn refund_blocks(t: &Tpl, f: &Facts) -> Vec<Block> {
    let refund_to = if t.store_credit {
        "as store credit you can spend on your next order, or to your original payment method if you ask for it"
    } else {
        "to your original payment method. Cash on delivery orders are refunded by bank transfer or UPI to an account you give us"
    };
    let mut out = vec![p(format!("This policy explains how returns, exchanges and refunds work at {}.", f.store))];
    if t.returns_enabled {
        out.push(h("Returns"));
        out.push(p(format!(
            "You can ask for a return within {} of delivery from your account, or by writing to {}. Items must be unused, with their original tags and packaging.",
            days(t.window_days),
            f.email
        )));
        out.push(p("We do not accept returns of:"));
        out.push(Ul(vec!["Gift cards".into(), "Items marked as not returnable on the product page".into(), "Items damaged after delivery through misuse".into()]));
    } else {
        out.push(h("Returns"));
        out.push(p(format!(
            "We do not take returns for a change of mind. You can still return an item that is defective, damaged, wrong, or not as described: write to {} within 7 days of delivery.",
            f.email
        )));
    }
    out.push(h("Damaged, defective or wrong items"));
    out.push(p("If an item arrives damaged, defective, different from what you ordered, or not as described, or reaches you later than the delivery date we promised, we will take it back and replace it or refund you in full, including shipping. Please share a photo or short video of the item and its packaging so we can sort it out quickly."));
    out.push(h("Refunds"));
    out.push(p(format!(
        "Once we receive and check the returned item, we approve the refund and send it within 7 working days, {refund_to}. Your bank may take a few more days to show it."
    )));
    out.push(h("Cancellations"));
    out.push(p("You can cancel an order at no cost until it is shipped. Prepaid orders cancelled this way are refunded in full."));
    out.push(h("Seller details"));
    out.push(Ul(seller_details(f)));
    out.extend(grievance_blocks(f));
    out
}

fn shipping_blocks(t: &Tpl, f: &Facts) -> Vec<Block> {
    let mut out = vec![
        p(format!("This policy explains how {} delivers your orders.", f.store)),
        h("Where we deliver"),
        p("We deliver across India through trusted courier partners. Enter your PIN code at checkout to see whether we deliver there and when your order should arrive."),
        h("Delivery time"),
        p(format!(
            "Orders are usually delivered in {} after they are shipped. Orders placed on Sundays or public holidays are shipped on the next working day. Remote areas can take longer.",
            delivery_window(t)
        )),
        h("Shipping charges"),
    ];
    match t.free_above.filter(|x| *x != 0) {
        Some(paise) => out.push(p(format!(
            "Shipping is free on orders of {} or more. For other orders, the shipping charge is shown at checkout before you pay.",
            format_inr(paise)
        ))),
        None => out.push(p("The shipping charge, if any, is shown at checkout before you pay.")),
    }
    if t.cod {
        out.push(h("Cash on delivery"));
        out.push(p("Cash on delivery is available on most PIN codes. Any cash on delivery fee is shown at checkout before you place the order."));
    }
    out.push(h("Tracking"));
    out.push(p("Once your order ships, we send you a tracking link by email or WhatsApp. You can also see its status in your account."));
    out.push(h("Late or lost parcels"));
    out.push(p(format!(
        "If your order has not arrived by the expected date, write to {} or call {}. If a parcel is lost in transit we will send a replacement or refund you in full.",
        f.email, f.phone
    )));
    out.push(h("Seller details"));
    out.push(Ul(seller_details(f)));
    out
}

fn privacy_blocks(f: &Facts) -> Vec<Block> {
    let mut out = vec![
        p(format!(
            "{} (\"we\", \"us\") runs {}. This notice explains what personal data we collect, why, and the rights you have under the Digital Personal Data Protection Act, 2023. We are the Data Fiduciary for the personal data you share with us.",
            f.legal, f.store
        )),
        h("What we collect"),
        Ul(vec![
            "Your name, email address, mobile number and delivery address".into(),
            "Your GSTIN and business name, if you enter them for a GST invoice".into(),
            "Your orders, returns and messages to us".into(),
            "Payment status from our payment partners. We never see or store your full card number, UPI PIN or banking password".into(),
            "Basic device and browsing data, and cookies, as described below".into(),
        ]),
        h("Why we use it"),
        Ul(vec![
            "To take, deliver, and support your orders, returns and refunds".into(),
            "To send order updates by email, SMS or WhatsApp".into(),
            "To issue GST invoices and keep the records Indian tax law requires".into(),
            "To prevent fraud and keep our store secure".into(),
            "To send offers, only if you agree to them. You can stop them at any time".into(),
        ]),
        h("Consent"),
        p("We use your personal data for the purposes above with your consent, or where the law allows it without consent, such as to complete an order you asked for. You can withdraw your consent at any time by writing to our grievance officer. Withdrawing it does not affect what was done before, but we may not be able to take new orders from you without the data an order needs."),
        h("Who we share it with"),
        p("We share only what is needed, with: courier partners, to deliver your order; payment gateways, to take your payment; email, SMS and WhatsApp providers, to send you updates; and our hosting and software providers, who process data on our behalf. We do not sell your personal data. We may share data when the law requires it."),
        h("How long we keep it"),
        p("We keep your personal data while your account is active or while we need it for the purposes above. Order and invoice records are kept for as long as Indian tax and accounting laws require. After that we erase it."),
        h("Your rights"),
        Ul(vec![
            "Ask for a summary of the personal data we hold about you and who we shared it with".into(),
            "Ask us to correct, complete, update or erase your personal data".into(),
            "Withdraw your consent".into(),
            "Nominate someone to exercise these rights for you in case of death or incapacity".into(),
            "Raise a grievance with us, and if you are not satisfied with our answer, complain to the Data Protection Board of India".into(),
        ]),
        p("To use any of these rights, write to our grievance officer below. If you have an account, you can also ask for a copy of your data or delete your account under Your data in your account."),
        h("Children"),
        p("Our store is meant for people aged 18 and over. We do not knowingly collect personal data from children without verifiable consent from a parent or guardian."),
        h("Cookies"),
        p("We use cookies that the store needs to work, such as your cart. If you arrive through an affiliate\u{2019}s link, a functional affiliate referral cookie remembers that affiliate\u{2019}s code and the time of the click (nothing about you) for up to 30 days, so the affiliate who sent you is credited if you order; it is set whatever you choose in the cookie banner and is never shared with advertising partners. Analytics and marketing cookies load only if you allow them in the cookie banner, and you can change your choice at any time from Cookie settings at the bottom of every page."),
        h("Security"),
        p("We protect your personal data with reasonable security safeguards, including encryption in transit. If a breach affects your data, we will tell you and the Data Protection Board as the law requires."),
    ];
    out.extend(grievance_blocks(f));
    out.push(h("Changes to this notice"));
    out.push(p("If we change this notice, we will update it on this page with the new date."));
    out
}

fn terms_blocks(t: &Tpl, f: &Facts) -> Vec<Block> {
    let mut out = vec![
        p(format!("These terms apply when you browse or buy from {}, run by {}. By placing an order you agree to them.", f.store, f.legal)),
        h("Orders"),
        p("An order is confirmed when we send you an order confirmation. We may cancel an order if an item is out of stock, a price was shown wrongly, or we suspect fraud. If we cancel a prepaid order, we refund you in full."),
        h("Prices and payment"),
        p(format!(
            "All prices are in Indian rupees and include GST. The total you pay, including any shipping{}, is shown at checkout before you pay.",
            if t.cod { " or cash on delivery fee" } else { "" }
        )),
        h("Delivery"),
        p(format!("We deliver across India, usually in {} after shipping. See our shipping policy for details.", delivery_window(t))),
        h("Returns and refunds"),
        p(if t.returns_enabled {
            format!("You can ask for a return within {} of delivery. See our refund and returns policy for details.", days(t.window_days))
        } else {
            "See our refund and returns policy for what can be returned and how refunds work.".to_string()
        }),
        h("Product information"),
        p("We describe our products as accurately as we can. Colours may look slightly different on your screen. If an item is not as described, you can return it."),
        h("Your account"),
        p("Keep your login details to yourself. Tell us straight away if you think someone else has used your account."),
        h("Use of the store"),
        p("Do not misuse the store, for example by placing fake orders, copying its content, or trying to break its security."),
        h("Liability"),
        p("Nothing in these terms limits your rights as a consumer under the Consumer Protection Act, 2019. Apart from those rights, our liability for an order is limited to the amount you paid for it."),
        h("Governing law"),
        p("These terms are governed by the laws of India. Courts at the place of our registered address have jurisdiction, without affecting your right to approach a consumer commission."),
        h("Seller details"),
        Ul(seller_details(f)),
    ];
    out.extend(grievance_blocks(f));
    out
}

fn contact_blocks(f: &Facts) -> Vec<Block> {
    let mut out = vec![p(format!("We are happy to help with your order. You can reach {} here:", f.store)), Ul(seller_details(f))];
    out.extend(grievance_blocks(f));
    out
}

fn int_of(v: &Value, what: &str) -> R<i64> {
    match v.as_f64() {
        Some(x) if x.fract() == 0.0 && x.abs() < 9.0e15 => Ok(x as i64),
        _ => Err(hand_back(format!("{what}: not a whole number"))),
    }
}

/// `policies.template` (`policyFromTemplate`).
pub async fn policy_template(ctx: &Ctx<'_>, i: In) -> R<V> {
    let input = super::kit_writes_a::parse_in(zprog!("in_policies_template"), &i)?;
    let ty = input["type"].as_str().ok_or_else(|| hand_back("type"))?.to_string();
    let sid = ctx.scope.member.store_id;
    let Some(s) = query_opt_c(
        ctx,
        r#"select "name", "contact_email", "contact_phone", "address", "gstin", "preferences", "returns", "shipping" from "store" where "store"."id" = $1"#,
        &[&sid],
    )
    .await?
    else {
        return Err(hand_back("store not visible (TS throws)"));
    };
    let rates = query_c(ctx, r#"select "min_transit_days", "max_transit_days", "free_above_paise" from "shipping_rate" where "shipping_rate"."store_id" = $1"#, &[&sid]).await?;
    let domains = query_c(
        ctx,
        r#"select "hostname" from "store_domain" where ("store_domain"."store_id" = $1 and "store_domain"."is_primary" = true and "store_domain"."status" = 'active')"#,
        &[&sid],
    )
    .await?;
    if domains.len() > 1 {
        return Err(hand_back("two primary domains (TS takes either)"));
    }
    let website: String = domains.first().map(|r| r.get(0)).unwrap_or_default();
    let address = super::store_reads::store_address(s.get::<_, Option<Value>>(3).as_ref())
        .or_else(|| super::store_reads::store_address(None))
        .map(|v| crate::rpc::encode(&v, &mut vec![], &mut vec![]))
        .ok_or_else(|| hand_back("empty address"))?;
    let returns_raw: Value = s.get::<_, Option<Value>>(6).filter(|v| !v.is_null()).unwrap_or(json!({}));
    let returns = super::zparse::parse_or(zprog!("return_policy"), &returns_raw, &json!({})).map_err(hand_back)?;
    let shipping_raw: Value = s.get::<_, Option<Value>>(7).unwrap_or(Value::Null);
    let shipping = super::zparse::parse_or(zprog!("shipping_settings"), &shipping_raw, &json!({})).map_err(hand_back)?;
    let prefs: Value = s.get::<_, Option<Value>>(5).unwrap_or(Value::Null);
    let policies_raw = match &prefs {
        Value::Object(o) => o.get("policies").cloned().filter(|v| !v.is_null()).unwrap_or(json!({})),
        _ => json!({}),
    };
    let settings = super::zparse::parse_or(zprog!("policy_settings"), &policies_raw, &json!({})).map_err(hand_back)?;
    let policy = &shipping["policy"];
    let def_min = int_of(&policy["defaultMinTransitDays"], "default min days")?;
    let def_max = int_of(&policy["defaultMaxTransitDays"], "default max days")?;
    let (min_days, max_days) = if rates.is_empty() {
        (def_min, def_max)
    } else {
        let mins: Vec<i64> = rates.iter().map(|r| r.get::<_, Option<i32>>(0).map(i64::from).unwrap_or(def_min)).collect();
        let maxes: Vec<i64> = rates.iter().map(|r| r.get::<_, Option<i32>>(1).map(i64::from).unwrap_or(def_max)).collect();
        let mn = *mins.iter().min().unwrap_or(&def_min);
        (mn, maxes.iter().copied().chain([mn]).max().unwrap_or(mn))
    };
    let free_above = rates.iter().filter_map(|r| r.get::<_, Option<i32>>(2)).filter(|v| *v > 0).map(i64::from).min();
    let tpl = Tpl {
        returns_enabled: returns["enabled"] == Value::Bool(true),
        window_days: int_of(&returns["windowDays"], "window days")?,
        store_credit: returns["refundMethod"] == "store_credit",
        min_days,
        max_days,
        cod: policy["codAllowed"] == Value::Bool(true),
        free_above,
    };
    let g = &settings["grievanceOfficer"];
    let gs = |k: &str| g.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let store_name: String = s.get(0);
    let email: String = s.get::<_, Option<String>>(1).unwrap_or_default();
    let phone: String = s.get::<_, Option<String>>(2).unwrap_or_default();
    let legal_name = settings.get("legalName").and_then(Value::as_str).unwrap_or("").to_string();
    let addr_line = one_line_address(&address);
    let facts = Facts {
        store: or_blank(&store_name, "store name"),
        legal: if !trim(&legal_name).is_empty() { trim(&legal_name).to_string() } else { or_blank(&store_name, "business name") },
        address: if addr_line.is_empty() { blank("business address") } else { addr_line },
        email: or_blank(&email, "email address"),
        phone: or_blank(&phone, "phone number"),
        gstin: trim(&s.get::<_, Option<String>>(4).unwrap_or_default()).to_string(),
        website: trim(&website).to_string(),
        officer: or_blank(&gs("name"), "grievance officer name"),
        designation: trim(&gs("designation")).to_string(),
        officer_email: if !trim(&gs("email")).is_empty() { trim(&gs("email")).to_string() } else { or_blank(&email, "grievance officer email") },
        officer_phone: if !trim(&gs("phone")).is_empty() { trim(&gs("phone")).to_string() } else { or_blank(&phone, "grievance officer phone") },
    };
    let blocks = match ty.as_str() {
        "refund-policy" => refund_blocks(&tpl, &facts),
        "privacy-policy" => privacy_blocks(&facts),
        "terms-of-service" => terms_blocks(&tpl, &facts),
        "shipping-policy" => shipping_blocks(&tpl, &facts),
        "contact-information" => contact_blocks(&facts),
        _ => return Err(hand_back("unknown policy type")),
    };
    let a = |k: &str| address.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let mut missing: Vec<V> = Vec::new();
    if trim(&a("line1")).is_empty() || trim(&a("city")).is_empty() {
        missing.push(V::S("address".into()));
    }
    if trim(&email).is_empty() {
        missing.push(V::S("email".into()));
    }
    if trim(&phone).is_empty() {
        missing.push(V::S("phone".into()));
    }
    if trim(&gs("name")).is_empty() {
        missing.push(V::S("grievanceOfficerName".into()));
    }
    if trim(&gs("email")).is_empty() && trim(&gs("phone")).is_empty() {
        missing.push(V::S("grievanceOfficerContact".into()));
    }
    Ok(V::obj().set("body", to_rich_text(blocks)).set("missing", V::A(missing)).build())
}

// ---- Team (api staff.service.ts, core permissions/service.ts) --------------------------------

/// `staff.me`: what the signed-in member may do.
pub async fn staff_me(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let m = &ctx.scope.member;
    let Some(r) = query_opt_c(
        ctx,
        r#"select "role"."id", "role"."name" from "store_member" inner join "role" on "role"."id" = "store_member"."role_id" where ("store_member"."store_id" = $1 and "store_member"."user_id" = $2)"#,
        &[&m.store_id, &m.user_id],
    )
    .await?
    else {
        return Err(hand_back("no membership row"));
    };
    let perms = |xs: &[String]| V::A(xs.iter().map(|x| V::S(x.clone())).collect());
    Ok(V::obj()
        .set("userId", m.user_id.clone())
        .set("roleId", r.get::<_, uuid::Uuid>(0).to_string())
        .set("roleName", r.get::<_, String>(1))
        .set("roleSlug", ctx.scope.role_slug.clone())
        .set("isOwner", ctx.scope.is_owner)
        .set("permissions", perms(&ctx.scope.permissions))
        .set("needsApproval", perms(&ctx.scope.needs_approval))
        .build())
}

/// `sanitisePermissions`: known grains only, in statement order.
fn sanitise(xs: &[String]) -> Vec<V> {
    crate::scope::ALL_PERMISSIONS.iter().filter(|p| xs.iter().any(|x| x == *p)).map(|p| V::S(p.to_string())).collect()
}

/// `staff.roles` (`listRoles`).
pub async fn staff_roles(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let sid = ctx.scope.member.store_id;
    let rows = query_c(
        ctx,
        r#"select "id", "name", "slug", "description", "is_system" from "role" where "role"."store_id" = $1 order by "role"."is_system", "role"."name""#,
        &[&sid],
    )
    .await?;
    let keys: Vec<(bool, String)> = rows.iter().map(|r| (r.get(4), r.get(1))).collect();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two roles sort the same (TS order is not fixed)"));
    }
    if rows.is_empty() {
        return Ok(V::A(vec![]));
    }
    let ids: Vec<uuid::Uuid> = rows.iter().map(|r| r.get(0)).collect();
    let mut grants: HashMap<uuid::Uuid, Vec<String>> = HashMap::new();
    for r in query_c(ctx, r#"select "role_id", "permission" from "role_permission" where "role_permission"."role_id" = any($1)"#, &[&ids]).await? {
        grants.entry(r.get(0)).or_default().push(r.get(1));
    }
    let mut ticks: HashMap<uuid::Uuid, Vec<String>> = HashMap::new();
    for r in query_c(ctx, r#"select "role_id", "permission" from "role_approval" where "role_approval"."role_id" = any($1)"#, &[&ids]).await? {
        ticks.entry(r.get(0)).or_default().push(r.get(1));
    }
    let mut counts: HashMap<uuid::Uuid, i64> = HashMap::new();
    for r in query_c(ctx, r#"select "role_id", count(*)::int8 from "store_member" where "store_member"."role_id" = any($1) group by "store_member"."role_id""#, &[&ids]).await? {
        counts.insert(r.get(0), r.get(1));
    }
    let empty: Vec<String> = vec![];
    Ok(V::A(
        rows.iter()
            .map(|r| {
                let rid: uuid::Uuid = r.get(0);
                let slug: String = r.get(2);
                V::obj()
                    .set("id", rid.to_string())
                    .set("name", r.get::<_, String>(1))
                    .set("slug", slug.clone())
                    .set("description", r.get::<_, Option<String>>(3))
                    .set("isSystem", r.get::<_, bool>(4))
                    .set("permissions", V::A(sanitise(grants.get(&rid).unwrap_or(&empty))))
                    .set("needsApproval", V::A(if slug == "owner" { vec![] } else { sanitise(ticks.get(&rid).unwrap_or(&empty)) }))
                    .set("memberCount", counts.get(&rid).copied().unwrap_or(0))
                    .build()
            })
            .collect(),
    ))
}

/// `staff.members` (`listMembers` + the organisation's directory, `mergeDirectory`).
pub async fn staff_members(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let m = &ctx.scope.member;
    let rows = query_c(
        ctx,
        r#"select "store_member"."id", "store_member"."user_id", "store_member"."role_id", "role"."name", "role"."slug", "store_member"."status", "store_member"."created_at" from "store_member" inner join "role" on "role"."id" = "store_member"."role_id" where "store_member"."store_id" = $1 order by "store_member"."created_at""#,
        &[&m.store_id],
    )
    .await?;
    let keys: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get(6)).collect();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two members joined at the same time (TS order is not fixed)"));
    }
    // getFullOrganization: members (up to its default limit of 100) with their user.
    let dir = query_c(
        ctx,
        r#"select m.user_id, u.name, u.email, u.image from member m join "user" u on u.id = m.user_id where m.organization_id = $1 limit 101"#,
        &[&m.organization_id],
    )
    .await?;
    if dir.len() > 100 {
        return Err(hand_back("over 100 organisation members (better-auth's page)"));
    }
    let by: HashMap<String, (Option<String>, Option<String>, Option<String>)> = dir.iter().map(|r| (r.get(0), (r.get(1), r.get(2), r.get(3)))).collect();
    Ok(V::A(
        rows.iter()
            .map(|r| {
                let uid: String = r.get(1);
                let d = by.get(&uid);
                let slug: String = r.get(4);
                V::obj()
                    .set("id", r.get::<_, uuid::Uuid>(0).to_string())
                    .set("userId", uid.clone())
                    .set("name", d.and_then(|d| d.0.clone()))
                    .set("email", d.and_then(|d| d.1.clone()))
                    .set("image", d.and_then(|d| d.2.clone()))
                    .set("roleId", r.get::<_, uuid::Uuid>(2).to_string())
                    .set("roleName", r.get::<_, String>(3))
                    .set("roleSlug", slug.clone())
                    .set("status", r.get::<_, String>(5))
                    .set("isOwner", slug == "owner")
                    .set("createdAt", V::Date(r.get(6)))
                    .build()
            })
            .collect(),
    ))
}

// ---- Returns list (core returns/list.ts listReturns) ---------------------------------------

/// `returns.list`.
pub async fn returns_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    let f = super::kit_writes_a::parse_in(zprog!("in_returns_list"), &i)?;
    let sid = ctx.scope.member.store_id;
    let page = f["page"].as_i64().unwrap_or(1).max(1);
    let per = f["perPage"].as_i64().unwrap_or(25).clamp(1, 100);
    let mut s = super::order_where::Sql::default();
    let mut w = vec![format!(r#""return_request"."store_id" = {}"#, s.p(sid))];
    let strs = |k: &str| -> Vec<String> { f.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default() };
    for (k, col) in [("status", "status"), ("reasons", "reason"), ("resolutions", "resolution")] {
        let v = strs(k);
        if !v.is_empty() {
            w.push(format!(r#""return_request"."{col}" = any({})"#, s.p(v)));
        }
    }
    if let Some(k) = f.get("kind").and_then(Value::as_str) {
        w.push(format!(r#""return_request"."kind" = {}"#, s.p(k.to_string())));
    }
    for (k, op) in [("requestedFrom", ">="), ("requestedTo", "<")] {
        if let Some(d) = f.get(k).and_then(Value::as_str) {
            let at = DateTime::parse_from_rfc3339(d).map_err(|_| hand_back(format!("{k}: a date JS may read differently")))?.with_timezone(&Utc);
            // `new Date(...)` keeps milliseconds only.
            let at = DateTime::<Utc>::from_timestamp_millis(at.timestamp_millis()).ok_or_else(|| hand_back("date range"))?;
            w.push(format!(r#""return_request"."requested_at" {op} {}"#, s.p(at)));
        }
    }
    if let Some(search) = f.get("search").and_then(Value::as_str) {
        let t = trim(search);
        let q = if let Some(r) = t.strip_prefix('#') {
            r.to_string()
        } else if t.len() >= 2 && t[..2].eq_ignore_ascii_case("r-") {
            t[2..].to_string()
        } else {
            t.to_string()
        };
        if !q.is_empty() {
            let like = format!("%{q}%");
            let mut ors = vec![
                format!(r#""order"."email" ilike {}"#, s.p(like.clone())),
                format!(r#""customer"."name" ilike {}"#, s.p(like.clone())),
                format!(r#""address"."name" ilike {}"#, s.p(like)),
            ];
            // `Number(q)` trims whitespace first.
            let qt = trim(&q);
            if !qt.is_empty() && qt.len() <= 18 && qt.bytes().all(|b| b.is_ascii_digit()) {
                let n: i64 = qt.parse().map_err(|_| hand_back("number"))?;
                if n > 2_147_483_647 {
                    return Err(hand_back("a number past int4 (TS 500)"));
                }
                if n > 0 {
                    let n = n as i32;
                    ors.push(format!(r#""order"."number" = {}"#, s.p(n)));
                    ors.push(format!(r#""return_request"."number" = {}"#, s.p(n)));
                }
            } else if !qt.is_empty() && (regex::Regex::new(r"^[+-]?(\d|\.\d|0[xXoObB]|Infinity)").expect("re").is_match(qt) || qt.parse::<f64>().is_ok()) {
                return Err(hand_back("a search JS's Number() may read as a number"));
            }
            w.push(format!("({})", ors.join(" or ")));
        }
    }
    let wh = w.join(" and ");
    let joins = r#"from "return_request" inner join "order" on "order"."id" = "return_request"."order_id" left join "customer" on "customer"."id" = "order"."customer_id" left join "address" on "address"."id" = "order"."shipping_address_id""#;
    // rust-api-ok: where built from numbered parameters
    let total: i64 = query_opt_c(ctx, &format!(r#"select count(*)::int8 {joins} where {wh}"#), &s.refs()).await?.map(|r| r.get(0)).unwrap_or(0);
    let offset = (page - 1) * per;
    // One row before and after the page, to see equal times at its edges.
    let from = (offset - 1).max(0);
    let take = per + 1 + (offset - from);
    let (o, l) = (s.p(from), s.p(take));
    let sql = format!( // rust-api-ok: columns fixed; where built from numbered parameters, offset is the page
        r#"select "return_request"."id", "return_request"."number", "return_request"."kind", "return_request"."status", "return_request"."resolution", "return_request"."reason", "return_request"."requested_at", "order"."id", "order"."number", "order"."customer_id", "order"."email", coalesce("customer"."name", "address"."name"), "return_request"."fee_paise", "return_request"."fee_paid_at", "brand_claim"."status",
          (select coalesce(sum("return_request_line"."quantity"), 0)::int from "return_request_line" where "return_request_line"."return_request_id" = "return_request"."id"),
          (select coalesce(sum("return_request_line"."quantity" * "order_line"."unit_price_paise"), 0)::int from "return_request_line" join "order_line" on "order_line"."id" = "return_request_line"."order_line_id" where "return_request_line"."return_request_id" = "return_request"."id"),
          (select count(*)::int from "claim_message" where "claim_message"."claim_id" = "return_request"."id" and "claim_message"."author" = 'customer' and "claim_message"."read_by_shop_at" is null)
        {joins} left join "brand_claim" on "brand_claim"."return_request_id" = "return_request"."id" where {wh} order by "return_request"."requested_at" desc offset {o} limit {l}"#
    );
    let rows = query_c(ctx, &sql, &s.refs()).await?;
    let times: Vec<DateTime<Utc>> = rows.iter().map(|r| r.get(6)).collect();
    if times.windows(2).any(|w| w[0] == w[1]) {
        return Err(hand_back("two returns asked at the same time (TS order is not fixed)"));
    }
    let skip = (offset - from) as usize;
    let rows: Vec<_> = rows.into_iter().skip(skip).take(per as usize).collect();
    // claimRiskFor: warranty claims' customers, their claims and returns in the last 12 months.
    let mut cids: Vec<uuid::Uuid> = Vec::new();
    for r in &rows {
        if r.get::<_, String>(2) == "warranty" {
            if let Some(c) = r.get::<_, Option<uuid::Uuid>>(9) {
                if !cids.contains(&c) {
                    cids.push(c);
                }
            }
        }
    }
    let mut risk: HashMap<uuid::Uuid, V> = HashMap::new();
    if !cids.is_empty() {
        let now = Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
        for r in query_c(
            ctx,
            r#"select "order"."customer_id", count(*) filter (where "return_request"."kind" = 'warranty')::int8, count(*) filter (where "return_request"."kind" in ('return', 'exchange'))::int8 from "return_request" inner join "order" on "order"."id" = "return_request"."order_id" where ("return_request"."store_id" = $1 and "order"."customer_id" = any($2) and "return_request"."status" <> 'cancelled' and "return_request"."requested_at" >= $3::text::timestamptz - make_interval(months => 12)) group by "order"."customer_id""#,
            &[&sid, &cids, &now],
        )
        .await?
        {
            let Some(c) = r.get::<_, Option<uuid::Uuid>>(0) else { continue };
            let (claims, returns): (i64, i64) = (r.get(1), r.get(2));
            risk.insert(c, V::obj().set("claims", claims).set("returns", returns).set("risky", claims >= 2 || returns >= 2).build());
        }
    }
    let items: Vec<V> = rows
        .iter()
        .map(|r| {
            let kind: String = r.get(2);
            let status: String = r.get(3);
            let cid: Option<uuid::Uuid> = r.get(9);
            let fee: Option<i32> = r.get(12);
            let fee_paid: Option<DateTime<Utc>> = r.get(13);
            let brand: Option<String> = r.get(14);
            let fee_due = fee.unwrap_or(0) > 0 && fee_paid.is_none();
            let waiting = if status == "cancelled" || status == "rejected" {
                V::Null
            } else if status != "requested" && !["resolved", "rejected", "cancelled"].contains(&status.as_str()) && fee_due {
                V::S("payment".into())
            } else if status == "received" && brand.as_deref() == Some("waiting") {
                V::S("brand".into())
            } else {
                V::Null
            };
            let number: i32 = r.get(1);
            let rk = if kind == "warranty" { cid.and_then(|c| risk.get(&c).cloned()) } else { None };
            V::obj()
                .set("id", r.get::<_, uuid::Uuid>(0).to_string())
                .set("number", number)
                .set("kind", kind.clone())
                .set("status", status.clone())
                .set("resolution", super::cell(r, 4))
                .set("reason", super::cell(r, 5))
                .set("requestedAt", V::Date(r.get(6)))
                .set("orderId", r.get::<_, uuid::Uuid>(7).to_string())
                .set("orderNumber", r.get::<_, i32>(8))
                .set("customerId", cid.map(|c| c.to_string()))
                .set("email", super::cell(r, 10))
                .set("customerName", super::cell(r, 11))
                .set("items", r.get::<_, i32>(15))
                .set("valuePaise", r.get::<_, i32>(16))
                .set("unreadMessages", r.get::<_, i32>(17))
                .set("risk", rk.unwrap_or(V::Null))
                .set("waitingFor", waiting)
                .set("label", format!("R-{number}"))
                .build()
        })
        .collect();
    Ok(V::obj().set("items", V::A(items)).set("total", total).set("page", page).set("perPage", per).build())
}
