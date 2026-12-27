//! Kit batch 9 (bulk round, 26 Dec): store-credit money parts (`openLots`, the spent parts of an
//! order's store credit payment, the store-credit side of loyalty points), store health, the
//! Pixels app's reads, COD & RTO, one company, back-in-stock signups, the approvals badge, an
//! order's GST documents, bug reports and market shipping coverage. Anything whose TS order is
//! not fixed (equal sort keys) hands back.
use super::kit::{self, id};
use super::kit_batch8::{coerce_date, day_key_ist, ist_only, js_round, ms, ties};
use super::tables::{BACK_IN_STOCK_SIGNUP, BUG_REPORT, COMPANY, INVOICE, PIXEL_CONNECTION, PIXEL_EVENT_LOG};
use super::zparse::{parse_or, safe_parse};
use super::{query_c, query_opt_c, In, R};
use crate::rpc::{Out, RpcError, V};
use crate::{konst, zprog, Ctx};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use std::collections::HashSet;
use tokio_postgres::Row;

fn hand_back(why: impl Into<String>) -> Out {
    Out::Fallback(why.into())
}

const DAY_MS: i64 = 86_400_000;
const POINT_PAISE: i64 = 100;

/// `Date#toISOString()`.
fn iso(d: &DateTime<Utc>) -> String {
    d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// A Date column as TS's `toISOString()` string (null stays null).
fn iso_v(v: V) -> V {
    match v {
        V::Date(d) => V::S(iso(&d)),
        other => other,
    }
}

fn ov<T: Into<V>>(o: Option<T>) -> V {
    o.map(Into::into).unwrap_or(V::Null)
}

/// `select <table cols>, <extra> from <table>`: a Table select with a sort key last (for `ties`).
fn sel(t: &super::Table, extra: &str) -> String {
    let cols: Vec<&str> = t.cols.iter().map(|(_, e)| *e).collect();
    // rust-api-ok: a fixed Table's columns plus a fixed sort key; callers add the WHERE/LIMIT
    format!("select {}, {} from {}", cols.join(", "), extra, t.from)
}

/// JS number for a rate (`Math.round(x * 1000) / 10`).
fn rate(part: i64, whole: i64) -> V {
    if whole <= 0 {
        return V::I(0);
    }
    let r = js_round(part as f64 / whole as f64 * 1000.0) as f64 / 10.0;
    if r.fract() == 0.0 {
        V::I(r as i64)
    } else {
        V::F(r)
    }
}

// ---- Store credit (core customers/store-credit-expiry.ts, store-credit-return.ts) ---------

/// One store credit ledger line (`StoreCreditLedgerLine` plus its order).
pub(super) struct ScLine {
    id: String,
    amount: i64,
    kind: String,
    expires: Option<i64>,
    expired_entry: Option<String>,
    order_id: Option<String>,
}

/// What is left of one credit with an expiry date (`StoreCreditLot`).
pub(super) struct ScLot {
    entry: String,
    expires: i64,
    remaining: i64,
}

/// The customer's ledger in the order it was written (ids are time-ordered uuidv7).
async fn sc_ledger(ctx: &Ctx<'_>, customer: &uuid::Uuid) -> R<Vec<ScLine>> {
    let rows = query_c(
        ctx,
        // rust-api-ok: one customer's store credit ledger, as ledgerOf replays it
        r#"select "id"::text, "amount_paise"::int8, "kind", "expires_at", "expired_entry_id"::text, "order_id"::text from "store_credit_entry" where "store_credit_entry"."customer_id" = $1 order by "store_credit_entry"."id" asc"#,
        &[customer],
    )
    .await?;
    Ok(rows
        .iter()
        .map(|r| ScLine {
            id: r.get(0),
            amount: r.get(1),
            kind: r.get(2),
            expires: r.get::<_, Option<DateTime<Utc>>>(3).map(|d| ms(&d)),
            expired_entry: r.get(4),
            order_id: r.get(5),
        })
        .collect())
}

/// `openLots(lines, onSpend)`: credits with a date that still hold money; each spend is taken
/// from the soonest to expire first, and `on_spend` hears every part (null date: from credit
/// that never expires).
fn open_lots(lines: &[ScLine], mut on_spend: impl FnMut(&ScLine, i64, Option<i64>, Option<&str>)) -> Vec<ScLot> {
    let mut lots: Vec<ScLot> = vec![];
    for line in lines {
        if line.amount > 0 {
            if let Some(e) = line.expires {
                lots.push(ScLot { entry: line.id.clone(), expires: e, remaining: line.amount });
            }
            continue;
        }
        if line.kind == "expiry" {
            if let Some(x) = line.expired_entry.as_deref() {
                if let Some(lot) = lots.iter_mut().find(|l| l.entry == x) {
                    lot.remaining = (lot.remaining + line.amount).max(0);
                }
                continue;
            }
        }
        let mut left = -line.amount;
        let mut order: Vec<usize> = (0..lots.len()).filter(|&i| lots[i].remaining > 0).collect();
        order.sort_by_key(|&i| lots[i].expires);
        for i in order {
            if left <= 0 {
                break;
            }
            let take = left.min(lots[i].remaining);
            lots[i].remaining -= take;
            left -= take;
            on_spend(line, take, Some(lots[i].expires), Some(lots[i].entry.as_str()));
        }
        if left > 0 {
            on_spend(line, left, None, None);
        }
    }
    lots.into_iter().filter(|l| l.remaining > 0).collect()
}

/// `spendableStoreCredit`: the balance less expired credit not yet taken off (0 with no account).
async fn spendable(ctx: &Ctx<'_>, customer: &uuid::Uuid, lines: &[ScLine], now: i64) -> R<i64> {
    let row = query_opt_c(ctx, r#"select "balance_paise"::int8 from "store_credit_account" where "store_credit_account"."customer_id" = $1"#, &[customer]).await?;
    let Some(row) = row else { return Ok(0) };
    let balance: i64 = row.get(0);
    let due: i64 = open_lots(lines, |_, _, _, _| {}).iter().filter(|l| l.expires <= now).map(|l| l.remaining).sum();
    Ok((balance - due).max(0))
}

/// `backedPointsSummary` without the pending points: (points, expiring soon as (points, last day)).
pub(super) async fn backed_points(ctx: &Ctx<'_>, customer: &uuid::Uuid, soon_days: i64, now: i64) -> R<(i64, Option<(i64, String)>)> {
    let lines = sc_ledger(ctx, customer).await?;
    let loyalty_ids: HashSet<&str> = lines.iter().filter(|l| l.kind == "loyalty" && l.amount > 0).map(|l| l.id.as_str()).collect();
    let lots: Vec<ScLot> = open_lots(&lines, |_, _, _, _| {}).into_iter().filter(|l| loyalty_ids.contains(l.entry.as_str()) && l.expires > now).collect();
    let never: i64 = lines.iter().filter(|l| l.kind == "loyalty" && l.amount > 0 && l.expires.is_none()).map(|l| l.amount).sum();
    let spend = spendable(ctx, customer, &lines, now).await?;
    let lot_paise: i64 = lots.iter().map(|l| l.remaining).sum();
    let points = spend.min(lot_paise + never).div_euclid(POINT_PAISE);
    let soon_by = now + soon_days * DAY_MS;
    let mut soon: Vec<&ScLot> = lots.iter().filter(|l| l.expires <= soon_by).collect();
    soon.sort_by_key(|l| l.expires);
    let Some(first) = soon.first() else { return Ok((points, None)) };
    if points <= 0 {
        return Ok((points, None));
    }
    let same: i64 = soon.iter().filter(|l| l.expires == first.expires).map(|l| l.remaining).sum();
    let p = points.min(same.div_euclid(POINT_PAISE));
    if p <= 0 {
        return Ok((points, None));
    }
    ist_only(ctx).await?;
    Ok((points, Some((p, day_key_ist(first.expires - 1)))))
}

/// `storeCredit.getOrderExpiry` (`storeCreditReturnDefault`): the store credit and points an
/// order was paid with, and the latest last day among the credit it was spent from.
pub async fn store_credit_order_expiry(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let order = id(&i.uuid("orderId")?)?;
    let order_s = order.to_string();
    let spenders = query_c(
        ctx,
        // rust-api-ok: who paid this order with store credit (spenderOf; one customer in practice)
        r#"select distinct "customer_id" from "store_credit_entry" where ("store_credit_entry"."order_id" = $1 and "store_credit_entry"."kind" = 'payment') limit 2"#,
        &[&order],
    )
    .await?;
    if spenders.len() > 1 {
        return Err(hand_back("two customers paid one order with store credit (TS picks either)"));
    }
    // (amount, expiry, came from points)
    let mut parts: Vec<(i64, Option<i64>, bool)> = vec![];
    if let Some(r) = spenders.first() {
        let customer: uuid::Uuid = r.get(0);
        let lines = sc_ledger(ctx, &customer).await?;
        let points: HashSet<String> = lines.iter().filter(|l| l.kind == "loyalty").map(|l| l.id.clone()).collect();
        open_lots(&lines, |line, amount, expires, entry| {
            if line.kind != "payment" || line.order_id.as_deref() != Some(order_s.as_str()) {
                return;
            }
            parts.push((amount, expires, entry.is_some_and(|e| points.contains(e))));
        });
    }
    let credit: Vec<&(i64, Option<i64>, bool)> = parts.iter().filter(|p| !p.2).collect();
    let spent: i64 = credit.iter().map(|p| p.0).sum();
    let total: i64 = parts.iter().map(|p| p.0).sum();
    let original = if credit.is_empty() || credit.iter().any(|p| p.1.is_none()) { None } else { credit.iter().filter_map(|p| p.1).max() };
    let expires_on = match original {
        Some(e) => {
            ist_only(ctx).await?;
            V::S(day_key_ist(e - 1))
        }
        None => V::Null,
    };
    Ok(V::obj().set("spentPaise", spent).set("pointsPaise", total - spent).set("expiresOn", expires_on).build())
}

// ---- Store health (api services/store-health.service.ts + core store-health/checks.ts) -----

fn facts() -> &'static Value {
    konst!("batch9_consts")
}

fn str_list(v: &Value) -> Vec<String> {
    v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

fn has_values(cfg: Option<&Value>) -> bool {
    cfg.and_then(Value::as_object).is_some_and(|o| o.values().any(|v| v.as_str().is_some_and(|s| !s.is_empty())))
}

/// `keySetMode(cfg)` for a config with values.
fn key_set_mode(cfg: &Value) -> Option<&'static str> {
    let g = |k: &str| cfg.get(k).and_then(Value::as_str);
    let key_id = g("keyId").unwrap_or("");
    if key_id.starts_with("rzp_test_") {
        return Some("test");
    }
    if key_id.starts_with("rzp_live_") {
        return Some("live");
    }
    if let Some(m) = g("mode").filter(|m| !m.is_empty()) {
        return Some(if m == "live" { "live" } else { "test" });
    }
    match g("oauthMode") {
        Some("test") => return Some("test"),
        Some("live") => return Some("live"),
        _ => {}
    }
    if g("appId").is_some_and(|s| !s.is_empty()) || g("clientId").is_some_and(|s| !s.is_empty()) {
        return Some("test");
    }
    None
}

/// `onlineMethodsOn(checkoutMethodsOf(settings)).length`.
fn online_methods_on(settings: &Value) -> usize {
    let online = str_list(&facts()["onlineMethods"]);
    let defaults = facts()["defaultMethods"].as_array().cloned().unwrap_or_default();
    let enabled = str_list(&settings["enabled"]);
    let saved = settings.get("methods").and_then(Value::as_array).filter(|a| !a.is_empty());
    let mut methods: Vec<(String, bool)> = vec![];
    match saved {
        None => {
            for m in &defaults {
                let id = m["id"].as_str().unwrap_or("").to_string();
                let on = match id.as_str() {
                    "cod" => enabled.iter().any(|x| x == "cod"),
                    "emi" => settings.pointer("/providers/razorpay/enableEmi").and_then(Value::as_str) == Some("true"),
                    _ => m["on"].as_bool().unwrap_or(false),
                };
                methods.push((id, on));
            }
        }
        Some(list) => {
            let mut seen: HashSet<String> = HashSet::new();
            for m in list {
                let id = m["id"].as_str().unwrap_or("").to_string();
                if !seen.insert(id.clone()) {
                    continue;
                }
                methods.push((id, m["on"].as_bool().unwrap_or(false)));
            }
            for m in &defaults {
                let id = m["id"].as_str().unwrap_or("");
                if !seen.contains(id) {
                    methods.push((id.to_string(), false));
                }
            }
        }
    }
    methods.iter().filter(|(id, on)| *on && online.iter().any(|x| x == id)).count()
}

struct Zone {
    id: String,
    name: String,
    countries: Vec<String>,
    states: Vec<String>,
    /// (mode, pattern)
    rules: Vec<(String, String)>,
    rates: i64,
}

fn issue(key: String, area: &str, severity: &str, code: &str) -> crate::rpc::Obj {
    V::obj().set("key", key).set("area", area).set("severity", severity).set("code", code)
}

fn state_name(code: &str) -> String {
    konst!("indian_state_names").get(code).and_then(Value::as_str).map(String::from).unwrap_or_else(|| code.to_string())
}

fn overlap_place(z: &Zone) -> V {
    if z.rules.iter().any(|(m, _)| m == "include") {
        return V::Null;
    }
    if z.states.is_empty() {
        let countries: Vec<String> = if z.countries.is_empty() { vec!["IN".into()] } else { z.countries.clone() };
        let names: Vec<String> = countries.iter().map(|c| c.to_uppercase()).map(|c| if c == "IN" { "India".to_string() } else { c }).collect();
        return V::S(names.join(", "));
    }
    let mut codes: Vec<String> = z.states.iter().map(|s| s.to_uppercase()).collect();
    codes.sort();
    let names: Vec<String> = codes.iter().map(|s| state_name(s)).collect();
    if names.len() <= 3 {
        V::S(names.join(", "))
    } else {
        V::S(format!("{} +{}", names[..3].join(", "), names.len() - 3))
    }
}

fn coverage_key(z: &Zone) -> String {
    let mut states: Vec<String> = z.states.iter().map(|s| s.to_uppercase()).collect();
    states.sort();
    let mut rules: Vec<String> = z.rules.iter().map(|(m, p)| format!("{m}:{p}")).collect();
    rules.sort();
    let mut countries: Vec<String> = if z.countries.is_empty() { vec!["IN".into()] } else { z.countries.clone() };
    countries.sort();
    format!("{}|{}|{}", countries.join(","), states.join(","), rules.join(","))
}

/// `store.health` (`storeHealth`): every setup that breaks or hurts checkout, worst first. The
/// payment part reads which gateways are on and their key set's mode only, never a key.
pub async fn store_health(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let now = Utc::now();
    let now_ms = ms(&now);
    let s = query_opt_c(ctx, r#"select "payments", "shipping" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let payments_raw: Value = s.as_ref().and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let shipping_raw: Value = s.as_ref().and_then(|r| r.get::<_, Option<Value>>(1)).unwrap_or(Value::Null);

    // Shipping facts.
    let zone_rows = query_c(
        ctx,
        // rust-api-ok: every shipping zone with its rate count, in listShippingZones order
        r#"select z."id"::text, z."name", z."country_codes", z."state_codes", z."pincode_rules", (select count(*) from "shipping_rate" r where r."zone_id" = z."id")::int8 from "shipping_zone" z order by z."position" asc, z."id" asc"#,
        &[],
    )
    .await?;
    let mut zones: Vec<Zone> = vec![];
    for r in &zone_rows {
        let rules_raw: Option<Value> = r.get(4);
        let mut rules = vec![];
        for x in rules_raw.as_ref().and_then(Value::as_array).cloned().unwrap_or_default() {
            match (x.get("mode").and_then(Value::as_str), x.get("pattern").and_then(Value::as_str)) {
                (Some(m), Some(p)) => rules.push((m.to_string(), p.to_string())),
                _ => return Err(hand_back("a PIN code rule that is not { mode, pattern } strings")),
            }
        }
        zones.push(Zone {
            id: r.get(0),
            name: r.get(1),
            countries: r.get::<_, Option<Vec<String>>>(2).unwrap_or_default(),
            states: r.get::<_, Option<Vec<String>>>(3).unwrap_or_default(),
            rules,
            rates: r.get(5),
        });
    }
    let origin = shipping_raw.pointer("/policy/originPincode").and_then(Value::as_str).map(String::from);
    let shipping = parse_or(zprog!("shipping_settings"), &shipping_raw, &json!({})).map_err(hand_back)?;
    let inactive = str_list(&shipping["inactive"]);
    let couriers: Vec<String> = str_list(&shipping["enabled"]).into_iter().filter(|id| !inactive.contains(id) && id != "fake").collect();

    // Product facts.
    let w = query_c(
        ctx,
        // rust-api-ok: one count over sellable variants with no weight
        r#"select count(v."id")::int8, count(distinct v."product_id")::int8 from "variant" v inner join "product" p on p."id" = v."product_id" where p."status" = 'active' and p."is_system_test" = false and p."is_gift_card" = false and v."archived_at" is null and (v."weight_grams" is null or v."weight_grams" = 0)"#,
        &[],
    )
    .await?;
    let price = query_c(
        ctx,
        // rust-api-ok: one count over sellable visible variants priced at 0
        r#"select count(distinct v."product_id")::int8 from "variant" v inner join "product" p on p."id" = v."product_id" where p."status" = 'active' and p."is_system_test" = false and p."is_gift_card" = false and v."archived_at" is null and v."hidden_on_store" = false and v."price_paise" = 0"#,
        &[],
    )
    .await?;
    let image = query_c(
        ctx,
        // rust-api-ok: one count of active products with no media
        r#"select count(*)::int8 from "product" p where p."status" = 'active' and p."is_system_test" = false and not exists (select 1 from "product_media" m where m."product_id" = p."id")"#,
        &[],
    )
    .await?;
    let variants_no_weight: i64 = w.first().map(|r| r.get(0)).unwrap_or(0);
    let products_no_weight: i64 = w.first().map(|r| r.get(1)).unwrap_or(0);
    let products_no_price: i64 = price.first().map(|r| r.get(0)).unwrap_or(0);
    let products_no_image: i64 = image.first().map(|r| r.get(0)).unwrap_or(0);

    // Payment facts (no key leaves this function: only whether a set exists and its mode).
    let settings = parse_or(zprog!("payment_settings"), &payments_raw, &json!({})).map_err(hand_back)?;
    let inactive_gw = settings.get("inactive").and_then(Value::as_object);
    let enabled: Vec<String> = str_list(&settings["enabled"]).into_iter().filter(|id| !inactive_gw.is_some_and(|o| o.contains_key(id))).collect();
    let gw_providers = str_list(&facts()["gatewayProviders"]);
    let mode_gateways = str_list(&facts()["modeGateways"]);
    let registry = facts()["payments"].as_array().cloned().unwrap_or_default();
    // (id, name, mode, last event, last captured)
    let mut gateways: Vec<(String, String, Option<&'static str>, Option<i64>, Option<i64>)> = vec![];
    for gid in enabled.iter().filter(|id| gw_providers.contains(id) || mode_gateways.contains(id)) {
        let family: Vec<String> = registry
            .iter()
            .filter(|r| r["id"].as_str() == Some(gid.as_str()) || r["credentialsFrom"].as_str() == Some(gid.as_str()))
            .filter_map(|r| r["id"].as_str().map(String::from))
            .collect();
        let ev = query_opt_c(ctx, r#"select "received_at" from "payment_event" where "payment_event"."provider" = $1 order by "payment_event"."received_at" desc limit 1"#, &[gid]).await?;
        let cap = query_opt_c(
            ctx,
            r#"select "created_at" from "payment" where ("payment"."provider" = any($1) and "payment"."status" in ('captured', 'refunded')) order by "payment"."created_at" desc limit 1"#,
            &[&family],
        )
        .await?;
        let name = registry.iter().find(|r| r["id"].as_str() == Some(gid.as_str())).and_then(|r| r["label"].as_str()).unwrap_or(gid).to_string();
        let current = settings.get("providers").and_then(|p| p.get(gid.as_str()));
        let mode = if has_values(current) { Some(current.and_then(key_set_mode).unwrap_or("live")) } else { None };
        gateways.push((
            gid.clone(),
            name,
            mode,
            ev.and_then(|r| r.get::<_, Option<DateTime<Utc>>>(0)).map(|d| ms(&d)),
            cap.and_then(|r| r.get::<_, Option<DateTime<Utc>>>(0)).map(|d| ms(&d)),
        ));
    }
    let online_on = online_methods_on(&settings);

    // Store facts.
    let policy_types = str_list(&facts()["policyTypes"]);
    let pages = query_c(
        ctx,
        // rust-api-ok: every page's handle (listPages; a store has a handful)
        r#"select "handle", "published_at" is not null from "page""#,
        &[],
    )
    .await?;
    let published: Vec<String> = pages.iter().filter(|r| r.get::<_, bool>(1)).map(|r| r.get::<_, String>(0)).filter(|h| policy_types.contains(h)).collect();
    let gaps = str_list(konst!("policy_placeholders"));
    let live = query_c(ctx, r#"select "handle", "body"::text from "page" where "page"."published_at" is not null"#, &[]).await?;
    let unfilled: Vec<String> = live
        .iter()
        .filter_map(|r| {
            let h: String = r.get(0);
            let text: String = r.get::<_, Option<String>>(1).unwrap_or_default();
            (policy_types.contains(&h) && gaps.iter().any(|g| text.contains(g.as_str()))).then_some(h)
        })
        .collect();
    if unfilled.len() > 1 {
        return Err(hand_back("two unfilled policies: TS lists them in table order"));
    }
    let senders = query_c(ctx, r#"select "email", "status" from "sender_email" limit 2"#, &[]).await?;
    if senders.len() > 1 {
        return Err(hand_back("two sender addresses"));
    }

    // Checks, in storeHealthReport order: shipping, payments, products, store.
    let mut issues: Vec<(String, String, V)> = vec![];
    let mut push = |o: crate::rpc::Obj, area: &str, sev: &str| issues.push((sev.to_string(), area.to_string(), o.build()));
    for z in &zones {
        if z.rates > 0 {
            continue;
        }
        push(issue(format!("zone_no_rates:{}", z.id), "shipping", "should_fix", "zone_no_rates").set("zoneId", z.id.clone()).set("zoneName", z.name.clone()), "shipping", "should_fix");
    }
    let mut groups: Vec<(String, Vec<&Zone>)> = vec![];
    for z in &zones {
        let k = coverage_key(z);
        match groups.iter_mut().find(|(x, _)| *x == k) {
            Some(g) => g.1.push(z),
            None => groups.push((k, vec![z])),
        }
    }
    for (_, same) in &groups {
        if same.len() < 2 {
            continue;
        }
        let ids: Vec<String> = same.iter().map(|z| z.id.clone()).collect();
        let mut names: Vec<String> = vec![];
        for z in same {
            if !names.contains(&z.name) {
                names.push(z.name.clone());
            }
        }
        push(
            issue(format!("zones_overlap:{}", ids.join(",")), "shipping", "should_fix", "zones_overlap")
                .set("zoneIds", V::A(ids.into_iter().map(V::S).collect()))
                .set("zoneNames", V::A(names.into_iter().map(V::S).collect()))
                .set("place", overlap_place(same[0])),
            "shipping",
            "should_fix",
        );
    }
    let india: Vec<&Zone> = zones.iter().filter(|z| z.countries.is_empty() || z.countries.iter().any(|c| c == "IN")).collect();
    let with_rates: Vec<&&Zone> = india.iter().filter(|z| z.rates > 0).collect();
    let everywhere = |z: &Zone| z.states.is_empty() && !z.rules.iter().any(|(m, _)| m == "include");
    if !india.is_empty() && !with_rates.iter().any(|z| everywhere(z)) {
        let covered: HashSet<String> = with_rates.iter().flat_map(|z| z.states.iter().map(|s| s.to_uppercase())).collect();
        let mut all: Vec<String> = konst!("indian_state_names").as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
        all.sort();
        let missing: Vec<V> = all.into_iter().filter(|s| !covered.contains(s)).map(V::S).collect();
        if !missing.is_empty() {
            push(issue("states_uncovered".into(), "shipping", "blocks_checkout", "states_uncovered").set("stateCodes", V::A(missing)), "shipping", "blocks_checkout");
        }
    }
    let pin_ok = origin.as_deref().is_some_and(|p| p.len() == 6 && p.bytes().all(|b| b.is_ascii_digit()) && !p.starts_with('0'));
    if !pin_ok {
        push(issue("no_origin_pincode".into(), "shipping", "should_fix", "no_origin_pincode"), "shipping", "should_fix");
    }
    if couriers.is_empty() {
        push(issue("no_courier".into(), "shipping", "should_fix", "no_courier"), "shipping", "should_fix");
    }

    if enabled.is_empty() {
        push(issue("no_payment_method".into(), "payments", "blocks_checkout", "no_payment_method"), "payments", "blocks_checkout");
    } else {
        for g in gateways.iter().filter(|g| g.2 == Some("test")) {
            push(issue(format!("gateway_test_mode:{}", g.0), "payments", "blocks_checkout", "gateway_test_mode").set("gateway", g.1.clone()), "payments", "blocks_checkout");
        }
        let live: Vec<&(String, String, Option<&str>, Option<i64>, Option<i64>)> = gateways.iter().filter(|g| g.2 == Some("live")).collect();
        let online = enabled.iter().any(|id| id != "cod" && id != "manual");
        let any_test = gateways.iter().any(|g| g.2 == Some("test"));
        if !any_test && (!online || live.is_empty() || online_on == 0) {
            push(issue("no_online_payment".into(), "payments", "should_fix", "no_online_payment"), "payments", "should_fix");
        }
        for g in live {
            if g.3.is_some() {
                continue;
            }
            let paid = g.4.is_some_and(|c| now_ms - c > 15 * 60_000);
            let sev = if paid { "should_fix" } else { "nice_to_have" };
            push(issue(format!("webhook_missing:{}", g.0), "payments", sev, "webhook_missing").set("gateway", g.1.clone()).set("paid", paid), "payments", sev);
        }
    }

    if variants_no_weight > 0 {
        push(issue("variants_no_weight".into(), "products", "should_fix", "variants_no_weight").set("variants", variants_no_weight).set("products", products_no_weight), "products", "should_fix");
    }
    if products_no_price > 0 {
        push(issue("products_no_price".into(), "products", "should_fix", "products_no_price").set("products", products_no_price), "products", "should_fix");
    }
    if products_no_image > 0 {
        push(issue("products_no_image".into(), "products", "nice_to_have", "products_no_image").set("products", products_no_image), "products", "nice_to_have");
    }

    let missing: Vec<V> = str_list(&facts()["requiredPolicies"]).into_iter().filter(|t| !published.contains(t)).map(V::S).collect();
    if !missing.is_empty() {
        push(issue("policies_missing".into(), "store", "should_fix", "policies_missing").set("policies", V::A(missing)), "store", "should_fix");
    }
    if !unfilled.is_empty() {
        push(issue("policies_unfilled".into(), "store", "should_fix", "policies_unfilled").set("policies", V::A(unfilled.into_iter().map(V::S).collect())), "store", "should_fix");
    }
    match senders.first() {
        None => push(issue("no_sender_email".into(), "store", "nice_to_have", "no_sender_email"), "store", "nice_to_have"),
        Some(r) => {
            let status: String = r.get(1);
            if status != "verified" {
                if status != "pending" && status != "failed" {
                    return Err(hand_back("sender status outside pending/verified/failed"));
                }
                let email: String = r.get(0);
                push(issue("sender_unverified".into(), "store", "should_fix", "sender_unverified").set("email", email).set("status", status), "store", "should_fix");
            }
        }
    }

    const SEV: [&str; 3] = ["blocks_checkout", "should_fix", "nice_to_have"];
    const AREAS: [&str; 4] = ["shipping", "payments", "products", "store"];
    let rank = |sev: &str, area: &str| SEV.iter().position(|x| *x == sev).unwrap_or(9) * 10 + AREAS.iter().position(|x| *x == area).unwrap_or(9);
    issues.sort_by_key(|(sev, area, _)| rank(sev, area));
    let count = |s: &str| issues.iter().filter(|(x, _, _)| x == s).count() as i64;
    let counts = V::obj().set("blocks_checkout", count(SEV[0])).set("should_fix", count(SEV[1])).set("nice_to_have", count(SEV[2])).build();
    Ok(V::obj().set("issues", V::A(issues.into_iter().map(|(_, _, v)| v).collect())).set("counts", counts).set("checkedAt", iso(&now)).build())
}

// ---- Pixels (core pixels/connections.ts) ------------------------------------------------

const PIXELS_REFUSE: &str = "Install the Pixels app first";

fn public_pixel(r: &Row) -> V {
    let f = PIXEL_CONNECTION.fields(r);
    let g = |k: &str| super::field(&f, k).clone();
    let has_token = matches!(g("tokenEnc"), V::S(ref s) if !s.is_empty());
    let test_code = match g("testEventCode") {
        V::Null => V::S(String::new()),
        v => v,
    };
    V::obj()
        .set("id", g("id"))
        .set("platform", g("platform"))
        .set("pixelId", g("pixelId"))
        .set("name", g("name"))
        .set("hasToken", has_token)
        .set("tokenHint", g("tokenHint"))
        .set("testEventCode", test_code)
        .set("events", g("events"))
        .set("purchaseTrigger", g("purchaseTrigger"))
        .set("status", g("status"))
        .set("lastError", g("lastError"))
        .set("lastErrorAt", g("lastErrorAt"))
        .set("lastSentAt", g("lastSentAt"))
        .set("createdAt", g("createdAt"))
        .build()
}

/// `pixels.list` (`listPixels`): the store's pixels, oldest first, without their tokens.
pub async fn pixels_list(ctx: &Ctx<'_>, _i: In) -> R<V> {
    kit::require_app(ctx, "pixels", PIXELS_REFUSE).await?;
    let sql = format!(r#"{} order by "pixel_connection"."created_at" asc"#, sel(&PIXEL_CONNECTION, r#""pixel_connection"."created_at"::text"#));
    let rows = query_c(ctx, &sql, &[]).await?;
    ties(&rows, PIXEL_CONNECTION.cols.len(), "pixels")?;
    Ok(V::A(rows.iter().map(public_pixel).collect()))
}

/// `pixels.get` (`getPixel`).
pub async fn pixels_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let pid = id(&i.uuid("id")?)?;
    kit::require_app(ctx, "pixels", PIXELS_REFUSE).await?;
    let sql = format!(r#"{} where "pixel_connection"."id" = $1"#, PIXEL_CONNECTION.select());
    let row = query_opt_c(ctx, &sql, &[&pid]).await?.ok_or_else(|| kit::not_found("That pixel no longer exists"))?;
    Ok(public_pixel(&row))
}

/// `pixels.stats` (`pixelStats`): the last 7 days' events sent, purchases, failures and skips
/// for no consent.
pub async fn pixels_stats(ctx: &Ctx<'_>, _i: In) -> R<V> {
    kit::require_app(ctx, "pixels", PIXELS_REFUSE).await?;
    let since_ms = Utc::now().timestamp_millis() - 7 * DAY_MS;
    let since = DateTime::<Utc>::from_timestamp_millis(since_ms).unwrap_or_default();
    let day = day_key_ist(since_ms);
    let t = query_c(
        ctx,
        // rust-api-ok: one sum over a week of day rows
        r#"select coalesce(sum("sent"), 0)::int8, coalesce(sum("failed"), 0)::int8, coalesce(sum("sent") filter (where "event_name" = 'Purchase' and "origin" = 'order'), 0)::int8 from "pixel_event_day" where "pixel_event_day"."day" >= $1::text::date"#,
        &[&day],
    )
    .await?;
    let n = query_c(ctx, r#"select count(*)::int8 from "pixel_event_log" where ("pixel_event_log"."skip_reason" = 'no_consent' and "pixel_event_log"."created_at" >= $1)"#, &[&since]).await?;
    let g = |i: usize| t.first().map(|r| r.get::<_, i64>(i)).unwrap_or(0);
    Ok(V::obj()
        .set("sent", g(0))
        .set("purchases", g(2))
        .set("failed", g(1))
        .set("skippedNoConsent", n.first().map(|r| r.get::<_, i64>(0)).unwrap_or(0))
        .build())
}

/// `withSkipReason(row)`: a skipped row whose `error` is a no-sale reason moves it to `skipReason`.
fn with_skip_reason(r: &Row) -> V {
    let mut f = PIXEL_EVENT_LOG.fields(r);
    let status = matches!(super::field(&f, "status"), V::S(s) if s == "skipped");
    let reasons = str_list(&facts()["noSaleReasons"]);
    let err = match super::field(&f, "error") {
        V::S(s) => Some(s.clone()),
        _ => None,
    };
    if status && err.as_ref().is_some_and(|e| reasons.contains(e)) {
        super::put(&mut f, "skipReason", V::S(err.unwrap_or_default()));
        super::put(&mut f, "error", V::Null);
    }
    V::O(f)
}

/// `pixels.log.list` (`listPixelLog`): log rows newest first, a page at a time, with the total.
pub async fn pixels_log_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let status = i.opt_enum("status", &["queued", "sent", "failed", "skipped"])?;
    let conn = i.opt_uuid("connectionId")?;
    let events: Vec<&str> = facts()["pixelEvents"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let event = i.opt_enum("eventName", &events)?;
    let origin = i.opt_enum("origin", &["storefront", "order", "test"])?;
    let present = |k: &str| i.raw().get(k).is_some_and(|v| !v.is_null());
    if i.raw().get("from").is_some_and(Value::is_null) || i.raw().get("to").is_some_and(Value::is_null) {
        return Err(hand_back("null date (z.coerce.date reads it as 1970)"));
    }
    let from = if present("from") { Some(coerce_date(&i, "from")?) } else { None };
    let to = if present("to") { Some(coerce_date(&i, "to")?) } else { None };
    let limit = i.opt_int("limit", 1, 100)?.unwrap_or(50);
    let offset = i.opt_int("offset", 0, 10_000)?.unwrap_or(0);
    kit::require_app(ctx, "pixels", PIXELS_REFUSE).await?;
    let mut s = super::order_where::Sql::default();
    let mut w: Vec<String> = vec![];
    if let Some(x) = status {
        w.push(format!(r#""pixel_event_log"."status" = {}"#, s.p(x)));
    }
    if let Some(x) = conn {
        w.push(format!(r#""pixel_event_log"."connection_id" = {}"#, s.p(id(&x)?)));
    }
    if let Some(x) = event {
        w.push(format!(r#""pixel_event_log"."event_name" = {}"#, s.p(x)));
    }
    if let Some(x) = origin {
        w.push(format!(r#""pixel_event_log"."origin" = {}"#, s.p(x)));
    }
    if let Some(x) = from {
        w.push(format!(r#""pixel_event_log"."created_at" >= {}"#, s.p(x)));
    }
    if let Some(x) = to {
        w.push(format!(r#""pixel_event_log"."created_at" < {}"#, s.p(x)));
    }
    let wh = if w.is_empty() { String::new() } else { format!(" where {}", w.join(" and ")) };
    // One row either side of the page, to see a tie at its edges.
    let start = (offset - 1).max(0);
    let skip_first = offset > 0;
    let sql = format!(
        // rust-api-ok: filters from the schema's fixed fields; limit capped at 100 (+2 edge rows)
        r#"{}{wh} order by "pixel_event_log"."created_at" desc limit {} offset {}"#,
        sel(&PIXEL_EVENT_LOG, r#""pixel_event_log"."created_at"::text"#),
        limit + 1 + i64::from(skip_first),
        start
    );
    let rows = query_c(ctx, &sql, &s.refs()).await?;
    ties(&rows, PIXEL_EVENT_LOG.cols.len(), "log rows")?;
    let page: Vec<V> = rows.iter().skip(usize::from(skip_first)).take(limit as usize).map(with_skip_reason).collect();
    let total = query_c(
        ctx,
        // rust-api-ok: one count with the same fixed filters as the page
        &format!(r#"select count(*)::int8 from "pixel_event_log"{wh}"#),
        &s.refs(),
    )
    .await?;
    let total: i64 = total.first().map(|r| r.get(0)).unwrap_or(0);
    Ok(V::obj().set("rows", V::A(page)).set("total", total).build())
}

/// `pixels.log.get` (`getPixelLog`).
pub async fn pixels_log_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let lid = id(&i.uuid("id")?)?;
    kit::require_app(ctx, "pixels", PIXELS_REFUSE).await?;
    let sql = format!(r#"{} where "pixel_event_log"."id" = $1"#, PIXEL_EVENT_LOG.select());
    let row = query_opt_c(ctx, &sql, &[&lid]).await?.ok_or_else(|| kit::not_found("That event is no longer in the log"))?;
    Ok(with_skip_reason(&row))
}

// ---- COD & RTO (core cod-rto/overview.ts, returns/rto.ts) -----------------------------------

const COD_REFUSE: &str = "Install the COD & RTO app first";

/// `codRto.forOrder` (`orderCodRto` + the settings' risk thresholds); null for no order.
pub async fn cod_rto_for_order(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let oid = id(&i.uuid("orderId")?)?;
    let settings = super::kit_batch3::app_settings(ctx, "cod-rto", COD_REFUSE, zprog!("cod_rto_settings")).await?;
    let row = query_opt_c(
        ctx,
        r#"select "payment_method" as "paymentMethod", "status", "fulfillment_status" as "fulfillmentStatus", "rto_risk" as "risk", "cod_verification" as "verification", "cod_verify_requested_at" as "requestedAt", "cod_verified_at" as "verifiedAt", ("shipping_address_id" is not null) as "hasAddress" from "order" where "order"."id" = $1"#,
        &[&oid],
    )
    .await?;
    let Some(row) = row else { return Ok(V::Null) };
    let mut f: Vec<(String, V)> = match kit::obj(&row) {
        V::O(f) => f,
        _ => vec![],
    };
    super::put(&mut f, "thresholds", V::J(settings.get("risk").cloned().unwrap_or(Value::Null)));
    Ok(V::O(f))
}

/// `codRto.overview` (`codRtoOverview`): RTO, COD against prepaid, confirmations, open risk and
/// the PIN codes with the most returns, over the last `days`.
pub async fn cod_rto_overview(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let days = match i.raw().get("days") {
        None => 30,
        Some(Value::Number(n)) => match n.as_i64() {
            Some(d) if [7, 30, 90].contains(&d) && n.is_i64() => d,
            _ => return Err(super::bad_input("days")),
        },
        Some(_) => return Err(super::bad_input("days")),
    };
    super::kit_batch3::app_settings(ctx, "cod-rto", COD_REFUSE, zprog!("cod_rto_settings")).await?;
    let store = &ctx.scope.member.store_id;
    let since = DateTime::<Utc>::from_timestamp_millis(Utc::now().timestamp_millis() - days * DAY_MS).unwrap_or_default();
    let one = |rows: &[Row], i: usize| rows.first().map(|r| r.get::<_, i64>(i)).unwrap_or(0);

    // rtoSummary
    let rto = query_c(
        ctx,
        // rust-api-ok: one aggregate over the window's RTO returns
        r#"select count(*)::int8, coalesce(sum(o."total_paise"), 0)::int8, coalesce(sum(rr."courier_cost_paise"), 0)::int8, (count(*) filter (where rr."courier_cost_paise" is null))::int8 from "return_request" rr inner join "order" o on o."id" = rr."order_id" where rr."store_id" = $1 and rr."kind" = 'rto' and rr."requested_at" >= $2"#,
        &[store, &since],
    )
    .await?;
    let shipped = query_c(ctx, r#"select count(*)::int8 from "shipment" where "shipment"."store_id" = $1 and "shipment"."created_at" >= $2"#, &[store, &since]).await?;
    let open = query_c(ctx, r#"select count(*)::int8 from "return_request" where "return_request"."store_id" = $1 and "return_request"."kind" = 'rto' and "return_request"."status" = 'received'"#, &[store]).await?;
    let rto_count = one(&rto, 0);
    let shipments = one(&shipped, 0);
    let summary = V::obj()
        .set("sinceDays", days)
        .set("count", rto_count)
        .set("shipments", shipments)
        .set("ratePercent", rate(rto_count, shipments))
        .set("goodsPaise", one(&rto, 1))
        .set("courierPaise", one(&rto, 2))
        .set("missingCost", one(&rto, 3))
        .set("open", one(&open, 0))
        .build();

    let by = query_c(
        ctx,
        // rust-api-ok: one aggregate over the window's shipments
        r#"select (count(*) filter (where o."payment_method" = 'cod' and s."status" in ('delivered', 'rto')))::int8, (count(*) filter (where o."payment_method" = 'cod' and s."status" = 'rto'))::int8, (count(*) filter (where not (o."payment_method" = 'cod') and s."status" in ('delivered', 'rto')))::int8, (count(*) filter (where not (o."payment_method" = 'cod') and s."status" = 'rto'))::int8 from "shipment" s inner join "order" o on o."id" = s."order_id" where s."created_at" >= $1"#,
        &[&since],
    )
    .await?;
    let answers = query_c(ctx, r#"select "cod_verification", count(*)::int8 from "order" where "order"."cod_verification" is not null and "order"."placed_at" >= $1 group by "cod_verification""#, &[&since]).await?;
    let levels = query_c(
        ctx,
        r#"select "rto_risk"->>'level', count(*)::int8 from "order" where "order"."rto_risk" is not null and "order"."status" = 'open' and "order"."fulfillment_status" = 'unfulfilled' group by "rto_risk"->>'level'"#,
        &[],
    )
    .await?;
    let unscored = query_c(
        ctx,
        r#"select count(*)::int8 from "order" where "order"."rto_risk" is null and "order"."status" = 'open' and "order"."fulfillment_status" = 'unfulfilled' and "order"."shipping_address_id" is not null"#,
        &[],
    )
    .await?;
    let pins = query_c(
        ctx,
        // rust-api-ok: top 8 PIN codes by RTO (one extra row to see a tie at the cut)
        r#"select a."pincode", min(a."city"), count(*)::int8, (count(*) filter (where s."status" = 'rto'))::int8 from "shipment" s inner join "order" o on o."id" = s."order_id" inner join "address" a on a."id" = o."shipping_address_id" where s."created_at" >= $1 and s."status" in ('delivered', 'rto') group by a."pincode" having count(*) filter (where s."status" = 'rto') > 0 order by count(*) filter (where s."status" = 'rto') desc limit 9"#,
        &[&since],
    )
    .await?;
    if pins.windows(2).any(|w| w[0].get::<_, i64>(3) == w[1].get::<_, i64>(3)) {
        return Err(hand_back("two PIN codes with the same RTO count (TS order is not fixed)"));
    }
    let said = |s: &str| answers.iter().find(|r| r.get::<_, Option<String>>(0).as_deref() == Some(s)).map(|r| r.get::<_, i64>(1)).unwrap_or(0);
    let open_l = |l: &str| levels.iter().find(|r| r.get::<_, Option<String>>(0).as_deref() == Some(l)).map(|r| r.get::<_, i64>(1)).unwrap_or(0);
    let (cf, cr, pf, pr) = (one(&by, 0), one(&by, 1), one(&by, 2), one(&by, 3));
    let asked = said("pending") + said("confirmed") + said("cancelled") + said("unconfirmed");
    let cod = V::obj()
        .set("codFinished", cf)
        .set("codRto", cr)
        .set("prepaidFinished", pf)
        .set("prepaidRto", pr)
        .set("codRate", rate(cr, cf))
        .set("prepaidRate", rate(pr, pf))
        .build();
    let confirmation = V::obj()
        .set("asked", asked)
        .set("pending", said("pending"))
        .set("confirmed", said("confirmed"))
        .set("cancelled", said("cancelled"))
        .set("unconfirmed", said("unconfirmed"))
        .set("confirmedRate", rate(said("confirmed"), asked))
        .build();
    let pincodes: Vec<V> = pins
        .iter()
        .take(8)
        .map(|r| {
            let (f, t): (i64, i64) = (r.get(2), r.get(3));
            V::obj().set("pincode", super::cell(r, 0)).set("city", super::cell(r, 1)).set("shipments", f).set("rto", t).set("ratePercent", rate(t, f)).build()
        })
        .collect();
    Ok(V::obj()
        .set("days", days)
        .set("rto", summary)
        .set("cod", cod)
        .set("confirmation", confirmation)
        .set("openByLevel", V::obj().set("low", open_l("low")).set("medium", open_l("medium")).set("high", open_l("high")).build())
        .set("unscored", one(&unscored, 0))
        .set("pincodes", V::A(pincodes))
        .build())
}

// ---- Companies (core customers/companies.ts) ---------------------------------------------

/// core `ORDER_NET_PAID` for an `"order" o` row (customers/spent.ts).
const ORDER_NET_PAID: &str = r#"greatest(0,
  (case
    when o.payment_status in ('paid', 'partially_refunded', 'refunded', 'refund_needed') then o.total_paise
    when o.payment_status in ('partially_paid', 'authorized') then (
      select coalesce(sum(p.amount_paise), 0) from "payment" p
      where p.order_id = o.id and p.status = 'captured')
    else 0 end)
  - coalesce(o.carried_over_paise, 0)
  - coalesce((o.import_meta ->> 'refundedPaise')::int, 0)
  - (select coalesce(sum(r.amount_paise), 0) from "refund" r
     where r.order_id = o.id and r.status in ('processed', 'manual')))"#;

/// `companies.get` (`getCompany`): the company, its contacts, its last 10 orders and totals.
pub async fn company_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let cid = id(&i.uuid("id")?)?;
    let sql = format!(
        // rust-api-ok: one company with its order count and amount spent
        r#"select {}, (select count(*)::int from "order" o join "customer" c on c.id = o.customer_id where c.company_id = "company"."id" and o.status <> 'draft' and not o.is_test), (select coalesce(sum({NET}), 0)::bigint from "order" o join "customer" c on c.id = o.customer_id where c.company_id = "company"."id" and o.status not in ('draft', 'cancelled') and not o.is_test)::float8 from "company" where "company"."id" = $1"#,
        COMPANY.cols.iter().map(|(_, e)| *e).collect::<Vec<_>>().join(", "),
        NET = ORDER_NET_PAID
    );
    let Some(row) = query_opt_c(ctx, &sql, &[&cid]).await? else { return Ok(V::Null) };
    let n = COMPANY.cols.len();
    let order_count = super::cell(&row, n);
    let spent = super::cell(&row, n + 1);
    let contacts = query_c(
        ctx,
        r#"select "customer"."id" as "id", "customer"."name" as "name", "customer"."email" as "email", (select count(*)::int from "order" o where o.customer_id = "customer"."id" and o.status <> 'draft' and not o.is_test) as "orderCount", coalesce("customer"."name", '') || chr(1) || coalesce("customer"."email", '') from "customer" where "customer"."company_id" = $1 order by "customer"."name" asc, "customer"."email" asc"#,
        &[&cid],
    )
    .await?;
    ties(&contacts, 4, "contacts")?;
    let orders = query_c(
        ctx,
        // rust-api-ok: a company's newest orders, 10 shown (one more to see a tie at the cut)
        r#"select "order"."id" as "id", "order"."number" as "number", "order"."status" as "status", "order"."payment_status" as "paymentStatus", "order"."fulfillment_status" as "fulfillmentStatus", "order"."total_paise" as "totalPaise", "order"."placed_at" as "placedAt", "customer"."id" as "customerId", "customer"."name" as "customerName", "customer"."email" as "customerEmail", "order"."placed_at"::text from "order" inner join "customer" on "customer"."id" = "order"."customer_id" where ("customer"."company_id" = $1 and "order"."status" <> 'draft' and "order"."is_test" = false) order by "order"."placed_at" desc limit 11"#,
        &[&cid],
    )
    .await?;
    ties(&orders, 10, "orders")?;
    let contact_count = contacts.len() as i64;
    let mut f = COMPANY.fields(&row);
    super::put(&mut f, "contacts", V::A(contacts.iter().map(|r| V::O(super::kit_batch8::obj_without_last(r))).collect()));
    super::put(&mut f, "orders", V::A(orders.iter().take(10).map(|r| V::O(super::kit_batch8::obj_without_last(r))).collect()));
    super::put(&mut f, "totals", V::obj().set("contactCount", contact_count).set("orderCount", order_count).set("spentPaise", spent).build());
    Ok(V::O(f))
}

// ---- Back in stock (plugin-back-in-stock signups.ts) ------------------------------------

/// `maskContact(email, phone)` for ASCII text (anything else hands back: JS counts UTF-16).
fn mask_contact(email: Option<&str>, phone: Option<&str>) -> R<String> {
    if let Some(e) = email.filter(|e| !e.is_empty()) {
        if !e.is_ascii() {
            return Err(hand_back("non-ASCII email"));
        }
        let mut parts = e.split('@');
        let user = parts.next().unwrap_or("");
        let domain = parts.next().unwrap_or("");
        let head = &user[..user.len().min(1)];
        return Ok(format!("{head}{}@{domain}", "*".repeat(user.len().saturating_sub(1).max(1))));
    }
    if let Some(p) = phone.filter(|p| !p.is_empty()) {
        if !p.is_ascii() {
            return Err(hand_back("non-ASCII phone"));
        }
        if p.len() <= 4 {
            return Ok(p.to_string());
        }
        return Ok(format!("{}{}{}", &p[..2], "*".repeat(p.len() - 4), &p[p.len() - 2..]));
    }
    Ok(String::new())
}

/// `backInStock.signups.list`: signups oldest first with product/variant names and masked contacts.
pub async fn back_in_stock_signups(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let variant = i.opt_uuid("variantId")?;
    let status = i.opt_enum("status", &["pending_confirmation", "confirmed", "notified", "unsubscribed"])?;
    kit::require_app(ctx, "back-in-stock", "Install the Back in stock app first").await?;
    let mut s = super::order_where::Sql::default();
    let mut w = vec![format!(r#""back_in_stock_signup"."store_id" = {}"#, s.p(ctx.scope.member.store_id))];
    if let Some(v) = variant {
        w.push(format!(r#""back_in_stock_signup"."variant_id" = {}"#, s.p(id(&v)?)));
    }
    if let Some(x) = status {
        w.push(format!(r#""back_in_stock_signup"."status" = {}"#, s.p(x)));
    }
    let sql = format!(
        // rust-api-ok: one store's signups (the plugin lists them all)
        r#"{} where {} order by "back_in_stock_signup"."created_at" asc"#,
        sel(&BACK_IN_STOCK_SIGNUP, r#""back_in_stock_signup"."created_at"::text"#),
        w.join(" and ")
    );
    let rows = query_c(ctx, &sql, &s.refs()).await?;
    ties(&rows, BACK_IN_STOCK_SIGNUP.cols.len(), "signups")?;
    let fields: Vec<Vec<(String, V)>> = rows.iter().map(|r| BACK_IN_STOCK_SIGNUP.fields(r)).collect();
    let text = |f: &[(String, V)], k: &str| match super::field(f, k) {
        V::S(s) => Some(s.clone()),
        _ => None,
    };
    let mut ids: Vec<String> = fields.iter().filter_map(|f| text(f, "variantId")).collect();
    ids.sort();
    ids.dedup();
    let mut labels: Vec<(String, String, Option<String>)> = vec![];
    if !ids.is_empty() {
        for r in query_c(
            ctx,
            r#"select "variant"."id"::text, "product"."title", "variant"."title" from "variant" inner join "product" on "product"."id" = "variant"."product_id" where "variant"."id"::text = any($1)"#,
            &[&ids],
        )
        .await?
        {
            let own: Option<String> = r.get::<_, Option<String>>(2).filter(|t| !t.is_empty() && t != "Default");
            labels.push((r.get(0), r.get(1), own));
        }
    }
    let mut out = vec![];
    for f in &fields {
        let vid = text(f, "variantId").unwrap_or_default();
        let info = labels.iter().find(|l| l.0 == vid);
        let label = info.map(|(_, p, own)| match own {
            Some(o) => format!("{p} / {o}"),
            None => p.clone(),
        });
        let contact = mask_contact(text(f, "email").as_deref(), text(f, "phone").as_deref())?;
        out.push(
            V::obj()
                .set("id", super::field(f, "id").clone())
                .set("variantId", vid.clone())
                .set("variantLabel", label.unwrap_or_else(|| vid.clone()))
                .set("productTitle", info.map(|l| l.1.clone()).unwrap_or_else(|| vid.clone()))
                .set("variantTitle", ov(info.and_then(|l| l.2.clone())))
                .set("contact", contact)
                .set("status", super::field(f, "status").clone())
                .set("createdAt", super::field(f, "createdAt").clone())
                .set("confirmedAt", super::field(f, "confirmedAt").clone())
                .set("notifiedAt", super::field(f, "notifiedAt").clone())
                .set("unsubscribedAt", super::field(f, "unsubscribedAt").clone())
                .build(),
        );
    }
    Ok(V::A(out))
}

// ---- Approvals badge (api services/ai/assistant/activity.ts) ----------------------------

/// `approvals.counts` (`approvalCounts`): the shell's own count (shell.rs), on its own route.
pub async fn approvals_counts(ctx: &Ctx<'_>, _i: In) -> R<V> {
    super::shell::approval_counts(ctx, Utc::now()).await
}

// ---- GST documents of one order (api routers/gst-invoices.ts forOrder) -------------------

/// `loadSettings` (plugin-gst-invoices issue.ts) for a store that saved its settings; one that
/// never did (defaults drawn from the store row) hands back.
async fn invoice_settings(ctx: &Ctx<'_>) -> R<Value> {
    let store = &ctx.scope.member.store_id;
    let Some(row) = query_opt_c(ctx, r#"select "settings" from "invoice_settings" where "store_id" = $1"#, &[store]).await? else {
        return Err(hand_back("no saved invoice settings: defaults come from the store row"));
    };
    let raw: Value = row.get::<_, Option<Value>>(0).unwrap_or(Value::Null);
    let raw = if raw.is_null() { json!({}) } else { raw };
    let prog = zprog!("invoice_settings");
    match safe_parse(prog, &raw) {
        Ok(Some(v)) => Ok(v),
        Ok(None) => safe_parse(prog, &json!({})).map_err(hand_back)?.ok_or_else(|| hand_back("default settings")),
        Err(why) => Err(hand_back(why)),
    }
}

/// `gstInvoices.forOrder`: the order's documents, delivery challans, refunds and which document
/// kinds are switched on.
pub async fn gst_for_order(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let oid = id(&i.uuid("orderId")?)?;
    super::kit_batch4::gst_required(ctx).await?;
    let sql = format!(r#"{} where "invoice"."order_id" = $1 order by "invoice"."issued_at" asc"#, sel(&INVOICE, r#""invoice"."issued_at"::text"#));
    let docs = query_c(ctx, &sql, &[&oid]).await?;
    ties(&docs, INVOICE.cols.len(), "documents")?;
    let refunds = query_c(ctx, r#"select "id", "amount_paise" as "amountPaise", "status", "created_at" as "createdAt" from "refund" where "refund"."order_id" = $1"#, &[&oid]).await?;
    let refunds: Vec<&Row> = refunds.iter().filter(|r| r.get::<_, String>(2) != "failed").collect();
    if refunds.len() > 1 {
        return Err(hand_back("two refunds: TS lists them in table order"));
    }
    let settings = invoice_settings(ctx).await?;
    let challans = kit::rows(
        ctx,
        r#"select "id", "number", "status", "value_paise" as "valuePaise", "issued_at" as "issuedAt" from "delivery_challan" where "delivery_challan"."order_id" = $1 order by "delivery_challan"."issued_at" asc, "delivery_challan"."seq" asc"#,
        &[&oid],
    )
    .await?;
    const KEYS: [&str; 13] = ["id", "kind", "number", "status", "reportedPeriod", "refundId", "totalPaise", "buyerGstin", "pdfStatus", "pdfError", "source", "issuedAt", "invoiceDate"];
    let documents: Vec<V> = docs
        .iter()
        .map(|r| {
            let f = INVOICE.fields(r);
            V::O(KEYS.iter().map(|k| (k.to_string(), super::field(&f, k).clone())).collect())
        })
        .collect();
    let on = |k: &str| V::J(settings.pointer(&format!("/documents/{k}/enabled")).cloned().unwrap_or(Value::Null));
    Ok(V::obj()
        .set("documents", V::A(documents))
        .set("challans", V::A(challans))
        .set("refunds", V::A(refunds.into_iter().map(kit::obj).collect()))
        .set(
            "enabled",
            V::obj()
                .set("tax_invoice", on("tax_invoice"))
                .set("credit_note", on("credit_note"))
                .set("packing_slip", on("packing_slip"))
                .set("order_confirmation", on("order_confirmation"))
                .build(),
        )
        .build())
}

// ---- Bug reports (core bug-reports/service.ts) -----------------------------------------

/// `bugReports.list`: the member's own reports (or, for the owner, the store's), newest first.
pub async fn bug_reports_list(ctx: &Ctx<'_>, i: In) -> R<V> {
    i.object(false)?;
    let scope = i.opt_enum("scope", &["mine", "store"])?.unwrap_or_else(|| "mine".into());
    if scope == "store" && !ctx.scope.is_owner {
        return Err(Out::Err(RpcError::new("FORBIDDEN", 403, "Only the store owner can see every report.")));
    }
    let user = &ctx.scope.member.user_id;
    let mine = scope == "mine";
    let sql = format!(
        // rust-api-ok: capped at 100 like BUG_REPORT_LIST_MAX (one more to see a tie at the cut)
        r#"{}{} order by "bug_report"."created_at" desc limit 101"#,
        sel(&BUG_REPORT, r#""bug_report"."created_at"::text"#),
        if mine { r#" where "bug_report"."reporter_user_id" = $1"# } else { "" }
    );
    let rows = if mine { query_c(ctx, &sql, &[user]).await? } else { query_c(ctx, &sql, &[]).await? };
    ties(&rows, BUG_REPORT.cols.len(), "bug reports")?;
    let mut reports = vec![];
    for r in rows.iter().take(100) {
        let f = BUG_REPORT.fields(r);
        let g = |k: &str| super::field(&f, k).clone();
        let at = |k: &str| match super::field(&f, k) {
            V::Date(d) => Some(ms(d)),
            _ => None,
        };
        let is_mine = matches!(g("reporterUserId"), V::S(ref s) if s == user);
        let changed = at("statusChangedAt").ok_or_else(|| hand_back("statusChangedAt"))?;
        let base = at("reporterSeenAt").or(at("createdAt")).ok_or_else(|| hand_back("createdAt"))?;
        reports.push(
            V::obj()
                .set("id", g("id"))
                .set("storeId", g("storeId"))
                .set("title", g("title"))
                .set("description", g("description"))
                .set("page", g("page"))
                .set("screenshotUrl", g("screenshotUrl"))
                .set("status", g("status"))
                .set("staffReply", g("staffReply"))
                .set("staffReplyAt", iso_v(g("staffReplyAt")))
                .set("githubIssueNumber", g("githubIssueNumber"))
                .set("reporterName", g("reporterName"))
                .set("reporterEmail", g("reporterEmail"))
                .set("mine", is_mine)
                .set("unread", is_mine && changed > base)
                .set("createdAt", iso_v(g("createdAt")))
                .set("statusChangedAt", iso_v(g("statusChangedAt")))
                .build(),
        );
    }
    Ok(V::obj().set("reports", V::A(reports)).set("canSeeStore", ctx.scope.is_owner).build())
}

// ---- Markets shipping coverage (core markets/shipping-coverage.ts) -----------------------

/// `markets.listShipping` (`loadMarketShippingCoverage`): per market, the countries a zone with a
/// rate reaches, the ones none does, those zones' names and the first courier that ships abroad.
pub async fn markets_list_shipping(ctx: &Ctx<'_>, _i: In) -> R<V> {
    let registry = super::orders_get::Registry(kit::installed(ctx).await?);
    let raw = query_opt_c(ctx, r#"select "shipping" from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    let raw: Value = raw.and_then(|r| r.get::<_, Option<Value>>(0)).unwrap_or(Value::Null);
    let settings = parse_or(zprog!("shipping_settings"), &raw, &json!({})).map_err(hand_back)?;
    let inactive = str_list(&settings["inactive"]);
    let intl = str_list(&settings["enabled"]).into_iter().filter(|id| !inactive.contains(id)).find_map(|id| {
        registry.get(&id).and_then(|(label, caps)| caps.contains(&"international").then(|| (id.clone(), label.to_string())))
    });
    let courier = intl.map(|(id, label)| V::obj().set("id", id).set("label", label).build()).unwrap_or(V::Null);
    // Same statements as TS (no ORDER BY on markets: the table order, as TS reads it).
    let markets = query_c(
        ctx,
        // rust-api-ok: the store's markets (a handful), as TS reads them
        r#"select "id"::text from "market""#,
        &[],
    )
    .await?;
    let regions = query_c(
        ctx,
        // rust-api-ok: the markets' countries (at most every country once per market)
        r#"select "market_id"::text, "country_code" from "market_region""#,
        &[],
    )
    .await?;
    let zones = query_c(
        ctx,
        r#"select z."id"::text, z."name", z."country_codes", (select count(*) from "shipping_rate" r where r."zone_id" = z."id")::int8 from "shipping_zone" z order by z."position" asc, z."id" asc"#,
        &[],
    )
    .await?;
    // (name, countries) of zones with a rate, in zone order.
    let priced: Vec<(String, Vec<String>)> = zones
        .iter()
        .filter(|r| r.get::<_, i64>(3) > 0)
        .map(|r| {
            let c: Vec<String> = r.get::<_, Option<Vec<String>>>(2).unwrap_or_default();
            (r.get::<_, String>(1), if c.is_empty() { vec!["IN".to_string()] } else { c })
        })
        .collect();
    let mut out = vec![];
    for m in &markets {
        let mid: String = m.get(0);
        let mut codes: Vec<String> = regions.iter().filter(|r| r.get::<_, String>(0) == mid).map(|r| r.get::<_, String>(1)).collect();
        codes.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
        codes.dedup();
        let mut covered = vec![];
        let mut uncovered = vec![];
        let mut names: HashSet<String> = HashSet::new();
        for code in codes {
            let by: Vec<&(String, Vec<String>)> = priced.iter().filter(|(_, c)| c.contains(&code) || c.iter().any(|x| x == "*")).collect();
            if by.is_empty() {
                uncovered.push(V::S(code));
                continue;
            }
            for (n, _) in &by {
                names.insert(n.clone());
            }
            covered.push(V::S(code));
        }
        let mut ordered: Vec<String> = vec![];
        for (n, _) in &priced {
            if names.contains(n) && !ordered.contains(n) {
                ordered.push(n.clone());
            }
        }
        out.push(
            V::obj()
                .set("marketId", mid)
                .set("covered", V::A(covered))
                .set("uncovered", V::A(uncovered))
                .set("zoneNames", V::A(ordered.into_iter().map(V::S).collect()))
                .set("courier", courier.clone())
                .build(),
        );
    }
    Ok(V::A(out))
}

// ---- Growth automation (core marketing/growth-automations.ts, legacy tables) ------------

/// `marketing.automations.get` (`getGrowthAutomation`, legacy runner): the automation, its
/// stats and its 20 newest runs. A store on the Automations engine hands back.
pub async fn marketing_automation_get(ctx: &Ctx<'_>, i: In) -> R<V> {
    use super::tables::MARKETING_AUTOMATION;
    i.object(false)?;
    let aid = id(&i.uuid("id")?)?;
    let mode = query_opt_c(ctx, r#"select "preferences"->>'automationsEngine' from "store" where "store"."id" = $1"#, &[&ctx.scope.member.store_id]).await?;
    if mode.and_then(|r| r.get::<_, Option<String>>(0)).as_deref() == Some("engine") {
        return Err(hand_back("store on the Automations engine"));
    }
    let sql = format!(r#"{} where "marketing_automation"."id" = $1"#, MARKETING_AUTOMATION.select());
    let Some(row) = query_opt_c(ctx, &sql, &[&aid]).await? else { return Ok(V::Null) };
    let run = query_opt_c(
        ctx,
        r#"select count(*)::int8, (count(*) filter (where "marketing_automation_run"."status" = 'active'))::int8, (count(*) filter (where "marketing_automation_run"."status" = 'converted'))::int8, coalesce(sum(o.total_paise) filter (where "marketing_automation_run"."status" = 'converted' and not o.is_test), 0)::int8 from "marketing_automation_run" left join "order" o on o.id = "marketing_automation_run"."converted_order_id" where "marketing_automation_run"."automation_id" = $1 group by "marketing_automation_run"."automation_id""#,
        &[&aid],
    )
    .await?;
    let msg = query_opt_c(
        ctx,
        r#"select (count(*) filter (where "status" = 'sent'))::int8, count("opened_at")::int8, count("clicked_at")::int8 from "marketing_message" where "marketing_message"."automation_id" = $1 group by "marketing_message"."automation_id""#,
        &[&aid],
    )
    .await?;
    let rg = |i: usize| run.as_ref().map(|x| x.get::<_, i64>(i)).unwrap_or(0);
    let mg = |i: usize| msg.as_ref().map(|x| x.get::<_, i64>(i)).unwrap_or(0);
    let stats = V::obj()
        .set("runs", rg(0))
        .set("active", rg(1))
        .set("converted", rg(2))
        .set("sent", mg(0))
        .set("opened", mg(1))
        .set("clicked", mg(2))
        .set("orders", rg(2))
        .set("revenuePaise", rg(3))
        .build();
    let runs = query_c(
        ctx,
        // rust-api-ok: one automation's 20 newest runs (one more to see a tie at the cut)
        r#"select "id", "email", "phone", "name", "status", "step_index" as "stepIndex", "next_at" as "nextAt", "stop_reason" as "stopReason", "started_at" as "startedAt", "finished_at" as "finishedAt", "started_at"::text from "marketing_automation_run" where "marketing_automation_run"."automation_id" = $1 order by "marketing_automation_run"."started_at" desc limit 21"#,
        &[&aid],
    )
    .await?;
    ties(&runs, 10, "automation runs")?;
    let mut f = MARKETING_AUTOMATION.fields(&row);
    super::put(&mut f, "editable", true);
    super::put(&mut f, "engine", false);
    super::put(&mut f, "stats", stats);
    super::put(&mut f, "runs", V::A(runs.iter().take(20).map(|r| V::O(super::kit_batch8::obj_without_last(r))).collect()));
    Ok(V::O(f))
}
